import type {LiveMovie, ResolvedLanguage} from '../types/cinema';

const MOVIES_CACHE_PREFIX = 'fslite_live_movies_v1_';
const YOUTUBE_KEY_RE = /^[A-Za-z0-9_-]{11}$/;

export interface LiveMoviesPayload {
  provider: 'tmdb' | 'apple';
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

export async function fetchLiveMovies(
  lang: ResolvedLanguage,
  forceRefresh = false,
): Promise<LiveMoviesPayload> {
  const query = new URLSearchParams({lang});
  if (forceRefresh) query.set('refresh', '1');
  const res = await fetch(`/api/movies?${query.toString()}`, {
    headers: {Accept: 'application/json'},
  });
  if (!res.ok) {
    throw new Error(`HTTP_${res.status}`);
  }
  const data = (await res.json()) as LiveMoviesPayload;
  if (!Array.isArray(data.movies)) {
    throw new Error('INVALID_MOVIES_PAYLOAD');
  }
  saveCachedLiveMovies(lang, data);
  return data;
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
  const params = new URLSearchParams({q: trimmed, lang});
  const res = await fetch(`/api/movies/search?${params.toString()}`, {
    headers: {Accept: 'application/json'},
    signal,
  });
  if (!res.ok) {
    throw new Error(`HTTP_${res.status}`);
  }
  const data = (await res.json()) as LiveMoviesPayload;
  if (!Array.isArray(data.movies)) {
    throw new Error('INVALID_SEARCH_PAYLOAD');
  }
  return data;
}

export async function fetchMovieTrailerKey(movieId: string): Promise<string | null> {
  const res = await fetch(`/api/movies/${encodeURIComponent(movieId)}/trailer`, {
    headers: {Accept: 'application/json'},
  });
  if (!res.ok) return null;
  const data = (await res.json()) as {youtubeKey?: string | null};
  return isValidYoutubeKey(data.youtubeKey) ? data.youtubeKey.trim() : null;
}
