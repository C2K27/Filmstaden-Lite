import type {
  CatalogConfidence,
  CatalogSourceId,
  CityId,
  FilmDetails,
  LiveCinemaShowtimeGroup,
  LiveMovie,
  LiveMovieShowtimesPayload,
  LiveScreeningSlot,
  RegionScope,
  ResolvedLanguage,
} from '../types/cinema';
import {
  ALLOWED_POSTER_HOSTS,
  enrichOnDeviceMoviesWithRatings,
  enrichOnDeviceUpcomingFilm,
  fetchOnDeviceFilmDetails,
  runWithConcurrency,
  sanitizeAllowedPosterUrl,
} from './nativeEnrichment';
import {fetchApiResponse, fetchNativeSafe, hasServerApi} from './runtime';

const MOVIES_CACHE_PREFIX = 'fslite_live_movies_v6_';
const UPCOMING_CACHE_PREFIX = 'fslite_upcoming_movies_v8_';
const LEGACY_MOVIES_CACHE_PREFIXES = [
  'fslite_live_movies_v1_',
  'fslite_live_movies_v2_',
  'fslite_live_movies_v3_',
  'fslite_live_movies_v4_',
  'fslite_live_movies_v5_',
  'fslite_live_movies_v7_',
  'fslite_live_movies_v8_',
  'fslite_live_movies_v9_',
  'fslite_live_movies_v10_',
];
const LEGACY_UPCOMING_CACHE_PREFIXES = [
  'fslite_upcoming_movies_v1_',
  'fslite_upcoming_movies_v2_',
  'fslite_upcoming_movies_v3_',
  'fslite_upcoming_movies_v4_',
  'fslite_upcoming_movies_v5_',
  'fslite_upcoming_movies_v6_',
  'fslite_upcoming_movies_v7_',
  'fslite_upcoming_movies_v9_',
  'fslite_upcoming_movies_v10_',
];
const LEGACY_RELEASE_CACHE_KEYS = [
  'fslite_android_release_v1',
  'fslite_android_release_v2',
  'fslite_android_release_v3',
  'fslite_android_release_v4',
  'fslite_android_release_v5',
  'fslite_android_release_v6',
  'fslite_android_release_v7',
  'fslite_android_release_v8',
  'fslite_android_release_v10',
];

export const LIVE_MOVIES_FRESH_MS = 60 * 60 * 1000;
export const UPCOMING_MOVIES_FRESH_MS = 60 * 60 * 1000;

const MIN_VALID_EPOCH_MS = Date.parse('2020-01-01T00:00:00Z');
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
const YOUTUBE_KEY_RE = /^[A-Za-z0-9_-]{11}$/;
const STREAMING_EXCLUSIVE_RE =
  /\b(netflix\s+original|only\s+on\s+netflix|apple\s+tv\+\s+original|disney\+\s+original|prime\s+video\s+original|hulu\s+original|max\s+original|viaplay\s+original|svt\s+play\s+exklusiv|tv4\s+play\s+exklusiv)\b/i;

const SCREENING_FORMAT_RE =
  /\((imax(?:\s*3d)?|3d|4dx|dolby\s*atmos|atmos|vip|sing-along|klassiker|nypremi[äa]r|sv\.?\s*tal|orig\.?\s*tal|eng\.?\s*tal|live|specialvisning)\)/i;

const SWEDISH_CINEMA_SCAN_HUBS: {id: CityId; name: string; lat: number; lon: number}[] = [
  {id: 'stockholm', name: 'Stockholm', lat: 59.3293, lon: 18.0686},
  {id: 'goteborg', name: 'Gothenburg', lat: 57.7089, lon: 11.9746},
  {id: 'malmo', name: 'Malmö', lat: 55.605, lon: 13.0038},
  {id: 'uppsala', name: 'Uppsala', lat: 59.8586, lon: 17.6389},
  {id: 'linkoping', name: 'Linköping', lat: 58.4108, lon: 15.6214},
  {id: 'vasteras', name: 'Västerås', lat: 59.6099, lon: 16.5448},
  {id: 'orebro', name: 'Örebro', lat: 59.2753, lon: 15.2134},
  {id: 'umea', name: 'Umeå', lat: 63.8258, lon: 20.263},
  {id: 'karlstad', name: 'Karlstad', lat: 59.4022, lon: 13.5115},
  {id: 'vaxjo', name: 'Växjö', lat: 56.879, lon: 14.8059},
];

export const CITY_COORDINATES: Record<CityId, {lat: number; lon: number}> = {
  stockholm: {lat: 59.3293, lon: 18.0686},
  goteborg: {lat: 57.7089, lon: 11.9746},
  malmo: {lat: 55.605, lon: 13.0038},
  uppsala: {lat: 59.8586, lon: 17.6389},
  linkoping: {lat: 58.4108, lon: 15.6214},
  vasteras: {lat: 59.6099, lon: 16.5448},
  orebro: {lat: 59.2753, lon: 15.2134},
  umea: {lat: 63.8258, lon: 20.263},
  karlstad: {lat: 59.4022, lon: 13.5115},
  vaxjo: {lat: 56.879, lon: 14.8059},
};

const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

export type SyncErrorReason = 'offline' | 'timeout' | 'rate_limited' | 'upstream_error';

export interface SyncFetchOptions {
  signal?: AbortSignal;
  onRetry?: (attempt: number, reason: SyncErrorReason) => void;
}

