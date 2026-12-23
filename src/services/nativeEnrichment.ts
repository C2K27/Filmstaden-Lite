// 100% On-device media enrichment engine for standalone Android APK (via CapacitorHttp)
// Mirrors server.ts live IMDb ratings, IMDb portrait posters, full film details, and official YouTube trailers.

import type {FilmDetails, LiveMovie} from '../types/cinema';
import {fetchNativeSafe} from './runtime';

const YOUTUBE_KEY_RE = /^[A-Za-z0-9_-]{11}$/;
const IMDB_ID_RE = /^tt\d{5,12}$/i;
const ALLOWED_POSTER_HOST_RE =
  /^(is[1-5]-ssl\.mzstatic\.com|upload\.wikimedia\.org|m\.media-amazon\.com|wp3-prod-bucket\.s3\.eu-central-1\.amazonaws\.com|catalog\.cinema-api\.com|image\.tmdb\.org)$/i;
const ALLOWED_VIDEO_HOST_RE =
  /^(video-ssl\.itunes\.apple\.com|mvod\.itunes\.apple\.com|audio-ssl\.itunes\.apple\.com)$/i;

const FAKE_TRAILER_REJECT_RE =
  /\b(concept|fan[\s-]?made|fan[\s-]?trailer|fake|parody|spoof|ai[\s-]?generated|ai[\s-]?trailer|reaction|reacts|breakdown|explained|review|recap|ending explained|pitch meeting|honest trailer|ost|soundtrack|theme song|music video|lyric|full movie|behind the scenes|interview|podcast|cast reveal|announcement|rumor|leak|theory|analysis|mashup|edit|tribute|gameplay|walkthrough|episode|season \d+|screen culture|kh studio|royal trailer|teaserspro|stryder hd|ultra trailers|darth trailer|multiverse of trailers|visual studio|trailer expo|cycu1)\b/i;

const OFFICIAL_TRAILER_CHANNEL_RE =
  /\b(sony pictures|warner bros|universal pictures|paramount pictures|walt disney|disney|pixar|marvel|dc\b|20th century|searchlight|focus features|a24|neon|lionsgate|amazon mgm|mgm|apple tv|netflix|prime video|hulu|peacock|max\b|hbo|blumhouse|miramax|mubi|vertical|ifc films|magnolia|roadside attractions|bleecker street|angel studios|studiocanal|working title|briarcliff|saban|shout|filmstaden|sf studios|nordisk film|rotten tomatoes trailers|ign\b|kinocheck|one media|joblo|movieclips|filmselect|entertainment tonight|fandango|fandango at home)\b/i;

const TRAILER_KEYWORD_RE = /\b(trailer|teaser|first look|official look|sneak peek)\b/i;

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

interface ItunesSearchItem {
  kind?: string;
  trackName?: string;
  artistName?: string;
  longDescription?: string;
  shortDescription?: string;
  primaryGenreName?: string;
  releaseDate?: string;
  trackTimeMillis?: number;
  contentAdvisoryRating?: string;
  artworkUrl100?: string;
  previewUrl?: string;
}

const imdbRatingCache = new Map<string, {expiresAt: number; data: OnDeviceImdbRatingSummary}>();
const upcomingMediaCache = new Map<string, {expiresAt: number; data: OnDeviceUpcomingMedia}>();

function sanitizePosterUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const u = new URL(raw);
    if (
      u.protocol !== 'https:' ||
      u.username ||
      u.password ||
      !ALLOWED_POSTER_HOST_RE.test(u.hostname)
    ) {
      return null;
    }
    return u.toString();
  } catch {
    return null;
  }
}

function sanitizeVideoUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const u = new URL(raw);
    if (
      u.protocol !== 'https:' ||
      u.username ||
      u.password ||
      !ALLOWED_VIDEO_HOST_RE.test(u.hostname)
    ) {
      return null;
    }
    return u.toString();
  } catch {
    return null;
  }
}

