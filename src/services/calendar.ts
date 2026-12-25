import type {ResolvedLanguage, StoredTicket} from '../types/cinema';

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

function formatIcsLocalDateTime(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}T${pad(date.getHours())}${pad(date.getMinutes())}00`;
}

function formatIcsUtcStamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
}

function parseTicketStartDate(dateISO: string, time: string): Date {
  const [y, m, d] = dateISO.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  if (
    !Number.isFinite(y) ||
    !Number.isFinite(m) ||
    !Number.isFinite(d) ||
    !Number.isFinite(hh) ||
    !Number.isFinite(mm)
  ) {
    return new Date();
  }
  return new Date(y, m - 1, d, hh, mm, 0, 0);
}

export function buildTicketIcsContent(ticket: StoredTicket, lang: ResolvedLanguage): string {
  const start = parseTicketStartDate(ticket.dateISO, ticket.time);
  const end = new Date(start.getTime() + 2 * 60 * 60 * 1000);
  const now = new Date();
  const uid = `${ticket.id.replace(/[^a-zA-Z0-9_-]/g, '') || Date.now()}@filmstaden-lite.local`;

  const location = ticket.cityLabel
    ? `${ticket.theaterName}, ${ticket.cityLabel}`
    : ticket.theaterName;

  const detailLines =
    lang === 'sv'
      ? [
          `Film: ${ticket.movieTitle}`,
          `Biograf: ${location}`,
          `Salong: ${ticket.hall} | Rad: ${ticket.row} | Plats: ${ticket.seat}`,
          `Bokningsnummer: ${ticket.bookingRef}`,
        ]
      : [
          `Movie: ${ticket.movieTitle}`,
          `Cinema: ${location}`,
          `Hall: ${ticket.hall} | Row: ${ticket.row} | Seat: ${ticket.seat}`,
          `Booking Ref: ${ticket.bookingRef}`,
        ];

  const alarmSummary =
    lang === 'sv'
      ? `Biovisning om 30 min: ${ticket.movieTitle}`
      : `Movie screening in 30 min: ${ticket.movieTitle}`;

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Filmstaden Lite//Offline Ticket Vault//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${formatIcsUtcStamp(now)}`,
    `DTSTART;TZID=Europe/Stockholm:${formatIcsLocalDateTime(start)}`,
    `DTEND;TZID=Europe/Stockholm:${formatIcsLocalDateTime(end)}`,
    `SUMMARY:${escapeIcsText(ticket.movieTitle)}`,
    `LOCATION:${escapeIcsText(location)}`,
    `DESCRIPTION:${escapeIcsText(detailLines.join('\n'))}`,
    'BEGIN:VALARM',
    'TRIGGER:-PT30M',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escapeIcsText(alarmSummary)}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];

  return `${lines.join('\r\n')}\r\n`;
}

export function downloadTicketIcs(ticket: StoredTicket, lang: ResolvedLanguage): void {
  const ics = buildTicketIcsContent(ticket, lang);
  const safeSlug = ticket.movieTitle
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
  const filename = `${safeSlug || 'cinema-ticket'}-${ticket.dateISO}.ics`;
  const blob = new Blob([ics], {type: 'text/calendar;charset=utf-8'});
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}