export interface LiveMoviesPayload {
  provider: 'filmstaden' | 'swedish_cinemas' | 'upcoming';
  source?: CatalogSourceId;
  verifiedTheaterOnly?: boolean;
  totalAvailable?: number;
  isFallback?: boolean;
  errorReason?: SyncErrorReason;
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
    return u.protocol === 'https:' && !u.username && !u.password && ALLOWED_POSTER_HOSTS.has(u.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function sanitizePosterUrl(raw?: string | null): string | null {
  return sanitizeAllowedPosterUrl(raw);
}

export function isValidSyncTimestamp(iso?: string | null): boolean {
  if (!iso || typeof iso !== 'string') return false;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return false;
  if (ms < MIN_VALID_EPOCH_MS) return false;
  if (ms > Date.now() + MAX_FUTURE_SKEW_MS) return false;
  return true;
}

export function extractScreeningFormat(rawTitle?: string | null): string | null {
  if (!rawTitle || typeof rawTitle !== 'string') return null;
  const m = rawTitle.match(SCREENING_FORMAT_RE);
  if (!m?.[1]) return null;
  return m[1].replace(/\s+/g, ' ').trim();
}

export function normalizeTheaterTitle(title: string): string {
  return title
    .normalize('NFC')
    .replace(
      /\s*\((?:sv\.?\s*tal|orig\.?\s*tal|eng\.?\s*tal|svensk\s*text|textad|bio|imax(?:\s*3d)?|3d|2d|dolby\s*atmos|atmos|4dx|vip|barnmatin[eé]|knattebio|sing-along|live|specialvisning|f[öo]rhandsvisning|klassiker|nypremi[äa]r)\s*\)\s*$/i,
      '',
    )
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function cleanDisplayTitle(title: string): string {
  return title
    .normalize('NFC')
    .replace(/\s*\((?:sv\.?\s*tal|orig\.?\s*tal|eng\.?\s*tal|bio)\s*\)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function decodeHtmlSynopsis(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 480);
}

function normalizeSwedishGenre(raw?: string | null, lang: ResolvedLanguage = 'en'): string {
  const cleaned = (raw || '').trim();
  if (!cleaned) return lang === 'sv' ? 'Spelfilm' : 'Feature Film';
  if (lang === 'sv') return cleaned;
  const map: Record<string, string> = {
    'animerad film': 'Animation',
    animerat: 'Animation',
    barnfilm: 'Family',
    familjefilm: 'Family',
    dokumentär: 'Documentary',
    dokumentärfilm: 'Documentary',
    komedi: 'Comedy',
    skräck: 'Horror',
    äventyr: 'Adventure',
    kriminaldrama: 'Crime Drama',
    romantik: 'Romance',
    musikal: 'Musical',
    krigsfilm: 'War',
    historiskt: 'History',
    spelfilm: 'Feature Film',
    biografi: 'Biography',
  };
  return map[cleaned.toLowerCase()] || cleaned;
}

export function toStockholmTodayISO(date = new Date()): string {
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

function extractIsoDateOnly(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const match = raw.trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : null;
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
  if (!payload || !isValidSyncTimestamp(payload.updatedAt)) return true;
  if (payload.isFallback) return true;
  const updatedMs = Date.parse(payload.updatedAt);
  if (Date.now() - updatedMs >= maxAgeMs) return true;
  const todayISO = toStockholmTodayISO();
  const payloadDayISO = toStockholmTodayISO(new Date(updatedMs));
  if (payloadDayISO !== todayISO) return true;
  if (requireSameDay) {
    if (payload.movies.some((m) => Boolean(m.releaseDateISO && m.releaseDateISO <= todayISO))) {
      return true;
    }
  }
  return false;
}

export function purgeLegacyCatalogCaches(): void {
  try {
    for (const prefix of LEGACY_MOVIES_CACHE_PREFIXES) {
      localStorage.removeItem(`${prefix}sv`);
      localStorage.removeItem(`${prefix}en`);
    }
    for (const prefix of LEGACY_UPCOMING_CACHE_PREFIXES) {
      localStorage.removeItem(`${prefix}sv`);
      localStorage.removeItem(`${prefix}en`);
    }
    for (const key of LEGACY_RELEASE_CACHE_KEYS) {
      localStorage.removeItem(key);
    }
  } catch {

  }
}

function scoreMovieCompleteness(movie: LiveMovie): number {
  return (
    (movie.imdbRating ? 3 : 0) +
    (movie.posterUrl ? 2 : 0) +
    (movie.youtubeKey ? 2 : 0) +
    ((movie.synopsis || '').length > 40 ? 1 : 0) +
    (Array.isArray(movie.regions) ? Math.min(movie.regions.length, 4) : 0)
  );
}

function dedupeClientMoviesSafely(movies: LiveMovie[]): LiveMovie[] {
  const byComposite = new Map<string, LiveMovie>();
  for (const raw of movies) {
    if (!raw || !raw.id || !raw.title) continue;
    const movie: LiveMovie = {
      ...raw,
      posterUrl: sanitizeAllowedPosterUrl(raw.posterUrl),
      previewVideoUrl: null,
      youtubeKey: isValidYoutubeKey(raw.youtubeKey) ? raw.youtubeKey : null,
      hasTrailer: isValidYoutubeKey(raw.youtubeKey),
    };
    const normTitle = normalizeTheaterTitle(movie.title);
    const yearKey = movie.releaseYear ?? 'none';
    const formatKey = (movie.screeningFormat || 'std').toLowerCase();
    const compositeKey = `${normTitle}|${yearKey}|${formatKey}`;
    const existing = byComposite.get(compositeKey);
    if (!existing) {
      byComposite.set(compositeKey, movie);
      continue;
    }
    const mergedRegions = Array.from(
      new Set<CityId>([...(existing.regions || []), ...(movie.regions || [])]),
    );
    const preferred =
      scoreMovieCompleteness(movie) > scoreMovieCompleteness(existing) ? movie : existing;
    byComposite.set(compositeKey, {
      ...preferred,
      regions: mergedRegions.length > 0 ? mergedRegions : preferred.regions,
    });
  }

  const usedIds = new Set<string>();
  const finalMovies: LiveMovie[] = [];
  for (const movie of byComposite.values()) {
    let uniqueId = movie.id;
    let suffix = 2;
    while (usedIds.has(uniqueId)) {
      uniqueId = `${movie.id}:${suffix}`;
      suffix++;
    }
    usedIds.add(uniqueId);
    finalMovies.push(uniqueId === movie.id ? movie : {...movie, id: uniqueId});
  }
  return finalMovies;
}

export function loadCachedLiveMovies(lang: ResolvedLanguage): LiveMoviesPayload | null {
  try {
    const raw = localStorage.getItem(`${MOVIES_CACHE_PREFIX}${lang}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LiveMoviesPayload;
    if (!parsed || !Array.isArray(parsed.movies) || parsed.movies.length === 0) return null;
    if (!isValidSyncTimestamp(parsed.updatedAt)) return null;
    if (parsed.verifiedTheaterOnly === false) return null;
    const todayISO = toStockholmTodayISO();
    const cleaned = dedupeClientMoviesSafely(
      parsed.movies.filter(
        (m) => !m.isUpcoming && (!m.releaseDateISO || m.releaseDateISO <= todayISO),
      ),
    );
    if (cleaned.length === 0) return null;
    return {...parsed, movies: cleaned};
  } catch {
    return null;
  }
}

export function saveCachedLiveMovies(lang: ResolvedLanguage, payload: LiveMoviesPayload): void {
  if (!Array.isArray(payload.movies) || payload.movies.length === 0) return;
  if (!isValidSyncTimestamp(payload.updatedAt)) return;
  try {
    purgeLegacyCatalogCaches();
    localStorage.setItem(`${MOVIES_CACHE_PREFIX}${lang}`, JSON.stringify(payload));
  } catch {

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
    if (!isValidSyncTimestamp(parsed.updatedAt)) return null;
    const todayISO = toStockholmTodayISO();
    const futureMovies = dedupeClientMoviesSafely(
      parsed.movies.filter((m) => Boolean(m.releaseDateISO && m.releaseDateISO > todayISO)),
    );
    if (futureMovies.length === 0) return null;
    return {...parsed, movies: futureMovies};
  } catch {
    return null;
  }
}

export function saveCachedUpcomingMovies(
  lang: ResolvedLanguage,
  payload: LiveMoviesPayload,
): void {
  if (!Array.isArray(payload.movies) || payload.movies.length === 0) return;
  if (!isValidSyncTimestamp(payload.updatedAt)) return;
  try {
    purgeLegacyCatalogCaches();
    localStorage.setItem(`${UPCOMING_CACHE_PREFIX}${lang}`, JSON.stringify(payload));
  } catch {

  }
}

function classifySyncError(err: unknown, status?: number): SyncErrorReason {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 'offline';
  }
  if (status === 429) {
    return 'rate_limited';
  }
  if (err instanceof Error) {
    const msg = err.message.toLowerCase();
    if (err.name === 'AbortError' || msg.includes('timeout') || msg.includes('timed out')) {
      return 'timeout';
    }
    if (msg.includes('429') || msg.includes('rate')) {
      return 'rate_limited';
    }
    if (msg.includes('offline') || msg.includes('networkerror')) {
      return 'offline';
    }
  }
  return 'upstream_error';
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, {once: true});
  });
}

async function fetchApiJsonWithRetry<T>(
  path: string,
  options?: SyncFetchOptions,
  timeoutMs = 12000,
  maxAttempts = 3,
): Promise<{data: T; status: number}> {
  let lastError: unknown = new Error('UPSTREAM_UNAVAILABLE');
  let lastStatus = 0;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (options?.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    const attemptController = new AbortController();
    const onParentAbort = () => attemptController.abort();
    options?.signal?.addEventListener('abort', onParentAbort, {once: true});
    const timer = setTimeout(() => attemptController.abort(), timeoutMs);

    try {
      const res = await fetchApiResponse(path, {
        cache: 'no-store',
        signal: attemptController.signal,
      });
      clearTimeout(timer);
      options?.signal?.removeEventListener('abort', onParentAbort);
      lastStatus = res.status;

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (res.ok && contentType.includes('application/json')) {
        const data = (await res.json()) as T;
        return {data, status: res.status};
      }

      const retryable = res.status === 429 || res.status >= 500;
      lastError = new Error(`HTTP_${res.status}`);
      if (!retryable || attempt === maxAttempts) {
        throw lastError;
      }
      const reason = classifySyncError(lastError, res.status);
      options?.onRetry?.(attempt, reason);
    } catch (err) {
      clearTimeout(timer);
      options?.signal?.removeEventListener('abort', onParentAbort);
      if (options?.signal?.aborted) {
        throw err;
      }
      lastError = err;
      if (attempt === maxAttempts) {
        throw err;
      }
      const reason = classifySyncError(err, lastStatus);
      options?.onRetry?.(attempt, reason);
    }

    const baseDelay = 450 * Math.pow(2, attempt - 1);
    const jitter = Math.floor(Math.random() * 350);
    await sleepWithAbort(baseDelay + jitter, options?.signal);
  }

  throw lastError;
}

interface BioSeFilmItem {
  id?: number | string;
  title?: string;
  original_title?: string;
  poster_url?: string;
  poster?: string;
  synopsis?: string;
  short_description?: string;
  genre?: string;
  genres?: string[];
  release_date?: string;
  runtime?: number | string;
  length?: number | string;
  director?: string;
  youtube_trailer_id?: string;
  trailer_url?: string;
}

interface BioSeScannedEntry {
  item: BioSeFilmItem;
  regions: Set<CityId>;
  screeningFormat: string | null;
}

interface BioSeScanSnapshot {
  fetchedAt: number;
  todayISO: string;
  nowShowing: BioSeScannedEntry[];
  earlyPresales: BioSeScannedEntry[];
  activeTitleKeys: Set<string>;
}

let onDeviceBioScanCache: BioSeScanSnapshot | null = null;

function extractYoutubeKeyFromAny(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (YOUTUBE_KEY_RE.test(trimmed)) return trimmed;
  const m = trimmed.match(/(?:v=|youtu\.be\/|embed\/|shorts\/)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : null;
}

function isLikelyStreamingOnlyFilm(item: BioSeFilmItem): boolean {
  const hay = `${item.title || ''} ${item.synopsis || ''} ${item.short_description || ''}`;
  return STREAMING_EXCLUSIVE_RE.test(hay);
}

async function tryFetchFilmstadenDirectOnDevice(
  mode: 'now_showing' | 'upcoming',
  lang: ResolvedLanguage,
  todayISO: string,
  signal?: AbortSignal,
): Promise<LiveMovie[] | null> {
  const urls =
    mode === 'now_showing'
      ? [
          'https://www.filmstaden.se/api/v2/movies/now-showing?market=SE&pageSize=200',
          'https://catalog.cinema-api.com/v1/movies?market=SE&status=NowShowing&pageSize=200',
        ]
      : [
          'https://www.filmstaden.se/api/v2/movies/coming-soon?market=SE&pageSize=200',
          'https://catalog.cinema-api.com/v1/movies?market=SE&status=ComingSoon&pageSize=200',
        ];

  for (const url of urls) {
    try {
      const res = await fetchNativeSafe(
        url,
        {
          headers: {
            Accept: 'application/json',
            'Accept-Language': 'sv-SE,sv;q=0.9,en;q=0.8',
            'User-Agent': DESKTOP_UA,
          },
          signal,
        },
        3200,
      );
      if (!res.ok) continue;
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) continue;
      const json = (await res.json()) as {
        items?: Record<string, unknown>[];
        movies?: Record<string, unknown>[];
        data?: Record<string, unknown>[];
      };
      const rawList = Array.isArray(json.items)
        ? json.items
        : Array.isArray(json.movies)
          ? json.movies
          : Array.isArray(json.data)
            ? json.data
            : [];
      if (rawList.length === 0) continue;

      const mapped: LiveMovie[] = [];
      for (const entry of rawList) {
        const rawTitle = String(entry.title || entry.name || '').trim();
        if (!rawTitle) continue;
        const cleanTitle = cleanDisplayTitle(rawTitle);
        const screeningFormat = extractScreeningFormat(rawTitle);
        const releaseDateISO = extractIsoDateOnly(
          String(entry.releaseDate || entry.release_date || entry.premiereDate || ''),
        );
        if (mode === 'now_showing' && releaseDateISO && releaseDateISO > todayISO) continue;
        if (mode === 'upcoming' && (!releaseDateISO || releaseDateISO <= todayISO)) continue;

        const posterCandidate = String(
          entry.posterUrl || entry.poster_url || entry.posterImageUrl || '',
        );
        const ytKey = extractYoutubeKeyFromAny(
          String(entry.youtubeTrailerId || entry.trailerUrl || ''),
        );
        const rawRuntime = Number(entry.runtime || entry.length || 0);
        const genreRaw = Array.isArray(entry.genres)
          ? String(entry.genres[0] || '')
          : String(entry.genre || '');
        const normSlug = normalizeTheaterTitle(cleanTitle).replace(/\s+/g, '-');

        mapped.push({
          id: `fs:${String(entry.id || normSlug)}${screeningFormat ? `:${screeningFormat.toLowerCase().replace(/\s+/g, '')}` : ''}`,
          provider: mode === 'upcoming' ? 'upcoming' : 'filmstaden',
          source: 'filmstaden',
          confidence: mode === 'upcoming' ? 'verified_upcoming' : 'verified_direct',
          screeningFormat: screeningFormat || undefined,
          title: cleanTitle,
          originalTitle: String(entry.originalTitle || cleanTitle).trim(),
          synopsis: decodeHtmlSynopsis(String(entry.synopsis || entry.description || '')),
          runtimeMinutes: rawRuntime > 20 && rawRuntime < 400 ? Math.round(rawRuntime) : null,
          genre: normalizeSwedishGenre(genreRaw, lang),
          releaseYear: releaseDateISO ? Number(releaseDateISO.slice(0, 4)) : null,
          releaseDateISO: releaseDateISO || undefined,
          isUpcoming: mode === 'upcoming',
          director: entry.director ? String(entry.director).trim() : null,
          posterUrl: sanitizeAllowedPosterUrl(posterCandidate),
          officialSearchUrl: `https://www.filmstaden.se/sok/?q=${encodeURIComponent(cleanTitle)}`,
          previewVideoUrl: null,
          youtubeKey: ytKey,
          hasTrailer: Boolean(ytKey),
          verifiedTheaterOnly: true,
        });
      }
      const deduped = dedupeClientMoviesSafely(mapped);
      if (deduped.length >= 5) {
        return deduped;
      }
    } catch {

    }
  }
  return null;
}

async function scanSwedishActiveTheaterScreeningsOnDevice(
  todayISO: string,
  forceRefresh = false,
  signal?: AbortSignal,
): Promise<BioSeScanSnapshot> {
  if (
    !forceRefresh &&
    onDeviceBioScanCache &&
    onDeviceBioScanCache.todayISO === todayISO &&
    Date.now() - onDeviceBioScanCache.fetchedAt < LIVE_MOVIES_FRESH_MS
  ) {
    return onDeviceBioScanCache;
  }

  const dates = [todayISO, addDaysISO(todayISO, 1), addDaysISO(todayISO, 2)];
  const jobs: {regionId: CityId; lat: number; lon: number; date?: string}[] = [];
  for (const hub of SWEDISH_CINEMA_SCAN_HUBS) {
    jobs.push({regionId: hub.id, lat: hub.lat, lon: hub.lon});
    jobs.push({regionId: hub.id, lat: hub.lat, lon: hub.lon, date: dates[1]});
    jobs.push({regionId: hub.id, lat: hub.lat, lon: hub.lon, date: dates[2]});
  }

  const byCompositeKey = new Map<string, BioSeScannedEntry>();

  await runWithConcurrency(jobs, 6, async (job) => {
    if (signal?.aborted) return;
    try {
      const payload = job.date
        ? {lat: job.lat, lon: job.lon, date: job.date}
        : {lat: job.lat, lon: job.lon};
      const res = await fetchNativeSafe(
        'https://www.bio.se/api/films/on-cinemas-now',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'User-Agent': DESKTOP_UA,
          },
          body: JSON.stringify(payload),
          signal,
        },
        6500,
      );
      if (!res.ok) return;
      const json = (await res.json()) as {
        films?: BioSeFilmItem[];
        uniqueFilms?: BioSeFilmItem[];
        data?: BioSeFilmItem[];
      };
      const list = Array.isArray(json.uniqueFilms)
        ? json.uniqueFilms
        : Array.isArray(json.films)
          ? json.films
          : Array.isArray(json.data)
            ? json.data
            : [];

      for (const item of list) {
        const rawTitle = (item.title || '').trim();
        if (!rawTitle || isLikelyStreamingOnlyFilm(item)) continue;
        const normTitle = normalizeTheaterTitle(rawTitle);
        if (!normTitle) continue;
        const relISO = extractIsoDateOnly(item.release_date);
        const yearKey = relISO ? relISO.slice(0, 4) : 'none';
        const format = extractScreeningFormat(rawTitle);
        const compositeKey = `${normTitle}|${yearKey}|${(format || 'std').toLowerCase()}`;

        const existing = byCompositeKey.get(compositeKey);
        if (!existing) {
          byCompositeKey.set(compositeKey, {
            item: {...item},
            regions: new Set<CityId>([job.regionId]),
            screeningFormat: format,
          });
        } else {
          existing.regions.add(job.regionId);
          if (!existing.item.poster_url && item.poster_url) existing.item.poster_url = item.poster_url;
          if (!existing.item.synopsis && item.synopsis) existing.item.synopsis = item.synopsis;
          if (!existing.item.release_date && item.release_date) existing.item.release_date = item.release_date;
          if (!existing.item.genre && item.genre) existing.item.genre = item.genre;
        }
      }
    } catch {

    }
  });

