import type {FilmDetails, LiveMovie} from '../types/cinema';
import {fetchNativeSafe} from './runtime';

const IMDB_ID_RE = /^tt\d{5,12}$/i;

export const ALLOWED_POSTER_HOSTS = new Set<string>([
  'wp3-prod-bucket.s3.eu-central-1.amazonaws.com',
  'catalog.cinema-api.com',
  'm.media-amazon.com',
  'ia.media-imdb.com',
  'upload.wikimedia.org',
]);

const DESKTOP_CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const ENRICHMENT_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_RATING_CACHE = 300;
const MAX_UPCOMING_MEDIA_CACHE = 400;

export interface OnDeviceImdbRatingSummary {
  imdbId: string | null;
  imdbRating: number | null;
  imdbVotes: number | null;
}

export interface OnDeviceUpcomingMedia {
  posterUrl: string | null;
  isPortraitPoster: boolean;
  youtubeKey: string | null;
  previewVideoUrl: string | null;
  imdbId: string | null;
  imdbRating: number | null;
  imdbVotes: number | null;
}

const imdbRatingCache = new Map<string, {expiresAt: number; data: OnDeviceImdbRatingSummary}>();
const upcomingMediaCache = new Map<string, {expiresAt: number; data: OnDeviceUpcomingMedia}>();

export function sanitizeAllowedPosterUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 600) return null;
  try {
    const u = new URL(trimmed);
    if (
      u.protocol !== 'https:' ||
      u.username ||
      u.password ||
      !ALLOWED_POSTER_HOSTS.has(u.hostname.toLowerCase())
    ) {
      return null;
    }
    return u.toString();
  } catch {
    return null;
  }
}

export function normalizeMediaTitle(title: string): string {
  return title
    .normalize('NFC')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function titlesStronglyMatch(movieTitle: string, candidateTitle: string): boolean {
  const normMovie = normalizeMediaTitle(movieTitle);
  const normCand = normalizeMediaTitle(candidateTitle);
  if (!normMovie || !normCand) return false;
  if (normMovie === normCand) return true;
  const paddedCand = ` ${normCand} `;
  if (paddedCand.includes(` ${normMovie} `)) return true;

  const stopWords = new Set(['the', 'a', 'an', 'of', 'and', 'in', 'to', 'for', 'on', 'at']);
  const movieTokens = normMovie.split(' ').filter((w) => w.length >= 2 && !stopWords.has(w));
  if (movieTokens.length >= 2) {
    const candTokens = new Set(normCand.split(' '));
    return movieTokens.every((t) => candTokens.has(t));
  }
  return false;
}

function toImdbSuggestionSlug(title: string): string {
  return title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 60);
}

export async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let nextIdx = 0;

  async function consume() {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const workers = Array.from({length: Math.min(limit, items.length)}, () => consume());
  await Promise.all(workers);
  return results;
}

async function fetchImdbGraphqlRatingById(
  imdbId: string,
  signal?: AbortSignal,
): Promise<{imdbRating: number | null; imdbVotes: number | null}> {
  if (!IMDB_ID_RE.test(imdbId)) {
    return {imdbRating: null, imdbVotes: null};
  }
  try {
    const res = await fetchNativeSafe(
      'https://caching.graphql.imdb.com/',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': DESKTOP_CHROME_UA,
          'x-imdb-client-name': 'imdb-web-next',
        },
        body: JSON.stringify({
          query: 'query ($id: ID!) { title(id: $id) { ratingsSummary { aggregateRating voteCount } } }',
          variables: {id: imdbId},
        }),
        signal,
      },
      5000,
    );
    if (!res.ok) return {imdbRating: null, imdbVotes: null};
    const json = (await res.json()) as {
      data?: {title?: {ratingsSummary?: {aggregateRating?: number | null; voteCount?: number | null}}};
    };
    const agg = json.data?.title?.ratingsSummary?.aggregateRating;
    const votes = json.data?.title?.ratingsSummary?.voteCount;
    return {
      imdbRating:
        typeof agg === 'number' && agg > 0 && agg <= 10 ? Math.round(agg * 10) / 10 : null,
      imdbVotes: typeof votes === 'number' && votes > 0 ? votes : null,
    };
  } catch {
    return {imdbRating: null, imdbVotes: null};
  }
}

