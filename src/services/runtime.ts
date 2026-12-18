// Unified runtime environment, direct CapacitorHttp native bridge, and older-phone compatibility profiler

const PRIVATE_PREVIEW_HOST_RE = /^ais-(pre|dev)-[a-z0-9-]+\.run\.app$/i;

function sanitizeBackendOrigin(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    // Never route standalone Android APKs to auth-gated AI Studio preview URLs (they return 404 externally)
    if (PRIVATE_PREVIEW_HOST_RE.test(u.hostname)) return null;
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

export const LIVE_BACKEND_ORIGIN: string | null = sanitizeBackendOrigin(ENV_API_BASE_URL);

interface CapacitorHttpRequestOptions {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  data?: unknown;
  connectTimeout?: number;
  readTimeout?: number;
}

interface CapacitorHttpNativeResponse {
  status?: number;
  headers?: Record<string, unknown>;
  data?: unknown;
  url?: string;
}

interface CapacitorWindow extends Window {
  FilmstadenAndroidBridge?: unknown;
  Capacitor?: {
    isNativePlatform?: () => boolean;
    getPlatform?: () => string;
    nativePromise?: (
      pluginName: string,
      methodName: string,
      options: CapacitorHttpRequestOptions,
    ) => Promise<CapacitorHttpNativeResponse>;
    Plugins?: {
      CapacitorHttp?: {
        request?: (options: CapacitorHttpRequestOptions) => Promise<CapacitorHttpNativeResponse>;
      };
    };
  };
}

export function isNativeAndroidApp(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as CapacitorWindow;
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
 * Returns true when an Express /api/* backend is available:
 * - On Web (dev or hosted deployment): always true (relative /api/* routes)
 * - Inside standalone Android APK: false by default (100% self-contained via native CapacitorHttp),
 *   unless explicitly built with a public non-preview VITE_API_BASE_URL.
 */
export function hasServerApi(): boolean {
  if (isNativeAndroidApp()) {
    return Boolean(LIVE_BACKEND_ORIGIN);
  }
  return true;
}

/**
 * Resolves an /api/* path or returns null in self-contained native Android mode.
 */
export function buildApiUrl(apiPath: string): string | null {
  const normalized = apiPath.startsWith('/') ? apiPath : `/${apiPath}`;
  if (isNativeAndroidApp()) {
    return LIVE_BACKEND_ORIGIN ? `${LIVE_BACKEND_ORIGIN}${normalized}` : null;
  }
  return normalized;
}

export interface ApiFetchOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  cache?: RequestCache;
}

function createAbortError(message = 'Aborted'): Error {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

function normalizeHeadersRecord(headersInit?: HeadersInit): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headersInit) return out;
  if (headersInit instanceof Headers) {
    headersInit.forEach((value, key) => {
      if (key) out[key] = value;
    });
    return out;
  }
  if (Array.isArray(headersInit)) {
    for (const pair of headersInit) {
      if (Array.isArray(pair) && pair[0]) {
        out[String(pair[0])] = String(pair[1] ?? '');
      }
    }
    return out;
  }
  for (const [key, value] of Object.entries(headersInit)) {
    if (key && value !== undefined && value !== null) {
      out[key] = String(value);
    }
  }
  return out;
}

function sanitizeResponseHeaders(raw?: Record<string, unknown>): Headers {
  const headers = new Headers();
  if (!raw || typeof raw !== 'object') return headers;
  for (const [key, val] of Object.entries(raw)) {
    if (!key || !/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(key)) continue;
    if (val === undefined || val === null) continue;
    const strVal = Array.isArray(val) ? val.join(', ') : String(val);
    // Strip characters outside ISO-8859-1 that would make Headers.set throw in Chromium WebView
    const safeVal = strVal.replace(/[^\x20-\x7E\xA0-\xFF]/g, '').trim();
    try {
      headers.set(key, safeVal);
    } catch {
      // Skip invalid header entries
    }
  }
  return headers;
}