  const nowShowing: BioSeScannedEntry[] = [];
  const earlyPresales: BioSeScannedEntry[] = [];
  const activeTitleKeys = new Set<string>();

  for (const entry of byCompositeKey.values()) {
    const relISO = extractIsoDateOnly(entry.item.release_date);
    const normTitle = normalizeTheaterTitle(entry.item.title || '');
    if (relISO && relISO > todayISO) {
      earlyPresales.push(entry);
    } else {
      nowShowing.push(entry);
      if (normTitle) activeTitleKeys.add(normTitle);
    }
  }

  const snapshot: BioSeScanSnapshot = {
    fetchedAt: Date.now(),
    todayISO,
    nowShowing,
    earlyPresales,
    activeTitleKeys,
  };
  if (nowShowing.length > 0) {
    onDeviceBioScanCache = snapshot;
  }
  return snapshot;
}

function mapBioSeEntryToLiveMovie(
  entry: BioSeScannedEntry,
  lang: ResolvedLanguage,
  isUpcoming: boolean,
  source: CatalogSourceId,
): LiveMovie {
  const {item, regions, screeningFormat} = entry;
  const cleanTitle = cleanDisplayTitle(item.title || '');
  const releaseDateISO = extractIsoDateOnly(item.release_date);
  const year = releaseDateISO ? Number(releaseDateISO.slice(0, 4)) : null;
  const rawRuntime = Number(item.runtime ?? item.length ?? 0);
  const genreRaw = item.genre || (Array.isArray(item.genres) ? item.genres[0] : '') || '';
  const youtubeKey = extractYoutubeKeyFromAny(item.youtube_trailer_id || item.trailer_url);

  const rawBioId = Number(item.id);
  const bioSeId = Number.isFinite(rawBioId) && rawBioId > 0 ? Math.trunc(rawBioId) : null;
  const regionList = Array.from(regions);
  const confidence: CatalogConfidence = isUpcoming
    ? 'verified_upcoming'
    : source === 'filmstaden'
      ? 'verified_direct'
      : 'verified_showtime';
  const slugBase = item.id ?? normalizeTheaterTitle(cleanTitle).replace(/\s+/g, '-');
  const formatSlug = screeningFormat
    ? `:${screeningFormat.toLowerCase().replace(/[^a-z0-9]+/g, '')}`
    : '';

  return {
    id: `${isUpcoming ? 'upcoming' : 'se'}:${slugBase}${formatSlug}`,
    bioSeId,
    provider: isUpcoming ? 'upcoming' : source,
    source,
    confidence,
    screeningFormat: screeningFormat || undefined,
    regions: regionList.length > 0 ? regionList : undefined,
    title: cleanTitle,
    originalTitle: (item.original_title || cleanTitle).trim(),
    synopsis: decodeHtmlSynopsis(item.synopsis || item.short_description),
    runtimeMinutes: rawRuntime > 20 && rawRuntime < 400 ? Math.round(rawRuntime) : null,
    genre: normalizeSwedishGenre(genreRaw, lang),
    releaseYear: year && !Number.isNaN(year) ? year : null,
    releaseDateISO: releaseDateISO || undefined,
    isUpcoming,
    director: item.director?.trim() || null,
    posterUrl: sanitizeAllowedPosterUrl(item.poster_url || item.poster),
    officialSearchUrl: `https://www.filmstaden.se/sok/?q=${encodeURIComponent(cleanTitle)}`,
    previewVideoUrl: null,
    youtubeKey,
    hasTrailer: Boolean(youtubeKey),
    verifiedTheaterOnly: true,
  };
}