function buildOnDeviceImdbCandidates(title: string, originalTitle?: string | null): string[] {
  const candidates: string[] = [];
  const pushUnique = (raw?: string | null) => {
    const cleaned = (raw || '').replace(/\s+/g, ' ').trim();
    if (cleaned.length < 2) return;
    if (!candidates.some((c) => c.toLowerCase() === cleaned.toLowerCase())) {
      candidates.push(cleaned);
    }
  };
  pushUnique(title);
  if (originalTitle) pushUnique(originalTitle);
  const withoutParens = title.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
  pushUnique(withoutParens);
  const colonSplit = title.split(/\s*[:–—-]\s+/)[0]?.trim();
  if (colonSplit && colonSplit.length >= 4) {
    pushUnique(colonSplit);
  }
  return candidates;
}

async function fetchOnDeviceImdbSuggestionIds(
  queryTitle: string,
  releaseYear: number | null,
  signal?: AbortSignal,
): Promise<string[]> {
  const slug = toImdbSuggestionSlug(queryTitle);
  if (!slug) return [];
  try {
    const res = await fetchNativeSafe(
      `https://v3.sg.media-imdb.com/suggestion/x/${encodeURIComponent(slug)}.json`,
      {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'FilmstadenLite/1.12.0',
        },
        signal,
      },
      4500,
    );
    if (!res.ok) return [];
    const data = (await res.json()) as {
      d?: {id?: string; l?: string; qid?: string; y?: number}[];
    };
    const items = Array.isArray(data.d) ? data.d : [];
    const normTarget = normalizeMediaTitle(queryTitle);
    const isPrimaryMovie = (item: {id?: string; qid?: string}) =>
      Boolean(item.id && IMDB_ID_RE.test(item.id)) &&
      (item.qid === 'movie' || item.qid === 'tvMovie');
    const isSecondaryScreen = (item: {id?: string; qid?: string}) =>
      Boolean(item.id && IMDB_ID_RE.test(item.id)) &&
      (item.qid === 'short' || item.qid === 'video' || item.qid === 'tvSpecial');

    const ranked: string[] = [];
    const addMatches = (
      predicate: (item: {id?: string; l?: string; qid?: string; y?: number}) => boolean,
    ) => {
      for (const item of items) {
        if (item.id && !ranked.includes(item.id) && predicate(item)) {
          ranked.push(item.id);
        }
      }
    };

    addMatches(
      (item) =>
        isPrimaryMovie(item) &&
        Boolean(item.l) &&
        (normalizeMediaTitle(item.l!) === normTarget || titlesStronglyMatch(queryTitle, item.l!)) &&
        (!releaseYear || !item.y || Math.abs(item.y - releaseYear) <= 1),
    );
    addMatches(
      (item) =>
        isPrimaryMovie(item) &&
        Boolean(item.l) &&
        (normalizeMediaTitle(item.l!) === normTarget || titlesStronglyMatch(queryTitle, item.l!)) &&
        (!releaseYear || !item.y || Math.abs(item.y - releaseYear) <= 2),
    );
    addMatches(
      (item) =>
        isPrimaryMovie(item) && (!releaseYear || !item.y || Math.abs(item.y - releaseYear) <= 1),
    );
    addMatches(
      (item) =>
        isPrimaryMovie(item) && (!releaseYear || !item.y || Math.abs(item.y - releaseYear) <= 2),
    );
    addMatches(
      (item) =>
        isPrimaryMovie(item) &&
        Boolean(item.l) &&
        (normalizeMediaTitle(item.l!) === normTarget || titlesStronglyMatch(queryTitle, item.l!)),
    );
    addMatches(
      (item) =>
        isSecondaryScreen(item) &&
        (!releaseYear || !item.y || Math.abs(item.y - releaseYear) <= 2),
    );
    addMatches((item) => isPrimaryMovie(item));
    return ranked.slice(0, 3);
  } catch {
    return [];
  }
}

