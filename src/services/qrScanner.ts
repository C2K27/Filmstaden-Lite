import jsQR from 'jsqr';
import {toLocalISODate} from '../i18n/translations';
import type {ResolvedLanguage, StoredTicket, Theater} from '../types/cinema';

export type CameraErrorCode =
  | 'permission_denied'
  | 'no_camera'
  | 'camera_in_use'
  | 'insecure_context'
  | 'unsupported'
  | 'generic';

export interface CameraDeviceInfo {
  deviceId: string;
  label: string;
  isRearLikely: boolean;
}

export interface ParsedQrTicketData {
  qrPayload: string;
  bookingRef: string;
  movieTitle?: string;
  theaterName?: string;
  cityLabel?: string;
  hall?: string;
  row?: string;
  seat?: string;
  dateISO?: string;
  time?: string;
  hasStructuredMetadata: boolean;
}

interface BarcodeDetectorLike {
  detect: (source: ImageBitmapSource) => Promise<Array<{rawValue?: string}>>;
}

interface BarcodeDetectorCtor {
  new (options?: {formats?: string[]}): BarcodeDetectorLike;
  getSupportedFormats?: () => Promise<string[]>;
}

const REAR_CAMERA_RE = /\b(back|rear|environment|world|main|wide|bakre)\b/i;

export function classifyCameraError(err: unknown): CameraErrorCode {
  if (typeof window !== 'undefined' && !window.isSecureContext) {
    return 'insecure_context';
  }
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return 'unsupported';
  }
  const name =
    err && typeof err === 'object' && 'name' in err ? String((err as {name?: unknown}).name) : '';

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    return 'permission_denied';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') {
    return 'no_camera';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') {
    return 'camera_in_use';
  }
  return 'generic';
}

export async function listVideoInputDevices(): Promise<CameraDeviceInfo[]> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
    return [];
  }
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const videoInputs = devices.filter((d) => d.kind === 'videoinput');
    return videoInputs.map((d, index) => {
      const rawLabel = d.label?.trim() || '';
      return {
        deviceId: d.deviceId,
        label: rawLabel || `Camera ${index + 1}`,
        isRearLikely: REAR_CAMERA_RE.test(rawLabel),
      };
    });
  } catch {
    return [];
  }
}

export async function openCameraStream(preferredDeviceId?: string): Promise<MediaStream> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    const err = new Error('UNSUPPORTED');
    err.name = 'NotSupportedError';
    throw err;
  }

  const baseVideo: MediaTrackConstraints = {
    width: {ideal: 1280},
    height: {ideal: 720},
  };

  if (preferredDeviceId) {
    try {
      return await navigator.mediaDevices.getUserMedia({
        video: {...baseVideo, deviceId: {exact: preferredDeviceId}},
        audio: false,
      });
    } catch {
      // Fall back to rear-facing ideal constraint if specific deviceId failed
    }
  }

  try {
    return await navigator.mediaDevices.getUserMedia({
      video: {...baseVideo, facingMode: {ideal: 'environment'}},
      audio: false,
    });
  } catch (err) {
    const code = classifyCameraError(err);
    if (code === 'permission_denied' || code === 'camera_in_use' || code === 'insecure_context') {
      throw err;
    }
    // Final fallback: any available camera without resolution/facing constraints
    return navigator.mediaDevices.getUserMedia({video: true, audio: false});
  }
}

export function getTrackTorchSupport(stream: MediaStream | null): boolean {
  const track = stream?.getVideoTracks()[0];
  if (!track || typeof track.getCapabilities !== 'function') return false;
  try {
    const caps = track.getCapabilities() as MediaTrackCapabilities & {torch?: boolean};
    return Boolean(caps.torch);
  } catch {
    return false;
  }
}

export async function setTrackTorch(stream: MediaStream | null, enabled: boolean): Promise<boolean> {
  const track = stream?.getVideoTracks()[0];
  if (!track || typeof track.applyConstraints !== 'function') return false;
  try {
    await track.applyConstraints({
      advanced: [{torch: enabled} as MediaTrackConstraintSet],
    });
    return true;
  } catch {
    return false;
  }
}

