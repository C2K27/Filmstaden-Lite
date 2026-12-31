import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const APP_VERSION = '1.13.0';
const APP_USER_AGENT = `FilmstadenLite/${APP_VERSION} (https://github.com/C2K27/Filmstaden-Lite)`;
const SYNC_TTL_MS = 60 * 60 * 1000;
const UPCOMING_CACHE_TTL_MS = SYNC_TTL_MS;
const UPCOMING_MEDIA_CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_SEARCH_CACHE_ENTRIES = 120;
const MAX_SEARCH_QUERY_LEN = 80;
const NOW_SHOWING_ENRICH_COUNT = 24;
const UPCOMING_ENRICH_COUNT = 32;
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 120;
const MAX_JSON_BYTES = 2 * 1024 * 1024;
const MAX_HTML_BYTES = 3 * 1024 * 1024;
const MIN_VALID_TIMESTAMP_MS = Date.parse('2020-01-01T00:00:00Z');
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;

type CatalogSourceId = 'filmstaden' | 'swedish_cinemas';
type CatalogConfidence = 'verified_direct' | 'verified_showtime' | 'verified_upcoming';
type RegionId =
  | 'stockholm'
  | 'goteborg'
  | 'malmo'
  | 'uppsala'
  | 'linkoping'
  | 'vasteras'
  | 'orebro'
  | 'umea'
  | 'karlstad'
  | 'vaxjo';

interface LiveMovieDTO {
  id: string;
  bioSeId?: number | null;
  provider: 'filmstaden' | 'swedish_cinemas' | 'upcoming';
  source: CatalogSourceId;
  confidence: CatalogConfidence;
  screeningFormat?: string;
  regions?: RegionId[];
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
  provider: 'filmstaden' | 'swedish_cinemas' | 'upcoming';
  source: CatalogSourceId;
  verifiedTheaterOnly: boolean;
  totalAvailable: number;
  isFallback?: boolean;
  updatedAt: string;
  movies: LiveMovieDTO[];
}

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
  trailer_urls?: string[] | null;
}

interface ScannedBioSeRecord {
  raw: BioSeFilmRaw;
  regions: Set<RegionId>;
}

interface SwedishCinemaScanResult {
  nowShowing: ScannedBioSeRecord[];
  earlyPresales: ScannedBioSeRecord[];
}

const SWEDEN_CINEMA_SCAN_REGIONS: {id: RegionId; name: string; lat: number; lon: number}[] = [
  {id: 'stockholm', name: 'Stockholm', lat: 59.3293, lon: 18.0686},
  {id: 'goteborg', name: 'Gothenburg', lat: 57.7089, lon: 11.9746},
  {id: 'malmo', name: 'Malmö', lat: 55.605, lon: 13.0038},
  {id: 'uppsala', name: 'Uppsala', lat: 59.8586, lon: 17.6389},
  {id: 'linkoping', name: 'Linköping', lat: 58.4108, lon: 15.6214},
  {id: 'vasteras', name: 'Västerås', lat: 59.6099, lon: 16.5448},
  {id: 'orebro', name: 'Örebro', lat: 59.2753, lon: 15.2134},
  {id: 'umea', name: 'Umeå', lat: 63.8258, lon: 20.263},
  {id: 'karlstad', name: 'Karlstad', lat: 59.3793, lon: 13.5036},
  {id: 'vaxjo', name: 'Växjö', lat: 56.879, lon: 14.8059},
];

const ALL_REGION_IDS: RegionId[] = SWEDEN_CINEMA_SCAN_REGIONS.map((r) => r.id);

const ALLOWED_POSTER_HOSTS = new Set<string>([
  'wp3-prod-bucket.s3.eu-central-1.amazonaws.com',
  'catalog.cinema-api.com',
  'm.media-amazon.com',
  'ia.media-imdb.com',
  'upload.wikimedia.org',
]);

const ALLOWED_UPSTREAM_HOSTS = new Set<string>([
  'www.filmstaden.se',
  'catalog.cinema-api.com',
  'www.bio.se',
  'caching.graphql.imdb.com',
  'v3.sg.media-imdb.com',
  'www.youtube.com',
  'api.github.com',
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'letterboxd.com',
]);

const ALLOWED_GITHUB_HOSTS = new Set<string>([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
]);

const YOUTUBE_KEY_RE = /^[A-Za-z0-9_-]{11}$/;
const IMDB_ID_RE = /^tt\d{5,12}$/i;
const STREAMING_EXCLUSIVE_RE =
  /\b(netflix original|only on netflix|apple tv\+ original|prime video original|disney\+ original|hulu original|max original|viaplay original|svt play exklusiv|tv4 play exklusiv|direct to streaming)\b/i;

const moviesCache = new Map<'sv' | 'en', MoviesCacheEntry>();
const upcomingCache = new Map<'sv' | 'en', MoviesCacheEntry>();
const searchCache = new Map<string, MoviesCacheEntry>();
let swedenCinemaScanCache: {
  expiresAt: number;
  dayISO: string;
  data: SwedishCinemaScanResult;
} | null = null;

function isValidIsoTimestamp(iso?: string | null): boolean {
  if (!iso || typeof iso !== 'string') return false;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return false;
  return ms >= MIN_VALID_TIMESTAMP_MS && ms <= Date.now() + MAX_FUTURE_SKEW_MS;
}

function toStockholmTodayISO(date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Europe/Stockholm',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
  }
  return date.toISOString().slice(0, 10);
}

function addDaysISO(baseISO: string, days: number): string {
  const [y, m, d] = baseISO.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + days));
  return dt.toISOString().slice(0, 10);
}

function sanitizePosterUrl(raw?: string | null): string | null {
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

function sanitizeYoutubeKey(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return YOUTUBE_KEY_RE.test(trimmed) ? trimmed : null;
}

function extractYoutubeKeyFromAnyUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (YOUTUBE_KEY_RE.test(trimmed)) return trimmed;
  const m = trimmed.match(/(?:v=|youtu\.be\/|embed\/|shorts\/)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : null;
}

function sanitizeHttpsBookingUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 500) return null;
  try {
    const u = new URL(trimmed);
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    return u.toString();
  } catch {
    return null;
  }
}

function buildOfficialSearchUrl(title: string): string {
  return `https://www.filmstaden.se/sok/?q=${encodeURIComponent(title.trim())}`;
}

interface SafeUpstreamOptions {
  timeoutMs?: number;
  maxBytes?: number;
  expectedContentTypes?: string[];
  retries?: number;
}

function assertAllowedUpstreamUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl);
  if (
    parsed.protocol !== 'https:' ||
    parsed.username ||
    parsed.password ||
    !ALLOWED_UPSTREAM_HOSTS.has(parsed.hostname.toLowerCase())
  ) {
    throw new Error('UPSTREAM_HOST_BLOCKED');
  }
  return parsed.toString();
}

