import type {FilmDetails, LiveMovie, ResolvedLanguage} from '../types/cinema';
import {
  enrichOnDeviceMoviesWithRatings,
  enrichOnDeviceUpcomingFilm,
  fetchOnDeviceFilmDetails,
  runWithConcurrency,
} from './nativeEnrichment';
import {fetchApiResponse, fetchNativeSafe, hasServerApi} from './runtime';

const MOVIES_CACHE_PREFIX = 'fslite_live_movies_v5_';
const LEGACY_MOVIES_CACHE_PREFIXES = [
  'fslite_live_movies_v1_',
  'fslite_live_movies_v2_',
  'fslite_live_movies_v3_',
  'fslite_live_movies_v4_',
];
const UPCOMING_CACHE_PREFIX = 'fslite_upcoming_movies_v7_';
const LEGACY_UPCOMING_CACHE_PREFIXES = [
  'fslite_upcoming_movies_v1_',
  'fslite_upcoming_movies_v2_',
  'fslite_upcoming_movies_v3_',
  'fslite_upcoming_movies_v4_',
  'fslite_upcoming_movies_v5_',
  'fslite_upcoming_movies_v6_',
];
const UPCOMING_TARGET_COUNT = 44;
const UPCOMING_CANDIDATE_POOL_LIMIT = 68;
const WIKI_EXTRACT_BATCH_SIZE = 20;
export const LIVE_MOVIES_FRESH_MS = 15 * 60 * 1000;
export const UPCOMING_MOVIES_FRESH_MS = 30 * 60 * 1000;
const YOUTUBE_KEY_RE = /^[A-Za-z0-9_-]{11}$/;
const ALLOWED_POSTER_HOST_RE =
  /^(is[1-5]-ssl\.mzstatic\.com|upload\.wikimedia\.org|m\.media-amazon\.com)$/i;
const ALLOWED_VIDEO_HOST_RE =
  /^(video-ssl\.itunes\.apple\.com|mvod\.itunes\.apple\.com|audio-ssl\.itunes\.apple\.com)$/i;

export interface LiveMoviesPayload {
  provider: 'apple' | 'upcoming';
  updatedAt: string;
  movies: LiveMovie[];
}

export function isValidYoutubeKey(key?: string | null): key is string {
  return typeof key === 'string' && YOUTUBE_KEY_RE.test(key.trim());
}

export function isSafeVideoUrl(raw?: string | null): raw is string {
  if (!raw || typeof raw !== 'string') return false;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && !u.username && !u.password;
  } catch {
    return false;
  }
}

