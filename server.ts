import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_SEARCH_CACHE_ENTRIES = 120;
const MAX_SEARCH_QUERY_LEN = 80;

interface LiveMovieDTO {
  id: string;
  provider: 'apple' | 'upcoming';
  title: string;
  originalTitle: string;
  synopsis: string;
  runtimeMinutes: number | null;
  genre: string;
  releaseYear: number | null;
  releaseDateISO?: string | null;
  isUpcoming?: boolean;
  director: string | null;
  posterUrl: string | null;
  officialSearchUrl: string;
  previewVideoUrl: string | null;
  youtubeKey: string | null;
  hasTrailer: boolean;
}

interface MoviesCacheEntry {
  expiresAt: number;
  provider: 'apple' | 'upcoming';
  updatedAt: string;
  movies: LiveMovieDTO[];
}

interface ItunesMovieItem {
  kind?: string;
  trackId?: number;
  trackName?: string;
  artistName?: string;
  longDescription?: string;
  shortDescription?: string;
  primaryGenreName?: string;
  releaseDate?: string;
  trackTimeMillis?: number;
  artworkUrl100?: string;
  previewUrl?: string;
}

interface AppleRssEntry {
  id?: {attributes?: {'im:id'?: string}};
  'im:name'?: {label?: string};
  'im:artist'?: {label?: string};
  category?: {attributes?: {label?: string}};
  'im:releaseDate'?: {label?: string};
  summary?: {label?: string};
  'im:image'?: {label?: string}[];
  link?: {attributes?: {rel?: string; type?: string; href?: string}}[];
}

const moviesCache = new Map<'sv' | 'en', MoviesCacheEntry>();
const upcomingCache = new Map<'sv' | 'en', MoviesCacheEntry>();
const searchCache = new Map<string, MoviesCacheEntry>();
let appleRssPoolCache: {expiresAt: number; lang: 'sv' | 'en'; movies: LiveMovieDTO[]} | null = null;

const UPCOMING_CACHE_TTL_MS = 30 * 60 * 1000;
const ALLOWED_POSTER_HOST_RE = /^(is[1-5]-ssl\.mzstatic\.com|upload\.wikimedia\.org)$/i;
const ALLOWED_VIDEO_HOST_RE = /^(video-ssl\.itunes\.apple\.com|mvod\.itunes\.apple\.com|audio-ssl\.itunes\.apple\.com)$/i;

function sanitizePosterUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || !ALLOWED_POSTER_HOST_RE.test(u.hostname)) {
      return null;
    }
    return u.toString();
  } catch {
    return null;
  }
}

function sanitizeVideoUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || !ALLOWED_VIDEO_HOST_RE.test(u.hostname)) {
      return null;
    }
    return u.toString();
  } catch {
    return null;
  }
}

function buildOfficialSearchUrl(title: string): string {
  return `https://www.filmstaden.se/sok/?q=${encodeURIComponent(title.trim())}`;
}

function mapItunesItem(item: ItunesMovieItem, lang: 'sv' | 'en'): LiveMovieDTO {
  const title = (item.trackName || '').trim();
  const rawPoster = item.artworkUrl100
    ? item.artworkUrl100.replace(/\/\d+x\d+bb\.(jpg|png)$/i, '/600x900bb.jpg')
    : null;
  const previewVideoUrl = sanitizeVideoUrl(item.previewUrl);
  const year = item.releaseDate ? Number(item.releaseDate.slice(0, 4)) : null;
  const runtimeMinutes = item.trackTimeMillis
    ? Math.max(1, Math.round(item.trackTimeMillis / 60000))
    : null;

  return {
    id: `apple:${item.trackId}`,
    provider: 'apple',
    title,
    originalTitle: title,
    synopsis: (item.longDescription || item.shortDescription || '').trim(),
    runtimeMinutes,
    genre: (item.primaryGenreName || (lang === 'sv' ? 'Spelfilm' : 'Feature Film')).trim(),
    releaseYear: year && !Number.isNaN(year) ? year : null,
    director: item.artistName?.trim() || null,
    posterUrl: sanitizePosterUrl(rawPoster),
    officialSearchUrl: buildOfficialSearchUrl(title),
    previewVideoUrl,
    youtubeKey: null,
    hasTrailer: Boolean(previewVideoUrl),
  };
}

