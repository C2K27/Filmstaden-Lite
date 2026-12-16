import type {
  LiveMovie,
  PremiereReminder,
  PremiereReminderStage,
  ResolvedLanguage,
} from '../types/cinema';

export const PREMIERE_REMINDERS_KEY = 'fslite_premiere_reminders_v1';

export type BrowserNotificationState = 'granted' | 'denied' | 'default' | 'unsupported';

function parseLocalIsoDate(isoDate: string): Date | null {
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
  return new Date(parts[0], parts[1] - 1, parts[2]);
}

function getLocalDayDiff(releaseDateISO: string, now = new Date()): number | null {
  const target = parseLocalIsoDate(releaseDateISO);
  if (!target) return null;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target.getTime() - today.getTime()) / (24 * 60 * 60 * 1000));
}

export function isUpcomingRemindableDate(
  releaseDateISO?: string | null,
  now = new Date(),
): boolean {
  if (!releaseDateISO) return false;
  const diff = getLocalDayDiff(releaseDateISO, now);
  return diff !== null && diff >= 0;
}

export function getPremiereReminderStage(
  releaseDateISO: string,
  now = new Date(),
): PremiereReminderStage | null {
  const diff = getLocalDayDiff(releaseDateISO, now);
  if (diff === 1) return 'day_before';
  if (diff === 0) return 'premiere_day';
  return null;
}

export function loadPremiereReminders(now = new Date()): PremiereReminder[] {
  try {
    const raw = localStorage.getItem(PREMIERE_REMINDERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return (parsed as PremiereReminder[]).filter((item) => {
      if (!item || typeof item.movieId !== 'string' || typeof item.releaseDateISO !== 'string') {
        return false;
      }
      const diff = getLocalDayDiff(item.releaseDateISO, now);
      // Automatically prune reminders more than 3 days past premiere
      return diff !== null && diff >= -3;
    });
  } catch {
    return [];
  }
}

export function savePremiereReminders(reminders: PremiereReminder[]): void {
  try {
    localStorage.setItem(PREMIERE_REMINDERS_KEY, JSON.stringify(reminders));
  } catch {
    // Ignore quota errors
  }
}

export function createPremiereReminder(movie: LiveMovie): PremiereReminder | null {
  if (!movie.releaseDateISO || !isUpcomingRemindableDate(movie.releaseDateISO)) {
    return null;
  }
  return {
    movieId: movie.id,
    title: movie.title,
    releaseDateISO: movie.releaseDateISO,
    officialSearchUrl: movie.officialSearchUrl,
    posterUrl: movie.posterUrl,
    createdAt: Date.now(),
    notifiedDayBefore: false,
    notifiedPremiereDay: false,
    dismissedStage: null,
  };
}

interface AndroidNotificationBridge {
  getNotificationPermission?: () => string;
  requestNotificationPermission?: () => void;
  showPremiereNotification?: (tag: string, title: string, body: string) => boolean;
}

function getAndroidBridge(): AndroidNotificationBridge | null {
  if (typeof window === 'undefined') return null;
  const candidate = (window as Window & {FilmstadenAndroidBridge?: AndroidNotificationBridge})
    .FilmstadenAndroidBridge;
  return candidate && typeof candidate.getNotificationPermission === 'function' ? candidate : null;
}

export function getNotificationPermissionState(): BrowserNotificationState {
  const androidBridge = getAndroidBridge();
  if (androidBridge) {
    try {
      const state = androidBridge.getNotificationPermission?.();
      if (state === 'granted' || state === 'denied' || state === 'default') {
        return state;
      }
    } catch {
      // Fall through to web Notification API
    }
  }

  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  const perm = window.Notification.permission;
  if (perm === 'granted' || perm === 'denied' || perm === 'default') {
    return perm;
  }
  return 'unsupported';
}

export async function requestBrowserNotificationPermission(): Promise<BrowserNotificationState> {
  const androidBridge = getAndroidBridge();
  if (androidBridge && typeof androidBridge.requestNotificationPermission === 'function') {
    const current = getNotificationPermissionState();
    if (current === 'granted') {
      return 'granted';
    }
    return new Promise<BrowserNotificationState>((resolve) => {
      let settled = false;
      const finish = (state: BrowserNotificationState) => {
        if (settled) return;
        settled = true;
        window.removeEventListener('fslite:android-notification-permission', onResult);
        window.clearTimeout(timer);
        resolve(state);
      };
      const onResult = (ev: Event) => {
        const detail = (ev as CustomEvent<{state?: string}>).detail;
        const next = detail?.state;
        if (next === 'granted' || next === 'denied' || next === 'default') {
          finish(next);
        } else {
          finish(getNotificationPermissionState());
        }
      };
      const timer = window.setTimeout(() => {
        finish(getNotificationPermissionState());
      }, 15000);
      window.addEventListener('fslite:android-notification-permission', onResult);
      try {
        androidBridge.requestNotificationPermission?.();
      } catch {
        finish('unsupported');
      }
    });
  }

  const current = getNotificationPermissionState();
  if (current !== 'default') {
    return current;
  }
  try {
    const result = await window.Notification.requestPermission();
    if (result === 'granted' || result === 'denied' || result === 'default') {
      return result;
    }
    return 'unsupported';
  } catch {
    return 'unsupported';
  }
}

export async function sendLocalPremiereNotification(
  reminder: PremiereReminder,
  stage: PremiereReminderStage,
  lang: ResolvedLanguage,
): Promise<boolean> {
  if (getNotificationPermissionState() !== 'granted') {
    return false;
  }

  const title =
    stage === 'premiere_day'
      ? lang === 'sv'
        ? `Biopremiär idag: ${reminder.title}`
        : `Premieres today: ${reminder.title}`
      : lang === 'sv'
        ? `Premiär imorgon: ${reminder.title}`
        : `Premieres tomorrow: ${reminder.title}`;

  const body =
    stage === 'premiere_day'
      ? lang === 'sv'
        ? 'Nu på bio! Öppna Filmstaden Lite för tider och biljetter.'
        : 'Opens in cinemas today! Open Filmstaden Lite for showtimes.'
      : lang === 'sv'
        ? 'Biopremiär imorgon. Öppna Filmstaden Lite för att kolla tider.'
        : 'Opens in cinemas tomorrow. Open Filmstaden Lite to check showtimes.';

  const tag = `fslite-premiere-${reminder.movieId}-${stage}`;

  const androidBridge = getAndroidBridge();
  if (androidBridge && typeof androidBridge.showPremiereNotification === 'function') {
    try {
      return Boolean(androidBridge.showPremiereNotification(tag, title, body));
    } catch {
      return false;
    }
  }

  const options: NotificationOptions = {
    body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag,
  };

  try {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const registration = await navigator.serviceWorker.getRegistration();
      if (registration && typeof registration.showNotification === 'function') {
        await registration.showNotification(title, options);
        return true;
      }
    }
  } catch {
    // Fall back to standard Web Notification API
  }

  try {
    new window.Notification(title, options);
    return true;
  } catch {
    return false;
  }
}