async function performDirectCapacitorHttp(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response | null> {
  if (typeof window === 'undefined') return null;
  const win = window as CapacitorWindow;
  const cap = win.Capacitor;
  if (!cap) return null;

  const pluginReq = cap.Plugins?.CapacitorHttp?.request;
  const nativePromise = typeof cap.nativePromise === 'function' ? cap.nativePromise.bind(cap) : null;
  if (typeof pluginReq !== 'function' && !nativePromise) {
    return null;
  }

  const method = (init.method || 'GET').toUpperCase();
  const headers = normalizeHeadersRecord(init.headers);
  const contentType = headers['Content-Type'] || headers['content-type'] || '';

  let data: unknown = undefined;
  if (init.body !== undefined && init.body !== null) {
    if (typeof init.body === 'string' && contentType.toLowerCase().includes('application/json')) {
      try {
        data = JSON.parse(init.body);
      } catch {
        data = init.body;
      }
    } else {
      data = init.body;
    }
  }

  const reqPayload: CapacitorHttpRequestOptions = {
    url,
    method,
    headers,
    connectTimeout: timeoutMs,
    readTimeout: timeoutMs,
  };
  if (data !== undefined) {
    reqPayload.data = data;
  }

  const nativeRes =
    typeof pluginReq === 'function'
      ? await pluginReq(reqPayload)
      : await nativePromise!('CapacitorHttp', 'request', reqPayload);

  const rawStatus = typeof nativeRes?.status === 'number' ? nativeRes.status : 0;
  if (rawStatus < 100 || rawStatus > 599) {
    throw new Error(`NATIVE_HTTP_STATUS_${rawStatus}`);
  }

  const responseHeaders = sanitizeResponseHeaders(nativeRes.headers);
  const rawData = nativeRes.data;
  const isNoBodyStatus = rawStatus === 204 || rawStatus === 205 || rawStatus === 304;
  const bodyText =
    isNoBodyStatus || rawData === undefined || rawData === null
      ? null
      : typeof rawData === 'string'
        ? rawData
        : JSON.stringify(rawData);

  return new Response(bodyText, {
    status: rawStatus,
    headers: responseHeaders,
  });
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

/**
 * CapacitorHttp-safe fetch wrapper:
 * - On native Android, invokes Capacitor's native CapacitorHttp.request plugin directly for BOTH
 *   GET and POST so User-Agent, Cookie, and JSON payloads execute natively in Java HttpURLConnection
 *   with zero CORS restrictions, zero WebView header stripping, and zero Service Worker interception.
 * - Falls back cleanly to Promise.race fetch if CapacitorHttp plugin is unavailable.
 * - On Web / Node, delegates to standard AbortController timeout fetch.
 */
export async function fetchNativeSafe(
  url: string,
  init: RequestInit = {},
  timeoutMs = 7000,
): Promise<Response> {
  if (!isNativeAndroidApp()) {
    return fetchWithTimeout(url, init, timeoutMs);
  }

  const {signal: externalSignal, ...nativeInit} = init;
  if (externalSignal?.aborted) {
    throw createAbortError();
  }

  let timer: ReturnType<typeof setTimeout> | null = null;
  let onAbort: (() => void) | null = null;

  const guardPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(createAbortError('Request timed out'));
    }, timeoutMs);

    if (externalSignal) {
      onAbort = () => reject(createAbortError());
      externalSignal.addEventListener('abort', onAbort, {once: true});
    }
  });

  const executeRequest = async (): Promise<Response> => {
    try {
      const directNative = await performDirectCapacitorHttp(url, nativeInit, timeoutMs);
      if (directNative) return directNative;
    } catch {
      // Fall back to standard WebView fetch if direct native plugin call fails
    }
    return fetch(url, nativeInit);
  };

  try {
    return await Promise.race([executeRequest(), guardPromise]);
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
    if (externalSignal && onAbort) {
      externalSignal.removeEventListener('abort', onAbort);
    }
  }
}

export async function fetchApiResponse(
  apiPath: string,
  options: ApiFetchOptions = {},
): Promise<Response> {
  const url = buildApiUrl(apiPath);
  if (!url) {
    throw new Error('NO_SERVER_API');
  }
  const timeoutMs = options.timeoutMs ?? (isNativeAndroidApp() ? 6500 : 12000);
  return fetchNativeSafe(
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