async function fetchDirectSwedenMovies(
  lang: ResolvedLanguage,
  forceRefresh = false,
  signal?: AbortSignal,
): Promise<LiveMoviesPayload> {
  const todayISO = toStockholmTodayISO();

  const directFs = await tryFetchFilmstadenDirectOnDevice('now_showing', lang, todayISO, signal);
  if (directFs && directFs.length > 0) {
    const withRatings = await enrichOnDeviceMoviesWithRatings(directFs, directFs.length, signal);
    return {
      provider: 'filmstaden',
      source: 'filmstaden',
      verifiedTheaterOnly: true,
      totalAvailable: withRatings.length,
      isFallback: false,
      updatedAt: new Date().toISOString(),
      movies: withRatings,
    };
  }

  const scan = await scanSwedishActiveTheaterScreeningsOnDevice(todayISO, forceRefresh, signal);
  if (scan.nowShowing.length === 0) {
    throw new Error('DIRECT_SWEDISH_THEATERS_EMPTY');
  }

  const currentYear = Number(todayISO.slice(0, 4));
  const sortedEntries = [...scan.nowShowing].sort((a, b) => {
    const aRel = extractIsoDateOnly(a.item.release_date) || '';
    const bRel = extractIsoDateOnly(b.item.release_date) || '';
    const aYear = aRel ? Number(aRel.slice(0, 4)) : 0;
    const bYear = bRel ? Number(bRel.slice(0, 4)) : 0;
    const aCurrent = aYear >= currentYear - 1 ? 0 : 1;
    const bCurrent = bYear >= currentYear - 1 ? 0 : 1;
    if (aCurrent !== bCurrent) return aCurrent - bCurrent;
    if (aRel && bRel && aRel !== bRel) return bRel.localeCompare(aRel);
    return cleanDisplayTitle(a.item.title || '').localeCompare(cleanDisplayTitle(b.item.title || ''));
  });

  const baseMovies = dedupeClientMoviesSafely(
    sortedEntries.map((entry) => mapBioSeEntryToLiveMovie(entry, lang, false, 'swedish_cinemas')),
  );

  const rated = await enrichOnDeviceMoviesWithRatings(baseMovies, baseMovies.length, signal);

  return {
    provider: 'swedish_cinemas',
    source: 'swedish_cinemas',
    verifiedTheaterOnly: true,
    totalAvailable: rated.length,
    isFallback: false,
    updatedAt: new Date().toISOString(),
    movies: rated,
  };
}

