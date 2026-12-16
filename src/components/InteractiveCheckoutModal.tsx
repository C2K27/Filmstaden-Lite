import {
  Accessibility,
  AlertTriangle,
  ArrowLeft,
  Check,
  Clock,
  ExternalLink,
  RotateCcw,
  ShieldCheck,
  Ticket,
  X,
} from 'lucide-react';
import {AnimatePresence, motion} from 'motion/react';
import {type MouseEvent, useEffect, useMemo, useState} from 'react';
import {OFFICIAL_LINKS} from '../data/catalog';
import {formatFullDate, toLocalISODate, type TranslationBundle} from '../i18n/translations';
import {
  handleFilmstadenLinkClick,
  isAllowedFilmstadenUrl,
  isAndroidPrivateCheckoutAvailable,
  openFilmstadenBooking,
} from '../services/checkout';
import {playSeatSound, triggerSeatHaptic} from '../services/feedback';
import type {
  HapticsMode,
  HapticsStrength,
  ResolvedLanguage,
  ScreeningFormat,
  Theater,
} from '../types/cinema';
import type {TicketImportPrefill} from './TicketImportModal';

export interface CheckoutLaunchContext {
  movieTitle: string;
  posterUrl?: string | null;
  theaterId?: string;
  dateISO?: string;
  time?: string;
  format?: ScreeningFormat;
  hallNumber?: number;
  officialUrl: string;
}

interface InteractiveCheckoutModalProps {
  context: CheckoutLaunchContext | null;
  theaters: Theater[];
  lang: ResolvedLanguage;
  t: TranslationBundle;
  hapticsMode: HapticsMode;
  hapticsStrength: HapticsStrength;
  seatSoundEnabled: boolean;
  onClose: () => void;
  onImportPurchasedTicket: (prefill: TicketImportPrefill) => void;
}

type CheckoutStep = 'seats' | 'review';
type SeatTier = 'standard' | 'vip' | 'wheelchair';

interface SeatNode {
  id: string;
  row: string;
  number: number;
  tier: SeatTier;
  occupied: boolean;
  priceSek: number;
}

const SESSION_DURATION_SECONDS = 10 * 60; // 10:00
const WARNING_THRESHOLD_SECONDS = 2 * 60; // 02:00
const MAX_SEATS = 6;
const ROWS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] as const;
const SEATS_PER_ROW = 10;
const DEFAULT_SHOWTIMES = ['15:30', '18:00', '20:30', '21:45'];

const SHEET_SPRING = {
  type: 'spring' as const,
  stiffness: 380,
  damping: 32,
  mass: 0.9,
};

const SEAT_TAP_SPRING = {
  type: 'spring' as const,
  stiffness: 560,
  damping: 26,
};

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function getBasePriceSek(format: ScreeningFormat): number {
  switch (format) {
    case 'VIP':
      return 235;
    case 'IMAX':
      return 205;
    case 'Dolby Atmos':
      return 185;
    case '3D':
      return 175;
    default:
      return 155;
  }
}

function buildAuditoriumSeats(seedKey: string, format: ScreeningFormat): SeatNode[][] {
  const basePrice = getBasePriceSek(format);
  const seed = hashSeed(seedKey);

  return ROWS.map((row, rowIdx) => {
    const rowSeats: SeatNode[] = [];
    for (let num = 1; num <= SEATS_PER_ROW; num++) {
      const seatId = `${row}${num}`;
      const isWheelchair = row === 'A' && (num === 1 || num === SEATS_PER_ROW);
      const isVip = format === 'VIP' || row === 'G' || row === 'H';
      const tier: SeatTier = isWheelchair ? 'wheelchair' : isVip ? 'vip' : 'standard';

      const cellHash = hashSeed(`${seed}:${rowIdx}:${num}`) % 100;
      const isCenter = num >= 3 && num <= 8;
      const isPrimeRow = rowIdx >= 3 && rowIdx <= 5;
      const threshold = isWheelchair
        ? 12
        : isPrimeRow && isCenter
          ? 44
          : isCenter
            ? 28
            : 16;

      const forceOpen =
        (row === 'D' && (num === 5 || num === 6)) ||
        (row === 'E' && (num === 4 || num === 5));

      const occupied = !forceOpen && cellHash < threshold;
      const priceSek = tier === 'vip' && format !== 'VIP' ? basePrice + 35 : basePrice;

      rowSeats.push({
        id: seatId,
        row,
        number: num,
        tier,
        occupied,
        priceSek,
      });
    }
    return rowSeats;
  });
}

