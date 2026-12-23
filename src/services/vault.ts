import jsQR from 'jsqr';
import QRCode from 'qrcode';
import {toLocalISODate} from '../i18n/translations';
import type {LiveMovie, StoredTicket, UserPreferences} from '../types/cinema';

const TICKETS_KEY = 'fslite_tickets_vault_v1';
const PREFS_KEY = 'fslite_prefs_v1';
const WATCHLIST_KEY = 'fslite_watchlist_v1';
const TRAILER_AUTOPLAY_MIGRATION_KEY = 'fslite_trailer_autoplay_v2_migrated';

export const DEFAULT_PREFERENCES: UserPreferences = {
  language: 'system',
  theme: 'dark',
  selectedCity: 'stockholm',
  selectedTheaterId: 'all',
  favoriteTheaterIds: [],
  privacyBlurDefault: false,
  trailerMode: 'auto',
  trailerMuted: true,
  movieViewMode: 'grid',
  hapticsMode: 'all',
  hapticsStrength: 'medium',
  seatSoundEnabled: true,
};

export function loadPreferences(): UserPreferences {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_PREFERENCES;
    const parsed = JSON.parse(raw) as Partial<UserPreferences>;
    const hapticsMode =
      parsed.hapticsMode === 'all' ||
      parsed.hapticsMode === 'seats' ||
      parsed.hapticsMode === 'off'
        ? parsed.hapticsMode
        : DEFAULT_PREFERENCES.hapticsMode;
    const hapticsStrength =
      parsed.hapticsStrength === 'light' ||
      parsed.hapticsStrength === 'medium' ||
      parsed.hapticsStrength === 'strong'
        ? parsed.hapticsStrength
        : DEFAULT_PREFERENCES.hapticsStrength;

    let trailerMode =
      parsed.trailerMode === 'auto' ||
      parsed.trailerMode === 'click' ||
      parsed.trailerMode === 'off'
        ? parsed.trailerMode
        : DEFAULT_PREFERENCES.trailerMode;
    let trailerMuted =
      typeof parsed.trailerMuted === 'boolean'
        ? parsed.trailerMuted
        : DEFAULT_PREFERENCES.trailerMuted;

    // One-time migration from legacy default ('click') to muted autoplay ('auto')
    try {
      if (!localStorage.getItem(TRAILER_AUTOPLAY_MIGRATION_KEY)) {
        if (trailerMode === 'click') {
          trailerMode = 'auto';
          trailerMuted = true;
        }
        localStorage.setItem(TRAILER_AUTOPLAY_MIGRATION_KEY, '1');
      }
    } catch {
      // Ignore storage availability errors
    }

    return {
      ...DEFAULT_PREFERENCES,
      ...parsed,
      trailerMode,
      trailerMuted,
      movieViewMode: parsed.movieViewMode === 'list' ? 'list' : 'grid',
      hapticsMode,
      hapticsStrength,
      seatSoundEnabled:
        typeof parsed.seatSoundEnabled === 'boolean'
          ? parsed.seatSoundEnabled
          : DEFAULT_PREFERENCES.seatSoundEnabled,
      favoriteTheaterIds: Array.isArray(parsed.favoriteTheaterIds)
        ? parsed.favoriteTheaterIds
        : DEFAULT_PREFERENCES.favoriteTheaterIds,
    };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

export function savePreferences(prefs: UserPreferences): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Storage quota exceeded or unavailable
  }
}

export function loadTickets(): StoredTicket[] {
  try {
    const raw = localStorage.getItem(TICKETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StoredTicket[]) : [];
  } catch {
    return [];
  }
}

export function saveTickets(tickets: StoredTicket[]): void {
  try {
    localStorage.setItem(TICKETS_KEY, JSON.stringify(tickets));
  } catch {
    // Handle quota error gracefully
  }
}

export function loadWatchlist(): LiveMovie[] {
  try {
    const raw = localStorage.getItem(WATCHLIST_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as LiveMovie[]) : [];
  } catch {
    return [];
  }
}

export function saveWatchlist(items: LiveMovie[]): void {
  try {
    localStorage.setItem(WATCHLIST_KEY, JSON.stringify(items));
  } catch {
    // Handle quota error gracefully
  }
}

