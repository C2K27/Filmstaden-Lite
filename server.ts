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
const MAX_SEARCH_CACHE_ENTRIES = 120;
const MAX_SEARCH_QUERY_LEN = 80;

interface LiveMovieDTO {
  id: string;
  provider: 'apple';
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
  provider: 'apple';
  updatedAt: string;
  movies: LiveMovieDTO[];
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

const moviesCache = new Map<'sv' | 'en', MoviesCacheEntry>();
const searchCache = new Map<string, MoviesCacheEntry>();
let appleRssPoolCache: {expiresAt: number; lang: 'sv' | 'en'; movies: LiveMovieDTO[]} | null = null;

const ALLOWED_POSTER_HOST_RE = /^is[1-5]-ssl\.mzstatic\.com$/i;
const ALLOWED_VIDEO_HOST_RE = /^(video-ssl\.itunes\.apple\.com|mvod\.itunes\.apple\.com|audio-ssl\.itunes\.apple\.com)$/i;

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

function buildOfficialSearchUrl(title: string): string {
  return `https://www.filmstaden.se/sok/?q=${encodeURIComponent(title.trim())}`;
}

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
  if (
    appleRssPoolCache &&
    appleRssPoolCache.expiresAt > Date.now() &&
    appleRssPoolCache.lang === lang
  ) {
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

async function getSwedenMovies(lang: 'sv' | 'en', forceRefresh: boolean): Promise<MoviesCacheEntry> {
  const cached = moviesCache.get(lang);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached;
  }

  if (forceRefresh) {
    appleRssPoolCache = null;
  }
  const pool = await fetchAppleSwedenRssPool(lang);
  const entry: MoviesCacheEntry = {
    expiresAt: Date.now() + CACHE_TTL_MS,
    provider: 'apple',
    updatedAt: new Date().toISOString(),
    movies: pool.slice(0, 18),
  };
  moviesCache.set(lang, entry);
  return entry;
}

async function searchSwedenMovies(query: string, lang: 'sv' | 'en'): Promise<MoviesCacheEntry> {
  const cacheKey = `${lang}:${query.toLowerCase()}`;
  const cached = searchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached;
  }

  const lowerQ = query.toLowerCase();
  const byId = new Map<string, LiveMovieDTO>();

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

  for (const m of rssPool) {
    const hay = `${m.title} ${m.genre} ${m.director || ''}`.toLowerCase();
    if (hay.includes(lowerQ) && !byId.has(m.id)) {
      byId.set(m.id, m);
    }
  }

  const movies = Array.from(byId.values())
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

  const entry: MoviesCacheEntry = {
    expiresAt: Date.now() + CACHE_TTL_MS,
    provider: 'apple',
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

const GITHUB_REPO = 'zhmurki/filmstaden-lite';
const GITHUB_RELEASES_WEB_URL = `https://github.com/${GITHUB_REPO}/releases`;
const GITHUB_ACTIONS_WEB_URL = `https://github.com/${GITHUB_REPO}/actions`;
const ALLOWED_GITHUB_HOST_RE =
  /^(github\.com|objects\.githubusercontent\.com|release-assets\.githubusercontent\.com)$/i;
const RELEASE_CACHE_TTL_MS = 10 * 60 * 1000;

interface ReleaseAssetDTO {
  id: number;
  name: string;
  sizeBytes: number;
  downloadCount: number;
  updatedAt: string;
  contentType: string;
  downloadUrl: string;
  isApk: boolean;
}

interface ReleaseInfoDTO {
  tagName: string;
  name: string;
  publishedAt: string;
  prerelease: boolean;
  htmlUrl: string;
  body: string;
  assets: ReleaseAssetDTO[];
}

interface ReleaseResponseDTO {
  status: 'ok' | 'no_releases';
  repo: string;
  releasesUrl: string;
  actionsUrl: string;
  checkedAt: string;
  release: ReleaseInfoDTO | null;
}

let releaseCache: {expiresAt: number; payload: ReleaseResponseDTO} | null = null;

function sanitizeGithubUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || !ALLOWED_GITHUB_HOST_RE.test(u.hostname)) {
      return null;
    }
    if (u.username || u.password) return null;
    return u.toString();
  } catch {
    return null;
  }
}

interface RawGithubAsset {
  id?: number;
  name?: string;
  size?: number;
  download_count?: number;
  updated_at?: string;
  content_type?: string;
  browser_download_url?: string;
}

