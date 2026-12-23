import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const SYNC_TTL_MS = 60 * 60 * 1000; // Hourly live sync window
const CACHE_TTL_MS = SYNC_TTL_MS;
const MAX_SEARCH_CACHE_ENTRIES = 120;
const MAX_SEARCH_QUERY_LEN = 80;

type CatalogSourceId = 'filmstaden' | 'swedish_cinemas';

interface LiveMovieDTO {
  id: string;
  provider: 'filmstaden' | 'swedish_cinemas' | 'upcoming' | 'apple';
  title: string;
  originalTitle: string;
  synopsis: string;
  runtimeMinutes: number | null;
  genre: string;
  releaseYear: number | null;
  releaseDateISO?: string | null;
  isUpcoming?: boolean;
  verifiedTheaterOnly?: boolean;
  director: string | null;
  posterUrl: string | null;
  officialSearchUrl: string;
  previewVideoUrl: string | null;
  youtubeKey: string | null;
  hasTrailer: boolean;
  imdbId?: string | null;
  imdbRating?: number | null;
  imdbVotes?: number | null;
}

interface MoviesCacheEntry {
  expiresAt: number;
  provider: 'filmstaden' | 'swedish_cinemas' | 'upcoming' | 'apple';
  source: CatalogSourceId;
  verifiedTheaterOnly: boolean;
  totalAvailable: number;
  isFallback?: boolean;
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
const upcomingCache = new Map<'sv' | 'en', MoviesCacheEntry>();
const searchCache = new Map<string, MoviesCacheEntry>();
let appleRssPoolCache: {expiresAt: number; lang: 'sv' | 'en'; movies: LiveMovieDTO[]} | null = null;

const UPCOMING_CACHE_TTL_MS = SYNC_TTL_MS;
const UPCOMING_MEDIA_CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_UPCOMING_MEDIA_CACHE = 600;
const NOW_SHOWING_ENRICH_COUNT = 24;
const UPCOMING_ENRICH_COUNT = 32;
const YOUTUBE_KEY_RE = /^[A-Za-z0-9_-]{11}$/;
const ALLOWED_POSTER_HOST_RE =
  /^(is[1-5]-ssl\.mzstatic\.com|upload\.wikimedia\.org|m\.media-amazon\.com|wp3-prod-bucket\.s3\.eu-central-1\.amazonaws\.com|catalog\.cinema-api\.com|image\.tmdb\.org)$/i;
const ALLOWED_VIDEO_HOST_RE =
  /^(video-ssl\.itunes\.apple\.com|mvod\.itunes\.apple\.com|audio-ssl\.itunes\.apple\.com)$/i;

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

// ---------------------------------------------------------------------------
// LAYER 1: SOURCE CHECK — Verified Swedish Theater-Only Catalog
// ---------------------------------------------------------------------------

interface BioSeFilmRaw {
  id?: number | string;
  parent_film_id?: number | string | null;
  title?: string;
  poster_url?: string | null;
  social_media_image?: string | null;
  release_date?: string | null;
  synopsis?: string | null;
  genre?: string | null;
  rating?: string | null;
  label?: string | null;
}

const SWEDEN_CINEMA_SCAN_REGIONS = [
  {name: 'Stockholm', lat: 59.3293, lon: 18.0686},
  {name: 'Gothenburg', lat: 57.7089, lon: 11.9746},
  {name: 'Malmo', lat: 55.605, lon: 13.0038},
  {name: 'Uppsala', lat: 59.8586, lon: 17.6389},
  {name: 'Linkoping', lat: 58.4108, lon: 15.6214},
  {name: 'Vasteras', lat: 59.6099, lon: 16.5448},
  {name: 'Orebro', lat: 59.2753, lon: 15.2134},
  {name: 'Umea', lat: 63.8258, lon: 20.263},
  {name: 'Karlstad', lat: 59.3793, lon: 13.5036},
  {name: 'Vaxjo', lat: 56.879, lon: 14.8059},
  {name: 'Lund', lat: 55.7047, lon: 13.191},
  {name: 'Sundsvall', lat: 62.3908, lon: 17.3069},
];

const STREAMING_EXCLUSIVE_RE =
  /\b(netflix original|apple tv\+ original|prime video original|disney\+ original|max original|direct to streaming)\b/i;

function decodeHtmlSynopsis(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') return '';
  let text = raw
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num) || 32))
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/p>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length > 480) {
    text = `${text.slice(0, 477).trim()}...`;
  }
  return text;
}

