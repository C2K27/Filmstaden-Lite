import JSZip from 'jszip';
import {toLocalISODate} from '../i18n/translations';

export interface ParsedPkPassResult {
  movieTitle?: string;
  theaterName?: string;
  hall?: string;
  row?: string;
  seat?: string;
  dateISO?: string;
  time?: string;
  bookingRef?: string;
  qrPayload?: string;
}

interface PassField {
  key?: string;
  label?: string;
  value?: string | number;
}

interface PassSection {
  headerFields?: PassField[];
  primaryFields?: PassField[];
  secondaryFields?: PassField[];
  auxiliaryFields?: PassField[];
  backFields?: PassField[];
}

interface PassJson {
  description?: string;
  organizationName?: string;
  serialNumber?: string;
  relevantDate?: string;
  barcode?: {message?: string; altText?: string};
  barcodes?: {message?: string; altText?: string}[];
  eventTicket?: PassSection;
  generic?: PassSection;
  boardingPass?: PassSection;
  coupon?: PassSection;
  storeCard?: PassSection;
}

function collectFields(pass: PassJson): PassField[] {
  const sections = [
    pass.eventTicket,
    pass.generic,
    pass.boardingPass,
    pass.coupon,
    pass.storeCard,
  ].filter(Boolean) as PassSection[];

  const fields: PassField[] = [];
  for (const sec of sections) {
    if (Array.isArray(sec.primaryFields)) fields.push(...sec.primaryFields);
    if (Array.isArray(sec.secondaryFields)) fields.push(...sec.secondaryFields);
    if (Array.isArray(sec.auxiliaryFields)) fields.push(...sec.auxiliaryFields);
    if (Array.isArray(sec.headerFields)) fields.push(...sec.headerFields);
    if (Array.isArray(sec.backFields)) fields.push(...sec.backFields);
  }
  return fields;
}

function findFieldValue(fields: PassField[], patterns: RegExp[]): string | undefined {
  for (const field of fields) {
    const keyLabel = `${field.key || ''} ${field.label || ''}`.trim().toLowerCase();
    const rawVal = field.value !== undefined && field.value !== null ? String(field.value).trim() : '';
    if (!rawVal) continue;
    if (patterns.some((re) => re.test(keyLabel))) {
      return rawVal;
    }
  }
  return undefined;
}

function parseDateAndTime(raw?: string): {dateISO?: string; time?: string} {
  if (!raw) return {};
  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) {
    const hh = String(parsed.getHours()).padStart(2, '0');
    const mm = String(parsed.getMinutes()).padStart(2, '0');
    return {
      dateISO: toLocalISODate(parsed),
      time: `${hh}:${mm}`,
    };
  }
  const dateMatch = raw.match(/(\d{4}-\d{2}-\d{2})/);
  const timeMatch = raw.match(/(\d{1,2}:\d{2})/);
  return {
    dateISO: dateMatch ? dateMatch[1] : undefined,
    time: timeMatch ? timeMatch[1].padStart(5, '0') : undefined,
  };
}

export async function parsePkPassFile(file: File): Promise<ParsedPkPassResult> {
  const zip = await JSZip.loadAsync(file);
  const passEntry = zip.file(/^pass\.json$/i)[0] || zip.file(/\/pass\.json$/i)[0];
  if (!passEntry) {
    throw new Error('MISSING_PASS_JSON');
  }

  const rawText = await passEntry.async('string');
  const pass = JSON.parse(rawText) as PassJson;
  const fields = collectFields(pass);

  const primaryBarcode =
    (Array.isArray(pass.barcodes) && pass.barcodes.find((b) => b?.message)?.message) ||
    pass.barcode?.message ||
    '';

  const altText =
    (Array.isArray(pass.barcodes) && pass.barcodes.find((b) => b?.altText)?.altText) ||
    pass.barcode?.altText ||
    '';

  const firstPrimary =
    pass.eventTicket?.primaryFields?.[0]?.value ||
    pass.generic?.primaryFields?.[0]?.value;

  const movieTitle =
    findFieldValue(fields, [/\b(movie|film|title|titel|event)\b/i]) ||
    (firstPrimary ? String(firstPrimary).trim() : undefined) ||
    pass.description?.trim() ||
    undefined;

  const theaterName =
    findFieldValue(fields, [/\b(biograf|cinema|theater|theatre|venue|platsnamn)\b/i]) ||
    pass.organizationName?.trim() ||
    undefined;

  const hall = findFieldValue(fields, [/\b(salong|hall|screen|auditorium|sal)\b/i]);
  const row = findFieldValue(fields, [/\b(rad|row)\b/i]);
  const seat = findFieldValue(fields, [/\b(plats|stol|seat)\b/i]);

  const bookingField =
    findFieldValue(fields, [/\b(bokning|booking|order|ref|reference|biljettnummer|ticket)\b/i]) ||
    altText.trim() ||
    pass.serialNumber?.trim();

  const dateRaw =
    pass.relevantDate ||
    findFieldValue(fields, [/\b(datum|date|tid|time|start|showtime|visningsdatum)\b/i]);
  const {dateISO, time} = parseDateAndTime(dateRaw);

  const qrPayload = primaryBarcode.trim() || bookingField || undefined;

  return {
    movieTitle,
    theaterName,
    hall,
    row,
    seat,
    dateISO,
    time,
    bookingRef: bookingField || qrPayload,
    qrPayload,
  };
}