export async function createNativeQrDetector(): Promise<BarcodeDetectorLike | null> {
  if (typeof window === 'undefined' || !('BarcodeDetector' in window)) {
    return null;
  }
  const Ctor = (window as unknown as {BarcodeDetector?: BarcodeDetectorCtor}).BarcodeDetector;
  if (!Ctor) return null;
  try {
    if (typeof Ctor.getSupportedFormats === 'function') {
      const formats = await Ctor.getSupportedFormats();
      if (!formats.includes('qr_code')) return null;
    }
    return new Ctor({formats: ['qr_code']});
  } catch {
    return null;
  }
}

/**
 * Decodes a QR code from a live video frame.
 * Prefers hardware-accelerated native BarcodeDetector when available,
 * and falls back to jsQR with both-polarity scanning (full frame + center ROI).
 */
export async function detectQrFromVideoFrame(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D | null,
  nativeDetector: BarcodeDetectorLike | null
): Promise<string | null> {
  if (video.readyState < video.HAVE_ENOUGH_DATA || !video.videoWidth || !video.videoHeight) {
    return null;
  }

  // 1. Hardware-accelerated native BarcodeDetector (Android Chrome, Edge, WebView)
  if (nativeDetector) {
    try {
      const barcodes = await nativeDetector.detect(video);
      for (const item of barcodes) {
        const val = item.rawValue?.trim();
        if (val) return val;
      }
    } catch {
      // Fall through cleanly to jsQR canvas decode
    }
  }

  // 2. Canvas + jsQR fallback (works everywhere including Safari, Firefox, Desktop)
  if (!ctx) return null;

  const vw = video.videoWidth;
  const vh = video.videoHeight;

  // Pass A: Center square ROI (sharpest resolution for small physical paper ticket QR codes)
  const cropSize = Math.round(Math.min(vw, vh) * 0.72);
  const sx = Math.round((vw - cropSize) / 2);
  const sy = Math.round((vh - cropSize) / 2);
  const roiTarget = Math.min(cropSize, 520);

  if (roiTarget >= 120) {
    canvas.width = roiTarget;
    canvas.height = roiTarget;
    ctx.drawImage(video, sx, sy, cropSize, cropSize, 0, 0, roiTarget, roiTarget);
    const roiImage = ctx.getImageData(0, 0, roiTarget, roiTarget);
    const roiCode = jsQR(roiImage.data, roiTarget, roiTarget, {
      inversionAttempts: 'attemptBoth',
    });
    if (roiCode?.data?.trim()) {
      return roiCode.data.trim();
    }
  }

  // Pass B: Full frame scaled down (catches QR codes held slightly off-center)
  const fullW = Math.min(vw, 680);
  const fullH = Math.max(1, Math.round(fullW * (vh / vw)));
  canvas.width = fullW;
  canvas.height = fullH;
  ctx.drawImage(video, 0, 0, fullW, fullH);
  const fullImage = ctx.getImageData(0, 0, fullW, fullH);
  const fullCode = jsQR(fullImage.data, fullW, fullH, {
    inversionAttempts: 'attemptBoth',
  });
  return fullCode?.data?.trim() || null;
}

function cleanText(value: unknown, maxLen = 120): string | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;
  const trimmed = String(value).replace(/\s+/g, ' ').trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLen);
}

function extractDateISO(raw?: string): string | undefined {
  if (!raw) return undefined;
  const iso = raw.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const slash = raw.match(/\b(\d{2})[/.](\d{2})[/.](20\d{2})\b/);
  if (slash) return `${slash[3]}-${slash[2]}-${slash[1]}`;
  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime()) && raw.length >= 8) {
    return toLocalISODate(parsed);
  }
  return undefined;
}