function formatTimer(seconds: number): string {
  const clamped = Math.max(0, seconds);
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatSelectedSeatGroups(seats: SeatNode[], rowPrefix: string): string {
  if (seats.length === 0) return '';
  const byRow = new Map<string, number[]>();
  for (const s of seats) {
    const list = byRow.get(s.row) || [];
    list.push(s.number);
    byRow.set(s.row, list);
  }
  return Array.from(byRow.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([row, nums]) => `${rowPrefix} ${row} · ${nums.sort((a, b) => a - b).join(', ')}`)
    .join(' / ');
}

export function InteractiveCheckoutModal({
  context,
  theaters,
  lang,
  t,
  hapticsMode,
  hapticsStrength,
  seatSoundEnabled,
  onClose,
  onImportPurchasedTicket,
}: InteractiveCheckoutModalProps) {
  const isOpen = Boolean(context);
  const [step, setStep] = useState<CheckoutStep>('seats');
  const [direction, setDirection] = useState<1 | -1>(1);
  const [remainingSeconds, setRemainingSeconds] = useState(SESSION_DURATION_SECONDS);
  const [selectedSeatIds, setSelectedSeatIds] = useState<string[]>([]);
  const [maxSeatsNotice, setMaxSeatsNotice] = useState(false);

  const [selectedTheaterId, setSelectedTheaterId] = useState<string>('');
  const [selectedTime, setSelectedTime] = useState<string>('18:00');
  const [selectedFormat, setSelectedFormat] = useState<ScreeningFormat>('Standard');
  const [selectedDateISO, setSelectedDateISO] = useState<string>(() => toLocalISODate(new Date()));

  const isAndroidApk = useMemo(() => isAndroidPrivateCheckoutAvailable(), []);

  useEffect(() => {
    if (!context) return;
    const matchedTheater =
      theaters.find((th) => th.id === context.theaterId) || theaters[0] || null;
    const initialFormat: ScreeningFormat =
      context.format && matchedTheater?.formats.includes(context.format)
        ? context.format
        : matchedTheater?.formats[0] || 'Standard';

    setSelectedTheaterId(matchedTheater?.id || '');
    setSelectedFormat(initialFormat);
    setSelectedTime(context.time || '18:00');
    setSelectedDateISO(context.dateISO || toLocalISODate(new Date()));
    setSelectedSeatIds([]);
    setMaxSeatsNotice(false);
    setStep('seats');
    setDirection(1);
    setRemainingSeconds(SESSION_DURATION_SECONDS);
  }, [context, theaters]);

  // 10-minute seat-hold countdown timer
  useEffect(() => {
    if (!isOpen) return;
    const interval = window.setInterval(() => {
      setRemainingSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(interval);
  }, [isOpen]);

  // Release selected seats automatically upon session expiry
  useEffect(() => {
    if (remainingSeconds === 0) {
      setSelectedSeatIds([]);
      setMaxSeatsNotice(false);
    }
  }, [remainingSeconds]);

  // Escape key closes modal
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const activeTheater = useMemo(
    () => theaters.find((th) => th.id === selectedTheaterId) || theaters[0] || null,
    [theaters, selectedTheaterId],
  );

  const availableFormats: ScreeningFormat[] = useMemo(
    () => (activeTheater?.formats.length ? activeTheater.formats : ['Standard']),
    [activeTheater],
  );

  const showtimeOptions = useMemo(() => {
    if (context?.time && !DEFAULT_SHOWTIMES.includes(context.time)) {
      return [context.time, ...DEFAULT_SHOWTIMES].sort();
    }
    return DEFAULT_SHOWTIMES;
  }, [context?.time]);

  const hallNumber = useMemo(() => {
    if (context?.hallNumber) return context.hallNumber;
    const maxScreens = activeTheater?.screensCount || 6;
    const seed = hashSeed(
      `${context?.movieTitle || ''}:${selectedTheaterId}:${selectedTime}:${selectedFormat}`,
    );
    return (seed % Math.max(1, maxScreens)) + 1;
  }, [
    context?.hallNumber,
    context?.movieTitle,
    activeTheater?.screensCount,
    selectedTheaterId,
    selectedTime,
    selectedFormat,
  ]);

  const seatRows = useMemo(() => {
    const seedKey = `${context?.movieTitle || 'film'}:${selectedTheaterId}:${selectedDateISO}:${selectedTime}:${selectedFormat}`;
    return buildAuditoriumSeats(seedKey, selectedFormat);
  }, [context?.movieTitle, selectedTheaterId, selectedDateISO, selectedTime, selectedFormat]);

  const seatLookup = useMemo(() => {
    const map = new Map<string, SeatNode>();
    for (const row of seatRows) {
      for (const seat of row) {
        map.set(seat.id, seat);
      }
    }
    return map;
  }, [seatRows]);

  useEffect(() => {
    setSelectedSeatIds((prev) =>
      prev.filter((id) => {
        const node = seatLookup.get(id);
        return node && !node.occupied;
      }),
    );
  }, [seatLookup]);

  const selectedSeats = useMemo(
    () =>
      selectedSeatIds
        .map((id) => seatLookup.get(id))
        .filter((s): s is SeatNode => Boolean(s))
        .sort((a, b) => a.row.localeCompare(b.row) || a.number - b.number),
    [selectedSeatIds, seatLookup],
  );

  const totalPriceSek = useMemo(
    () => selectedSeats.reduce((sum, s) => sum + s.priceSek, 0),
    [selectedSeats],
  );

  const isExpired = remainingSeconds === 0;
  const isWarning = remainingSeconds > 0 && remainingSeconds < WARNING_THRESHOLD_SECONDS;
  const timerProgress = Math.max(0, Math.min(1, remainingSeconds / SESSION_DURATION_SECONDS));

  const safeOfficialUrl = useMemo(() => {
    const candidate = context?.officialUrl || activeTheater?.officialUrl || OFFICIAL_LINKS.movies;
    return isAllowedFilmstadenUrl(candidate) ? candidate : OFFICIAL_LINKS.movies;
  }, [context?.officialUrl, activeTheater?.officialUrl]);

  const handleToggleSeat = (seat: SeatNode) => {
    if (isExpired) return;
    if (seat.occupied) {
      triggerSeatHaptic(hapticsMode, 'warning', hapticsStrength);
      playSeatSound(seatSoundEnabled, 'warning');
      return;
    }

    const alreadySelected = selectedSeatIds.includes(seat.id);
    if (alreadySelected) {
      setMaxSeatsNotice(false);
      setSelectedSeatIds((prev) => prev.filter((id) => id !== seat.id));
      triggerSeatHaptic(hapticsMode, 'deselect', hapticsStrength);
      playSeatSound(seatSoundEnabled, 'deselect');
      return;
    }

    if (selectedSeatIds.length >= MAX_SEATS) {
      setMaxSeatsNotice(true);
      triggerSeatHaptic(hapticsMode, 'warning', hapticsStrength);
      playSeatSound(seatSoundEnabled, 'warning');
      return;
    }

    setMaxSeatsNotice(false);
    setSelectedSeatIds((prev) => [...prev, seat.id]);
    triggerSeatHaptic(hapticsMode, 'select', hapticsStrength);
    playSeatSound(seatSoundEnabled, 'select');
  };

  const handleChangeTheater = (nextId: string) => {
    setSelectedTheaterId(nextId);
    const nextTheater = theaters.find((th) => th.id === nextId);
    if (nextTheater && !nextTheater.formats.includes(selectedFormat)) {
      setSelectedFormat(nextTheater.formats[0] || 'Standard');
    }
  };

  const handleRestartSession = () => {
    triggerSeatHaptic(hapticsMode, 'confirm', hapticsStrength);
    setRemainingSeconds(SESSION_DURATION_SECONDS);
    setSelectedSeatIds([]);
    setMaxSeatsNotice(false);
    setStep('seats');
    setDirection(-1);
  };

  const goToReview = () => {
    if (selectedSeats.length === 0 || isExpired) return;
    triggerSeatHaptic(hapticsMode, 'confirm', hapticsStrength);
    playSeatSound(seatSoundEnabled, 'confirm');
    setDirection(1);
    setStep('review');
  };

  const goBackToSeats = () => {
    triggerSeatHaptic(hapticsMode, 'deselect', hapticsStrength);
    setDirection(-1);
    setStep('seats');
  };

  const handlePayOfficialClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (isExpired) {
      e.preventDefault();
      return;
    }
    triggerSeatHaptic(hapticsMode, 'confirm', hapticsStrength);
    handleFilmstadenLinkClick(
      e,
      safeOfficialUrl,
      context?.movieTitle || activeTheater?.name || 'Filmstaden',
      lang,
      remainingSeconds,
    );
  };

  const handlePayAndroidPrivateClick = () => {
    if (isExpired) return;
    triggerSeatHaptic(hapticsMode, 'confirm', hapticsStrength);
    openFilmstadenBooking(safeOfficialUrl, {
      title: context?.movieTitle || activeTheater?.name || 'Filmstaden',
      lang,
      remainingSeconds,
    });
  };

  const handleImportRealTicket = () => {
    if (!context) return;
    const uniqueRows = Array.from(new Set(selectedSeats.map((s) => s.row))).join(', ');
    const seatNumbers = selectedSeats.map((s) => String(s.number)).join(', ');
    onClose();
    onImportPurchasedTicket({
      movieTitle: context.movieTitle,
      theaterName: activeTheater?.name || '',
      cityLabel: activeTheater?.cityName[lang] || '',
      hall: String(hallNumber),
      row: uniqueRows,
      seat: seatNumbers,
      dateISO: selectedDateISO,
      time: selectedTime,
    });
  };

  const stepIndex = step === 'seats' ? 1 : 2;

  return (
    <AnimatePresence>
      {context && (
        <motion.div
          key="checkout-backdrop"
          initial={{opacity: 0}}
          animate={{opacity: 1}}
          exit={{opacity: 0}}
          transition={{duration: 0.18}}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/65 backdrop-blur-sm p-0 md:p-4"
        >
          <motion.div
            key="checkout-sheet"
            role="dialog"
            aria-modal="true"
            aria-label={t.checkout.modalTitle}
            initial={{opacity: 0, y: 36, scale: 0.98}}
            animate={{opacity: 1, y: 0, scale: 1}}
            exit={{opacity: 0, y: 28, scale: 0.98}}
            transition={SHEET_SPRING}
            onClick={(e) => e.stopPropagation()}
            className="relative w-full md:max-w-2xl max-h-[92dvh] md:max-h-[90dvh] flex flex-col overflow-hidden rounded-t-3xl md:rounded-2xl bg-white dark:bg-[#161619] border-t md:border border-black/10 dark:border-white/10 shadow-2xl"
          >
            {/* Mobile Drag Handle */}
            <div className="pt-2.5 pb-1 md:hidden flex justify-center shrink-0">
              <div className="w-10 h-1.5 rounded-full bg-zinc-300 dark:bg-zinc-700" />
            </div>

            {/* Header with Live 10:00 Session Timer & 2-Step Progress */}
            <div className="px-4 sm:px-6 pt-2 md:pt-4 pb-3 border-b border-black/[0.08] dark:border-white/[0.08] shrink-0 space-y-2.5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-base sm:text-lg font-bold tracking-tight text-[#141417] dark:text-[#F5F5F7] truncate">
                    {context.movieTitle}
                  </h2>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#52525B] dark:text-[#A1A1AA]">
                    <span
                      className={
                        stepIndex === 1
                          ? 'font-semibold text-[#C81E2B] dark:text-[#FF7A85]'
                          : ''
                      }
                    >
                      {t.checkout.stepSeats}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span
                      className={
                        stepIndex === 2
                          ? 'font-semibold text-[#C81E2B] dark:text-[#FF7A85]'
                          : ''
                      }
                    >
                      {t.checkout.stepReview}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {/* Live 10:00 Countdown Readout */}
                  <div
                    role="timer"
                    aria-live="off"
                    className={`text-right ${
                      isExpired
                        ? 'text-red-600 dark:text-red-400'
                        : isWarning
                          ? 'text-amber-700 dark:text-amber-300'
                          : 'text-[#141417] dark:text-[#F5F5F7]'
                    }`}
                  >
                    <div className="inline-flex items-center gap-1.5 font-mono tabular-nums text-sm font-semibold">
                      <Clock
                        className={`w-3.5 h-3.5 shrink-0 ${
                          isWarning || isExpired
                            ? 'animate-pulse'
                            : 'text-[#C81E2B] dark:text-[#FF7A85]'
                        }`}
                      />
                      <span>{formatTimer(remainingSeconds)}</span>
                    </div>
                    <p className="text-[11px] leading-tight text-[#52525B] dark:text-[#A1A1AA]">
                      {isWarning ? (
                        <span className="font-medium text-amber-700 dark:text-amber-300">
                          {t.checkout.timerWarningLabel}
                        </span>
                      ) : (
                        t.checkout.sessionTimerLabel
                      )}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={onClose}
                    aria-label={t.settings.closeBtn}
                    className="w-10 h-10 rounded-xl flex items-center justify-center text-[#52525B] dark:text-[#A1A1AA] hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              {/* Hairline Session Countdown Progress Bar */}
              <div className="h-1 w-full rounded-full bg-black/[0.07] dark:bg-white/[0.08] overflow-hidden">
                <motion.div
                  initial={false}
                  animate={{scaleX: timerProgress}}
                  transition={{duration: 0.4, ease: 'linear'}}
                  style={{transformOrigin: 'left center'}}
                  className={`h-full w-full ${
                    isExpired
                      ? 'bg-red-600'
                      : isWarning
                        ? 'bg-amber-500'
                        : 'bg-[#C81E2B]'
                  }`}
                />
              </div>
            </div>

            {/* Scrollable Body with Animated Step Transitions */}
            <div className="relative flex-1 overflow-y-auto px-4 sm:px-6 py-4">
              <AnimatePresence mode="wait" custom={direction}>
                {isExpired ? (
                  <motion.div
                    key="checkout-expired"
                    initial={{opacity: 0, scale: 0.96}}
                    animate={{opacity: 1, scale: 1}}
                    exit={{opacity: 0, scale: 0.96}}
                    transition={{duration: 0.2}}
                    className="py-10 text-center space-y-4 max-w-sm mx-auto"
                  >
                    <div className="w-14 h-14 rounded-2xl bg-amber-500/15 text-amber-700 dark:text-amber-300 flex items-center justify-center mx-auto">
                      <AlertTriangle className="w-7 h-7" />
                    </div>
                    <div className="space-y-1.5">
                      <h3 className="text-lg font-bold text-[#141417] dark:text-[#F5F5F7]">
                        {t.checkout.sessionExpiredTitle}
                      </h3>
                      <p className="text-sm text-[#52525B] dark:text-[#A1A1AA] leading-relaxed">
                        {t.checkout.sessionExpiredBody}
                      </p>
                    </div>
                    <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-2">
                      <motion.button
                        type="button"
                        data-custom-haptic="true"
                        whileTap={{scale: 0.97, transition: SEAT_TAP_SPRING}}
                        onClick={handleRestartSession}
                        className="w-full sm:w-auto min-h-[46px] px-5 rounded-xl bg-[#C81E2B] hover:bg-[#B01824] text-white text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                      >
                        <RotateCcw className="w-4 h-4" />
                        <span>{t.checkout.restartSessionBtn}</span>
                      </motion.button>
                      <button
                        type="button"
                        onClick={onClose}
                        className="w-full sm:w-auto min-h-[46px] px-5 rounded-xl bg-black/[0.05] dark:bg-white/[0.08] text-sm font-medium text-[#141417] dark:text-[#F5F5F7] cursor-pointer"
                      >
                        {t.settings.closeBtn}
                      </button>
                    </div>
                  </motion.div>
                ) : step === 'seats' ? (
                  <motion.div
                    key="step-seats"
                    custom={direction}
                    initial={{opacity: 0, x: direction > 0 ? 20 : -20}}
                    animate={{opacity: 1, x: 0}}
                    exit={{opacity: 0, x: direction > 0 ? -20 : 20}}
                    transition={{duration: 0.2, ease: [0.16, 1, 0.3, 1]}}
                    className="space-y-4"
                  >
                    {/* Compact Screening Context Selectors */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <label className="block space-y-1">
                        <span className="text-xs font-medium text-[#52525B] dark:text-[#A1A1AA]">
                          {t.checkout.theaterLabel}
                        </span>
                        <select
                          value={selectedTheaterId}
                          onChange={(e) => handleChangeTheater(e.target.value)}
                          className="w-full min-h-[42px] px-3 rounded-xl bg-[#F6F6F8] dark:bg-[#222227] border border-black/10 dark:border-white/10 text-sm text-[#141417] dark:text-[#F5F5F7] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#C81E2B]"
                        >
                          {theaters.map((th) => (
                            <option key={th.id} value={th.id}>
                              {th.name} · {th.cityName[lang]}
                            </option>
                          ))}
                        </select>
                      </label>

                      <div className="space-y-1">
                        <span className="text-xs font-medium text-[#52525B] dark:text-[#A1A1AA]">
                          {t.checkout.formatLabel} · {t.checkout.hallLabel} {hallNumber}
                        </span>
                        <div className="flex items-center gap-1 p-1 rounded-xl bg-[#F6F6F8] dark:bg-[#222227] border border-black/[0.07] dark:border-white/[0.08] overflow-x-auto no-scrollbar">
                          {availableFormats.map((fmt) => {
                            const active = selectedFormat === fmt;
                            return (
                              <button
                                key={fmt}
                                type="button"
                                onClick={() => setSelectedFormat(fmt)}
                                className={`min-h-[34px] px-2.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                                  active
                                    ? 'bg-[#C81E2B] text-white'
                                    : 'text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7]'
                                }`}
                              >
                                {fmt}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    {/* Showtime Selector */}
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                        {showtimeOptions.map((slot) => {
                          const active = selectedTime === slot;
                          return (
                            <motion.button
                              key={slot}
                              type="button"
                              whileTap={{scale: 0.94, transition: SEAT_TAP_SPRING}}
                              onClick={() => setSelectedTime(slot)}
                              className={`min-h-[38px] px-3 rounded-xl font-mono tabular-nums text-xs font-semibold whitespace-nowrap shrink-0 border transition-colors cursor-pointer ${
                                active
                                  ? 'bg-[#C81E2B] border-[#C81E2B] text-white'
                                  : 'bg-[#F6F6F8] dark:bg-[#222227] border-black/10 dark:border-white/10 text-[#141417] dark:text-[#F5F5F7] hover:border-[#C81E2B]/50'
                              }`}
                            >
                              {slot}
                            </motion.button>
                          );
                        })}
                      </div>
                      <span className="text-xs text-[#52525B] dark:text-[#A1A1AA] tabular-nums">
                        {formatFullDate(selectedDateISO, lang)}
                      </span>
                    </div>

                    {/* Curved Illuminated Cinema Screen */}
                    <div className="pt-2 pb-1">
                      <div className="relative max-w-md mx-auto">
                        <svg
                          viewBox="0 0 360 32"
                          className="w-full h-7 overflow-visible"
                          aria-hidden="true"
                        >
                          <defs>
                            <linearGradient id="fsliteScreenGlow" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor="#C81E2B" stopOpacity="0.32" />
                              <stop offset="100%" stopColor="#C81E2B" stopOpacity="0" />
                            </linearGradient>
                          </defs>
                          <path
                            d="M 16 20 Q 180 2 344 20 L 332 32 Q 180 16 28 32 Z"
                            fill="url(#fsliteScreenGlow)"
                          />
                          <path
                            d="M 16 20 Q 180 2 344 20"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="3"
                            strokeLinecap="round"
                            className="text-[#C81E2B] dark:text-[#FF7A85]"
                          />
                        </svg>
                        <p className="text-center text-[11px] font-medium tracking-widest text-[#71717A] dark:text-[#8E8E98] -mt-1">
                          {t.checkout.screenLabel}
                        </p>
                      </div>
                    </div>

                    {/* Interactive Auditorium Seat Grid */}
                    <div className="overflow-x-auto pb-1">
                      <div className="min-w-[320px] max-w-lg mx-auto space-y-1.5">
                        {seatRows.map((rowSeats, rowIndex) => {
                          const rowLetter = ROWS[rowIndex];
                          return (
                            <div
                              key={rowLetter}
                              className="flex items-center justify-center gap-1.5 sm:gap-2"
                            >
                              <span
                                aria-hidden="true"
                                className="w-4 text-[11px] font-mono font-semibold text-[#71717A] text-center shrink-0"
                              >
                                {rowLetter}
                              </span>

                              <div className="grid grid-cols-5 gap-1 sm:gap-1.5">
                                {rowSeats.slice(0, 5).map((seat) => (
                                  <SeatButton
                                    key={seat.id}
                                    seat={seat}
                                    selected={selectedSeatIds.includes(seat.id)}
                                    t={t}
                                    onToggle={handleToggleSeat}
                                  />
                                ))}
                              </div>

                              <div className="w-3 sm:w-5 shrink-0" aria-hidden="true" />

                              <div className="grid grid-cols-5 gap-1 sm:gap-1.5">
                                {rowSeats.slice(5, 10).map((seat) => (
                                  <SeatButton
                                    key={seat.id}
                                    seat={seat}
                                    selected={selectedSeatIds.includes(seat.id)}
                                    t={t}
                                    onToggle={handleToggleSeat}
                                  />
                                ))}
                              </div>

                              <span
                                aria-hidden="true"
                                className="w-4 text-[11px] font-mono font-semibold text-[#71717A] text-center shrink-0"
                              >
                                {rowLetter}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* Clean Unboxed Seat Legend */}
                    <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 pt-1 text-xs text-[#52525B] dark:text-[#A1A1AA]">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-3.5 h-3.5 rounded-[5px] bg-[#F6F6F8] dark:bg-[#25252B] border border-black/20 dark:border-white/20" />
                        <span>{t.checkout.legendAvailable}</span>
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-3.5 h-3.5 rounded-[5px] bg-[#C81E2B] inline-flex items-center justify-center text-white">
                          <Check className="w-2.5 h-2.5 stroke-[3]" />
                        </span>
                        <span>{t.checkout.legendSelected}</span>
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-3.5 h-3.5 rounded-[5px] bg-black/[0.09] dark:bg-white/[0.08] inline-flex items-center justify-center text-[#71717A]">
                          <X className="w-2.5 h-2.5" />
                        </span>
                        <span>{t.checkout.legendOccupied}</span>
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-3.5 h-3.5 rounded-[5px] bg-amber-500/15 border border-amber-500/50" />
                        <span>{t.checkout.legendVip}</span>
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-3.5 h-3.5 rounded-[5px] bg-sky-500/15 border border-sky-500/45 inline-flex items-center justify-center text-sky-600 dark:text-sky-300">
                          <Accessibility className="w-2.5 h-2.5" />
                        </span>
                        <span>{t.checkout.legendWheelchair}</span>
                      </span>
                    </div>

                    {maxSeatsNotice && (
                      <p className="text-center text-xs font-medium text-amber-700 dark:text-amber-300">
                        {t.checkout.maxSeatsHint}
                      </p>
                    )}
                  </motion.div>
                ) : (
                  <motion.div
                    key="step-review"
                    custom={direction}
                    initial={{opacity: 0, x: direction > 0 ? 20 : -20}}
                    animate={{opacity: 1, x: 0}}
                    exit={{opacity: 0, x: direction > 0 ? -20 : 20}}
                    transition={{duration: 0.2, ease: [0.16, 1, 0.3, 1]}}
                    className="space-y-4"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-[#141417] dark:text-[#F5F5F7]">
                        {t.checkout.summaryHeading}
                      </h3>
                      <button
                        type="button"
                        data-custom-haptic="true"
                        onClick={goBackToSeats}
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-[#C81E2B] dark:text-[#FF7A85] hover:underline cursor-pointer"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" />
                        <span>{t.checkout.backToSeatsBtn}</span>
                      </button>
                    </div>

                    {/* Booking Summary Card */}
                    <div className="rounded-2xl bg-[#F6F6F8] dark:bg-[#1E1E23] border border-black/[0.08] dark:border-white/[0.08] p-4 space-y-3">
                      <div className="space-y-0.5">
                        <p className="text-base font-bold text-[#141417] dark:text-[#F5F5F7]">
                          {context.movieTitle}
                        </p>
                        <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
                          {activeTheater?.name}
                          {activeTheater ? `, ${activeTheater.cityName[lang]}` : ''} ·{' '}
                          {t.checkout.hallLabel} {hallNumber} · {selectedFormat}
                        </p>
                      </div>

                      <div className="grid grid-cols-2 gap-3 pt-3 border-t border-black/[0.07] dark:border-white/[0.08] text-xs">
                        <div>
                          <p className="text-[#71717A]">
                            {t.checkout.dateLabel} & {t.checkout.timeLabel}
                          </p>
                          <p className="font-medium text-[#141417] dark:text-[#F5F5F7] mt-0.5 tabular-nums">
                            {formatFullDate(selectedDateISO, lang)} · {selectedTime}
                          </p>
                        </div>
                        <div>
                          <p className="text-[#71717A]">
                            {selectedSeats.length}{' '}
                            {selectedSeats.length === 1
                              ? t.checkout.seatSelectedSingle
                              : t.checkout.seatsSelectedSuffix}
                          </p>
                          <p className="font-mono tabular-nums font-semibold text-[#141417] dark:text-[#F5F5F7] mt-0.5">
                            {formatSelectedSeatGroups(selectedSeats, t.checkout.rowPrefix)}
                          </p>
                        </div>
                      </div>

                      <div className="pt-3 border-t border-black/[0.07] dark:border-white/[0.08] flex items-baseline justify-between gap-2">
                        <span className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
                          {t.checkout.totalLabel} ({selectedSeats.length}{' '}
                          {selectedSeats.length === 1
                            ? t.checkout.ticketUnitSingle
                            : t.checkout.ticketUnitLabel}
                          )
                        </span>
                        <span className="text-lg font-bold font-mono tabular-nums text-[#141417] dark:text-[#F5F5F7]">
                          {totalPriceSek} kr
                        </span>
                      </div>
                    </div>

                    {/* Transparent Privacy-Hardened Swish/BankID Checkout Notice */}
                    <div className="rounded-2xl bg-black/[0.03] dark:bg-white/[0.03] border border-black/[0.07] dark:border-white/[0.07] p-3.5 space-y-2 text-xs text-[#52525B] dark:text-[#A1A1AA] leading-relaxed">
                      <p className="flex items-start gap-2 text-[#141417] dark:text-[#E4E4E7]">
                        <ShieldCheck className="w-4 h-4 text-[#C81E2B] dark:text-[#FF7A85] shrink-0 mt-0.5" />
                        <span>
                          {isAndroidApk
                            ? t.checkout.privacyShieldNoteApk
                            : t.checkout.privacyShieldNoteWeb}
                        </span>
                      </p>
                      <p className="pl-6 text-[11px] text-[#71717A] dark:text-[#8E8E98]">
                        {t.checkout.simulatorNotice}
                      </p>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Sticky Bottom Thumb-Zone Action Footer */}
            {!isExpired && (
              <div className="px-4 sm:px-6 pt-3 sheet-pb-safe md:pb-5 border-t border-black/[0.08] dark:border-white/[0.08] bg-white/95 dark:bg-[#161619]/95 backdrop-blur-md shrink-0">
                {step === 'seats' ? (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        {selectedSeats.length > 0 ? (
                          <p className="font-mono tabular-nums font-semibold text-[#141417] dark:text-[#F5F5F7] truncate">
                            {formatSelectedSeatGroups(selectedSeats, t.checkout.rowPrefix)}
                          </p>
                        ) : (
                          <p className="text-[#71717A] dark:text-[#8E8E98]">
                            {t.checkout.selectAtLeastOneSeat}
                          </p>
                        )}
                      </div>
                      {selectedSeats.length > 0 && (
                        <motion.span
                          key={totalPriceSek}
                          initial={{opacity: 0.5, y: -3}}
                          animate={{opacity: 1, y: 0}}
                          transition={{duration: 0.16}}
                          className="font-mono tabular-nums text-base font-bold text-[#141417] dark:text-[#F5F5F7] shrink-0"
                        >
                          {totalPriceSek} kr
                        </motion.span>
                      )}
                    </div>

                    <motion.button
                      type="button"
                      data-custom-haptic="true"
                      disabled={selectedSeats.length === 0}
                      whileTap={
                        selectedSeats.length > 0
                          ? {scale: 0.98, transition: SEAT_TAP_SPRING}
                          : undefined
                      }
                      onClick={goToReview}
                      className={`w-full min-h-[48px] px-4 rounded-xl text-sm font-semibold flex items-center justify-center gap-2 transition-colors ${
                        selectedSeats.length > 0
                          ? 'bg-[#C81E2B] hover:bg-[#B01824] text-white cursor-pointer'
                          : 'bg-black/[0.07] dark:bg-white/[0.08] text-[#71717A] cursor-not-allowed'
                      }`}
                    >
                      <span>{t.checkout.continueToReviewBtn}</span>
                      {selectedSeats.length > 0 && (
                        <span className="font-mono tabular-nums opacity-90">
                          ({selectedSeats.length})
                        </span>
                      )}
                    </motion.button>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {isAndroidApk ? (
                      <motion.button
                        type="button"
                        data-custom-haptic="true"
                        whileTap={{scale: 0.98, transition: SEAT_TAP_SPRING}}
                        onClick={handlePayAndroidPrivateClick}
                        className="w-full min-h-[48px] px-4 rounded-xl bg-[#C81E2B] hover:bg-[#B01824] text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                      >
                        <ShieldCheck className="w-4 h-4 shrink-0" />
                        <span>{t.checkout.payOfficialBtn}</span>
                      </motion.button>
                    ) : (
                      <motion.a
                        href={safeOfficialUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        data-custom-haptic="true"
                        whileTap={{scale: 0.98, transition: SEAT_TAP_SPRING}}
                        onClick={handlePayOfficialClick}
                        className="w-full min-h-[48px] px-4 rounded-xl bg-[#C81E2B] hover:bg-[#B01824] text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
                      >
                        <span>{t.checkout.payOfficialBtn}</span>
                        <ExternalLink className="w-4 h-4 shrink-0" />
                      </motion.a>
                    )}
                    <motion.button
                      type="button"
                      whileTap={{scale: 0.98, transition: SEAT_TAP_SPRING}}
                      onClick={handleImportRealTicket}
                      className="w-full min-h-[46px] px-4 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] hover:bg-black/[0.07] dark:hover:bg-white/[0.09] text-sm font-medium text-[#141417] dark:text-[#F5F5F7] flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      <Ticket className="w-4 h-4 text-[#C81E2B] shrink-0" />
                      <span>{t.checkout.importPurchasedTicketBtn}</span>
                    </motion.button>
                  </div>
                )}
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

interface SeatButtonProps {
  seat: SeatNode;
  selected: boolean;
  t: TranslationBundle;
  onToggle: (seat: SeatNode) => void;
}

function SeatButton({seat, selected, t, onToggle}: SeatButtonProps) {
  const statusLabel = seat.occupied
    ? t.checkout.seatAriaOccupied
    : selected
      ? t.checkout.seatAriaSelected
      : t.checkout.seatAriaAvailable;
  const tierLabel =
    seat.tier === 'wheelchair'
      ? `, ${t.checkout.seatAriaWheelchair}`
      : seat.tier === 'vip'
        ? `, ${t.checkout.seatAriaVip}`
        : '';

  const baseClass = seat.occupied
    ? 'bg-black/[0.08] dark:bg-white/[0.07] border border-transparent text-[#A1A1AA] dark:text-[#52525B] cursor-not-allowed'
    : selected
      ? 'bg-[#C81E2B] border border-[#C81E2B] text-white shadow-[0_4px_12px_-2px_rgba(200,30,43,0.55)] cursor-pointer'
      : seat.tier === 'wheelchair'
        ? 'bg-sky-500/12 dark:bg-sky-400/12 border border-sky-500/45 text-sky-700 dark:text-sky-300 hover:border-sky-500 cursor-pointer'
        : seat.tier === 'vip'
          ? 'bg-amber-500/10 dark:bg-amber-400/10 border border-amber-500/45 text-amber-800 dark:text-amber-300 hover:border-amber-500 cursor-pointer'
          : 'bg-[#F6F6F8] dark:bg-[#232329] border border-black/15 dark:border-white/15 text-[#52525B] dark:text-[#A1A1AA] hover:border-[#C81E2B]/65 dark:hover:border-[#FF7A85]/65 hover:text-[#141417] dark:hover:text-[#F5F5F7] cursor-pointer';

  return (
    <motion.button
      type="button"
      data-custom-haptic="true"
      aria-disabled={seat.occupied}
      aria-pressed={selected}
      aria-label={`${t.checkout.rowPrefix} ${seat.row}, ${t.checkout.seatPrefix} ${seat.number}${tierLabel}, ${statusLabel}`}
      whileTap={!seat.occupied ? {scale: 0.84, transition: SEAT_TAP_SPRING} : undefined}
      animate={selected ? {scale: [0.9, 1.09, 1]} : {scale: 1}}
      transition={{duration: 0.22}}
      onClick={() => onToggle(seat)}
      className={`w-7 h-7 sm:w-8 sm:h-8 rounded-lg flex items-center justify-center text-[10px] font-mono tabular-nums font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#C81E2B] ${baseClass}`}
    >
      {seat.occupied ? (
        <X className="w-3 h-3 opacity-60" />
      ) : selected ? (
        <Check className="w-3.5 h-3.5 stroke-[2.8]" />
      ) : seat.tier === 'wheelchair' ? (
        <Accessibility className="w-3.5 h-3.5" />
      ) : (
        <span>{seat.number}</span>
      )}
    </motion.button>
  );
}
