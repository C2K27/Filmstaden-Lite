import {
  AlertCircle,
  Download,
  ExternalLink,
  FileArchive,
  Package,
  RefreshCw,
  Smartphone,
  Tag,
  WifiOff,
  X,
} from 'lucide-react';
import {AnimatePresence, motion} from 'motion/react';
import {useCallback, useEffect, useState} from 'react';
import type {TranslationBundle} from '../i18n/translations';
import {
  APP_VERSION,
  compareSemver,
  extractReleaseSemver,
  fetchLatestAndroidRelease,
  formatBytes,
  formatReleaseDate,
  GITHUB_ACTIONS_URL,
  GITHUB_LATEST_APK_URL,
  GITHUB_LATEST_IPA_SHA256_URL,
  GITHUB_LATEST_IPA_URL,
  GITHUB_LATEST_RELEASE_URL,
  GITHUB_LATEST_SHA256_URL,
  GITHUB_RELEASES_URL,
  GITHUB_REPO,
  handleApkDownloadClick,
  loadCachedAndroidRelease,
  type LatestReleaseResponse,
} from '../services/releases';
import type {ResolvedLanguage} from '../types/cinema';

interface AndroidReleaseModalProps {
  open: boolean;
  lang: ResolvedLanguage;
  isOnline: boolean;
  t: TranslationBundle;
  onClose: () => void;
}

