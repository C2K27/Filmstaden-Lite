import {
  CalendarPlus,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  Pencil,
  Plus,
  QrCode,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {useMemo, useState} from 'react';
import {formatFullDate, type TranslationBundle} from '../i18n/translations';
import {isTicketUpcoming} from '../services/vault';
import type {ResolvedLanguage, StoredTicket} from '../types/cinema';
import {QrCodeView} from './QrCodeView';
import type {TicketImportMode} from './TicketImportModal';

interface TicketsViewProps {
  tickets: StoredTicket[];
  lang: ResolvedLanguage;
  t: TranslationBundle;
  privacyBlurDefault: boolean;
  onOpenImport: (mode?: TicketImportMode) => void;
  onOpenLiveScanner: () => void;
  onEditTicket: (ticket: StoredTicket) => void;
  onOpenPass: (ticket: StoredTicket) => void;
  onExportCalendar: (ticket: StoredTicket) => void;
  onDeleteTicket: (id: string) => void;
}

export function TicketsView({
  tickets,
  lang,
  t,
  privacyBlurDefault,
  onOpenImport,
  onOpenLiveScanner,
  onEditTicket,
  onOpenPass,
  onExportCalendar,
  onDeleteTicket,
}: TicketsViewProps) {
  const [maskQr, setMaskQr] = useState(privacyBlurDefault);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [showPast, setShowPast] = useState(false);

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

  const handleDeleteClick = (id: string) => {
    if (confirmDeleteId === id) {
      onDeleteTicket(id);
      setConfirmDeleteId(null);
    } else {
      setConfirmDeleteId(id);
    }
  };

  const renderTicketCard = (ticket: StoredTicket) => {
    const sourceText =
      ticket.source === 'pkpass'
        ? t.tickets.sourcePkpass
        : ticket.source === 'camera'
          ? t.tickets.sourceCamera
          : ticket.source === 'qr_image'
            ? t.tickets.sourceQrImage
            : t.tickets.sourceManual;

    return (
      <article
        key={ticket.id}
        className="rounded-2xl bg-white dark:bg-[#1B1B1F] border border-black/[0.08] dark:border-white/[0.08] p-5 flex flex-col justify-between gap-4"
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

            <p className="text-xs font-mono tabular-nums text-[#52525B] dark:text-[#A1A1AA]">
              {formatFullDate(ticket.dateISO, lang)} · {ticket.time}
            </p>

            <div className="pt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
              <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                {t.offline.readyLabel}
              </span>
              <span className="text-[#71717A]">{sourceText}</span>
            </div>
          </div>

          <button
            type="button"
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
          </button>
        </div>

        <div className="pt-3 border-t border-black/[0.07] dark:border-white/[0.07] flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => onOpenPass(ticket)}
            className="min-h-[44px] px-4 rounded-xl bg-[#C81E2B] hover:bg-[#B01824] text-white text-sm font-medium inline-flex items-center gap-2 transition-colors cursor-pointer"
          >
            <QrCode className="w-4 h-4" />
            <span>{t.showtimes.openTicketPass}</span>
          </button>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onExportCalendar(ticket)}
              aria-label={t.tickets.addToCalendar}
              title={t.tickets.addToCalendar}
              className="min-h-[44px] min-w-[44px] px-2.5 rounded-xl text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <CalendarPlus className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">{t.tickets.addToCalendar}</span>
            </button>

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
      </article>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-[#141417] dark:text-[#F5F5F7]">
            {t.tickets.heading}
          </h1>
          <p className="text-sm text-[#52525B] dark:text-[#A1A1AA] flex items-center gap-1.5">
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
              {maskQr ? <Eye className="w-4 h-4 shrink-0" /> : <EyeOff className="w-4 h-4 shrink-0" />}
              <span>{maskQr ? t.tickets.showQr : t.tickets.hideQr}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenLiveScanner}
            className="min-h-[44px] px-4 rounded-xl bg-[#C81E2B] hover:bg-[#B01824] text-white text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
          >
            <Camera className="w-4 h-4 shrink-0" />
            <span>{t.tickets.scanQrBtn}</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenImport('qr_image')}
            className="min-h-[44px] px-4 rounded-xl bg-white dark:bg-[#1B1B1F] border border-black/10 dark:border-white/10 hover:border-black/25 dark:hover:border-white/25 text-[#141417] dark:text-[#F5F5F7] text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>{t.tickets.addTicket}</span>
          </button>
        </div>
      </div>

      {tickets.length === 0 ? (
        <div className="rounded-2xl bg-white dark:bg-[#1B1B1F] border border-black/[0.08] dark:border-white/[0.08] p-8 sm:p-10 text-center space-y-4">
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
            <button
              type="button"
              onClick={onOpenLiveScanner}
              className="w-full sm:w-auto min-h-[46px] px-5 rounded-xl bg-[#C81E2B] hover:bg-[#B01824] text-white text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
            >
              <Camera className="w-4 h-4 shrink-0" />
              <span>{t.tickets.scanQrBtn}</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenImport('qr_image')}
              className="w-full sm:w-auto min-h-[46px] px-5 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] hover:bg-black/[0.07] dark:hover:bg-white/[0.09] text-sm font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-4 h-4 shrink-0 text-[#C81E2B]" />
              <span>{t.tickets.addTicket}</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {upcoming.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-sm font-semibold text-[#52525B] dark:text-[#A1A1AA]">
                {t.tickets.upcomingHeading} ({upcoming.length})
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {upcoming.map(renderTicketCard)}
              </div>
            </section>
          )}

          {past.length > 0 && (
            <section className="space-y-3">
              <button
                type="button"
                onClick={() => setShowPast((v) => !v)}
                className="min-h-[44px] inline-flex items-center gap-2 text-sm font-semibold text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7] cursor-pointer"
              >
                <span>
                  {t.tickets.pastHeading} ({past.length})
                </span>
                {showPast ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              </button>
              {showPast && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 opacity-85">
                  {past.map(renderTicketCard)}
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
