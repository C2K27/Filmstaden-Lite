import {useCallback, useEffect, useRef, useState} from 'react';
import {registerSW} from 'virtual:pwa-register';
import {
  APP_VERSION,
  compareSemver,
  extractReleaseSemver,
  fetchLatestAndroidRelease,
  fetchLiveUpdateManifest,
  GITHUB_LATEST_APK_URL,
  type LiveUpdateManifest,
  openApkDownloadUrl,
} from './releases';
import {isFdroidBuild, isNativeAndroidApp} from './runtime';

export type LiveUpdateStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'updating'
  | 'up_to_date'
  | 'error';

export type LiveUpdateSource = 'pwa' | 'ota' | 'apk' | null;

export interface LiveUpdaterState {
  status: LiveUpdateStatus;
  source: LiveUpdateSource;
  activeVersion: string;
  isRunningLiveBundle: boolean;
  availableVersion: string | null;
  dismissed: boolean;
  lastCheckedAt: string | null;
  errorMessage: string | null;
  checkForUpdates: (manual?: boolean) => Promise<boolean>;
  applyUpdate: () => Promise<void>;
  dismissBanner: () => void;
}

interface NativeLiveUpdateBridge {
  hasLiveUpdater?: () => boolean;
  getLiveBundleVersion?: () => string;
  markLiveBundleHealthy?: () => void;
  applyLiveBundleUpdate?: (bundleUrl: string, version: string, expectedSha256: string) => boolean;
}

const LIVE_UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000;

function getNativeLiveBridge(): NativeLiveUpdateBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = (window as Window & {FilmstadenAndroidBridge?: NativeLiveUpdateBridge})
    .FilmstadenAndroidBridge;
  return bridge || null;
}

function readActiveVersion(): {activeVersion: string; isRunningLiveBundle: boolean} {
  if (isFdroidBuild()) {
    return {activeVersion: APP_VERSION, isRunningLiveBundle: false};
  }
  const bridge = getNativeLiveBridge();
  if (bridge && typeof bridge.getLiveBundleVersion === 'function') {
    try {
      const liveVer = (bridge.getLiveBundleVersion() || '').trim();
      if (/^\d+\.\d+\.\d+$/.test(liveVer) && compareSemver(liveVer, APP_VERSION) > 0) {
        return {activeVersion: liveVer, isRunningLiveBundle: true};
      }
    } catch {
    }
  }
  return {activeVersion: APP_VERSION, isRunningLiveBundle: false};
}