function mapAppleRssEntry(entry: AppleRssEntry, lang: 'sv' | 'en'): LiveMovieDTO | null {
  const idVal = entry.id?.attributes?.['im:id']?.trim();
  const title = entry['im:name']?.label?.trim();
  if (!idVal || !title) return null;

  const images = Array.isArray(entry['im:image']) ? entry['im:image'] : [];
  const largestImg = images[images.length - 1]?.label || null;
  const highResPoster = largestImg
    ? largestImg.replace(/\/\d+x\d+bb\.(png|jpg)$/i, '/600x900bb.jpg')
    : null;

  const links = Array.isArray(entry.link) ? entry.link : [];
  const videoLink = links.find(
    (l) =>
      l.attributes?.rel === 'enclosure' ||
      (l.attributes?.type && l.attributes.type.toLowerCase().startsWith('video/')),
  );
  const previewVideoUrl = sanitizeVideoUrl(videoLink?.attributes?.href);
  const rawDate = entry['im:releaseDate']?.label || '';
  const year = rawDate ? Number(rawDate.slice(0, 4)) : null;

  return {
    id: `apple:${idVal}`,
    provider: 'apple',
    title,
    originalTitle: title,
    synopsis: (entry.summary?.label || '').trim(),
    runtimeMinutes: null,
    genre: (entry.category?.attributes?.label || (lang === 'sv' ? 'Spelfilm' : 'Feature Film')).trim(),
    releaseYear: year && !Number.isNaN(year) ? year : null,
    director: entry['im:artist']?.label?.trim() || null,
    posterUrl: sanitizePosterUrl(highResPoster),
    officialSearchUrl: buildOfficialSearchUrl(title),
    previewVideoUrl,
    youtubeKey: null,
    hasTrailer: Boolean(previewVideoUrl),
  };
}

async function fetchAppleSwedenRssPool(lang: 'sv' | 'en'): Promise<LiveMovieDTO[]> {
  if (
    appleRssPoolCache &&
    appleRssPoolCache.expiresAt > Date.now() &&
    appleRssPoolCache.lang === lang
  ) {
    return appleRssPoolCache.movies;
  }

  const url = 'https://itunes.apple.com/se/rss/topmovies/limit=100/json';
  const res = await fetch(url, {
    headers: {Accept: 'application/json'},
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    throw new Error(`APPLE_RSS_HTTP_${res.status}`);
  }
  const data = (await res.json()) as {feed?: {entry?: AppleRssEntry[]}};
  const entries = Array.isArray(data.feed?.entry) ? data.feed.entry : [];
  const mapped = entries
    .map((e) => mapAppleRssEntry(e, lang))
    .filter((m): m is LiveMovieDTO => m !== null);

  appleRssPoolCache = {
    expiresAt: Date.now() + CACHE_TTL_MS,
    lang,
    movies: mapped,
  };
  return mapped;
}

async function getSwedenMovies(lang: 'sv' | 'en', forceRefresh: boolean): Promise<MoviesCacheEntry> {
  const cached = moviesCache.get(lang);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached;
  }

  if (forceRefresh) {
    appleRssPoolCache = null;
  }
  const pool = await fetchAppleSwedenRssPool(lang);
  const entry: MoviesCacheEntry = {
    expiresAt: Date.now() + CACHE_TTL_MS,
    provider: 'apple',
    updatedAt: new Date().toISOString(),
    movies: pool.slice(0, 18),
  };
  moviesCache.set(lang, entry);
  return entry;
}

async function searchSwedenMovies(query: string, lang: 'sv' | 'en'): Promise<MoviesCacheEntry> {
  const cacheKey = `${lang}:${query.toLowerCase()}`;
  const cached = searchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached;
  }

  const lowerQ = query.toLowerCase();
  const byId = new Map<string, LiveMovieDTO>();

  const searchUrl = `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&country=se&limit=50`;
  const [searchRes, rssPool] = await Promise.all([
    fetch(searchUrl, {
      headers: {Accept: 'application/json'},
      signal: AbortSignal.timeout(8000),
    }).catch(() => null),
    fetchAppleSwedenRssPool(lang).catch(() => [] as LiveMovieDTO[]),
  ]);

  if (searchRes && searchRes.ok) {
    const data = (await searchRes.json()) as {results?: ItunesMovieItem[]};
    const items = Array.isArray(data.results) ? data.results : [];
    for (const item of items) {
      if (item.kind === 'feature-movie' && item.trackId && item.trackName) {
        const mapped = mapItunesItem(item, lang);
        if (!byId.has(mapped.id)) {
          byId.set(mapped.id, mapped);
        }
      }
    }
  }

  for (const m of rssPool) {
    const hay = `${m.title} ${m.genre} ${m.director || ''}`.toLowerCase();
    if (hay.includes(lowerQ) && !byId.has(m.id)) {
      byId.set(m.id, m);
    }
  }

  const movies = Array.from(byId.values())
    .sort((a, b) => {
      const aExact = a.title.toLowerCase().includes(lowerQ) ? 0 : 1;
      const bExact = b.title.toLowerCase().includes(lowerQ) ? 0 : 1;
      if (aExact !== bExact) return aExact - bExact;
      const aTr = a.hasTrailer ? 0 : 1;
      const bTr = b.hasTrailer ? 0 : 1;
      if (aTr !== bTr) return aTr - bTr;
      return (b.releaseYear || 0) - (a.releaseYear || 0);
    })
    .slice(0, 24);

  const entry: MoviesCacheEntry = {
    expiresAt: Date.now() + CACHE_TTL_MS,
    provider: 'apple',
    updatedAt: new Date().toISOString(),
    movies,
  };

  if (searchCache.size >= MAX_SEARCH_CACHE_ENTRIES) {
    const oldestKey = searchCache.keys().next().value;
    if (oldestKey) searchCache.delete(oldestKey);
  }
  searchCache.set(cacheKey, entry);
  return entry;
}