function extractTimeHHMM(raw?: string): string | undefined {
  if (!raw) return undefined;
  const m = raw.match(/\b([01]?\d|2[0-3])[:.]([0-5]\d)\b/);
  if (!m) return undefined;
  return `${m[1].padStart(2, '0')}:${m[2]}`;
}

function matchVerifiedTheater(
  text: string,
  theaters: Theater[],
  lang: ResolvedLanguage
): {theaterName: string; cityLabel: string} | null {
  const lower = text.toLowerCase();
  for (const th of theaters) {
    const full = th.name.toLowerCase();
    const shortName = full.replace(/^filmstaden\s+/i, '').trim();
    if (
      lower.includes(full) ||
      (shortName.length >= 4 && lower.includes(shortName)) ||
      lower.includes(th.id.toLowerCase())
    ) {
      return {
        theaterName: th.name,
        cityLabel: th.cityName[lang],
      };
    }
  }
  return null;
}

function pickFromRecord(rec: Record<string, unknown>, keys: string[]): string | undefined {
  const entries = Object.entries(rec);
  for (const key of keys) {
    const found = entries.find(([k]) => k.toLowerCase() === key.toLowerCase());
    if (found) {
      const val = cleanText(found[1]);
      if (val) return val;
    }
  }
  return undefined;
}

/**
 * Safely parses a scanned physical cinema ticket QR payload into structured fields.
 * Never evaluates code or navigates to scanned URLs.
 */
