import {
  Bell,
  Check,
  CheckCircle2,
  Clapperboard,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Film,
  Globe,
  Info,
  Loader2,
  Lock,
  Moon,
  RefreshCw,
  Shield,
  Smartphone,
  Sun,
  Trash2,
  Vibrate,
  Volume2,
  X,
} from 'lucide-react';
import {AnimatePresence, motion} from 'motion/react';
import {type FormEvent, useEffect, useState} from 'react';
import type {TranslationBundle} from '../i18n/translations';
import {emitHaptic, playSeatSound} from '../services/feedback';
import {buildLetterboxdProfileUrl} from '../services/letterboxd';
import type {LiveUpdaterState} from '../services/liveUpdater';
import {
  APP_VERSION,
  GITHUB_LATEST_APK_URL,
  GITHUB_LATEST_IPA_SHA256_URL,
  GITHUB_LATEST_IPA_URL,
  GITHUB_LATEST_RELEASE_URL,
  GITHUB_LATEST_SHA256_URL,
  handleApkDownloadClick,
} from '../services/releases';
import type {BrowserNotificationState} from '../services/reminders';
import {isFdroidBuild} from '../services/runtime';
import {generateSalt, hashPin, renderQrDataUrl} from '../services/vault';
import type {
  HapticsMode,
  HapticsStrength,
  LanguageSetting,
  ResolvedLanguage,
  ThemeSetting,
  TrailerMode,
  UserPreferences,
} from '../types/cinema';
import {AndroidReleaseModal} from './AndroidReleaseModal';

const SETTINGS_PILL_SPRING = {
  type: 'spring' as const,
  stiffness: 460,
  damping: 34,
};

const SETTINGS_CARD_SPRING = {
  type: 'spring' as const,
  stiffness: 390,
  damping: 32,
  mass: 0.85,
};

const SETTINGS_PRESS_SPRING = {
  type: 'spring' as const,
  stiffness: 520,
  damping: 28,
};

const MONERO_DONATION_ADDRESS =
  '84mcKLoCHRAjUugKx7Ru5vQFkU671xZYac8qczU6BLtH4HRsp6JgcE5Zri1YEDgyRo2B2ex739BupUsG5jgdbyVdJt8eCVd';
const MONERO_DONATION_URI = `monero:${MONERO_DONATION_ADDRESS}`;

function MoneroEmblem({className = 'w-5 h-5'}: {className?: string}) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <circle cx="16" cy="16" r="15" fill="#FF6600" />
      <path
        d="M7.2 21.8V10.6L16 19.4L24.8 10.6V21.8H28.3C26.2 26.2 21.5 29.3 16 29.3C10.5 29.3 5.8 26.2 3.7 21.8H7.2Z"
        fill="#FFFFFF"
      />
      <path
        d="M16 15.8L9.6 9.4V20.2H4.2C3.5 18.9 3.1 17.5 3.1 16C3.1 8.9 8.9 3.1 16 3.1C23.1 3.1 28.9 8.9 28.9 16C28.9 17.5 28.5 18.9 27.8 20.2H22.4V9.4L16 15.8Z"
        fill="#FFFFFF"
        fillOpacity="0.92"
      />
    </svg>
  );
}

interface SettingsViewProps {
  prefs: UserPreferences;
  isDark: boolean;
  lang: ResolvedLanguage;
  t: TranslationBundle;
  isOnline: boolean;
  isInstallable: boolean;
  isInstalled: boolean;
  isIOS: boolean;
  liveUpdate: LiveUpdaterState;
  letterboxdCount: number;
  letterboxdLoading: boolean;
  letterboxdError: string | null;
  premiereRemindersCount: number;
  notificationPermission: BrowserNotificationState;
  onRequestNotificationPermission: () => Promise<void>;
  onClearPremiereReminders: () => void;
  onSyncLetterboxd: (username: string) => Promise<void>;
  onDisconnectLetterboxd: () => void;
  onInstallApp: () => Promise<boolean>;
  onUpdatePrefs: (patch: Partial<UserPreferences>) => void;
  onWipeAllData: () => void;
  onNotify: (msg: string) => void;
}