function sanitizeYoutubeKey(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return YOUTUBE_KEY_RE.test(trimmed) ? trimmed : null;
}

export function normalizeMediaTitle(title: string): string {
  return title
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

function parseDurationSeconds(text?: string | null): number | null {
  if (!text || typeof text !== 'string') return null;
  const parts = text
    .trim()
    .split(':')
    .map((p) => Number(p));
  if (parts.some((n) => Number.isNaN(n) || n < 0)) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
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

export async function fetchOnDeviceImdbRatingSummary(
  title: string,
  releaseYear: number | null,
  knownImdbId?: string | null,
  signal?: AbortSignal,
): Promise<OnDeviceImdbRatingSummary> {
  const cacheKey = `${normalizeMediaTitle(title)}:${releaseYear || ''}`;
  const cached = imdbRatingCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  let imdbId: string | null = knownImdbId && IMDB_ID_RE.test(knownImdbId) ? knownImdbId : null;

  if (!imdbId) {
    const slug = toImdbSuggestionSlug(title);
    if (slug) {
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
        if (res.ok) {
          const data = (await res.json()) as {
            d?: {id?: string; l?: string; qid?: string; y?: number}[];
          };
          const items = Array.isArray(data.d) ? data.d : [];
          const normTarget = normalizeMediaTitle(title);
          const isMovieItem = (item: {id?: string; qid?: string}) =>
            Boolean(item.id && IMDB_ID_RE.test(item.id)) &&
            (item.qid === 'movie' || item.qid === 'tvMovie');

          const matched =
            items.find(
              (item) =>
                isMovieItem(item) &&
                item.l &&
                (normalizeMediaTitle(item.l) === normTarget ||
                  titlesStronglyMatch(title, item.l)) &&
                (!releaseYear || !item.y || Math.abs(item.y - releaseYear) <= 1),
            ) ||
            items.find(
              (item) =>
                isMovieItem(item) &&
                item.l &&
                (normalizeMediaTitle(item.l) === normTarget ||
                  titlesStronglyMatch(title, item.l)),
            ) ||
            items.find(
              (item) =>
                isMovieItem(item) &&
                (!releaseYear || !item.y || Math.abs(item.y - releaseYear) <= 1),
            );
          if (matched?.id) {
            imdbId = matched.id;
          }
        }
      } catch {
        // Ignore transient IMDb suggestion failures
      }
    }
  }

  const rating = imdbId
    ? await fetchImdbGraphqlRatingById(imdbId, signal)
    : {imdbRating: null, imdbVotes: null};

  const summary: OnDeviceImdbRatingSummary = {
    imdbId,
    imdbRating: rating.imdbRating,
    imdbVotes: rating.imdbVotes,
  };

  if (imdbRatingCache.size >= MAX_RATING_CACHE) {
    const oldest = imdbRatingCache.keys().next().value;
    if (oldest) imdbRatingCache.delete(oldest);
  }
  imdbRatingCache.set(cacheKey, {
    expiresAt: Date.now() + ENRICHMENT_TTL_MS,
    data: summary,
  });

  return summary;
}

export async function fetchOnDeviceImdbUpcomingPoster(
  title: string,
  releaseYear: number | null,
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
    const posterUrl = resized ? sanitizePosterUrl(resized) || sanitizePosterUrl(rawUrl) : null;
    const isPortrait = Boolean(
      best.i?.height && best.i?.width && best.i.height >= best.i.width * 1.05,
    );
    return {imdbId: best.id || null, posterUrl, isPortrait};
  } catch {
    return {imdbId: null, posterUrl: null, isPortrait: false};
  }
}

interface YoutubeVideoCandidate {
  videoId?: string;
  title?: {runs?: {text?: string}[]; simpleText?: string};
  ownerText?: {runs?: {text?: string}[]};
  longBylineText?: {runs?: {text?: string}[]};
  shortBylineText?: {runs?: {text?: string}[]};
  ownerBadges?: {metadataBadgeRenderer?: {style?: string}}[];
  lengthText?: {simpleText?: string; runs?: {text?: string}[]};
}

