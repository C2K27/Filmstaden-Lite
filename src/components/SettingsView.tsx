import {
  CheckCircle2,
  Coffee,
  Download,
  ExternalLink,
  Film,
  Globe,
  Info,
  Lock,
  Moon,
  RotateCcw,
  Shield,
  Smartphone,
  Sun,
  Trash2,
  Upload,
  WifiOff,
  X,
} from 'lucide-react';
import {type ChangeEvent, type FormEvent, useState} from 'react';
import type {TranslationBundle} from '../i18n/translations';
import {generateSalt, hashPin} from '../services/vault';
import type {
  LanguageSetting,
  ResolvedLanguage,
  ThemeSetting,
  TrailerMode,
  UserPreferences,
} from '../types/cinema';
import {AndroidReleaseModal} from './AndroidReleaseModal';

interface SettingsViewProps {
  prefs: UserPreferences;
  lang: ResolvedLanguage;
  t: TranslationBundle;
  isOnline: boolean;
  isInstallable: boolean;
  isInstalled: boolean;
  isIOS: boolean;
  isCustomCatalog: boolean;
  simulatedOffline: boolean;
  onInstallApp: () => Promise<boolean>;
  onUpdatePrefs: (patch: Partial<UserPreferences>) => void;
  onToggleSimulatedOffline: () => void;
  onExportBackup: () => void;
  onRestoreBackupJson: (rawJson: string) => void;
  onImportScheduleJson: (rawJson: string) => void;
  onResetSchedule: () => void;
  onWipeAllData: () => void;
  onNotify: (msg: string) => void;
}

