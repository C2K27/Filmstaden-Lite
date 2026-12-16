import type {ResolvedLanguage} from '../types/cinema';

export function formatPremiereDate(isoDate: string, lang: ResolvedLanguage): string {
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return isoDate;
  const date = new Date(parts[0], parts[1] - 1, parts[2]);
  const locale = lang === 'sv' ? 'sv-SE' : 'en-GB';
  return new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
    .format(date)
    .replace(/\./g, '');
}

export function formatMonthBucketLabel(ym: string, lang: ResolvedLanguage): string {
  const [yStr, mStr] = ym.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  if (Number.isNaN(year) || Number.isNaN(month) || month < 1 || month > 12) return ym;
  const date = new Date(year, month - 1, 1);
  const locale = lang === 'sv' ? 'sv-SE' : 'en-GB';
  const raw = new Intl.DateTimeFormat(locale, {month: 'short', year: 'numeric'})
    .format(date)
    .replace(/\./g, '');
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

export function formatPremiereCountdown(
  isoDate: string | null | undefined,
  lang: ResolvedLanguage,
  now = new Date(),
): string | null {
  if (!isoDate) return null;
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null;

  const target = new Date(parts[0], parts[1] - 1, parts[2]);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.round((target.getTime() - today.getTime()) / 86400000);

  if (diffDays < 0) return null;
  if (diffDays === 0) return lang === 'sv' ? 'Premiär idag' : 'Opens today';
  if (diffDays === 1) return lang === 'sv' ? 'Premiär imorgon' : 'Opens tomorrow';
  if (diffDays < 60) {
    return lang === 'sv' ? `Om ${diffDays} dagar` : `In ${diffDays} days`;
  }
  const months = Math.round(diffDays / 30);
  return lang === 'sv'
    ? `Om ${months} ${months === 1 ? 'månad' : 'månader'}`
    : `In ${months} ${months === 1 ? 'month' : 'months'}`;
}

export interface TicketCountdownInfo {
  label: string;
  isImminent: boolean;
  isLive: boolean;
}

export function formatTicketShowtimeCountdown(
  dateISO: string,
  time: string,
  lang: ResolvedLanguage,
  now = new Date(),
): TicketCountdownInfo | null {
  const dateParts = dateISO.split('-').map(Number);
  const timeParts = time.split(':').map(Number);
  if (dateParts.length !== 3 || dateParts.some(Number.isNaN)) return null;
  const h = Number.isNaN(timeParts[0]) ? 19 : timeParts[0];
  const m = Number.isNaN(timeParts[1]) ? 0 : timeParts[1];

  const start = new Date(dateParts[0], dateParts[1] - 1, dateParts[2], h, m, 0, 0);
  const diffMs = start.getTime() - now.getTime();
  const diffMins = Math.round(diffMs / 60000);

  if (diffMins < -120) return null;
  if (diffMins <= 0) {
    return {
      label: lang === 'sv' ? 'Pågår nu' : 'In progress',
      isImminent: true,
      isLive: true,
    };
  }
  if (diffMins < 60) {
    return {
      label: lang === 'sv' ? `Börjar om ${diffMins} min` : `Starts in ${diffMins} min`,
      isImminent: true,
      isLive: false,
    };
  }
  if (diffMins < 24 * 60) {
    const hours = Math.floor(diffMins / 60);
    const remMins = diffMins % 60;
    const label =
      lang === 'sv'
        ? remMins > 0
          ? `Börjar om ${hours} tim ${remMins} min`
          : `Börjar om ${hours} tim`
        : remMins > 0
          ? `Starts in ${hours}h ${remMins}m`
          : `Starts in ${hours}h`;
    return {
      label,
      isImminent: hours <= 2,
      isLive: false,
    };
  }

  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const targetDay = new Date(dateParts[0], dateParts[1] - 1, dateParts[2]);
  const diffDays = Math.round((targetDay.getTime() - today.getTime()) / 86400000);
  if (diffDays === 1) {
    return {
      label: lang === 'sv' ? `Imorgon kl ${time}` : `Tomorrow at ${time}`,
      isImminent: false,
      isLive: false,
    };
  }
  return {
    label: lang === 'sv' ? `Om ${diffDays} dagar` : `In ${diffDays} days`,
    isImminent: false,
    isLive: false,
  };
}