async function readResponseWithSizeCap(res: Response, maxBytes: number): Promise<string> {
  const declared = Number(res.headers.get('content-length') || '0');
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new Error('UPSTREAM_BODY_TOO_LARGE');
  }
  if (!res.body) {
    const text = await res.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new Error('UPSTREAM_BODY_TOO_LARGE');
    }
    return text;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error('UPSTREAM_BODY_TOO_LARGE');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = Buffer.concat(chunks.map((c) => Buffer.from(c)));
  return merged.toString('utf8');
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function safeUpstreamText(
  rawUrl: string,
  init: RequestInit = {},
  options: SafeUpstreamOptions = {},
): Promise<{status: number; ok: boolean; contentType: string; text: string}> {
  const safeUrl = assertAllowedUpstreamUrl(rawUrl);
  const timeoutMs = options.timeoutMs ?? 6500;
  const maxBytes = options.maxBytes ?? MAX_JSON_BYTES;
  const retries = options.retries ?? 1;
  const expectedTypes = options.expectedContentTypes;

  let lastErr: unknown = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(safeUrl, {
        ...init,
        signal: controller.signal,
      });
      clearTimeout(timer);

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (!res.ok) {
        if (res.status >= 500 && attempt < retries) {
          const backoff = 220 * Math.pow(2, attempt) + Math.floor(Math.random() * 140);
          await sleepMs(backoff);
          continue;
        }
        return {status: res.status, ok: false, contentType, text: ''};
      }

      if (
        expectedTypes &&
        expectedTypes.length > 0 &&
        !expectedTypes.some((ct) => contentType.includes(ct))
      ) {
        throw new Error('UPSTREAM_INVALID_CONTENT_TYPE');
      }

      const text = await readResponseWithSizeCap(res, maxBytes);
      return {status: res.status, ok: true, contentType, text};
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      if (
        err instanceof Error &&
        (err.message === 'UPSTREAM_HOST_BLOCKED' ||
          err.message === 'UPSTREAM_BODY_TOO_LARGE' ||
          err.message === 'UPSTREAM_INVALID_CONTENT_TYPE')
      ) {
        throw err;
      }
      if (attempt < retries) {
        const backoff = 220 * Math.pow(2, attempt) + Math.floor(Math.random() * 140);
        await sleepMs(backoff);
        continue;
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('UPSTREAM_REQUEST_FAILED');
}

async function safeUpstreamJson<T>(
  rawUrl: string,
  init: RequestInit = {},
  options: SafeUpstreamOptions = {},
): Promise<{status: number; ok: boolean; data: T | null}> {
  const res = await safeUpstreamText(rawUrl, init, {
    ...options,
    maxBytes: options.maxBytes ?? MAX_JSON_BYTES,
    expectedContentTypes: options.expectedContentTypes ?? ['application/json', 'text/javascript', 'text/plain'],
  });
  if (!res.ok || !res.text) {
    return {status: res.status, ok: false, data: null};
  }
  try {
    return {status: res.status, ok: true, data: JSON.parse(res.text) as T};
  } catch {
    return {status: res.status, ok: false, data: null};
  }
}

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

function extractScreeningFormat(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') return 'standard';
  const matches: string[] = [];
  if (/\bimax\b/i.test(raw)) matches.push('IMAX');
  if (/\b4dx\b/i.test(raw)) matches.push('4DX');
  if (/\b(?:dolby\s*)?atmos\b/i.test(raw)) matches.push('Dolby Atmos');
  if (/\b3d\b/i.test(raw)) matches.push('3D');
  if (/\bvip\b/i.test(raw)) matches.push('VIP');
  if (/\b(?:sv\.?\s*tal|svensk(?:t)?\s*tal)\b/i.test(raw)) matches.push('Sv. tal');
  if (/\b(?:orig\.?\s*tal|eng\.?\s*tal)\b/i.test(raw)) matches.push('Orig. tal');
  if (/\bklassiker\b/i.test(raw)) matches.push('Klassiker');
  if (/\bsing-along\b/i.test(raw)) matches.push('Sing-Along');
  if (/\b(?:live|opera|balett|metropolitan)\b/i.test(raw) && /\([^)]*(?:live|opera|balett)[^)]*\)/i.test(raw)) {
    matches.push('Live');
  }
  if (matches.length === 0) return 'standard';
  return matches.join(' · ');
}