export function SettingsView({
  prefs,
  lang,
  t,
  isOnline,
  isInstallable,
  isInstalled,
  isIOS,
  isCustomCatalog,
  simulatedOffline,
  onInstallApp,
  onUpdatePrefs,
  onToggleSimulatedOffline,
  onExportBackup,
  onRestoreBackupJson,
  onImportScheduleJson,
  onResetSchedule,
  onWipeAllData,
  onNotify,
}: SettingsViewProps) {
  const [pinDraft, setPinDraft] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [confirmWipe, setConfirmWipe] = useState(false);
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const [showReleaseModal, setShowReleaseModal] = useState(false);

  const hasPin = Boolean(prefs.pinHash && prefs.pinSalt);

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

  const handleRestoreFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      onRestoreBackupJson(text);
    } catch {
      onNotify(t.toasts.backupRestoreError);
    } finally {
      e.target.value = '';
    }
  };

  const handleScheduleFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      onImportScheduleJson(text);
    } catch {
      onNotify(t.toasts.scheduleImportError);
    } finally {
      e.target.value = '';
    }
  };

  const handleWipeClick = () => {
    if (confirmWipe) {
      onWipeAllData();
      setConfirmWipe(false);
    } else {
      setConfirmWipe(true);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="space-y-1">
        <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-[#141417] dark:text-[#F5F5F7]">
          {t.settings.heading}
        </h1>
        <p className="text-sm text-[#52525B] dark:text-[#A1A1AA]">{t.settings.subtitle}</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Language Section */}
        <section className="rounded-2xl bg-white dark:bg-[#1B1B1F] border border-black/[0.08] dark:border-white/[0.08] p-5 space-y-4">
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

          <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-black/[0.04] dark:bg-[#242429]">
            {(
              [
                {id: 'system', label: t.settings.langSystem},
                {id: 'sv', label: t.settings.langSv},
                {id: 'en', label: t.settings.langEn},
              ] as {id: LanguageSetting; label: string}[]
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onUpdatePrefs({language: opt.id})}
                className={`min-h-[42px] px-2 rounded-lg text-xs font-medium whitespace-nowrap truncate transition-colors cursor-pointer ${
                  prefs.language === opt.id
                    ? 'bg-white dark:bg-[#111113] text-[#141417] dark:text-[#F5F5F7] shadow-xs'
                    : 'text-[#52525B] dark:text-[#A1A1AA]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </section>

        {/* Theme Section */}
        <section className="rounded-2xl bg-white dark:bg-[#1B1B1F] border border-black/[0.08] dark:border-white/[0.08] p-5 space-y-4">
          <div className="flex items-start gap-3">
            {prefs.theme === 'light' ? (
              <Sun className="w-5 h-5 text-[#C81E2B] shrink-0 mt-0.5" />
            ) : (
              <Moon className="w-5 h-5 text-[#C81E2B] shrink-0 mt-0.5" />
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

          <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-black/[0.04] dark:bg-[#242429]">
            {(
              [
                {id: 'dark', label: t.settings.themeDark},
                {id: 'light', label: t.settings.themeLight},
                {id: 'system', label: t.settings.themeSystem},
              ] as {id: ThemeSetting; label: string}[]
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onUpdatePrefs({theme: opt.id})}
                className={`min-h-[42px] px-2 rounded-lg text-xs font-medium whitespace-nowrap truncate transition-colors cursor-pointer ${
                  prefs.theme === opt.id
                    ? 'bg-white dark:bg-[#111113] text-[#141417] dark:text-[#F5F5F7] shadow-xs'
                    : 'text-[#52525B] dark:text-[#A1A1AA]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </section>

        {/* Trailers & Playback Preferences */}
        <section className="rounded-2xl bg-white dark:bg-[#1B1B1F] border border-black/[0.08] dark:border-white/[0.08] p-5 space-y-4 md:col-span-2">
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

          <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-black/[0.04] dark:bg-[#242429]">
            {(
              [
                {id: 'click', label: t.showtimes.trailerModeClick},
                {id: 'auto', label: t.showtimes.trailerModeAuto},
                {id: 'off', label: t.showtimes.trailerModeOff},
              ] as {id: TrailerMode; label: string}[]
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onUpdatePrefs({trailerMode: opt.id})}
                className={`min-h-[42px] px-2 rounded-lg text-xs font-medium whitespace-nowrap truncate transition-colors cursor-pointer ${
                  prefs.trailerMode === opt.id
                    ? 'bg-white dark:bg-[#111113] text-[#141417] dark:text-[#F5F5F7] shadow-xs'
                    : 'text-[#52525B] dark:text-[#A1A1AA]'
                }`}
              >
                {opt.label}
              </button>
            ))}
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
                className={`w-12 h-7 shrink-0 rounded-full p-0.5 transition-colors cursor-pointer ${
                  prefs.trailerMuted ? 'bg-[#C81E2B]' : 'bg-zinc-300 dark:bg-zinc-700'
                }`}
              >
                <span
                  className={`block w-6 h-6 rounded-full bg-white shadow-xs transition-transform ${
                    prefs.trailerMuted ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          )}
        </section>

        {/* Install Phone / Desktop PWA */}
        <section className="rounded-2xl bg-white dark:bg-[#1B1B1F] border border-black/[0.08] dark:border-white/[0.08] p-5 space-y-4 md:col-span-2">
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
            {isInstalled && (
              <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{t.settings.installedNote}</span>
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2.5">
              {!isInstalled && isInstallable && (
                <button
                  type="button"
                  onClick={() => onInstallApp()}
                  className="min-h-[46px] px-4 rounded-xl bg-[#C81E2B] hover:bg-[#B01824] text-white text-sm font-medium inline-flex items-center justify-center gap-2 whitespace-nowrap transition-colors cursor-pointer"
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
                    ? 'bg-[#F6F6F8] dark:bg-[#242429] border border-black/10 dark:border-white/10 hover:border-[#C81E2B] text-[#141417] dark:text-[#F5F5F7]'
                    : 'bg-[#C81E2B] hover:bg-[#B01824] text-white'
                }`}
              >
                <Smartphone className="w-4 h-4 shrink-0" />
                <span>{t.settings.downloadApkBtn}</span>
              </button>

              {!isInstalled && isIOS && (
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(true)}
                  className="min-h-[46px] px-4 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] text-sm font-medium text-[#141417] dark:text-[#F5F5F7] hover:bg-black/[0.07] dark:hover:bg-white/[0.09] whitespace-nowrap transition-colors cursor-pointer"
                >
                  {t.settings.installIosBtn}
                </button>
              )}
            </div>

            {!isInstalled && !isInstallable && !isIOS && (
              <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
                {t.settings.installAndroidHint}
              </p>
            )}
          </div>

          {/* Offline Resilience Simulator */}
          <div className="pt-3 border-t border-black/[0.07] dark:border-white/[0.07] flex items-center justify-between gap-4">
            <div className="flex items-start gap-2.5">
              <WifiOff className="w-4 h-4 text-[#71717A] shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-medium text-[#141417] dark:text-[#F5F5F7]">
                  {t.offline.simulateOffline}
                </p>
                <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
                  {t.offline.simulateHint}
                </p>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={simulatedOffline}
              onClick={onToggleSimulatedOffline}
              className={`w-12 h-7 shrink-0 rounded-full p-0.5 transition-colors cursor-pointer ${
                simulatedOffline ? 'bg-[#C81E2B]' : 'bg-zinc-300 dark:bg-zinc-700'
              }`}
            >
              <span
                className={`block w-6 h-6 rounded-full bg-white shadow-xs transition-transform ${
                  simulatedOffline ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        </section>

        {/* Privacy & Ticket Protection */}
        <section className="rounded-2xl bg-white dark:bg-[#1B1B1F] border border-black/[0.08] dark:border-white/[0.08] p-5 space-y-5">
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
              className={`w-12 h-7 shrink-0 rounded-full p-0.5 transition-colors cursor-pointer ${
                prefs.privacyBlurDefault ? 'bg-[#C81E2B]' : 'bg-zinc-300 dark:bg-zinc-700'
              }`}
            >
              <span
                className={`block w-6 h-6 rounded-full bg-white shadow-xs transition-transform ${
                  prefs.privacyBlurDefault ? 'translate-x-5' : 'translate-x-0'
                }`}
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
                className="min-h-[44px] px-4 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] text-xs font-medium text-[#141417] dark:text-[#F5F5F7] hover:bg-black/[0.07] dark:hover:bg-white/[0.09] transition-colors cursor-pointer"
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
                  className="w-28 h-11 px-3 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] border border-black/10 dark:border-white/10 text-sm font-mono text-center tracking-widest text-[#141417] dark:text-[#F5F5F7] focus:outline-none focus:border-[#C81E2B]"
                />
                <button
                  type="submit"
                  className="min-h-[44px] px-4 rounded-xl bg-[#C81E2B] hover:bg-[#B01824] text-white text-xs font-medium transition-colors cursor-pointer"
                >
                  {t.settings.setPinBtn}
                </button>
              </form>
            )}
            {pinError && <p className="text-xs text-red-600 dark:text-red-400">{pinError}</p>}
          </div>
        </section>

        {/* Local Storage & Backup */}
        <section className="rounded-2xl bg-white dark:bg-[#1B1B1F] border border-black/[0.08] dark:border-white/[0.08] p-5 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-[#141417] dark:text-[#F5F5F7]">
              {t.settings.dataTitle}
            </h2>
            <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] mt-0.5 leading-relaxed">
              {t.settings.dataBody}
            </p>
          </div>

          <div className="space-y-2.5">
            <button
              type="button"
              onClick={onExportBackup}
              className="w-full min-h-[44px] px-4 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] hover:bg-black/[0.07] dark:hover:bg-white/[0.09] text-xs font-medium text-[#141417] dark:text-[#F5F5F7] flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>{t.settings.exportBackup}</span>
            </button>

            <label className="w-full min-h-[44px] px-4 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] hover:bg-black/[0.07] dark:hover:bg-white/[0.09] text-xs font-medium text-[#141417] dark:text-[#F5F5F7] flex items-center justify-center gap-2 transition-colors cursor-pointer">
              <Upload className="w-4 h-4" />
              <span>{t.settings.restoreBackup}</span>
              <input
                type="file"
                accept="application/json,.json"
                onChange={handleRestoreFile}
                className="sr-only"
              />
            </label>

            <label className="w-full min-h-[44px] px-4 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] hover:bg-black/[0.07] dark:hover:bg-white/[0.09] text-xs font-medium text-[#141417] dark:text-[#F5F5F7] flex items-center justify-center gap-2 transition-colors cursor-pointer">
              <Upload className="w-4 h-4" />
              <span>{t.settings.importSchedule}</span>
              <input
                type="file"
                accept="application/json"
                onChange={handleScheduleFile}
                className="sr-only"
              />
            </label>

            {isCustomCatalog && (
              <button
                type="button"
                onClick={onResetSchedule}
                className="w-full min-h-[44px] px-4 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] text-xs font-medium text-[#141417] dark:text-[#F5F5F7] flex items-center justify-center gap-2 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                <span>{t.settings.resetSchedule}</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleWipeClick}
              className={`w-full min-h-[44px] px-4 rounded-xl text-xs font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                confirmWipe
                  ? 'bg-red-600 text-white'
                  : 'border border-red-500/30 text-red-600 dark:text-red-400 hover:bg-red-500/10'
              }`}
            >
              <Trash2 className="w-4 h-4" />
              <span>{confirmWipe ? t.settings.wipeConfirm : t.settings.wipeData}</span>
            </button>
          </div>
        </section>

        {/* Transparency & API Limitations */}
        <section className="rounded-2xl bg-white dark:bg-[#1B1B1F] border border-black/[0.08] dark:border-white/[0.08] p-5 space-y-3 md:col-span-2">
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

        {/* Optional Support (Quiet, Non-Intrusive) */}
        <section className="rounded-2xl bg-white dark:bg-[#1B1B1F] border border-black/[0.08] dark:border-white/[0.08] p-5 md:col-span-2 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <Coffee className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-[#141417] dark:text-[#F5F5F7]">
                {t.settings.supportTitle}
              </h2>
              <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] leading-relaxed">
                {t.settings.supportBody}
              </p>
            </div>
          </div>

          <a
            href="https://buymeacoffee.com/zhmurki"
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[44px] px-4 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] border border-black/10 dark:border-white/10 hover:border-amber-500/60 text-xs font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition-colors"
          >
            <Coffee className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>{t.settings.supportBtn}</span>
            <ExternalLink className="w-3.5 h-3.5 text-[#71717A] shrink-0" />
          </a>
        </section>
      </div>

      {/* iOS Safari Install Guide Modal */}
      {showIOSGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4"
          onClick={() => setShowIOSGuide(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#1B1B1F] border border-black/10 dark:border-white/10 p-6 space-y-4"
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
            <div className="space-y-2 text-sm text-[#52525B] dark:text-[#A1A1AA]">
              <p>{t.settings.iosGuideStep1}</p>
              <p>{t.settings.iosGuideStep2}</p>
              <p>{t.settings.iosGuideStep3}</p>
            </div>
            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="w-full min-h-[44px] rounded-xl bg-[#C81E2B] text-white text-sm font-medium cursor-pointer"
            >
              {t.settings.closeBtn}
            </button>
          </div>
        </div>
      )}
      {/* Android APK GitHub Release Inspector Modal */}
      <AndroidReleaseModal
        open={showReleaseModal}
        lang={lang}
        isOnline={isOnline}
        t={t}
        onClose={() => setShowReleaseModal(false)}
      />
    </div>
  );
}
