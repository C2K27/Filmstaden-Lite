import type {MouseEvent} from 'react';
import type {ResolvedLanguage} from '../types/cinema';
import {fetchApiResponse, fetchNativeSafe, hasServerApi} from './runtime';

const REPO_SLUG_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const ENV_GITHUB_REPO =
  typeof import.meta !== 'undefined' &&
  typeof (import.meta as ImportMeta & {env?: Record<string, string | undefined>}).env
    ?.VITE_GITHUB_REPO === 'string'
    ? (import.meta as ImportMeta & {env?: Record<string, string | undefined>}).env!.VITE_GITHUB_REPO!.trim()
    : '';

export const APP_VERSION = '1.13.0';
export const GITHUB_REPO = REPO_SLUG_RE.test(ENV_GITHUB_REPO)
  ? ENV_GITHUB_REPO
  : 'C2K27/Filmstaden-Lite';
export const GITHUB_RELEASES_URL = `https://github.com/${GITHUB_REPO}/releases`;
export const GITHUB_LATEST_RELEASE_URL = `https://github.com/${GITHUB_REPO}/releases/latest`;
export const GITHUB_ACTIONS_URL = `https://github.com/${GITHUB_REPO}/actions`;
export const GITHUB_LATEST_APK_URL = `https://github.com/${GITHUB_REPO}/releases/latest/download/Filmstaden-Lite.apk`;
export const GITHUB_LATEST_SHA256_URL = `https://github.com/${GITHUB_REPO}/releases/latest/download/Filmstaden-Lite.apk.sha256`;
export const GITHUB_LATEST_IPA_URL = `https://github.com/${GITHUB_REPO}/releases/latest/download/Filmstaden-Lite.ipa`;
export const GITHUB_LATEST_IPA_SHA256_URL = `https://github.com/${GITHUB_REPO}/releases/latest/download/Filmstaden-Lite.ipa.sha256`;
export const GITHUB_LATEST_MANIFEST_URL = `https://github.com/${GITHUB_REPO}/releases/latest/download/update-manifest.json`;
const RELEASE_CLIENT_CACHE_KEY = 'fslite_android_release_v9';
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
const MIN_VALID_EPOCH_MS = Date.parse('2020-01-01T00:00:00Z');
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;

const ALLOWED_GITHUB_HOSTS = new Set<string>([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
]);

interface AndroidDownloadBridge {
  openExternalDownload?: (url: string) => boolean;
}

function isValidReleaseTimestamp(iso?: string | null): boolean {
  if (!iso || typeof iso !== 'string') return false;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return false;
  return ms >= MIN_VALID_EPOCH_MS && ms <= Date.now() + MAX_FUTURE_SKEW_MS;
}

function purgeLegacyReleaseCaches(): void {
  try {
    for (const key of LEGACY_RELEASE_CACHE_KEYS) {
      localStorage.removeItem(key);
    }
  } catch {

  }
}

export function openApkDownloadUrl(rawUrl: string): boolean {
  const safeUrl = sanitizeGithubUrl(rawUrl);
  if (!safeUrl || typeof window === 'undefined') {
    return false;
  }
  const bridge = (window as Window & {FilmstadenAndroidBridge?: AndroidDownloadBridge})
    .FilmstadenAndroidBridge;
  if (bridge && typeof bridge.openExternalDownload === 'function') {
    try {
      return Boolean(bridge.openExternalDownload(safeUrl));
    } catch {
      return false;
    }
  }
  return false;
}

export function handleApkDownloadClick(
  event: MouseEvent<HTMLAnchorElement>,
  rawUrl: string,
): void {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  ) {
    return;
  }
  if (openApkDownloadUrl(rawUrl)) {
    event.preventDefault();
  }
}

export interface ReleaseAsset {
  id: number;
  name: string;
  sizeBytes: number;
  downloadCount: number;
  updatedAt: string;
  contentType: string;
  downloadUrl: string;
  isApk: boolean;
  isIpa?: boolean;
}