function cleanCinemaTitle(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .replace(/\s*\((?:sv\.?\s*tal|orig\.?\s*tal|eng\.?\s*tal|textad|bio|sv\.?\s*text|imax|3d)\)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeCinemaTitleKey(raw: string): string {
  return cleanCinemaTitle(raw)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function normalizeIsoDate(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const match = raw.trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : null;
}

function formatCinemaGenre(raw: string | null | undefined, lang: 'sv' | 'en', fallbackText: string): string {
  const cleaned = (raw || '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s && s.toLowerCase() !== 'unknown' && s.toLowerCase() !== 'null');
  if (cleaned.length > 0) {
    const primary = cleaned[0];
    if (lang === 'en') {
      const svToEn: Record<string, string> = {
        äventyr: 'Adventure',
        komedi: 'Comedy',
        skräck: 'Horror',
        animerat: 'Animation',
        animerad: 'Animation',
        barn: 'Family',
        familj: 'Family',
        dokumentär: 'Documentary',
        romantik: 'Romance',
        'romantisk komedi': 'Romance',
        biografi: 'Biography',
        kriminal: 'Crime',
        musik: 'Musical',
        musikal: 'Musical',
        balett: 'Ballet',
        opera: 'Opera',
        konsert: 'Concert',
      };
      return svToEn[primary.toLowerCase()] || primary;
    }
    return primary;
  }
  return inferGenreFromText(fallbackText, lang);
}

// Step 1A: Probe Filmstaden official JSON feeds first (works when unblocked by Cloudflare)
async function tryFetchFilmstadenDirect(
  mode: 'now' | 'upcoming',
  lang: 'sv' | 'en',
  todayISO: string,
): Promise<LiveMovieDTO[] | null> {
  const endpoint =
    mode === 'now'
      ? 'https://www.filmstaden.se/api/v2/movie/sv/SE/1/200?filter.countryAlias=se'
      : 'https://www.filmstaden.se/api/v2/movie/sv/SE/1/200?filter.countryAlias=se&filter.comingSoon=true';
  try {
    const res = await fetch(endpoint, {
      headers: {
        Accept: 'application/json',
        'Accept-Language': 'sv-SE,sv;q=0.9,en;q=0.8',
        'User-Agent': 'FilmstadenLite/1.12.0 (https://github.com/C2K27/Filmstaden-Lite)',
      },
      signal: AbortSignal.timeout(3000),
    });
    const ct = res.headers.get('content-type') || '';
    if (!res.ok || !ct.includes('application/json')) return null;
    const data = (await res.json()) as {items?: Record<string, unknown>[]};
    const items = Array.isArray(data?.items) ? data.items : [];
    if (items.length === 0) return null;

    const mapped: LiveMovieDTO[] = [];
    for (const item of items) {
      const rawTitle = typeof item.title === 'string' ? item.title : '';
      const title = cleanCinemaTitle(rawTitle);
      if (!title) continue;
      const releaseDateISO = normalizeIsoDate(
        typeof item.releaseDate === 'string' ? item.releaseDate : null,
      );
      if (mode === 'now' && releaseDateISO && releaseDateISO > todayISO) continue;
      if (mode === 'upcoming' && (!releaseDateISO || releaseDateISO <= todayISO)) continue;
      const posterUrl = sanitizePosterUrl(
        typeof item.posterUrl === 'string' ? item.posterUrl : null,
      );
      const synopsis = decodeHtmlSynopsis(
        typeof item.longDescription === 'string'
          ? item.longDescription
          : typeof item.shortDescription === 'string'
            ? item.shortDescription
            : '',
      );
      const year = releaseDateISO ? Number(releaseDateISO.slice(0, 4)) : null;
      mapped.push({
        id: `fs:${String(item.ncgId || item.slug || title.toLowerCase())}`,
        provider: mode === 'upcoming' ? 'upcoming' : 'filmstaden',
        title,
        originalTitle: typeof item.originalTitle === 'string' && item.originalTitle ? item.originalTitle : title,
        synopsis,
        runtimeMinutes: typeof item.length === 'number' && item.length > 0 ? item.length : null,
        genre: formatCinemaGenre(
          Array.isArray(item.genres) ? String((item.genres[0] as {name?: string})?.name || '') : null,
          lang,
          `${title} ${synopsis}`,
        ),
        releaseYear: year && !Number.isNaN(year) ? year : null,
        releaseDateISO,
        isUpcoming: mode === 'upcoming',
        verifiedTheaterOnly: true,
        director: null,
        posterUrl,
        officialSearchUrl: buildOfficialSearchUrl(title),
        previewVideoUrl: null,
        youtubeKey: null,
        hasTrailer: false,
      });
    }
    return mapped.length > 0 ? mapped : null;
  } catch {
    return null;
  }
}

// Step 1B: Query live Swedish cinema showtime feeds across 12 Swedish regions + 3 screening days
interface SwedishCinemaScanResult {
  nowShowing: BioSeFilmRaw[];
  earlyPresales: BioSeFilmRaw[];
}

let swedenCinemaScanCache: {
  expiresAt: number;
  dayISO: string;
  data: SwedishCinemaScanResult;
} | null = null;

async function scanSwedishActiveTheaterScreenings(
  todayISO: string,
  forceRefresh: boolean,
): Promise<SwedishCinemaScanResult> {
  if (
    !forceRefresh &&
    swedenCinemaScanCache &&
    swedenCinemaScanCache.expiresAt > Date.now() &&
    swedenCinemaScanCache.dayISO === todayISO
  ) {
    return swedenCinemaScanCache.data;
  }

  const baseDate = new Date(`${todayISO}T12:00:00Z`);
  const day1 = new Date(baseDate.getTime() + 86400000).toISOString().slice(0, 10);
  const day2 = new Date(baseDate.getTime() + 2 * 86400000).toISOString().slice(0, 10);
  const dateWindows: (string | undefined)[] = [undefined, day1, day2];

  const byKey = new Map<string, BioSeFilmRaw>();
  const requests: {lat: number; lon: number; date?: string}[] = [];
  for (const region of SWEDEN_CINEMA_SCAN_REGIONS) {
    for (const date of dateWindows) {
      requests.push({lat: region.lat, lon: region.lon, date});
    }
  }

  await runWithConcurrency(requests, 10, async (req) => {
    try {
      const res = await fetch('https://www.bio.se/api/films/on-cinemas-now', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': 'FilmstadenLite/1.12.0 (https://github.com/C2K27/Filmstaden-Lite)',
        },
        body: JSON.stringify(
          req.date ? {lat: req.lat, lon: req.lon, date: req.date} : {lat: req.lat, lon: req.lon},
        ),
        signal: AbortSignal.timeout(7000),
      });
      if (!res.ok) return;
      const json = (await res.json()) as {uniqueFilms?: BioSeFilmRaw[]};
      const films = Array.isArray(json?.uniqueFilms) ? json.uniqueFilms : [];
      for (const f of films) {
        const cleanTitle = cleanCinemaTitle(f.title);
        if (!cleanTitle) continue;
        const normKey = normalizeCinemaTitleKey(cleanTitle);
        if (!normKey) continue;
        const existing = byKey.get(normKey);
        if (!existing) {
          byKey.set(normKey, f);
        } else {
          // Prefer entry with poster & longer synopsis
          const existingScore =
            (existing.poster_url ? 2 : 0) + ((existing.synopsis || '').length > 40 ? 1 : 0);
          const nextScore =
            (f.poster_url ? 2 : 0) + ((f.synopsis || '').length > 40 ? 1 : 0);
          if (nextScore > existingScore) {
            byKey.set(normKey, f);
          }
        }
      }
    } catch {
      // Keep scanning remaining Swedish regions
    }
  });

  const nowShowing: BioSeFilmRaw[] = [];
  const earlyPresales: BioSeFilmRaw[] = [];
  for (const film of byKey.values()) {
    const synopsisText = decodeHtmlSynopsis(film.synopsis);
    if (STREAMING_EXCLUSIVE_RE.test(synopsisText)) continue;
    const relISO = normalizeIsoDate(film.release_date);
    // Strict Source Check separation: pre-release presales never enter Now Showing
    if (relISO && relISO > todayISO) {
      earlyPresales.push(film);
    } else {
      nowShowing.push(film);
    }
  }

  const result: SwedishCinemaScanResult = {nowShowing, earlyPresales};
  if (nowShowing.length > 0) {
    swedenCinemaScanCache = {
      expiresAt: Date.now() + SYNC_TTL_MS,
      dayISO: todayISO,
      data: result,
    };
  }
  return result;
}

function mapBioSeFilmToDTO(
  raw: BioSeFilmRaw,
  mode: 'now' | 'upcoming',
  lang: 'sv' | 'en',
): LiveMovieDTO | null {
  const title = cleanCinemaTitle(raw.title);
  if (!title || title.length < 2) return null;
  const releaseDateISO = normalizeIsoDate(raw.release_date);
  const rawYear = releaseDateISO ? Number(releaseDateISO.slice(0, 4)) : null;
  // Filter placeholder 1970-01-01 dates used by some special cinema screenings
  const releaseYear = rawYear && rawYear > 1900 && releaseDateISO !== '1970-01-01' ? rawYear : null;
  const safeReleaseDateISO = releaseDateISO === '1970-01-01' ? null : releaseDateISO;
  const synopsis = decodeHtmlSynopsis(raw.synopsis);
  const posterUrl = sanitizePosterUrl(raw.poster_url || raw.social_media_image);
  const genre = formatCinemaGenre(raw.genre, lang, `${title} ${synopsis}`);

  return {
    id: `${mode === 'upcoming' ? 'upcoming' : 'cinema'}:${raw.parent_film_id || raw.id || normalizeCinemaTitleKey(title)}`,
    provider: mode === 'upcoming' ? 'upcoming' : 'swedish_cinemas',
    title,
    originalTitle: title,
    synopsis,
    runtimeMinutes: null,
    genre,
    releaseYear,
    releaseDateISO: safeReleaseDateISO,
    isUpcoming: mode === 'upcoming',
    verifiedTheaterOnly: true,
    director: null,
    posterUrl,
    officialSearchUrl: buildOfficialSearchUrl(title),
    previewVideoUrl: null,
    youtubeKey: null,
    hasTrailer: false,
  };
}

// ---------------------------------------------------------------------------
// LAYER 2: SYNC CHECK — Hourly Freshness, Rollover & Last-Known-Good Fallback
// ---------------------------------------------------------------------------

async function getSwedenMovies(lang: 'sv' | 'en', forceRefresh: boolean): Promise<MoviesCacheEntry> {
  const todayISO = new Date().toISOString().slice(0, 10);
  const cached = moviesCache.get(lang);
  const isSameDay = Boolean(cached && cached.updatedAt.slice(0, 10) === todayISO);
  if (!forceRefresh && cached && cached.expiresAt > Date.now() && isSameDay && cached.movies.length > 0) {
    return cached;
  }

  try {
    // 1. Source Check: Attempt official Filmstaden feed first, then full Swedish cinema showtime feeds
    let source: CatalogSourceId = 'filmstaden';
    let movies = await tryFetchFilmstadenDirect('now', lang, todayISO);

    if (!movies || movies.length === 0) {
      source = 'swedish_cinemas';
      const scan = await scanSwedishActiveTheaterScreenings(todayISO, forceRefresh);
      movies = scan.nowShowing
        .map((f) => mapBioSeFilmToDTO(f, 'now', lang))
        .filter((m): m is LiveMovieDTO => m !== null);
    }

    if (movies.length === 0) {
      throw new Error('NO_ACTIVE_THEATER_MOVIES_FOUND');
    }

    // Sort active theater releases: newest current theatrical releases first,
    // repertory/classic archive screenings cleanly placed after current runs
    const currentYear = Number(todayISO.slice(0, 4));
    movies.sort((a, b) => {
      const aRecent = (a.releaseYear || 0) >= currentYear - 1 ? 0 : 1;
      const bRecent = (b.releaseYear || 0) >= currentYear - 1 ? 0 : 1;
      if (aRecent !== bRecent) return aRecent - bRecent;
      const aPoster = a.posterUrl ? 0 : 1;
      const bPoster = b.posterUrl ? 0 : 1;
      if (aPoster !== bPoster) return aPoster - bPoster;
      return (b.releaseDateISO || '').localeCompare(a.releaseDateISO || '');
    });

    // Enrich top active theatrical films concurrently with live IMDb scores & official YouTube trailers
    // (Remaining titles already have verified cinema posters & synopses and hydrate on tap)
    const toEnrich = movies.slice(0, NOW_SHOWING_ENRICH_COUNT);
    const enrichedMedia = await runWithConcurrency(toEnrich, 8, async (movie) => {
      const [ratingSummary, youtubeKey] = await Promise.all([
        fetchImdbRatingSummary(movie.title, movie.releaseYear),
        fetchYoutubeUpcomingTrailer(movie.title, movie.releaseYear, null, movie.director),
      ]);
      return {ratingSummary, youtubeKey};
    });

    const finalMovies: LiveMovieDTO[] = movies.map((movie, idx) => {
      if (idx >= enrichedMedia.length) return movie;
      const extra = enrichedMedia[idx];
      const ytKey = extra?.youtubeKey || movie.youtubeKey;
      return {
        ...movie,
        youtubeKey: ytKey,
        hasTrailer: Boolean(ytKey || movie.previewVideoUrl),
        imdbId: extra?.ratingSummary?.imdbId || movie.imdbId || null,
        imdbRating: extra?.ratingSummary?.imdbRating ?? movie.imdbRating ?? null,
        imdbVotes: extra?.ratingSummary?.imdbVotes ?? movie.imdbVotes ?? null,
      };
    });

    const entry: MoviesCacheEntry = {
      expiresAt: Date.now() + SYNC_TTL_MS,
      provider: source,
      source,
      verifiedTheaterOnly: true,
      totalAvailable: finalMovies.length,
      isFallback: false,
      updatedAt: new Date().toISOString(),
      movies: finalMovies,
    };
    moviesCache.set(lang, entry);
    return entry;
  } catch (err) {
    // Sync Check Fallback: preserve last verified live snapshot if upstream temporarily fails
    if (cached && cached.movies.length > 0) {
      return {...cached, isFallback: true};
    }
    throw err;
  }
}

async function searchSwedenMovies(query: string, lang: 'sv' | 'en'): Promise<MoviesCacheEntry> {
  const cacheKey = `${lang}:${query.toLowerCase()}`;
  const cached = searchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached;
  }

  const lowerQ = query.toLowerCase();
  const byTitleKey = new Map<string, LiveMovieDTO>();

  // Search strictly across live verified Swedish theater Now Showing + Upcoming catalogs first
  const [nowEntry, upcomingEntry, bioSearchRes] = await Promise.all([
    getSwedenMovies(lang, false).catch(() => null),
    fetchUpcomingMovies(lang, false).catch(() => null),
    fetch('https://www.bio.se/api/filters/searchbar', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': 'FilmstadenLite/1.12.0 (https://github.com/C2K27/Filmstaden-Lite)',
      },
      body: JSON.stringify({query}),
      signal: AbortSignal.timeout(5000),
    }).catch(() => null),
  ]);

  const matchAndAdd = (movie: LiveMovieDTO) => {
    const hay = `${movie.title} ${movie.originalTitle} ${movie.genre} ${movie.director || ''}`.toLowerCase();
    if (!hay.includes(lowerQ)) return;
    const key = normalizeCinemaTitleKey(movie.title);
    if (key && !byTitleKey.has(key)) {
      byTitleKey.set(key, movie);
    }
  };

  for (const m of nowEntry?.movies || []) matchAndAdd(m);
  for (const m of upcomingEntry?.movies || []) matchAndAdd(m);

  // Merge live Swedish cinema searchbar hits for active/upcoming theater titles
  if (bioSearchRes && bioSearchRes.ok) {
    try {
      const json = (await bioSearchRes.json()) as {
        results?: {type?: string; id?: number | string; title?: string; name?: string; poster_url?: string; release_date?: string}[];
      };
      const todayISO = new Date().toISOString().slice(0, 10);
      for (const hit of json.results || []) {
        if (hit.type && hit.type.toLowerCase() !== 'film' && hit.type.toLowerCase() !== 'movie') continue;
        const title = cleanCinemaTitle(hit.title || hit.name);
        if (!title) continue;
        const key = normalizeCinemaTitleKey(title);
        if (!key || byTitleKey.has(key)) continue;
        const relISO = normalizeIsoDate(hit.release_date);
        const isUp = Boolean(relISO && relISO > todayISO);
        byTitleKey.set(key, {
          id: `cinema-search:${hit.id || key}`,
          provider: isUp ? 'upcoming' : 'swedish_cinemas',
          title,
          originalTitle: title,
          synopsis: '',
          runtimeMinutes: null,
          genre: lang === 'sv' ? 'Biografi' : 'Cinema',
          releaseYear: relISO ? Number(relISO.slice(0, 4)) : null,
          releaseDateISO: relISO,
          isUpcoming: isUp,
          verifiedTheaterOnly: true,
          director: null,
          posterUrl: sanitizePosterUrl(hit.poster_url),
          officialSearchUrl: buildOfficialSearchUrl(title),
          previewVideoUrl: null,
          youtubeKey: null,
          hasTrailer: false,
        });
      }
    } catch {
      // Ignore searchbar parse errors
    }
  }

  const movies = Array.from(byTitleKey.values()).sort((a, b) => {
    const aExact = a.title.toLowerCase().includes(lowerQ) ? 0 : 1;
    const bExact = b.title.toLowerCase().includes(lowerQ) ? 0 : 1;
    if (aExact !== bExact) return aExact - bExact;
    const aNow = a.isUpcoming ? 1 : 0;
    const bNow = b.isUpcoming ? 1 : 0;
    if (aNow !== bNow) return aNow - bNow;
    return (b.releaseYear || 0) - (a.releaseYear || 0);
  });

  const entry: MoviesCacheEntry = {
    expiresAt: Date.now() + 15 * 60 * 1000,
    provider: 'swedish_cinemas',
    source: 'swedish_cinemas',
    verifiedTheaterOnly: true,
    totalAvailable: movies.length,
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

interface RawUpcomingFilm {
  wikiTitle: string;
  displayTitle: string;
  releaseDateISO: string;
  director: string | null;
  studio: string | null;
}

function stripWikiMarkup(raw: string): string {
  return raw
    .replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, '')
    .replace(/<ref[^>]*\/>/gi, '')
    .replace(/\[\[(?:[^|\]]+\|)?([^\]]+)\]\]/g, '$1')
    .replace(/''+/g, '')
    .replace(/\{\{[^}]+\}\}/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function inferGenreFromText(text: string, lang: 'sv' | 'en'): string {
  const lower = text.toLowerCase();
  const rules: [RegExp, string, string][] = [
    [/\b(sci-fi|science fiction|space|cyberpunk|dystopian)\b/, 'Sci-Fi', 'Sci-Fi'],
    [/\b(animated|animation|anime|pixar|dreamworks)\b/, 'Animerat', 'Animation'],
    [/\b(horror|supernatural|slasher|vampire|zombie|haunted)\b/, 'Skräck', 'Horror'],
    [/\b(superhero|marvel|dc studios|batman|spider-man|avengers)\b/, 'Action', 'Action'],
    [/\b(action|martial arts|espionage|spy|heist)\b/, 'Action', 'Action'],
    [/\b(thriller|mystery|suspense|crime|detective)\b/, 'Thriller', 'Thriller'],
    [/\b(romantic comedy|rom-com|romance|romantic)\b/, 'Romantik', 'Romance'],
    [/\b(comedy|satire|parody|comedic)\b/, 'Komedi', 'Comedy'],
    [/\b(fantasy|magical|mytholog|wizard|dragon)\b/, 'Fantasy', 'Fantasy'],
    [/\b(adventure|expedition|quest)\b/, 'Äventyr', 'Adventure'],
    [/\b(musical|concert)\b/, 'Musikal', 'Musical'],
    [/\b(documentary|biographical|biopic)\b/, 'Drama', 'Drama'],
    [/\b(drama|historical|war film)\b/, 'Drama', 'Drama'],
  ];
  for (const [re, svLabel, enLabel] of rules) {
    if (re.test(lower)) return lang === 'sv' ? svLabel : enLabel;
  }
  return lang === 'sv' ? 'Kommande premiär' : 'Upcoming Release';
}

function parseWikipediaYearFilms(wikitext: string, year: number, todayISO: string): RawUpcomingFilm[] {
  const results: RawUpcomingFilm[] = [];
  const rows = wikitext.split(/\n\|-/);
  let currentMonth = 0;
  let currentDay = 0;

  for (const row of rows) {
    const sortMonthMatch = row.match(/data-sort-value="(\d{2})"/);
    const ariaMonthMatch = row.match(/aria-label="([A-Za-z]+)"/);
    if (sortMonthMatch) {
      const m = Number(sortMonthMatch[1]);
      if (m >= 1 && m <= 12) {
        currentMonth = m;
        currentDay = 0;
      }
    } else if (ariaMonthMatch) {
      const mapped = MONTH_NAME_TO_NUM[ariaMonthMatch[1].toLowerCase()];
      if (mapped) {
        currentMonth = mapped;
        currentDay = 0;
      }
    }

    const dayMatch = row.match(
      /\|\s*(?:rowspan="\d+"\s*)?style="[^"]*text-align:\s*center[^"]*"\s*\|\s*'''(\d{1,2})'''/,
    );
    if (dayMatch) {
      currentDay = Number(dayMatch[1]);
    }

    if (currentMonth < 1 || currentMonth > 12 || currentDay < 1 || currentDay > 31) {
      continue;
    }

    const titleLinkMatch = row.match(/\|\s*''\[\[([^|\]]+)(?:\|([^\]]+))?\]\]''/);
    if (!titleLinkMatch) continue;

    const wikiTitle = titleLinkMatch[1].trim();
    const displayTitle = (titleLinkMatch[2] || titleLinkMatch[1]).replace(/\s*\([^)]*film\)$/i, '').trim();
    if (!displayTitle || displayTitle.length < 2) continue;

    const releaseDateISO = `${year}-${String(currentMonth).padStart(2, '0')}-${String(currentDay).padStart(2, '0')}`;
    if (releaseDateISO < todayISO) continue;

    const afterTitle = row.slice((titleLinkMatch.index || 0) + titleLinkMatch[0].length);
    const cells = afterTitle.split('||');
    const studio = cells[1] ? stripWikiMarkup(cells[1]).slice(0, 80) : null;
    const crewRaw = cells[2] ? stripWikiMarkup(cells[2]) : '';
    const directorMatch = crewRaw.match(/^([^;(]{2,60})\s*\((?:[^)]*director[^)]*)\)/i);
    const director = directorMatch ? directorMatch[1].replace(/,\s*$/, '').trim() : null;

    results.push({
      wikiTitle,
      displayTitle,
      releaseDateISO,
      director: director || null,
      studio: studio || null,
    });
  }

  return results;
}

