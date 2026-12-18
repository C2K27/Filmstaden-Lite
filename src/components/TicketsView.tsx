import {
  BarChart3,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  ExternalLink,
  Eye,
  EyeOff,
  Pencil,
  Plus,
  QrCode,
  ShieldCheck,
  Star,
  Trash2,
} from 'lucide-react';
import {AnimatePresence, motion} from 'motion/react';
import {useEffect, useMemo, useState} from 'react';
import {formatFullDate, type TranslationBundle} from '../i18n/translations';
import {formatTicketShowtimeCountdown} from '../services/countdown';
import {buildImdbSearchUrl} from '../services/imdb';
import {buildLetterboxdFilmSearchUrl, findLetterboxdMatch} from '../services/letterboxd';
import {isTicketUpcoming} from '../services/vault';
import type {LetterboxdEntry, ResolvedLanguage, StoredTicket} from '../types/cinema';
import {QrCodeView} from './QrCodeView';
import type {TicketImportMode} from './TicketImportModal';

const TICKET_CARD_SPRING = {
  type: 'spring' as const,
  stiffness: 390,
  damping: 30,
  mass: 0.85,
};

const TICKET_HOVER_SPRING = {
  type: 'spring' as const,
  stiffness: 450,
  damping: 28,
};

const TICKET_PRESS_SPRING = {
  type: 'spring' as const,
  stiffness: 520,
  damping: 28,
};