export function eraseAllLocalData(): void {
  localStorage.removeItem(TICKETS_KEY);
  localStorage.removeItem(PREFS_KEY);
  localStorage.removeItem(WATCHLIST_KEY);
  localStorage.removeItem('fslite_premiere_reminders_v1');
  localStorage.removeItem('fslite_letterboxd_v1');
  localStorage.removeItem('fslite_imdb_entries_v1');
  localStorage.removeItem('fslite_custom_catalog_v1');
  localStorage.removeItem('fslite_live_movies_v1_sv');
  localStorage.removeItem('fslite_live_movies_v1_en');
  localStorage.removeItem('fslite_live_movies_v2_sv');
  localStorage.removeItem('fslite_live_movies_v2_en');
  localStorage.removeItem('fslite_live_movies_v3_sv');
  localStorage.removeItem('fslite_live_movies_v3_en');
  localStorage.removeItem('fslite_live_movies_v4_sv');
  localStorage.removeItem('fslite_live_movies_v4_en');
  localStorage.removeItem('fslite_live_movies_v5_sv');
  localStorage.removeItem('fslite_live_movies_v5_en');
  localStorage.removeItem('fslite_live_movies_v6_sv');
  localStorage.removeItem('fslite_live_movies_v6_en');
  localStorage.removeItem('fslite_upcoming_movies_v1_sv');
  localStorage.removeItem('fslite_upcoming_movies_v1_en');
  localStorage.removeItem('fslite_upcoming_movies_v2_sv');
  localStorage.removeItem('fslite_upcoming_movies_v2_en');
  localStorage.removeItem('fslite_upcoming_movies_v3_sv');
  localStorage.removeItem('fslite_upcoming_movies_v3_en');
  localStorage.removeItem('fslite_upcoming_movies_v4_sv');
  localStorage.removeItem('fslite_upcoming_movies_v4_en');
  localStorage.removeItem('fslite_upcoming_movies_v5_sv');
  localStorage.removeItem('fslite_upcoming_movies_v5_en');
  localStorage.removeItem('fslite_upcoming_movies_v6_sv');
  localStorage.removeItem('fslite_upcoming_movies_v6_en');
  localStorage.removeItem('fslite_upcoming_movies_v7_sv');
  localStorage.removeItem('fslite_upcoming_movies_v7_en');
  localStorage.removeItem('fslite_upcoming_movies_v8_sv');
  localStorage.removeItem('fslite_upcoming_movies_v8_en');
  localStorage.removeItem('fslite_android_release_v1');
  localStorage.removeItem('fslite_android_release_v2');
  localStorage.removeItem('fslite_android_release_v3');
  localStorage.removeItem('fslite_android_release_v4');
  localStorage.removeItem('fslite_android_release_v5');
  localStorage.removeItem('fslite_android_release_v6');
  localStorage.removeItem('fslite_android_release_v7');
  localStorage.removeItem('fslite_android_release_v8');
  localStorage.removeItem('fslite_android_release_v9');
}

export function isTicketUpcoming(ticket: StoredTicket): boolean {
  const todayISO = toLocalISODate(new Date());
  if (ticket.dateISO > todayISO) return true;
  if (ticket.dateISO < todayISO) return false;
  const now = new Date();
  const [h, m] = ticket.time.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return true;
  const ticketMins = h * 60 + m + 90; // Allow late entry window
  const nowMins = now.getHours() * 60 + now.getMinutes();
  return ticketMins >= nowMins;
}

export async function hashPin(pin: string, salt: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(`${salt}:${pin}:fslite-local-pin`);
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const bytes = Array.from(new Uint8Array(hashBuffer));
    return bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  // Fallback deterministic digest if Web Crypto subtle is unavailable in insecure HTTP context
  let h = 2166136261;
  for (let i = 0; i < data.length; i++) {
    h ^= data[i];
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export function generateSalt(): string {
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    const arr = new Uint8Array(12);
    crypto.getRandomValues(arr);
    return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return String(Date.now());
}

export async function renderQrDataUrl(payload: string, width = 320): Promise<string> {
  return QRCode.toDataURL(payload, {
    width,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#111113',
      light: '#FFFFFF',
    },
  });
}

export interface DecodedImageResult {
  decodedPayload: string | null;
  compressedDataUrl: string;
}

export async function processUploadedTicketImage(file: File): Promise<DecodedImageResult> {
  if (!file.type.startsWith('image/')) {
    throw new Error('INVALID_IMAGE');
  }

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('READ_ERROR'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('DECODE_ERROR'));
    el.src = dataUrl;
  });

  // Scale down gently to keep localStorage fast while preserving sharp QR modules
  const maxDim = 960;
  const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', {willReadFrequently: true});
  if (!ctx) {
    return {decodedPayload: null, compressedDataUrl: dataUrl};
  }

  ctx.drawImage(img, 0, 0, w, h);
  const imageData = ctx.getImageData(0, 0, w, h);
  const detected = jsQR(imageData.data, w, h, {inversionAttempts: 'attemptBoth'});

  // Compress saved preview image to keep local vault lightweight
  const compressedDataUrl = canvas.toDataURL('image/webp', 0.86);

  return {
    decodedPayload: detected?.data?.trim() || null,
    compressedDataUrl,
  };
}