const MONTH_NAME_TO_NUM: Record<string, number> = {
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
};

interface RawUpcomingFilm {
  wikiTitle: string;
  displayTitle: string;
  releaseDateISO: string;
  director: string | null;
  studio: string | null;
}

function stripWikiMarkup(raw: string): string {
  return raw
    .replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, '')
    .replace(/<ref[^>]*\/>/gi, '')
    .replace(/\[\[(?:[^|\]]+\|)?([^\]]+)\]\]/g, '$1')
    .replace(/''+/g, '')
    .replace(/\{\{[^}]+\}\}/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function inferGenreFromText(text: string, lang: 'sv' | 'en'): string {
  const lower = text.toLowerCase();
  const rules: [RegExp, string, string][] = [
    [/\b(sci-fi|science fiction|space|cyberpunk|dystopian)\b/, 'Sci-Fi', 'Sci-Fi'],
    [/\b(animated|animation|anime|pixar|dreamworks)\b/, 'Animerat', 'Animation'],
    [/\b(horror|supernatural|slasher|vampire|zombie|haunted)\b/, 'Skräck', 'Horror'],
    [/\b(superhero|marvel|dc studios|batman|spider-man|avengers)\b/, 'Action', 'Action'],
    [/\b(action|martial arts|espionage|spy|heist)\b/, 'Action', 'Action'],
    [/\b(thriller|mystery|suspense|crime|detective)\b/, 'Thriller', 'Thriller'],
    [/\b(romantic comedy|rom-com|romance|romantic)\b/, 'Romantik', 'Romance'],
    [/\b(comedy|satire|parody|comedic)\b/, 'Komedi', 'Comedy'],
    [/\b(fantasy|magical|mytholog|wizard|dragon)\b/, 'Fantasy', 'Fantasy'],
    [/\b(adventure|expedition|quest)\b/, 'Äventyr', 'Adventure'],
    [/\b(musical|concert)\b/, 'Musikal', 'Musical'],
    [/\b(documentary|biographical|biopic)\b/, 'Drama', 'Drama'],
    [/\b(drama|historical|war film)\b/, 'Drama', 'Drama'],
  ];
  for (const [re, svLabel, enLabel] of rules) {
    if (re.test(lower)) return lang === 'sv' ? svLabel : enLabel;
  }
  return lang === 'sv' ? 'Kommande premiär' : 'Upcoming Release';
}

