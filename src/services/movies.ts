import type {FilmDetails, LiveMovie, ResolvedLanguage} from '../types/cinema';
import {
  enrichOnDeviceMoviesWithRatings,
  enrichOnDeviceUpcomingFilm,
  fetchOnDeviceFilmDetails,
  fetchOnDeviceYoutubeTrailer,
  runWithConcurrency,
} from './nativeEnrichment';
import {fetchApiResponse, fetchNativeSafe, hasServerApi} from './runtime';

const MOVIES_CACHE_PREFIX = 'fslite_live_movies_v6_';
const LEGACY_MOVIES_CACHE_PREFIXES = [
  'fslite_live_movies_v1_',
  'fslite_live_movies_v2_',
  'fslite_live_movies_v3_',
  'fslite_live_movies_v4_',
  'fslite_live_movies_v5_',
];
const UPCOMING_CACHE_PREFIX = 'fslite_upcoming_movies_v8_';
const LEGACY_UPCOMING_CACHE_PREFIXES = [
  'fslite_upcoming_movies_v1_',
  'fslite_upcoming_movies_v2_',
  'fslite_upcoming_movies_v3_',
  'fslite_upcoming_movies_v4_',
  'fslite_upcoming_movies_v5_',
  'fslite_upcoming_movies_v6_',
  'fslite_upcoming_movies_v7_',
];

// Layer 2 Sync Check: Hourly refresh window (60 min) + calendar-day rollover check
export const LIVE_MOVIES_FRESH_MS = 60 * 60 * 1000;
export const UPCOMING_MOVIES_FRESH_MS = 60 * 60 * 1000;

const YOUTUBE_KEY_RE = /^[A-Za-z0-9_-]{11}$/;
const ALLOWED_POSTER_HOST_RE =
  /^(is[1-5]-ssl\.mzstatic\.com|upload\.wikimedia\.org|m\.media-amazon\.com|wp3-prod-bucket\.s3\.eu-central-1\.amazonaws\.com|catalog\.cinema-api\.com|image\.tmdb\.org)$/i;
const ALLOWED_VIDEO_HOST_RE =
  /^(video-ssl\.itunes\.apple\.com|mvod\.itunes\.apple\.com|audio-ssl\.itunes\.apple\.com)$/i;

const STREAMING_EXCLUSIVE_RE =
  /\b(netflix\s+original|only\s+on\s+netflix|apple\s+tv\+\s+original|disney\+\s+original|prime\s+video\s+original|hulu\s+original|max\s+original|viaplay\s+original|svt\s+play\s+exklusiv|tv4\s+play\s+exklusiv)\b/i;

// Multi-region Swedish cinema scan coordinates (12 major cities) so full national repertoire is covered on-device
const SWEDISH_CINEMA_SCAN_HUBS: {name: string; lat: number; lon: number}[] = [
  {name: 'Stockholm', lat: 59.3293, lon: 18.0686},
  {name: 'Gothenburg', lat: 57.7089, lon: 11.9746},
  {name: 'Malmo', lat: 55.605, lon: 13.0038},
  {name: 'Uppsala', lat: 59.8586, lon: 17.6389},
  {name: 'Linkoping', lat: 58.4108, lon: 15.6214},
  {name: 'Vasteras', lat: 59.6099, lon: 16.5448},
  {name: 'Orebro', lat: 59.2753, lon: 15.2134},
  {name: 'Umea', lat: 63.8258, lon: 20.263},
  {name: 'Karlstad', lat: 59.4022, lon: 13.5115},
  {name: 'Vaxjo', lat: 56.879, lon: 14.8059},
  {name: 'Lund', lat: 55.7047, lon: 13.191},
  {name: 'Sundsvall', lat: 62.3908, lon: 17.3069},
];

const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