function extractYoutubeInitialDataJson(html: string): Record<string, unknown> | null {
  const patterns = [
    /var ytInitialData = (\{[\s\S]*?\});<\/script>/,
    /window\["ytInitialData"\] = (\{[\s\S]*?\});<\/script>/,
    /ytInitialData\s*=\s*(\{[\s\S]*?\});\s*(?:<\/script>|var |window\.)/,
  ];
  for (const re of patterns) {
    const match = html.match(re);
    if (match?.[1]) {
      try {
        return JSON.parse(match[1]) as Record<string, unknown>;
      } catch {
        // Try next pattern
      }
    }
  }
  return null;
}

function extractYoutubeCandidates(json: Record<string, unknown>): YoutubeVideoCandidate[] {
  const results: YoutubeVideoCandidate[] = [];
  const contents = json.contents as Record<string, unknown> | undefined;
  const twoCol = contents?.twoColumnSearchResultsRenderer as
    | {
        primaryContents?: {
          sectionListRenderer?: {
            contents?: {itemSectionRenderer?: {contents?: {videoRenderer?: YoutubeVideoCandidate}[]}}[];
          };
        };
      }
    | undefined;

  const desktopSections = twoCol?.primaryContents?.sectionListRenderer?.contents || [];
  for (const sec of desktopSections) {
    for (const item of sec.itemSectionRenderer?.contents || []) {
      if (item.videoRenderer?.videoId) {
        results.push(item.videoRenderer);
      }
    }
  }

  // Fallback for mobile markup if YouTube ever serves singleColumnSearchResultsRenderer
  if (results.length === 0) {
    const singleCol = contents?.sectionListRenderer as
      | {
          contents?: {
            itemSectionRenderer?: {
              contents?: {
                compactVideoRenderer?: YoutubeVideoCandidate;
                videoWithContextRenderer?: YoutubeVideoCandidate;
                videoRenderer?: YoutubeVideoCandidate;
              }[];
            };
          }[];
        }
      | undefined;
    for (const sec of singleCol?.contents || []) {
      for (const item of sec.itemSectionRenderer?.contents || []) {
        const vr =
          item.videoRenderer || item.compactVideoRenderer || item.videoWithContextRenderer;
        if (vr?.videoId) {
          results.push(vr);
        }
      }
    }
  }

  return results;
}