function parseWikipediaYearFilms(wikitext: string, year: number, todayISO: string): RawUpcomingFilm[] {
  const results: RawUpcomingFilm[] = [];
  const rows = wikitext.split(/\n\|-/);
  let currentMonth = 0;
  let currentDay = 0;

  for (const row of rows) {
    const sortMonthMatch = row.match(/data-sort-value="(\d{2})"/);
    const ariaMonthMatch = row.match(/aria-label="([A-Za-z]+)"/);
    if (sortMonthMatch) {
      const m = Number(sortMonthMatch[1]);
      if (m >= 1 && m <= 12) {
        currentMonth = m;
        currentDay = 0;
      }
    } else if (ariaMonthMatch) {
      const mapped = MONTH_NAME_TO_NUM[ariaMonthMatch[1].toLowerCase()];
      if (mapped) {
        currentMonth = mapped;
        currentDay = 0;
      }
    }

    const dayMatch = row.match(/\|\s*(?:rowspan="\d+"\s*)?style="text-align:\s*center;"\s*\|\s*'''(\d{1,2})'''/);
    if (dayMatch) {
      currentDay = Number(dayMatch[1]);
    }

    if (currentMonth < 1 || currentMonth > 12 || currentDay < 1 || currentDay > 31) {
      continue;
    }

    const titleLinkMatch = row.match(/\|\s*''\[\[([^|\]]+)(?:\|([^\]]+))?\]\]''/);
    if (!titleLinkMatch) continue;

    const wikiTitle = titleLinkMatch[1].trim();
    const displayTitle = (titleLinkMatch[2] || titleLinkMatch[1]).replace(/\s*\([^)]*film\)$/i, '').trim();
    if (!displayTitle || displayTitle.length < 2) continue;

    const releaseDateISO = `${year}-${String(currentMonth).padStart(2, '0')}-${String(currentDay).padStart(2, '0')}`;
    if (releaseDateISO < todayISO) continue;

    const afterTitle = row.slice((titleLinkMatch.index || 0) + titleLinkMatch[0].length);
    const cells = afterTitle.split('||');
    const studio = cells[1] ? stripWikiMarkup(cells[1]).slice(0, 80) : null;
    const crewRaw = cells[2] ? stripWikiMarkup(cells[2]) : '';
    const directorMatch = crewRaw.match(/^([^;(]{2,60})\s*\((?:[^)]*director[^)]*)\)/i);
    const director = directorMatch ? directorMatch[1].replace(/,\s*$/, '').trim() : null;

    results.push({
      wikiTitle,
      displayTitle,
      releaseDateISO,
      director: director || null,
      studio: studio || null,
    });
  }

  return results;
}