export interface ReleaseInfo {
  tagName: string;
  name: string;
  publishedAt: string;
  prerelease: boolean;
  htmlUrl: string;
  body: string;
  assets: ReleaseAsset[];
}

export interface LatestReleaseResponse {
  status: 'ok' | 'no_releases';
  appVersion?: string;
  repo: string;
  releasesUrl: string;
  actionsUrl: string;
  latestApkUrl?: string;
  latestIpaUrl?: string;
  checkedAt: string;
  release: ReleaseInfo | null;
}

export interface LiveUpdateManifest {
  version: string;
  sha256: string;
  bundleUrl: string;
  apkUrl: string;
  builtAt: string;
}

export function loadCachedAndroidRelease(): LatestReleaseResponse | null {
  try {
    purgeLegacyReleaseCaches();
    const raw = localStorage.getItem(RELEASE_CLIENT_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LatestReleaseResponse;
    if (
      !parsed ||
      parsed.status !== 'ok' ||
      parsed.repo !== GITHUB_REPO ||
      !parsed.release ||
      !isValidReleaseTimestamp(parsed.checkedAt)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function saveCachedAndroidRelease(payload: LatestReleaseResponse): void {
  if (payload.status !== 'ok' || !payload.release) return;
  if (!isValidReleaseTimestamp(payload.checkedAt)) return;
  try {
    purgeLegacyReleaseCaches();
    localStorage.setItem(RELEASE_CLIENT_CACHE_KEY, JSON.stringify(payload));
  } catch {

  }
}

function sanitizeGithubUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || !ALLOWED_GITHUB_HOSTS.has(u.hostname.toLowerCase())) return null;
    if (u.username || u.password) return null;
    return u.toString();
  } catch {
    return null;
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(1)} MB`;
}

export function formatReleaseDate(iso: string, lang: ResolvedLanguage): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(lang === 'sv' ? 'sv-SE' : 'en-GB', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(date);
}

export function extractReleaseSemver(release?: ReleaseInfo | null): string | null {
  if (!release) return null;
  const sources = [release.name, release.tagName, release.body];
  for (const src of sources) {
    if (!src) continue;
    const match = src.match(/\bv?(\d+\.\d+\.\d+)\b/);
    if (match) return match[1];
  }
  return null;
}

export function compareSemver(a: string, b: string): number {
  const pa = a.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va < vb) return -1;
    if (va > vb) return 1;
  }
  return 0;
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
  assets?: {
    id?: number;
    name?: string;
    size?: number;
    download_count?: number;
    updated_at?: string;
    content_type?: string;
    browser_download_url?: string;
  }[];
}

function mapRawRelease(raw: RawGithubRelease): ReleaseInfo | null {
  const tagName = (raw.tag_name || '').trim();
  if (!tagName) return null;
  const htmlUrl = sanitizeGithubUrl(raw.html_url) || GITHUB_RELEASES_URL;
  const rawAssets = Array.isArray(raw.assets) ? raw.assets : [];
  const assets: ReleaseAsset[] = [];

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
      Number(Boolean(b.isApk || b.isIpa)) - Number(Boolean(a.isApk || a.isIpa)) ||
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

async function fetchDirectGithubRelease(): Promise<LatestReleaseResponse> {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': `FilmstadenLite/${APP_VERSION}`,
  };
  let raw: RawGithubRelease | null = null;

  const latestRes = await fetchNativeSafe(
    `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`,
    {headers},
    7500,
  );

  if (latestRes.ok) {
    raw = (await latestRes.json()) as RawGithubRelease;
  } else if (latestRes.status === 404) {
    const listRes = await fetchNativeSafe(
      `https://api.github.com/repos/${GITHUB_REPO}/releases?per_page=3`,
      {headers},
      7500,
    );
    if (listRes.ok) {
      const list = (await listRes.json()) as RawGithubRelease[];
      if (Array.isArray(list)) {
        raw = list.find((item) => !item.draft) || null;
      }
    } else if (listRes.status !== 404) {
      throw new Error(`GITHUB_HTTP_${listRes.status}`);
    }
  } else {
    throw new Error(`GITHUB_HTTP_${latestRes.status}`);
  }

  const mapped = raw ? mapRawRelease(raw) : null;
  const payload: LatestReleaseResponse = {
    status: mapped ? 'ok' : 'no_releases',
    appVersion: APP_VERSION,
    repo: GITHUB_REPO,
    releasesUrl: GITHUB_RELEASES_URL,
    actionsUrl: GITHUB_ACTIONS_URL,
    latestApkUrl: GITHUB_LATEST_APK_URL,
    latestIpaUrl: GITHUB_LATEST_IPA_URL,
    checkedAt: new Date().toISOString(),
    release: mapped,
  };
  saveCachedAndroidRelease(payload);
  return payload;
}

