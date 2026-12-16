import {CheckCircle2, Clock, Lock, Maximize2, Minimize2, Sun, X} from 'lucide-react';
import {type FormEvent, useCallback, useEffect, useRef, useState} from 'react';
import {formatFullDate, type TranslationBundle} from '../i18n/translations';
import {formatTicketShowtimeCountdown} from '../services/countdown';
import {hashPin} from '../services/vault';
import type {ResolvedLanguage, StoredTicket} from '../types/cinema';
import {QrCodeView} from './QrCodeView';

interface TicketPassModalProps {
  ticket: StoredTicket | null;
  lang: ResolvedLanguage;
  t: TranslationBundle;
  privacyBlurDefault: boolean;
  pinHash?: string;
  pinSalt?: string;
  onClose: () => void;
}

interface WakeLockSentinelLike {
  release: () => Promise<void>;
}

export function TicketPassModal({
  ticket,
  lang,
  t,
  privacyBlurDefault,
  pinHash,
  pinSalt,
  onClose,
}: TicketPassModalProps) {
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState(false);
  const [unlocked, setUnlocked] = useState(false);
  const [revealed, setRevealed] = useState(!privacyBlurDefault);
  const [wakeActive, setWakeActive] = useState(false);
  const [gateMode, setGateMode] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const wakeLockRef = useRef<WakeLockSentinelLike | null>(null);

  const requiresPin = Boolean(pinHash && pinSalt);

  const releaseWakeLock = useCallback(async () => {
    if (wakeLockRef.current) {
      await wakeLockRef.current.release().catch(() => {});
      wakeLockRef.current = null;
    }
    setWakeActive(false);
  }, []);

  const requestWakeLock = useCallback(async () => {
    const nav = navigator as unknown as {
      wakeLock?: {request: (type: 'screen') => Promise<WakeLockSentinelLike>};
    };
    if (!nav.wakeLock || wakeLockRef.current) return;
    try {
      wakeLockRef.current = await nav.wakeLock.request('screen');
      setWakeActive(true);
    } catch {
      setWakeActive(false);
    }
  }, []);

  useEffect(() => {
    setPinInput('');
    setPinError(false);
    setUnlocked(!requiresPin);
    setRevealed(!privacyBlurDefault);
    setGateMode(false);
    releaseWakeLock();

    return () => {
      if (wakeLockRef.current) {
        wakeLockRef.current.release().catch(() => {});
        wakeLockRef.current = null;
      }
    };
  }, [ticket, requiresPin, privacyBlurDefault, releaseWakeLock]);

  // Refresh live showtime countdown every 30s while open
  useEffect(() => {
    if (!ticket) return;
    setNowTick(Date.now());
    const id = window.setInterval(() => setNowTick(Date.now()), 30000);
    return () => window.clearInterval(id);
  }, [ticket]);

  // Escape exits Gate Mode first, then closes pass
  useEffect(() => {
    if (!ticket) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (gateMode) {
          setGateMode(false);
          releaseWakeLock();
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [ticket, gateMode, onClose, releaseWakeLock]);

  if (!ticket) return null;

  const countdown = formatTicketShowtimeCountdown(
    ticket.dateISO,
    ticket.time,
    lang,
    new Date(nowTick),
  );

  const toggleWakeLock = async () => {
    if (wakeActive) {
      await releaseWakeLock();
    } else {
      await requestWakeLock();
    }
  };

  const enterGateMode = async () => {
    setRevealed(true);
    setGateMode(true);
    await requestWakeLock();
  };

  const exitGateMode = async () => {
    setGateMode(false);
    await releaseWakeLock();
  };

  const handlePinSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!pinHash || !pinSalt) return;
    const computed = await hashPin(pinInput.trim(), pinSalt);
    if (computed === pinHash) {
      setUnlocked(true);
      setRevealed(true);
      setPinError(false);
    } else {
      setPinError(true);
    }
  };

  // Pure-Black AMOLED Cinema Gate Mode (full-screen, zero glare, max QR contrast)
  if (gateMode && unlocked) {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t.tickets.gateModeBtn}
        className="fixed inset-0 z-50 bg-black text-white flex flex-col justify-between px-4 sm:px-8 pt-[calc(1rem+var(--app-safe-top))] pb-[calc(1rem+var(--app-safe-bottom))] sm:py-8 overflow-y-auto"
      >
        <div className="max-w-md w-full mx-auto flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-medium text-zinc-400 truncate">
              {ticket.theaterName}
              {ticket.cityLabel ? `, ${ticket.cityLabel}` : ''}
            </p>
            <h2 className="text-lg font-bold text-white truncate">{ticket.movieTitle}</h2>
          </div>

          <button
            type="button"
            onClick={exitGateMode}
            className="min-h-[44px] px-3.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/15 text-xs font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Minimize2 className="w-4 h-4 shrink-0" />
            <span>{t.tickets.gateModeExit}</span>
          </button>
        </div>

        <div className="max-w-md w-full mx-auto my-auto py-4 sm:py-6 flex flex-col items-center gap-4 sm:gap-6 text-center">
          {/* Oversized Tabular Hall · Row · Seat Banner */}
          <div className="w-full grid grid-cols-3 gap-3 py-4 border-y border-white/15">
            <div>
              <p className="text-xs text-zinc-400">{t.tickets.hallLabel}</p>
              <p className="text-2xl sm:text-3xl font-mono tabular-nums font-bold text-white mt-0.5">
                {ticket.hall}
              </p>
            </div>
            <div>
              <p className="text-xs text-zinc-400">{t.tickets.rowLabel}</p>
              <p className="text-2xl sm:text-3xl font-mono tabular-nums font-bold text-white mt-0.5">
                {ticket.row}
              </p>
            </div>
            <div>
              <p className="text-xs text-zinc-400">{t.tickets.seatLabel}</p>
              <p className="text-2xl sm:text-3xl font-mono tabular-nums font-bold text-white mt-0.5">
                {ticket.seat}
              </p>
            </div>
          </div>

          {/* High-Contrast Crisp White QR Frame */}
          <div className="p-4 rounded-3xl bg-white">
            <QrCodeView
              payload={ticket.qrPayload}
              fallbackImageUrl={ticket.qrImageDataUrl}
              size={270}
              masked={false}
              alt={ticket.movieTitle}
            />
          </div>

          <div className="space-y-1.5">
            <p className="text-sm font-mono tabular-nums text-zinc-200">
              {formatFullDate(ticket.dateISO, lang)} · {ticket.time}
            </p>
            {countdown && (
              <p className="text-xs font-mono tabular-nums font-semibold text-emerald-400">
                {countdown.label}
              </p>
            )}
            <p className="text-xs font-mono tabular-nums text-zinc-400">
              {t.tickets.bookingRefLabel}: {ticket.bookingRef}
            </p>
          </div>
        </div>

        <div className="max-w-md w-full mx-auto flex items-center justify-center gap-3 text-xs text-zinc-400">
          {wakeActive && (
            <span className="inline-flex items-center gap-1.5 text-amber-300">
              <Sun className="w-3.5 h-3.5 shrink-0" />
              <span>{t.tickets.wakeLockOn}</span>
            </span>
          )}
          <span className="text-zinc-500">{t.tickets.brightnessTip}</span>
        </div>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm px-3.5 sm:px-4 pt-[calc(0.75rem+var(--app-safe-top))] pb-[calc(0.75rem+var(--app-safe-bottom))]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t.tickets.passTitle}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm max-h-[88dvh] flex flex-col rounded-3xl bg-white dark:bg-[#1B1B1F] border border-black/10 dark:border-white/10 overflow-hidden shadow-2xl"
      >
        {/* Top Crimson Header Strip */}
        <div className="px-5 py-3.5 sm:py-4 bg-[#C81E2B] text-white flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <p className="text-xs font-medium opacity-85">{t.tickets.passTitle}</p>
            <h2 className="text-base font-bold truncate">{ticket.movieTitle}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.settings.closeBtn}
            className="w-11 h-11 shrink-0 rounded-xl flex items-center justify-center bg-white/15 hover:bg-white/25 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 sm:p-6 space-y-4 sm:space-y-5 overflow-y-auto">
          {!unlocked ? (
            <form onSubmit={handlePinSubmit} className="space-y-4 text-center py-4">
              <div className="w-12 h-12 rounded-2xl bg-[#C81E2B]/12 text-[#C81E2B] dark:text-[#FF7A85] flex items-center justify-center mx-auto">
                <Lock className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-semibold text-[#141417] dark:text-[#F5F5F7]">
                  {t.tickets.pinRequiredTitle}
                </h3>
                <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
                  {t.tickets.pinRequiredBody}
                </p>
              </div>
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                value={pinInput}
                onChange={(e) => {
                  setPinInput(e.target.value.replace(/\D/g, ''));
                  setPinError(false);
                }}
                placeholder="••••"
                autoFocus
                className="w-36 h-12 mx-auto block text-center font-mono text-xl tracking-[0.4em] rounded-xl bg-[#F6F6F8] dark:bg-[#242429] border border-black/15 dark:border-white/15 text-[#141417] dark:text-[#F5F5F7] focus:outline-none focus:border-[#C81E2B]"
              />
              {pinError && (
                <p className="text-xs text-red-600 dark:text-red-400">{t.tickets.pinInvalid}</p>
              )}
              <button
                type="submit"
                className="w-full min-h-[46px] rounded-xl bg-[#C81E2B] hover:bg-[#B01824] text-white text-sm font-medium transition-colors cursor-pointer"
              >
                {t.tickets.unlockBtn}
              </button>
            </form>
          ) : (
            <>
              <div className="flex flex-col items-center gap-3">
                <QrCodeView
                  payload={ticket.qrPayload}
                  fallbackImageUrl={ticket.qrImageDataUrl}
                  size={236}
                  masked={!revealed}
                  onReveal={() => setRevealed(true)}
                  revealLabel={t.tickets.revealQr}
                  alt={ticket.movieTitle}
                  className="shadow-sm border border-black/10"
                />

                <p className="text-xs font-mono tabular-nums text-[#52525B] dark:text-[#A1A1AA]">
                  {t.tickets.bookingRefLabel}: {ticket.bookingRef}
                </p>
              </div>

              <div className="grid grid-cols-3 gap-2 py-3.5 border-y border-black/[0.08] dark:border-white/[0.08] text-center">
                <div>
                  <p className="text-[11px] text-[#71717A]">{t.tickets.hallLabel}</p>
                  <p className="text-base font-mono tabular-nums font-semibold text-[#141417] dark:text-[#F5F5F7]">
                    {ticket.hall}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-[#71717A]">{t.tickets.rowLabel}</p>
                  <p className="text-base font-mono tabular-nums font-semibold text-[#141417] dark:text-[#F5F5F7]">
                    {ticket.row}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-[#71717A]">{t.tickets.seatLabel}</p>
                  <p className="text-base font-mono tabular-nums font-semibold text-[#141417] dark:text-[#F5F5F7]">
                    {ticket.seat}
                  </p>
                </div>
              </div>

              <div className="space-y-1 text-center">
                <p className="text-sm font-semibold text-[#141417] dark:text-[#F5F5F7]">
                  {ticket.theaterName}
                  {ticket.cityLabel ? `, ${ticket.cityLabel}` : ''}
                </p>
                <p className="text-xs font-mono tabular-nums text-[#52525B] dark:text-[#A1A1AA]">
                  {formatFullDate(ticket.dateISO, lang)} · {ticket.time}
                </p>
                <div className="pt-1 flex items-center justify-center flex-wrap gap-x-2.5 gap-y-1 text-xs">
                  {countdown && (
                    <span
                      className={`inline-flex items-center gap-1 font-mono tabular-nums font-semibold ${
                        countdown.isImminent
                          ? 'text-[#C81E2B] dark:text-[#FF7A85]'
                          : 'text-[#27272A] dark:text-[#D4D4D8]'
                      }`}
                    >
                      <Clock className="w-3.5 h-3.5 shrink-0" />
                      <span>{countdown.label}</span>
                    </span>
                  )}
                  <span className="font-medium text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>{t.offline.readyLabel}</span>
                  </span>
                </div>
              </div>

              <div className="space-y-2">
                <button
                  type="button"
                  onClick={enterGateMode}
                  className="w-full min-h-[46px] px-4 rounded-xl bg-[#141417] hover:bg-black dark:bg-[#F5F5F7] dark:hover:bg-white text-white dark:text-[#111113] text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Maximize2 className="w-4 h-4 shrink-0" />
                  <span>{t.tickets.gateModeBtn}</span>
                </button>

                {'wakeLock' in navigator && (
                  <button
                    type="button"
                    onClick={toggleWakeLock}
                    className={`w-full min-h-[44px] px-3 rounded-xl text-xs font-medium inline-flex items-center justify-center gap-1.5 border transition-colors cursor-pointer ${
                      wakeActive
                        ? 'bg-amber-500/15 border-amber-500/40 text-amber-700 dark:text-amber-300'
                        : 'bg-[#F6F6F8] dark:bg-[#242429] border-transparent text-[#141417] dark:text-[#F5F5F7]'
                    }`}
                  >
                    <Sun className="w-4 h-4 shrink-0" />
                    <span className="truncate">
                      {wakeActive ? t.tickets.wakeLockOn : t.tickets.wakeLockOff}
                    </span>
                  </button>
                )}
                <p className="text-[11px] text-center text-[#71717A]">{t.tickets.brightnessTip}</p>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
