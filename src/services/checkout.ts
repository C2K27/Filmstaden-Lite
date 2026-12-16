import type {MouseEvent} from 'react';
import type {ResolvedLanguage} from '../types/cinema';

interface AndroidCheckoutBridge {
  hasPrivateCheckout?: () => boolean;
  openPrivateCheckout?: (url: string, title: string, isDark: boolean, lang: string) => boolean;
  openPrivateCheckoutWithTimer?: (
    url: string,
    title: string,
    isDark: boolean,
    lang: string,
    remainingSeconds: number,
  ) => boolean;
}

function getAndroidCheckoutBridge(): AndroidCheckoutBridge | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const bridge = (window as Window & {FilmstadenAndroidBridge?: AndroidCheckoutBridge})
    .FilmstadenAndroidBridge;
  if (!bridge || typeof bridge.openPrivateCheckout !== 'function') {
    return null;
  }
  return bridge;
}

export function isAllowedFilmstadenUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return false;
  }
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase();
    return (
      parsed.protocol === 'https:' &&
      (host === 'filmstaden.se' || host.endsWith('.filmstaden.se'))
    );
  } catch {
    return false;
  }
}

export function isAndroidPrivateCheckoutAvailable(): boolean {
  const bridge = getAndroidCheckoutBridge();
  if (!bridge) {
    return false;
  }
  if (typeof bridge.hasPrivateCheckout === 'function') {
    try {
      return Boolean(bridge.hasPrivateCheckout());
    } catch {
      return false;
    }
  }
  return true;
}

export interface OpenBookingOptions {
  title?: string;
  lang?: ResolvedLanguage;
  isDark?: boolean;
  remainingSeconds?: number;
}

/**
 * Opens an official Filmstaden URL inside the process-isolated Android Private Checkout Activity
 * when running inside the installed Android APK. Returns true if handled natively, false on web/PWA.
 */
export function openFilmstadenBooking(rawUrl: string, options?: OpenBookingOptions): boolean {
  if (!isAllowedFilmstadenUrl(rawUrl)) {
    return false;
  }
  const bridge = getAndroidCheckoutBridge();
  if (!bridge || typeof bridge.openPrivateCheckout !== 'function') {
    return false;
  }
  const isDark =
    typeof options?.isDark === 'boolean'
      ? options.isDark
      : typeof document !== 'undefined'
        ? document.documentElement.classList.contains('dark')
        : true;
  const safeTitle = (options?.title || 'Filmstaden').trim().slice(0, 80);
  const safeLang: ResolvedLanguage = options?.lang === 'sv' ? 'sv' : 'en';
  const clampedSeconds =
    typeof options?.remainingSeconds === 'number' && Number.isFinite(options.remainingSeconds)
      ? Math.max(1, Math.min(3600, Math.round(options.remainingSeconds)))
      : 0;

  try {
    if (clampedSeconds > 0 && typeof bridge.openPrivateCheckoutWithTimer === 'function') {
      return Boolean(
        bridge.openPrivateCheckoutWithTimer(
          rawUrl.trim(),
          safeTitle,
          isDark,
          safeLang,
          clampedSeconds,
        ),
      );
    }
    return Boolean(bridge.openPrivateCheckout(rawUrl.trim(), safeTitle, isDark, safeLang));
  } catch {
    return false;
  }
}

/**
 * Anchor onClick helper: intercepts official Filmstaden links inside the Android APK
 * so they open in the isolated, tracker-blocked Private Checkout screen, while leaving
 * standard `<a target="_blank" rel="noopener noreferrer">` navigation untouched on web/iOS PWA.
 */
export function handleFilmstadenLinkClick(
  event: MouseEvent<HTMLAnchorElement>,
  rawUrl: string,
  title?: string,
  lang?: ResolvedLanguage,
  remainingSeconds?: number,
): void {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  ) {
    return;
  }
  if (openFilmstadenBooking(rawUrl, {title, lang, remainingSeconds})) {
    event.preventDefault();
  }
}