interface UpcomingMediaEnrichment {
  posterUrl: string | null;
  isPortraitPoster: boolean;
  youtubeKey: string | null;
  previewVideoUrl: string | null;
  imdbId: string | null;
  imdbRating: number | null;
  imdbVotes: number | null;
}

const upcomingMediaCache = new Map<string, {expiresAt: number; data: UpcomingMediaEnrichment}>();

const FAKE_TRAILER_REJECT_RE =
  /\b(concept|fan[\s-]?made|fan[\s-]?trailer|fake|parody|spoof|ai[\s-]?generated|ai[\s-]?trailer|reaction|reacts|breakdown|explained|review|recap|ending explained|pitch meeting|honest trailer|ost|soundtrack|theme song|music video|lyric|full movie|behind the scenes|interview|podcast|cast reveal|announcement|rumor|leak|theory|analysis|mashup|edit|tribute|gameplay|walkthrough|episode|season \d+|screen culture|kh studio|royal trailer|teaserspro|stryder hd|ultra trailers|darth trailer|multiverse of trailers|visual studio|trailer expo|cycu1)\b/i;

const OFFICIAL_TRAILER_CHANNEL_RE =
  /\b(sony pictures|warner bros|universal pictures|paramount pictures|walt disney|disney|pixar|marvel|dc\b|20th century|searchlight|focus features|a24|neon|lionsgate|amazon mgm|mgm|apple tv|netflix|prime video|hulu|peacock|max\b|hbo|blumhouse|miramax|mubi|vertical|ifc films|magnolia|roadside attractions|bleecker street|angel studios|studiocanal|working title|briarcliff|saban|shout|filmstaden|sf studios|nordisk film|rotten tomatoes trailers|ign\b|kinocheck|one media|joblo|movieclips|filmselect|entertainment tonight|fandango|fandango at home)\b/i;