const SHORT_MONTHS_SV = ['Jan', 'Feb', 'Mar', 'Apr', 'Maj', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dec'];
const SHORT_MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

interface TicketsViewProps {
  tickets: StoredTicket[];
  letterboxdEntries: LetterboxdEntry[];
  lang: ResolvedLanguage;
  t: TranslationBundle;
  privacyBlurDefault: boolean;
  onOpenImport: (mode?: TicketImportMode) => void;
  onOpenLiveScanner: () => void;
  onEditTicket: (ticket: StoredTicket) => void;
  onUpdateTicketSeen: (id: string, watched: boolean, rating?: number) => void;
  onOpenPass: (ticket: StoredTicket) => void;
  onDeleteTicket: (id: string) => void;
}

export function TicketsView({
  tickets,
  letterboxdEntries,
  lang,
  t,
  privacyBlurDefault,
  onOpenImport,
  onOpenLiveScanner,
  onEditTicket,
  onUpdateTicketSeen,
  onOpenPass,
  onDeleteTicket,
}: TicketsViewProps) {
  const [maskQr, setMaskQr] = useState(privacyBlurDefault);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [showPast, setShowPast] = useState(false);
  const [showYearReview, setShowYearReview] = useState(false);
  const [selectedStatsYear, setSelectedStatsYear] = useState<string>('all');
  const [nowTick, setNowTick] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 30000);
    return () => window.clearInterval(id);
  }, []);

  const {upcoming, past} = useMemo(() => {
    const up: StoredTicket[] = [];
    const old: StoredTicket[] = [];
    for (const tk of tickets) {
      if (isTicketUpcoming(tk)) {
        up.push(tk);
      } else {
        old.push(tk);
      }
    }
    up.sort((a, b) => `${a.dateISO} ${a.time}`.localeCompare(`${b.dateISO} ${b.time}`));
    old.sort((a, b) => `${b.dateISO} ${b.time}`.localeCompare(`${a.dateISO} ${a.time}`));
    return {upcoming: up, past: old};
  }, [tickets]);

  const availableYears = useMemo(() => {
    const years = new Set<string>();
    for (const tk of tickets) {
      const m = tk.dateISO.match(/^(\d{4})-/);
      if (m) years.add(m[1]);
    }
    return Array.from(years).sort((a, b) => b.localeCompare(a));
  }, [tickets]);

  const effectiveStatsYear =
    selectedStatsYear !== 'all' && !availableYears.includes(selectedStatsYear)
      ? 'all'
      : selectedStatsYear;

  const cinemaStats = useMemo(() => {
    const scoped =
      effectiveStatsYear === 'all'
        ? tickets
        : tickets.filter((tk) => tk.dateISO.startsWith(`${effectiveStatsYear}-`));

    const uniqueFilms = new Set<string>();
    const theaterCounts = new Map<string, number>();
    const monthCounts = new Array<number>(12).fill(0);
    const ratedFilms: {id: string; title: string; rating: number; dateISO: string; theaterName: string}[] = [];

    for (const tk of scoped) {
      const normTitle = tk.movieTitle.trim().toLowerCase();
      if (normTitle) uniqueFilms.add(normTitle);

      const theaterName = tk.theaterName.trim();
      if (theaterName) {
        theaterCounts.set(theaterName, (theaterCounts.get(theaterName) || 0) + 1);
      }

      const monthMatch = tk.dateISO.match(/^\d{4}-(\d{2})-/);
      if (monthMatch) {
        const mIdx = Number(monthMatch[1]) - 1;
        if (mIdx >= 0 && mIdx < 12) monthCounts[mIdx] += 1;
      }

      const lbMatch = findLetterboxdMatch(letterboxdEntries, tk.movieTitle);
      const effectiveRating = tk.userRating ?? lbMatch?.rating;
      if (typeof effectiveRating === 'number' && effectiveRating > 0) {
        ratedFilms.push({
          id: tk.id,
          title: tk.movieTitle,
          rating: effectiveRating,
          dateISO: tk.dateISO,
          theaterName: tk.theaterName,
        });
      }
    }

    let favoriteTheater = '';
    let favoriteTheaterCount = 0;
    for (const [name, count] of theaterCounts.entries()) {
      if (count > favoriteTheaterCount) {
        favoriteTheater = name;
        favoriteTheaterCount = count;
      }
    }

    let busiestMonthIdx = -1;
    let busiestMonthCount = 0;
    monthCounts.forEach((count, idx) => {
      if (count > busiestMonthCount) {
        busiestMonthCount = count;
        busiestMonthIdx = idx;
      }
    });

    const maxMonthCount = Math.max(1, ...monthCounts);
    const avgRating =
      ratedFilms.length > 0
        ? ratedFilms.reduce((sum, item) => sum + item.rating, 0) / ratedFilms.length
        : null;

    const topRatedMap = new Map<string, (typeof ratedFilms)[number]>();
    for (const entry of ratedFilms) {
      const key = entry.title.trim().toLowerCase();
      const prev = topRatedMap.get(key);
      if (!prev || entry.rating > prev.rating) {
        topRatedMap.set(key, entry);
      }
    }
    const topRated = Array.from(topRatedMap.values())
      .sort((a, b) => b.rating - a.rating || b.dateISO.localeCompare(a.dateISO))
      .slice(0, 5);

    const monthLabels = lang === 'sv' ? SHORT_MONTHS_SV : SHORT_MONTHS_EN;

    return {
      visits: scoped.length,
      filmsSeen: uniqueFilms.size,
      favoriteTheater,
      favoriteTheaterCount,
      avgRating,
      ratedCount: ratedFilms.length,
      monthCounts,
      maxMonthCount,
      monthLabels,
      busiestMonthLabel: busiestMonthIdx >= 0 ? monthLabels[busiestMonthIdx] : '—',
      busiestMonthCount,
      topRated,
    };
  }, [tickets, letterboxdEntries, effectiveStatsYear, lang]);

  const handleDeleteClick = (id: string) => {
    if (confirmDeleteId === id) {
      onDeleteTicket(id);
      setConfirmDeleteId(null);
    } else {
      setConfirmDeleteId(id);
    }
  };

  const renderTicketCard = (ticket: StoredTicket, isPast: boolean, idx: number) => {
    const countdown = isPast
      ? null
      : formatTicketShowtimeCountdown(ticket.dateISO, ticket.time, lang, new Date(nowTick));
    const lbMatch = findLetterboxdMatch(letterboxdEntries, ticket.movieTitle);
    const isSeen = Boolean(ticket.watched || lbMatch);

    const sourceText =
      ticket.source === 'pkpass'
        ? t.tickets.sourcePkpass
        : ticket.source === 'camera'
          ? t.tickets.sourceCamera
          : ticket.source === 'qr_image'
            ? t.tickets.sourceQrImage
            : t.tickets.sourceManual;

    return (
      <motion.article
        key={ticket.id}
        layout="position"
        initial={{opacity: 0, y: 12, scale: 0.985}}
        animate={{opacity: 1, y: 0, scale: 1}}
        exit={{opacity: 0, scale: 0.96, y: -6, transition: {duration: 0.14}}}
        transition={{...TICKET_CARD_SPRING, delay: Math.min(idx * 0.035, 0.2)}}
        whileHover={{y: -3, transition: TICKET_HOVER_SPRING}}
        whileTap={{scale: 0.975, transition: TICKET_PRESS_SPRING}}
        className="group rounded-2xl bg-white dark:bg-[#1B1B1F] border border-black/[0.08] dark:border-white/[0.08] hover:border-[#C81E2B]/45 dark:hover:border-[#FF7A85]/40 active:border-[#C81E2B]/65 dark:active:border-[#FF7A85]/55 active:bg-[#C81E2B]/[0.025] dark:active:bg-white/[0.035] hover:shadow-[0_12px_28px_-14px_rgba(0,0,0,0.18)] dark:hover:shadow-[0_14px_32px_-12px_rgba(0,0,0,0.68)] p-4 sm:p-5 flex flex-col justify-between gap-3 sm:gap-4 transition-[border-color,box-shadow,background-color] duration-200"
      >
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 space-y-2">
            <div>
              <h3 className="text-base sm:text-lg font-bold text-[#141417] dark:text-[#F5F5F7] leading-snug">
                {ticket.movieTitle}
              </h3>
              <p className="text-sm text-[#52525B] dark:text-[#A1A1AA] mt-0.5">
                {ticket.theaterName}
                {ticket.cityLabel ? `, ${ticket.cityLabel}` : ''}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-mono tabular-nums text-[#27272A] dark:text-[#D4D4D8]">
              <span>
                {t.tickets.hallLabel} {ticket.hall || '-'}
              </span>
              <span aria-hidden="true" className="text-[#71717A]">
                ·
              </span>
              <span>
                {t.tickets.rowLabel} {ticket.row || '-'}
              </span>
              <span aria-hidden="true" className="text-[#71717A]">
                ·
              </span>
              <span>
                {t.tickets.seatLabel} {ticket.seat || '-'}
              </span>
            </div>

            <p className="text-xs font-mono tabular-nums text-[#52525B] dark:text-[#A1A1AA] flex items-center flex-wrap gap-x-2 gap-y-0.5">
              <span>
                {formatFullDate(ticket.dateISO, lang)} · {ticket.time}
              </span>
              {countdown && (
                <>
                  <span aria-hidden="true" className="text-[#71717A]">
                    ·
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 font-semibold ${
                      countdown.isImminent
                        ? 'text-[#C81E2B] dark:text-[#FF7A85]'
                        : 'text-[#27272A] dark:text-[#D4D4D8]'
                    }`}
                  >
                    <Clock className="w-3.5 h-3.5 shrink-0" />
                    <span>{countdown.label}</span>
                  </span>
                </>
              )}
            </p>

            <div className="pt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
              <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                {t.offline.readyLabel}
              </span>
              <span className="text-[#71717A]">{sourceText}</span>
              {lbMatch && (
                <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400 tabular-nums">
                  <Check className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Letterboxd{lbMatch.rating ? ` ★${lbMatch.rating}` : ''}
                  </span>
                </span>
              )}
            </div>
          </div>

          <motion.button
            type="button"
            whileHover={{scale: 1.04, transition: TICKET_HOVER_SPRING}}
            whileTap={{scale: 0.96, transition: TICKET_PRESS_SPRING}}
            onClick={() => onOpenPass(ticket)}
            aria-label={t.tickets.passTitle}
            className="shrink-0 rounded-xl focus-visible:outline-2 focus-visible:outline-[#C81E2B] cursor-pointer"
          >
            <QrCodeView
              payload={ticket.qrPayload}
              fallbackImageUrl={ticket.qrImageDataUrl}
              size={104}
              masked={maskQr}
              onReveal={() => onOpenPass(ticket)}
              revealLabel={t.tickets.showQr}
              alt={ticket.movieTitle}
            />
          </motion.button>
        </div>

        {/* Minimal post-screening "Seen / Rate / Log on Letterboxd" strip for past tickets */}
        {(isPast || ticket.watched) && (
          <div className="pt-3 border-t border-black/[0.06] dark:border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 flex-wrap">
              <motion.button
                type="button"
                whileHover={{scale: 1.02, transition: TICKET_HOVER_SPRING}}
                whileTap={{scale: 0.96, transition: TICKET_PRESS_SPRING}}
                onClick={() => onUpdateTicketSeen(ticket.id, !ticket.watched, ticket.userRating)}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                  isSeen
                    ? 'bg-emerald-500/12 border-emerald-500/35 text-emerald-700 dark:text-emerald-400'
                    : 'bg-[#F6F6F8] dark:bg-[#242429] border-black/10 dark:border-white/10 text-[#141417] dark:text-[#F5F5F7] hover:border-[#C81E2B]'
                }`}
              >
                <Check className="w-3.5 h-3.5 shrink-0" />
                <span>{isSeen ? t.tickets.seenLabel : t.tickets.markSeenBtn}</span>
              </motion.button>

              {isSeen && (
                <div className="inline-flex items-center gap-0.5" aria-label="Rating">
                  {[1, 2, 3, 4, 5].map((star) => {
                    const active = (ticket.userRating || 0) >= star;
                    return (
                      <motion.button
                        key={star}
                        type="button"
                        whileHover={{scale: 1.18, transition: TICKET_HOVER_SPRING}}
                        whileTap={{scale: 0.88, transition: TICKET_PRESS_SPRING}}
                        onClick={() =>
                          onUpdateTicketSeen(
                            ticket.id,
                            true,
                            ticket.userRating === star ? undefined : star,
                          )
                        }
                        aria-label={`${star} / 5`}
                        className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                      >
                        <Star
                          className={`w-3.5 h-3.5 transition-colors ${
                            active
                              ? 'fill-amber-400 text-amber-400'
                              : 'text-[#71717A]'
                          }`}
                        />
                      </motion.button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex items-center gap-1">
              <a
                href={lbMatch?.link || buildLetterboxdFilmSearchUrl(ticket.movieTitle)}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[36px] px-2.5 rounded-lg text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7] inline-flex items-center gap-1 transition-colors"
              >
                <span>{t.tickets.logOnLetterboxd}</span>
                <ExternalLink className="w-3 h-3 shrink-0" />
              </a>
              <span aria-hidden="true" className="text-[#71717A] text-xs">
                ·
              </span>
              <a
                href={buildImdbSearchUrl(ticket.movieTitle)}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[36px] px-2.5 rounded-lg text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7] inline-flex items-center gap-1 transition-colors"
              >
                <span>{t.tickets.logOnImdb}</span>
                <ExternalLink className="w-3 h-3 shrink-0" />
              </a>
            </div>
          </div>
        )}

        <div className="pt-3 border-t border-black/[0.07] dark:border-white/[0.07] flex flex-wrap items-center justify-between gap-2">
          <motion.button
            type="button"
            whileHover={{scale: 1.02, transition: TICKET_HOVER_SPRING}}
            whileTap={{scale: 0.97, transition: TICKET_PRESS_SPRING}}
            onClick={() => onOpenPass(ticket)}
            className="min-h-[44px] px-4 rounded-xl bg-[#C81E2B] hover:bg-[#B01824] text-white text-sm font-medium inline-flex items-center gap-2 transition-colors cursor-pointer"
          >
            <QrCode className="w-4 h-4" />
            <span>{t.showtimes.openTicketPass}</span>
          </motion.button>

          <div className="flex items-center gap-1">

            <button
              type="button"
              onClick={() => onEditTicket(ticket)}
              aria-label={t.tickets.editTicket}
              title={t.tickets.editTicket}
              className="min-h-[44px] min-w-[44px] px-2.5 rounded-xl text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <Pencil className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">{t.tickets.editTicket}</span>
            </button>

            <button
              type="button"
              onClick={() => handleDeleteClick(ticket.id)}
              aria-label={t.tickets.deleteTicket}
              title={t.tickets.deleteTicket}
              className={`min-h-[44px] min-w-[44px] px-2.5 rounded-xl text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                confirmDeleteId === ticket.id
                  ? 'bg-red-600 text-white'
                  : 'text-[#52525B] dark:text-[#A1A1AA] hover:bg-black/5 dark:hover:bg-white/10'
              }`}
            >
              <Trash2 className="w-4 h-4 shrink-0" />
              {confirmDeleteId === ticket.id && <span>{t.tickets.deleteConfirm}</span>}
            </button>
          </div>
        </div>
      </motion.article>
    );
  };

  return (
    <div className="space-y-4 md:space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 sm:gap-4">
        <div className="space-y-0.5 sm:space-y-1">
          <h1 className="text-xl md:text-3xl font-bold tracking-tight text-[#141417] dark:text-[#F5F5F7]">
            {t.tickets.heading}
          </h1>
          <p className="text-xs sm:text-sm text-[#52525B] dark:text-[#A1A1AA] flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>{t.tickets.subtitle}</span>
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {tickets.length > 0 && (
            <button
              type="button"
              onClick={() => setMaskQr((v) => !v)}
              className="min-h-[44px] px-3.5 rounded-xl bg-white dark:bg-[#1B1B1F] border border-black/10 dark:border-white/10 text-xs font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center gap-2 hover:border-black/25 dark:hover:border-white/25 transition-colors whitespace-nowrap cursor-pointer"
            >
              {maskQr ? (
                <Eye className="w-4 h-4 shrink-0" />
              ) : (
                <EyeOff className="w-4 h-4 shrink-0" />
              )}
              <span>{maskQr ? t.tickets.showQr : t.tickets.hideQr}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenLiveScanner}
            className="min-h-[44px] px-4 rounded-xl bg-[#C81E2B] hover:bg-[#B01824] text-white text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer active:scale-[0.98]"
          >
            <Camera className="w-4 h-4 shrink-0" />
            <span>{t.tickets.scanQrBtn}</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenImport('qr_image')}
            className="min-h-[44px] px-4 rounded-xl bg-white dark:bg-[#1B1B1F] border border-black/10 dark:border-white/10 hover:border-black/25 dark:hover:border-white/25 text-[#141417] dark:text-[#F5F5F7] text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer active:scale-[0.98]"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>{t.tickets.addTicket}</span>
          </button>
        </div>
      </div>

      {tickets.length === 0 ? (
        <motion.div
          initial={{opacity: 0, y: 12, scale: 0.985}}
          animate={{opacity: 1, y: 0, scale: 1}}
          transition={TICKET_CARD_SPRING}
          className="rounded-2xl bg-white dark:bg-[#1B1B1F] border border-black/[0.08] dark:border-white/[0.08] p-6 sm:p-10 text-center space-y-4"
        >
          <div className="w-12 h-12 rounded-2xl bg-[#C81E2B]/12 text-[#C81E2B] dark:text-[#FF7A85] flex items-center justify-center mx-auto">
            <QrCode className="w-6 h-6" />
          </div>
          <div className="space-y-1.5 max-w-md mx-auto">
            <h2 className="text-lg font-semibold text-[#141417] dark:text-[#F5F5F7]">
              {t.tickets.emptyTitle}
            </h2>
            <p className="text-sm text-[#52525B] dark:text-[#A1A1AA] leading-relaxed">
              {t.tickets.emptyBody}
            </p>
          </div>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-1">
            <motion.button
              type="button"
              whileHover={{y: -1.5, transition: TICKET_HOVER_SPRING}}
              whileTap={{scale: 0.97, transition: TICKET_PRESS_SPRING}}
              onClick={onOpenLiveScanner}
              className="w-full sm:w-auto min-h-[46px] px-5 rounded-xl bg-[#C81E2B] hover:bg-[#B01824] text-white text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
            >
              <Camera className="w-4 h-4 shrink-0" />
              <span>{t.tickets.scanQrBtn}</span>
            </motion.button>
            <motion.button
              type="button"
              whileHover={{y: -1.5, transition: TICKET_HOVER_SPRING}}
              whileTap={{scale: 0.97, transition: TICKET_PRESS_SPRING}}
              onClick={() => onOpenImport('qr_image')}
              className="w-full sm:w-auto min-h-[46px] px-5 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] hover:bg-black/[0.07] dark:hover:bg-white/[0.09] text-sm font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-4 h-4 shrink-0 text-[#C81E2B]" />
              <span>{t.tickets.addTicket}</span>
            </motion.button>
          </div>
        </motion.div>
      ) : (
        <div className="space-y-4 md:space-y-6">
          {/* Local Cinema Stats & Expandable Year in Review */}
          <section className="rounded-2xl bg-white dark:bg-[#1B1B1F] border border-black/[0.08] dark:border-white/[0.08] p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <BarChart3 className="w-4 h-4 text-[#C81E2B] shrink-0" />
                <h2 className="text-sm font-semibold text-[#141417] dark:text-[#F5F5F7]">
                  {t.tickets.statsHeading}
                </h2>
                {effectiveStatsYear !== 'all' && (
                  <span className="text-xs font-mono tabular-nums text-[#71717A]">
                    · {effectiveStatsYear}
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={() => setShowYearReview((v) => !v)}
                aria-expanded={showYearReview}
                className="min-h-[44px] px-3 rounded-xl text-xs font-medium text-[#141417] dark:text-[#F5F5F7] bg-[#F6F6F8] dark:bg-[#242429] hover:bg-black/[0.07] dark:hover:bg-white/[0.09] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <span>
                  {showYearReview ? t.tickets.hideYearInReviewBtn : t.tickets.yearInReviewBtn}
                </span>
                <motion.span
                  animate={{rotate: showYearReview ? 180 : 0}}
                  transition={TICKET_HOVER_SPRING}
                  className="inline-flex items-center justify-center"
                >
                  <ChevronDown className="w-3.5 h-3.5" />
                </motion.span>
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4 pt-1 border-t border-black/[0.06] dark:border-white/[0.06]">
              <div className="space-y-0.5 pt-2">
                <p className="text-[11px] font-medium text-[#71717A] dark:text-[#8E8E98]">
                  {t.tickets.statsVisits}
                </p>
                <p className="text-lg sm:text-xl font-bold font-mono tabular-nums text-[#141417] dark:text-[#F5F5F7]">
                  {cinemaStats.visits}
                </p>
                <p className="text-[11px] text-[#52525B] dark:text-[#A1A1AA] tabular-nums">
                  {cinemaStats.filmsSeen} {t.tickets.statsFilmsSeen.toLowerCase()}
                </p>
              </div>

              <div className="space-y-0.5 pt-2 min-w-0">
                <p className="text-[11px] font-medium text-[#71717A] dark:text-[#8E8E98]">
                  {t.tickets.statsFavoriteTheater}
                </p>
                <p
                  className="text-sm sm:text-base font-semibold text-[#141417] dark:text-[#F5F5F7] truncate"
                  title={cinemaStats.favoriteTheater || '—'}
                >
                  {cinemaStats.favoriteTheater || '—'}
                </p>
                {cinemaStats.favoriteTheaterCount > 0 && (
                  <p className="text-[11px] font-mono tabular-nums text-[#52525B] dark:text-[#A1A1AA]">
                    {cinemaStats.favoriteTheaterCount}×
                  </p>
                )}
              </div>

              <div className="space-y-0.5 pt-2">
                <p className="text-[11px] font-medium text-[#71717A] dark:text-[#8E8E98]">
                  {t.tickets.statsAvgRating}
                </p>
                <p className="text-lg sm:text-xl font-bold font-mono tabular-nums text-[#141417] dark:text-[#F5F5F7] inline-flex items-center gap-1">
                  {cinemaStats.avgRating !== null ? (
                    <>
                      <Star className="w-4 h-4 fill-amber-400 text-amber-400 shrink-0" />
                      <span>
                        {lang === 'sv'
                          ? cinemaStats.avgRating.toFixed(1).replace('.', ',')
                          : cinemaStats.avgRating.toFixed(1)}
                      </span>
                    </>
                  ) : (
                    <span>—</span>
                  )}
                </p>
                <p className="text-[11px] text-[#52525B] dark:text-[#A1A1AA]">
                  {cinemaStats.ratedCount > 0
                    ? `${cinemaStats.ratedCount} / ${cinemaStats.visits}`
                    : t.tickets.statsNoRatingsYet}
                </p>
              </div>

              <div className="space-y-0.5 pt-2">
                <p className="text-[11px] font-medium text-[#71717A] dark:text-[#8E8E98]">
                  {t.tickets.statsBusiestMonth}
                </p>
                <p className="text-lg sm:text-xl font-bold text-[#141417] dark:text-[#F5F5F7]">
                  {cinemaStats.busiestMonthLabel}
                </p>
                {cinemaStats.busiestMonthCount > 0 && (
                  <p className="text-[11px] font-mono tabular-nums text-[#52525B] dark:text-[#A1A1AA]">
                    {cinemaStats.busiestMonthCount} {t.tickets.statsVisits.toLowerCase()}
                  </p>
                )}
              </div>
            </div>

            <AnimatePresence initial={false}>
              {showYearReview && (
                <motion.div
                  initial={{opacity: 0, height: 0}}
                  animate={{opacity: 1, height: 'auto'}}
                  exit={{opacity: 0, height: 0}}
                  transition={{type: 'spring', stiffness: 360, damping: 34}}
                  className="overflow-hidden"
                >
                  <div className="pt-4 border-t border-black/[0.06] dark:border-white/[0.06] space-y-5">
                    {availableYears.length > 0 && (
                      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                        <button
                          type="button"
                          onClick={() => setSelectedStatsYear('all')}
                          className={`min-h-[40px] px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                            effectiveStatsYear === 'all'
                              ? 'bg-[#C81E2B] text-white'
                              : 'bg-[#F6F6F8] dark:bg-[#242429] text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7]'
                          }`}
                        >
                          {t.tickets.statsAllYears}
                        </button>
                        {availableYears.map((yr) => {
                          const active = effectiveStatsYear === yr;
                          return (
                            <button
                              key={yr}
                              type="button"
                              onClick={() => setSelectedStatsYear(yr)}
                              className={`min-h-[40px] px-3 rounded-lg text-xs font-mono font-medium tabular-nums whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                                active
                                  ? 'bg-[#C81E2B] text-white'
                                  : 'bg-[#F6F6F8] dark:bg-[#242429] text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7]'
                              }`}
                            >
                              {yr}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* 12-Month Activity Strip */}
                    <div className="space-y-2">
                      <p className="text-xs font-semibold text-[#52525B] dark:text-[#A1A1AA]">
                        {t.tickets.statsMonthlyTitle}
                      </p>
                      <div className="grid grid-cols-12 gap-1.5 sm:gap-2 items-end h-24 pt-2">
                        {cinemaStats.monthCounts.map((count, mIdx) => {
                          const ratio = count > 0 ? count / cinemaStats.maxMonthCount : 0;
                          const barHeightClass =
                            count === 0
                              ? 'h-1.5'
                              : ratio >= 0.9
                                ? 'h-full'
                                : ratio >= 0.75
                                  ? 'h-5/6'
                                  : ratio >= 0.58
                                    ? 'h-2/3'
                                    : ratio >= 0.42
                                      ? 'h-1/2'
                                      : ratio >= 0.25
                                        ? 'h-1/3'
                                        : 'h-1/4';
                          return (
                            <div
                              key={cinemaStats.monthLabels[mIdx]}
                              className="flex flex-col items-center justify-end gap-1 h-full"
                              title={`${cinemaStats.monthLabels[mIdx]}: ${count}`}
                            >
                              <span className="text-[10px] font-mono tabular-nums text-[#71717A] leading-none">
                                {count > 0 ? count : ''}
                              </span>
                              <div className="w-full flex-1 flex items-end">
                                <div
                                  className={`w-full rounded-t-md transition-all duration-300 ${barHeightClass} ${
                                    count > 0
                                      ? 'bg-[#C81E2B] dark:bg-[#E22B39]'
                                      : 'bg-black/[0.06] dark:bg-white/[0.08]'
                                  }`}
                                />
                              </div>
                              <span className="text-[10px] text-[#71717A] leading-none">
                                {cinemaStats.monthLabels[mIdx].slice(0, 3)}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* Top-Rated Films */}
                    {cinemaStats.topRated.length > 0 && (
                      <div className="space-y-2">
                        <p className="text-xs font-semibold text-[#52525B] dark:text-[#A1A1AA]">
                          {t.tickets.statsTopRated}
                        </p>
                        <ol className="divide-y divide-black/[0.06] dark:divide-white/[0.06]">
                          {cinemaStats.topRated.map((item, idx) => (
                            <li
                              key={item.id}
                              className="py-2 first:pt-0 last:pb-0 flex items-center justify-between gap-3 text-xs"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="font-mono tabular-nums text-[#71717A] w-4 shrink-0">
                                  {idx + 1}.
                                </span>
                                <span className="font-medium text-[#141417] dark:text-[#F5F5F7] truncate">
                                  {item.title}
                                </span>
                                {item.theaterName && (
                                  <span className="hidden sm:inline text-[#71717A] truncate">
                                    · {item.theaterName}
                                  </span>
                                )}
                              </div>
                              <span className="inline-flex items-center gap-1 font-mono font-semibold tabular-nums text-[#141417] dark:text-[#F5F5F7] shrink-0">
                                <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400 shrink-0" />
                                <span>
                                  {Number.isInteger(item.rating)
                                    ? item.rating
                                    : lang === 'sv'
                                      ? item.rating.toFixed(1).replace('.', ',')
                                      : item.rating.toFixed(1)}
                                </span>
                              </span>
                            </li>
                          ))}
                        </ol>
                      </div>
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </section>

          {upcoming.length > 0 && (
            <section className="space-y-2.5 sm:space-y-3">
              <h2 className="text-sm font-semibold text-[#52525B] dark:text-[#A1A1AA]">
                {t.tickets.upcomingHeading} ({upcoming.length})
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 md:gap-4">
                <AnimatePresence mode="popLayout">
                  {upcoming.map((tk, idx) => renderTicketCard(tk, false, idx))}
                </AnimatePresence>
              </div>
            </section>
          )}

          {past.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => setShowPast((v) => !v)}
                  className="min-h-[44px] inline-flex items-center gap-2 text-sm font-semibold text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7] cursor-pointer"
                >
                  <span>
                    {t.tickets.pastHeading} ({past.length})
                  </span>
                  <motion.span
                    animate={{rotate: showPast ? 180 : 0}}
                    transition={TICKET_HOVER_SPRING}
                    className="inline-flex items-center justify-center"
                  >
                    <ChevronDown className="w-4 h-4" />
                  </motion.span>
                </button>
              </div>

              <AnimatePresence initial={false}>
                {showPast && (
                  <motion.div
                    initial={{opacity: 0, height: 0}}
                    animate={{opacity: 1, height: 'auto'}}
                    exit={{opacity: 0, height: 0}}
                    transition={{type: 'spring', stiffness: 360, damping: 34}}
                    className="overflow-hidden"
                  >
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 md:gap-4 pt-1 pb-2">
                      <AnimatePresence mode="popLayout">
                        {past.map((tk, idx) => renderTicketCard(tk, true, idx))}
                      </AnimatePresence>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