export async function fetchOnDeviceImdbRatingSummary(
  title: string,
  releaseYear: number | null,
  knownImdbId?: string | null,
  signal?: AbortSignal,
  originalTitle?: string | null,
): Promise<OnDeviceImdbRatingSummary> {
  const cacheKey = `${normalizeMediaTitle(title)}:${releaseYear || ''}`;
  const cached = imdbRatingCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  let bestImdbId: string | null = knownImdbId && IMDB_ID_RE.test(knownImdbId) ? knownImdbId : null;
  let rating: {imdbRating: number | null; imdbVotes: number | null} = {
    imdbRating: null,
    imdbVotes: null,
  };

  if (bestImdbId) {
    rating = await fetchImdbGraphqlRatingById(bestImdbId, signal);
  }

  if (rating.imdbRating === null && !signal?.aborted) {
    const queryVariants = buildOnDeviceImdbCandidates(title, originalTitle);
    const triedIds = new Set<string>(bestImdbId ? [bestImdbId] : []);

    for (const variant of queryVariants) {
      if (signal?.aborted) break;
      const candidateIds = await fetchOnDeviceImdbSuggestionIds(variant, releaseYear, signal);
      for (const candidateId of candidateIds) {
        if (signal?.aborted || triedIds.has(candidateId)) continue;
        triedIds.add(candidateId);
        if (!bestImdbId) bestImdbId = candidateId;
        const candidateRating = await fetchImdbGraphqlRatingById(candidateId, signal);
        if (candidateRating.imdbRating !== null) {
          bestImdbId = candidateId;
          rating = candidateRating;
          break;
        }
      }
      if (rating.imdbRating !== null) break;
    }
  }

  const summary: OnDeviceImdbRatingSummary = {
    imdbId: bestImdbId,
    imdbRating: rating.imdbRating,
    imdbVotes: rating.imdbVotes,
  };

  if (imdbRatingCache.size >= MAX_RATING_CACHE) {
    const oldest = imdbRatingCache.keys().next().value;
    if (oldest) imdbRatingCache.delete(oldest);
  }
  const ttlMs = rating.imdbRating !== null ? ENRICHMENT_TTL_MS : 30 * 60 * 1000;
  imdbRatingCache.set(cacheKey, {
    expiresAt: Date.now() + ttlMs,
    data: summary,
  });

  return summary;
}