function sanitizeDirectPosterUrl(raw?: string | null): string | null {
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

function sanitizeDirectVideoUrl(raw?: string | null): string | null {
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

export function buildPrivacyYoutubeEmbedUrl(
  youtubeKey: string,
  options: {autoplay: boolean; muted: boolean; enableJsApi?: boolean},
): string | null {
  if (!isValidYoutubeKey(youtubeKey)) return null;
  const params = new URLSearchParams({
    rel: '0',
    modestbranding: '1',
    playsinline: '1',
    iv_load_policy: '3',
    autoplay: options.autoplay ? '1' : '0',
    mute: options.muted ? '1' : '0',
  });
  if (options.enableJsApi !== false) {
    params.set('enablejsapi', '1');
    params.set('widgetid', '1');
    if (typeof window !== 'undefined' && window.location?.origin?.startsWith('http')) {
      params.set('origin', window.location.origin);
    }
  }
  return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(youtubeKey.trim())}?${params.toString()}`;
}

export function isCatalogPayloadStale(
  payload: LiveMoviesPayload | null,
  maxAgeMs: number,
  requireSameDay = false,
): boolean {
  if (!payload || !payload.updatedAt) return true;
  const updatedMs = Date.parse(payload.updatedAt);
  if (Number.isNaN(updatedMs)) return true;
  if (Date.now() - updatedMs >= maxAgeMs) return true;
  if (requireSameDay) {
    const todayISO = new Date().toISOString().slice(0, 10);
    if (payload.updatedAt.slice(0, 10) !== todayISO) return true;
    if (payload.movies.some((m) => Boolean(m.releaseDateISO && m.releaseDateISO < todayISO))) {
      return true;
    }
  }
  return false;
}

function purgeLegacyCatalogCaches(): void {
  try {
    for (const prefix of LEGACY_MOVIES_CACHE_PREFIXES) {
      localStorage.removeItem(`${prefix}sv`);
      localStorage.removeItem(`${prefix}en`);
    }
    for (const prefix of LEGACY_UPCOMING_CACHE_PREFIXES) {
      localStorage.removeItem(`${prefix}sv`);
      localStorage.removeItem(`${prefix}en`);
    }
  } catch {
    // Ignore storage unavailability
  }
}

export function loadCachedLiveMovies(lang: ResolvedLanguage): LiveMoviesPayload | null {
  try {
    const raw = localStorage.getItem(`${MOVIES_CACHE_PREFIX}${lang}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LiveMoviesPayload;
    if (!parsed || !Array.isArray(parsed.movies)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveCachedLiveMovies(lang: ResolvedLanguage, payload: LiveMoviesPayload): void {
  try {
    purgeLegacyCatalogCaches();
    localStorage.setItem(`${MOVIES_CACHE_PREFIX}${lang}`, JSON.stringify(payload));
  } catch {
    // Ignore quota errors gracefully
  }
}

export function clearCachedLiveMovies(): void {
  localStorage.removeItem(`${MOVIES_CACHE_PREFIX}sv`);
  localStorage.removeItem(`${MOVIES_CACHE_PREFIX}en`);
  localStorage.removeItem(`${UPCOMING_CACHE_PREFIX}sv`);
  localStorage.removeItem(`${UPCOMING_CACHE_PREFIX}en`);
  purgeLegacyCatalogCaches();
}

export function loadCachedUpcomingMovies(lang: ResolvedLanguage): LiveMoviesPayload | null {
  try {
    const raw = localStorage.getItem(`${UPCOMING_CACHE_PREFIX}${lang}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LiveMoviesPayload;
    if (!parsed || !Array.isArray(parsed.movies) || parsed.movies.length === 0) return null;
    const todayISO = new Date().toISOString().slice(0, 10);
    const futureMovies = parsed.movies.filter(
      (m) => !m.releaseDateISO || m.releaseDateISO >= todayISO,
    );
    if (futureMovies.length === 0) return null;
    // Drop stale cache snapshots that contain zero posters and zero trailers
    const hasAnyMedia = futureMovies.some((m) => Boolean(m.posterUrl || m.hasTrailer));
    if (!hasAnyMedia) return null;
    return {...parsed, movies: futureMovies};
  } catch {
    return null;
  }
}

export function saveCachedUpcomingMovies(
  lang: ResolvedLanguage,
  payload: LiveMoviesPayload,
): void {
  try {
    purgeLegacyCatalogCaches();
    localStorage.setItem(`${UPCOMING_CACHE_PREFIX}${lang}`, JSON.stringify(payload));
  } catch {
    // Ignore quota errors gracefully
  }
}

interface AppleRssEntry {
  id?: {attributes?: {'im:id'?: string}};
  'im:name'?: {label?: string};
  'im:artist'?: {label?: string};
  category?: {attributes?: {label?: string}};
  'im:releaseDate'?: {label?: string};
  summary?: {label?: string};
  'im:image'?: {label?: string}[];
  link?: {attributes?: {rel?: string; type?: string; href?: string}}[];
}

interface ItunesSearchItem {
  kind?: string;
  trackId?: number;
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

// 100% self-contained on-device Sweden Now Playing fetch + live IMDb ratings (via CapacitorHttp)
async function fetchDirectSwedenMovies(lang: ResolvedLanguage): Promise<LiveMoviesPayload> {
  const res = await fetchNativeSafe(
    'https://itunes.apple.com/se/rss/topmovies/limit=40/json',
    {headers: {Accept: 'application/json'}},
    8000,
  );
  if (!res.ok) throw new Error(`DIRECT_HTTP_${res.status}`);
  const data = (await res.json()) as {feed?: {entry?: AppleRssEntry[]}};
  const entries = Array.isArray(data.feed?.entry) ? data.feed.entry : [];

  const movies: LiveMovie[] = [];
  for (const entry of entries.slice(0, 20)) {
    const idVal = entry.id?.attributes?.['im:id']?.trim();
    const title = entry['im:name']?.label?.trim();
    if (!idVal || !title) continue;
    const images = Array.isArray(entry['im:image']) ? entry['im:image'] : [];
    const largestImg = images[images.length - 1]?.label || null;
    const highResPoster = largestImg
      ? largestImg.replace(/\/\d+x\d+bb\.(png|jpg)$/i, '/600x900bb.jpg')
      : null;
    const links = Array.isArray(entry.link) ? entry.link : [];
    const videoLink = links.find(
      (l) =>
        l.attributes?.rel === 'enclosure' ||
        (l.attributes?.type && l.attributes.type.toLowerCase().startsWith('video/')),
    );
    const previewVideoUrl = sanitizeDirectVideoUrl(videoLink?.attributes?.href);
    const rawDate = entry['im:releaseDate']?.label || '';
    const year = rawDate ? Number(rawDate.slice(0, 4)) : null;

    movies.push({
      id: `apple:${idVal}`,
      provider: 'apple',
      title,
      originalTitle: title,
      synopsis: (entry.summary?.label || '').trim(),
      runtimeMinutes: null,
      genre: (
        entry.category?.attributes?.label || (lang === 'sv' ? 'Spelfilm' : 'Feature Film')
      ).trim(),
      releaseYear: year && !Number.isNaN(year) ? year : null,
      director: entry['im:artist']?.label?.trim() || null,
      posterUrl: sanitizeDirectPosterUrl(highResPoster),
      officialSearchUrl: `https://www.filmstaden.se/sok/?q=${encodeURIComponent(title)}`,
      previewVideoUrl,
      youtubeKey: null,
      hasTrailer: Boolean(previewVideoUrl),
    });
  }

  const enrichedMovies = await enrichOnDeviceMoviesWithRatings(movies, 20);

  return {
    provider: 'apple',
    updatedAt: new Date().toISOString(),
    movies: enrichedMovies,
  };
}

async function searchDirectSwedenMovies(
  queryText: string,
  lang: ResolvedLanguage,
  signal?: AbortSignal,
): Promise<LiveMoviesPayload> {
  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(queryText)}&country=se&limit=40`;
  const res = await fetchNativeSafe(url, {headers: {Accept: 'application/json'}, signal}, 7500);
  if (!res.ok) throw new Error(`DIRECT_SEARCH_HTTP_${res.status}`);
  const data = (await res.json()) as {results?: ItunesSearchItem[]};
  const items = Array.isArray(data.results) ? data.results : [];
  const lowerQ = queryText.toLowerCase();
  const seen = new Set<number>();
  const movies: LiveMovie[] = [];

  for (const item of items) {
    if (
      item.kind !== 'feature-movie' ||
      !item.trackId ||
      !item.trackName ||
      seen.has(item.trackId)
    ) {
      continue;
    }
    seen.add(item.trackId);
    const title = item.trackName.trim();
    const rawPoster = item.artworkUrl100
      ? item.artworkUrl100.replace(/\/\d+x\d+bb\.(jpg|png)$/i, '/600x900bb.jpg')
      : null;
    const previewVideoUrl = sanitizeDirectVideoUrl(item.previewUrl);
    const year = item.releaseDate ? Number(item.releaseDate.slice(0, 4)) : null;
    const runtimeMinutes = item.trackTimeMillis
      ? Math.max(1, Math.round(item.trackTimeMillis / 60000))
      : null;

    movies.push({
      id: `apple:${item.trackId}`,
      provider: 'apple',
      title,
      originalTitle: title,
      synopsis: (item.longDescription || item.shortDescription || '').trim(),
      runtimeMinutes,
      genre: (item.primaryGenreName || (lang === 'sv' ? 'Spelfilm' : 'Feature Film')).trim(),
      releaseYear: year && !Number.isNaN(year) ? year : null,
      director: item.artistName?.trim() || null,
      posterUrl: sanitizeDirectPosterUrl(rawPoster),
      officialSearchUrl: `https://www.filmstaden.se/sok/?q=${encodeURIComponent(title)}`,
      previewVideoUrl,
      youtubeKey: null,
      hasTrailer: Boolean(previewVideoUrl),
    });
  }

  movies.sort((a, b) => {
    const aExact = a.title.toLowerCase().includes(lowerQ) ? 0 : 1;
    const bExact = b.title.toLowerCase().includes(lowerQ) ? 0 : 1;
    if (aExact !== bExact) return aExact - bExact;
    const aTr = a.hasTrailer ? 0 : 1;
    const bTr = b.hasTrailer ? 0 : 1;
    if (aTr !== bTr) return aTr - bTr;
    return (b.releaseYear || 0) - (a.releaseYear || 0);
  });

  const topResults = movies.slice(0, 24);
  const enriched = await enrichOnDeviceMoviesWithRatings(topResults, 12, signal);

  return {
    provider: 'apple',
    updatedAt: new Date().toISOString(),
    movies: enriched,
  };
}