export function useLiveUpdater(): LiveUpdaterState {
  const fdroid = isFdroidBuild();
  const initial = readActiveVersion();
  const [activeVersion] = useState(initial.activeVersion);
  const [isRunningLiveBundle] = useState(initial.isRunningLiveBundle);
  const [status, setStatus] = useState<LiveUpdateStatus>('idle');
  const [source, setSource] = useState<LiveUpdateSource>(null);
  const [availableVersion, setAvailableVersion] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [lastCheckedAt, setLastCheckedAt] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const pendingManifestRef = useRef<LiveUpdateManifest | null>(null);
  const pendingApkUrlRef = useRef<string | null>(null);
  const swUpdateFnRef = useRef<((reloadPage?: boolean) => Promise<void>) | null>(null);
  const swRegistrationRef = useRef<ServiceWorkerRegistration | null>(null);
  const checkingRef = useRef(false);

  useEffect(() => {
    if (fdroid) return;
    const bridge = getNativeLiveBridge();
    if (bridge && typeof bridge.markLiveBundleHealthy === 'function') {
      try {
        bridge.markLiveBundleHealthy();
      } catch {
      }
    }

    const onNativeStatus = (event: Event) => {
      const detail = (event as CustomEvent<{state?: string; error?: string}>).detail;
      if (!detail || !detail.state) return;
      if (detail.state === 'downloading' || detail.state === 'verifying' || detail.state === 'applying') {
        setStatus('updating');
        setErrorMessage(null);
      } else if (detail.state === 'error') {
        setStatus('error');
        setErrorMessage(detail.error || 'UPDATE_FAILED');
      }
    };

    window.addEventListener('fslite:live-update-status', onNativeStatus);
    return () => {
      window.removeEventListener('fslite:live-update-status', onNativeStatus);
    };
  }, [fdroid]);

  useEffect(() => {
    if (fdroid || isNativeAndroidApp()) return;
    try {
      const updateSW = registerSW({
        immediate: true,
        onNeedRefresh() {
          setSource('pwa');
          setStatus('available');
          setDismissed(false);
        },
        onRegisteredSW(_swUrl, registration) {
          if (registration) {
            swRegistrationRef.current = registration;
          }
        },
      });
      swUpdateFnRef.current = updateSW;
    } catch {
    }
  }, [fdroid]);

  const checkForUpdates = useCallback(
    async (manual = false): Promise<boolean> => {
      if (fdroid) return false;
      if (checkingRef.current) return false;
      checkingRef.current = true;
      if (manual) {
        setStatus('checking');
        setErrorMessage(null);
      }

      try {
        const isNative = isNativeAndroidApp();
        let foundUpdate = false;

        if (!isNative && swRegistrationRef.current) {
          try {
            await swRegistrationRef.current.update();
            if (swRegistrationRef.current.waiting) {
              setSource('pwa');
              setStatus('available');
              setDismissed(false);
              foundUpdate = true;
            }
          } catch {
          }
        }

        const manifest = await fetchLiveUpdateManifest();
        if (manifest && compareSemver(manifest.version, activeVersion) > 0) {
          pendingManifestRef.current = manifest;
          pendingApkUrlRef.current = manifest.apkUrl;
          setAvailableVersion(manifest.version);
          if (isNative) {
            const bridge = getNativeLiveBridge();
            const canOta = Boolean(
              bridge &&
                typeof bridge.hasLiveUpdater === 'function' &&
                bridge.hasLiveUpdater() &&
                typeof bridge.applyLiveBundleUpdate === 'function',
            );
            setSource(canOta ? 'ota' : 'apk');
            setStatus('available');
            setDismissed(false);
            foundUpdate = true;
          } else if (!foundUpdate) {
            setSource('pwa');
            setStatus('available');
            setDismissed(false);
            foundUpdate = true;
          }
        } else if (!foundUpdate && isNative) {
          try {
            const releaseRes = await fetchLatestAndroidRelease(manual);
            const relSemver = extractReleaseSemver(releaseRes.release);
            if (relSemver && compareSemver(relSemver, activeVersion) > 0) {
              const apkAsset = releaseRes.release?.assets.find((a) => a.isApk);
              pendingApkUrlRef.current = apkAsset?.downloadUrl || GITHUB_LATEST_APK_URL;
              setAvailableVersion(relSemver);
              setSource('apk');
              setStatus('available');
              setDismissed(false);
              foundUpdate = true;
            }
          } catch {
          }
        }

        setLastCheckedAt(new Date().toISOString());
        if (!foundUpdate && manual) {
          setStatus('up_to_date');
        }
        return foundUpdate;
      } catch {
        if (manual) {
          setStatus('error');
          setErrorMessage('CHECK_FAILED');
        }
        return false;
      } finally {
        checkingRef.current = false;
      }
    },
    [activeVersion, fdroid],
  );

  useEffect(() => {
    if (fdroid) return;
    const timer = window.setTimeout(() => {
      void checkForUpdates(false);
    }, 3500);

    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void checkForUpdates(false);
      }
    }, LIVE_UPDATE_CHECK_INTERVAL_MS);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void checkForUpdates(false);
      }
    };
    const handleOnline = () => {
      void checkForUpdates(false);
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('online', handleOnline);

    return () => {
      window.clearTimeout(timer);
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('online', handleOnline);
    };
  }, [checkForUpdates, fdroid]);

  const applyUpdate = useCallback(async () => {
    if (fdroid) return;
    setErrorMessage(null);

    if (source === 'ota' && pendingManifestRef.current) {
      const bridge = getNativeLiveBridge();
      if (bridge && typeof bridge.applyLiveBundleUpdate === 'function') {
        setStatus('updating');
        const m = pendingManifestRef.current;
        const started = bridge.applyLiveBundleUpdate(m.bundleUrl, m.version, m.sha256);
        if (!started) {
          setStatus('error');
          setErrorMessage('OTA_REJECTED');
        }
        return;
      }
    }

    if (source === 'apk') {
      const url = pendingApkUrlRef.current || GITHUB_LATEST_APK_URL;
      if (!openApkDownloadUrl(url)) {
        window.location.href = url;
      }
      return;
    }

    setStatus('updating');
    try {
      if (swUpdateFnRef.current) {
        await swUpdateFnRef.current(true);
      } else {
        window.location.reload();
      }
    } catch {
      window.location.reload();
    }
  }, [fdroid, source]);

  const dismissBanner = useCallback(() => {
    setDismissed(true);
  }, []);

  return {
    status,
    source,
    activeVersion,
    isRunningLiveBundle,
    availableVersion,
    dismissed,
    lastCheckedAt,
    errorMessage,
    checkForUpdates,
    applyUpdate,
    dismissBanner,
  };
}
