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

  const release = data?.release || null;
  const releasesUrl = data?.releasesUrl || GITHUB_RELEASES_URL;
  const actionsUrl = data?.actionsUrl || GITHUB_ACTIONS_URL;
  const latestApkUrl = data?.latestApkUrl || GITHUB_LATEST_APK_URL;
  const repoLabel = data?.repo || GITHUB_REPO;

  const primaryApk = release?.assets.find((asset) => asset.isApk) || null;
  const secondaryAssets = release
    ? release.assets.filter((asset) => !primaryApk || asset.id !== primaryApk.id)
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
          className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/70 backdrop-blur-sm p-0 md:p-4"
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
            className="w-full md:max-w-xl max-h-[88dvh] overflow-y-auto rounded-t-3xl md:rounded-2xl bg-white dark:bg-[#1B1B1F] border-t md:border border-black/10 dark:border-white/10 p-4 sm:p-6 sheet-pb-safe md:pb-6 space-y-4 sm:space-y-5"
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
              <div className="rounded-xl bg-[#F6F6F8] dark:bg-[#242429] border border-black/[0.08] dark:border-white/[0.08] p-5 flex items-start gap-3 text-xs text-[#52525B] dark:text-[#A1A1AA]">
                <WifiOff className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                <p className="leading-relaxed">{t.settings.releaseOfflineNote}</p>
              </div>
            ) : loading && !release ? (
              <div className="space-y-4">
                <div className="space-y-3 animate-pulse" aria-busy="true">
                  <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
                    {t.settings.releaseLoading}
                  </p>
                  <div className="h-14 rounded-xl bg-black/[0.06] dark:bg-white/[0.06]" />
                  <div className="h-16 rounded-xl bg-black/[0.05] dark:bg-white/[0.05]" />
                </div>

                <a
                  href={latestApkUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  download="Filmstaden-Lite.apk"
                  onClick={(e) => handleApkDownloadClick(e, latestApkUrl)}
                  className="w-full min-h-[48px] px-4 rounded-xl bg-[#C81E2B] hover:bg-[#B01824] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <Download className="w-4 h-4 shrink-0" />
                  <span>{t.settings.releaseDirectFallbackBtn}</span>
                </a>
              </div>
            ) : error && !release ? (
              <div className="rounded-xl bg-[#F6F6F8] dark:bg-[#242429] border border-black/[0.08] dark:border-white/[0.08] p-5 space-y-4">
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

                <motion.a
                  href={latestApkUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  download="Filmstaden-Lite.apk"
                  onClick={(e) => handleApkDownloadClick(e, latestApkUrl)}
                  whileTap={{scale: 0.98}}
                  className="w-full min-h-[48px] px-4 rounded-xl bg-[#C81E2B] hover:bg-[#B01824] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <Download className="w-4 h-4 shrink-0" />
                  <span>{t.settings.releaseDirectFallbackBtn}</span>
                </motion.a>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => loadRelease(true)}
                    className="min-h-[44px] px-4 rounded-xl bg-white dark:bg-[#1B1B1F] border border-black/10 dark:border-white/10 hover:border-[#C81E2B] text-xs font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>{t.settings.releaseRetryBtn}</span>
                  </button>
                  <a
                    href={releasesUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[44px] px-4 rounded-xl bg-white dark:bg-[#1B1B1F] border border-black/10 dark:border-white/10 text-xs font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center gap-1.5"
                  >
                    <span>{t.settings.releaseOpenGithub}</span>
                    <ExternalLink className="w-3.5 h-3.5 text-[#71717A]" />
                  </a>
                </div>
              </div>
            ) : !release ? (
              <div className="rounded-xl bg-[#F6F6F8] dark:bg-[#242429] border border-black/[0.08] dark:border-white/[0.08] p-5 space-y-4">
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
                  <motion.a
                    href={latestApkUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    download="Filmstaden-Lite.apk"
                    onClick={(e) => handleApkDownloadClick(e, latestApkUrl)}
                    whileTap={{scale: 0.98}}
                    className="w-full min-h-[48px] px-4 rounded-xl bg-[#C81E2B] hover:bg-[#B01824] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
                  >
                    <Download className="w-4 h-4 shrink-0" />
                    <span>{t.settings.releaseDirectFallbackBtn}</span>
                  </motion.a>
                  <div className="flex flex-wrap gap-2">
                    <a
                      href={releasesUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[44px] px-4 rounded-xl bg-white dark:bg-[#1B1B1F] border border-black/10 dark:border-white/10 hover:border-[#C81E2B] text-xs font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                    >
                      <span>{t.settings.releaseOpenGithub}</span>
                      <ExternalLink className="w-3.5 h-3.5 text-[#71717A]" />
                    </a>
                    <a
                      href={actionsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[44px] px-4 rounded-xl bg-white dark:bg-[#1B1B1F] border border-black/10 dark:border-white/10 hover:border-[#C81E2B] text-xs font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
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

                {primaryApk ? (
                  <div className="space-y-3">
                    <motion.a
                      href={primaryApk.downloadUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      download={primaryApk.name}
                      onClick={(e) => handleApkDownloadClick(e, primaryApk.downloadUrl)}
                      whileTap={{scale: 0.98}}
                      className="w-full min-h-[50px] px-4 rounded-xl bg-[#C81E2B] hover:bg-[#B01824] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors shadow-sm"
                    >
                      <Download className="w-4 h-4 shrink-0" />
                      <span>{t.settings.releaseInstantDownloadBtn}</span>
                    </motion.a>

                    <div className="rounded-xl bg-[#F6F6F8] dark:bg-[#242429] border border-black/[0.07] dark:border-white/[0.07] p-3.5 space-y-1">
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
                    <div className="rounded-xl bg-[#F6F6F8] dark:bg-[#242429] border border-black/[0.07] dark:border-white/[0.07] divide-y divide-black/[0.07] dark:divide-white/[0.07] overflow-hidden">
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
                            className="min-h-[44px] px-3.5 rounded-xl text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors bg-white dark:bg-[#1B1B1F] border border-black/10 dark:border-white/10 text-[#141417] dark:text-[#F5F5F7] hover:border-[#C81E2B]"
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
                    <div className="rounded-xl bg-[#F6F6F8] dark:bg-[#242429] border border-black/[0.07] dark:border-white/[0.07] p-3.5 max-h-40 overflow-y-auto">
                      <p className="text-xs leading-relaxed text-[#27272A] dark:text-[#D4D4D8] whitespace-pre-line break-words">
                        {release.body}
                      </p>
                    </div>
                  </div>
                )}

                <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
                  <a
                    href={GITHUB_LATEST_SHA256_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    download="Filmstaden-Lite.apk.sha256"
                    onClick={(e) => handleApkDownloadClick(e, GITHUB_LATEST_SHA256_URL)}
                    className="min-h-[44px] px-4 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] hover:bg-black/[0.07] dark:hover:bg-white/[0.09] text-xs font-mono font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Download className="w-3.5 h-3.5 text-[#C81E2B]" />
                    <span>SHA-256</span>
                  </a>
                  <a
                    href={release.htmlUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-1 min-h-[44px] px-4 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] hover:bg-black/[0.07] dark:hover:bg-white/[0.09] text-xs font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <span>{t.settings.releaseOpenGithub}</span>
                    <ExternalLink className="w-3.5 h-3.5 text-[#71717A]" />
                  </a>
                  <button
                    type="button"
                    onClick={onClose}
                    className="min-h-[44px] px-5 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] hover:bg-black/[0.07] dark:hover:bg-white/[0.09] text-xs font-medium text-[#141417] dark:text-[#F5F5F7] transition-colors cursor-pointer"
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