export async function fetchOnDeviceImdbUpcomingPoster(
  title: string,
  releaseYear: number | null,
  signal?: AbortSignal,
): Promise<{imdbId: string | null; posterUrl: string | null; isPortrait: boolean}> {
  const slug = toImdbSuggestionSlug(title);
  if (!slug) return {imdbId: null, posterUrl: null, isPortrait: false};

  try {
    const res = await fetchNativeSafe(
      `https://v3.sg.media-imdb.com/suggestion/x/${encodeURIComponent(slug)}.json`,
      {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'FilmstadenLite/1.12.0',
        },
        signal,
      },
      5000,
    );
    if (!res.ok) return {imdbId: null, posterUrl: null, isPortrait: false};
    const data = (await res.json()) as {
      d?: {
        id?: string;
        l?: string;
        qid?: string;
        y?: number;
        i?: {imageUrl?: string; width?: number; height?: number};
      }[];
    };
    const items = Array.isArray(data.d) ? data.d : [];
    const normTarget = normalizeMediaTitle(title);

    const matchedMovies = items.filter((item) => {
      if (!item.id || !IMDB_ID_RE.test(item.id) || !item.l) return false;
      if (item.qid !== 'movie' && item.qid !== 'tvMovie') return false;
      const normItem = normalizeMediaTitle(item.l);
      const exactOrStrong = normItem === normTarget || titlesStronglyMatch(title, item.l);
      if (!exactOrStrong) return false;
      if (releaseYear && typeof item.y === 'number' && Math.abs(item.y - releaseYear) > 1) {
        return false;
      }
      return true;
    });

    if (matchedMovies.length === 0) return {imdbId: null, posterUrl: null, isPortrait: false};

    matchedMovies.sort((a, b) => {
      const aExact = normalizeMediaTitle(a.l || '') === normTarget ? 0 : 1;
      const bExact = normalizeMediaTitle(b.l || '') === normTarget ? 0 : 1;
      if (aExact !== bExact) return aExact - bExact;
      const aHasImg = a.i?.imageUrl ? 0 : 1;
      const bHasImg = b.i?.imageUrl ? 0 : 1;
      if (aHasImg !== bHasImg) return aHasImg - bHasImg;
      const aPortrait = (a.i?.height || 0) >= (a.i?.width || 0) ? 0 : 1;
      const bPortrait = (b.i?.height || 0) >= (b.i?.width || 0) ? 0 : 1;
      if (aPortrait !== bPortrait) return aPortrait - bPortrait;
      const aYearDiff =
        releaseYear && typeof a.y === 'number' ? Math.abs(a.y - releaseYear) : 1;
      const bYearDiff =
        releaseYear && typeof b.y === 'number' ? Math.abs(b.y - releaseYear) : 1;
      return aYearDiff - bYearDiff;
    });

    const best = matchedMovies[0];
    const rawUrl = best.i?.imageUrl || '';
    const resized = rawUrl ? rawUrl.replace(/\._V1_\.(jpg|jpeg|png)$/i, '._V1_QL75_UX600_.jpg') : '';
    const posterUrl = resized
      ? sanitizeAllowedPosterUrl(resized) || sanitizeAllowedPosterUrl(rawUrl)
      : null;
    const isPortrait = Boolean(
      best.i?.height && best.i?.width && best.i.height >= best.i.width * 1.05,
    );
    return {imdbId: best.id || null, posterUrl, isPortrait};
  } catch {
    return {imdbId: null, posterUrl: null, isPortrait: false};
  }
}

export async function enrichOnDeviceUpcomingFilm(
  item: {title: string; studio: string | null; director: string | null},
  releaseYear: number | null,
  existingPosterUrl: string | null,
  signal?: AbortSignal,
): Promise<OnDeviceUpcomingMedia> {
  const cacheKey = `${normalizeMediaTitle(item.title)}:${releaseYear || ''}`;
  const cached = upcomingMediaCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const imdbResult = await fetchOnDeviceImdbUpcomingPoster(item.title, releaseYear, signal);
  const ratingSummary = imdbResult.imdbId
    ? await fetchOnDeviceImdbRatingSummary(item.title, releaseYear, imdbResult.imdbId, signal)
    : {imdbId: null, imdbRating: null, imdbVotes: null};

  const cleanExisting = sanitizeAllowedPosterUrl(existingPosterUrl);
  let posterUrl = cleanExisting;
  let isPortraitPoster = Boolean(cleanExisting);

  if (!posterUrl && imdbResult.isPortrait && imdbResult.posterUrl) {
    posterUrl = imdbResult.posterUrl;
    isPortraitPoster = true;
  }
  if (!posterUrl && imdbResult.posterUrl) {
    posterUrl = imdbResult.posterUrl;
    isPortraitPoster = imdbResult.isPortrait;
  }

  const data: OnDeviceUpcomingMedia = {
    posterUrl,
    isPortraitPoster,
    youtubeKey: null,
    previewVideoUrl: null,
    imdbId: ratingSummary.imdbId,
    imdbRating: ratingSummary.imdbRating,
    imdbVotes: ratingSummary.imdbVotes,
  };

  if (upcomingMediaCache.size >= MAX_UPCOMING_MEDIA_CACHE) {
    const oldest = upcomingMediaCache.keys().next().value;
    if (oldest) upcomingMediaCache.delete(oldest);
  }
  upcomingMediaCache.set(cacheKey, {
    expiresAt: Date.now() + ENRICHMENT_TTL_MS,
    data,
  });

  return data;
}

