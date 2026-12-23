import type {ImdbLookupResult} from '../types/cinema';
import {fetchApiResponse, fetchNativeSafe, hasServerApi} from './runtime';

const VALID_IMDB_ID_RE = /^tt\d{5,12}$/i;

export function buildImdbSearchUrl(title: string): string {
  return `https://www.imdb.com/find/?q=${encodeURIComponent(title.trim())}&s=tt&ttype=ft`;
}

export function buildImdbTitleUrl(imdbId: string): string {
  return `https://www.imdb.com/title/${encodeURIComponent(imdbId)}/`;
}

const lookupMemoryCache = new Map<string, ImdbLookupResult | null>();

export async function lookupImdbMovie(
  title: string,
  year?: number | null,
  signal?: AbortSignal,
): Promise<ImdbLookupResult | null> {
  const cleanTitle = title.trim();
  if (cleanTitle.length < 2) return null;

  const cacheKey = `${cleanTitle.toLowerCase()}:${year || ''}`;
  if (lookupMemoryCache.has(cacheKey)) {
    return lookupMemoryCache.get(cacheKey) || null;
  }

  if (hasServerApi()) {
    const params = new URLSearchParams({q: cleanTitle});
    if (year) params.set('year', String(year));

    try {
      const res = await fetchApiResponse(`/api/imdb/lookup?${params.toString()}`, {
        signal,
      });
      if (res.ok) {
        const contentType = res.headers.get('content-type') || '';
        if (contentType.includes('application/json')) {
          const data = (await res.json()) as {result?: ImdbLookupResult | null};
          const result = data?.result || null;
          lookupMemoryCache.set(cacheKey, result);
          return result;
        }
      }
    } catch (err) {
      if (signal?.aborted) throw err;
      // Fall through to direct suggestion lookup
    }
  }

  try {
    const slug = cleanTitle
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '');
    if (!slug) return null;
    const directRes = await fetchNativeSafe(
      `https://v3.sg.media-imdb.com/suggestion/x/${encodeURIComponent(slug)}.json`,
      {headers: {Accept: 'application/json', 'User-Agent': 'FilmstadenLite/1.12.0'}, signal},
      5000,
    );
    if (!directRes.ok) return null;
    const json = (await directRes.json()) as {
      d?: {id?: string; l?: string; qid?: string; y?: number; s?: string}[];
    };
    const items = Array.isArray(json.d) ? json.d : [];
    const match =
      items.find(
        (item) =>
          item.id &&
          VALID_IMDB_ID_RE.test(item.id) &&
          (item.qid === 'movie' || item.qid === 'tvMovie') &&
          (!year || !item.y || Math.abs(item.y - year) <= 1),
      ) ||
      items.find(
        (item) =>
          item.id &&
          VALID_IMDB_ID_RE.test(item.id) &&
          (item.qid === 'movie' || item.qid === 'tvMovie'),
      );

    if (!match || !match.id || !match.l) {
      lookupMemoryCache.set(cacheKey, null);
      return null;
    }

    const result: ImdbLookupResult = {
      imdbId: match.id,
      title: match.l,
      year: typeof match.y === 'number' ? match.y : null,
      cast: typeof match.s === 'string' && match.s.trim() ? match.s.trim() : null,
      url: buildImdbTitleUrl(match.id),
    };
    lookupMemoryCache.set(cacheKey, result);
    return result;
  } catch {
    return null;
  }
}