export async function fetchLiveMovies(
  lang: ResolvedLanguage,
  forceRefresh = false,
): Promise<LiveMoviesPayload> {
  if (hasServerApi()) {
    const query = new URLSearchParams({lang, v: '4'});
    if (forceRefresh) query.set('refresh', '1');
    try {
      const res = await fetchApiResponse(`/api/movies?${query.toString()}`, {
        cache: 'no-store',
      });
      const contentType = res.headers.get('content-type') || '';
      if (res.ok && contentType.includes('application/json')) {
        const data = (await res.json()) as LiveMoviesPayload;
        if (Array.isArray(data.movies)) {
          saveCachedLiveMovies(lang, data);
          return data;
        }
      }
    } catch {
      // Fall through to on-device catalog if web backend is unreachable
    }
  }

  const direct = await fetchDirectSwedenMovies(lang);
  saveCachedLiveMovies(lang, direct);
  return direct;
}

export async function searchLiveMovies(
  queryText: string,
  lang: ResolvedLanguage,
  signal?: AbortSignal,
): Promise<LiveMoviesPayload> {
  const trimmed = queryText.trim().slice(0, 80);
  if (trimmed.length < 2) {
    return {
      provider: 'apple',
      updatedAt: new Date().toISOString(),
      movies: [],
    };
  }

  if (hasServerApi()) {
    try {
      const params = new URLSearchParams({q: trimmed, lang});
      const res = await fetchApiResponse(`/api/movies/search?${params.toString()}`, {
        signal,
      });
      const contentType = res.headers.get('content-type') || '';
      if (res.ok && contentType.includes('application/json')) {
        const data = (await res.json()) as LiveMoviesPayload;
        if (Array.isArray(data.movies)) {
          return data;
        }
      }
    } catch (err) {
      if (signal?.aborted) throw err;
      // Fall through to on-device Sweden search
    }
  }

  return searchDirectSwedenMovies(trimmed, lang, signal);
}