async function fetchDirectUpcomingMovies(
  lang: ResolvedLanguage,
  forceRefresh = false,
  signal?: AbortSignal,
): Promise<LiveMoviesPayload> {
  const todayISO = toStockholmTodayISO();

  const [directFs, scan] = await Promise.all([
    tryFetchFilmstadenDirectOnDevice('upcoming', lang, todayISO, signal),
    scanSwedishActiveTheaterScreeningsOnDevice(todayISO, forceRefresh, signal).catch(() => null),
  ]);

  const activeKeys = scan?.activeTitleKeys || new Set<string>();

  if (directFs && directFs.length > 0) {
    const separated = directFs
      .filter((m) => {
        if (!m.releaseDateISO || m.releaseDateISO <= todayISO) return false;
        return !activeKeys.has(normalizeTheaterTitle(m.title));
      })
      .sort((a, b) => (a.releaseDateISO || '').localeCompare(b.releaseDateISO || ''));

    return {
      provider: 'upcoming',
      source: 'filmstaden',
      verifiedTheaterOnly: true,
      totalAvailable: separated.length,
      isFallback: false,
      updatedAt: new Date().toISOString(),
      movies: separated,
    };
  }

  const res = await fetchNativeSafe(
    'https://www.bio.se/api/films/coming-soon',
    {
      headers: {
        Accept: 'application/json',
        'User-Agent': DESKTOP_UA,
      },
      signal,
    },
    8500,
  );
  if (!res.ok) throw new Error(`DIRECT_UPCOMING_HTTP_${res.status}`);
  const json = (await res.json()) as {
    uniqueFilms?: BioSeFilmItem[];
    films?: BioSeFilmItem[];
    data?: BioSeFilmItem[];
  };
  const comingSoonRaw = Array.isArray(json.uniqueFilms)
    ? json.uniqueFilms
    : Array.isArray(json.films)
      ? json.films
      : Array.isArray(json.data)
        ? json.data
        : [];

  const mergedByComposite = new Map<string, BioSeScannedEntry>();
  for (const entry of scan?.earlyPresales || []) {
    const rawTitle = (entry.item.title || '').trim();
    if (!rawTitle || isLikelyStreamingOnlyFilm(entry.item)) continue;
    const relISO = extractIsoDateOnly(entry.item.release_date);
    if (!relISO || relISO <= todayISO) continue;
    const normTitle = normalizeTheaterTitle(rawTitle);
    if (!normTitle || activeKeys.has(normTitle)) continue;
    const key = `${normTitle}|${relISO.slice(0, 4)}|${(entry.screeningFormat || 'std').toLowerCase()}`;
    if (!mergedByComposite.has(key)) {
      mergedByComposite.set(key, entry);
    }
  }

  for (const item of comingSoonRaw) {
    const rawTitle = (item.title || '').trim();
    if (!rawTitle || isLikelyStreamingOnlyFilm(item)) continue;
    const relISO = extractIsoDateOnly(item.release_date);
    if (!relISO || relISO <= todayISO) continue;
    const normTitle = normalizeTheaterTitle(rawTitle);
    if (!normTitle || activeKeys.has(normTitle)) continue;
    const format = extractScreeningFormat(rawTitle);
    const key = `${normTitle}|${relISO.slice(0, 4)}|${(format || 'std').toLowerCase()}`;
    if (!mergedByComposite.has(key)) {
      mergedByComposite.set(key, {
        item,
        regions: new Set<CityId>(),
        screeningFormat: format,
      });
    }
  }

  const baseUpcoming = dedupeClientMoviesSafely(
    Array.from(mergedByComposite.values())
      .map((entry) => mapBioSeEntryToLiveMovie(entry, lang, true, 'swedish_cinemas'))
      .sort((a, b) => (a.releaseDateISO || '').localeCompare(b.releaseDateISO || '')),
  );

  const mediaList = await runWithConcurrency(baseUpcoming.slice(0, 24), 5, async (movie) => {
    return enrichOnDeviceUpcomingFilm(
      {title: movie.originalTitle || movie.title, studio: null, director: movie.director},
      movie.releaseYear,
      movie.posterUrl,
      signal,
    );
  });

  const movies = baseUpcoming.map((movie, idx) => {
    if (idx >= mediaList.length) return movie;
    const media = mediaList[idx];
    const yt = movie.youtubeKey || null;
    return {
      ...movie,
      posterUrl: movie.posterUrl || media?.posterUrl || null,
      youtubeKey: yt,
      previewVideoUrl: null,
      hasTrailer: Boolean(yt),
      imdbId: media?.imdbId || movie.imdbId || null,
      imdbRating: media?.imdbRating ?? movie.imdbRating ?? null,
      imdbVotes: media?.imdbVotes ?? movie.imdbVotes ?? null,
    };
  });

  return {
    provider: 'upcoming',
    source: 'swedish_cinemas',
    verifiedTheaterOnly: true,
    totalAvailable: movies.length,
    isFallback: false,
    updatedAt: new Date().toISOString(),
    movies,
  };
}