async function fetchUpcomingMovies(lang: 'sv' | 'en', forceRefresh: boolean): Promise<MoviesCacheEntry> {
  const cached = upcomingCache.get(lang);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached;
  }

  const now = new Date();
  const currentYear = now.getFullYear();
  const nextYear = currentYear + 1;
  const todayISO = now.toISOString().slice(0, 10);
  const headers = {
    Accept: 'application/json',
    'User-Agent': 'FilmstadenLite/1.0 (https://github.com/C2K27/Filmstaden-Lite)',
  };

  const pagesToFetch = [
    {year: currentYear, page: `List_of_American_films_of_${currentYear}`},
    {year: nextYear, page: `List_of_American_films_of_${nextYear}`},
  ];

  const pageResults = await Promise.all(
    pagesToFetch.map(async ({year, page}) => {
      try {
        const res = await fetch(
          `https://en.wikipedia.org/w/api.php?action=parse&page=${encodeURIComponent(page)}&prop=wikitext&format=json`,
          {headers, signal: AbortSignal.timeout(8000)},
        );
        if (!res.ok) return [] as RawUpcomingFilm[];
        const data = (await res.json()) as {parse?: {wikitext?: {'*'?: string}}};
        const wt = data.parse?.wikitext?.['*'] || '';
        return parseWikipediaYearFilms(wt, year, todayISO);
      } catch {
        return [] as RawUpcomingFilm[];
      }
    }),
  );

  const seenTitles = new Set<string>();
  const upcomingRaw: RawUpcomingFilm[] = [];
  for (const list of pageResults) {
    for (const item of list) {
      const key = item.displayTitle.toLowerCase();
      if (!seenTitles.has(key)) {
        seenTitles.add(key);
        upcomingRaw.push(item);
      }
    }
  }

  upcomingRaw.sort((a, b) => a.releaseDateISO.localeCompare(b.releaseDateISO));
  const selected = upcomingRaw.slice(0, 24);

  // Batch enrich selected titles in one MediaWiki query for real posters & clean plain-text extracts
  const enrichedByTitle = new Map<string, {posterUrl: string | null; extract: string}>();
  if (selected.length > 0) {
    try {
      const titlesParam = selected.map((m) => m.wikiTitle).join('|');
      const enrichUrl =
        `https://en.wikipedia.org/w/api.php?action=query&prop=pageimages|extracts` +
        `&piprop=thumbnail&pithumbsize=600&exintro=1&explaintext=1&exsentences=3` +
        `&redirects=1&format=json&titles=${encodeURIComponent(titlesParam)}`;
      const enrichRes = await fetch(enrichUrl, {headers, signal: AbortSignal.timeout(8000)});
      if (enrichRes.ok) {
        const enrichData = (await enrichRes.json()) as {
          query?: {
            normalized?: {from: string; to: string}[];
            redirects?: {from: string; to: string}[];
            pages?: Record<
              string,
              {
                title?: string;
                thumbnail?: {source?: string};
                extract?: string;
              }
            >;
          };
        };

        const pages = Object.values(enrichData.query?.pages || {});
        const pageByTitle = new Map<string, {posterUrl: string | null; extract: string}>();
        for (const p of pages) {
          if (!p.title) continue;
          pageByTitle.set(p.title.toLowerCase(), {
            posterUrl: sanitizePosterUrl(p.thumbnail?.source),
            extract: (p.extract || '').replace(/\s+/g, ' ').trim().slice(0, 420),
          });
        }

        const normMap = new Map<string, string>();
        for (const n of enrichData.query?.normalized || []) {
          normMap.set(n.from.toLowerCase(), n.to.toLowerCase());
        }
        const redirMap = new Map<string, string>();
        for (const r of enrichData.query?.redirects || []) {
          redirMap.set(r.from.toLowerCase(), r.to.toLowerCase());
        }

        for (const item of selected) {
          let key = item.wikiTitle.toLowerCase();
          if (normMap.has(key)) key = normMap.get(key)!;
          if (redirMap.has(key)) key = redirMap.get(key)!;
          const found = pageByTitle.get(key);
          if (found) {
            enrichedByTitle.set(item.wikiTitle, found);
          }
        }
      }
    } catch {
      // Keep base upcoming records if enrichment temporarily fails
    }
  }

  const movies: LiveMovieDTO[] = selected.map((item, idx) => {
    const extra = enrichedByTitle.get(item.wikiTitle);
    const synopsis =
      extra?.extract ||
      (item.studio
        ? lang === 'sv'
          ? `Kommande biopremiär från ${item.studio}.`
          : `Scheduled theatrical release from ${item.studio}.`
        : '');
    const genre = inferGenreFromText(`${item.displayTitle} ${synopsis}`, lang);
    const releaseYear = Number(item.releaseDateISO.slice(0, 4)) || null;

    return {
      id: `upcoming:${item.releaseDateISO}:${idx}:${item.displayTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      provider: 'upcoming',
      title: item.displayTitle,
      originalTitle: item.displayTitle,
      synopsis,
      runtimeMinutes: null,
      genre,
      releaseYear,
      releaseDateISO: item.releaseDateISO,
      isUpcoming: true,
      director: item.director,
      posterUrl: extra?.posterUrl || null,
      officialSearchUrl: buildOfficialSearchUrl(item.displayTitle),
      previewVideoUrl: null,
      youtubeKey: null,
      hasTrailer: false,
    };
  });

  const entry: MoviesCacheEntry = {
    expiresAt: Date.now() + UPCOMING_CACHE_TTL_MS,
    provider: 'upcoming',
    updatedAt: new Date().toISOString(),
    movies,
  };
  upcomingCache.set(lang, entry);
  return entry;
}

const GITHUB_REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const RAW_ENV_REPO = (process.env.GITHUB_REPO || '').trim();
const GITHUB_REPO = GITHUB_REPO_RE.test(RAW_ENV_REPO) ? RAW_ENV_REPO : 'C2K27/Filmstaden-Lite';
const GITHUB_RELEASES_WEB_URL = `https://github.com/${GITHUB_REPO}/releases`;
const GITHUB_ACTIONS_WEB_URL = `https://github.com/${GITHUB_REPO}/actions`;
const GITHUB_LATEST_APK_URL = `https://github.com/${GITHUB_REPO}/releases/latest/download/Filmstaden-Lite.apk`;
const ALLOWED_GITHUB_HOST_RE =
  /^(github\.com|objects\.githubusercontent\.com|release-assets\.githubusercontent\.com)$/i;
const RELEASE_CACHE_TTL_MS = 5 * 60 * 1000;
const RELEASE_EMPTY_CACHE_TTL_MS = 15 * 1000;

interface ReleaseAssetDTO {
  id: number;
  name: string;
  sizeBytes: number;
  downloadCount: number;
  updatedAt: string;
  contentType: string;
  downloadUrl: string;
  isApk: boolean;
}

interface ReleaseInfoDTO {
  tagName: string;
  name: string;
  publishedAt: string;
  prerelease: boolean;
  htmlUrl: string;
  body: string;
  assets: ReleaseAssetDTO[];
}

interface ReleaseResponseDTO {
  status: 'ok' | 'no_releases';
  repo: string;
  releasesUrl: string;
  actionsUrl: string;
  latestApkUrl: string;
  checkedAt: string;
  release: ReleaseInfoDTO | null;
}

let releaseCache: {expiresAt: number; payload: ReleaseResponseDTO} | null = null;

function sanitizeGithubUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || !ALLOWED_GITHUB_HOST_RE.test(u.hostname)) {
      return null;
    }
    if (u.username || u.password) return null;
    return u.toString();
  } catch {
    return null;
  }
}