export interface LiveMoviesPayload {
  provider: 'filmstaden' | 'swedish_cinemas' | 'upcoming' | 'apple';
  source?: 'filmstaden' | 'swedish_cinemas';
  verifiedTheaterOnly?: boolean;
  totalAvailable?: number;
  isFallback?: boolean;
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

export function normalizeTheaterTitle(title: string): string {
  return title
    .replace(
      /\s*\((?:sv\.?\s*tal|orig\.?\s*tal|eng\.?\s*tal|svensk\s*text|textad|bio|imax|3d|2d|atmos|4dx|vip|barnmatin[eé]|knattebio|sing-along|live|specialvisning|f[öo]rhandsvisning|klassiker|nypremi[äa]r)\s*\)\s*$/i,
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
    // Fallback to UTC ISO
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
  if (!payload || !payload.updatedAt) return true;
  if (payload.isFallback) return true;
  const updatedMs = Date.parse(payload.updatedAt);
  if (Number.isNaN(updatedMs)) return true;
  if (Date.now() - updatedMs >= maxAgeMs) return true;
  const todayISO = toStockholmTodayISO();
  if (payload.updatedAt.slice(0, 10) !== todayISO) return true;
  if (requireSameDay) {
    // Strictly ensure no already-released titles remain cached in Upcoming
    if (payload.movies.some((m) => Boolean(m.releaseDateISO && m.releaseDateISO <= todayISO))) {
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
    if (!parsed || !Array.isArray(parsed.movies) || parsed.movies.length === 0) return null;
    if (parsed.verifiedTheaterOnly === false) return null;
    const todayISO = toStockholmTodayISO();
    const cleaned = parsed.movies.filter(
      (m) => !m.isUpcoming && (!m.releaseDateISO || m.releaseDateISO <= todayISO),
    );
    if (cleaned.length === 0) return null;
    return {...parsed, movies: cleaned};
  } catch {
    return null;
  }
}

export function saveCachedLiveMovies(lang: ResolvedLanguage, payload: LiveMoviesPayload): void {
  if (!Array.isArray(payload.movies) || payload.movies.length === 0) return;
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
    const todayISO = toStockholmTodayISO();
    // Strictly require future releaseDateISO (> todayISO) so current titles never leak into Upcoming
    const futureMovies = parsed.movies.filter(
      (m) => Boolean(m.releaseDateISO && m.releaseDateISO > todayISO),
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
  try {
    purgeLegacyCatalogCaches();
    localStorage.setItem(`${UPCOMING_CACHE_PREFIX}${lang}`, JSON.stringify(payload));
  } catch {
    // Ignore quota errors gracefully
  }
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

interface BioSeScanSnapshot {
  fetchedAt: number;
  todayISO: string;
  nowShowing: BioSeFilmItem[];
  earlyPresales: BioSeFilmItem[];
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

// Layer 1 Source Check (Direct Filmstaden probe — succeeds on residential IPs when Cloudflare permits)
async function tryFetchFilmstadenDirectOnDevice(
  mode: 'now_showing' | 'upcoming',
  lang: ResolvedLanguage,
  todayISO: string,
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
        },
        3000,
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
      const seen = new Set<string>();
      for (const entry of rawList) {
        const rawTitle = String(entry.title || entry.name || '').trim();
        if (!rawTitle) continue;
        const cleanTitle = cleanDisplayTitle(rawTitle);
        const normKey = normalizeTheaterTitle(cleanTitle);
        if (!normKey || seen.has(normKey)) continue;

        const releaseDateISO = extractIsoDateOnly(
          String(entry.releaseDate || entry.release_date || entry.premiereDate || ''),
        );
        if (mode === 'now_showing' && releaseDateISO && releaseDateISO > todayISO) continue;
        if (mode === 'upcoming' && (!releaseDateISO || releaseDateISO <= todayISO)) continue;

        seen.add(normKey);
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

        mapped.push({
          id: `fs:${String(entry.id || normKey)}`,
          provider: mode === 'upcoming' ? 'upcoming' : 'filmstaden',
          title: cleanTitle,
          originalTitle: String(entry.originalTitle || cleanTitle).trim(),
          synopsis: decodeHtmlSynopsis(String(entry.synopsis || entry.description || '')),
          runtimeMinutes: rawRuntime > 20 && rawRuntime < 400 ? Math.round(rawRuntime) : null,
          genre: normalizeSwedishGenre(genreRaw, lang),
          releaseYear: releaseDateISO ? Number(releaseDateISO.slice(0, 4)) : null,
          releaseDateISO: mode === 'upcoming' ? releaseDateISO : undefined,
          isUpcoming: mode === 'upcoming',
          director: entry.director ? String(entry.director).trim() : null,
          posterUrl: sanitizeDirectPosterUrl(posterCandidate),
          officialSearchUrl: `https://www.filmstaden.se/sok/?q=${encodeURIComponent(cleanTitle)}`,
          previewVideoUrl: null,
          youtubeKey: ytKey,
          hasTrailer: Boolean(ytKey),
          verifiedTheaterOnly: true,
        });
      }
      if (mapped.length >= 5) {
        return mapped;
      }
    } catch {
      // Fall through cleanly to verified Swedish cinema showtime feeds
    }
  }
  return null;
}

// Layer 1 Source Check (Verified live Swedish cinema screenings via bio.se across 12 cities × 3 days)
async function scanSwedishActiveTheaterScreeningsOnDevice(
  todayISO: string,
  forceRefresh = false,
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
  const jobs: {lat: number; lon: number; date?: string}[] = [];
  for (const hub of SWEDISH_CINEMA_SCAN_HUBS) {
    jobs.push({lat: hub.lat, lon: hub.lon});
    jobs.push({lat: hub.lat, lon: hub.lon, date: dates[1]});
    jobs.push({lat: hub.lat, lon: hub.lon, date: dates[2]});
  }

  const byNormTitle = new Map<string, BioSeFilmItem>();

  await runWithConcurrency(jobs, 8, async (job) => {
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
        const normKey = normalizeTheaterTitle(rawTitle);
        if (!normKey) continue;

        const existing = byNormTitle.get(normKey);
        if (!existing) {
          byNormTitle.set(normKey, item);
        } else {
          // Merge missing poster, synopsis, or release_date from another screening variant
          if (!existing.poster_url && item.poster_url) existing.poster_url = item.poster_url;
          if (!existing.synopsis && item.synopsis) existing.synopsis = item.synopsis;
          if (!existing.release_date && item.release_date) existing.release_date = item.release_date;
          if (!existing.genre && item.genre) existing.genre = item.genre;
        }
      }
    } catch {
      // Tolerate individual regional timeouts
    }
  });

  const nowShowing: BioSeFilmItem[] = [];
  const earlyPresales: BioSeFilmItem[] = [];
  const activeTitleKeys = new Set<string>();

  for (const [normKey, item] of byNormTitle.entries()) {
    const relISO = extractIsoDateOnly(item.release_date);
    if (relISO && relISO > todayISO) {
      // Strictly separate early pre-release screenings into Upcoming
      earlyPresales.push(item);
    } else {
      nowShowing.push(item);
      activeTitleKeys.add(normKey);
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

function mapBioSeItemToLiveMovie(
  item: BioSeFilmItem,
  lang: ResolvedLanguage,
  isUpcoming: boolean,
  source: 'filmstaden' | 'swedish_cinemas',
): LiveMovie {
  const cleanTitle = cleanDisplayTitle(item.title || '');
  const releaseDateISO = extractIsoDateOnly(item.release_date);
  const year = releaseDateISO ? Number(releaseDateISO.slice(0, 4)) : null;
  const rawRuntime = Number(item.runtime ?? item.length ?? 0);
  const genreRaw = item.genre || (Array.isArray(item.genres) ? item.genres[0] : '') || '';
  const youtubeKey = extractYoutubeKeyFromAny(item.youtube_trailer_id || item.trailer_url);

  return {
    id: `${isUpcoming ? 'upcoming' : 'se'}:${item.id ?? normalizeTheaterTitle(cleanTitle).replace(/\s+/g, '-')}`,
    provider: isUpcoming ? 'upcoming' : source,
    title: cleanTitle,
    originalTitle: (item.original_title || cleanTitle).trim(),
    synopsis: decodeHtmlSynopsis(item.synopsis || item.short_description),
    runtimeMinutes: rawRuntime > 20 && rawRuntime < 400 ? Math.round(rawRuntime) : null,
    genre: normalizeSwedishGenre(genreRaw, lang),
    releaseYear: year && !Number.isNaN(year) ? year : null,
    releaseDateISO: isUpcoming ? releaseDateISO || undefined : undefined,
    isUpcoming,
    director: item.director?.trim() || null,
    posterUrl: sanitizeDirectPosterUrl(item.poster_url || item.poster),
    officialSearchUrl: `https://www.filmstaden.se/sok/?q=${encodeURIComponent(cleanTitle)}`,
    previewVideoUrl: null,
    youtubeKey,
    hasTrailer: Boolean(youtubeKey),
    verifiedTheaterOnly: true,
  };
}

// 100% self-contained on-device Swedish Theater-Only Now Showing fetch + live IMDb ratings & trailers
async function fetchDirectSwedenMovies(
  lang: ResolvedLanguage,
  forceRefresh = false,
): Promise<LiveMoviesPayload> {
  const todayISO = toStockholmTodayISO();

  // Layer 1a: Try official Filmstaden direct feed first
  const directFs = await tryFetchFilmstadenDirectOnDevice('now_showing', lang, todayISO);
  if (directFs && directFs.length > 0) {
    const withRatings = await enrichOnDeviceMoviesWithRatings(directFs, 20);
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

  // Layer 1b: Verified live Swedish cinema screenings via bio.se (all active theater films, zero cap)
  const scan = await scanSwedishActiveTheaterScreeningsOnDevice(todayISO, forceRefresh);
  if (scan.nowShowing.length === 0) {
    throw new Error('DIRECT_SWEDISH_THEATERS_EMPTY');
  }

  const currentYear = Number(todayISO.slice(0, 4));
  const sortedItems = [...scan.nowShowing].sort((a, b) => {
    const aRel = extractIsoDateOnly(a.release_date) || '';
    const bRel = extractIsoDateOnly(b.release_date) || '';
    const aYear = aRel ? Number(aRel.slice(0, 4)) : 0;
    const bYear = bRel ? Number(bRel.slice(0, 4)) : 0;
    const aCurrent = aYear >= currentYear - 1 ? 0 : 1;
    const bCurrent = bYear >= currentYear - 1 ? 0 : 1;
    if (aCurrent !== bCurrent) return aCurrent - bCurrent;
    if (aRel && bRel && aRel !== bRel) return bRel.localeCompare(aRel);
    return cleanDisplayTitle(a.title || '').localeCompare(cleanDisplayTitle(b.title || ''));
  });

  const baseMovies = sortedItems.map((item) =>
    mapBioSeItemToLiveMovie(item, lang, false, 'swedish_cinemas'),
  );

  // Pre-enrich top 18 with live IMDb ratings + official YouTube trailers on-device
  const rated = await enrichOnDeviceMoviesWithRatings(baseMovies, 18);
  const trailerIds = await runWithConcurrency(rated.slice(0, 18), 4, async (movie) => {
    if (movie.youtubeKey) return movie.youtubeKey;
    return fetchOnDeviceYoutubeTrailer(
      movie.originalTitle || movie.title,
      movie.releaseYear,
      null,
      movie.director,
    );
  });

  const enriched = rated.map((m, idx) => {
    const yt = idx < trailerIds.length ? trailerIds[idx] : m.youtubeKey;
    return {
      ...m,
      youtubeKey: yt || null,
      hasTrailer: Boolean(yt || m.previewVideoUrl),
    };
  });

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

// 100% self-contained on-device Swedish Theater-Only Upcoming Premieres fetch (full catalog, zero cap)
async function fetchDirectUpcomingMovies(
  lang: ResolvedLanguage,
  forceRefresh = false,
): Promise<LiveMoviesPayload> {
  const todayISO = toStockholmTodayISO();

  const [directFs, scan] = await Promise.all([
    tryFetchFilmstadenDirectOnDevice('upcoming', lang, todayISO),
    scanSwedishActiveTheaterScreeningsOnDevice(todayISO, forceRefresh).catch(() => null),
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

  const mergedByKey = new Map<string, BioSeFilmItem>();
  for (const item of [...(scan?.earlyPresales || []), ...comingSoonRaw]) {
    const rawTitle = (item.title || '').trim();
    if (!rawTitle || isLikelyStreamingOnlyFilm(item)) continue;
    const relISO = extractIsoDateOnly(item.release_date);
    if (!relISO || relISO <= todayISO) continue;
    const normKey = normalizeTheaterTitle(rawTitle);
    if (!normKey || activeKeys.has(normKey)) continue;
    if (!mergedByKey.has(normKey)) {
      mergedByKey.set(normKey, item);
    }
  }

  const baseUpcoming = Array.from(mergedByKey.values())
    .map((item) => mapBioSeItemToLiveMovie(item, lang, true, 'swedish_cinemas'))
    .sort((a, b) => (a.releaseDateISO || '').localeCompare(b.releaseDateISO || ''));

  // Pre-enrich first 24 upcoming premieres with live IMDb ratings, portrait posters (if missing), and YouTube trailers
  const mediaList = await runWithConcurrency(baseUpcoming.slice(0, 24), 5, async (movie) => {
    return enrichOnDeviceUpcomingFilm(
      {title: movie.originalTitle || movie.title, studio: null, director: movie.director},
      movie.releaseYear,
      movie.posterUrl,
    );
  });

  const movies = baseUpcoming.map((movie, idx) => {
    if (idx >= mediaList.length) return movie;
    const media = mediaList[idx];
    const yt = movie.youtubeKey || media?.youtubeKey || null;
    const preview = movie.previewVideoUrl || media?.previewVideoUrl || null;
    return {
      ...movie,
      posterUrl: movie.posterUrl || media?.posterUrl || null,
      youtubeKey: yt,
      previewVideoUrl: preview,
      hasTrailer: Boolean(yt || preview),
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
  const seenKeys = new Set<string>();
  const matches: LiveMovie[] = [];

  // Search cached live Swedish theater catalogs first
  const cachedLive = loadCachedLiveMovies(lang)?.movies || [];
  const cachedUpcoming = loadCachedUpcomingMovies(lang)?.movies || [];
  for (const m of [...cachedLive, ...cachedUpcoming]) {
    const hay = `${m.title} ${m.originalTitle} ${m.genre} ${m.director || ''}`.toLowerCase();
    if (!hay.includes(lowerQ)) continue;
    const key = normalizeTheaterTitle(m.title);
    if (key && !seenKeys.has(key)) {
      seenKeys.add(key);
      matches.push(m);
    }
  }

  // Also query live Swedish cinema search endpoint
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
        const key = normalizeTheaterTitle(rawTitle);
        if (!key || seenKeys.has(key)) continue;
        seenKeys.add(key);
        const relISO = extractIsoDateOnly(item.release_date);
        const isUpcoming = Boolean(relISO && relISO > todayISO);
        matches.push(mapBioSeItemToLiveMovie(item, lang, isUpcoming, 'swedish_cinemas'));
      }
    }
  } catch (err) {
    if (signal?.aborted) throw err;
  }

  const enriched = await enrichOnDeviceMoviesWithRatings(matches.slice(0, 24), 12, signal);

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
): Promise<LiveMoviesPayload> {
  if (hasServerApi()) {
    const query = new URLSearchParams({lang, v: '5'});
    if (forceRefresh) query.set('refresh', '1');
    try {
      const res = await fetchApiResponse(`/api/movies?${query.toString()}`, {
        cache: 'no-store',
      });
      const contentType = res.headers.get('content-type') || '';
      if (res.ok && contentType.includes('application/json')) {
        const data = (await res.json()) as LiveMoviesPayload;
        if (Array.isArray(data.movies) && data.movies.length > 0) {
          if (!data.isFallback) {
            saveCachedLiveMovies(lang, data);
          }
          return data;
        }
      }
    } catch {
      // Fall through to on-device Swedish theater Source Check
    }
  }

  try {
    const direct = await fetchDirectSwedenMovies(lang, forceRefresh);
    saveCachedLiveMovies(lang, direct);
    return direct;
  } catch (err) {
    // Layer 2 Sync Fallback: return last verified live snapshot marked as fallback
    const cached = loadCachedLiveMovies(lang);
    if (cached && cached.movies.length > 0) {
      return {...cached, isFallback: true};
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
          return data;
        }
      }
    } catch (err) {
      if (signal?.aborted) throw err;
      // Fall through to on-device Swedish cinema search
    }
  }

  return searchDirectSwedenMovies(trimmed, lang, signal);
}

export async function fetchUpcomingMovies(
  lang: ResolvedLanguage,
  forceRefresh = false,
): Promise<LiveMoviesPayload> {
  if (hasServerApi()) {
    const query = new URLSearchParams({lang, v: '7'});
    if (forceRefresh) query.set('refresh', '1');
    try {
      const res = await fetchApiResponse(`/api/movies/upcoming?${query.toString()}`, {
        cache: 'no-store',
      });
      const contentType = res.headers.get('content-type') || '';
      if (res.ok && contentType.includes('application/json')) {
        const data = (await res.json()) as LiveMoviesPayload;
        if (Array.isArray(data.movies) && data.movies.length > 0) {
          if (!data.isFallback) {
            saveCachedUpcomingMovies(lang, data);
          }
          return data;
        }
      }
    } catch {
      // Fall through to on-device Swedish theater Source Check
    }
  }

  try {
    const direct = await fetchDirectUpcomingMovies(lang, forceRefresh);
    saveCachedUpcomingMovies(lang, direct);
    return direct;
  } catch (err) {
    // Layer 2 Sync Fallback: return last verified live snapshot marked as fallback
    const cached = loadCachedUpcomingMovies(lang);
    if (cached && cached.movies.length > 0) {
      return {...cached, isFallback: true};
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
