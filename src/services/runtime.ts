// Unified runtime environment, live-backend API routing, and older-phone compatibility profiler

const DEFAULT_LIVE_BACKEND_URL =
  'https://ais-pre-5x6gdfpxrmttsoxdq4j2dm-137734356986.europe-west2.run.app';

function sanitizeBackendOrigin(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    return u.origin;
  } catch {
    return null;
  }
}

const ENV_API_BASE_URL =
  typeof import.meta !== 'undefined' &&
  typeof (import.meta as ImportMeta & {env?: Record<string, string | undefined>}).env
    ?.VITE_API_BASE_URL === 'string'
    ? (import.meta as ImportMeta & {env?: Record<string, string | undefined>}).env!
        .VITE_API_BASE_URL
    : '';

export const LIVE_BACKEND_ORIGIN =
  sanitizeBackendOrigin(ENV_API_BASE_URL) || DEFAULT_LIVE_BACKEND_URL;

export function isNativeAndroidApp(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as Window & {
    FilmstadenAndroidBridge?: unknown;
    Capacitor?: {isNativePlatform?: () => boolean; getPlatform?: () => string};
  };
  if (win.FilmstadenAndroidBridge) return true;
  try {
    if (typeof win.Capacitor?.isNativePlatform === 'function' && win.Capacitor.isNativePlatform()) {
      return true;
    }
  } catch {
    // Ignore
  }
  const proto = window.location?.protocol || '';
  const host = (window.location?.hostname || '').toLowerCase();
  const port = window.location?.port || '';
  if (proto === 'capacitor:' || proto === 'ionic:') return true;
  // Capacitor Android serves bundled dist assets at https://localhost (no port)
  if (proto === 'https:' && host === 'localhost' && !port) return true;
  return false;
}

/**
 * Resolves an /api/* path:
 * - On Web (dev or hosted Cloud Run): keeps relative `/api/...`
 * - Inside packaged Capacitor Android APK: routes to the live hosted backend
 *   so IMDb ratings, full film credits, and official upcoming trailers match 100%.
 */
export function buildApiUrl(apiPath: string): string {
  const normalized = apiPath.startsWith('/') ? apiPath : `/${apiPath}`;
  if (isNativeAndroidApp()) {
    return `${LIVE_BACKEND_ORIGIN}${normalized}`;
  }
  return normalized;
}

export interface ApiFetchOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  cache?: RequestCache;
}

/**
 * Android 8 / iOS 14 safe fetch with AbortController timeout (avoids AbortSignal.timeout).
 */
export async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 6500,
): Promise<Response> {
  const controller = new AbortController();
  const externalSignal = init.signal;

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, {once: true});
    }
  }

  const timer =
    typeof window !== 'undefined'
      ? window.setTimeout(() => controller.abort(), timeoutMs)
      : setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export async function fetchApiResponse(
  apiPath: string,
  options: ApiFetchOptions = {},
): Promise<Response> {
  const url = buildApiUrl(apiPath);
  const timeoutMs = options.timeoutMs ?? (isNativeAndroidApp() ? 6500 : 12000);
  return fetchWithTimeout(
    url,
    {
      headers: {Accept: 'application/json'},
      cache: options.cache,
      signal: options.signal,
    },
    timeoutMs,
  );
}

export interface DeviceProfile {
  isNativeAndroid: boolean;
  isLiteDevice: boolean;
  isLegacyWebView: boolean;
  prefersReducedMotion: boolean;
}

let cachedProfile: DeviceProfile | null = null;

export function detectDeviceProfile(): DeviceProfile {
  if (cachedProfile) return cachedProfile;
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {
      isNativeAndroid: false,
      isLiteDevice: false,
      isLegacyWebView: false,
      prefersReducedMotion: false,
    };
  }

  const ua = navigator.userAgent || '';
  const isNativeAndroid = isNativeAndroidApp();
  const isMobileUa = /android|iphone|ipad|ipod|mobile/i.test(ua);

  let prefersReducedMotion = false;
  try {
    prefersReducedMotion = Boolean(
      window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    );
  } catch {
    prefersReducedMotion = false;
  }

  // Detect older Android System WebView / Chrome (< 105) or older iOS (< 16)
  let isLegacyWebView = false;
  const chromeMatch = ua.match(/Chrome\/(\d+)/i);
  if (chromeMatch) {
    const major = Number.parseInt(chromeMatch[1], 10);
    if (Number.isFinite(major) && major > 0 && major < 105) {
      isLegacyWebView = true;
    }
  }
  const iosMatch = ua.match(/OS (\d+)_(\d+)/i);
  if (iosMatch && /iphone|ipad|ipod/i.test(ua)) {
    const major = Number.parseInt(iosMatch[1], 10);
    if (Number.isFinite(major) && major > 0 && major < 16) {
      isLegacyWebView = true;
    }
  }
  const androidVerMatch = ua.match(/Android\s+(\d+)(?:\.(\d+))?/i);
  if (androidVerMatch) {
    const major = Number.parseInt(androidVerMatch[1], 10);
    if (Number.isFinite(major) && major > 0 && major <= 10) {
      isLegacyWebView = true;
    }
  }

  // Detect budget / low-memory / low-core phones
  const navWithMem = navigator as Navigator & {deviceMemory?: number};
  const lowMemory =
    typeof navWithMem.deviceMemory === 'number' &&
    navWithMem.deviceMemory > 0 &&
    navWithMem.deviceMemory <= 3;
  const lowCores =
    isMobileUa &&
    typeof navigator.hardwareConcurrency === 'number' &&
    navigator.hardwareConcurrency > 0 &&
    navigator.hardwareConcurrency <= 4;

  const isLiteDevice = Boolean(prefersReducedMotion || isLegacyWebView || lowMemory || lowCores);

  cachedProfile = {
    isNativeAndroid,
    isLiteDevice,
    isLegacyWebView,
    prefersReducedMotion,
  };
  return cachedProfile;
}

export function applyDeviceCompatibilityClasses(): DeviceProfile {
  const profile = detectDeviceProfile();
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.classList.toggle('perf-lite', profile.isLiteDevice);
    if (profile.isNativeAndroid) {
      root.classList.add('is-native-android');
    }
  }
  return profile;
}

/**
 * Safari 14 / Android 8 safe MediaQueryList subscription.
 */
export function subscribeMediaQuery(
  media: MediaQueryList,
  listener: (event: MediaQueryListEvent) => void,
): () => void {
  if (typeof media.addEventListener === 'function') {
    media.addEventListener('change', listener);
    return () => media.removeEventListener('change', listener);
  }
  const legacy = media as MediaQueryList & {
    addListener?: (cb: (e: MediaQueryListEvent) => void) => void;
    removeListener?: (cb: (e: MediaQueryListEvent) => void) => void;
  };
  if (typeof legacy.addListener === 'function') {
    legacy.addListener(listener);
    return () => legacy.removeListener?.(listener);
  }
  return () => {};
}