async function searchDirectSwedenMovies(
  queryText: string,
  lang: ResolvedLanguage,
  signal?: AbortSignal,
): Promise<LiveMoviesPayload> {
  const todayISO = toStockholmTodayISO();
  const lowerQ = queryText.toLowerCase();
  const matches: LiveMovie[] = [];

  const cachedLive = loadCachedLiveMovies(lang)?.movies || [];
  const cachedUpcoming = loadCachedUpcomingMovies(lang)?.movies || [];
  for (const m of [...cachedLive, ...cachedUpcoming]) {
    const hay = `${m.title} ${m.originalTitle} ${m.genre} ${m.director || ''}`.toLowerCase();
    if (!hay.includes(lowerQ)) continue;
    matches.push(m);
  }

  try {
    const res = await fetchNativeSafe(
      'https://www.bio.se/api/filters/searchbar',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': DESKTOP_UA,
        },
        body: JSON.stringify({query: queryText}),
        signal,
      },
      6000,
    );
    if (res.ok) {
      const json = (await res.json()) as {
        films?: BioSeFilmItem[];
        movies?: BioSeFilmItem[];
        results?: BioSeFilmItem[];
      };
      const items = Array.isArray(json.films)
        ? json.films
        : Array.isArray(json.movies)
          ? json.movies
          : Array.isArray(json.results)
            ? json.results
            : [];
      for (const item of items) {
        const rawTitle = (item.title || '').trim();
        if (!rawTitle || isLikelyStreamingOnlyFilm(item)) continue;
        const relISO = extractIsoDateOnly(item.release_date);
        const isUpcoming = Boolean(relISO && relISO > todayISO);
        matches.push(
          mapBioSeEntryToLiveMovie(
            {item, regions: new Set<CityId>(), screeningFormat: extractScreeningFormat(rawTitle)},
            lang,
            isUpcoming,
            'swedish_cinemas',
          ),
        );
      }
    }
  } catch (err) {
    if (signal?.aborted) throw err;
  }

  const deduped = dedupeClientMoviesSafely(matches);
  const enriched = await enrichOnDeviceMoviesWithRatings(deduped.slice(0, 24), 12, signal);

  return {
    provider: 'swedish_cinemas',
    source: 'swedish_cinemas',
    verifiedTheaterOnly: true,
    totalAvailable: enriched.length,
    isFallback: false,
    updatedAt: new Date().toISOString(),
    movies: enriched,
  };
}