const TRAILER_KEYWORD_RE = /\b(trailer|teaser|first look|official look|sneak peek)\b/i;

function normalizeMediaTitle(title: string): string {
  return title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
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

function titlesStronglyMatch(movieTitle: string, candidateTitle: string): boolean {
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

interface ImdbRatingSummary {
  imdbId: string | null;
  imdbRating: number | null;
  imdbVotes: number | null;
}

const imdbRatingCache = new Map<string, {expiresAt: number; data: ImdbRatingSummary}>();
const MAX_IMDB_RATING_CACHE = 400;

async function fetchImdbGraphqlRatingById(
  imdbId: string,
): Promise<{imdbRating: number | null; imdbVotes: number | null}> {
  if (!/^tt\d{5,12}$/i.test(imdbId)) {
    return {imdbRating: null, imdbVotes: null};
  }
  try {
    const res = await fetch('https://caching.graphql.imdb.com/', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        'x-imdb-client-name': 'imdb-web-next',
      },
      body: JSON.stringify({
        query: 'query ($id: ID!) { title(id: $id) { ratingsSummary { aggregateRating voteCount } } }',
        variables: {id: imdbId},
      }),
      signal: AbortSignal.timeout(4000),
    });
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

async function fetchImdbRatingSummary(
  title: string,
  releaseYear: number | null,
  knownImdbId?: string | null,
): Promise<ImdbRatingSummary> {
  const cacheKey = `${normalizeMediaTitle(title)}:${releaseYear || ''}`;
  const cached = imdbRatingCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  let imdbId: string | null =
    knownImdbId && /^tt\d{5,12}$/i.test(knownImdbId) ? knownImdbId : null;

  if (!imdbId) {
    const slug = title
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '')
      .slice(0, 60);

    if (slug) {
      try {
        const res = await fetch(
          `https://v3.sg.media-imdb.com/suggestion/x/${encodeURIComponent(slug)}.json`,
          {
            headers: {
              Accept: 'application/json',
              'User-Agent': 'FilmstadenLite/1.12.0',
            },
            signal: AbortSignal.timeout(4000),
          },
        );
        if (res.ok) {
          const data = (await res.json()) as {
            d?: {id?: string; l?: string; qid?: string; y?: number}[];
          };
          const items = Array.isArray(data.d) ? data.d : [];
          const normTarget = normalizeMediaTitle(title);
          const isMovieItem = (item: {id?: string; qid?: string}) =>
            Boolean(item.id && /^tt\d{5,12}$/i.test(item.id)) &&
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
    ? await fetchImdbGraphqlRatingById(imdbId)
    : {imdbRating: null, imdbVotes: null};

  const summary: ImdbRatingSummary = {
    imdbId,
    imdbRating: rating.imdbRating,
    imdbVotes: rating.imdbVotes,
  };

  if (imdbRatingCache.size >= MAX_IMDB_RATING_CACHE) {
    const oldest = imdbRatingCache.keys().next().value;
    if (oldest) imdbRatingCache.delete(oldest);
  }
  imdbRatingCache.set(cacheKey, {
    expiresAt: Date.now() + UPCOMING_MEDIA_CACHE_TTL_MS,
    data: summary,
  });

  return summary;
}

async function fetchImdbUpcomingPoster(
  title: string,
  releaseYear: number | null,
): Promise<{imdbId: string | null; posterUrl: string | null; isPortrait: boolean}> {
  const slug = title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 60);
  if (!slug) return {imdbId: null, posterUrl: null, isPortrait: false};

  try {
    const res = await fetch(
      `https://v3.sg.media-imdb.com/suggestion/x/${encodeURIComponent(slug)}.json`,
      {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'FilmstadenLite/1.12.0',
        },
        signal: AbortSignal.timeout(4500),
      },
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
      if (!item.id || !/^tt\d{5,12}$/i.test(item.id) || !item.l) return false;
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

async function fetchYoutubeUpcomingTrailer(
  title: string,
  releaseYear: number | null,
  studio: string | null,
  director: string | null,
): Promise<string | null> {
  const query = `${title} ${releaseYear || ''} official trailer`.trim();
  try {
    const res = await fetch(
      `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`,
      {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          'Accept-Language': 'en-US,en;q=0.9',
        },
        signal: AbortSignal.timeout(5000),
      },
    );
    if (!res.ok) return null;
    const html = await res.text();
    const match = html.match(/var ytInitialData = (\{[\s\S]*?\});<\/script>/);
    if (!match) return null;

    const json = JSON.parse(match[1]) as {
      contents?: {
        twoColumnSearchResultsRenderer?: {
          primaryContents?: {
            sectionListRenderer?: {
              contents?: {
                itemSectionRenderer?: {
                  contents?: {
                    videoRenderer?: {
                      videoId?: string;
                      title?: {runs?: {text?: string}[]};
                      ownerText?: {runs?: {text?: string}[]};
                      ownerBadges?: {metadataBadgeRenderer?: {style?: string}}[];
                      lengthText?: {simpleText?: string};
                    };
                  }[];
                };
              }[];
            };
          };
        };
      };
    };

    const sections =
      json.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer
        ?.contents || [];

    const normMovie = normalizeMediaTitle(title);
    const movieWords = normMovie.split(' ').filter(Boolean);
    const isShortAmbiguousTitle = movieWords.length <= 1 || normMovie.length <= 7;
    const normStudio = studio ? normalizeMediaTitle(studio) : '';
    const normDirector = director ? normalizeMediaTitle(director) : '';

    let bestId: string | null = null;
    let bestScore = 0;
    let inspected = 0;

    for (const sec of sections) {
      for (const item of sec.itemSectionRenderer?.contents || []) {
        const vr = item.videoRenderer;
        if (!vr?.videoId) continue;
        inspected++;
        if (inspected > 12) break;

        const videoId = sanitizeYoutubeKey(vr.videoId);
        if (!videoId) continue;

        const vTitle = (vr.title?.runs || []).map((r) => r.text || '').join('').trim();
        const channel = (vr.ownerText?.runs || []).map((r) => r.text || '').join('').trim();
        if (!vTitle || !TRAILER_KEYWORD_RE.test(vTitle)) continue;
        if (FAKE_TRAILER_REJECT_RE.test(vTitle) || FAKE_TRAILER_REJECT_RE.test(channel)) {
          continue;
        }

        const durSec = parseDurationSeconds(vr.lengthText?.simpleText);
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
          (normChannel.includes(normStudio.split(' ')[0]) ||
            normStudio.includes(normChannel));
        const matchesDirector =
          normDirector.length >= 4 &&
          (normVTitle.includes(normDirector) || normChannel.includes(normDirector));
        const hasYearInTitle = Boolean(
          releaseYear &&
            (vTitle.includes(String(releaseYear)) || vTitle.includes(String(releaseYear - 1))),
        );

        // For short/single-word titles, require extra confirmation so generic titles never false-match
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
      if (inspected > 12) break;
    }

    return bestScore >= 6 ? bestId : null;
  } catch {
    return null;
  }
}

async function fetchItunesUpcomingMedia(
  title: string,
  releaseYear: number | null,
): Promise<{posterUrl: string | null; previewVideoUrl: string | null}> {
  try {
    const res = await fetch(
      `https://itunes.apple.com/search?term=${encodeURIComponent(title)}&media=movie&country=us&limit=6`,
      {
        headers: {Accept: 'application/json'},
        signal: AbortSignal.timeout(4000),
      },
    );
    if (!res.ok) return {posterUrl: null, previewVideoUrl: null};
    const data = (await res.json()) as {results?: ItunesMovieItem[]};
    const items = Array.isArray(data.results) ? data.results : [];
    const normTarget = normalizeMediaTitle(title);

    const match = items.find((item) => {
      if (item.kind !== 'feature-movie' || !item.trackName) return false;
      const normItem = normalizeMediaTitle(item.trackName);
      if (normItem !== normTarget && !titlesStronglyMatch(title, item.trackName)) return false;
      const y = item.releaseDate ? Number(item.releaseDate.slice(0, 4)) : null;
      if (releaseYear && y && !Number.isNaN(y) && Math.abs(y - releaseYear) > 1) return false;
      return true;
    });

    if (!match) return {posterUrl: null, previewVideoUrl: null};
    const rawPoster = match.artworkUrl100
      ? match.artworkUrl100.replace(/\/\d+x\d+bb\.(jpg|png)$/i, '/600x900bb.jpg')
      : null;
    return {
      posterUrl: sanitizePosterUrl(rawPoster),
      previewVideoUrl: sanitizeVideoUrl(match.previewUrl),
    };
  } catch {
    return {posterUrl: null, previewVideoUrl: null};
  }
}

async function enrichSingleUpcomingFilm(
  item: RawUpcomingFilm,
  releaseYear: number | null,
  wikiPosterUrl: string | null,
): Promise<UpcomingMediaEnrichment> {
  const cacheKey = `${normalizeMediaTitle(item.displayTitle)}:${releaseYear || ''}`;
  const cached = upcomingMediaCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const [imdbResult, youtubeKey] = await Promise.all([
    fetchImdbUpcomingPoster(item.displayTitle, releaseYear),
    fetchYoutubeUpcomingTrailer(item.displayTitle, releaseYear, item.studio, item.director),
  ]);

  const ratingSummary = imdbResult.imdbId
    ? await fetchImdbRatingSummary(item.displayTitle, releaseYear, imdbResult.imdbId)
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
  if (!posterUrl || (!youtubeKey && !previewVideoUrl)) {
    const itunes = await fetchItunesUpcomingMedia(item.displayTitle, releaseYear);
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

  const data: UpcomingMediaEnrichment = {
    posterUrl,
    isPortraitPoster,
    youtubeKey,
    previewVideoUrl,
    imdbId: ratingSummary.imdbId,
    imdbRating: ratingSummary.imdbRating,
    imdbVotes: ratingSummary.imdbVotes,
  };

  if (upcomingMediaCache.size >= MAX_UPCOMING_MEDIA_CACHE) {
    const oldestKey = upcomingMediaCache.keys().next().value;
    if (oldestKey) upcomingMediaCache.delete(oldestKey);
  }
  upcomingMediaCache.set(cacheKey, {
    expiresAt: Date.now() + UPCOMING_MEDIA_CACHE_TTL_MS,
    data,
  });

  return data;
}

async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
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

async function fetchUpcomingMovies(lang: 'sv' | 'en', forceRefresh: boolean): Promise<MoviesCacheEntry> {
  const todayISO = new Date().toISOString().slice(0, 10);

  const cached = upcomingCache.get(lang);
  const isSameDay = Boolean(cached && cached.updatedAt.slice(0, 10) === todayISO);
  const hasPastOrTodayItems = Boolean(
    cached?.movies.some((m) => Boolean(m.releaseDateISO && m.releaseDateISO <= todayISO)),
  );
  if (
    !forceRefresh &&
    cached &&
    cached.expiresAt > Date.now() &&
    isSameDay &&
    !hasPastOrTodayItems &&
    cached.movies.length > 0
  ) {
    return cached;
  }

  try {
    // 1. Source Check: Attempt official Filmstaden upcoming feed first, then full Swedish cinema coming-soon feed
    let source: CatalogSourceId = 'filmstaden';
    let rawMovies = await tryFetchFilmstadenDirect('upcoming', lang, todayISO);

    // Fetch active theater screenings set so zero Now Showing titles ever duplicate in Upcoming
    const activeScan = await scanSwedishActiveTheaterScreenings(todayISO, false).catch(() => ({
      nowShowing: [] as BioSeFilmRaw[],
      earlyPresales: [] as BioSeFilmRaw[],
    }));
    const activeNowKeys = new Set<string>(
      activeScan.nowShowing
        .map((f) => normalizeCinemaTitleKey(f.title || ''))
        .filter((k): k is string => Boolean(k)),
    );

    if (!rawMovies || rawMovies.length === 0) {
      source = 'swedish_cinemas';
      const csRes = await fetch('https://www.bio.se/api/films/coming-soon', {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'FilmstadenLite/1.12.0 (https://github.com/C2K27/Filmstaden-Lite)',
        },
        signal: AbortSignal.timeout(9000),
      });
      if (!csRes.ok) {
        throw new Error(`SWEDISH_CINEMA_UPCOMING_HTTP_${csRes.status}`);
      }
      const csJson = (await csRes.json()) as {uniqueFilms?: BioSeFilmRaw[]};
      const csList = Array.isArray(csJson?.uniqueFilms) ? csJson.uniqueFilms : [];

      const byTitleKey = new Map<string, LiveMovieDTO>();
      const ingestUpcoming = (raw: BioSeFilmRaw) => {
        const mapped = mapBioSeFilmToDTO(raw, 'upcoming', lang);
        if (!mapped) return;
        if (STREAMING_EXCLUSIVE_RE.test(mapped.synopsis)) return;
        // Strict Separation: must have a future Swedish theatrical premiere date (> todayISO)
        if (!mapped.releaseDateISO || mapped.releaseDateISO <= todayISO) return;
        const normKey = normalizeCinemaTitleKey(mapped.title);
        if (!normKey || activeNowKeys.has(normKey)) return;
        const existing = byTitleKey.get(normKey);
        if (!existing) {
          byTitleKey.set(normKey, mapped);
        } else if (!existing.posterUrl && mapped.posterUrl) {
          byTitleKey.set(normKey, mapped);
        }
      };

      for (const film of csList) ingestUpcoming(film);
      for (const presale of activeScan.earlyPresales) ingestUpcoming(presale);
      rawMovies = Array.from(byTitleKey.values());
    } else {
      // Enforce strict separation on Filmstaden direct results too
      const seen = new Set<string>();
      rawMovies = rawMovies.filter((m) => {
        if (!m.releaseDateISO || m.releaseDateISO <= todayISO) return false;
        const k = normalizeCinemaTitleKey(m.title);
        if (!k || seen.has(k) || activeNowKeys.has(k)) return false;
        seen.add(k);
        return true;
      });
    }

    if (rawMovies.length === 0) {
      throw new Error('NO_UPCOMING_THEATER_MOVIES_FOUND');
    }

    // Sort ALL upcoming Swedish cinema releases chronologically by premiere date (ZERO hard cap!)
    rawMovies.sort((a, b) => (a.releaseDateISO || '9999-99-99').localeCompare(b.releaseDateISO || '9999-99-99'));

    // Pre-enrich the earliest upcoming Swedish releases concurrently with live IMDb ratings & official YouTube trailers
    // (Remaining titles already have verified Swedish cinema posters & synopses and hydrate on tap)
    const toEnrich = rawMovies.slice(0, UPCOMING_ENRICH_COUNT);
    const mediaList = await runWithConcurrency(toEnrich, 8, async (item) => {
      const [imdbResult, youtubeKey] = await Promise.all([
        fetchImdbUpcomingPoster(item.title, item.releaseYear),
        fetchYoutubeUpcomingTrailer(item.title, item.releaseYear, null, item.director),
      ]);
      const ratingSummary = imdbResult.imdbId
        ? await fetchImdbRatingSummary(item.title, item.releaseYear, imdbResult.imdbId)
        : {imdbId: null, imdbRating: null, imdbVotes: null};
      return {
        posterUrl: item.posterUrl || (imdbResult.isPortrait ? imdbResult.posterUrl : null) || imdbResult.posterUrl,
        youtubeKey,
        imdbId: ratingSummary.imdbId,
        imdbRating: ratingSummary.imdbRating,
        imdbVotes: ratingSummary.imdbVotes,
      };
    });

    const movies: LiveMovieDTO[] = rawMovies.map((movie, idx) => {
      if (idx >= mediaList.length) return movie;
      const media = mediaList[idx];
      const ytKey = media?.youtubeKey || movie.youtubeKey;
      return {
        ...movie,
        posterUrl: movie.posterUrl || media?.posterUrl || null,
        youtubeKey: ytKey,
        hasTrailer: Boolean(ytKey || movie.previewVideoUrl),
        imdbId: media?.imdbId || movie.imdbId || null,
        imdbRating: media?.imdbRating ?? movie.imdbRating ?? null,
        imdbVotes: media?.imdbVotes ?? movie.imdbVotes ?? null,
      };
    });

    const entry: MoviesCacheEntry = {
      expiresAt: Date.now() + UPCOMING_CACHE_TTL_MS,
      provider: 'upcoming',
      source,
      verifiedTheaterOnly: true,
      totalAvailable: movies.length,
      isFallback: false,
      updatedAt: new Date().toISOString(),
      movies,
    };
    upcomingCache.set(lang, entry);
    return entry;
  } catch (err) {
    // Sync Check Fallback: preserve last verified live snapshot if upstream temporarily fails
    if (cached && cached.movies.length > 0) {
      return {...cached, isFallback: true};
    }
    throw err;
  }
}

const APP_VERSION = '1.12.0';
const GITHUB_REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const RAW_ENV_REPO = (process.env.GITHUB_REPO || '').trim();
const GITHUB_REPO = GITHUB_REPO_RE.test(RAW_ENV_REPO) ? RAW_ENV_REPO : 'C2K27/Filmstaden-Lite';
const GITHUB_RELEASES_WEB_URL = `https://github.com/${GITHUB_REPO}/releases`;
const GITHUB_ACTIONS_WEB_URL = `https://github.com/${GITHUB_REPO}/actions`;
const GITHUB_LATEST_APK_URL = `https://github.com/${GITHUB_REPO}/releases/latest/download/Filmstaden-Lite.apk`;
const ALLOWED_GITHUB_HOST_RE =
  /^(github\.com|objects\.githubusercontent\.com|release-assets\.githubusercontent\.com)$/i;
const RELEASE_CACHE_TTL_MS = 60 * 1000;
const RELEASE_EMPTY_CACHE_TTL_MS = 15 * 1000;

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
  appVersion: string;
  repo: string;
  releasesUrl: string;
  actionsUrl: string;
  latestApkUrl: string;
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
    appVersion: APP_VERSION,
    repo: GITHUB_REPO,
    releasesUrl: GITHUB_RELEASES_WEB_URL,
    actionsUrl: GITHUB_ACTIONS_WEB_URL,
    latestApkUrl: GITHUB_LATEST_APK_URL,
    checkedAt: new Date().toISOString(),
    release: mapped,
  };

  releaseCache = {
    expiresAt: Date.now() + (mapped ? RELEASE_CACHE_TTL_MS : RELEASE_EMPTY_CACHE_TTL_MS),
    payload,
  };
  return payload;
}

interface ServerLetterboxdEntry {
  title: string;
  normalizedTitle: string;
  year: number | null;
  watchedDate: string | null;
  rating: number | null;
  link: string;
}

interface ServerLetterboxdPayload {
  username: string;
  profileUrl: string;
  syncedAt: string;
  entries: ServerLetterboxdEntry[];
}

const letterboxdCache = new Map<string, {expiresAt: number; payload: ServerLetterboxdPayload}>();

function decodeServerXml(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .trim();
}

function extractServerXmlTag(block: string, tagName: string): string {
  const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = block.match(new RegExp(`<${escaped}[^>]*>([\\s\\S]*?)<\\/${escaped}>`, 'i'));
  return m ? decodeServerXml(m[1]) : '';
}

function normalizeServerTitle(title: string): string {
  return title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function parseServerLetterboxdXml(xml: string, username: string): ServerLetterboxdPayload {
  const itemMatches = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];
  const entries: ServerLetterboxdEntry[] = [];
  const seen = new Set<string>();

  for (const item of itemMatches) {
    const filmTitle = extractServerXmlTag(item, 'letterboxd:filmTitle');
    if (!filmTitle) continue;
    const normalizedTitle = normalizeServerTitle(filmTitle);
    if (!normalizedTitle || seen.has(normalizedTitle)) continue;
    seen.add(normalizedTitle);

    const yearNum = Number(extractServerXmlTag(item, 'letterboxd:filmYear'));
    const watchedRaw = extractServerXmlTag(item, 'letterboxd:watchedDate');
    const ratingRaw = extractServerXmlTag(item, 'letterboxd:memberRating');
    const ratingNum = ratingRaw ? Number(ratingRaw) : NaN;
    const rawLink = extractServerXmlTag(item, 'link');
    const safeLink =
      rawLink && /^https:\/\/letterboxd\.com\//i.test(rawLink)
        ? rawLink
        : `https://letterboxd.com/search/films/${encodeURIComponent(filmTitle)}/`;

    entries.push({
      title: filmTitle,
      normalizedTitle,
      year: !Number.isNaN(yearNum) && yearNum > 1880 ? yearNum : null,
      watchedDate: /^\d{4}-\d{2}-\d{2}$/.test(watchedRaw) ? watchedRaw : null,
      rating: !Number.isNaN(ratingNum) && ratingNum >= 0.5 && ratingNum <= 5 ? ratingNum : null,
      link: safeLink,
    });
  }

  return {
    username,
    profileUrl: `https://letterboxd.com/${encodeURIComponent(username)}/`,
    syncedAt: new Date().toISOString(),
    entries,
  };
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');

  const ALLOWED_APK_ORIGIN_RE =
    /^(https?:\/\/localhost(:\d+)?|capacitor:\/\/localhost|ionic:\/\/localhost|https:\/\/[a-z0-9-]+\.run\.app)$/i;

  app.use('/api', (req, res, next) => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
    if (origin && ALLOWED_APK_ORIGIN_RE.test(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Accept, Content-Type');
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.get('/api/releases/latest', async (req, res) => {
    const forceRefresh = req.query.refresh === '1';
    try {
      const data = await fetchLatestGithubRelease(forceRefresh);
      res.setHeader('Cache-Control', 'no-store');
      res.json(data);
    } catch {
      res.setHeader('Cache-Control', 'no-store');
      res.status(502).json({
        error: 'RELEASES_UNAVAILABLE',
        appVersion: APP_VERSION,
        repo: GITHUB_REPO,
        releasesUrl: GITHUB_RELEASES_WEB_URL,
        actionsUrl: GITHUB_ACTIONS_WEB_URL,
        latestApkUrl: GITHUB_LATEST_APK_URL,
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
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        provider: data.provider,
        source: data.source,
        verifiedTheaterOnly: data.verifiedTheaterOnly,
        totalAvailable: data.totalAvailable,
        isFallback: Boolean(data.isFallback),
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

  app.get('/api/movies/upcoming', async (req, res) => {
    const rawLang = typeof req.query.lang === 'string' ? req.query.lang.toLowerCase() : 'sv';
    const lang: 'sv' | 'en' = rawLang === 'en' ? 'en' : 'sv';
    const forceRefresh = req.query.refresh === '1';

    try {
      const data = await fetchUpcomingMovies(lang, forceRefresh);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        provider: data.provider,
        source: data.source,
        verifiedTheaterOnly: data.verifiedTheaterOnly,
        totalAvailable: data.totalAvailable,
        isFallback: Boolean(data.isFallback),
        updatedAt: data.updatedAt,
        movies: data.movies,
      });
    } catch {
      res.status(502).json({
        error: 'UPCOMING_UNAVAILABLE',
        movies: [],
      });
    }
  });

  interface FilmDetailsDTO {
    imdbId: string | null;
    imdbRating: number | null;
    imdbVotes: number | null;
    runtimeMinutes: number | null;
    ageRating: string | null;
    genres: string[];
    director: string | null;
    writers: string[];
    cast: string[];
    synopsis: string | null;
    posterUrl: string | null;
    youtubeKey: string | null;
    previewVideoUrl: string | null;
    imdbUrl: string | null;
  }

  const filmDetailsCache = new Map<string, {expiresAt: number; details: FilmDetailsDTO}>();

  app.get('/api/movies/details', async (req, res) => {
    const rawTitle =
      typeof req.query.title === 'string' ? req.query.title.trim().slice(0, 100) : '';
    const rawYear = typeof req.query.year === 'string' ? Number(req.query.year) : NaN;
    const year = !Number.isNaN(rawYear) && rawYear >= 1880 && rawYear <= 2100 ? rawYear : null;
    const needTrailer = req.query.needTrailer === '1';

    if (rawTitle.length < 2) {
      res.status(400).json({error: 'INVALID_TITLE', details: null});
      return;
    }

    const cacheKey = `${normalizeMediaTitle(rawTitle)}:${year || ''}:${needTrailer ? 't' : 'n'}`;
    const cached = filmDetailsCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.setHeader('Cache-Control', 'no-cache');
      res.json({details: cached.details});
      return;
    }

    const slug = rawTitle
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '')
      .slice(0, 60);

    try {
      let imdbId: string | null = null;
      let fallbackCast: string[] = [];
      let fallbackPoster: string | null = null;

      if (slug) {
        const sugRes = await fetch(
          `https://v3.sg.media-imdb.com/suggestion/x/${encodeURIComponent(slug)}.json`,
          {
            headers: {Accept: 'application/json', 'User-Agent': 'FilmstadenLite/1.12.0'},
            signal: AbortSignal.timeout(4500),
          },
        ).catch(() => null);

        if (sugRes && sugRes.ok) {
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
          const normTarget = normalizeMediaTitle(rawTitle);
          const isMovieItem = (item: {id?: string; qid?: string}) =>
            Boolean(item.id && /^tt\d{5,12}$/i.test(item.id)) &&
            (item.qid === 'movie' || item.qid === 'tvMovie');

          const matched =
            items.find(
              (item) =>
                isMovieItem(item) &&
                item.l &&
                (normalizeMediaTitle(item.l) === normTarget || titlesStronglyMatch(rawTitle, item.l)) &&
                (!year || !item.y || Math.abs(item.y - year) <= 1),
            ) ||
            items.find(
              (item) =>
                isMovieItem(item) && (!year || !item.y || Math.abs(item.y - year) <= 1),
            ) ||
            items.find(isMovieItem);

          if (matched && matched.id) {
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
      }

      const [gqlResult, ytKey] = await Promise.all([
        imdbId
          ? fetch('https://caching.graphql.imdb.com/', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'User-Agent':
                  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
                'x-imdb-client-name': 'imdb-web-next',
              },
              body: JSON.stringify({
                query: `query ($id: ID!) { title(id: $id) { id ratingsSummary { aggregateRating voteCount } runtime { seconds } certificate { rating } plot { plotText { plainText } } primaryImage { url width height } genres { genres { text } } principalCredits { category { text } credits { name { nameText { text } } } } } }`,
                variables: {id: imdbId},
              }),
              signal: AbortSignal.timeout(5000),
            })
              .then(async (r) => (r.ok ? r.json() : null))
              .catch(() => null)
          : Promise.resolve(null),
        needTrailer
          ? fetchYoutubeUpcomingTrailer(rawTitle, year, null, null)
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

      let previewVideoUrl: string | null = null;
      if (!posterUrl || (needTrailer && !ytKey)) {
        const itunes = await fetchItunesUpcomingMedia(rawTitle, year);
        if (!posterUrl && itunes.posterUrl) posterUrl = itunes.posterUrl;
        if (needTrailer && !ytKey && itunes.previewVideoUrl) {
          previewVideoUrl = itunes.previewVideoUrl;
        }
      }

      const runtimeSec = tNode?.runtime?.seconds;
      const runtimeMinutes =
        typeof runtimeSec === 'number' && runtimeSec > 60 ? Math.round(runtimeSec / 60) : null;
      const aggRating = tNode?.ratingsSummary?.aggregateRating;
      const voteCount = tNode?.ratingsSummary?.voteCount;

      const details: FilmDetailsDTO = {
        imdbId,
        imdbRating:
          typeof aggRating === 'number' && aggRating > 0 && aggRating <= 10
            ? Math.round(aggRating * 10) / 10
            : null,
        imdbVotes: typeof voteCount === 'number' && voteCount > 0 ? voteCount : null,
        runtimeMinutes,
        ageRating:
          typeof tNode?.certificate?.rating === 'string' && tNode.certificate.rating.trim()
            ? tNode.certificate.rating.trim().slice(0, 20)
            : null,
        genres: (tNode?.genres?.genres || [])
          .map((g) => g.text?.trim() || '')
          .filter(Boolean)
          .slice(0, 4),
        director,
        writers,
        cast,
        synopsis:
          typeof tNode?.plot?.plotText?.plainText === 'string' &&
          tNode.plot.plotText.plainText.trim()
            ? tNode.plot.plotText.plainText.trim().slice(0, 500)
            : null,
        posterUrl,
        youtubeKey: ytKey,
        previewVideoUrl,
        imdbUrl: imdbId ? `https://www.imdb.com/title/${encodeURIComponent(imdbId)}/` : null,
      };

      if (filmDetailsCache.size >= 300) {
        const oldest = filmDetailsCache.keys().next().value;
        if (oldest) filmDetailsCache.delete(oldest);
      }
      filmDetailsCache.set(cacheKey, {
        expiresAt: Date.now() + UPCOMING_MEDIA_CACHE_TTL_MS,
        details,
      });

      if (details.imdbId || details.imdbRating) {
        const ratingKey = `${normalizeMediaTitle(rawTitle)}:${year || ''}`;
        imdbRatingCache.set(ratingKey, {
          expiresAt: Date.now() + UPCOMING_MEDIA_CACHE_TTL_MS,
          data: {
            imdbId: details.imdbId,
            imdbRating: details.imdbRating,
            imdbVotes: details.imdbVotes,
          },
        });
      }

      res.setHeader('Cache-Control', 'no-cache');
      res.json({details});
    } catch {
      res.status(502).json({error: 'DETAILS_UNAVAILABLE', details: null});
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

  app.get('/api/letterboxd/rss', async (req, res) => {
    const rawUser = typeof req.query.username === 'string' ? req.query.username.trim() : '';
    const username = rawUser
      .replace(/^https?:\/\/(?:www\.)?letterboxd\.com\//i, '')
      .replace(/^@/, '')
      .split('/')[0]
      .trim();

    if (!/^[a-zA-Z0-9_]{1,30}$/.test(username)) {
      res.status(400).json({error: 'INVALID_USERNAME'});
      return;
    }

    const cacheKey = username.toLowerCase();
    const cached = letterboxdCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.json(cached.payload);
      return;
    }

    try {
      const rssRes = await fetch(`https://letterboxd.com/${encodeURIComponent(username)}/rss/`, {
        headers: {
          Accept: 'application/rss+xml, application/xml, text/xml',
          'User-Agent': 'FilmstadenLite/1.12.0 (https://github.com/C2K27/Filmstaden-Lite)',
        },
        signal: AbortSignal.timeout(8000),
      });

      if (rssRes.status === 404) {
        res.status(404).json({error: 'USER_NOT_FOUND'});
        return;
      }
      if (!rssRes.ok) {
        res.status(502).json({error: 'LETTERBOXD_UNAVAILABLE'});
        return;
      }

      const xml = await rssRes.text();
      const payload = parseServerLetterboxdXml(xml, username);
      if (letterboxdCache.size >= 80) {
        const oldest = letterboxdCache.keys().next().value;
        if (oldest) letterboxdCache.delete(oldest);
      }
      letterboxdCache.set(cacheKey, {
        expiresAt: Date.now() + 10 * 60 * 1000,
        payload,
      });

      res.setHeader('Cache-Control', 'public, max-age=300');
      res.json(payload);
    } catch {
      res.status(502).json({error: 'LETTERBOXD_UNAVAILABLE'});
    }
  });

  const imdbLookupCache = new Map<
    string,
    {
      expiresAt: number;
      result: {imdbId: string; title: string; year: number | null; cast: string | null; url: string} | null;
    }
  >();

  app.get('/api/imdb/lookup', async (req, res) => {
    const rawQ = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
    const rawYear = typeof req.query.year === 'string' ? Number(req.query.year) : NaN;
    const year = !Number.isNaN(rawYear) && rawYear > 1880 ? rawYear : null;

    if (rawQ.length < 2) {
      res.json({result: null});
      return;
    }

    const cacheKey = `${rawQ.toLowerCase()}:${year || ''}`;
    const cached = imdbLookupCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.json({result: cached.result});
      return;
    }

    const slug = rawQ
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '');

    if (!slug) {
      res.json({result: null});
      return;
    }

    try {
      const imdbRes = await fetch(
        `https://v3.sg.media-imdb.com/suggestion/x/${encodeURIComponent(slug)}.json`,
        {
          headers: {
            Accept: 'application/json',
            'User-Agent': 'FilmstadenLite/1.12.0',
          },
          signal: AbortSignal.timeout(6000),
        },
      );
      if (!imdbRes.ok) {
        res.status(502).json({result: null});
        return;
      }

      const data = (await imdbRes.json()) as {
        d?: {id?: string; l?: string; qid?: string; y?: number; s?: string}[];
      };
      const items = Array.isArray(data.d) ? data.d : [];
      const isMovie = (item: {id?: string; qid?: string}) =>
        Boolean(item.id && /^tt\d{5,12}$/i.test(item.id)) &&
        (item.qid === 'movie' || item.qid === 'tvMovie');

      const match =
        items.find((item) => isMovie(item) && (!year || !item.y || Math.abs(item.y - year) <= 1)) ||
        items.find(isMovie);

      const result =
        match && match.id && match.l
          ? {
              imdbId: match.id,
              title: match.l,
              year: typeof match.y === 'number' ? match.y : null,
              cast: typeof match.s === 'string' && match.s.trim() ? match.s.trim() : null,
              url: `https://www.imdb.com/title/${encodeURIComponent(match.id)}/`,
            }
          : null;

      if (imdbLookupCache.size >= 250) {
        const oldest = imdbLookupCache.keys().next().value;
        if (oldest) imdbLookupCache.delete(oldest);
      }
      imdbLookupCache.set(cacheKey, {
        expiresAt: Date.now() + 24 * 60 * 60 * 1000,
        result,
      });

      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.json({result});
    } catch {
      res.status(502).json({result: null});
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