export async function fetchLatestAndroidRelease(
  forceRefresh = false,
): Promise<LatestReleaseResponse> {
  if (hasServerApi()) {
    const params = new URLSearchParams({v: APP_VERSION});
    if (forceRefresh) {
      params.set('refresh', '1');
    }
    try {
      const res = await fetchApiResponse(`/api/releases/latest?${params.toString()}`, {
        cache: forceRefresh ? 'no-store' : 'default',
      });
      const contentType = res.headers.get('content-type') || '';
      if (res.ok && contentType.includes('application/json')) {
        const data = (await res.json()) as LatestReleaseResponse;
        if (data && (data.status === 'ok' || data.status === 'no_releases')) {
          const normalized: LatestReleaseResponse = {
            ...data,
            appVersion: data.appVersion || APP_VERSION,
            latestApkUrl: data.latestApkUrl || GITHUB_LATEST_APK_URL,
            latestIpaUrl: data.latestIpaUrl || GITHUB_LATEST_IPA_URL,
            checkedAt: isValidReleaseTimestamp(data.checkedAt)
              ? data.checkedAt
              : new Date().toISOString(),
          };
          saveCachedAndroidRelease(normalized);
          return normalized;
        }
      }
    } catch {

    }
  }

  return fetchDirectGithubRelease();
}

function validateUpdateManifest(raw: unknown): LiveUpdateManifest | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const version =
    typeof obj.version === 'string' && /^\d+\.\d+\.\d+$/.test(obj.version.trim())
      ? obj.version.trim()
      : null;
  const sha256 =
    typeof obj.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(obj.sha256.trim())
      ? obj.sha256.trim().toLowerCase()
      : null;
  const bundleUrl = sanitizeGithubUrl(typeof obj.bundleUrl === 'string' ? obj.bundleUrl : null);
  const apkUrl =
    sanitizeGithubUrl(typeof obj.apkUrl === 'string' ? obj.apkUrl : null) || GITHUB_LATEST_APK_URL;
  if (!version || !sha256 || !bundleUrl) return null;
  return {
    version,
    sha256,
    bundleUrl,
    apkUrl,
    builtAt: typeof obj.builtAt === 'string' ? obj.builtAt : '',
  };
}

export async function fetchLiveUpdateManifest(): Promise<LiveUpdateManifest | null> {
  if (hasServerApi()) {
    try {
      const res = await fetchApiResponse('/api/updates/manifest', {cache: 'no-store'});
      const contentType = res.headers.get('content-type') || '';
      if (res.ok && contentType.includes('application/json')) {
        const data = (await res.json()) as {status?: string; manifest?: unknown};
        const parsed = validateUpdateManifest(data?.manifest);
        if (parsed) return parsed;
      }
    } catch {

    }
  }

  try {
    const res = await fetchNativeSafe(
      `${GITHUB_LATEST_MANIFEST_URL}?t=${Date.now()}`,
      {
        headers: {
          Accept: 'application/json',
          'User-Agent': `FilmstadenLite/${APP_VERSION}`,
        },
      },
      7500,
    );
    if (!res.ok) return null;
    const raw = (await res.json()) as unknown;
    return validateUpdateManifest(raw);
  } catch {
    return null;
  }
}