export async function fetchLiveMovies(
  lang: ResolvedLanguage,
  forceRefresh = false,
  options?: SyncFetchOptions,
): Promise<LiveMoviesPayload> {
  let failureReason: SyncErrorReason = 'upstream_error';

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const cached = loadCachedLiveMovies(lang);
    if (cached && cached.movies.length > 0) {
      return {...cached, isFallback: true, errorReason: 'offline'};
    }
    throw new Error('OFFLINE_NO_CACHE');
  }

  if (hasServerApi()) {
    const query = new URLSearchParams({lang, v: '6'});
    if (forceRefresh) query.set('refresh', '1');
    try {
      const {data} = await fetchApiJsonWithRetry<LiveMoviesPayload>(
        `/api/movies?${query.toString()}`,
        options,
        14000,
        3,
      );
      if (Array.isArray(data.movies) && data.movies.length > 0) {
        const safeUpdatedAt = isValidSyncTimestamp(data.updatedAt)
          ? data.updatedAt
          : new Date().toISOString();
        const normalized: LiveMoviesPayload = {
          ...data,
          updatedAt: safeUpdatedAt,
          movies: dedupeClientMoviesSafely(data.movies),
        };
        if (!normalized.isFallback) {
          saveCachedLiveMovies(lang, normalized);
        }
        return normalized;
      }
    } catch (err) {
      if (options?.signal?.aborted) throw err;
      failureReason = classifySyncError(err);
    }
  }

  try {
    const direct = await fetchDirectSwedenMovies(lang, forceRefresh, options?.signal);
    saveCachedLiveMovies(lang, direct);
    return direct;
  } catch (err) {
    if (options?.signal?.aborted) throw err;
    const directReason = classifySyncError(err);
    const cached = loadCachedLiveMovies(lang);
    if (cached && cached.movies.length > 0) {
      return {
        ...cached,
        isFallback: true,
        errorReason: failureReason !== 'upstream_error' ? failureReason : directReason,
      };
    }
    throw err;
  }
}

export async function searchLiveMovies(
  queryText: string,
  lang: ResolvedLanguage,
  signal?: AbortSignal,
): Promise<LiveMoviesPayload> {
  const trimmed = queryText.trim().slice(0, 80);
  if (trimmed.length < 2) {
    return {
      provider: 'swedish_cinemas',
      source: 'swedish_cinemas',
      verifiedTheaterOnly: true,
      totalAvailable: 0,
      isFallback: false,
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
          return {...data, movies: dedupeClientMoviesSafely(data.movies)};
        }
      }
    } catch (err) {
      if (signal?.aborted) throw err;
    }
  }

  return searchDirectSwedenMovies(trimmed, lang, signal);
}

