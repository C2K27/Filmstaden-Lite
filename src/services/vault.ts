import jsQR from 'jsqr';
import QRCode from 'qrcode';
import {toLocalISODate} from '../i18n/translations';
import type {StoredTicket, UserPreferences} from '../types/cinema';

const TICKETS_KEY = 'fslite_tickets_vault_v1';
const PREFS_KEY = 'fslite_prefs_v1';

export const DEFAULT_PREFERENCES: UserPreferences = {
  language: 'system',
  theme: 'dark',
  selectedCity: 'stockholm',
  selectedTheaterId: 'rigoletto',
  favoriteTheaterIds: ['rigoletto', 'scandinavia'],
  privacyBlurDefault: false,
  trailerMode: 'click',
  trailerMuted: true,
  movieViewMode: 'grid',
};

export function loadPreferences(): UserPreferences {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_PREFERENCES;
    const parsed = JSON.parse(raw) as Partial<UserPreferences>;
    return {
      ...DEFAULT_PREFERENCES,
      ...parsed,
      movieViewMode: parsed.movieViewMode === 'list' ? 'list' : 'grid',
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

export function eraseAllLocalData(): void {
  localStorage.removeItem(TICKETS_KEY);
  localStorage.removeItem(PREFS_KEY);
  localStorage.removeItem('fslite_custom_catalog_v1');
  localStorage.removeItem('fslite_live_movies_v1_sv');
  localStorage.removeItem('fslite_live_movies_v1_en');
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

export function exportLocalBackupJson(tickets: StoredTicket[], prefs: UserPreferences): void {
  const sanitizedPrefs = {...prefs};
  delete sanitizedPrefs.pinHash;
  delete sanitizedPrefs.pinSalt;

  const payload = {
    app: 'Filmstaden Lite',
    exportedAt: new Date().toISOString(),
    tickets,
    preferences: sanitizedPrefs,
  };

  const blob = new Blob([JSON.stringify(payload, null, 2)], {type: 'application/json'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `filmstaden-lite-backup-${toLocalISODate(new Date())}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export interface ParsedBackupPayload {
  tickets: StoredTicket[];
  preferences?: Partial<UserPreferences>;
}

const VALID_SOURCES = new Set(['qr_image', 'pkpass', 'camera', 'manual']);

export function parseLocalBackupJson(rawJson: string): ParsedBackupPayload {
  const parsed = JSON.parse(rawJson) as {
    tickets?: unknown;
    preferences?: unknown;
  };
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.tickets)) {
    throw new Error('INVALID_BACKUP_FORMAT');
  }

  const validTickets: StoredTicket[] = [];
  for (const item of parsed.tickets) {
    if (!item || typeof item !== 'object') continue;
    const tk = item as Partial<StoredTicket>;
    if (
      typeof tk.movieTitle === 'string' &&
      tk.movieTitle.trim() &&
      typeof tk.theaterName === 'string' &&
      tk.theaterName.trim()
    ) {
      validTickets.push({
        id:
          typeof tk.id === 'string' && tk.id.trim()
            ? tk.id
            : `restored_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        movieTitle: tk.movieTitle.trim(),
        theaterName: tk.theaterName.trim(),
        cityLabel: typeof tk.cityLabel === 'string' ? tk.cityLabel.trim() : '',
        hall: typeof tk.hall === 'string' ? tk.hall.trim() : '1',
        row: typeof tk.row === 'string' ? tk.row.trim() : '-',
        seat: typeof tk.seat === 'string' ? tk.seat.trim() : '-',
        dateISO:
          typeof tk.dateISO === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(tk.dateISO)
            ? tk.dateISO
            : toLocalISODate(new Date()),
        time: typeof tk.time === 'string' && tk.time.trim() ? tk.time.trim() : '19:00',
        bookingRef:
          typeof tk.bookingRef === 'string' && tk.bookingRef.trim()
            ? tk.bookingRef.trim()
            : 'RESTORED',
        qrPayload: typeof tk.qrPayload === 'string' ? tk.qrPayload : '',
        qrImageDataUrl:
          typeof tk.qrImageDataUrl === 'string' && tk.qrImageDataUrl.startsWith('data:image/')
            ? tk.qrImageDataUrl
            : undefined,
        source:
          typeof tk.source === 'string' && VALID_SOURCES.has(tk.source)
            ? (tk.source as StoredTicket['source'])
            : 'manual',
        createdAt: typeof tk.createdAt === 'number' ? tk.createdAt : Date.now(),
      });
    }
  }

  let preferences: Partial<UserPreferences> | undefined;
  if (parsed.preferences && typeof parsed.preferences === 'object') {
    const p = parsed.preferences as Partial<UserPreferences>;
    preferences = {};
    if (p.language === 'system' || p.language === 'sv' || p.language === 'en') {
      preferences.language = p.language;
    }
    if (p.theme === 'dark' || p.theme === 'light' || p.theme === 'system') {
      preferences.theme = p.theme;
    }
    if (typeof p.selectedCity === 'string') {
      preferences.selectedCity = p.selectedCity;
    }
    if (typeof p.selectedTheaterId === 'string') {
      preferences.selectedTheaterId = p.selectedTheaterId;
    }
    if (Array.isArray(p.favoriteTheaterIds)) {
      preferences.favoriteTheaterIds = p.favoriteTheaterIds.filter(
        (id): id is string => typeof id === 'string',
      );
    }
    if (typeof p.privacyBlurDefault === 'boolean') {
      preferences.privacyBlurDefault = p.privacyBlurDefault;
    }
    if (p.trailerMode === 'click' || p.trailerMode === 'auto' || p.trailerMode === 'off') {
      preferences.trailerMode = p.trailerMode;
    }
    if (typeof p.trailerMuted === 'boolean') {
      preferences.trailerMuted = p.trailerMuted;
    }
    if (p.movieViewMode === 'grid' || p.movieViewMode === 'list') {
      preferences.movieViewMode = p.movieViewMode;
    }
  }

  return {tickets: validTickets, preferences};
}