export async function fetchOnDeviceYoutubeTrailer(
  title: string,
  releaseYear: number | null,
  studio: string | null,
  director: string | null,
  signal?: AbortSignal,
): Promise<string | null> {
  const query = `${title} ${releaseYear || ''} official trailer`.trim();
  try {
    const res = await fetchNativeSafe(
      `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`,
      {
        headers: {
          Accept: 'text/html,application/xhtml+xml',
          'User-Agent': DESKTOP_CHROME_UA,
          'Accept-Language': 'en-US,en;q=0.9',
          // Standard non-personalized YouTube consent cookie so EU/Swedish mobile IPs receive search HTML directly
          Cookie: 'SOCS=CAESEwgDEgk0ODE3Nzk3MjQaAmVuIAEaBgiA_LyaBg',
        },
        signal,
      },
      6000,
    );
    if (!res.ok) return null;
    const html = await res.text();
    const json = extractYoutubeInitialDataJson(html);
    if (!json) return null;

    const candidates = extractYoutubeCandidates(json);
    const normMovie = normalizeMediaTitle(title);
    const movieWords = normMovie.split(' ').filter(Boolean);
    const isShortAmbiguousTitle = movieWords.length <= 1 || normMovie.length <= 7;
    const normStudio = studio ? normalizeMediaTitle(studio) : '';
    const normDirector = director ? normalizeMediaTitle(director) : '';

    let bestId: string | null = null;
    let bestScore = 0;
    let inspected = 0;

    for (const vr of candidates) {
      if (!vr.videoId) continue;
      inspected++;
      if (inspected > 14) break;

      const videoId = sanitizeYoutubeKey(vr.videoId);
      if (!videoId) continue;

      const vTitle = (
        vr.title?.simpleText ||
        (vr.title?.runs || []).map((r) => r.text || '').join('')
      ).trim();
      const channelRuns =
        vr.ownerText?.runs || vr.longBylineText?.runs || vr.shortBylineText?.runs || [];
      const channel = channelRuns.map((r) => r.text || '').join('').trim();

      if (!vTitle || !TRAILER_KEYWORD_RE.test(vTitle)) continue;
      if (FAKE_TRAILER_REJECT_RE.test(vTitle) || FAKE_TRAILER_REJECT_RE.test(channel)) {
        continue;
      }

      const durText =
        vr.lengthText?.simpleText || (vr.lengthText?.runs || []).map((r) => r.text || '').join('');
      const durSec = parseDurationSeconds(durText);
      if (durSec !== null && (durSec < 18 || durSec > 300)) continue;

      if (!titlesStronglyMatch(title, vTitle)) continue;

      // Reject trailers that explicitly reference a different release year
      if (releaseYear) {
        const yearsInTitle = [...vTitle.matchAll(/\b(19\d{2}|20\d{2})\b/g)].map((m) =>
          Number(m[1]),
        );
        if (
          yearsInTitle.length > 0 &&
          !yearsInTitle.some((y) => Math.abs(y - releaseYear) <= 1)
        ) {
          continue;
        }
      }

      const isVerified = Boolean(
        (vr.ownerBadges || []).some((b) =>
          /VERIFIED|OFFICIAL/i.test(b.metadataBadgeRenderer?.style || ''),
        ),
      );
      const isKnownOfficialChannel = OFFICIAL_TRAILER_CHANNEL_RE.test(channel);
      const normChannel = normalizeMediaTitle(channel);
      const normVTitle = normalizeMediaTitle(vTitle);
      const matchesStudio =
        normStudio.length >= 3 &&
        (normChannel.includes(normStudio.split(' ')[0]) || normStudio.includes(normChannel));
      const matchesDirector =
        normDirector.length >= 4 &&
        (normVTitle.includes(normDirector) || normChannel.includes(normDirector));
      const hasYearInTitle = Boolean(
        releaseYear &&
          (vTitle.includes(String(releaseYear)) || vTitle.includes(String(releaseYear - 1))),
      );

      if (
        isShortAmbiguousTitle &&
        !hasYearInTitle &&
        !isKnownOfficialChannel &&
        !matchesStudio &&
        !matchesDirector
      ) {
        continue;
      }

      let score = 0;
      if (/\bofficial\b/i.test(vTitle)) score += 4;
      if (/\btrailer\b/i.test(vTitle)) score += 3;
      else if (/\bteaser|first look|sneak peek\b/i.test(vTitle)) score += 2;
      if (isKnownOfficialChannel) score += 4;
      if (isVerified) score += 2;
      if (matchesStudio) score += 3;
      if (matchesDirector) score += 2;
      if (hasYearInTitle) score += 2;
      if (durSec !== null && durSec >= 45 && durSec <= 210) score += 1;

      if (score > bestScore) {
        bestScore = score;
        bestId = videoId;
      }
    }

    return bestScore >= 6 ? bestId : null;
  } catch {
    return null;
  }
}

