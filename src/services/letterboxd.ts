import type {LetterboxdEntry} from '../types/cinema';
import {fetchApiResponse, fetchNativeSafe, hasServerApi} from './runtime';

const LETTERBOXD_CACHE_KEY = 'fslite_letterboxd_v1';
const VALID_USERNAME_RE = /^[a-zA-Z0-9_]{1,30}$/;

export interface LetterboxdFeedResult {
  username: string;
  profileUrl: string;
  syncedAt: string;
  entries: LetterboxdEntry[];
}

export function sanitizeLetterboxdUsername(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/^https?:\/\/(?:www\.)?letterboxd\.com\//i, '')
    .replace(/^@/, '')
    .split('/')[0]
    .trim();
  return VALID_USERNAME_RE.test(cleaned) ? cleaned : '';
}

export function normalizeFilmTitle(title: string): string {
  return title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function buildLetterboxdFilmSearchUrl(title: string): string {
  return `https://letterboxd.com/search/films/${encodeURIComponent(title.trim())}/`;
}

export function buildLetterboxdProfileUrl(username: string): string {
  return `https://letterboxd.com/${encodeURIComponent(username)}/`;
}

export function loadCachedLetterboxd(): LetterboxdFeedResult | null {
  try {
    const raw = localStorage.getItem(LETTERBOXD_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LetterboxdFeedResult;
    if (!parsed || typeof parsed.username !== 'string' || !Array.isArray(parsed.entries)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveCachedLetterboxd(data: LetterboxdFeedResult): void {
  try {
    localStorage.setItem(LETTERBOXD_CACHE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearCachedLetterboxd(): void {
  try {
    localStorage.removeItem(LETTERBOXD_CACHE_KEY);
  } catch {
    // Ignore
  }
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .trim();
}

function extractXmlTag(block: string, tagName: string): string {
  const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = block.match(new RegExp(`<${escaped}[^>]*>([\\s\\S]*?)<\\/${escaped}>`, 'i'));
  return m ? decodeXmlEntities(m[1]) : '';
}

export function parseLetterboxdRssXml(xml: string, username: string): LetterboxdFeedResult {
  const itemMatches = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];
  const entries: LetterboxdEntry[] = [];
  const seen = new Set<string>();

  for (const item of itemMatches) {
    const filmTitle = extractXmlTag(item, 'letterboxd:filmTitle');
    if (!filmTitle) continue;

    const normalizedTitle = normalizeFilmTitle(filmTitle);
    if (!normalizedTitle || seen.has(normalizedTitle)) continue;
    seen.add(normalizedTitle);

    const yearRaw = extractXmlTag(item, 'letterboxd:filmYear');
    const yearNum = Number(yearRaw);
    const watchedRaw = extractXmlTag(item, 'letterboxd:watchedDate');
    const ratingRaw = extractXmlTag(item, 'letterboxd:memberRating');
    const ratingNum = ratingRaw ? Number(ratingRaw) : NaN;
    const rawLink = extractXmlTag(item, 'link');
    const safeLink =
      rawLink && /^https:\/\/letterboxd\.com\//i.test(rawLink)
        ? rawLink
        : buildLetterboxdFilmSearchUrl(filmTitle);

    entries.push({
      title: filmTitle,
      normalizedTitle,
      year: !Number.isNaN(yearNum) && yearNum > 1880 ? yearNum : null,
      watchedDate: /^\d{4}-\d{2}-\d{2}$/.test(watchedRaw) ? watchedRaw : null,
      rating: !Number.isNaN(ratingNum) && ratingNum >= 0.5 && ratingNum <= 5 ? ratingNum : null,
      link: safeLink,
    });
  }

  return {
    username,
    profileUrl: buildLetterboxdProfileUrl(username),
    syncedAt: new Date().toISOString(),
    entries,
  };
}

export async function fetchLetterboxdFeed(rawUsername: string): Promise<LetterboxdFeedResult> {
  const username = sanitizeLetterboxdUsername(rawUsername);
  if (!username) {
    throw new Error('INVALID_USERNAME');
  }

  // Primary on Web: server proxy route (avoids browser CORS)
  if (hasServerApi()) {
    try {
      const res = await fetchApiResponse(
        `/api/letterboxd/rss?username=${encodeURIComponent(username)}`,
      );
      if (res.status === 404) {
        const ct = res.headers.get('content-type') || '';
        if (ct.includes('application/json')) {
          throw new Error('USER_NOT_FOUND');
        }
      }
      if (res.ok) {
        const contentType = res.headers.get('content-type') || '';
        if (contentType.includes('application/json')) {
          const data = (await res.json()) as LetterboxdFeedResult;
          if (data && Array.isArray(data.entries)) {
            saveCachedLetterboxd(data);
            return data;
          }
        }
      }
    } catch (err) {
      if (err instanceof Error && err.message === 'USER_NOT_FOUND') {
        throw err;
      }
      // Fall through to direct fetch
    }
  }

  const directRes = await fetchNativeSafe(
    `https://letterboxd.com/${encodeURIComponent(username)}/rss/`,
    {headers: {Accept: 'application/rss+xml, application/xml, text/xml'}},
    7500,
  );
  if (directRes.status === 404) {
    throw new Error('USER_NOT_FOUND');
  }
  if (!directRes.ok) {
    throw new Error(`LETTERBOXD_HTTP_${directRes.status}`);
  }
  const xml = await directRes.text();
  const parsed = parseLetterboxdRssXml(xml, username);
  saveCachedLetterboxd(parsed);
  return parsed;
}

export function findLetterboxdMatch(
  entries: LetterboxdEntry[],
  title: string,
  originalTitle?: string,
): LetterboxdEntry | null {
  if (!entries.length) return null;
  const targets = [normalizeFilmTitle(title), originalTitle ? normalizeFilmTitle(originalTitle) : '']
    .filter(Boolean);
  if (!targets.length) return null;

  for (const entry of entries) {
    if (targets.includes(entry.normalizedTitle)) {
      return entry;
    }
  }
  return null;
}