interface RawGithubRelease {
  tag_name?: string;
  name?: string;
  published_at?: string;
  created_at?: string;
  prerelease?: boolean;
  draft?: boolean;
  html_url?: string;
  body?: string;
  assets?: RawGithubAsset[];
}

function mapGithubRelease(raw: RawGithubRelease): ReleaseInfoDTO | null {
  const tagName = (raw.tag_name || '').trim();
  const htmlUrl = sanitizeGithubUrl(raw.html_url) || GITHUB_RELEASES_WEB_URL;
  if (!tagName) return null;

  const rawAssets = Array.isArray(raw.assets) ? raw.assets : [];
  const assets: ReleaseAssetDTO[] = [];
  for (const a of rawAssets) {
    const downloadUrl = sanitizeGithubUrl(a.browser_download_url);
    const name = (a.name || '').trim();
    if (!downloadUrl || !name) continue;
    assets.push({
      id: typeof a.id === 'number' ? a.id : assets.length + 1,
      name,
      sizeBytes: typeof a.size === 'number' && a.size >= 0 ? a.size : 0,
      downloadCount:
        typeof a.download_count === 'number' && a.download_count >= 0 ? a.download_count : 0,
      updatedAt: typeof a.updated_at === 'string' ? a.updated_at : '',
      contentType: typeof a.content_type === 'string' ? a.content_type : 'application/octet-stream',
      downloadUrl,
      isApk: name.toLowerCase().endsWith('.apk'),
    });
  }

  // Sort APK artifacts first
  assets.sort((a, b) => Number(b.isApk) - Number(a.isApk) || a.name.localeCompare(b.name));

  return {
    tagName,
    name: (raw.name || tagName).trim(),
    publishedAt: raw.published_at || raw.created_at || '',
    prerelease: Boolean(raw.prerelease),
    htmlUrl,
    body: typeof raw.body === 'string' ? raw.body.trim().slice(0, 1200) : '',
    assets,
  };
}

async function fetchLatestGithubRelease(forceRefresh: boolean): Promise<ReleaseResponseDTO> {
  if (!forceRefresh && releaseCache && releaseCache.expiresAt > Date.now()) {
    return releaseCache.payload;
  }

  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Filmstaden-Lite-App',
  };

  let rawRelease: RawGithubRelease | null = null;
  const latestRes = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest`, {
    headers,
    signal: AbortSignal.timeout(8000),
  });

  if (latestRes.ok) {
    rawRelease = (await latestRes.json()) as RawGithubRelease;
  } else if (latestRes.status === 404) {
    // Fallback to checking recent non-draft releases (e.g. pre-releases)
    const listRes = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases?per_page=3`, {
      headers,
      signal: AbortSignal.timeout(8000),
    });
    if (listRes.ok) {
      const list = (await listRes.json()) as RawGithubRelease[];
      if (Array.isArray(list)) {
        rawRelease = list.find((item) => !item.draft) || null;
      }
    } else if (listRes.status !== 404) {
      throw new Error(`GITHUB_HTTP_${listRes.status}`);
    }
  } else {
    throw new Error(`GITHUB_HTTP_${latestRes.status}`);
  }

  const mapped = rawRelease ? mapGithubRelease(rawRelease) : null;
  const payload: ReleaseResponseDTO = {
    status: mapped ? 'ok' : 'no_releases',
    repo: GITHUB_REPO,
    releasesUrl: GITHUB_RELEASES_WEB_URL,
    actionsUrl: GITHUB_ACTIONS_WEB_URL,
    checkedAt: new Date().toISOString(),
    release: mapped,
  };

  releaseCache = {
    expiresAt: Date.now() + RELEASE_CACHE_TTL_MS,
    payload,
  };
  return payload;
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');

  app.use('/api', (_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.get('/api/releases/latest', async (req, res) => {
    const forceRefresh = req.query.refresh === '1';
    try {
      const data = await fetchLatestGithubRelease(forceRefresh);
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.json(data);
    } catch {
      res.status(502).json({
        error: 'RELEASES_UNAVAILABLE',
        repo: GITHUB_REPO,
        releasesUrl: GITHUB_RELEASES_WEB_URL,
        actionsUrl: GITHUB_ACTIONS_WEB_URL,
        release: null,
      });
    }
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
    const rawQ =
      typeof req.query.q === 'string' ? req.query.q.trim().slice(0, MAX_SEARCH_QUERY_LEN) : '';

    if (rawQ.length < 2) {
      res.json({
        provider: 'apple',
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