function cleanCinemaTitle(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .normalize('NFC')
    .replace(
      /\s*\((?:sv\.?\s*tal|orig\.?\s*tal|eng\.?\s*tal|textad|bio|sv\.?\s*text|imax|3d|2d|4dx|vip|dolby\s*atmos|atmos|klassiker|sing-along|live)\)\s*$/i,
      '',
    )
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeNfcTitle(raw: string): string {
  return cleanCinemaTitle(raw)
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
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

function buildDedupeCompositeKey(
  rawTitle: string,
  releaseYear: number | null,
  screeningFormat: string,
): string {
  const nfcTitle = normalizeNfcTitle(rawTitle);
  const yearPart = releaseYear ? String(releaseYear) : 'na';
  const formatPart = (screeningFormat || 'standard').toLowerCase().trim() || 'standard';
  return `${nfcTitle}::${yearPart}::${formatPart}`;
}

function slugifyFormat(screeningFormat: string): string {
  const slug = screeningFormat
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return slug || 'std';
}

function normalizeIsoDate(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const match = raw.trim().match(/^(\d{4}-\d{2}-\d{2})/);
  if (!match) return null;
  if (match[1] === '1970-01-01') return null;
  return match[1];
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
  return lang === 'sv' ? 'Spelfilm' : 'Feature Film';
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

function validateTheaterItem(movie: LiveMovieDTO): boolean {
  if (!movie.title || movie.title.trim().length < 2) return false;
  if (STREAMING_EXCLUSIVE_RE.test(`${movie.title} ${movie.synopsis}`)) return false;
  if (movie.posterUrl && !sanitizePosterUrl(movie.posterUrl)) return false;
  return true;
}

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
    const res = await safeUpstreamJson<{items?: Record<string, unknown>[]}>(
      endpoint,
      {
        headers: {
          Accept: 'application/json',
          'Accept-Language': 'sv-SE,sv;q=0.9,en;q=0.8',
          'User-Agent': APP_USER_AGENT,
        },
      },
      {timeoutMs: 3000, retries: 0, expectedContentTypes: ['application/json']},
    );
    if (!res.ok || !res.data) return null;
    const items = Array.isArray(res.data.items) ? res.data.items : [];
    if (items.length === 0) return null;

    const mapped: LiveMovieDTO[] = [];
    for (const item of items) {
      const rawTitle = typeof item.title === 'string' ? item.title : '';
      const title = cleanCinemaTitle(rawTitle);
      if (!title) continue;
      const screeningFormat = extractScreeningFormat(rawTitle);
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
      const safeYear = year && !Number.isNaN(year) && year > 1900 ? year : null;
      const baseSlug = String(item.ncgId || item.slug || normalizeCinemaTitleKey(title));
      const dto: LiveMovieDTO = {
        id: `fs:${baseSlug}:${safeYear || 'na'}:${slugifyFormat(screeningFormat)}`,
        provider: mode === 'upcoming' ? 'upcoming' : 'filmstaden',
        source: 'filmstaden',
        confidence: mode === 'upcoming' ? 'verified_upcoming' : 'verified_direct',
        screeningFormat: screeningFormat !== 'standard' ? screeningFormat : undefined,
        regions: mode === 'now' ? [...ALL_REGION_IDS] : undefined,
        title,
        originalTitle:
          typeof item.originalTitle === 'string' && item.originalTitle.trim()
            ? item.originalTitle.trim().normalize('NFC')
            : title,
        synopsis,
        runtimeMinutes: typeof item.length === 'number' && item.length > 0 ? item.length : null,
        genre: formatCinemaGenre(
          Array.isArray(item.genres)
            ? String((item.genres[0] as {name?: string})?.name || '')
            : null,
          lang,
          `${title} ${synopsis}`,
        ),
        releaseYear: safeYear,
        releaseDateISO,
        isUpcoming: mode === 'upcoming',
        verifiedTheaterOnly: true,
        director: null,
        posterUrl,
        officialSearchUrl: buildOfficialSearchUrl(title),
        previewVideoUrl: null,
        youtubeKey: null,
        hasTrailer: false,
      };
      if (validateTheaterItem(dto)) {
        mapped.push(dto);
      }
    }
    return mapped.length > 0 ? mapped : null;
  } catch {
    return null;
  }
}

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

  const day1 = addDaysISO(todayISO, 1);
  const day2 = addDaysISO(todayISO, 2);
  const dateWindows: (string | undefined)[] = [undefined, day1, day2];

  const byCompositeKey = new Map<string, ScannedBioSeRecord>();
  const requests: {regionId: RegionId; lat: number; lon: number; date?: string}[] = [];
  for (const region of SWEDEN_CINEMA_SCAN_REGIONS) {
    for (const date of dateWindows) {
      requests.push({regionId: region.id, lat: region.lat, lon: region.lon, date});
    }
  }

  await runWithConcurrency(requests, 10, async (req) => {
    try {
      const res = await safeUpstreamJson<{uniqueFilms?: BioSeFilmRaw[]}>(
        'https://www.bio.se/api/films/on-cinemas-now',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'User-Agent': APP_USER_AGENT,
          },
          body: JSON.stringify(
            req.date ? {lat: req.lat, lon: req.lon, date: req.date} : {lat: req.lat, lon: req.lon},
          ),
        },
        {timeoutMs: 7000, retries: 1, expectedContentTypes: ['application/json']},
      );
      if (!res.ok || !res.data) return;
      const films = Array.isArray(res.data.uniqueFilms) ? res.data.uniqueFilms : [];
      for (const f of films) {
        const rawTitle = (f.title || '').trim();
        const cleanTitle = cleanCinemaTitle(rawTitle);
        if (!cleanTitle || cleanTitle.length < 2) continue;
        const screeningFormat = extractScreeningFormat(rawTitle);
        const relISO = normalizeIsoDate(f.release_date);
        const rawYear = relISO ? Number(relISO.slice(0, 4)) : null;
        const releaseYear = rawYear && rawYear > 1900 ? rawYear : null;
        const compositeKey = buildDedupeCompositeKey(rawTitle, releaseYear, screeningFormat);
        if (!compositeKey) continue;

        const existing = byCompositeKey.get(compositeKey);
        if (!existing) {
          byCompositeKey.set(compositeKey, {
            raw: f,
            regions: new Set<RegionId>([req.regionId]),
          });
        } else {
          existing.regions.add(req.regionId);
          const existingScore =
            (sanitizePosterUrl(existing.raw.poster_url) ? 3 : 0) +
            ((existing.raw.synopsis || '').length > 40 ? 1 : 0);
          const nextScore =
            (sanitizePosterUrl(f.poster_url) ? 3 : 0) +
            ((f.synopsis || '').length > 40 ? 1 : 0);
          if (nextScore > existingScore) {
            existing.raw = f;
          }
        }
      }
    } catch {
    }
  });

  const nowShowing: ScannedBioSeRecord[] = [];
  const earlyPresales: ScannedBioSeRecord[] = [];
  for (const record of byCompositeKey.values()) {
    const synopsisText = decodeHtmlSynopsis(record.raw.synopsis);
    if (STREAMING_EXCLUSIVE_RE.test(`${record.raw.title || ''} ${synopsisText}`)) continue;
    const relISO = normalizeIsoDate(record.raw.release_date);
    if (relISO && relISO > todayISO) {
      earlyPresales.push(record);
    } else {
      nowShowing.push(record);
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
  regions?: RegionId[],
): LiveMovieDTO | null {
  const rawTitle = (raw.title || '').trim();
  const title = cleanCinemaTitle(rawTitle);
  if (!title || title.length < 2) return null;
  const screeningFormat = extractScreeningFormat(rawTitle);
  const releaseDateISO = normalizeIsoDate(raw.release_date);
  const rawYear = releaseDateISO ? Number(releaseDateISO.slice(0, 4)) : null;
  const releaseYear = rawYear && rawYear > 1900 ? rawYear : null;
  const synopsis = decodeHtmlSynopsis(raw.synopsis);
  const posterUrl = sanitizePosterUrl(raw.poster_url) || sanitizePosterUrl(raw.social_media_image);
  const genre = formatCinemaGenre(raw.genre, lang, `${title} ${synopsis}`);

  const rawBioId = Number(raw.id);
  const bioSeId = Number.isFinite(rawBioId) && rawBioId > 0 ? Math.trunc(rawBioId) : null;
  const baseKey = String(raw.parent_film_id || raw.id || normalizeCinemaTitleKey(title));
  const formatSlug = slugifyFormat(screeningFormat);

  let youtubeKey: string | null = null;
  if (Array.isArray(raw.trailer_urls)) {
    for (const url of raw.trailer_urls) {
      const k = extractYoutubeKeyFromAnyUrl(url);
      if (k) {
        youtubeKey = k;
        break;
      }
    }
  }

  const dto: LiveMovieDTO = {
    id: `${mode === 'upcoming' ? 'upcoming' : 'cinema'}:${baseKey}:${releaseYear || 'na'}:${formatSlug}`,
    bioSeId,
    provider: mode === 'upcoming' ? 'upcoming' : 'swedish_cinemas',
    source: 'swedish_cinemas',
    confidence: mode === 'upcoming' ? 'verified_upcoming' : 'verified_showtime',
    screeningFormat: screeningFormat !== 'standard' ? screeningFormat : undefined,
    regions: mode === 'now' && regions && regions.length > 0 ? regions : undefined,
    title,
    originalTitle: title,
    synopsis,
    runtimeMinutes: null,
    genre,
    releaseYear,
    releaseDateISO,
    isUpcoming: mode === 'upcoming',
    verifiedTheaterOnly: true,
    director: null,
    posterUrl,
    officialSearchUrl: buildOfficialSearchUrl(title),
    previewVideoUrl: null,
    youtubeKey,
    hasTrailer: Boolean(youtubeKey),
  };

  return validateTheaterItem(dto) ? dto : null;
}

function dedupeMoviesSafely(list: LiveMovieDTO[]): LiveMovieDTO[] {
  const byComposite = new Map<string, LiveMovieDTO>();
  for (const movie of list) {
    if (!validateTheaterItem(movie)) continue;
    const composite = buildDedupeCompositeKey(
      movie.title,
      movie.releaseYear,
      movie.screeningFormat || 'standard',
    );
    const existing = byComposite.get(composite);
    if (!existing) {
      byComposite.set(composite, movie);
      continue;
    }
    const mergedRegions = Array.from(
      new Set<RegionId>([...(existing.regions || []), ...(movie.regions || [])]),
    );
    const existingScore =
      (existing.imdbRating ? 3 : 0) +
      (existing.posterUrl ? 2 : 0) +
      (existing.youtubeKey ? 2 : 0) +
      (existing.synopsis.length > 40 ? 1 : 0);
    const nextScore =
      (movie.imdbRating ? 3 : 0) +
      (movie.posterUrl ? 2 : 0) +
      (movie.youtubeKey ? 2 : 0) +
      (movie.synopsis.length > 40 ? 1 : 0);
    const winner = nextScore > existingScore ? movie : existing;
    byComposite.set(composite, {
      ...winner,
      regions: mergedRegions.length > 0 ? mergedRegions : winner.regions,
    });
  }

  const seenIds = new Set<string>();
  const finalList: LiveMovieDTO[] = [];
  for (const movie of byComposite.values()) {
    let uniqueId = movie.id;
    let suffix = 2;
    while (seenIds.has(uniqueId)) {
      uniqueId = `${movie.id}:${suffix++}`;
    }
    seenIds.add(uniqueId);
    finalList.push(uniqueId === movie.id ? movie : {...movie, id: uniqueId});
  }
  return finalList;
}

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
  cleanPosterUrl: string | null;
}

const imdbRatingCache = new Map<string, {expiresAt: number; data: ImdbRatingSummary}>();
const MAX_IMDB_RATING_CACHE = 450;