const MONTH_NAME_TO_NUM: Record<string, number> = {
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
};

function stripWikiMarkup(raw: string): string {
  return raw
    .replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, '')
    .replace(/<ref[^>]*\/>/gi, '')
    .replace(/\[\[(?:[^|\]]+\|)?([^\]]+)\]\]/g, '$1')
    .replace(/''+/g, '')
    .replace(/\{\{[^}]+\}\}/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function inferClientGenre(text: string, lang: ResolvedLanguage): string {
  const lower = text.toLowerCase();
  if (/\b(sci-fi|science fiction|space|dystopian)\b/.test(lower)) return 'Sci-Fi';
  if (/\b(animated|animation|anime|pixar)\b/.test(lower)) {
    return lang === 'sv' ? 'Animerat' : 'Animation';
  }
  if (/\b(horror|supernatural|slasher)\b/.test(lower)) return lang === 'sv' ? 'Skräck' : 'Horror';
  if (/\b(action|superhero|espionage|heist)\b/.test(lower)) return 'Action';
  if (/\b(thriller|mystery|crime)\b/.test(lower)) return 'Thriller';
  if (/\b(comedy|satire)\b/.test(lower)) return lang === 'sv' ? 'Komedi' : 'Comedy';
  if (/\b(fantasy|magical)\b/.test(lower)) return 'Fantasy';
  if (/\b(drama|biographical|historical)\b/.test(lower)) return 'Drama';
  return lang === 'sv' ? 'Kommande premiär' : 'Upcoming Release';
}