export async function fetchOnDeviceItunesMedia(
  title: string,
  releaseYear: number | null,
  country: 'us' | 'se' = 'us',
  signal?: AbortSignal,
): Promise<{
  posterUrl: string | null;
  previewVideoUrl: string | null;
  item: ItunesSearchItem | null;
}> {
  try {
    const res = await fetchNativeSafe(
      `https://itunes.apple.com/search?term=${encodeURIComponent(title)}&media=movie&country=${country}&limit=6`,
      {headers: {Accept: 'application/json'}, signal},
      4500,
    );
    if (!res.ok) return {posterUrl: null, previewVideoUrl: null, item: null};
    const data = (await res.json()) as {results?: ItunesSearchItem[]};
    const items = Array.isArray(data.results) ? data.results : [];
    const normTarget = normalizeMediaTitle(title);

    const match =
      items.find((item) => {
        if (item.kind !== 'feature-movie' || !item.trackName) return false;
        const normItem = normalizeMediaTitle(item.trackName);
        if (normItem !== normTarget && !titlesStronglyMatch(title, item.trackName)) return false;
        const y = item.releaseDate ? Number(item.releaseDate.slice(0, 4)) : null;
        if (releaseYear && y && !Number.isNaN(y) && Math.abs(y - releaseYear) > 1) return false;
        return true;
      }) || null;

    if (!match) return {posterUrl: null, previewVideoUrl: null, item: null};
    const rawPoster = match.artworkUrl100
      ? match.artworkUrl100.replace(/\/\d+x\d+bb\.(jpg|png)$/i, '/600x900bb.jpg')
      : null;
    return {
      posterUrl: sanitizePosterUrl(rawPoster),
      previewVideoUrl: sanitizeVideoUrl(match.previewUrl),
      item: match,
    };
  } catch {
    return {posterUrl: null, previewVideoUrl: null, item: null};
  }
}