interface RawGithubAsset {
  id?: number;
  name?: string;
  size?: number;
  download_count?: number;
  updated_at?: string;
  content_type?: string;
  browser_download_url?: string;
}

interface RawGithubRelease {
  tag_name?: string;
  name?: string;
  published_at?: string;
  created_at?: string;
  prerelease?: boolean;
  draft?: boolean;
  html_url?: string;
  body?: string;
  assets?: RawGithubAsset[];
}

function mapGithubRelease(raw: RawGithubRelease): ReleaseInfoDTO | null {
  const tagName = (raw.tag_name || '').trim();
  const htmlUrl = sanitizeGithubUrl(raw.html_url) || GITHUB_RELEASES_WEB_URL;
  if (!tagName) return null;

  const rawAssets = Array.isArray(raw.assets) ? raw.assets : [];
  const assets: ReleaseAssetDTO[] = [];
  for (const a of rawAssets) {
    const downloadUrl = sanitizeGithubUrl(a.browser_download_url);
    const name = (a.name || '').trim();
    if (!downloadUrl || !name) continue;
    assets.push({
      id: typeof a.id === 'number' ? a.id : assets.length + 1,
      name,
      sizeBytes: typeof a.size === 'number' && a.size >= 0 ? a.size : 0,
      downloadCount:
        typeof a.download_count === 'number' && a.download_count >= 0 ? a.download_count : 0,
      updatedAt: typeof a.updated_at === 'string' ? a.updated_at : '',
      contentType: typeof a.content_type === 'string' ? a.content_type : 'application/octet-stream',
      downloadUrl,
      isApk: name.toLowerCase().endsWith('.apk'),
    });
  }

  // Sort APK artifacts first
  assets.sort((a, b) => Number(b.isApk) - Number(a.isApk) || a.name.localeCompare(b.name));

  return {
    tagName,
    name: (raw.name || tagName).trim(),
    publishedAt: raw.published_at || raw.created_at || '',
    prerelease: Boolean(raw.prerelease),
    htmlUrl,
    body: typeof raw.body === 'string' ? raw.body.trim().slice(0, 1200) : '',
    assets,
  };
}

async function fetchLatestGithubRelease(forceRefresh: boolean): Promise<ReleaseResponseDTO> {
  if (!forceRefresh && releaseCache && releaseCache.expiresAt > Date.now()) {
    return releaseCache.payload;
  }

  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Filmstaden-Lite-App',
  };

  let rawRelease: RawGithubRelease | null = null;
  const latestRes = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest`, {
    headers,
    signal: AbortSignal.timeout(8000),
  });

  if (latestRes.ok) {
    rawRelease = (await latestRes.json()) as RawGithubRelease;
  } else if (latestRes.status === 404) {
    // Fallback to checking recent non-draft releases (e.g. pre-releases)
    const listRes = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases?per_page=3`, {
      headers,
      signal: AbortSignal.timeout(8000),
    });
    if (listRes.ok) {
      const list = (await listRes.json()) as RawGithubRelease[];
      if (Array.isArray(list)) {
        rawRelease = list.find((item) => !item.draft) || null;
      }
    } else if (listRes.status !== 404) {
      throw new Error(`GITHUB_HTTP_${listRes.status}`);
    }
  } else {
    throw new Error(`GITHUB_HTTP_${latestRes.status}`);
  }

  const mapped = rawRelease ? mapGithubRelease(rawRelease) : null;
  const payload: ReleaseResponseDTO = {
    status: mapped ? 'ok' : 'no_releases',
    repo: GITHUB_REPO,
    releasesUrl: GITHUB_RELEASES_WEB_URL,
    actionsUrl: GITHUB_ACTIONS_WEB_URL,
    latestApkUrl: GITHUB_LATEST_APK_URL,
    checkedAt: new Date().toISOString(),
    release: mapped,
  };

  releaseCache = {
    expiresAt: Date.now() + (mapped ? RELEASE_CACHE_TTL_MS : RELEASE_EMPTY_CACHE_TTL_MS),
    payload,
  };
  return payload;
}

interface ServerLetterboxdEntry {
  title: string;
  normalizedTitle: string;
  year: number | null;
  watchedDate: string | null;
  rating: number | null;
  link: string;
}

interface ServerLetterboxdPayload {
  username: string;
  profileUrl: string;
  syncedAt: string;
  entries: ServerLetterboxdEntry[];
}

const letterboxdCache = new Map<string, {expiresAt: number; payload: ServerLetterboxdPayload}>();

function decodeServerXml(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .trim();
}