// 100% self-contained on-device Upcoming pipeline (Wikipedia + IMDb posters/ratings + YouTube official trailers)
async function fetchDirectUpcomingMovies(lang: ResolvedLanguage): Promise<LiveMoviesPayload> {
  const now = new Date();
  const currentYear = now.getFullYear();
  const nextYear = currentYear + 1;
  const todayISO = now.toISOString().slice(0, 10);

  const rawItems: {
    wikiTitle: string;
    title: string;
    dateISO: string;
    director: string | null;
    studio: string | null;
  }[] = [];

  const parseWikiYear = async (year: number) => {
    try {
      const res = await fetchNativeSafe(
        `https://en.wikipedia.org/w/api.php?action=parse&page=List_of_American_films_of_${year}&prop=wikitext&format=json&origin=*`,
        {
          headers: {
            Accept: 'application/json',
            'User-Agent': 'FilmstadenLite/1.11.0 (https://github.com/C2K27/Filmstaden-Lite)',
          },
        },
        8500,
      );
      if (!res.ok) return;
      const data = (await res.json()) as {parse?: {wikitext?: {'*'?: string}}};
      const wt = data.parse?.wikitext?.['*'] || '';
      const rows = wt.split(/\n\|-/);
      let currentMonth = 0;
      let currentDay = 0;

      for (const row of rows) {
        const sortM = row.match(/data-sort-value="(\d{2})"/);
        const ariaM = row.match(/aria-label="([A-Za-z]+)"/);
        if (sortM) {
          currentMonth = Number(sortM[1]);
          currentDay = 0;
        } else if (ariaM && MONTH_NAME_TO_NUM[ariaM[1].toLowerCase()]) {
          currentMonth = MONTH_NAME_TO_NUM[ariaM[1].toLowerCase()];
          currentDay = 0;
        }
        const dayM = row.match(
          /\|\s*(?:rowspan="\d+"\s*)?style="[^"]*text-align:\s*center[^"]*"\s*\|\s*'''(\d{1,2})'''/,
        );
        if (dayM) currentDay = Number(dayM[1]);
        if (currentMonth < 1 || currentMonth > 12 || currentDay < 1 || currentDay > 31) continue;

        const titleM = row.match(/\|\s*''\[\[([^|\]]+)(?:\|([^\]]+))?\]\]''/);
        if (!titleM) continue;

        const wikiTitle = titleM[1].trim();
        const title = (titleM[2] || titleM[1]).replace(/\s*\([^)]*film\)$/i, '').trim();
        const dateISO = `${year}-${String(currentMonth).padStart(2, '0')}-${String(currentDay).padStart(2, '0')}`;
        if (!title || dateISO < todayISO) continue;

        const afterTitle = row.slice((titleM.index || 0) + titleM[0].length);
        const cells = afterTitle.split('||');
        const studio = cells[1] ? stripWikiMarkup(cells[1]).slice(0, 80) : null;
        const crewRaw = cells[2] ? stripWikiMarkup(cells[2]) : '';
        const directorMatch = crewRaw.match(/^([^;(]{2,60})\s*\((?:[^)]*director[^)]*)\)/i);
        const director = directorMatch ? directorMatch[1].replace(/,\s*$/, '').trim() : null;

        rawItems.push({
          wikiTitle,
          title,
          dateISO,
          director: director || null,
          studio: studio || null,
        });
      }
    } catch {
      // Continue with remaining year
    }
  };

  await Promise.all([parseWikiYear(currentYear), parseWikiYear(nextYear)]);
  if (rawItems.length < UPCOMING_CANDIDATE_POOL_LIMIT) {
    await parseWikiYear(nextYear + 1);
  }

  const seen = new Set<string>();
  const unique = rawItems
    .filter((item) => {
      const k = item.title.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .sort((a, b) => a.dateISO.localeCompare(b.dateISO))
    .slice(0, UPCOMING_CANDIDATE_POOL_LIMIT);

  // Batch enrich in 20-title MediaWiki chunks (respects MediaWiki exlimit=20)
  const metaByWikiTitle = new Map<string, {posterUrl: string | null; synopsis: string}>();
  if (unique.length > 0) {
    const chunks: (typeof unique)[] = [];
    for (let i = 0; i < unique.length; i += WIKI_EXTRACT_BATCH_SIZE) {
      chunks.push(unique.slice(i, i + WIKI_EXTRACT_BATCH_SIZE));
    }

    await Promise.all(
      chunks.map(async (chunk) => {
        try {
          const titlesParam = chunk.map((item) => item.wikiTitle).join('|');
          const infoRes = await fetchNativeSafe(
            `https://en.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(titlesParam)}&prop=pageimages|extracts&piprop=thumbnail&pithumbsize=600&pilicense=any&exintro=1&explaintext=1&exsentences=3&exlimit=20&redirects=1&format=json&origin=*`,
            {
              headers: {
                Accept: 'application/json',
                'User-Agent': 'FilmstadenLite/1.11.0 (https://github.com/C2K27/Filmstaden-Lite)',
              },
            },
            8500,
          );
          if (!infoRes.ok) return;
          const infoJson = (await infoRes.json()) as {
            query?: {
              normalized?: {from: string; to: string}[];
              redirects?: {from: string; to: string}[];
              pages?: Record<
                string,
                {title?: string; thumbnail?: {source?: string}; extract?: string}
              >;
            };
          };
          const pageByTitle = new Map<string, {posterUrl: string | null; synopsis: string}>();
          for (const page of Object.values(infoJson.query?.pages || {})) {
            if (!page.title) continue;
            pageByTitle.set(page.title.toLowerCase(), {
              posterUrl: sanitizeDirectPosterUrl(page.thumbnail?.source),
              synopsis: (page.extract || '').replace(/\s+/g, ' ').trim().slice(0, 420),
            });
          }
          const normalizedMap = new Map<string, string>();
          for (const n of infoJson.query?.normalized || []) {
            normalizedMap.set(n.from.toLowerCase(), n.to.toLowerCase());
          }
          const redirectMap = new Map<string, string>();
          for (const r of infoJson.query?.redirects || []) {
            redirectMap.set(r.from.toLowerCase(), r.to.toLowerCase());
          }
          for (const item of chunk) {
            const step1 =
              normalizedMap.get(item.wikiTitle.toLowerCase()) || item.wikiTitle.toLowerCase();
            const finalTitle = redirectMap.get(step1) || step1;
            const found = pageByTitle.get(finalTitle);
            if (found) {
              metaByWikiTitle.set(item.wikiTitle, found);
            }
          }
        } catch {
          // Keep base upcoming entries if one batch fails
        }
      }),
    );
  }

  // Enrich candidates with IMDb portrait posters, live IMDb scores, and official YouTube trailers on device
  const mediaList = await runWithConcurrency(unique, 6, async (item) => {
    const releaseYear = Number(item.dateISO.slice(0, 4)) || null;
    const wikiPoster = metaByWikiTitle.get(item.wikiTitle)?.posterUrl || null;
    return enrichOnDeviceUpcomingFilm(
      {title: item.title, studio: item.studio, director: item.director},
      releaseYear,
      wikiPoster,
    );
  });

  const allMapped: LiveMovie[] = unique.map((item, idx) => {
    const meta = metaByWikiTitle.get(item.wikiTitle);
    const media = mediaList[idx];
    const synopsis = meta?.synopsis || '';
    const youtubeKey = media?.youtubeKey || null;
    const previewVideoUrl = media?.previewVideoUrl || null;
    return {
      id: `upcoming:${item.dateISO}:${idx}:${item.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      provider: 'upcoming',
      title: item.title,
      originalTitle: item.title,
      synopsis,
      runtimeMinutes: null,
      genre: inferClientGenre(`${item.title} ${synopsis}`, lang),
      releaseYear: Number(item.dateISO.slice(0, 4)) || null,
      releaseDateISO: item.dateISO,
      isUpcoming: true,
      director: item.director,
      posterUrl: media?.posterUrl || meta?.posterUrl || null,
      officialSearchUrl: `https://www.filmstaden.se/sok/?q=${encodeURIComponent(item.title)}`,
      previewVideoUrl,
      youtubeKey,
      hasTrailer: Boolean(youtubeKey || previewVideoUrl),
      imdbId: media?.imdbId || null,
      imdbRating: media?.imdbRating ?? null,
      imdbVotes: media?.imdbVotes ?? null,
    };
  });

  const tierBoth = allMapped.filter((m) => Boolean(m.posterUrl && m.hasTrailer));
  const tierEither = allMapped.filter((m) =>
    Boolean((m.posterUrl || m.hasTrailer) && !(m.posterUrl && m.hasTrailer)),
  );
  const tierRest = allMapped.filter((m) => !m.posterUrl && !m.hasTrailer);
  const movies = [...tierBoth, ...tierEither, ...tierRest]
    .slice(0, UPCOMING_TARGET_COUNT)
    .sort((a, b) => (a.releaseDateISO || '').localeCompare(b.releaseDateISO || ''));

  return {
    provider: 'upcoming',
    updatedAt: new Date().toISOString(),
    movies,
  };
}

export async function fetchUpcomingMovies(
  lang: ResolvedLanguage,
  forceRefresh = false,
): Promise<LiveMoviesPayload> {
  if (hasServerApi()) {
    const query = new URLSearchParams({lang, v: '6'});
    if (forceRefresh) query.set('refresh', '1');
    try {
      const res = await fetchApiResponse(`/api/movies/upcoming?${query.toString()}`, {
        cache: 'no-store',
      });
      const contentType = res.headers.get('content-type') || '';
      if (res.ok && contentType.includes('application/json')) {
        const data = (await res.json()) as LiveMoviesPayload;
        if (Array.isArray(data.movies)) {
          saveCachedUpcomingMovies(lang, data);
          return data;
        }
      }
    } catch {
      // Fall through to on-device enrichment if web backend is unreachable
    }
  }

  const direct = await fetchDirectUpcomingMovies(lang);
  saveCachedUpcomingMovies(lang, direct);
  return direct;
}

const filmDetailsMemoryCache = new Map<string, FilmDetails | null>();

export async function fetchFilmDetails(
  title: string,
  options?: {year?: number | null; needTrailer?: boolean; signal?: AbortSignal},
): Promise<FilmDetails | null> {
  const cleanTitle = title.trim().slice(0, 100);
  if (cleanTitle.length < 2) return null;
  const year = options?.year ?? null;
  const needTrailer = Boolean(options?.needTrailer);
  const cacheKey = `${cleanTitle.toLowerCase()}:${year || ''}:${needTrailer ? 't' : 'n'}`;

  if (filmDetailsMemoryCache.has(cacheKey)) {
    return filmDetailsMemoryCache.get(cacheKey) || null;
  }

  if (hasServerApi()) {
    const params = new URLSearchParams({title: cleanTitle});
    if (year) params.set('year', String(year));
    if (needTrailer) params.set('needTrailer', '1');

    try {
      const res = await fetchApiResponse(`/api/movies/details?${params.toString()}`, {
        cache: 'no-cache',
        signal: options?.signal,
      });
      const contentType = res.headers.get('content-type') || '';
      if (res.ok && contentType.includes('application/json')) {
        const json = (await res.json()) as {details?: FilmDetails | null};
        const raw = json.details || null;
        if (raw) {
          const sanitized: FilmDetails = {
            ...raw,
            posterUrl: sanitizeDirectPosterUrl(raw.posterUrl),
            previewVideoUrl: sanitizeDirectVideoUrl(raw.previewVideoUrl),
            youtubeKey: isValidYoutubeKey(raw.youtubeKey) ? raw.youtubeKey : null,
            imdbUrl:
              raw.imdbUrl && /^https:\/\/www\.imdb\.com\/title\/tt\d{5,12}\/$/i.test(raw.imdbUrl)
                ? raw.imdbUrl
                : null,
          };
          filmDetailsMemoryCache.set(cacheKey, sanitized);
          return sanitized;
        }
      }
    } catch (err) {
      if (options?.signal?.aborted) throw err;
    }
  }

  const directDetails = await fetchOnDeviceFilmDetails(
    cleanTitle,
    year,
    needTrailer,
    options?.signal,
  );
  if (directDetails) {
    filmDetailsMemoryCache.set(cacheKey, directDetails);
  }
  return directDetails;
}