export async function enrichOnDeviceUpcomingFilm(
  item: {title: string; studio: string | null; director: string | null},
  releaseYear: number | null,
  wikiPosterUrl: string | null,
): Promise<OnDeviceUpcomingMedia> {
  const cacheKey = `${normalizeMediaTitle(item.title)}:${releaseYear || ''}`;
  const cached = upcomingMediaCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const [imdbResult, youtubeKey] = await Promise.all([
    fetchOnDeviceImdbUpcomingPoster(item.title, releaseYear),
    fetchOnDeviceYoutubeTrailer(item.title, releaseYear, item.studio, item.director),
  ]);

  const ratingSummary = imdbResult.imdbId
    ? await fetchOnDeviceImdbRatingSummary(item.title, releaseYear, imdbResult.imdbId)
    : {imdbId: null, imdbRating: null, imdbVotes: null};

  let posterUrl = imdbResult.isPortrait ? imdbResult.posterUrl : null;
  let isPortraitPoster = imdbResult.isPortrait;
  const wikiIsCleanPoster = Boolean(wikiPosterUrl && !/\.svg(\.png)?(\?|$)/i.test(wikiPosterUrl));

  if (!posterUrl && wikiIsCleanPoster) {
    posterUrl = wikiPosterUrl;
  }
  if (!posterUrl && imdbResult.posterUrl) {
    posterUrl = imdbResult.posterUrl;
  }

  let previewVideoUrl: string | null = null;
  if (!posterUrl || !youtubeKey) {
    const itunes = await fetchOnDeviceItunesMedia(item.title, releaseYear, 'us');
    if (!posterUrl && itunes.posterUrl) {
      posterUrl = itunes.posterUrl;
      isPortraitPoster = true;
    }
    if (!youtubeKey && itunes.previewVideoUrl) {
      previewVideoUrl = itunes.previewVideoUrl;
    }
  }

  if (!posterUrl && wikiPosterUrl) {
    posterUrl = wikiPosterUrl;
  }

  const data: OnDeviceUpcomingMedia = {
    posterUrl,
    isPortraitPoster,
    youtubeKey,
    previewVideoUrl,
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
  maxToEnrich = 18,
  signal?: AbortSignal,
): Promise<LiveMovie[]> {
  const slice = movies.slice(0, maxToEnrich);
  const ratings = await runWithConcurrency(slice, 5, async (movie) => {
    if (signal?.aborted) {
      return {imdbId: movie.imdbId || null, imdbRating: movie.imdbRating ?? null, imdbVotes: movie.imdbVotes ?? null};
    }
    return fetchOnDeviceImdbRatingSummary(movie.title, movie.releaseYear, movie.imdbId, signal);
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
  needTrailer: boolean,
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
            fallbackPoster = sanitizePosterUrl(resized) || sanitizePosterUrl(matched.i.imageUrl);
          }
        }
      }
    } catch {
      // Continue to GraphQL/YouTube/iTunes fallbacks
    }
  }

  const [gqlResult, ytKey] = await Promise.all([
    imdbId
      ? fetchNativeSafe(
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
      : Promise.resolve(null),
    needTrailer
      ? fetchOnDeviceYoutubeTrailer(cleanTitle, year, null, null, signal)
      : Promise.resolve(null),
  ]);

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
  let posterUrl =
    sanitizePosterUrl(resizedGqlPoster) || sanitizePosterUrl(rawGqlPoster) || fallbackPoster;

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

  let ageRating: string | null =
    typeof tNode?.certificate?.rating === 'string' && tNode.certificate.rating.trim()
      ? tNode.certificate.rating.trim().slice(0, 20)
      : null;

  let genres = (tNode?.genres?.genres || [])
    .map((g) => g.text?.trim() || '')
    .filter(Boolean)
    .slice(0, 4);

  let synopsis: string | null =
    typeof tNode?.plot?.plotText?.plainText === 'string' && tNode.plot.plotText.plainText.trim()
      ? tNode.plot.plotText.plainText.trim().slice(0, 500)
      : null;

  let previewVideoUrl: string | null = null;

  // Fill any missing media or metadata from Apple iTunes (Sweden first, then US)
  if (!posterUrl || (needTrailer && !ytKey) || !synopsis || !runtimeMinutes || !director) {
    const itunesSe = await fetchOnDeviceItunesMedia(cleanTitle, year, 'se', signal);
    const itunes =
      itunesSe.item || itunesSe.posterUrl || itunesSe.previewVideoUrl
        ? itunesSe
        : await fetchOnDeviceItunesMedia(cleanTitle, year, 'us', signal);

    if (!posterUrl && itunes.posterUrl) posterUrl = itunes.posterUrl;
    if (needTrailer && !ytKey && itunes.previewVideoUrl) {
      previewVideoUrl = itunes.previewVideoUrl;
    }
    if (!runtimeMinutes && itunes.item?.trackTimeMillis) {
      runtimeMinutes = Math.max(1, Math.round(itunes.item.trackTimeMillis / 60000));
    }
    if (!ageRating && itunes.item?.contentAdvisoryRating?.trim()) {
      ageRating = itunes.item.contentAdvisoryRating.trim().slice(0, 20);
    }
    if (genres.length === 0 && itunes.item?.primaryGenreName?.trim()) {
      genres = [itunes.item.primaryGenreName.trim()];
    }
    if (!director && itunes.item?.artistName?.trim()) {
      director = itunes.item.artistName.trim();
    }
    if (!synopsis) {
      const itunesPlot = (itunes.item?.longDescription || itunes.item?.shortDescription || '').trim();
      if (itunesPlot) synopsis = itunesPlot.slice(0, 500);
    }
  }

  const aggRating = tNode?.ratingsSummary?.aggregateRating;
  const voteCount = tNode?.ratingsSummary?.voteCount;
  const imdbRating =
    typeof aggRating === 'number' && aggRating > 0 && aggRating <= 10
      ? Math.round(aggRating * 10) / 10
      : null;
  const imdbVotes = typeof voteCount === 'number' && voteCount > 0 ? voteCount : null;

  if (
    !imdbId &&
    !posterUrl &&
    !ytKey &&
    !previewVideoUrl &&
    !synopsis &&
    !director &&
    cast.length === 0
  ) {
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
    youtubeKey: ytKey,
    previewVideoUrl,
    imdbUrl: imdbId ? `https://www.imdb.com/title/${encodeURIComponent(imdbId)}/` : null,
  };
}