export function SettingsView({
  prefs,
  isDark,
  lang,
  t,
  isOnline,
  isInstallable,
  isInstalled,
  isIOS,
  liveUpdate,
  letterboxdCount,
  letterboxdLoading,
  letterboxdError,
  premiereRemindersCount,
  notificationPermission,
  onRequestNotificationPermission,
  onClearPremiereReminders,
  onSyncLetterboxd,
  onDisconnectLetterboxd,
  onInstallApp,
  onUpdatePrefs,
  onWipeAllData,
  onNotify,
}: SettingsViewProps) {
  const [pinDraft, setPinDraft] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [confirmWipe, setConfirmWipe] = useState(false);
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const [showReleaseModal, setShowReleaseModal] = useState(false);
  const [lbDraft, setLbDraft] = useState(prefs.letterboxdUsername || '');
  const [showMoneroSupport, setShowMoneroSupport] = useState(true);
  const [moneroQrDataUrl, setMoneroQrDataUrl] = useState<string>('/assets/monero-qr.png');
  const [moneroCopied, setMoneroCopied] = useState(false);

  const fdroid = isFdroidBuild();
  const hasPin = Boolean(prefs.pinHash && prefs.pinSalt);

  useEffect(() => {
    let active = true;
    renderQrDataUrl(MONERO_DONATION_URI, 280)
      .then((url) => {
        if (active && url) setMoneroQrDataUrl(url);
      })
      .catch(() => {

      });
    return () => {
      active = false;
    };
  }, []);

  const handleCopyMoneroAddress = async () => {
    let copied = false;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(MONERO_DONATION_ADDRESS);
        copied = true;
      }
    } catch {
      copied = false;
    }

    if (!copied && typeof document !== 'undefined') {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = MONERO_DONATION_ADDRESS;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        copied = document.execCommand('copy');
        document.body.removeChild(textarea);
      } catch {
        copied = false;
      }
    }

    if (copied) {
      emitHaptic('confirm');
      setMoneroCopied(true);
      onNotify(t.toasts.moneroAddressCopied);
      window.setTimeout(() => setMoneroCopied(false), 2200);
    }
  };

  const handleSetPin = async (e: FormEvent) => {
    e.preventDefault();
    if (!/^\d{4}$/.test(pinDraft)) {
      setPinError(t.settings.pinFormatError);
      return;
    }
    const salt = generateSalt();
    const hash = await hashPin(pinDraft, salt);
    onUpdatePrefs({pinSalt: salt, pinHash: hash});
    setPinDraft('');
    setPinError(null);
    onNotify(t.toasts.pinEnabled);
  };

  const handleRemovePin = () => {
    onUpdatePrefs({pinSalt: undefined, pinHash: undefined});
    onNotify(t.toasts.pinRemoved);
  };

  const handleWipeClick = () => {
    if (confirmWipe) {
      onWipeAllData();
      setConfirmWipe(false);
    } else {
      setConfirmWipe(true);
    }
  };

  const handleLetterboxdSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!lbDraft.trim()) return;
    await onSyncLetterboxd(lbDraft.trim());
  };

  return (
    <div className="space-y-4 md:space-y-6 max-w-4xl">
      <div className="space-y-0.5 sm:space-y-1">
        <h1 className="text-xl md:text-3xl font-bold tracking-tight text-[#141417] dark:text-[#F5F5F7]">
          {t.settings.heading}
        </h1>
        <p className="text-xs sm:text-sm text-[#52525B] dark:text-[#A1A1AA]">{t.settings.subtitle}</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 md:gap-4">

        <motion.section
          initial={{opacity: 0, y: 10}}
          animate={{opacity: 1, y: 0}}
          transition={SETTINGS_CARD_SPRING}
          className="rounded-2xl glass-panel p-4 sm:p-5 space-y-3.5 sm:space-y-4 transition-colors"
        >
          <div className="flex items-start gap-3">
            <Globe className="w-5 h-5 text-[#C81E2B] shrink-0 mt-0.5" />
            <div>
              <h2 className="text-base font-semibold text-[#141417] dark:text-[#F5F5F7]">
                {t.settings.languageTitle}
              </h2>
              <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] mt-0.5">
                {t.settings.languageBody}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl glass-track">
            {(
              [
                {id: 'system', label: t.settings.langSystem},
                {id: 'sv', label: t.settings.langSv},
                {id: 'en', label: t.settings.langEn},
              ] as {id: LanguageSetting; label: string}[]
            ).map((opt) => {
              const active = prefs.language === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onUpdatePrefs({language: opt.id})}
                  className={`relative min-h-[42px] px-2 rounded-lg text-xs font-medium whitespace-nowrap truncate transition-colors cursor-pointer ${
                    active
                      ? 'text-[#141417] dark:text-[#F5F5F7]'
                      : 'text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7]'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="settings-lang-pill"
                      transition={SETTINGS_PILL_SPRING}
                      className="absolute inset-0 rounded-lg bg-white/95 dark:bg-white/[0.13] border border-black/[0.07] dark:border-white/[0.12] shadow-xs"
                    />
                  )}
                  <span className="relative z-10">{opt.label}</span>
                </button>
              );
            })}
          </div>
        </motion.section>

        <motion.section
          initial={{opacity: 0, y: 10}}
          animate={{opacity: 1, y: 0}}
          transition={{...SETTINGS_CARD_SPRING, delay: 0.03}}
          className="rounded-2xl glass-panel p-4 sm:p-5 space-y-3.5 sm:space-y-4 transition-colors"
        >
          <div className="flex items-start gap-3">
            {isDark ? (
              <Moon className="w-5 h-5 text-[#C81E2B] shrink-0 mt-0.5" />
            ) : (
              <Sun className="w-5 h-5 text-[#C81E2B] shrink-0 mt-0.5" />
            )}
            <div>
              <h2 className="text-base font-semibold text-[#141417] dark:text-[#F5F5F7]">
                {t.settings.themeTitle}
              </h2>
              <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] mt-0.5">
                {t.settings.themeBody}
              </p>
            </div>
          </div>

          <div
            role="group"
            aria-label={t.settings.themeTitle}
            className="grid grid-cols-3 gap-1.5 p-1 rounded-xl glass-track"
          >
            {(
              [
                {id: 'dark', label: t.settings.themeDark},
                {id: 'light', label: t.settings.themeLight},
                {id: 'system', label: t.settings.themeSystem},
              ] as {id: ThemeSetting; label: string}[]
            ).map((opt) => {
              const active = prefs.theme === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onUpdatePrefs({theme: opt.id})}
                  className={`relative min-h-[42px] px-2 rounded-lg text-xs font-medium whitespace-nowrap truncate transition-colors cursor-pointer ${
                    active
                      ? 'text-[#141417] dark:text-[#F5F5F7]'
                      : 'text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7]'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="settings-theme-pill"
                      transition={SETTINGS_PILL_SPRING}
                      className="absolute inset-0 rounded-lg bg-white/95 dark:bg-white/[0.13] border border-black/[0.07] dark:border-white/[0.12] shadow-xs"
                    />
                  )}
                  <span className="relative z-10">{opt.label}</span>
                </button>
              );
            })}
          </div>
        </motion.section>

        <motion.section
          initial={{opacity: 0, y: 10}}
          animate={{opacity: 1, y: 0}}
          transition={{...SETTINGS_CARD_SPRING, delay: 0.05}}
          className="rounded-2xl glass-panel p-4 sm:p-5 space-y-4 transition-colors md:col-span-2"
        >
          <div className="flex items-start gap-3">
            <Vibrate className="w-5 h-5 text-[#C81E2B] shrink-0 mt-0.5" />
            <div>
              <h2 className="text-base font-semibold text-[#141417] dark:text-[#F5F5F7]">
                {t.settings.feedbackTitle}
              </h2>
              <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] mt-0.5">
                {t.settings.feedbackBody}
              </p>
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-medium text-[#52525B] dark:text-[#A1A1AA]">
              {t.settings.hapticsLabel}
            </p>
            <div
              role="group"
              aria-label={t.settings.hapticsLabel}
              className="grid grid-cols-3 gap-1.5 p-1 rounded-xl glass-track"
            >
              {(
                [
                  {id: 'all', label: t.settings.hapticsAll},
                  {id: 'seats', label: t.settings.hapticsSeats},
                  {id: 'off', label: t.settings.hapticsOff},
                ] as {id: HapticsMode; label: string}[]
              ).map((opt) => {
                const active = prefs.hapticsMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    data-custom-haptic="true"
                    aria-pressed={active}
                    onClick={() => {
                      onUpdatePrefs({hapticsMode: opt.id});
                      if (opt.id !== 'off') {
                        emitHaptic('select', prefs.hapticsStrength);
                      }
                    }}
                    className={`relative min-h-[42px] px-2 rounded-lg text-xs font-medium whitespace-nowrap truncate transition-colors cursor-pointer ${
                      active
                        ? 'text-[#141417] dark:text-[#F5F5F7]'
                        : 'text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7]'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="settings-haptics-pill"
                        transition={SETTINGS_PILL_SPRING}
                        className="absolute inset-0 rounded-lg bg-white/95 dark:bg-white/[0.13] border border-black/[0.07] dark:border-white/[0.12] shadow-xs"
                      />
                    )}
                    <span className="relative z-10">{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {prefs.hapticsMode !== 'off' && (
            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-[#52525B] dark:text-[#A1A1AA]">
                  {t.settings.hapticsStrengthLabel}
                </p>
                <button
                  type="button"
                  data-custom-haptic="true"
                  onClick={() => emitHaptic('confirm', prefs.hapticsStrength)}
                  className="min-h-[34px] px-3 rounded-lg glass-control text-xs font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer"
                >
                  <Vibrate className="w-3.5 h-3.5 text-[#C81E2B]" />
                  <span>{t.settings.hapticsTestBtn}</span>
                </button>
              </div>
              <div
                role="group"
                aria-label={t.settings.hapticsStrengthLabel}
                className="grid grid-cols-3 gap-1.5 p-1 rounded-xl glass-track"
              >
                {(
                  [
                    {id: 'light', label: t.settings.hapticsLight},
                    {id: 'medium', label: t.settings.hapticsMedium},
                    {id: 'strong', label: t.settings.hapticsStrong},
                  ] as {id: HapticsStrength; label: string}[]
                ).map((opt) => {
                  const active = prefs.hapticsStrength === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      data-custom-haptic="true"
                      aria-pressed={active}
                      onClick={() => {
                        onUpdatePrefs({hapticsStrength: opt.id});
                        emitHaptic('select', opt.id);
                      }}
                      className={`relative min-h-[42px] px-2 rounded-lg text-xs font-medium whitespace-nowrap truncate transition-colors cursor-pointer ${
                        active
                          ? 'text-[#141417] dark:text-[#F5F5F7]'
                          : 'text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7]'
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="settings-haptics-strength-pill"
                          transition={SETTINGS_PILL_SPRING}
                          className="absolute inset-0 rounded-lg bg-white/95 dark:bg-white/[0.13] border border-black/[0.07] dark:border-white/[0.12] shadow-xs"
                        />
                      )}
                      <span className="relative z-10">{opt.label}</span>
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] leading-relaxed text-[#71717A] dark:text-[#8E8E98]">
                {t.settings.hapticsPlatformHint}
              </p>
            </div>
          )}

          <div className="pt-3 border-t border-black/[0.07] dark:border-white/[0.07] flex items-center justify-between gap-4">
            <div className="flex items-start gap-2.5">
              <Volume2 className="w-4 h-4 text-[#71717A] shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-medium text-[#141417] dark:text-[#F5F5F7]">
                  {t.settings.seatSoundLabel}
                </p>
                <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
                  {t.settings.seatSoundDesc}
                </p>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              data-custom-haptic="true"
              aria-checked={prefs.seatSoundEnabled}
              onClick={() => {
                const next = !prefs.seatSoundEnabled;
                onUpdatePrefs({seatSoundEnabled: next});
                if (prefs.hapticsMode !== 'off') {
                  emitHaptic('tap');
                }
                if (next) {
                  playSeatSound(true, 'select');
                }
              }}
              className={`w-12 h-7 shrink-0 rounded-full p-0.5 flex items-center transition-colors cursor-pointer ${
                prefs.seatSoundEnabled
                  ? 'bg-[#C81E2B] justify-end'
                  : 'bg-zinc-300 dark:bg-zinc-700 justify-start'
              }`}
            >
              <motion.span
                layout
                transition={SETTINGS_PILL_SPRING}
                className="block w-6 h-6 rounded-full bg-white shadow-xs"
              />
            </button>
          </div>
        </motion.section>

        <section className="rounded-2xl glass-panel p-4 sm:p-5 space-y-3.5 sm:space-y-4 md:col-span-2">
          <div className="flex items-start gap-3">
            <Clapperboard className="w-5 h-5 text-[#C81E2B] shrink-0 mt-0.5" />
            <div className="space-y-0.5 min-w-0">
              <h2 className="text-base font-semibold text-[#141417] dark:text-[#F5F5F7]">
                {t.settings.letterboxdTitle}
              </h2>
              <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] leading-relaxed">
                {t.settings.letterboxdBody}
              </p>
            </div>
          </div>

          {prefs.letterboxdUsername ? (
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="min-w-0 space-y-0.5">
                <a
                  href={buildLetterboxdProfileUrl(prefs.letterboxdUsername)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sm font-semibold text-[#141417] dark:text-[#F5F5F7] hover:text-[#C81E2B] dark:hover:text-[#FF7A85] inline-flex items-center gap-1.5"
                >
                  <span>@{prefs.letterboxdUsername}</span>
                  <ExternalLink className="w-3.5 h-3.5 text-[#71717A]" />
                </a>
                <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] tabular-nums">
                  {letterboxdCount} {t.settings.letterboxdSyncedSuffix}
                </p>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  disabled={!isOnline || letterboxdLoading}
                  onClick={() => onSyncLetterboxd(prefs.letterboxdUsername!)}
                  className="min-h-[42px] px-3.5 rounded-xl glass-control text-xs font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${letterboxdLoading ? 'animate-spin' : ''}`} />
                  <span>{t.settings.letterboxdConnectBtn}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onDisconnectLetterboxd();
                    setLbDraft('');
                  }}
                  className="min-h-[42px] px-3.5 rounded-xl glass-control text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7] transition-colors cursor-pointer"
                >
                  {t.settings.letterboxdDisconnectBtn}
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleLetterboxdSubmit} className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={lbDraft}
                onChange={(e) => setLbDraft(e.target.value)}
                placeholder={t.settings.letterboxdPlaceholder}
                className="flex-1 h-11 px-3.5 rounded-xl glass-control text-sm text-[#141417] dark:text-[#F5F5F7] placeholder:text-[#71717A] focus:outline-none focus:border-[#C81E2B]"
              />
              <button
                type="submit"
                disabled={!isOnline || letterboxdLoading || !lbDraft.trim()}
                className="min-h-[44px] px-4 rounded-xl btn-spatial-primary text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
              >
                {letterboxdLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                <span>{t.settings.letterboxdConnectBtn}</span>
              </button>
            </form>
          )}

          {letterboxdError && (
            <p className="text-xs text-red-600 dark:text-red-400">{letterboxdError}</p>
          )}
        </section>

        <section className="rounded-2xl glass-panel p-4 sm:p-5 space-y-3.5 sm:space-y-4 md:col-span-2">
          <div className="flex items-start gap-3">
            <Film className="w-5 h-5 text-[#C81E2B] shrink-0 mt-0.5" />
            <div>
              <h2 className="text-base font-semibold text-[#141417] dark:text-[#F5F5F7]">
                {t.settings.trailersTitle}
              </h2>
              <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] mt-0.5">
                {t.settings.trailersBody}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl glass-track">
            {(
              [
                {id: 'click', label: t.showtimes.trailerModeClick},
                {id: 'auto', label: t.showtimes.trailerModeAuto},
                {id: 'off', label: t.showtimes.trailerModeOff},
              ] as {id: TrailerMode; label: string}[]
            ).map((opt) => {
              const active = prefs.trailerMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onUpdatePrefs({trailerMode: opt.id})}
                  className={`relative min-h-[42px] px-2 rounded-lg text-xs font-medium whitespace-nowrap truncate transition-colors cursor-pointer ${
                    active
                      ? 'text-[#141417] dark:text-[#F5F5F7]'
                      : 'text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7]'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="settings-trailer-pill"
                      transition={SETTINGS_PILL_SPRING}
                      className="absolute inset-0 rounded-lg bg-white/95 dark:bg-white/[0.13] border border-black/[0.07] dark:border-white/[0.12] shadow-xs"
                    />
                  )}
                  <span className="relative z-10">{opt.label}</span>
                </button>
              );
            })}
          </div>

          {prefs.trailerMode !== 'off' && (
            <div className="pt-2 border-t border-black/[0.07] dark:border-white/[0.07] flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-[#141417] dark:text-[#F5F5F7]">
                  {t.showtimes.trailerMutedLabel}
                </p>
                <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
                  {t.showtimes.trailerMutedDesc}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={prefs.trailerMuted}
                onClick={() => onUpdatePrefs({trailerMuted: !prefs.trailerMuted})}
                className={`w-12 h-7 shrink-0 rounded-full p-0.5 flex items-center transition-colors cursor-pointer ${
                  prefs.trailerMuted
                    ? 'bg-[#C81E2B] justify-end'
                    : 'bg-zinc-300 dark:bg-zinc-700 justify-start'
                }`}
              >
                <motion.span
                  layout
                  transition={SETTINGS_PILL_SPRING}
                  className="block w-6 h-6 rounded-full bg-white shadow-xs"
                />
              </button>
            </div>
          )}
        </section>

        <section className="rounded-2xl glass-panel p-4 sm:p-5 space-y-3.5 sm:space-y-4 md:col-span-2">
          <div className="flex items-start gap-3">
            <Smartphone className="w-5 h-5 text-[#C81E2B] shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-[#141417] dark:text-[#F5F5F7]">
                {t.settings.installTitle}
              </h2>
              <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] leading-relaxed">
                {t.settings.installBody}
              </p>
            </div>
          </div>

          <div className="space-y-3">
            {fdroid ? (
              <div className="rounded-xl glass-control p-3.5 space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <p className="text-sm font-semibold text-[#141417] dark:text-[#F5F5F7]">
                    Filmstaden Lite
                  </p>
                  <span className="text-[11px] font-mono tabular-nums text-[#52525B] dark:text-[#A1A1AA]">
                    v{APP_VERSION} · F-Droid
                  </span>
                </div>
                <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] leading-relaxed">
                  {t.settings.fdroidManagedNote}
                </p>
              </div>
            ) : (
              <>
                {isInstalled && (
                  <p className="text-xs font-medium text-[#27272A] dark:text-[#D4D4D8] flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-[#C81E2B] dark:text-[#FF7A85] shrink-0" />
                    <span>{t.settings.installedNote}</span>
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2.5">
                  {!isInstalled && isInstallable && (
                    <button
                      type="button"
                      onClick={() => onInstallApp()}
                      className="min-h-[46px] px-4 rounded-xl btn-spatial-primary text-sm font-medium inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
                    >
                      <Download className="w-4 h-4 shrink-0" />
                      <span>{t.settings.installBtn}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setShowReleaseModal(true)}
                    className={`min-h-[46px] px-4 rounded-xl text-sm font-medium inline-flex items-center justify-center gap-2 whitespace-nowrap transition-colors cursor-pointer ${
                      !isInstalled && isInstallable
                        ? 'glass-control hover:border-[#C81E2B]/55 text-[#141417] dark:text-[#F5F5F7]'
                        : 'btn-spatial-primary'
                    }`}
                  >
                    <Smartphone className="w-4 h-4 shrink-0" />
                    <span>{t.settings.downloadApkBtn}</span>
                  </button>

                  {isIOS ? (
                    <>
                      <a
                        href={GITHUB_LATEST_IPA_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        download="Filmstaden-Lite.ipa"
                        className="min-h-[46px] px-4 rounded-xl glass-control hover:border-[#C81E2B]/55 text-sm font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center justify-center gap-2 whitespace-nowrap transition-colors"
                      >
                        <Download className="w-4 h-4 text-[#C81E2B] shrink-0" />
                        <span>
                          {t.settings.directIpaShortcutBtn} (v{APP_VERSION})
                        </span>
                      </a>

                      <a
                        href={GITHUB_LATEST_IPA_SHA256_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        download="Filmstaden-Lite.ipa.sha256"
                        className="min-h-[46px] px-3.5 rounded-xl glass-control hover:border-[#C81E2B]/55 text-xs font-mono font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
                      >
                        <Download className="w-3.5 h-3.5 text-[#C81E2B] shrink-0" />
                        <span>IPA SHA-256</span>
                      </a>
                    </>
                  ) : (
                    <>
                      <a
                        href={GITHUB_LATEST_APK_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        download="Filmstaden-Lite.apk"
                        onClick={(e) => handleApkDownloadClick(e, GITHUB_LATEST_APK_URL)}
                        className="min-h-[46px] px-4 rounded-xl glass-control hover:border-[#C81E2B]/55 text-sm font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center justify-center gap-2 whitespace-nowrap transition-colors"
                      >
                        <Download className="w-4 h-4 text-[#C81E2B] shrink-0" />
                        <span>
                          {t.settings.directApkShortcutBtn} (v{APP_VERSION})
                        </span>
                      </a>

                      <a
                        href={GITHUB_LATEST_SHA256_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        download="Filmstaden-Lite.apk.sha256"
                        onClick={(e) => handleApkDownloadClick(e, GITHUB_LATEST_SHA256_URL)}
                        className="min-h-[46px] px-3.5 rounded-xl glass-control hover:border-[#C81E2B]/55 text-xs font-mono font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
                      >
                        <Download className="w-3.5 h-3.5 text-[#C81E2B] shrink-0" />
                        <span>APK SHA-256</span>
                      </a>

                      <a
                        href={GITHUB_LATEST_IPA_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        download="Filmstaden-Lite.ipa"
                        className="min-h-[46px] px-4 rounded-xl glass-control hover:border-[#C81E2B]/55 text-sm font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center justify-center gap-2 whitespace-nowrap transition-colors"
                      >
                        <Download className="w-4 h-4 text-[#C81E2B] shrink-0" />
                        <span>
                          {t.settings.directIpaShortcutBtn} (v{APP_VERSION})
                        </span>
                      </a>
                    </>
                  )}

                  <a
                    href={GITHUB_LATEST_RELEASE_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[46px] px-3.5 rounded-xl glass-control hover:border-[#C81E2B]/55 text-xs font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
                  >
                    <span>{t.settings.releaseOpenGithub}</span>
                    <ExternalLink className="w-3.5 h-3.5 text-[#71717A] shrink-0" />
                  </a>

                  {!isInstalled && (
                    <button
                      type="button"
                      onClick={() => setShowIOSGuide(true)}
                      className="min-h-[46px] px-4 rounded-xl glass-control hover:border-[#C81E2B]/55 text-sm font-medium text-[#141417] dark:text-[#F5F5F7] whitespace-nowrap transition-colors cursor-pointer"
                    >
                      {t.settings.installIosBtn}
                    </button>
                  )}
                </div>

                <div className="rounded-xl glass-control p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-sm font-semibold text-[#141417] dark:text-[#F5F5F7]">
                        {t.settings.liveUpdateTitle}
                      </p>
                      <span className="text-[11px] font-mono tabular-nums text-[#52525B] dark:text-[#A1A1AA]">
                        v{liveUpdate.activeVersion}
                        {liveUpdate.isRunningLiveBundle ? ` (${t.settings.liveUpdateActiveBadge})` : ''}
                      </span>
                    </div>
                    <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] leading-relaxed">
                      {liveUpdate.status === 'available' && liveUpdate.availableVersion
                        ? `${t.settings.liveUpdateBannerTitle} (v${liveUpdate.availableVersion})`
                        : liveUpdate.status === 'up_to_date'
                          ? `${t.settings.liveUpdateUpToDate} (v${liveUpdate.activeVersion})`
                          : liveUpdate.status === 'error'
                            ? t.settings.liveUpdateError
                            : t.settings.liveUpdateBody}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {liveUpdate.status === 'available' || liveUpdate.status === 'updating' ? (
                      <button
                        type="button"
                        disabled={liveUpdate.status === 'updating' || !isOnline}
                        onClick={() => {
                          void liveUpdate.applyUpdate();
                        }}
                        className="min-h-[44px] px-3.5 rounded-xl btn-spatial-primary disabled:opacity-60 text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                      >
                        {liveUpdate.status === 'updating' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Download className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {liveUpdate.status === 'updating'
                            ? t.settings.liveUpdateUpdatingBtn
                            : t.settings.liveUpdateApplyBtn}
                        </span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={liveUpdate.status === 'checking' || !isOnline}
                        onClick={() => {
                          void liveUpdate.checkForUpdates(true);
                        }}
                        className="min-h-[44px] px-3.5 rounded-xl glass-control hover:border-[#C81E2B]/55 disabled:opacity-60 text-xs font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 text-[#C81E2B] ${
                            liveUpdate.status === 'checking' ? 'animate-spin' : ''
                          }`}
                        />
                        <span>
                          {liveUpdate.status === 'checking'
                            ? t.settings.liveUpdateCheckingBtn
                            : t.settings.liveUpdateCheckBtn}
                        </span>
                      </button>
                    )}
                  </div>
                </div>

                {!isInstalled && !isInstallable && !isIOS && (
                  <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
                    {t.settings.installAndroidHint}
                  </p>
                )}
              </>
            )}
          </div>
        </section>

        <section className="rounded-2xl glass-panel p-4 sm:p-5 space-y-4 sm:space-y-5">
          <div className="flex items-start gap-3">
            <Shield className="w-5 h-5 text-[#C81E2B] shrink-0 mt-0.5" />
            <div>
              <h2 className="text-base font-semibold text-[#141417] dark:text-[#F5F5F7]">
                {t.settings.privacyTitle}
              </h2>
            </div>
          </div>

          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium text-[#141417] dark:text-[#F5F5F7]">
                {t.settings.privacyBlurLabel}
              </p>
              <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
                {t.settings.privacyBlurDesc}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={prefs.privacyBlurDefault}
              onClick={() => onUpdatePrefs({privacyBlurDefault: !prefs.privacyBlurDefault})}
              className={`w-12 h-7 shrink-0 rounded-full p-0.5 flex items-center transition-colors cursor-pointer ${
                prefs.privacyBlurDefault
                  ? 'bg-[#C81E2B] justify-end'
                  : 'bg-zinc-300 dark:bg-zinc-700 justify-start'
              }`}
            >
              <motion.span
                layout
                transition={SETTINGS_PILL_SPRING}
                className="block w-6 h-6 rounded-full bg-white shadow-xs"
              />
            </button>
          </div>

          <div className="pt-4 border-t border-black/[0.07] dark:border-white/[0.07] space-y-3">
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-[#71717A]" />
              <p className="text-sm font-medium text-[#141417] dark:text-[#F5F5F7]">
                {t.settings.pinLabel}
              </p>
            </div>
            <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
              {hasPin ? t.settings.pinActive : t.settings.pinInactive}
            </p>

            {hasPin ? (
              <button
                type="button"
                onClick={handleRemovePin}
                className="min-h-[44px] px-4 rounded-xl glass-control text-xs font-medium text-[#141417] dark:text-[#F5F5F7] transition-colors cursor-pointer"
              >
                {t.settings.removePinBtn}
              </button>
            ) : (
              <form onSubmit={handleSetPin} className="flex items-center gap-2">
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  value={pinDraft}
                  onChange={(e) => {
                    setPinDraft(e.target.value.replace(/\D/g, ''));
                    setPinError(null);
                  }}
                  placeholder={t.settings.pinPlaceholder}
                  className="w-28 h-11 px-3 rounded-xl glass-control text-sm font-mono text-center tracking-widest text-[#141417] dark:text-[#F5F5F7] focus:outline-none focus:border-[#C81E2B]"
                />
                <button
                  type="submit"
                  className="min-h-[44px] px-4 rounded-xl btn-spatial-primary text-xs font-medium cursor-pointer"
                >
                  {t.settings.setPinBtn}
                </button>
              </form>
            )}
            {pinError && <p className="text-xs text-red-600 dark:text-red-400">{pinError}</p>}
          </div>
        </section>

        <section className="rounded-2xl glass-panel p-4 sm:p-5 flex flex-col justify-between gap-4 sm:gap-5">
          <div className="space-y-4">
            <div>
              <h2 className="text-base font-semibold text-[#141417] dark:text-[#F5F5F7]">
                {t.settings.dataTitle}
              </h2>
              <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] mt-0.5 leading-relaxed">
                {t.settings.dataBody}
              </p>
            </div>

            <div className="pt-4 border-t border-black/[0.07] dark:border-white/[0.07] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Bell className="w-4 h-4 text-[#C81E2B] shrink-0" />
                  <p className="text-sm font-medium text-[#141417] dark:text-[#F5F5F7]">
                    {t.settings.remindersTitle}
                  </p>
                </div>
                {premiereRemindersCount > 0 && (
                  <span className="text-xs font-mono tabular-nums text-[#C81E2B] dark:text-[#FF7A85] font-medium">
                    {premiereRemindersCount} {t.settings.remindersActiveSuffix}
                  </span>
                )}
              </div>

              <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] leading-relaxed">
                {notificationPermission === 'granted'
                  ? t.settings.remindersPermGranted
                  : notificationPermission === 'denied'
                    ? t.settings.remindersPermDenied
                    : t.settings.remindersBody}
              </p>

              <div className="flex flex-wrap items-center gap-2">
                {notificationPermission === 'default' && (
                  <motion.button
                    type="button"
                    whileTap={{scale: 0.97, transition: SETTINGS_PRESS_SPRING}}
                    onClick={() => onRequestNotificationPermission()}
                    className="min-h-[40px] px-3.5 rounded-xl glass-control text-xs font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Bell className="w-3.5 h-3.5 text-[#C81E2B]" />
                    <span>{t.settings.remindersEnableBtn}</span>
                  </motion.button>
                )}

                {premiereRemindersCount > 0 && (
                  <motion.button
                    type="button"
                    whileTap={{scale: 0.97, transition: SETTINGS_PRESS_SPRING}}
                    onClick={onClearPremiereReminders}
                    className="min-h-[40px] px-3.5 rounded-xl glass-control text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7] transition-colors cursor-pointer"
                  >
                    {t.settings.remindersClearBtn}
                  </motion.button>
                )}
              </div>
            </div>
          </div>

          <motion.button
            type="button"
            whileTap={{scale: 0.98, transition: SETTINGS_PRESS_SPRING}}
            onClick={handleWipeClick}
            className={`w-full min-h-[44px] px-4 rounded-xl text-xs font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer ${
              confirmWipe
                ? 'bg-red-600 text-white'
                : 'border border-red-500/30 text-red-600 dark:text-red-400 hover:bg-red-500/10'
            }`}
          >
            <Trash2 className="w-4 h-4" />
            <span>{confirmWipe ? t.settings.wipeConfirm : t.settings.wipeData}</span>
          </motion.button>
        </section>

        <section className="rounded-2xl glass-panel p-4 sm:p-5 space-y-2.5 sm:space-y-3 md:col-span-2">
          <div className="flex items-center gap-2">
            <Info className="w-5 h-5 text-[#C81E2B] shrink-0" />
            <h2 className="text-base font-semibold text-[#141417] dark:text-[#F5F5F7]">
              {t.settings.apiTransparencyTitle}
            </h2>
          </div>
          <ul className="space-y-2 text-xs leading-relaxed text-[#52525B] dark:text-[#A1A1AA] list-disc pl-5">
            {t.settings.apiTransparencyItems.map((item, idx) => (
              <li key={idx}>{item}</li>
            ))}
          </ul>
        </section>

        <section className="rounded-2xl glass-panel p-4 sm:p-5 md:col-span-2 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 sm:gap-4">
            <div className="flex items-start gap-3">
              <MoneroEmblem className="w-5 h-5 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h2 className="text-sm font-semibold text-[#141417] dark:text-[#F5F5F7]">
                  {t.settings.supportTitle}
                </h2>
                <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] leading-relaxed">
                  {t.settings.supportBody}
                </p>
              </div>
            </div>

            <motion.button
              type="button"
              whileTap={{scale: 0.97, transition: SETTINGS_PRESS_SPRING}}
              onClick={() => {
                emitHaptic('tap');
                setShowMoneroSupport((prev) => !prev);
              }}
              aria-expanded={showMoneroSupport}
              className="min-h-[44px] px-4 rounded-xl glass-control hover:border-[#FF6600]/60 text-xs font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            >
              {showMoneroSupport ? (
                <EyeOff className="w-4 h-4 text-[#71717A] shrink-0" />
              ) : (
                <Eye className="w-4 h-4 text-[#FF6600] shrink-0" />
              )}
              <span>
                {showMoneroSupport ? t.settings.supportHideBtn : t.settings.supportShowBtn}
              </span>
            </motion.button>
          </div>

          {showMoneroSupport && (
            <div className="pt-3.5 border-t border-black/[0.06] dark:border-white/[0.06] flex flex-col sm:flex-row items-center sm:items-start gap-4">
              <div className="p-2.5 rounded-xl bg-white border border-black/10 shrink-0 shadow-xs">
                <img
                  src={moneroQrDataUrl}
                  alt={t.settings.supportQrAlt}
                  width={156}
                  height={156}
                  className="w-36 h-36 sm:w-40 sm:h-40 block rounded-lg"
                />
              </div>

              <div className="w-full min-w-0 flex-1 space-y-2.5">
                <p className="text-xs font-medium text-[#52525B] dark:text-[#A1A1AA]">
                  {t.settings.supportAddressLabel}
                </p>

                <div className="rounded-xl glass-control p-3">
                  <p className="font-mono text-xs leading-relaxed break-all select-all text-[#141417] dark:text-[#F5F5F7]">
                    {MONERO_DONATION_ADDRESS}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <motion.button
                    type="button"
                    whileTap={{scale: 0.97, transition: SETTINGS_PRESS_SPRING}}
                    onClick={handleCopyMoneroAddress}
                    className={`min-h-[44px] px-4 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      moneroCopied
                        ? 'btn-spatial-primary'
                        : 'bg-[#141417] dark:bg-[#F5F5F7] text-white dark:text-[#141417] hover:opacity-90'
                    }`}
                  >
                    {moneroCopied ? (
                      <Check className="w-4 h-4 shrink-0" />
                    ) : (
                      <Copy className="w-4 h-4 shrink-0" />
                    )}
                    <span>
                      {moneroCopied ? t.settings.supportCopiedBtn : t.settings.supportCopyBtn}
                    </span>
                  </motion.button>

                  <a
                    href={MONERO_DONATION_URI}
                    className="min-h-[44px] px-4 rounded-xl glass-control hover:border-[#FF6600]/60 text-xs font-semibold text-[#141417] dark:text-[#F5F5F7] inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition-colors"
                  >
                    <ExternalLink className="w-3.5 h-3.5 text-[#FF6600] shrink-0" />
                    <span>{t.settings.supportOpenWalletBtn}</span>
                  </a>
                </div>
              </div>
            </div>
          )}
        </section>
      </div>

      <AnimatePresence>
        {showIOSGuide && (
          <motion.div
            initial={{opacity: 0}}
            animate={{opacity: 1}}
            exit={{opacity: 0}}
            transition={{duration: 0.16}}
            className="fixed inset-0 z-50 flex items-center justify-center glass-backdrop p-4"
            onClick={() => setShowIOSGuide(false)}
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              initial={{opacity: 0, y: 14, scale: 0.96}}
              animate={{opacity: 1, y: 0, scale: 1}}
              exit={{opacity: 0, y: 10, scale: 0.96}}
              transition={SETTINGS_CARD_SPRING}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm max-h-[88dvh] overflow-y-auto rounded-2xl glass-sheet p-5 sm:p-6 space-y-4"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-base font-bold text-[#141417] dark:text-[#F5F5F7]">
                  {t.settings.iosGuideTitle}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label={t.settings.closeBtn}
                  className="w-9 h-9 rounded-xl flex items-center justify-center text-[#71717A] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="rounded-xl glass-panel p-3.5 space-y-1.5">
                <p className="text-xs font-semibold text-[#141417] dark:text-[#F5F5F7]">
                  {t.settings.iosGuidePwaHeading}
                </p>
                <div className="space-y-1 text-xs leading-relaxed text-[#52525B] dark:text-[#A1A1AA]">
                  <p>{t.settings.iosGuideStep1}</p>
                  <p>{t.settings.iosGuideStep2}</p>
                  <p>{t.settings.iosGuideStep3}</p>
                </div>
              </div>

              <div className="rounded-xl glass-panel p-3.5 space-y-2.5">
                <p className="text-xs font-semibold text-[#141417] dark:text-[#F5F5F7]">
                  {t.settings.iosGuideIpaHeading}
                </p>
                <p className="text-xs leading-relaxed text-[#52525B] dark:text-[#A1A1AA]">
                  {t.settings.iosGuideIpaDesc}
                </p>
                <div className="flex flex-wrap gap-2">
                  <a
                    href={GITHUB_LATEST_IPA_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    download="Filmstaden-Lite.ipa"
                    className="flex-1 min-h-[44px] px-3.5 rounded-xl btn-spatial-primary text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5 shrink-0" />
                    <span>Filmstaden-Lite.ipa (v{APP_VERSION})</span>
                  </a>
                  <a
                    href={GITHUB_LATEST_IPA_SHA256_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    download="Filmstaden-Lite.ipa.sha256"
                    className="min-h-[44px] px-3 rounded-xl glass-control hover:border-[#C81E2B]/55 text-xs font-mono font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center justify-center gap-1 whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5 text-[#C81E2B] shrink-0" />
                    <span>SHA-256</span>
                  </a>
                </div>
              </div>

              <motion.button
                type="button"
                whileTap={{scale: 0.97, transition: SETTINGS_PRESS_SPRING}}
                onClick={() => setShowIOSGuide(false)}
                className="w-full min-h-[44px] rounded-xl glass-control text-sm font-medium text-[#141417] dark:text-[#F5F5F7] transition-colors cursor-pointer"
              >
                {t.settings.closeBtn}
              </motion.button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {!fdroid && (
        <AndroidReleaseModal
          open={showReleaseModal}
          lang={lang}
          isOnline={isOnline}
          t={t}
          onClose={() => setShowReleaseModal(false)}
        />
      )}
    </div>
  );
}
