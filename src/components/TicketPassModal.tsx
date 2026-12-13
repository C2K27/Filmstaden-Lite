import {CalendarPlus, CheckCircle2, Lock, Sun, X} from 'lucide-react';
import {type FormEvent, useEffect, useRef, useState} from 'react';
import {formatFullDate, type TranslationBundle} from '../i18n/translations';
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
  onExportCalendar: (ticket: StoredTicket) => void;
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
  onExportCalendar,
  onClose,
}: TicketPassModalProps) {
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState(false);
  const [unlocked, setUnlocked] = useState(false);
  const [revealed, setRevealed] = useState(!privacyBlurDefault);
  const [wakeActive, setWakeActive] = useState(false);
  const wakeLockRef = useRef<WakeLockSentinelLike | null>(null);

  const requiresPin = Boolean(pinHash && pinSalt);

  useEffect(() => {
    setPinInput('');
    setPinError(false);
    setUnlocked(!requiresPin);
    setRevealed(!privacyBlurDefault);
    setWakeActive(false);

    return () => {
      if (wakeLockRef.current) {
        wakeLockRef.current.release().catch(() => {});
        wakeLockRef.current = null;
      }
    };
  }, [ticket, requiresPin, privacyBlurDefault]);

  if (!ticket) return null;

  const toggleWakeLock = async () => {
    const nav = navigator as unknown as {
      wakeLock?: {request: (type: 'screen') => Promise<WakeLockSentinelLike>};
    };
    if (wakeActive && wakeLockRef.current) {
      await wakeLockRef.current.release().catch(() => {});
      wakeLockRef.current = null;
      setWakeActive(false);
      return;
    }
    if (nav.wakeLock) {
      try {
        wakeLockRef.current = await nav.wakeLock.request('screen');
        setWakeActive(true);
      } catch {
        setWakeActive(false);
      }
    }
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

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t.tickets.passTitle}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-3xl bg-white dark:bg-[#1B1B1F] border border-black/10 dark:border-white/10 overflow-hidden shadow-2xl"
      >
        {/* Top Crimson Header Strip */}
        <div className="px-5 py-4 bg-[#C81E2B] text-white flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-medium opacity-85">{t.tickets.passTitle}</p>
            <h2 className="text-base font-bold truncate">{ticket.movieTitle}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.settings.closeBtn}
            className="w-10 h-10 shrink-0 rounded-xl flex items-center justify-center bg-white/15 hover:bg-white/25 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-5">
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
                <p className="pt-1 text-xs font-medium text-emerald-700 dark:text-emerald-400 inline-flex items-center justify-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{t.offline.readyLabel}</span>
                </p>
              </div>

              <div className="space-y-2">
                <div className="flex gap-2">
                  {'wakeLock' in navigator && (
                    <button
                      type="button"
                      onClick={toggleWakeLock}
                      className={`flex-1 min-h-[44px] px-3 rounded-xl text-xs font-medium inline-flex items-center justify-center gap-1.5 border transition-colors cursor-pointer ${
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
                  <button
                    type="button"
                    onClick={() => onExportCalendar(ticket)}
                    className="flex-1 min-h-[44px] px-3 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] hover:bg-black/[0.07] dark:hover:bg-white/[0.09] text-xs font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <CalendarPlus className="w-4 h-4 text-[#C81E2B] shrink-0" />
                    <span className="truncate">{t.tickets.addToCalendar}</span>
                  </button>
                </div>
                <p className="text-[11px] text-center text-[#71717A]">{t.tickets.brightnessTip}</p>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
