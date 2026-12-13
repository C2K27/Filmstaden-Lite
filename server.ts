import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const CACHE_TTL_MS = 15 * 60 * 1000;

interface LiveMovieDTO {
  id: string;
  provider: 'tmdb' | 'apple';
  title: string;
  originalTitle: string;
  synopsis: string;
  runtimeMinutes: number | null;
  genre: string;
  releaseYear: number | null;
  director: string | null;
  posterUrl: string | null;
  officialSearchUrl: string;
  previewVideoUrl: string | null;
  youtubeKey: string | null;
  hasTrailer: boolean;
}

interface MoviesCacheEntry {
  expiresAt: number;
  provider: 'tmdb' | 'apple';
  updatedAt: string;
  movies: LiveMovieDTO[];
}

const moviesCache = new Map<'sv' | 'en', MoviesCacheEntry>();
const searchCache = new Map<string, MoviesCacheEntry>();
const trailerCache = new Map<string, {expiresAt: number; youtubeKey: string | null}>();
const MAX_SEARCH_CACHE_ENTRIES = 120;
const MAX_SEARCH_QUERY_LEN = 80;

const ALLOWED_POSTER_HOST_RE = /^(image\.tmdb\.org|is[1-5]-ssl\.mzstatic\.com)$/i;
const ALLOWED_VIDEO_HOST_RE = /^(video-ssl\.itunes\.apple\.com|mvod\.itunes\.apple\.com|audio-ssl\.itunes\.apple\.com)$/i;
const YOUTUBE_KEY_RE = /^[A-Za-z0-9_-]{11}$/;
const TMDB_ID_RE = /^\d{1,10}$/;

function sanitizePosterUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || !ALLOWED_POSTER_HOST_RE.test(u.hostname)) {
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
    if (u.protocol !== 'https:' || !ALLOWED_VIDEO_HOST_RE.test(u.hostname)) {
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

function buildOfficialSearchUrl(title: string): string {
  return `https://www.filmstaden.se/sok/?q=${encodeURIComponent(title.trim())}`;
}

function getTmdbAuth(): {headers: Record<string, string>; apiKeyParam: string} | null {
  const token = process.env.TMDB_ACCESS_TOKEN?.trim();
  const apiKey = process.env.TMDB_API_KEY?.trim();
  if (token) {
    return {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
      apiKeyParam: '',
    };
  }
  if (apiKey) {
    return {
      headers: {Accept: 'application/json'},
      apiKeyParam: `&api_key=${encodeURIComponent(apiKey)}`,
    };
  }
  return null;
}

const TMDB_GENRE_MAP: Record<number, {sv: string; en: string}> = {
  28: {sv: 'Action', en: 'Action'},
  12: {sv: 'Äventyr', en: 'Adventure'},
  16: {sv: 'Animerat', en: 'Animation'},
  35: {sv: 'Komedi', en: 'Comedy'},
  80: {sv: 'Kriminal', en: 'Crime'},
  99: {sv: 'Dokumentär', en: 'Documentary'},
  18: {sv: 'Drama', en: 'Drama'},
  10751: {sv: 'Familj', en: 'Family'},
  14: {sv: 'Fantasy', en: 'Fantasy'},
  36: {sv: 'Historia', en: 'History'},
  27: {sv: 'Skräck', en: 'Horror'},
  10402: {sv: 'Musik', en: 'Music'},
  9648: {sv: 'Mysterium', en: 'Mystery'},
  10749: {sv: 'Romantik', en: 'Romance'},
  878: {sv: 'Sci-Fi', en: 'Sci-Fi'},
  53: {sv: 'Thriller', en: 'Thriller'},
  10752: {sv: 'Krig', en: 'War'},
};

async function fetchTmdbTrailerKey(tmdbId: string): Promise<string | null> {
  if (!TMDB_ID_RE.test(tmdbId)) return null;
  const cached = trailerCache.get(tmdbId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.youtubeKey;
  }

  const auth = getTmdbAuth();
  if (!auth) return null;

  const url = `https://api.themoviedb.org/3/movie/${tmdbId}/videos?language=en-US${auth.apiKeyParam}`;
  const res = await fetch(url, {headers: auth.headers, signal: AbortSignal.timeout(7000)});
  if (!res.ok) return null;

  const data = (await res.json()) as {
    results?: {site?: string; type?: string; official?: boolean; key?: string}[];
  };
  const videos = Array.isArray(data.results) ? data.results : [];
  const preferred =
    videos.find((v) => v.site === 'YouTube' && v.type === 'Trailer' && v.official) ||
    videos.find((v) => v.site === 'YouTube' && v.type === 'Trailer') ||
    videos.find((v) => v.site === 'YouTube' && v.type === 'Teaser');

  const key = sanitizeYoutubeKey(preferred?.key);
  trailerCache.set(tmdbId, {expiresAt: Date.now() + CACHE_TTL_MS, youtubeKey: key});
  return key;
}

async function fetchTmdbSwedenMovies(lang: 'sv' | 'en'): Promise<LiveMovieDTO[]> {
  const auth = getTmdbAuth();
  if (!auth) {
    throw new Error('TMDB_UNCONFIGURED');
  }

  const tmdbLang = lang === 'sv' ? 'sv-SE' : 'en-US';
  const url = `https://api.themoviedb.org/3/movie/now_playing?region=SE&language=${tmdbLang}&page=1${auth.apiKeyParam}`;
  const res = await fetch(url, {headers: auth.headers, signal: AbortSignal.timeout(8000)});
  if (!res.ok) {
    throw new Error(`TMDB_HTTP_${res.status}`);
  }

  const data = (await res.json()) as {
    results?: {
      id: number;
      title?: string;
      original_title?: string;
      overview?: string;
      release_date?: string;
      poster_path?: string | null;
      genre_ids?: number[];
    }[];
  };

  const items = Array.isArray(data.results) ? data.results.slice(0, 12) : [];

  // Resolve official YouTube trailer availability in parallel so the "With trailer" filter is accurate
  const enriched = await Promise.all(
    items.map(async (item): Promise<LiveMovieDTO> => {
      const idStr = String(item.id);
      const ytKey = await fetchTmdbTrailerKey(idStr).catch(() => null);
      const genreNames = (item.genre_ids || [])
        .slice(0, 2)
        .map((gid) => TMDB_GENRE_MAP[gid]?.[lang])
        .filter(Boolean);
      const year = item.release_date ? Number(item.release_date.slice(0, 4)) : null;
      const posterUrl = item.poster_path
        ? sanitizePosterUrl(`https://image.tmdb.org/t/p/w500${item.poster_path}`)
        : null;
      const title = (item.title || item.original_title || '').trim();

      return {
        id: `tmdb:${idStr}`,
        provider: 'tmdb',
        title,
        originalTitle: (item.original_title || title).trim(),
        synopsis: (item.overview || '').trim(),
        runtimeMinutes: null,
        genre: genreNames.join(' · ') || (lang === 'sv' ? 'Spelfilm' : 'Feature Film'),
        releaseYear: year && !Number.isNaN(year) ? year : null,
        director: null,
        posterUrl,
        officialSearchUrl: buildOfficialSearchUrl(title),
        previewVideoUrl: null,
        youtubeKey: ytKey,
        hasTrailer: Boolean(ytKey),
      };
    }),
  );

  return enriched.filter((m) => m.title.length > 0);
}

interface ItunesMovieItem {
  kind?: string;
  trackId?: number;
  trackName?: string;
  artistName?: string;
  longDescription?: string;
  shortDescription?: string;
  primaryGenreName?: string;
  releaseDate?: string;
  trackTimeMillis?: number;
  artworkUrl100?: string;
  previewUrl?: string;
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

let appleRssPoolCache: {expiresAt: number; lang: 'sv' | 'en'; movies: LiveMovieDTO[]} | null = null;

function mapItunesItem(item: ItunesMovieItem, lang: 'sv' | 'en'): LiveMovieDTO {
  const title = (item.trackName || '').trim();
  const rawPoster = item.artworkUrl100
    ? item.artworkUrl100.replace(/\/\d+x\d+bb\.(jpg|png)$/i, '/600x900bb.jpg')
    : null;
  const previewVideoUrl = sanitizeVideoUrl(item.previewUrl);
  const year = item.releaseDate ? Number(item.releaseDate.slice(0, 4)) : null;
  const runtimeMinutes = item.trackTimeMillis
    ? Math.max(1, Math.round(item.trackTimeMillis / 60000))
    : null;

  return {
    id: `apple:${item.trackId}`,
    provider: 'apple',
    title,
    originalTitle: title,
    synopsis: (item.longDescription || item.shortDescription || '').trim(),
    runtimeMinutes,
    genre: (item.primaryGenreName || (lang === 'sv' ? 'Spelfilm' : 'Feature Film')).trim(),
    releaseYear: year && !Number.isNaN(year) ? year : null,
    director: item.artistName?.trim() || null,
    posterUrl: sanitizePosterUrl(rawPoster),
    officialSearchUrl: buildOfficialSearchUrl(title),
    previewVideoUrl,
    youtubeKey: null,
    hasTrailer: Boolean(previewVideoUrl),
  };
}

function mapAppleRssEntry(entry: AppleRssEntry, lang: 'sv' | 'en'): LiveMovieDTO | null {
  const idVal = entry.id?.attributes?.['im:id']?.trim();
  const title = entry['im:name']?.label?.trim();
  if (!idVal || !title) return null;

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
  const previewVideoUrl = sanitizeVideoUrl(videoLink?.attributes?.href);
  const rawDate = entry['im:releaseDate']?.label || '';
  const year = rawDate ? Number(rawDate.slice(0, 4)) : null;

  return {
    id: `apple:${idVal}`,
    provider: 'apple',
    title,
    originalTitle: title,
    synopsis: (entry.summary?.label || '').trim(),
    runtimeMinutes: null,
    genre: (entry.category?.attributes?.label || (lang === 'sv' ? 'Spelfilm' : 'Feature Film')).trim(),
    releaseYear: year && !Number.isNaN(year) ? year : null,
    director: entry['im:artist']?.label?.trim() || null,
    posterUrl: sanitizePosterUrl(highResPoster),
    officialSearchUrl: buildOfficialSearchUrl(title),
    previewVideoUrl,
    youtubeKey: null,
    hasTrailer: Boolean(previewVideoUrl),
  };
}

async function fetchAppleSwedenRssPool(lang: 'sv' | 'en'): Promise<LiveMovieDTO[]> {
  if (appleRssPoolCache && appleRssPoolCache.expiresAt > Date.now() && appleRssPoolCache.lang === lang) {
    return appleRssPoolCache.movies;
  }

  const url = 'https://itunes.apple.com/se/rss/topmovies/limit=100/json';
  const res = await fetch(url, {
    headers: {Accept: 'application/json'},
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    throw new Error(`APPLE_RSS_HTTP_${res.status}`);
  }
  const data = (await res.json()) as {feed?: {entry?: AppleRssEntry[]}};
  const entries = Array.isArray(data.feed?.entry) ? data.feed.entry : [];
  const mapped = entries
    .map((e) => mapAppleRssEntry(e, lang))
    .filter((m): m is LiveMovieDTO => m !== null);

  appleRssPoolCache = {
    expiresAt: Date.now() + CACHE_TTL_MS,
    lang,
    movies: mapped,
  };
  return mapped;
}

async function fetchAppleSwedenMovies(lang: 'sv' | 'en'): Promise<LiveMovieDTO[]> {
  const pool = await fetchAppleSwedenRssPool(lang);
  return pool.slice(0, 18);
}

async function searchTmdbSwedenMovies(query: string, lang: 'sv' | 'en'): Promise<LiveMovieDTO[]> {
  const auth = getTmdbAuth();
  if (!auth) {
    throw new Error('TMDB_UNCONFIGURED');
  }

  const tmdbLang = lang === 'sv' ? 'sv-SE' : 'en-US';
  const url = `https://api.themoviedb.org/3/search/movie?query=${encodeURIComponent(query)}&region=SE&language=${tmdbLang}&include_adult=false&page=1${auth.apiKeyParam}`;
  const res = await fetch(url, {headers: auth.headers, signal: AbortSignal.timeout(8000)});
  if (!res.ok) {
    throw new Error(`TMDB_HTTP_${res.status}`);
  }

  const data = (await res.json()) as {
    results?: {
      id: number;
      title?: string;
      original_title?: string;
      overview?: string;
      release_date?: string;
      poster_path?: string | null;
      genre_ids?: number[];
    }[];
  };

  const items = Array.isArray(data.results) ? data.results.slice(0, 16) : [];
  const enriched = await Promise.all(
    items.map(async (item): Promise<LiveMovieDTO> => {
      const idStr = String(item.id);
      const ytKey = await fetchTmdbTrailerKey(idStr).catch(() => null);
      const genreNames = (item.genre_ids || [])
        .slice(0, 2)
        .map((gid) => TMDB_GENRE_MAP[gid]?.[lang])
        .filter(Boolean);
      const year = item.release_date ? Number(item.release_date.slice(0, 4)) : null;
      const posterUrl = item.poster_path
        ? sanitizePosterUrl(`https://image.tmdb.org/t/p/w500${item.poster_path}`)
        : null;
      const title = (item.title || item.original_title || '').trim();

      return {
        id: `tmdb:${idStr}`,
        provider: 'tmdb',
        title,
        originalTitle: (item.original_title || title).trim(),
        synopsis: (item.overview || '').trim(),
        runtimeMinutes: null,
        genre: genreNames.join(' · ') || (lang === 'sv' ? 'Spelfilm' : 'Feature Film'),
        releaseYear: year && !Number.isNaN(year) ? year : null,
        director: null,
        posterUrl,
        officialSearchUrl: buildOfficialSearchUrl(title),
        previewVideoUrl: null,
        youtubeKey: ytKey,
        hasTrailer: Boolean(ytKey),
      };
    }),
  );

  return enriched.filter((m) => m.title.length > 0);
}

async function searchAppleSwedenMovies(query: string, lang: 'sv' | 'en'): Promise<LiveMovieDTO[]> {
  const lowerQ = query.toLowerCase();
  const byId = new Map<string, LiveMovieDTO>();

  // 1. Live full-catalog Sweden search (filtered strictly to feature-movie items)
  const searchUrl = `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&country=se&limit=50`;
  const [searchRes, rssPool] = await Promise.all([
    fetch(searchUrl, {
      headers: {Accept: 'application/json'},
      signal: AbortSignal.timeout(8000),
    }).catch(() => null),
    fetchAppleSwedenRssPool(lang).catch(() => [] as LiveMovieDTO[]),
  ]);

  if (searchRes && searchRes.ok) {
    const data = (await searchRes.json()) as {results?: ItunesMovieItem[]};
    const items = Array.isArray(data.results) ? data.results : [];
    for (const item of items) {
      if (item.kind === 'feature-movie' && item.trackId && item.trackName) {
        const mapped = mapItunesItem(item, lang);
        if (!byId.has(mapped.id)) {
          byId.set(mapped.id, mapped);
        }
      }
    }
  }

  // 2. Also include matching trending Swedish releases from the 100-movie RSS catalog
  for (const m of rssPool) {
    const hay = `${m.title} ${m.genre} ${m.director || ''}`.toLowerCase();
    if (hay.includes(lowerQ) && !byId.has(m.id)) {
      byId.set(m.id, m);
    }
  }

  return Array.from(byId.values())
    .sort((a, b) => {
      const aExact = a.title.toLowerCase().includes(lowerQ) ? 0 : 1;
      const bExact = b.title.toLowerCase().includes(lowerQ) ? 0 : 1;
      if (aExact !== bExact) return aExact - bExact;
      const aTr = a.hasTrailer ? 0 : 1;
      const bTr = b.hasTrailer ? 0 : 1;
      if (aTr !== bTr) return aTr - bTr;
      return (b.releaseYear || 0) - (a.releaseYear || 0);
    })
    .slice(0, 24);
}

async function searchSwedenMovies(query: string, lang: 'sv' | 'en'): Promise<MoviesCacheEntry> {
  const cacheKey = `${lang}:${query.toLowerCase()}`;
  const cached = searchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached;
  }

  let movies: LiveMovieDTO[] = [];
  let provider: 'tmdb' | 'apple' = 'apple';

  if (getTmdbAuth()) {
    try {
      movies = await searchTmdbSwedenMovies(query, lang);
      provider = 'tmdb';
    } catch {
      movies = await searchAppleSwedenMovies(query, lang);
      provider = 'apple';
    }
  } else {
    movies = await searchAppleSwedenMovies(query, lang);
    provider = 'apple';
  }

  const entry: MoviesCacheEntry = {
    expiresAt: Date.now() + CACHE_TTL_MS,
    provider,
    updatedAt: new Date().toISOString(),
    movies,
  };
  if (searchCache.size >= MAX_SEARCH_CACHE_ENTRIES) {
    const oldestKey = searchCache.keys().next().value;
    if (oldestKey) searchCache.delete(oldestKey);
  }
  searchCache.set(cacheKey, entry);
  return entry;
}

async function getSwedenMovies(lang: 'sv' | 'en', forceRefresh: boolean): Promise<MoviesCacheEntry> {
  const cached = moviesCache.get(lang);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached;
  }

  let movies: LiveMovieDTO[] = [];
  let provider: 'tmdb' | 'apple' = 'apple';

  if (getTmdbAuth()) {
    try {
      movies = await fetchTmdbSwedenMovies(lang);
      provider = 'tmdb';
    } catch {
      movies = await fetchAppleSwedenMovies(lang);
      provider = 'apple';
    }
  } else {
    movies = await fetchAppleSwedenMovies(lang);
    provider = 'apple';
  }

  const entry: MoviesCacheEntry = {
    expiresAt: Date.now() + CACHE_TTL_MS,
    provider,
    updatedAt: new Date().toISOString(),
    movies,
  };
  moviesCache.set(lang, entry);
  return entry;
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');

  app.use('/api', (_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.get('/api/movies', async (req, res) => {
    const rawLang = typeof req.query.lang === 'string' ? req.query.lang.toLowerCase() : 'sv';
    const lang: 'sv' | 'en' = rawLang === 'en' ? 'en' : 'sv';
    const forceRefresh = req.query.refresh === '1';

    try {
      const data = await getSwedenMovies(lang, forceRefresh);
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.json({
        provider: data.provider,
        updatedAt: data.updatedAt,
        movies: data.movies,
      });
    } catch {
      res.status(502).json({
        error: 'UPSTREAM_UNAVAILABLE',
        movies: [],
      });
    }
  });

  app.get('/api/movies/search', async (req, res) => {
    const rawLang = typeof req.query.lang === 'string' ? req.query.lang.toLowerCase() : 'sv';
    const lang: 'sv' | 'en' = rawLang === 'en' ? 'en' : 'sv';
    const rawQ = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, MAX_SEARCH_QUERY_LEN) : '';

    if (rawQ.length < 2) {
      res.json({
        provider: getTmdbAuth() ? 'tmdb' : 'apple',
        query: rawQ,
        updatedAt: new Date().toISOString(),
        movies: [],
      });
      return;
    }

    try {
      const data = await searchSwedenMovies(rawQ, lang);
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.json({
        provider: data.provider,
        query: rawQ,
        updatedAt: data.updatedAt,
        movies: data.movies,
      });
    } catch {
      res.status(502).json({
        error: 'SEARCH_UNAVAILABLE',
        query: rawQ,
        movies: [],
      });
    }
  });

  app.get('/api/movies/:id/trailer', async (req, res) => {
    const rawId = req.params.id || '';
    if (!rawId.startsWith('tmdb:')) {
      res.json({youtubeKey: null});
      return;
    }
    const tmdbId = rawId.slice(5);
    if (!TMDB_ID_RE.test(tmdbId)) {
      res.status(400).json({error: 'INVALID_MOVIE_ID'});
      return;
    }
    try {
      const youtubeKey = await fetchTmdbTrailerKey(tmdbId);
      res.json({youtubeKey});
    } catch {
      res.status(502).json({error: 'TRAILER_UNAVAILABLE', youtubeKey: null});
    }
  });

  if (!IS_PROD) {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build not found');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Filmstaden Lite server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