function extractServerXmlTag(block: string, tagName: string): string {
  const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = block.match(new RegExp(`<${escaped}[^>]*>([\\s\\S]*?)<\\/${escaped}>`, 'i'));
  return m ? decodeServerXml(m[1]) : '';
}

function normalizeServerTitle(title: string): string {
  return title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function parseServerLetterboxdXml(xml: string, username: string): ServerLetterboxdPayload {
  const itemMatches = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];
  const entries: ServerLetterboxdEntry[] = [];
  const seen = new Set<string>();

  for (const item of itemMatches) {
    const filmTitle = extractServerXmlTag(item, 'letterboxd:filmTitle');
    if (!filmTitle) continue;
    const normalizedTitle = normalizeServerTitle(filmTitle);
    if (!normalizedTitle || seen.has(normalizedTitle)) continue;
    seen.add(normalizedTitle);

    const yearNum = Number(extractServerXmlTag(item, 'letterboxd:filmYear'));
    const watchedRaw = extractServerXmlTag(item, 'letterboxd:watchedDate');
    const ratingRaw = extractServerXmlTag(item, 'letterboxd:memberRating');
    const ratingNum = ratingRaw ? Number(ratingRaw) : NaN;
    const rawLink = extractServerXmlTag(item, 'link');
    const safeLink =
      rawLink && /^https:\/\/letterboxd\.com\//i.test(rawLink)
        ? rawLink
        : `https://letterboxd.com/search/films/${encodeURIComponent(filmTitle)}/`;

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
    profileUrl: `https://letterboxd.com/${encodeURIComponent(username)}/`,
    syncedAt: new Date().toISOString(),
    entries,
  };
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');

  app.use('/api', (_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.get('/api/releases/latest', async (req, res) => {
    const forceRefresh = req.query.refresh === '1';
    try {
      const data = await fetchLatestGithubRelease(forceRefresh);
      res.setHeader(
        'Cache-Control',
        forceRefresh || data.status !== 'ok' ? 'no-store' : 'public, max-age=120',
      );
      res.json(data);
    } catch {
      res.setHeader('Cache-Control', 'no-store');
      res.status(502).json({
        error: 'RELEASES_UNAVAILABLE',
        repo: GITHUB_REPO,
        releasesUrl: GITHUB_RELEASES_WEB_URL,
        actionsUrl: GITHUB_ACTIONS_WEB_URL,
        latestApkUrl: GITHUB_LATEST_APK_URL,
        release: null,
      });
    }
  });

  app.get('/api/movies', async (req, res) => {
    const rawLang = typeof req.query.lang === 'string' ? req.query.lang.toLowerCase() : 'sv';
    const lang: 'sv' | 'en' = rawLang === 'en' ? 'en' : 'sv';
    const forceRefresh = req.query.refresh === '1';

    try {
      const data = await getSwedenMovies(lang, forceRefresh);
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.json({
        provider: data.provider,
        updatedAt: data.updatedAt,
        movies: data.movies,
      });
    } catch {
      res.status(502).json({
        error: 'UPSTREAM_UNAVAILABLE',
        movies: [],
      });
    }
  });

  app.get('/api/movies/upcoming', async (req, res) => {
    const rawLang = typeof req.query.lang === 'string' ? req.query.lang.toLowerCase() : 'sv';
    const lang: 'sv' | 'en' = rawLang === 'en' ? 'en' : 'sv';
    const forceRefresh = req.query.refresh === '1';

    try {
      const data = await fetchUpcomingMovies(lang, forceRefresh);
      res.setHeader('Cache-Control', 'public, max-age=600');
      res.json({
        provider: data.provider,
        updatedAt: data.updatedAt,
        movies: data.movies,
      });
    } catch {
      res.status(502).json({
        error: 'UPCOMING_UNAVAILABLE',
        movies: [],
      });
    }
  });

  app.get('/api/movies/search', async (req, res) => {
    const rawLang = typeof req.query.lang === 'string' ? req.query.lang.toLowerCase() : 'sv';
    const lang: 'sv' | 'en' = rawLang === 'en' ? 'en' : 'sv';
    const rawQ =
      typeof req.query.q === 'string' ? req.query.q.trim().slice(0, MAX_SEARCH_QUERY_LEN) : '';

    if (rawQ.length < 2) {
      res.json({
        provider: 'apple',
        query: rawQ,
        updatedAt: new Date().toISOString(),
        movies: [],
      });
      return;
    }

    try {
      const data = await searchSwedenMovies(rawQ, lang);
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.json({
        provider: data.provider,
        query: rawQ,
        updatedAt: data.updatedAt,
        movies: data.movies,
      });
    } catch {
      res.status(502).json({
        error: 'SEARCH_UNAVAILABLE',
        query: rawQ,
        movies: [],
      });
    }
  });

  app.get('/api/letterboxd/rss', async (req, res) => {
    const rawUser = typeof req.query.username === 'string' ? req.query.username.trim() : '';
    const username = rawUser
      .replace(/^https?:\/\/(?:www\.)?letterboxd\.com\//i, '')
      .replace(/^@/, '')
      .split('/')[0]
      .trim();

    if (!/^[a-zA-Z0-9_]{1,30}$/.test(username)) {
      res.status(400).json({error: 'INVALID_USERNAME'});
      return;
    }

    const cacheKey = username.toLowerCase();
    const cached = letterboxdCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.json(cached.payload);
      return;
    }

    try {
      const rssRes = await fetch(`https://letterboxd.com/${encodeURIComponent(username)}/rss/`, {
        headers: {
          Accept: 'application/rss+xml, application/xml, text/xml',
          'User-Agent': 'FilmstadenLite/1.0 (https://github.com/C2K27/Filmstaden-Lite)',
        },
        signal: AbortSignal.timeout(8000),
      });

      if (rssRes.status === 404) {
        res.status(404).json({error: 'USER_NOT_FOUND'});
        return;
      }
      if (!rssRes.ok) {
        res.status(502).json({error: 'LETTERBOXD_UNAVAILABLE'});
        return;
      }

      const xml = await rssRes.text();
      const payload = parseServerLetterboxdXml(xml, username);
      if (letterboxdCache.size >= 80) {
        const oldest = letterboxdCache.keys().next().value;
        if (oldest) letterboxdCache.delete(oldest);
      }
      letterboxdCache.set(cacheKey, {
        expiresAt: Date.now() + 10 * 60 * 1000,
        payload,
      });

      res.setHeader('Cache-Control', 'public, max-age=300');
      res.json(payload);
    } catch {
      res.status(502).json({error: 'LETTERBOXD_UNAVAILABLE'});
    }
  });

  const imdbLookupCache = new Map<
    string,
    {
      expiresAt: number;
      result: {imdbId: string; title: string; year: number | null; cast: string | null; url: string} | null;
    }
  >();

  app.get('/api/imdb/lookup', async (req, res) => {
    const rawQ = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
    const rawYear = typeof req.query.year === 'string' ? Number(req.query.year) : NaN;
    const year = !Number.isNaN(rawYear) && rawYear > 1880 ? rawYear : null;

    if (rawQ.length < 2) {
      res.json({result: null});
      return;
    }

    const cacheKey = `${rawQ.toLowerCase()}:${year || ''}`;
    const cached = imdbLookupCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.json({result: cached.result});
      return;
    }

    const slug = rawQ
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '');

    if (!slug) {
      res.json({result: null});
      return;
    }

    try {
      const imdbRes = await fetch(
        `https://v3.sg.media-imdb.com/suggestion/x/${encodeURIComponent(slug)}.json`,
        {
          headers: {
            Accept: 'application/json',
            'User-Agent': 'FilmstadenLite/1.0',
          },
          signal: AbortSignal.timeout(6000),
        },
      );
      if (!imdbRes.ok) {
        res.status(502).json({result: null});
        return;
      }

      const data = (await imdbRes.json()) as {
        d?: {id?: string; l?: string; qid?: string; y?: number; s?: string}[];
      };
      const items = Array.isArray(data.d) ? data.d : [];
      const isMovie = (item: {id?: string; qid?: string}) =>
        Boolean(item.id && /^tt\d{5,12}$/i.test(item.id)) &&
        (item.qid === 'movie' || item.qid === 'tvMovie');

      const match =
        items.find((item) => isMovie(item) && (!year || !item.y || Math.abs(item.y - year) <= 1)) ||
        items.find(isMovie);

      const result =
        match && match.id && match.l
          ? {
              imdbId: match.id,
              title: match.l,
              year: typeof match.y === 'number' ? match.y : null,
              cast: typeof match.s === 'string' && match.s.trim() ? match.s.trim() : null,
              url: `https://www.imdb.com/title/${encodeURIComponent(match.id)}/`,
            }
          : null;

      if (imdbLookupCache.size >= 250) {
        const oldest = imdbLookupCache.keys().next().value;
        if (oldest) imdbLookupCache.delete(oldest);
      }
      imdbLookupCache.set(cacheKey, {
        expiresAt: Date.now() + 24 * 60 * 60 * 1000,
        result,
      });

      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.json({result});
    } catch {
      res.status(502).json({result: null});
    }
  });

  if (!IS_PROD) {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build not found');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Filmstaden Lite server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