export async function enrichOnDeviceMoviesWithRatings(
  movies: LiveMovie[],
  maxToEnrich = movies.length,
  signal?: AbortSignal,
): Promise<LiveMovie[]> {
  const slice = movies.slice(0, maxToEnrich);
  const ratings = await runWithConcurrency(slice, 6, async (movie) => {
    if (signal?.aborted) {
      return {
        imdbId: movie.imdbId || null,
        imdbRating: movie.imdbRating ?? null,
        imdbVotes: movie.imdbVotes ?? null,
      };
    }
    return fetchOnDeviceImdbRatingSummary(
      movie.title,
      movie.releaseYear,
      movie.imdbId,
      signal,
      movie.originalTitle,
    );
  });

  return movies.map((movie, idx) => {
    const r = idx < ratings.length ? ratings[idx] : null;
    if (!r) return movie;
    return {
      ...movie,
      imdbId: r.imdbId || movie.imdbId || null,
      imdbRating: r.imdbRating ?? movie.imdbRating ?? null,
      imdbVotes: r.imdbVotes ?? movie.imdbVotes ?? null,
    };
  });
}

export async function fetchOnDeviceFilmDetails(
  cleanTitle: string,
  year: number | null,
  signal?: AbortSignal,
): Promise<FilmDetails | null> {
  const slug = toImdbSuggestionSlug(cleanTitle);
  let imdbId: string | null = null;
  let fallbackCast: string[] = [];
  let fallbackPoster: string | null = null;

  if (slug) {
    try {
      const sugRes = await fetchNativeSafe(
        `https://v3.sg.media-imdb.com/suggestion/x/${encodeURIComponent(slug)}.json`,
        {
          headers: {Accept: 'application/json', 'User-Agent': 'FilmstadenLite/1.12.0'},
          signal,
        },
        4500,
      );
      if (sugRes.ok) {
        const sugData = (await sugRes.json()) as {
          d?: {
            id?: string;
            l?: string;
            qid?: string;
            y?: number;
            s?: string;
            i?: {imageUrl?: string; width?: number; height?: number};
          }[];
        };
        const items = Array.isArray(sugData.d) ? sugData.d : [];
        const normTarget = normalizeMediaTitle(cleanTitle);
        const isMovieItem = (item: {id?: string; qid?: string}) =>
          Boolean(item.id && IMDB_ID_RE.test(item.id)) &&
          (item.qid === 'movie' || item.qid === 'tvMovie');

        const matched =
          items.find(
            (item) =>
              isMovieItem(item) &&
              item.l &&
              (normalizeMediaTitle(item.l) === normTarget ||
                titlesStronglyMatch(cleanTitle, item.l)) &&
              (!year || !item.y || Math.abs(item.y - year) <= 1),
          ) ||
          items.find(
            (item) =>
              isMovieItem(item) && (!year || !item.y || Math.abs(item.y - year) <= 1),
          ) ||
          items.find(isMovieItem);

        if (matched?.id) {
          imdbId = matched.id;
          if (typeof matched.s === 'string' && matched.s.trim()) {
            fallbackCast = matched.s
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
              .slice(0, 6);
          }
          if (matched.i?.imageUrl) {
            const resized = matched.i.imageUrl.replace(
              /\._V1_\.(jpg|jpeg|png)$/i,
              '._V1_QL75_UX600_.jpg',
            );
            fallbackPoster =
              sanitizeAllowedPosterUrl(resized) || sanitizeAllowedPosterUrl(matched.i.imageUrl);
          }
        }
      }
    } catch {

    }
  }

  const gqlResult = imdbId
    ? await fetchNativeSafe(
        'https://caching.graphql.imdb.com/',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'User-Agent': DESKTOP_CHROME_UA,
            'x-imdb-client-name': 'imdb-web-next',
          },
          body: JSON.stringify({
            query:
              'query ($id: ID!) { title(id: $id) { id ratingsSummary { aggregateRating voteCount } runtime { seconds } certificate { rating } plot { plotText { plainText } } primaryImage { url width height } genres { genres { text } } principalCredits { category { text } credits { name { nameText { text } } } } } }',
            variables: {id: imdbId},
          }),
          signal,
        },
        5500,
      )
        .then(async (r) => (r.ok ? r.json() : null))
        .catch(() => null)
    : null;

  const tNode = (
    gqlResult as {
      data?: {
        title?: {
          ratingsSummary?: {aggregateRating?: number | null; voteCount?: number | null};
          runtime?: {seconds?: number | null};
          certificate?: {rating?: string | null};
          plot?: {plotText?: {plainText?: string | null}};
          primaryImage?: {url?: string | null};
          genres?: {genres?: {text?: string | null}[]};
          principalCredits?: {
            category?: {text?: string | null};
            credits?: {name?: {nameText?: {text?: string | null}}}[];
          }[];
        };
      };
    } | null
  )?.data?.title;

  const rawGqlPoster = tNode?.primaryImage?.url || null;
  const resizedGqlPoster = rawGqlPoster
    ? rawGqlPoster.replace(/\._V1_\.(jpg|jpeg|png)$/i, '._V1_QL75_UX600_.jpg')
    : null;
  const posterUrl =
    sanitizeAllowedPosterUrl(resizedGqlPoster) ||
    sanitizeAllowedPosterUrl(rawGqlPoster) ||
    fallbackPoster;

  let director: string | null = null;
  let writers: string[] = [];
  let cast: string[] = [];

  for (const group of tNode?.principalCredits || []) {
    const cat = (group.category?.text || '').toLowerCase();
    const names = (group.credits || [])
      .map((c) => c.name?.nameText?.text?.trim() || '')
      .filter(Boolean);
    if (names.length === 0) continue;
    if (cat.includes('director') && !director) {
      director = names.slice(0, 2).join(', ');
    } else if (cat.includes('writer') && writers.length === 0) {
      writers = names.slice(0, 3);
    } else if ((cat.includes('star') || cat.includes('cast')) && cast.length === 0) {
      cast = names.slice(0, 6);
    }
  }
  if (cast.length === 0) {
    cast = fallbackCast;
  }

  let runtimeMinutes: number | null = null;
  const runtimeSec = tNode?.runtime?.seconds;
  if (typeof runtimeSec === 'number' && runtimeSec > 60) {
    runtimeMinutes = Math.round(runtimeSec / 60);
  }

  const ageRating: string | null =
    typeof tNode?.certificate?.rating === 'string' && tNode.certificate.rating.trim()
      ? tNode.certificate.rating.trim().slice(0, 20)
      : null;

  const genres = (tNode?.genres?.genres || [])
    .map((g) => g.text?.trim() || '')
    .filter(Boolean)
    .slice(0, 4);

  const synopsis: string | null =
    typeof tNode?.plot?.plotText?.plainText === 'string' && tNode.plot.plotText.plainText.trim()
      ? tNode.plot.plotText.plainText.trim().slice(0, 500)
      : null;

  const aggRating = tNode?.ratingsSummary?.aggregateRating;
  const voteCount = tNode?.ratingsSummary?.voteCount;
  const imdbRating =
    typeof aggRating === 'number' && aggRating > 0 && aggRating <= 10
      ? Math.round(aggRating * 10) / 10
      : null;
  const imdbVotes = typeof voteCount === 'number' && voteCount > 0 ? voteCount : null;

  if (!imdbId && !posterUrl && !synopsis && !director && cast.length === 0) {
    return null;
  }

  return {
    imdbId,
    imdbRating,
    imdbVotes,
    runtimeMinutes,
    ageRating,
    genres,
    director,
    writers,
    cast,
    synopsis,
    posterUrl,
    youtubeKey: null,
    previewVideoUrl: null,
    imdbUrl: imdbId ? `https://www.imdb.com/title/${encodeURIComponent(imdbId)}/` : null,
  };
}
