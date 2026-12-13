import type {LiveMovie, ResolvedLanguage} from '../types/cinema';

const MOVIES_CACHE_PREFIX = 'fslite_live_movies_v1_';
const YOUTUBE_KEY_RE = /^[A-Za-z0-9_-]{11}$/;
const ALLOWED_POSTER_HOST_RE = /^is[1-5]-ssl\.mzstatic\.com$/i;
const ALLOWED_VIDEO_HOST_RE =
  /^(video-ssl\.itunes\.apple\.com|mvod\.itunes\.apple\.com|audio-ssl\.itunes\.apple\.com)$/i;

export interface LiveMoviesPayload {
  provider: 'apple';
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
    if (u.protocol !== 'https:' || !ALLOWED_POSTER_HOST_RE.test(u.hostname)) return null;
    return u.toString();
  } catch {
    return null;
  }
}

function sanitizeDirectVideoUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || !ALLOWED_VIDEO_HOST_RE.test(u.hostname)) return null;
    return u.toString();
  } catch {
    return null;
  }
}

export function buildPrivacyYoutubeEmbedUrl(
  youtubeKey: string,
  options: {autoplay: boolean; muted: boolean},
): string | null {
  if (!isValidYoutubeKey(youtubeKey)) return null;
  const params = new URLSearchParams({
    rel: '0',
    modestbranding: '1',
    playsinline: '1',
    autoplay: options.autoplay ? '1' : '0',
    mute: options.muted ? '1' : '0',
  });
  return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(youtubeKey.trim())}?${params.toString()}`;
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
    localStorage.setItem(`${MOVIES_CACHE_PREFIX}${lang}`, JSON.stringify(payload));
  } catch {
    // Ignore quota errors gracefully
  }
}

export function clearCachedLiveMovies(): void {
  localStorage.removeItem(`${MOVIES_CACHE_PREFIX}sv`);
  localStorage.removeItem(`${MOVIES_CACHE_PREFIX}en`);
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
  artworkUrl100?: string;
  previewUrl?: string;
}

// Direct public Sweden catalog fallback for standalone packaged Android APK (no local Node server)
async function fetchDirectSwedenMovies(lang: ResolvedLanguage): Promise<LiveMoviesPayload> {
  const res = await fetch('https://itunes.apple.com/se/rss/topmovies/limit=40/json', {
    headers: {Accept: 'application/json'},
  });
  if (!res.ok) throw new Error(`DIRECT_HTTP_${res.status}`);
  const data = (await res.json()) as {feed?: {entry?: AppleRssEntry[]}};
  const entries = Array.isArray(data.feed?.entry) ? data.feed.entry : [];

  const movies: LiveMovie[] = [];
  for (const entry of entries.slice(0, 18)) {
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

  return {
    provider: 'apple',
    updatedAt: new Date().toISOString(),
    movies,
  };
}

async function searchDirectSwedenMovies(
  queryText: string,
  lang: ResolvedLanguage,
  signal?: AbortSignal,
): Promise<LiveMoviesPayload> {
  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(queryText)}&country=se&limit=40`;
  const res = await fetch(url, {headers: {Accept: 'application/json'}, signal});
  if (!res.ok) throw new Error(`DIRECT_SEARCH_HTTP_${res.status}`);
  const data = (await res.json()) as {results?: ItunesSearchItem[]};
  const items = Array.isArray(data.results) ? data.results : [];
  const lowerQ = queryText.toLowerCase();
  const seen = new Set<number>();
  const movies: LiveMovie[] = [];

  for (const item of items) {
    if (item.kind !== 'feature-movie' || !item.trackId || !item.trackName || seen.has(item.trackId)) {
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

  return {
    provider: 'apple',
    updatedAt: new Date().toISOString(),
    movies: movies.slice(0, 24),
  };
}

export async function fetchLiveMovies(
  lang: ResolvedLanguage,
  forceRefresh = false,
): Promise<LiveMoviesPayload> {
  const query = new URLSearchParams({lang});
  if (forceRefresh) query.set('refresh', '1');
  try {
    const res = await fetch(`/api/movies?${query.toString()}`, {
      headers: {Accept: 'application/json'},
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
    // Fall through to direct public Sweden catalog for standalone APK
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

  try {
    const params = new URLSearchParams({q: trimmed, lang});
    const res = await fetch(`/api/movies/search?${params.toString()}`, {
      headers: {Accept: 'application/json'},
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
    // Fall through to direct public Sweden search for standalone APK
  }

  return searchDirectSwedenMovies(trimmed, lang, signal);
}