export async function fetchUpcomingMovies(
  lang: ResolvedLanguage,
  forceRefresh = false,
  options?: SyncFetchOptions,
): Promise<LiveMoviesPayload> {
  let failureReason: SyncErrorReason = 'upstream_error';

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const cached = loadCachedUpcomingMovies(lang);
    if (cached && cached.movies.length > 0) {
      return {...cached, isFallback: true, errorReason: 'offline'};
    }
    throw new Error('OFFLINE_NO_CACHE');
  }

  if (hasServerApi()) {
    const query = new URLSearchParams({lang, v: '8'});
    if (forceRefresh) query.set('refresh', '1');
    try {
      const {data} = await fetchApiJsonWithRetry<LiveMoviesPayload>(
        `/api/movies/upcoming?${query.toString()}`,
        options,
        14000,
        3,
      );
      if (Array.isArray(data.movies) && data.movies.length > 0) {
        const safeUpdatedAt = isValidSyncTimestamp(data.updatedAt)
          ? data.updatedAt
          : new Date().toISOString();
        const normalized: LiveMoviesPayload = {
          ...data,
          updatedAt: safeUpdatedAt,
          movies: dedupeClientMoviesSafely(data.movies),
        };
        if (!normalized.isFallback) {
          saveCachedUpcomingMovies(lang, normalized);
        }
        return normalized;
      }
    } catch (err) {
      if (options?.signal?.aborted) throw err;
      failureReason = classifySyncError(err);
    }
  }

  try {
    const direct = await fetchDirectUpcomingMovies(lang, forceRefresh, options?.signal);
    saveCachedUpcomingMovies(lang, direct);
    return direct;
  } catch (err) {
    if (options?.signal?.aborted) throw err;
    const directReason = classifySyncError(err);
    const cached = loadCachedUpcomingMovies(lang);
    if (cached && cached.movies.length > 0) {
      return {
        ...cached,
        isFallback: true,
        errorReason: failureReason !== 'upstream_error' ? failureReason : directReason,
      };
    }
    throw err;
  }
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
            posterUrl: sanitizeAllowedPosterUrl(raw.posterUrl),
            previewVideoUrl: null,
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

  const directDetails = await fetchOnDeviceFilmDetails(cleanTitle, year, options?.signal);
  if (directDetails) {
    filmDetailsMemoryCache.set(cacheKey, directDetails);
  }
  return directDetails;
}

const SHOWTIMES_CACHE_TTL_MS = 10 * 60 * 1000;
const showtimesMemoryCache = new Map<
  string,
  {expiresAt: number; payload: LiveMovieShowtimesPayload}
>();

function sanitizeHttpsExternalUrl(raw?: string | null): string | null {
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

function parseBioSeShowtimesResponse(
  filmId: number,
  raw: {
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
  },
): LiveMovieShowtimesPayload {
  const nowCutoffMs = Date.now() - 15 * 60 * 1000;
  const dateSet = new Set<string>();
  const cinemas: LiveCinemaShowtimeGroup[] = [];
  let totalSessions = 0;

  for (const group of Array.isArray(raw.scheduledFilms) ? raw.scheduledFilms : []) {
    const cinemaName = String(group.cinema?.name || '').trim();
    if (!cinemaName) continue;
    const rawSessions = Array.isArray(group.sessions) ? group.sessions : [];
    const seenSessionKeys = new Set<string>();
    const sessions: LiveScreeningSlot[] = [];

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
        typeof s.format === 'string' && s.format.trim() && s.format.trim().toLowerCase() !== '2d'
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
        bookingUrl: sanitizeHttpsExternalUrl(s.payment_link),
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
      websiteUrl: sanitizeHttpsExternalUrl(group.cinema?.website_url),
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
      const k = extractYoutubeKeyFromAny(url);
      if (k) {
        youtubeKey = k;
        break;
      }
    }
  }

  return {
    filmId,
    updatedAt: new Date().toISOString(),
    runtimeMinutes,
    ageRating,
    youtubeKey,
    cinemas,
    dates: Array.from(dateSet).sort(),
    totalSessions,
  };
}

export async function fetchLiveMovieShowtimes(
  filmId: number,
  regionScope: RegionScope,
  signal?: AbortSignal,
): Promise<LiveMovieShowtimesPayload | null> {
  if (!Number.isFinite(filmId) || filmId <= 0) return null;
  const cleanId = Math.trunc(filmId);
  const effectiveCity: CityId = regionScope === 'all' ? 'stockholm' : regionScope;
  const coords = CITY_COORDINATES[effectiveCity] || CITY_COORDINATES.stockholm;
  const cacheKey = `${cleanId}:${effectiveCity}`;
  const cached = showtimesMemoryCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.payload;
  }

  if (hasServerApi()) {
    try {
      const params = new URLSearchParams({
        filmId: String(cleanId),
        lat: String(coords.lat),
        lon: String(coords.lon),
      });
      const res = await fetchApiResponse(`/api/movies/showtimes?${params.toString()}`, {
        signal,
      });
      const contentType = res.headers.get('content-type') || '';
      if (res.ok && contentType.includes('application/json')) {
        const json = (await res.json()) as {showtimes?: LiveMovieShowtimesPayload | null};
        if (json.showtimes && Array.isArray(json.showtimes.cinemas)) {
          const sanitized: LiveMovieShowtimesPayload = {
            ...json.showtimes,
            youtubeKey: isValidYoutubeKey(json.showtimes.youtubeKey)
              ? json.showtimes.youtubeKey
              : null,
            cinemas: json.showtimes.cinemas.map((c) => ({
              ...c,
              websiteUrl: sanitizeHttpsExternalUrl(c.websiteUrl),
              sessions: c.sessions.map((s) => ({
                ...s,
                bookingUrl: sanitizeHttpsExternalUrl(s.bookingUrl),
              })),
            })),
          };
          showtimesMemoryCache.set(cacheKey, {
            expiresAt: Date.now() + SHOWTIMES_CACHE_TTL_MS,
            payload: sanitized,
          });
          return sanitized;
        }
      }
    } catch (err) {
      if (signal?.aborted) throw err;
    }
  }

  try {
    const res = await fetchNativeSafe(
      `https://www.bio.se/api/films/${cleanId}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': DESKTOP_UA,
        },
        body: JSON.stringify({lat: coords.lat, lon: coords.lon}),
        signal,
      },
      7500,
    );
    if (!res.ok) return null;
    const raw = (await res.json()) as Parameters<typeof parseBioSeShowtimesResponse>[1];
    const parsed = parseBioSeShowtimesResponse(cleanId, raw);
    showtimesMemoryCache.set(cacheKey, {
      expiresAt: Date.now() + SHOWTIMES_CACHE_TTL_MS,
      payload: parsed,
    });
    return parsed;
  } catch (err) {
    if (signal?.aborted) throw err;
    return null;
  }
}