export function AndroidReleaseModal({
  open,
  lang,
  isOnline,
  t,
  onClose,
}: AndroidReleaseModalProps) {
  const [data, setData] = useState<LatestReleaseResponse | null>(() => loadCachedAndroidRelease());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  const loadRelease = useCallback(
    async (forceRefresh = false) => {
      if (!isOnline) {
        setLoading(false);
        return;
      }
      setLoading(true);
      setError(false);
      try {
        const res = await fetchLatestAndroidRelease(forceRefresh);
        setData(res);
      } catch {
        setError(true);
      } finally {
        setLoading(false);
      }
    },
    [isOnline],
  );

  useEffect(() => {
    if (!open) return;
    loadRelease(true);
  }, [open, loadRelease]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const isIosDevice =
    typeof navigator !== 'undefined' &&
    (/iphone|ipad|ipod/i.test(navigator.userAgent || '') ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

  const release = data?.release || null;
  const releasesUrl = data?.releasesUrl || GITHUB_RELEASES_URL;
  const latestReleaseUrl = release?.htmlUrl || GITHUB_LATEST_RELEASE_URL;
  const actionsUrl = data?.actionsUrl || GITHUB_ACTIONS_URL;
  const latestApkUrl = data?.latestApkUrl || GITHUB_LATEST_APK_URL;
  const latestIpaUrl = data?.latestIpaUrl || GITHUB_LATEST_IPA_URL;
  const repoLabel = data?.repo || GITHUB_REPO;

  const primaryApk = release?.assets.find((asset) => asset.isApk) || null;
  const primaryIpa =
    release?.assets.find((asset) => asset.isIpa || asset.name.toLowerCase().endsWith('.ipa')) ||
    null;
  const apkSha256Asset =
    release?.assets.find((asset) => asset.name.toLowerCase().endsWith('.apk.sha256')) ||
    release?.assets.find((asset) => asset.name.toLowerCase().endsWith('.sha256')) ||
    null;
  const ipaSha256Asset =
    release?.assets.find((asset) => asset.name.toLowerCase().endsWith('.ipa.sha256')) || null;
  const latestApkSha256Url = apkSha256Asset?.downloadUrl || GITHUB_LATEST_SHA256_URL;
  const latestApkSha256Name = apkSha256Asset?.name || 'Filmstaden-Lite.apk.sha256';
  const latestIpaSha256Url = ipaSha256Asset?.downloadUrl || GITHUB_LATEST_IPA_SHA256_URL;
  const latestIpaSha256Name = ipaSha256Asset?.name || 'Filmstaden-Lite.ipa.sha256';
  const secondaryAssets = release
    ? release.assets.filter(
        (asset) =>
          (!primaryApk || asset.id !== primaryApk.id) &&
          (!primaryIpa || asset.id !== primaryIpa.id),
      )
    : [];
  const publishedSemver = extractReleaseSemver(release);
  const isGithubBehindBuild =
    Boolean(publishedSemver) && compareSemver(publishedSemver!, APP_VERSION) < 0;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="android-release-backdrop"
          initial={{opacity: 0}}
          animate={{opacity: 1}}
          exit={{opacity: 0}}
          transition={{duration: 0.18}}
          className="fixed inset-0 z-50 flex items-end md:items-center justify-center glass-backdrop p-0 md:p-4"
          onClick={onClose}
        >
          <motion.div
            key="android-release-dialog"
            role="dialog"
            aria-modal="true"
            aria-label={t.settings.releaseModalTitle}
            initial={{opacity: 0, y: 28, scale: 0.98}}
            animate={{opacity: 1, y: 0, scale: 1}}
            exit={{opacity: 0, y: 20, scale: 0.98}}
            transition={{type: 'spring', stiffness: 420, damping: 32, mass: 0.85}}
            onClick={(e) => e.stopPropagation()}
            className="w-full md:max-w-xl max-h-[88dvh] overflow-y-auto rounded-t-3xl md:rounded-2xl glass-sheet p-4 sm:p-6 sheet-pb-safe md:pb-6 space-y-4 sm:space-y-5"
          >
            <div className="w-10 h-1.5 rounded-full bg-zinc-300 dark:bg-zinc-700 mx-auto md:hidden" />

            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <Smartphone className="w-5 h-5 text-[#C81E2B] shrink-0 mt-0.5" />
                <div className="min-w-0 space-y-0.5">
                  <h2 className="text-lg font-bold text-[#141417] dark:text-[#F5F5F7]">
                    {t.settings.releaseModalTitle}
                  </h2>
                  <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
                    {t.settings.releaseModalSub}
                  </p>
                  <p className="text-[11px] font-mono text-[#71717A] truncate">
                    {repoLabel} · v{APP_VERSION}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {isOnline && (
                  <button
                    type="button"
                    onClick={() => loadRelease(true)}
                    disabled={loading}
                    aria-label={t.settings.releaseRefresh}
                    title={t.settings.releaseRefresh}
                    className="w-11 h-11 rounded-xl flex items-center justify-center text-[#71717A] hover:text-[#141417] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  aria-label={t.settings.closeBtn}
                  className="w-11 h-11 rounded-xl flex items-center justify-center text-[#71717A] hover:text-[#141417] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {!isOnline && !release ? (
              <div className="rounded-xl glass-panel p-5 flex items-start gap-3 text-xs text-[#52525B] dark:text-[#A1A1AA]">
                <WifiOff className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                <p className="leading-relaxed">{t.settings.releaseOfflineNote}</p>
              </div>
            ) : loading && !release ? (
              <div className="space-y-4">
                <div className="space-y-3" aria-busy="true">
                  <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
                    {t.settings.releaseLoading}
                  </p>
                  <div className="h-14 rounded-xl skeleton-glass" />
                  <div className="h-16 rounded-xl skeleton-glass" />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <a
                    href={latestApkUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    download="Filmstaden-Lite.apk"
                    onClick={(e) => handleApkDownloadClick(e, latestApkUrl)}
                    className={`w-full min-h-[48px] px-4 rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-2 ${
                      isIosDevice ? 'glass-control text-[#141417] dark:text-[#F5F5F7]' : 'btn-spatial-primary'
                    }`}
                  >
                    <Download className="w-4 h-4 shrink-0" />
                    <span>{t.settings.releaseDirectFallbackBtn}</span>
                  </a>
                  <a
                    href={latestIpaUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    download="Filmstaden-Lite.ipa"
                    className={`w-full min-h-[48px] px-4 rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-2 ${
                      isIosDevice ? 'btn-spatial-primary' : 'glass-control text-[#141417] dark:text-[#F5F5F7]'
                    }`}
                  >
                    <Download className="w-4 h-4 shrink-0" />
                    <span>{t.settings.releaseDirectIpaFallbackBtn}</span>
                  </a>
                </div>
              </div>
            ) : error && !release ? (
              <div className="rounded-xl glass-panel p-5 space-y-4">
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-[#141417] dark:text-[#F5F5F7]">
                      {t.settings.releaseErrorTitle}
                    </p>
                    <p className="text-xs leading-relaxed text-[#52525B] dark:text-[#A1A1AA]">
                      {t.settings.releaseErrorBody}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <motion.a
                    href={latestApkUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    download="Filmstaden-Lite.apk"
                    onClick={(e) => handleApkDownloadClick(e, latestApkUrl)}
                    whileTap={{scale: 0.98}}
                    className={`w-full min-h-[48px] px-4 rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-2 ${
                      isIosDevice ? 'glass-control text-[#141417] dark:text-[#F5F5F7]' : 'btn-spatial-primary'
                    }`}
                  >
                    <Download className="w-4 h-4 shrink-0" />
                    <span>{t.settings.releaseDirectFallbackBtn}</span>
                  </motion.a>
                  <motion.a
                    href={latestIpaUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    download="Filmstaden-Lite.ipa"
                    whileTap={{scale: 0.98}}
                    className={`w-full min-h-[48px] px-4 rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-2 ${
                      isIosDevice ? 'btn-spatial-primary' : 'glass-control text-[#141417] dark:text-[#F5F5F7]'
                    }`}
                  >
                    <Download className="w-4 h-4 shrink-0" />
                    <span>{t.settings.releaseDirectIpaFallbackBtn}</span>
                  </motion.a>
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => loadRelease(true)}
                    className="min-h-[44px] px-4 rounded-xl glass-control hover:border-[#C81E2B] text-xs font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>{t.settings.releaseRetryBtn}</span>
                  </button>
                  <a
                    href={releasesUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[44px] px-4 rounded-xl glass-control text-xs font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center gap-1.5"
                  >
                    <span>{t.settings.releaseOpenGithub}</span>
                    <ExternalLink className="w-3.5 h-3.5 text-[#71717A]" />
                  </a>
                </div>
              </div>
            ) : !release ? (
              <div className="rounded-xl glass-panel p-5 space-y-4">
                <div className="flex items-start gap-3">
                  <Package className="w-5 h-5 text-[#71717A] shrink-0 mt-0.5" />
                  <div className="space-y-1.5">
                    <p className="text-sm font-semibold text-[#141417] dark:text-[#F5F5F7]">
                      {t.settings.releaseEmptyTitle}
                    </p>
                    <p className="text-xs leading-relaxed text-[#52525B] dark:text-[#A1A1AA]">
                      {t.settings.releaseEmptyBody}
                    </p>
                  </div>
                </div>

                <div className="space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <motion.a
                      href={latestApkUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      download="Filmstaden-Lite.apk"
                      onClick={(e) => handleApkDownloadClick(e, latestApkUrl)}
                      whileTap={{scale: 0.98}}
                      className={`w-full min-h-[48px] px-4 rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-2 ${
                        isIosDevice ? 'glass-control text-[#141417] dark:text-[#F5F5F7]' : 'btn-spatial-primary'
                      }`}
                    >
                      <Download className="w-4 h-4 shrink-0" />
                      <span>{t.settings.releaseDirectFallbackBtn}</span>
                    </motion.a>
                    <motion.a
                      href={latestIpaUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      download="Filmstaden-Lite.ipa"
                      whileTap={{scale: 0.98}}
                      className={`w-full min-h-[48px] px-4 rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-2 ${
                        isIosDevice ? 'btn-spatial-primary' : 'glass-control text-[#141417] dark:text-[#F5F5F7]'
                      }`}
                    >
                      <Download className="w-4 h-4 shrink-0" />
                      <span>{t.settings.releaseDirectIpaFallbackBtn}</span>
                    </motion.a>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <a
                      href={releasesUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[44px] px-4 rounded-xl glass-control hover:border-[#C81E2B] text-xs font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <span>{t.settings.releaseOpenGithub}</span>
                      <ExternalLink className="w-3.5 h-3.5 text-[#71717A]" />
                    </a>
                    <a
                      href={actionsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[44px] px-4 rounded-xl glass-control hover:border-[#C81E2B] text-xs font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <span>{t.settings.releaseOpenActions}</span>
                      <ExternalLink className="w-3.5 h-3.5 text-[#71717A]" />
                    </a>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-4">

                <div className="pb-3.5 border-b border-black/[0.08] dark:border-white/[0.08] space-y-1">
                  <div className="flex items-center flex-wrap gap-x-2 gap-y-1">
                    <Tag className="w-4 h-4 text-[#C81E2B] shrink-0" />
                    <span className="font-mono text-sm font-semibold text-[#141417] dark:text-[#F5F5F7]">
                      {release.tagName}
                    </span>
                    {release.name && release.name !== release.tagName && (
                      <>
                        <span aria-hidden="true" className="text-[#71717A]">
                          ·
                        </span>
                        <span className="text-sm font-medium text-[#141417] dark:text-[#F5F5F7]">
                          {release.name}
                        </span>
                      </>
                    )}
                  </div>
                  <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] flex items-center flex-wrap gap-x-1.5">
                    <span>
                      {release.prerelease
                        ? t.settings.releasePrereleaseLabel
                        : t.settings.releaseLatestLabel}
                    </span>
                    {release.publishedAt && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          {formatReleaseDate(release.publishedAt, lang)}
                        </span>
                      </>
                    )}
                    {primaryApk && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {formatBytes(primaryApk.sizeBytes)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {primaryApk.downloadCount} {t.settings.releaseDownloadsSuffix}
                        </span>
                      </>
                    )}
                  </p>
                  <p className="text-[11px] font-mono text-[#52525B] dark:text-[#A1A1AA] flex items-center flex-wrap gap-x-1.5 pt-1">
                    <span>
                      {t.settings.releaseCurrentBuildLabel}: v{APP_VERSION}
                    </span>
                    {publishedSemver && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>
                          {t.settings.releasePublishedBuildLabel}: v{publishedSemver}
                        </span>
                      </>
                    )}
                  </p>
                </div>

                {isGithubBehindBuild && (
                  <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3.5 space-y-1.5">
                    <div className="flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        <p className="text-xs font-semibold text-[#141417] dark:text-[#F5F5F7]">
                          {t.settings.releaseOutdatedNoticeTitle} (v{publishedSemver} → v{APP_VERSION})
                        </p>
                        <p className="text-xs leading-relaxed text-[#52525B] dark:text-[#D4D4D8]">
                          {t.settings.releaseOutdatedNoticeBody}
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {primaryApk || primaryIpa ? (
                  <div className="space-y-3">
                    <div className="flex flex-col gap-2.5">
                      {isIosDevice && (
                        <motion.a
                          href={primaryIpa ? primaryIpa.downloadUrl : latestIpaUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          download={primaryIpa ? primaryIpa.name : 'Filmstaden-Lite.ipa'}
                          whileTap={{scale: 0.98}}
                          className="w-full min-h-[50px] px-4 rounded-xl btn-spatial-primary text-sm font-semibold inline-flex items-center justify-center gap-2 shadow-sm"
                        >
                          <Download className="w-4 h-4 shrink-0" />
                          <span>{t.settings.releaseInstantIpaBtn}</span>
                          {primaryIpa && (
                            <span className="text-xs font-mono opacity-85">
                              · {formatBytes(primaryIpa.sizeBytes)}
                            </span>
                          )}
                        </motion.a>
                      )}

                      {primaryApk && (
                        <motion.a
                          href={primaryApk.downloadUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          download={primaryApk.name}
                          onClick={(e) => handleApkDownloadClick(e, primaryApk.downloadUrl)}
                          whileTap={{scale: 0.98}}
                          className={`w-full min-h-[50px] px-4 rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-2 shadow-sm ${
                            isIosDevice
                              ? 'glass-control hover:border-[#C81E2B]/55 text-[#141417] dark:text-[#F5F5F7]'
                              : 'btn-spatial-primary'
                          }`}
                        >
                          <Download className="w-4 h-4 shrink-0" />
                          <span>{t.settings.releaseInstantDownloadBtn}</span>
                          <span className="text-xs font-mono opacity-85">
                            · {formatBytes(primaryApk.sizeBytes)}
                          </span>
                        </motion.a>
                      )}

                      {!isIosDevice && (
                        <motion.a
                          href={primaryIpa ? primaryIpa.downloadUrl : latestIpaUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          download={primaryIpa ? primaryIpa.name : 'Filmstaden-Lite.ipa'}
                          whileTap={{scale: 0.98}}
                          className="w-full min-h-[48px] px-4 rounded-xl glass-control hover:border-[#C81E2B]/55 text-sm font-semibold text-[#141417] dark:text-[#F5F5F7] inline-flex items-center justify-center gap-2"
                        >
                          <Download className="w-4 h-4 text-[#C81E2B] shrink-0" />
                          <span>{t.settings.releaseInstantIpaBtn}</span>
                          {primaryIpa && (
                            <span className="text-xs font-mono text-[#71717A]">
                              · {formatBytes(primaryIpa.sizeBytes)}
                            </span>
                          )}
                        </motion.a>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="rounded-xl glass-panel p-3.5 space-y-1">
                        <p className="text-xs font-semibold text-[#141417] dark:text-[#F5F5F7]">
                          {t.settings.releaseInstallStepsTitle}
                        </p>
                        <p className="text-xs leading-relaxed text-[#52525B] dark:text-[#A1A1AA]">
                          {t.settings.releaseInstallStep1}
                        </p>
                        <p className="text-xs leading-relaxed text-[#52525B] dark:text-[#A1A1AA]">
                          {t.settings.releaseInstallStep2}
                        </p>
                      </div>

                      <div className="rounded-xl glass-panel p-3.5 space-y-1">
                        <p className="text-xs font-semibold text-[#141417] dark:text-[#F5F5F7]">
                          {t.settings.releaseInstallIosTitle}
                        </p>
                        <p className="text-xs leading-relaxed text-[#52525B] dark:text-[#A1A1AA]">
                          {t.settings.releaseInstallIosStep1}
                        </p>
                        <p className="text-xs leading-relaxed text-[#52525B] dark:text-[#A1A1AA]">
                          {t.settings.releaseInstallIosStep2}
                        </p>
                      </div>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] py-2">
                    {t.settings.releaseNoApkAsset}
                  </p>
                )}

                {secondaryAssets.length > 0 && (
                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold text-[#52525B] dark:text-[#A1A1AA]">
                      {t.settings.releaseArtifactsTitle}
                    </h3>
                    <div className="rounded-xl glass-panel divide-y divide-black/[0.07] dark:divide-white/[0.07] overflow-hidden">
                      {secondaryAssets.map((asset) => (
                        <div
                          key={asset.id}
                          className="p-3.5 flex items-center justify-between gap-3"
                        >
                          <div className="flex items-start gap-2.5 min-w-0">
                            <FileArchive className="w-4 h-4 text-[#71717A] shrink-0 mt-0.5" />
                            <div className="min-w-0 space-y-0.5">
                              <p className="text-sm font-medium text-[#141417] dark:text-[#F5F5F7] truncate">
                                {asset.name}
                              </p>
                              <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] font-mono tabular-nums">
                                {formatBytes(asset.sizeBytes)} · {asset.downloadCount}{' '}
                                {t.settings.releaseDownloadsSuffix}
                              </p>
                            </div>
                          </div>

                          <a
                            href={asset.downloadUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            download={asset.name}
                            onClick={(e) => handleApkDownloadClick(e, asset.downloadUrl)}
                            className="min-h-[44px] px-3.5 rounded-xl text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 glass-control text-[#141417] dark:text-[#F5F5F7] hover:border-[#C81E2B]"
                          >
                            <Download className="w-3.5 h-3.5 shrink-0" />
                            <span>{t.settings.releaseDownloadAsset}</span>
                          </a>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {release.body && (
                  <div className="space-y-1.5">
                    <h3 className="text-xs font-semibold text-[#52525B] dark:text-[#A1A1AA]">
                      {t.settings.releaseNotesTitle}
                    </h3>
                    <div className="rounded-xl glass-panel p-3.5 max-h-40 overflow-y-auto">
                      <p className="text-xs leading-relaxed text-[#27272A] dark:text-[#D4D4D8] whitespace-pre-line break-words">
                        {release.body}
                      </p>
                    </div>
                  </div>
                )}

                <div className="flex flex-col sm:flex-row flex-wrap gap-2.5 pt-1">
                  <a
                    href={latestApkSha256Url}
                    target="_blank"
                    rel="noopener noreferrer"
                    download={latestApkSha256Name}
                    onClick={(e) => handleApkDownloadClick(e, latestApkSha256Url)}
                    className="min-h-[44px] px-3.5 rounded-xl glass-control text-xs font-mono font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center justify-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5 text-[#C81E2B]" />
                    <span>APK SHA-256</span>
                  </a>
                  <a
                    href={latestIpaSha256Url}
                    target="_blank"
                    rel="noopener noreferrer"
                    download={latestIpaSha256Name}
                    className="min-h-[44px] px-3.5 rounded-xl glass-control text-xs font-mono font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center justify-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5 text-[#C81E2B]" />
                    <span>IPA SHA-256</span>
                  </a>
                  <a
                    href={latestReleaseUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-1 min-h-[44px] px-4 rounded-xl glass-control text-xs font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center justify-center gap-1.5"
                  >
                    <span>{t.settings.releaseOpenGithub}</span>
                    <ExternalLink className="w-3.5 h-3.5 text-[#71717A]" />
                  </a>
                  <button
                    type="button"
                    onClick={onClose}
                    className="min-h-[44px] px-5 rounded-xl glass-control text-xs font-medium text-[#141417] dark:text-[#F5F5F7] cursor-pointer"
                  >
                    {t.settings.closeBtn}
                  </button>
                </div>
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
