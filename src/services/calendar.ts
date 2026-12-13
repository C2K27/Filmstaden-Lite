function escapeIcsText(input: string): string {
  return input
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

function formatFloatingIcsDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${y}${m}${d}T${hh}${mm}${ss}`;
}

function formatUtcStamp(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const mm = String(date.getUTCMinutes()).padStart(2, '0');
  const ss = String(date.getUTCSeconds()).padStart(2, '0');
  return `${y}${m}${d}T${hh}${mm}${ss}Z`;
}

export interface CalendarEventInput {
  title: string;
  location: string;
  description: string;
  dateISO: string; // YYYY-MM-DD
  time: string; // HH:mm
  durationMinutes?: number;
}

export function downloadCalendarIcs(event: CalendarEventInput): void {
  const [y, m, d] = event.dateISO.split('-').map(Number);
  const [hh, mm] = event.time.split(':').map(Number);
  const start = new Date(
    Number.isNaN(y) ? new Date().getFullYear() : y,
    Number.isNaN(m) ? new Date().getMonth() : m - 1,
    Number.isNaN(d) ? new Date().getDate() : d,
    Number.isNaN(hh) ? 19 : hh,
    Number.isNaN(mm) ? 0 : mm,
    0,
  );
  const end = new Date(start.getTime() + (event.durationMinutes || 120) * 60_000);
  const uid = `fslite-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@local`;

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Filmstaden Lite//Offline Calendar//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${formatUtcStamp(new Date())}`,
    `DTSTART:${formatFloatingIcsDate(start)}`,
    `DTEND:${formatFloatingIcsDate(end)}`,
    `SUMMARY:${escapeIcsText(event.title)}`,
    `LOCATION:${escapeIcsText(event.location)}`,
    `DESCRIPTION:${escapeIcsText(event.description)}`,
    'BEGIN:VALARM',
    'TRIGGER:-PT30M',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escapeIcsText(event.title)}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];

  const blob = new Blob([lines.join('\r\n')], {type: 'text/calendar;charset=utf-8'});
  const url = URL.createObjectURL(blob);
  const slug = event.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32);
  const a = document.createElement('a');
  a.href = url;
  a.download = `filmstaden-lite-${slug || 'screening'}.ics`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