export function parseScannedTicketPayload(
  rawPayload: string,
  theaters: Theater[],
  lang: ResolvedLanguage
): ParsedQrTicketData {
  const payload = rawPayload.trim().slice(0, 1500);
  let movieTitle: string | undefined;
  let theaterName: string | undefined;
  let cityLabel: string | undefined;
  let hall: string | undefined;
  let row: string | undefined;
  let seat: string | undefined;
  let dateISO: string | undefined;
  let time: string | undefined;
  let bookingRef: string | undefined;

  // 1. JSON payload
  if (payload.startsWith('{') && payload.endsWith('}')) {
    try {
      const parsed = JSON.parse(payload) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        movieTitle = pickFromRecord(parsed, [
          'movie',
          'movieTitle',
          'film',
          'title',
          'titel',
          'event',
        ]);
        theaterName = pickFromRecord(parsed, [
          'theater',
          'theaterName',
          'theatre',
          'cinema',
          'biograf',
          'venue',
        ]);
        cityLabel = pickFromRecord(parsed, ['city', 'cityLabel', 'stad']);
        hall = pickFromRecord(parsed, ['hall', 'salong', 'screen', 'auditorium', 'sal']);
        row = pickFromRecord(parsed, ['row', 'rad']);
        seat = pickFromRecord(parsed, ['seat', 'plats', 'stol']);
        const rawDate = pickFromRecord(parsed, [
          'date',
          'dateISO',
          'datum',
          'start',
          'showtime',
          'datetime',
        ]);
        const rawTime = pickFromRecord(parsed, ['time', 'tid', 'startTime', 'showtime']);
        dateISO = extractDateISO(rawDate);
        time = extractTimeHHMM(rawTime) || extractTimeHHMM(rawDate);
        bookingRef = pickFromRecord(parsed, [
          'bookingRef',
          'booking',
          'bokning',
          'bokningsnummer',
          'ref',
          'reference',
          'order',
          'orderId',
          'ticketId',
          'code',
        ]);
      }
    } catch {
      // Not valid JSON; continue with other parsers
    }
  }

  // 2. URL query params (strictly data extraction, never opened)
  if (!bookingRef && /^https?:\/\//i.test(payload)) {
    try {
      const url = new URL(payload);
      const getParam = (names: string[]) => {
        for (const n of names) {
          const val = url.searchParams.get(n);
          if (val?.trim()) return cleanText(val);
        }
        return undefined;
      };
      movieTitle = movieTitle || getParam(['movie', 'film', 'title', 'event']);
      theaterName = theaterName || getParam(['cinema', 'theater', 'biograf', 'venue']);
      hall = hall || getParam(['hall', 'salong', 'screen']);
      row = row || getParam(['row', 'rad']);
      seat = seat || getParam(['seat', 'plats', 'stol']);
      const rawDate = getParam(['date', 'datum', 'start']);
      const rawTime = getParam(['time', 'tid']);
      dateISO = dateISO || extractDateISO(rawDate);
      time = time || extractTimeHHMM(rawTime) || extractTimeHHMM(rawDate);
      bookingRef =
        bookingRef ||
        getParam(['booking', 'ref', 'ticket', 'code', 'order', 'id', 'bokning']) ||
        cleanText(url.pathname.split('/').filter(Boolean).pop(), 48);
    } catch {
      // Ignore malformed URLs
    }
  }

  // 3. Key-value lines or delimited physical ticket strings (Swedish & English)
  if (!movieTitle || !theaterName || !hall || !row || !seat || !dateISO || !time) {
    const kvMatch = (re: RegExp) => {
      const m = payload.match(re);
      return m?.[1] ? cleanText(m[1], 80) : undefined;
    };
    movieTitle = movieTitle || kvMatch(/(?:^|[\n|;])\s*(?:film|movie|titel|title)\s*[:=]\s*([^\n|;]+)/i);
    theaterName =
      theaterName || kvMatch(/(?:^|[\n|;])\s*(?:biograf|cinema|theater|theatre|venue)\s*[:=]\s*([^\n|;]+)/i);
    hall = hall || kvMatch(/(?:salong|hall|screen|sal)\s*[:=#]?\s*([a-z0-9]{1,8})/i);
    row = row || kvMatch(/(?:rad|row)\s*[:=#]?\s*([a-z0-9]{1,6})/i);
    seat = seat || kvMatch(/(?:plats|stol|seat)\s*[:=#]?\s*([a-z0-9-]{1,8})/i);
    bookingRef =
      bookingRef ||
      kvMatch(/(?:bokningsnummer|bokning|booking|order|ref|ticket)\s*[:=#]\s*([a-z0-9_-]{3,40})/i);

    if (!dateISO) dateISO = extractDateISO(payload);
    if (!time) time = extractTimeHHMM(payload);
  }

  // 4. Match verified Swedish Filmstaden theaters if mentioned anywhere in payload
  const matchedTheater = matchVerifiedTheater(theaterName || payload, theaters, lang);
  if (matchedTheater) {
    theaterName = matchedTheater.theaterName;
    cityLabel = cityLabel || matchedTheater.cityLabel;
  }

  // 5. Fallback booking reference from compact raw code
  const fallbackRef =
    bookingRef ||
    (payload.length <= 42 && !/\s/.test(payload)
      ? payload
      : cleanText(payload.replace(/^https?:\/\/[^/]+\/?/i, ''), 36) || payload.slice(0, 36));

  const hasStructuredMetadata = Boolean(
    movieTitle || theaterName || hall || row || seat || dateISO || time
  );

  return {
    qrPayload: payload,
    bookingRef: fallbackRef,
    movieTitle,
    theaterName,
    cityLabel,
    hall,
    row,
    seat,
    dateISO,
    time,
    hasStructuredMetadata,
  };
}

export function findDuplicateTicketByQr(
  tickets: StoredTicket[],
  qrPayload: string
): StoredTicket | undefined {
  const normalized = qrPayload.trim();
  if (!normalized) return undefined;
  return tickets.find(
    (tk) =>
      tk.qrPayload.trim() === normalized ||
      (tk.bookingRef.trim() === normalized && tk.source === 'camera')
  );
}

export function getNextRoundedShowtime(): string {
  const now = new Date();
  const mins = now.getMinutes();
  const roundedMins = mins <= 15 ? 15 : mins <= 30 ? 30 : mins <= 45 ? 45 : 0;
  const hours = mins > 45 ? (now.getHours() + 1) % 24 : now.getHours();
  return `${String(hours).padStart(2, '0')}:${String(roundedMins).padStart(2, '0')}`;
}