async function fetchImdbGraphqlRatingById(
  imdbId: string,
): Promise<{imdbRating: number | null; imdbVotes: number | null}> {
  if (!IMDB_ID_RE.test(imdbId)) {
    return {imdbRating: null, imdbVotes: null};
  }
  try {
    const res = await safeUpstreamJson<{
      data?: {title?: {ratingsSummary?: {aggregateRating?: number | null; voteCount?: number | null}}};
    }>(
      'https://caching.graphql.imdb.com/',
      {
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
      },
      {timeoutMs: 4200, retries: 1, expectedContentTypes: ['application/json']},
    );
    if (!res.ok || !res.data) return {imdbRating: null, imdbVotes: null};
    const agg = res.data.data?.title?.ratingsSummary?.aggregateRating;
    const votes = res.data.data?.title?.ratingsSummary?.voteCount;
    return {
      imdbRating:
        typeof agg === 'number' && agg > 0 && agg <= 10 ? Math.round(agg * 10) / 10 : null,
      imdbVotes: typeof votes === 'number' && votes > 0 ? votes : null,
    };
  } catch {
    return {imdbRating: null, imdbVotes: null};
  }
}

function buildImdbSearchCandidates(title: string, originalTitle?: string | null): string[] {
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

async function fetchImdbSuggestionCandidates(
  queryTitle: string,
  releaseYear: number | null,
): Promise<{id: string; posterUrl: string | null; isPortrait: boolean}[]> {
  const slug = queryTitle
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 60);
  if (!slug) return [];

  try {
    const res = await safeUpstreamJson<{
      d?: {
        id?: string;
        l?: string;
        qid?: string;
        y?: number;
        i?: {imageUrl?: string; width?: number; height?: number};
      }[];
    }>(
      `https://v3.sg.media-imdb.com/suggestion/x/${encodeURIComponent(slug)}.json`,
      {
        headers: {
          Accept: 'application/json',
          'User-Agent': APP_USER_AGENT,
        },
      },
      {timeoutMs: 4500, retries: 1},
    );
    if (!res.ok || !res.data) return [];
    const items = Array.isArray(res.data.d) ? res.data.d : [];
    const normTarget = normalizeMediaTitle(queryTitle);
    const isPrimaryMovie = (item: {id?: string; qid?: string}) =>
      Boolean(item.id && IMDB_ID_RE.test(item.id)) &&
      (item.qid === 'movie' || item.qid === 'tvMovie');
    const isSecondaryScreen = (item: {id?: string; qid?: string}) =>
      Boolean(item.id && IMDB_ID_RE.test(item.id)) &&
      (item.qid === 'short' || item.qid === 'video' || item.qid === 'tvSpecial');

    const ranked: {id: string; posterUrl: string | null; isPortrait: boolean}[] = [];
    const seenIds = new Set<string>();
    const addMatches = (
      predicate: (item: {
        id?: string;
        l?: string;
        qid?: string;
        y?: number;
        i?: {imageUrl?: string; width?: number; height?: number};
      }) => boolean,
    ) => {
      for (const item of items) {
        if (item.id && !seenIds.has(item.id) && predicate(item)) {
          seenIds.add(item.id);
          const rawUrl = item.i?.imageUrl || '';
          const resized = rawUrl
            ? rawUrl.replace(/\._V1_\.(jpg|jpeg|png)$/i, '._V1_QL75_UX600_.jpg')
            : '';
          const posterUrl = resized ? sanitizePosterUrl(resized) || sanitizePosterUrl(rawUrl) : null;
          const isPortrait = Boolean(
            item.i?.height && item.i?.width && item.i.height >= item.i.width * 1.05,
          );
          ranked.push({id: item.id, posterUrl, isPortrait});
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

async function fetchImdbRatingSummary(
  title: string,
  releaseYear: number | null,
  knownImdbId?: string | null,
  originalTitle?: string | null,
): Promise<ImdbRatingSummary> {
  const cacheKey = `${normalizeMediaTitle(title)}:${releaseYear || ''}`;
  const cached = imdbRatingCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  let bestImdbId: string | null = knownImdbId && IMDB_ID_RE.test(knownImdbId) ? knownImdbId : null;
  let cleanPosterUrl: string | null = null;
  let rating: {imdbRating: number | null; imdbVotes: number | null} = {
    imdbRating: null,
    imdbVotes: null,
  };

  if (bestImdbId) {
    rating = await fetchImdbGraphqlRatingById(bestImdbId);
  }

  if (rating.imdbRating === null) {
    const queryVariants = buildImdbSearchCandidates(title, originalTitle);
    const triedIds = new Set<string>(bestImdbId ? [bestImdbId] : []);

    for (const variant of queryVariants) {
      const candidates = await fetchImdbSuggestionCandidates(variant, releaseYear);
      for (const candidate of candidates) {
        if (triedIds.has(candidate.id)) continue;
        triedIds.add(candidate.id);
        if (!bestImdbId) bestImdbId = candidate.id;
        if (!cleanPosterUrl && candidate.isPortrait && candidate.posterUrl) {
          cleanPosterUrl = candidate.posterUrl;
        }
        const candidateRating = await fetchImdbGraphqlRatingById(candidate.id);
        if (candidateRating.imdbRating !== null) {
          bestImdbId = candidate.id;
          rating = candidateRating;
          if (candidate.isPortrait && candidate.posterUrl) {
            cleanPosterUrl = candidate.posterUrl;
          }
          break;
        }
      }
      if (rating.imdbRating !== null) break;
    }
  }

  const summary: ImdbRatingSummary = {
    imdbId: bestImdbId,
    imdbRating: rating.imdbRating,
    imdbVotes: rating.imdbVotes,
    cleanPosterUrl,
  };

  if (imdbRatingCache.size >= MAX_IMDB_RATING_CACHE) {
    const oldest = imdbRatingCache.keys().next().value;
    if (oldest) imdbRatingCache.delete(oldest);
  }
  const ttlMs = rating.imdbRating !== null ? UPCOMING_MEDIA_CACHE_TTL_MS : 30 * 60 * 1000;
  imdbRatingCache.set(cacheKey, {
    expiresAt: Date.now() + ttlMs,
    data: summary,
  });

  return summary;
}

async function fetchImdbUpcomingPoster(
  title: string,
  releaseYear: number | null,
): Promise<{imdbId: string | null; posterUrl: string | null; isPortrait: boolean}> {
  const candidates = await fetchImdbSuggestionCandidates(title, releaseYear);
  if (candidates.length === 0) return {imdbId: null, posterUrl: null, isPortrait: false};
  const portrait = candidates.find((c) => c.isPortrait && c.posterUrl) || candidates[0];
  return {
    imdbId: portrait.id,
    posterUrl: portrait.posterUrl,
    isPortrait: portrait.isPortrait,
  };
}

async function fetchOfficialBioSeTrailer(bioSeId: number): Promise<string | null> {
  if (!Number.isInteger(bioSeId) || bioSeId <= 0) return null;
  try {
    const res = await safeUpstreamJson<{movie?: {trailer_urls?: string[] | null}}>(
      `https://www.bio.se/api/films/${bioSeId}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': APP_USER_AGENT,
        },
        body: JSON.stringify({lat: 59.3293, lon: 18.0686}),
      },
      {timeoutMs: 4500, retries: 0, expectedContentTypes: ['application/json']},
    );
    if (!res.ok || !res.data?.movie?.trailer_urls) return null;
    for (const url of res.data.movie.trailer_urls) {
      const k = extractYoutubeKeyFromAnyUrl(url);
      if (k) return k;
    }
    return null;
  } catch {
    return null;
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
    const res = await safeUpstreamText(
      `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`,
      {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          'Accept-Language': 'en-US,en;q=0.9',
        },
      },
      {timeoutMs: 5000, maxBytes: MAX_HTML_BYTES, retries: 0, expectedContentTypes: ['text/html']},
    );
    if (!res.ok || !res.text) return null;
    const match = res.text.match(/var ytInitialData = (\{[\s\S]*?\});<\/script>/);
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
      if (inspected > 12) break;
    }

    return bestScore >= 6 ? bestId : null;
  } catch {
    return null;
  }
}

async function runWithConcurrency<T, R>(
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

async function getSwedenMovies(lang: 'sv' | 'en', forceRefresh: boolean): Promise<MoviesCacheEntry> {
  const todayISO = toStockholmTodayISO();
  const cached = moviesCache.get(lang);
  const isSameDay = Boolean(
    cached &&
      isValidIsoTimestamp(cached.updatedAt) &&
      toStockholmTodayISO(new Date(cached.updatedAt)) === todayISO,
  );
  if (
    !forceRefresh &&
    cached &&
    cached.expiresAt > Date.now() &&
    isSameDay &&
    cached.movies.length > 0
  ) {
    return cached;
  }

  try {
    let source: CatalogSourceId = 'filmstaden';
    let movies = await tryFetchFilmstadenDirect('now', lang, todayISO);

    if (!movies || movies.length === 0) {
      source = 'swedish_cinemas';
      const scan = await scanSwedishActiveTheaterScreenings(todayISO, forceRefresh);
      movies = scan.nowShowing
        .map((rec) => mapBioSeFilmToDTO(rec.raw, 'now', lang, Array.from(rec.regions)))
        .filter((m): m is LiveMovieDTO => m !== null);
    }

    movies = dedupeMoviesSafely(movies);

    if (movies.length === 0) {
      throw new Error('NO_ACTIVE_THEATER_MOVIES_FOUND');
    }

    const currentYear = Number(todayISO.slice(0, 4));
    movies.sort((a, b) => {
      const aRecent = (a.releaseYear || 0) >= currentYear - 1 ? 0 : 1;
      const bRecent = (b.releaseYear || 0) >= currentYear - 1 ? 0 : 1;
      if (aRecent !== bRecent) return aRecent - bRecent;
      const aRegions = a.regions?.length || 0;
      const bRegions = b.regions?.length || 0;
      if (aRegions !== bRegions) return bRegions - aRegions;
      const aPoster = a.posterUrl ? 0 : 1;
      const bPoster = b.posterUrl ? 0 : 1;
      if (aPoster !== bPoster) return aPoster - bPoster;
      return (b.releaseDateISO || '').localeCompare(a.releaseDateISO || '');
    });

    const [allRatings, topTrailers] = await Promise.all([
      runWithConcurrency(movies, 12, async (movie) =>
        fetchImdbRatingSummary(movie.title, movie.releaseYear, movie.imdbId, movie.originalTitle),
      ),
      runWithConcurrency(movies.slice(0, NOW_SHOWING_ENRICH_COUNT), 8, async (movie) => {
        if (movie.youtubeKey) return movie.youtubeKey;
        if (movie.bioSeId) {
          const official = await fetchOfficialBioSeTrailer(movie.bioSeId);
          if (official) return official;
        }
        return null;
      }),
    ]);

    const finalMovies: LiveMovieDTO[] = movies.map((movie, idx) => {
      const ratingSummary = allRatings[idx];
      const ytKey = (idx < topTrailers.length ? topTrailers[idx] : null) || movie.youtubeKey;
      const cleanPoster = movie.posterUrl || ratingSummary?.cleanPosterUrl || null;
      return {
        ...movie,
        posterUrl: sanitizePosterUrl(cleanPoster),
        youtubeKey: ytKey,
        previewVideoUrl: null,
        hasTrailer: Boolean(ytKey),
        imdbId: ratingSummary?.imdbId || movie.imdbId || null,
        imdbRating: ratingSummary?.imdbRating ?? movie.imdbRating ?? null,
        imdbVotes: ratingSummary?.imdbVotes ?? movie.imdbVotes ?? null,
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
    if (cached && cached.movies.length > 0 && isValidIsoTimestamp(cached.updatedAt)) {
      return {...cached, isFallback: true};
    }
    throw err;
  }
}

async function fetchUpcomingMovies(lang: 'sv' | 'en', forceRefresh: boolean): Promise<MoviesCacheEntry> {
  const todayISO = toStockholmTodayISO();
  const cached = upcomingCache.get(lang);
  const isSameDay = Boolean(
    cached &&
      isValidIsoTimestamp(cached.updatedAt) &&
      toStockholmTodayISO(new Date(cached.updatedAt)) === todayISO,
  );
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
    let source: CatalogSourceId = 'filmstaden';
    let rawMovies = await tryFetchFilmstadenDirect('upcoming', lang, todayISO);

    const activeScan = await scanSwedishActiveTheaterScreenings(todayISO, false).catch(() => ({
      nowShowing: [] as ScannedBioSeRecord[],
      earlyPresales: [] as ScannedBioSeRecord[],
    }));
    const activeNowKeys = new Set<string>(
      activeScan.nowShowing
        .map((rec) =>
          buildDedupeCompositeKey(
            rec.raw.title || '',
            normalizeIsoDate(rec.raw.release_date)
              ? Number(normalizeIsoDate(rec.raw.release_date)!.slice(0, 4))
              : null,
            extractScreeningFormat(rec.raw.title),
          ),
        )
        .filter(Boolean),
    );

    if (!rawMovies || rawMovies.length === 0) {
      source = 'swedish_cinemas';
      const csRes = await safeUpstreamJson<{uniqueFilms?: BioSeFilmRaw[]}>(
        'https://www.bio.se/api/films/coming-soon',
        {
          headers: {
            Accept: 'application/json',
            'User-Agent': APP_USER_AGENT,
          },
        },
        {timeoutMs: 9000, retries: 1, expectedContentTypes: ['application/json']},
      );
      if (!csRes.ok || !csRes.data) {
        throw new Error(`SWEDISH_CINEMA_UPCOMING_HTTP_${csRes.status}`);
      }
      const csList = Array.isArray(csRes.data.uniqueFilms) ? csRes.data.uniqueFilms : [];

      const byComposite = new Map<string, LiveMovieDTO>();
      const ingestUpcoming = (raw: BioSeFilmRaw) => {
        const mapped = mapBioSeFilmToDTO(raw, 'upcoming', lang);
        if (!mapped) return;
        if (!mapped.releaseDateISO || mapped.releaseDateISO <= todayISO) return;
        const compositeKey = buildDedupeCompositeKey(
          mapped.title,
          mapped.releaseYear,
          mapped.screeningFormat || 'standard',
        );
        if (!compositeKey || activeNowKeys.has(compositeKey)) return;
        const existing = byComposite.get(compositeKey);
        if (!existing) {
          byComposite.set(compositeKey, mapped);
        } else if (!existing.posterUrl && mapped.posterUrl) {
          byComposite.set(compositeKey, mapped);
        }
      };

      for (const film of csList) ingestUpcoming(film);
      for (const presale of activeScan.earlyPresales) ingestUpcoming(presale.raw);
      rawMovies = Array.from(byComposite.values());
    } else {
      rawMovies = rawMovies.filter((m) => {
        if (!m.releaseDateISO || m.releaseDateISO <= todayISO) return false;
        const k = buildDedupeCompositeKey(
          m.title,
          m.releaseYear,
          m.screeningFormat || 'standard',
        );
        return Boolean(k && !activeNowKeys.has(k));
      });
    }

    rawMovies = dedupeMoviesSafely(rawMovies);

    if (rawMovies.length === 0) {
      throw new Error('NO_UPCOMING_THEATER_MOVIES_FOUND');
    }

    rawMovies.sort((a, b) =>
      (a.releaseDateISO || '9999-99-99').localeCompare(b.releaseDateISO || '9999-99-99'),
    );

    const toEnrich = rawMovies.slice(0, UPCOMING_ENRICH_COUNT);
    const mediaList = await runWithConcurrency(toEnrich, 8, async (item) => {
      const [imdbResult, officialTrailer] = await Promise.all([
        fetchImdbUpcomingPoster(item.title, item.releaseYear),
        item.bioSeId ? fetchOfficialBioSeTrailer(item.bioSeId) : Promise.resolve(null),
      ]);
      const ratingSummary = imdbResult.imdbId
        ? await fetchImdbRatingSummary(item.title, item.releaseYear, imdbResult.imdbId)
        : {imdbId: null, imdbRating: null, imdbVotes: null, cleanPosterUrl: null};
      return {
        posterUrl:
          item.posterUrl ||
          (imdbResult.isPortrait ? imdbResult.posterUrl : null) ||
          imdbResult.posterUrl,
        youtubeKey: officialTrailer,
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
        posterUrl: sanitizePosterUrl(movie.posterUrl || media?.posterUrl || null),
        youtubeKey: ytKey,
        previewVideoUrl: null,
        hasTrailer: Boolean(ytKey),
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
    if (cached && cached.movies.length > 0 && isValidIsoTimestamp(cached.updatedAt)) {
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
  const byComposite = new Map<string, LiveMovieDTO>();

  const [nowEntry, upcomingEntry, bioSearchRes] = await Promise.all([
    getSwedenMovies(lang, false).catch(() => null),
    fetchUpcomingMovies(lang, false).catch(() => null),
    safeUpstreamJson<{
      results?: {
        type?: string;
        id?: number | string;
        title?: string;
        name?: string;
        poster_url?: string;
        release_date?: string;
      }[];
    }>(
      'https://www.bio.se/api/filters/searchbar',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': APP_USER_AGENT,
        },
        body: JSON.stringify({query}),
      },
      {timeoutMs: 5000, retries: 0, expectedContentTypes: ['application/json']},
    ).catch(() => null),
  ]);

  const matchAndAdd = (movie: LiveMovieDTO) => {
    const hay = `${movie.title} ${movie.originalTitle} ${movie.genre} ${movie.director || ''}`.toLowerCase();
    if (!hay.includes(lowerQ)) return;
    const key = buildDedupeCompositeKey(
      movie.title,
      movie.releaseYear,
      movie.screeningFormat || 'standard',
    );
    if (key && !byComposite.has(key)) {
      byComposite.set(key, movie);
    }
  };

  for (const m of nowEntry?.movies || []) matchAndAdd(m);
  for (const m of upcomingEntry?.movies || []) matchAndAdd(m);

  if (bioSearchRes && bioSearchRes.ok && bioSearchRes.data) {
    const todayISO = toStockholmTodayISO();
    for (const hit of bioSearchRes.data.results || []) {
      if (hit.type && hit.type.toLowerCase() !== 'film' && hit.type.toLowerCase() !== 'movie') {
        continue;
      }
      const rawTitle = (hit.title || hit.name || '').trim();
      const title = cleanCinemaTitle(rawTitle);
      if (!title) continue;
      const screeningFormat = extractScreeningFormat(rawTitle);
      const relISO = normalizeIsoDate(hit.release_date);
      const releaseYear = relISO ? Number(relISO.slice(0, 4)) : null;
      const key = buildDedupeCompositeKey(rawTitle, releaseYear, screeningFormat);
      if (!key || byComposite.has(key)) continue;
      const isUp = Boolean(relISO && relISO > todayISO);
      const rawHitId = Number(hit.id);
      const hitBioSeId = Number.isFinite(rawHitId) && rawHitId > 0 ? Math.trunc(rawHitId) : null;
      const dto: LiveMovieDTO = {
        id: `cinema-search:${hit.id || normalizeCinemaTitleKey(title)}:${releaseYear || 'na'}:${slugifyFormat(screeningFormat)}`,
        bioSeId: hitBioSeId,
        provider: isUp ? 'upcoming' : 'swedish_cinemas',
        source: 'swedish_cinemas',
        confidence: isUp ? 'verified_upcoming' : 'verified_showtime',
        screeningFormat: screeningFormat !== 'standard' ? screeningFormat : undefined,
        title,
        originalTitle: title,
        synopsis: '',
        runtimeMinutes: null,
        genre: lang === 'sv' ? 'Biografi' : 'Cinema',
        releaseYear: releaseYear && releaseYear > 1900 ? releaseYear : null,
        releaseDateISO: relISO,
        isUpcoming: isUp,
        verifiedTheaterOnly: true,
        director: null,
        posterUrl: sanitizePosterUrl(hit.poster_url),
        officialSearchUrl: buildOfficialSearchUrl(title),
        previewVideoUrl: null,
        youtubeKey: null,
        hasTrailer: false,
      };
      if (validateTheaterItem(dto)) {
        byComposite.set(key, dto);
      }
    }
  }

  const movies = dedupeMoviesSafely(Array.from(byComposite.values())).sort((a, b) => {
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

const GITHUB_REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const RAW_ENV_REPO = (process.env.GITHUB_REPO || '').trim();
const GITHUB_REPO = GITHUB_REPO_RE.test(RAW_ENV_REPO) ? RAW_ENV_REPO : 'C2K27/Filmstaden-Lite';
const GITHUB_RELEASES_WEB_URL = `https://github.com/${GITHUB_REPO}/releases`;
const GITHUB_ACTIONS_WEB_URL = `https://github.com/${GITHUB_REPO}/actions`;
const GITHUB_LATEST_APK_URL = `https://github.com/${GITHUB_REPO}/releases/latest/download/Filmstaden-Lite.apk`;
const GITHUB_LATEST_IPA_URL = `https://github.com/${GITHUB_REPO}/releases/latest/download/Filmstaden-Lite.ipa`;
const GITHUB_LATEST_MANIFEST_URL = `https://github.com/${GITHUB_REPO}/releases/latest/download/update-manifest.json`;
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
  isIpa: boolean;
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
  latestIpaUrl: string;
  checkedAt: string;
  release: ReleaseInfoDTO | null;
}

let releaseCache: {expiresAt: number; payload: ReleaseResponseDTO} | null = null;

function sanitizeGithubUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || !ALLOWED_GITHUB_HOSTS.has(u.hostname.toLowerCase())) {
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
      isIpa: name.toLowerCase().endsWith('.ipa'),
    });
  }

  assets.sort(
    (a, b) =>
      Number(b.isApk || b.isIpa) - Number(a.isApk || a.isIpa) ||
      Number(b.isApk) - Number(a.isApk) ||
      a.name.localeCompare(b.name),
  );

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
    'User-Agent': APP_USER_AGENT,
  };

  let rawRelease: RawGithubRelease | null = null;
  const latestRes = await safeUpstreamJson<RawGithubRelease>(
    `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`,
    {headers},
    {timeoutMs: 8000, retries: 1, expectedContentTypes: ['application/json']},
  );

  if (latestRes.ok && latestRes.data) {
    rawRelease = latestRes.data;
  } else if (latestRes.status === 404) {
    const listRes = await safeUpstreamJson<RawGithubRelease[]>(
      `https://api.github.com/repos/${GITHUB_REPO}/releases?per_page=3`,
      {headers},
      {timeoutMs: 8000, retries: 1, expectedContentTypes: ['application/json']},
    );
    if (listRes.ok && Array.isArray(listRes.data)) {
      rawRelease = listRes.data.find((item) => !item.draft) || null;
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
    latestIpaUrl: GITHUB_LATEST_IPA_URL,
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

const apiRateBuckets = new Map<string, number[]>();

function checkApiRateLimit(ip: string): {allowed: boolean; remaining: number; retryAfterSec: number} {
  const now = Date.now();
  const cutoff = now - RATE_LIMIT_WINDOW_MS;
  const list = (apiRateBuckets.get(ip) || []).filter((ts) => ts > cutoff);
  if (list.length >= RATE_LIMIT_MAX_REQUESTS) {
    const oldest = list[0] || now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + RATE_LIMIT_WINDOW_MS - now) / 1000));
    apiRateBuckets.set(ip, list);
    return {allowed: false, remaining: 0, retryAfterSec};
  }
  list.push(now);
  if (apiRateBuckets.size > 500) {
    for (const [k, v] of apiRateBuckets.entries()) {
      if (v.length === 0 || v[v.length - 1] <= cutoff) {
        apiRateBuckets.delete(k);
      }
    }
  }
  apiRateBuckets.set(ip, list);
  return {
    allowed: true,
    remaining: Math.max(0, RATE_LIMIT_MAX_REQUESTS - list.length),
    retryAfterSec: 0,
  };
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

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

    const clientIp = (req.ip || req.socket.remoteAddress || 'unknown').slice(0, 64);
    const limit = checkApiRateLimit(clientIp);
    res.setHeader('X-RateLimit-Limit', String(RATE_LIMIT_MAX_REQUESTS));
    res.setHeader('X-RateLimit-Remaining', String(limit.remaining));
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.retryAfterSec));
      res.status(429).json({error: 'RATE_LIMITED', retryAfterSec: limit.retryAfterSec});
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
        latestIpaUrl: GITHUB_LATEST_IPA_URL,
        release: null,
      });
    }
  });

  app.get('/api/updates/manifest', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const manifestRes = await safeUpstreamJson<{
        version?: string;
        sha256?: string;
        bundleUrl?: string;
        apkUrl?: string;
        builtAt?: string;
      }>(
        GITHUB_LATEST_MANIFEST_URL,
        {
          headers: {
            Accept: 'application/json',
            'User-Agent': APP_USER_AGENT,
          },
        },
        {timeoutMs: 6500, retries: 1},
      );
      if (manifestRes.ok && manifestRes.data) {
        const raw = manifestRes.data;
        const version =
          typeof raw.version === 'string' && /^\d+\.\d+\.\d+$/.test(raw.version.trim())
            ? raw.version.trim()
            : null;
        const sha256 =
          typeof raw.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(raw.sha256.trim())
            ? raw.sha256.trim().toLowerCase()
            : null;
        const bundleUrl = sanitizeGithubUrl(raw.bundleUrl);
        const apkUrl = sanitizeGithubUrl(raw.apkUrl) || GITHUB_LATEST_APK_URL;
        if (version && sha256 && bundleUrl) {
          res.json({
            status: 'ok',
            appVersion: APP_VERSION,
            manifest: {
              version,
              sha256,
              bundleUrl,
              apkUrl,
              builtAt:
                typeof raw.builtAt === 'string' && isValidIsoTimestamp(raw.builtAt)
                  ? raw.builtAt
                  : new Date().toISOString(),
            },
          });
          return;
        }
      }
    } catch {
    }
    res.json({
      status: 'unavailable',
      appVersion: APP_VERSION,
      manifest: null,
    });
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
        const sugRes = await safeUpstreamJson<{
          d?: {
            id?: string;
            l?: string;
            qid?: string;
            y?: number;
            s?: string;
            i?: {imageUrl?: string; width?: number; height?: number};
          }[];
        }>(
          `https://v3.sg.media-imdb.com/suggestion/x/${encodeURIComponent(slug)}.json`,
          {headers: {Accept: 'application/json', 'User-Agent': APP_USER_AGENT}},
          {timeoutMs: 4500, retries: 1},
        ).catch(() => null);

        if (sugRes && sugRes.ok && sugRes.data) {
          const items = Array.isArray(sugRes.data.d) ? sugRes.data.d : [];
          const normTarget = normalizeMediaTitle(rawTitle);
          const isMovieItem = (item: {id?: string; qid?: string}) =>
            Boolean(item.id && IMDB_ID_RE.test(item.id)) &&
            (item.qid === 'movie' || item.qid === 'tvMovie');

          const matched =
            items.find(
              (item) =>
                isMovieItem(item) &&
                item.l &&
                (normalizeMediaTitle(item.l) === normTarget ||
                  titlesStronglyMatch(rawTitle, item.l)) &&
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
          ? safeUpstreamJson<{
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
            }>(
              'https://caching.graphql.imdb.com/',
              {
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
              },
              {timeoutMs: 5000, retries: 1, expectedContentTypes: ['application/json']},
            )
              .then((r) => (r.ok ? r.data : null))
              .catch(() => null)
          : Promise.resolve(null),
        needTrailer
          ? fetchYoutubeUpcomingTrailer(rawTitle, year, null, null)
          : Promise.resolve(null),
      ]);

      const tNode = gqlResult?.data?.title;

      const rawGqlPoster = tNode?.primaryImage?.url || null;
      const resizedGqlPoster = rawGqlPoster
        ? rawGqlPoster.replace(/\._V1_\.(jpg|jpeg|png)$/i, '._V1_QL75_UX600_.jpg')
        : null;
      const posterUrl =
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
        previewVideoUrl: null,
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
            cleanPosterUrl: details.posterUrl,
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
        provider: 'swedish_cinemas',
        source: 'swedish_cinemas',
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
        source: data.source,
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

  interface ServerScreeningSlotDTO {
    id: string;
    dateISO: string;
    time: string;
    showDateTimeISO: string;
    bookingUrl: string | null;
    format: string | null;
    isAtmos: boolean;
    attributes: string[];
  }

  interface ServerCinemaShowtimeGroupDTO {
    cinemaId: string;
    cinemaName: string;
    address: string | null;
    distanceKm: number | null;
    websiteUrl: string | null;
    sessions: ServerScreeningSlotDTO[];
  }

  interface ServerMovieShowtimesDTO {
    filmId: number;
    updatedAt: string;
    runtimeMinutes: number | null;
    ageRating: string | null;
    youtubeKey: string | null;
    cinemas: ServerCinemaShowtimeGroupDTO[];
    dates: string[];
    totalSessions: number;
  }

  const movieShowtimesCache = new Map<
    string,
    {expiresAt: number; payload: ServerMovieShowtimesDTO}
  >();

  app.get('/api/movies/showtimes', async (req, res) => {
    const rawFilmId = typeof req.query.filmId === 'string' ? Number(req.query.filmId.trim()) : NaN;
    if (!Number.isInteger(rawFilmId) || rawFilmId < 1 || rawFilmId > 99999999) {
      res.status(400).json({error: 'INVALID_FILM_ID', showtimes: null});
      return;
    }

    const rawLat = typeof req.query.lat === 'string' ? Number(req.query.lat) : 59.3293;
    const rawLon = typeof req.query.lon === 'string' ? Number(req.query.lon) : 18.0686;
    const lat = Number.isFinite(rawLat) && rawLat >= 54 && rawLat <= 70 ? rawLat : 59.3293;
    const lon = Number.isFinite(rawLon) && rawLon >= 10 && rawLon <= 26 ? rawLon : 18.0686;

    const cacheKey = `${rawFilmId}:${lat.toFixed(2)}:${lon.toFixed(2)}`;
    const cached = movieShowtimesCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.json({showtimes: cached.payload});
      return;
    }

    try {
      const upstream = await safeUpstreamJson<{
        movie?: {
          run_time?: number | string | null;
          rating?: string | null;
          trailer_urls?: string[] | null;
        };
        scheduledFilms?: {
          cinema?: {
            id?: number | string;
            name?: string;
            address?: string | null;
            distance_km?: number | string | null;
            website_url?: string | null;
          };
          sessions?: {
            id?: number | string;
            showtime?: string;
            show_date_time?: string;
            payment_link?: string | null;
            format?: string | null;
            isATMOS?: boolean;
            session_attributes_names?: string[] | null;
          }[];
        }[];
      }>(
        `https://www.bio.se/api/films/${rawFilmId}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'User-Agent': APP_USER_AGENT,
          },
          body: JSON.stringify({lat, lon}),
        },
        {timeoutMs: 7500, retries: 1, expectedContentTypes: ['application/json']},
      );

      if (!upstream.ok || !upstream.data) {
        res.status(502).json({error: 'SHOWTIMES_UNAVAILABLE', showtimes: null});
        return;
      }

      const raw = upstream.data;
      const nowCutoffMs = Date.now() - 15 * 60 * 1000;
      const dateSet = new Set<string>();
      const cinemas: ServerCinemaShowtimeGroupDTO[] = [];
      let totalSessions = 0;

      for (const group of Array.isArray(raw.scheduledFilms) ? raw.scheduledFilms : []) {
        const cinemaName = String(group.cinema?.name || '').trim();
        if (!cinemaName) continue;
        const rawSessions = Array.isArray(group.sessions) ? group.sessions : [];
        const seenSessionKeys = new Set<string>();
        const sessions: ServerScreeningSlotDTO[] = [];

        for (const s of rawSessions) {
          const dtRaw = String(s.show_date_time || '').trim();
          const dtMatch = dtRaw.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
          if (!dtMatch) continue;
          const dateISO = dtMatch[1];
          const time = dtMatch[2];
          const parsedMs = Date.parse(`${dateISO}T${time}:00`);
          if (!Number.isNaN(parsedMs) && parsedMs < nowCutoffMs) continue;

          const dedupeKey = `${dateISO}:${time}:${s.id ?? ''}`;
          if (seenSessionKeys.has(dedupeKey)) continue;
          seenSessionKeys.add(dedupeKey);

          const format =
            typeof s.format === 'string' &&
            s.format.trim() &&
            s.format.trim().toLowerCase() !== '2d'
              ? s.format.trim().slice(0, 24)
              : null;
          const attributes = Array.isArray(s.session_attributes_names)
            ? s.session_attributes_names
                .map((a) => String(a || '').trim())
                .filter(Boolean)
                .slice(0, 4)
            : [];

          sessions.push({
            id: String(s.id ?? `${dateISO}-${time}-${sessions.length}`),
            dateISO,
            time,
            showDateTimeISO: `${dateISO}T${time}`,
            bookingUrl: sanitizeHttpsBookingUrl(s.payment_link),
            format,
            isAtmos: Boolean(s.isATMOS),
            attributes,
          });
          dateSet.add(dateISO);
        }

        if (sessions.length === 0) continue;
        sessions.sort((a, b) => a.showDateTimeISO.localeCompare(b.showDateTimeISO));
        totalSessions += sessions.length;

        const rawDist = Number(group.cinema?.distance_km);
        const distanceKm =
          Number.isFinite(rawDist) && rawDist >= 0 ? Math.round(rawDist * 10) / 10 : null;
        const address =
          typeof group.cinema?.address === 'string' && group.cinema.address.trim()
            ? group.cinema.address.trim().slice(0, 120)
            : null;

        cinemas.push({
          cinemaId: String(group.cinema?.id ?? cinemaName.toLowerCase()),
          cinemaName,
          address,
          distanceKm,
          websiteUrl: sanitizeHttpsBookingUrl(group.cinema?.website_url),
          sessions,
        });
      }

      cinemas.sort((a, b) => {
        const ad = a.distanceKm ?? 99999;
        const bd = b.distanceKm ?? 99999;
        return ad - bd || a.cinemaName.localeCompare(b.cinemaName);
      });

      const rawRuntime = Number(raw.movie?.run_time ?? 0);
      const runtimeMinutes = rawRuntime > 20 && rawRuntime < 420 ? Math.round(rawRuntime) : null;
      const ageRating =
        typeof raw.movie?.rating === 'string' && raw.movie.rating.trim()
          ? raw.movie.rating.trim().slice(0, 24)
          : null;
      let youtubeKey: string | null = null;
      if (Array.isArray(raw.movie?.trailer_urls)) {
        for (const url of raw.movie.trailer_urls) {
          const k = extractYoutubeKeyFromAnyUrl(url);
          if (k) {
            youtubeKey = k;
            break;
          }
        }
      }

      const payload: ServerMovieShowtimesDTO = {
        filmId: rawFilmId,
        updatedAt: new Date().toISOString(),
        runtimeMinutes,
        ageRating,
        youtubeKey,
        cinemas,
        dates: Array.from(dateSet).sort(),
        totalSessions,
      };

      if (movieShowtimesCache.size >= 200) {
        const oldest = movieShowtimesCache.keys().next().value;
        if (oldest) movieShowtimesCache.delete(oldest);
      }
      movieShowtimesCache.set(cacheKey, {
        expiresAt: Date.now() + 10 * 60 * 1000,
        payload,
      });

      res.setHeader('Cache-Control', 'public, max-age=300');
      res.json({showtimes: payload});
    } catch {
      res.status(502).json({error: 'SHOWTIMES_UNAVAILABLE', showtimes: null});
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
      const rssRes = await safeUpstreamText(
        `https://letterboxd.com/${encodeURIComponent(username)}/rss/`,
        {
          headers: {
            Accept: 'application/rss+xml, application/xml, text/xml',
            'User-Agent': APP_USER_AGENT,
          },
        },
        {
          timeoutMs: 8000,
          maxBytes: MAX_JSON_BYTES,
          retries: 1,
          expectedContentTypes: ['xml', 'rss'],
        },
      );

      if (rssRes.status === 404) {
        res.status(404).json({error: 'USER_NOT_FOUND'});
        return;
      }
      if (!rssRes.ok) {
        res.status(502).json({error: 'LETTERBOXD_UNAVAILABLE'});
        return;
      }

      const payload = parseServerLetterboxdXml(rssRes.text, username);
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
      result: {
        imdbId: string;
        title: string;
        year: number | null;
        cast: string | null;
        url: string;
      } | null;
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
      const imdbRes = await safeUpstreamJson<{
        d?: {id?: string; l?: string; qid?: string; y?: number; s?: string}[];
      }>(
        `https://v3.sg.media-imdb.com/suggestion/x/${encodeURIComponent(slug)}.json`,
        {
          headers: {
            Accept: 'application/json',
            'User-Agent': APP_USER_AGENT,
          },
        },
        {timeoutMs: 6000, retries: 1},
      );
      if (!imdbRes.ok || !imdbRes.data) {
        res.status(502).json({result: null});
        return;
      }

      const items = Array.isArray(imdbRes.data.d) ? imdbRes.data.d : [];
      const isMovie = (item: {id?: string; qid?: string}) =>
        Boolean(item.id && IMDB_ID_RE.test(item.id)) &&
        (item.qid === 'movie' || item.qid === 'tvMovie');

      const match =
        items.find(
          (item) => isMovie(item) && (!year || !item.y || Math.abs(item.y - year) <= 1),
        ) || items.find(isMovie);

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
    console.log(`Filmstaden Lite v${APP_VERSION} server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
