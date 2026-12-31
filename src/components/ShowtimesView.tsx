import {
  AlertTriangle,
  Bell,
  BellRing,
  Bookmark,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  ExternalLink,
  EyeOff,
  Film,
  LayoutGrid,
  List,
  Loader2,
  MapPin,
  Play,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Star,
  Ticket,
  X,
} from 'lucide-react';
import {animate, AnimatePresence, motion, useDragControls, useMotionValue} from 'motion/react';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {CITIES, getOfficialFilmstadenSearchUrl, OFFICIAL_LINKS} from '../data/catalog';
import {
  formatFullDate,
  formatRuntime,
  formatShortDayLabel,
  getDateForOffset,
  toLocalISODate,
  type TranslationBundle,
} from '../i18n/translations';
import {handleFilmstadenLinkClick} from '../services/checkout';
import type {CheckoutLaunchContext} from './InteractiveCheckoutModal';
import {
  formatMonthBucketLabel,
  formatPremiereCountdown,
  formatPremiereDate,
  formatTicketShowtimeCountdown,
} from '../services/countdown';
import {buildImdbSearchUrl, lookupImdbMovie} from '../services/imdb';
import {
  buildLetterboxdFilmSearchUrl,
  findLetterboxdMatch,
  normalizeFilmTitle,
} from '../services/letterboxd';
import {
  fetchFilmDetails,
  fetchLiveMovies,
  fetchLiveMovieShowtimes,
  fetchUpcomingMovies,
  isCatalogPayloadStale,
  isSafeVideoUrl,
  isValidYoutubeKey,
  LIVE_MOVIES_FRESH_MS,
  loadCachedLiveMovies,
  loadCachedUpcomingMovies,
  normalizeTheaterTitle,
  searchLiveMovies,
  toStockholmTodayISO,
  UPCOMING_MOVIES_FRESH_MS,
  type SyncErrorReason,
} from '../services/movies';
import {isUpcomingRemindableDate} from '../services/reminders';
import type {
  CatalogBundle,
  FilmDetails,
  ImdbLookupResult,
  LetterboxdEntry,
  LiveMovie,
  LiveMovieShowtimesPayload,
  Movie,
  MovieCatalogTab,
  MovieSortOption,
  MovieViewMode,
  PremiereReminder,
  PremiereReminderStage,
  RegionScope,
  ResolvedLanguage,
  Screening,
  ScreeningFormat,
  StoredTicket,
  Theater,
  TrailerMode,
} from '../types/cinema';
import {MoviePoster} from './MoviePoster';
import {QrCodeView} from './QrCodeView';
import {TrailerPlayer} from './TrailerPlayer';

const MOVIE_CARD_SPRING = {
  type: 'spring' as const,
  stiffness: 390,
  damping: 30,
  mass: 0.85,
};

const MOVIE_HOVER_SPRING = {
  type: 'spring' as const,
  stiffness: 450,
  damping: 28,
};

const MOVIE_PRESS_SPRING = {
  type: 'spring' as const,
  stiffness: 520,
  damping: 28,
};

const CATALOG_PAGE_SIZE = 24;

function formatSyncTimestamp(iso: string | null, lang: ResolvedLanguage): string | null {
  if (!iso) return null;
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return null;
  const locale = lang === 'sv' ? 'sv-SE' : 'en-GB';
  const timeStr = new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(dt);
  const now = new Date();
  const sameDay =
    dt.getFullYear() === now.getFullYear() &&
    dt.getMonth() === now.getMonth() &&
    dt.getDate() === now.getDate();
  if (sameDay) return timeStr;
  const dateStr = new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
  })
    .format(dt)
    .replace(/\./g, '');
  return `${dateStr} ${timeStr}`;
}

interface ShowtimesViewProps {
  catalog: CatalogBundle;
  lang: ResolvedLanguage;
  t: TranslationBundle;
  isOnline: boolean;
  searchQuery: string;
  onSearchQueryChange: (query: string) => void;
  onFocusHeaderSearch: () => void;
  selectedCity: RegionScope;
  selectedTheaterId: string | 'all';
  favoriteTheaterIds: string[];
  upcomingTicket: StoredTicket | null;
  watchlist: LiveMovie[];
  premiereReminders: PremiereReminder[];
  activePremiereAlerts: {reminder: PremiereReminder; stage: PremiereReminderStage}[];
  letterboxdEntries: LetterboxdEntry[];
  seenTicketTitles: string[];
  privacyBlurDefault: boolean;
  trailerMode: TrailerMode;
  trailerMuted: boolean;
  movieViewMode: MovieViewMode;
  onToggleWatchlist: (movie: LiveMovie) => void;
  onHealWatchlistMedia: (freshMovies: LiveMovie[]) => void;
  onTogglePremiereReminder: (movie: LiveMovie) => void;
  onDismissPremiereAlert: (movieId: string, stage: PremiereReminderStage) => void;
  onChangeTrailerMode: (mode: TrailerMode) => void;
  onToggleTrailerMuted: () => void;
  onChangeMovieViewMode: (mode: MovieViewMode) => void;
  onSelectCity: (city: RegionScope) => void;
  onSelectTheater: (theaterId: string | 'all') => void;
  onToggleFavorite: (theaterId: string) => void;
  onOpenTicketPass: (ticket: StoredTicket) => void;
  onGoToTickets: () => void;
  onStartCheckout: (context: CheckoutLaunchContext) => void;
  onSaveTicketFromScreening: (prefill: {
    movieTitle?: string;
    theaterName?: string;
    cityLabel?: string;
    hall?: string;
    dateISO?: string;
    time?: string;
  }) => void;
}

const FORMAT_OPTIONS: (ScreeningFormat | 'ALL')[] = [
  'ALL',
  'IMAX',
  'Dolby Atmos',
  'VIP',
  '3D',
  'Standard',
];

export function ShowtimesView({
  catalog,
  lang,
  t,
  isOnline,
  searchQuery,
  onSearchQueryChange,
  onFocusHeaderSearch,
  selectedCity,
  selectedTheaterId,
  favoriteTheaterIds,
  upcomingTicket,
  watchlist,
  premiereReminders,
  activePremiereAlerts,
  letterboxdEntries,
  seenTicketTitles,
  privacyBlurDefault,
  trailerMode,
  trailerMuted,
  movieViewMode,
  onToggleWatchlist,
  onHealWatchlistMedia,
  onTogglePremiereReminder,
  onDismissPremiereAlert,
  onChangeTrailerMode,
  onToggleTrailerMuted,
  onChangeMovieViewMode,
  onSelectCity,
  onSelectTheater,
  onToggleFavorite,
  onOpenTicketPass,
  onGoToTickets,
  onStartCheckout,
  onSaveTicketFromScreening,
}: ShowtimesViewProps) {
  const [dayOffset, setDayOffset] = useState(0);
  const [formatFilter, setFormatFilter] = useState<ScreeningFormat | 'ALL'>('ALL');
  const [movieTab, setMovieTab] = useState<MovieCatalogTab>('now_playing');
  const [genreFilter, setGenreFilter] = useState<string>('ALL');
  const [monthFilter, setMonthFilter] = useState<string>('ALL');
  const [movieSort, setMovieSort] = useState<MovieSortOption>('default');
  const [onlyWithTrailers, setOnlyWithTrailers] = useState(false);
  const [hideSeen, setHideSeen] = useState(false);
  const [activeImportedMovie, setActiveImportedMovie] = useState<Movie | null>(null);
  const [activeLiveMovie, setActiveLiveMovie] = useState<LiveMovie | null>(null);
  const [activeImdbLookup, setActiveImdbLookup] = useState<ImdbLookupResult | null>(null);
  const [activeFilmDetails, setActiveFilmDetails] = useState<FilmDetails | null>(null);
  const [filmDetailsLoading, setFilmDetailsLoading] = useState(false);
  const [activeShowtimes, setActiveShowtimes] = useState<LiveMovieShowtimesPayload | null>(null);
  const [showtimesLoading, setShowtimesLoading] = useState(false);
  const [selectedShowtimeDate, setSelectedShowtimeDate] = useState<string>('');
  const [selectedShowtimeFormat, setSelectedShowtimeFormat] = useState<string>('ALL');
  const [showAllShowtimeCinemas, setShowAllShowtimeCinemas] = useState(false);
  const [autoStartTrailer, setAutoStartTrailer] = useState(false);
  const [isTheaterMode, setIsTheaterMode] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [activeScreening, setActiveScreening] = useState<{
    screening: Screening;
    movie: Movie;
    theater: Theater;
  } | null>(null);

  const [liveMovies, setLiveMovies] = useState<LiveMovie[]>(() => {
    return loadCachedLiveMovies(lang)?.movies || [];
  });
  const [liveProvider, setLiveProvider] = useState<
    'filmstaden' | 'swedish_cinemas' | 'upcoming' | null
  >(() => {
    return loadCachedLiveMovies(lang)?.provider || null;
  });
  const [liveSource, setLiveSource] = useState<'filmstaden' | 'swedish_cinemas' | null>(() => {
    const cached = loadCachedLiveMovies(lang);
    return cached?.source || (cached?.provider === 'filmstaden' ? 'filmstaden' : cached ? 'swedish_cinemas' : null);
  });
  const [liveUpdatedAt, setLiveUpdatedAt] = useState<string | null>(() => {
    return loadCachedLiveMovies(lang)?.updatedAt || null;
  });
  const [liveIsFallback, setLiveIsFallback] = useState<boolean>(() => {
    return Boolean(loadCachedLiveMovies(lang)?.isFallback);
  });
  const [liveErrorReason, setLiveErrorReason] = useState<SyncErrorReason | null>(null);
  const [moviesRetrying, setMoviesRetrying] = useState(false);
  const [moviesLoading, setMoviesLoading] = useState(false);
  const [moviesError, setMoviesError] = useState(false);

  const [upcomingMovies, setUpcomingMovies] = useState<LiveMovie[]>(() => {
    return loadCachedUpcomingMovies(lang)?.movies || [];
  });
  const [upcomingSource, setUpcomingSource] = useState<'filmstaden' | 'swedish_cinemas' | null>(
    () => {
      const cached = loadCachedUpcomingMovies(lang);
      return cached?.source || (cached ? 'swedish_cinemas' : null);
    },
  );
  const [upcomingUpdatedAt, setUpcomingUpdatedAt] = useState<string | null>(() => {
    return loadCachedUpcomingMovies(lang)?.updatedAt || null;
  });
  const [upcomingIsFallback, setUpcomingIsFallback] = useState<boolean>(() => {
    return Boolean(loadCachedUpcomingMovies(lang)?.isFallback);
  });
  const [upcomingErrorReason, setUpcomingErrorReason] = useState<SyncErrorReason | null>(null);
  const [upcomingRetrying, setUpcomingRetrying] = useState(false);
  const [upcomingLoading, setUpcomingLoading] = useState(false);
  const [upcomingError, setUpcomingError] = useState(false);

  const [visibleCount, setVisibleCount] = useState(CATALOG_PAGE_SIZE);

  const [catalogSearchResults, setCatalogSearchResults] = useState<LiveMovie[]>([]);
  const [catalogSearchQueryDone, setCatalogSearchQueryDone] = useState('');
  const [isSearchingCatalog, setIsSearchingCatalog] = useState(false);
  const [catalogSearchError, setCatalogSearchError] = useState(false);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  const hasImportedSchedule = catalog.movies.length > 0 && catalog.screenings.length > 0;
  const trimmedSearch = searchQuery.trim();
  const isCatalogSearchActive =
    !hasImportedSchedule && movieTab === 'now_playing' && trimmedSearch.length >= 2;

  const watchlistIds = useMemo(() => new Set(watchlist.map((m) => m.id)), [watchlist]);
  const reminderIds = useMemo(
    () => new Set(premiereReminders.map((r) => r.movieId)),
    [premiereReminders],
  );

  useEffect(() => {
    if (!upcomingTicket) return;
    const id = window.setInterval(() => setNowTick(Date.now()), 30000);
    return () => window.clearInterval(id);
  }, [upcomingTicket]);

  const moviesInFlightRef = useRef(false);
  const upcomingInFlightRef = useRef(false);
  const moviesAbortRef = useRef<AbortController | null>(null);
  const upcomingAbortRef = useRef<AbortController | null>(null);

  const loadMovies = useCallback(
    async (forceRefresh = false) => {
      if (moviesInFlightRef.current && !forceRefresh) return;
      const cached = loadCachedLiveMovies(lang);
      if (cached && cached.movies.length > 0 && !forceRefresh) {
        setLiveMovies(cached.movies);
        setLiveProvider(cached.provider);
        setLiveSource(
          cached.source || (cached.provider === 'filmstaden' ? 'filmstaden' : 'swedish_cinemas'),
        );
        setLiveUpdatedAt(cached.updatedAt || null);
      }
      if (!isOnline) {
        setMoviesLoading(false);
        setMoviesRetrying(false);
        if (cached && cached.movies.length > 0) {
          setLiveIsFallback(true);
          setLiveErrorReason('offline');
        }
        return;
      }
      moviesAbortRef.current?.abort();
      const controller = new AbortController();
      moviesAbortRef.current = controller;
      moviesInFlightRef.current = true;
      setMoviesLoading(true);
      setMoviesRetrying(forceRefresh && liveIsFallback);
      setMoviesError(false);
      try {
        const res = await fetchLiveMovies(lang, forceRefresh, {
          signal: controller.signal,
          onRetry: (_attempt, reason) => {
            if (!controller.signal.aborted) {
              setMoviesRetrying(true);
              setLiveErrorReason(reason);
            }
          },
        });
        if (controller.signal.aborted) return;
        setLiveMovies(res.movies);
        setLiveProvider(res.provider);
        setLiveSource(
          res.source || (res.provider === 'filmstaden' ? 'filmstaden' : 'swedish_cinemas'),
        );
        setLiveUpdatedAt(res.updatedAt || null);
        setLiveIsFallback(Boolean(res.isFallback));
        setLiveErrorReason(res.isFallback ? res.errorReason || 'upstream_error' : null);
        onHealWatchlistMedia(res.movies);
      } catch (err) {
        if (controller.signal.aborted) return;
        const reason: SyncErrorReason =
          err instanceof Error && err.message.toLowerCase().includes('timeout')
            ? 'timeout'
            : !isOnline
              ? 'offline'
              : 'upstream_error';
        if (cached && cached.movies.length > 0) {
          setLiveIsFallback(true);
          setLiveErrorReason(reason);
        } else {
          setMoviesError(true);
          setLiveErrorReason(reason);
        }
      } finally {
        if (!controller.signal.aborted) {
          moviesInFlightRef.current = false;
          setMoviesLoading(false);
          setMoviesRetrying(false);
        }
      }
    },
    [lang, isOnline, liveIsFallback, onHealWatchlistMedia],
  );

  const loadUpcoming = useCallback(
    async (forceRefresh = false) => {
      if (upcomingInFlightRef.current && !forceRefresh) return;
      const cached = loadCachedUpcomingMovies(lang);
      if (cached && cached.movies.length > 0 && !forceRefresh) {
        setUpcomingMovies(cached.movies);
        setUpcomingSource(cached.source || 'swedish_cinemas');
        setUpcomingUpdatedAt(cached.updatedAt || null);
      }
      if (!isOnline) {
        setUpcomingLoading(false);
        setUpcomingRetrying(false);
        if (cached && cached.movies.length > 0) {
          setUpcomingIsFallback(true);
          setUpcomingErrorReason('offline');
        }
        return;
      }
      upcomingAbortRef.current?.abort();
      const controller = new AbortController();
      upcomingAbortRef.current = controller;
      upcomingInFlightRef.current = true;
      setUpcomingLoading(true);
      setUpcomingRetrying(forceRefresh && upcomingIsFallback);
      setUpcomingError(false);
      try {
        const res = await fetchUpcomingMovies(lang, forceRefresh, {
          signal: controller.signal,
          onRetry: (_attempt, reason) => {
            if (!controller.signal.aborted) {
              setUpcomingRetrying(true);
              setUpcomingErrorReason(reason);
            }
          },
        });
        if (controller.signal.aborted) return;
        setUpcomingMovies(res.movies);
        setUpcomingSource(res.source || 'swedish_cinemas');
        setUpcomingUpdatedAt(res.updatedAt || null);
        setUpcomingIsFallback(Boolean(res.isFallback));
        setUpcomingErrorReason(res.isFallback ? res.errorReason || 'upstream_error' : null);
        onHealWatchlistMedia(res.movies);
      } catch (err) {
        if (controller.signal.aborted) return;
        const reason: SyncErrorReason =
          err instanceof Error && err.message.toLowerCase().includes('timeout')
            ? 'timeout'
            : !isOnline
              ? 'offline'
              : 'upstream_error';
        if (cached && cached.movies.length > 0) {
          setUpcomingIsFallback(true);
          setUpcomingErrorReason(reason);
        } else {
          setUpcomingError(true);
          setUpcomingErrorReason(reason);
        }
      } finally {
        if (!controller.signal.aborted) {
          upcomingInFlightRef.current = false;
          setUpcomingLoading(false);
          setUpcomingRetrying(false);
        }
      }
    },
    [lang, isOnline, upcomingIsFallback, onHealWatchlistMedia],
  );

  useEffect(() => {
    return () => {
      moviesAbortRef.current?.abort();
      upcomingAbortRef.current?.abort();
    };
  }, []);

  const revalidateCatalogsIfStale = useCallback(() => {
    if (hasImportedSchedule || !isOnline) return;
    const cachedLive = loadCachedLiveMovies(lang);
    const cachedUpcoming = loadCachedUpcomingMovies(lang);
    if (isCatalogPayloadStale(cachedLive, LIVE_MOVIES_FRESH_MS, false)) {
      void loadMovies(false);
    }
    if (isCatalogPayloadStale(cachedUpcoming, UPCOMING_MOVIES_FRESH_MS, true)) {
      void loadUpcoming(false);
    }
  }, [hasImportedSchedule, isOnline, lang, loadMovies, loadUpcoming]);

  useEffect(() => {
    if (!hasImportedSchedule) {
      loadMovies(false);
      loadUpcoming(false);
    }
  }, [hasImportedSchedule, loadMovies, loadUpcoming]);

  useEffect(() => {
    if (hasImportedSchedule) return;

    const handleResume = () => {
      if (document.visibilityState === 'visible') {
        revalidateCatalogsIfStale();
      }
    };
    const handleOnline = () => {
      void loadMovies(false);
      void loadUpcoming(false);
    };

    document.addEventListener('visibilitychange', handleResume);
    window.addEventListener('focus', revalidateCatalogsIfStale);
    window.addEventListener('online', handleOnline);
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        revalidateCatalogsIfStale();
      }
    }, LIVE_MOVIES_FRESH_MS);

    return () => {
      document.removeEventListener('visibilitychange', handleResume);
      window.removeEventListener('focus', revalidateCatalogsIfStale);
      window.removeEventListener('online', handleOnline);
      window.clearInterval(intervalId);
    };
  }, [hasImportedSchedule, revalidateCatalogsIfStale, loadMovies, loadUpcoming]);

  const handleSelectMovieTab = (nextTab: MovieCatalogTab) => {
    setMovieTab(nextTab);
    setGenreFilter('ALL');
    setMonthFilter('ALL');
    if (nextTab === 'now_playing' || nextTab === 'upcoming') {
      revalidateCatalogsIfStale();
    }
  };

  useEffect(() => {
    if (!isCatalogSearchActive) {
      setCatalogSearchResults([]);
      setCatalogSearchQueryDone('');
      setIsSearchingCatalog(false);
      setCatalogSearchError(false);
      return;
    }

    if (!isOnline) {
      setIsSearchingCatalog(false);
      setCatalogSearchError(false);
      return;
    }

    const controller = new AbortController();
    setIsSearchingCatalog(true);
    setCatalogSearchError(false);

    const timer = window.setTimeout(async () => {
      try {
        const res = await searchLiveMovies(trimmedSearch, lang, controller.signal);
        if (controller.signal.aborted) return;
        setCatalogSearchResults(res.movies);
        setCatalogSearchQueryDone(trimmedSearch);
        setCatalogSearchError(false);
      } catch {
        if (controller.signal.aborted) return;
        setCatalogSearchError(true);
      } finally {
        if (!controller.signal.aborted) {
          setIsSearchingCatalog(false);
        }
      }
    }, 300);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [isCatalogSearchActive, trimmedSearch, lang, isOnline]);

  const cityTheaters = useMemo(() => {
    const list =
      selectedCity === 'all'
        ? catalog.theaters
        : catalog.theaters.filter((th) => th.cityId === selectedCity);
    return [...list].sort((a, b) => {
      const aFav = favoriteTheaterIds.includes(a.id) ? 0 : 1;
      const bFav = favoriteTheaterIds.includes(b.id) ? 0 : 1;
      return aFav - bFav || a.name.localeCompare(b.name);
    });
  }, [catalog.theaters, selectedCity, favoriteTheaterIds]);

  const activeTheater = useMemo(() => {
    if (selectedTheaterId === 'all') return null;
    return cityTheaters.find((th) => th.id === selectedTheaterId) || null;
  }, [cityTheaters, selectedTheaterId]);

  const visibleTheaters = useMemo(() => {
    const base = activeTheater ? [activeTheater] : cityTheaters;
    if (formatFilter === 'ALL') return base;
    return base.filter((th) => th.formats.includes(formatFilter));
  }, [activeTheater, cityTheaters, formatFilter]);

  const theaterMap = useMemo(
    () => new Map(catalog.theaters.map((th) => [th.id, th])),
    [catalog.theaters],
  );
  const movieMap = useMemo(
    () => new Map(catalog.movies.map((m) => [m.id, m])),
    [catalog.movies],
  );

  const separatedLiveMovies = useMemo(() => {
    const todayISO = toStockholmTodayISO();
    return liveMovies.filter(
      (m) => !m.isUpcoming && (!m.releaseDateISO || m.releaseDateISO <= todayISO),
    );
  }, [liveMovies]);

  const regionScopedLiveMovies = useMemo(() => {
    if (selectedCity === 'all') return separatedLiveMovies;
    const hasRegionMetadata = separatedLiveMovies.some(
      (m) => Array.isArray(m.regions) && m.regions.length > 0,
    );
    if (!hasRegionMetadata) return separatedLiveMovies;
    return separatedLiveMovies.filter(
      (m) => Array.isArray(m.regions) && m.regions.includes(selectedCity),
    );
  }, [separatedLiveMovies, selectedCity]);

  const activeNowShowingTitleSet = useMemo(() => {
    const set = new Set<string>();
    for (const m of separatedLiveMovies) {
      const k = normalizeTheaterTitle(m.title);
      if (k) set.add(k);
    }
    return set;
  }, [separatedLiveMovies]);

  const separatedUpcomingMovies = useMemo(() => {
    const todayISO = toStockholmTodayISO();
    return upcomingMovies.filter((m) => {
      if (!m.releaseDateISO || m.releaseDateISO <= todayISO) return false;
      const k = normalizeTheaterTitle(m.title);
      if (k && activeNowShowingTitleSet.has(k)) return false;
      return true;
    });
  }, [upcomingMovies, activeNowShowingTitleSet]);

  const hasVerifiedActiveCatalogs =
    separatedLiveMovies.length > 0 && separatedUpcomingMovies.length > 0;

  const activeCatalogIdentity = useMemo(() => {
    const ids = new Set<string>();
    const titles = new Set<string>();
    for (const m of [...separatedLiveMovies, ...separatedUpcomingMovies]) {
      ids.add(m.id);
      const k = normalizeTheaterTitle(m.title);
      if (k) titles.add(k);
    }
    return {ids, titles};
  }, [separatedLiveMovies, separatedUpcomingMovies]);

  const isWatchlistMovieExpired = useCallback(
    (movie: LiveMovie): boolean => {
      if (!hasVerifiedActiveCatalogs) return false;
      if (activeCatalogIdentity.ids.has(movie.id)) return false;
      const k = normalizeTheaterTitle(movie.title);
      if (k && activeCatalogIdentity.titles.has(k)) return false;
      return true;
    },
    [hasVerifiedActiveCatalogs, activeCatalogIdentity],
  );

  const tabBaseMovies = useMemo(() => {
    const q = trimmedSearch.toLowerCase();

    if (movieTab === 'upcoming') {
      if (!q) return separatedUpcomingMovies;
      return separatedUpcomingMovies.filter((m) => {
        const hay = `${m.title} ${m.originalTitle} ${m.genre} ${m.director || ''}`.toLowerCase();
        return hay.includes(q);
      });
    }

    if (movieTab === 'watchlist') {
      if (!q) return watchlist;
      return watchlist.filter((m) => {
        const hay = `${m.title} ${m.originalTitle} ${m.genre} ${m.director || ''}`.toLowerCase();
        return hay.includes(q);
      });
    }

    if (!q) return regionScopedLiveMovies;

    const localMatches = regionScopedLiveMovies.filter((m) => {
      const hay = `${m.title} ${m.originalTitle} ${m.genre} ${m.director || ''}`.toLowerCase();
      return hay.includes(q);
    });

    if (
      isCatalogSearchActive &&
      isOnline &&
      !catalogSearchError &&
      catalogSearchQueryDone.toLowerCase() === q
    ) {
      const seenIds = new Set<string>();
      const merged: LiveMovie[] = [];
      for (const m of catalogSearchResults) {
        if (!seenIds.has(m.id)) {
          seenIds.add(m.id);
          merged.push(m);
        }
      }
      for (const m of localMatches) {
        if (!seenIds.has(m.id)) {
          seenIds.add(m.id);
          merged.push(m);
        }
      }
      return merged;
    }

    return localMatches;
  }, [
    movieTab,
    trimmedSearch,
    separatedUpcomingMovies,
    watchlist,
    regionScopedLiveMovies,
    isCatalogSearchActive,
    isOnline,
    catalogSearchError,
    catalogSearchQueryDone,
    catalogSearchResults,
  ]);

  const availableGenres = useMemo(() => {
    const counts = new Map<string, number>();
    for (const m of tabBaseMovies) {
      const g = m.genre?.trim();
      if (!g) continue;
      counts.set(g, (counts.get(g) || 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 8)
      .map(([genre]) => genre);
  }, [tabBaseMovies]);

  const availableMonths = useMemo(() => {
    if (movieTab !== 'upcoming') return [];
    const seen = new Set<string>();
    for (const m of tabBaseMovies) {
      if (m.releaseDateISO && /^\d{4}-\d{2}/.test(m.releaseDateISO)) {
        seen.add(m.releaseDateISO.slice(0, 7));
      }
    }
    return Array.from(seen).sort();
  }, [movieTab, tabBaseMovies]);

  const seenTicketTitleSet = useMemo(() => {
    const set = new Set<string>();
    for (const title of seenTicketTitles) {
      const normalized = normalizeFilmTitle(title);
      if (normalized) set.add(normalized);
    }
    return set;
  }, [seenTicketTitles]);

  const hasAnySeenSources = useMemo(
    () => letterboxdEntries.length > 0 || seenTicketTitleSet.size > 0,
    [letterboxdEntries.length, seenTicketTitleSet.size],
  );

  const isMovieSeen = useCallback(
    (title: string, originalTitle?: string) => {
      if (findLetterboxdMatch(letterboxdEntries, title, originalTitle)) return true;
      const n1 = normalizeFilmTitle(title);
      if (n1 && seenTicketTitleSet.has(n1)) return true;
      if (originalTitle) {
        const n2 = normalizeFilmTitle(originalTitle);
        if (n2 && seenTicketTitleSet.has(n2)) return true;
      }
      return false;
    },
    [letterboxdEntries, seenTicketTitleSet],
  );

  const seenInCurrentTabCount = useMemo(
    () => tabBaseMovies.filter((m) => isMovieSeen(m.title, m.originalTitle)).length,
    [tabBaseMovies, isMovieSeen],
  );

  const filteredLiveMovies = useMemo(() => {
    const list = tabBaseMovies.filter((m) => {
      if (onlyWithTrailers && !m.hasTrailer) return false;
      if (hideSeen && isMovieSeen(m.title, m.originalTitle)) return false;
      if (genreFilter !== 'ALL' && m.genre !== genreFilter) return false;
      if (
        movieTab === 'upcoming' &&
        monthFilter !== 'ALL' &&
        (!m.releaseDateISO || !m.releaseDateISO.startsWith(monthFilter))
      ) {
        return false;
      }
      return true;
    });
    if (movieSort === 'imdb') {
      return [...list].sort((a, b) => {
        const ra = typeof a.imdbRating === 'number' && a.imdbRating > 0 ? a.imdbRating : -1;
        const rb = typeof b.imdbRating === 'number' && b.imdbRating > 0 ? b.imdbRating : -1;
        if (rb !== ra) return rb - ra;
        return a.title.localeCompare(b.title);
      });
    }
    if (movieSort === 'release') {
      return [...list].sort((a, b) => {
        const da = a.releaseDateISO || (a.releaseYear ? `${a.releaseYear}-01-01` : '');
        const db = b.releaseDateISO || (b.releaseYear ? `${b.releaseYear}-01-01` : '');
        if (movieTab === 'upcoming') {
          if (da && db && da !== db) return da.localeCompare(db);
          if (da && !db) return -1;
          if (!da && db) return 1;
        } else {
          if (da && db && da !== db) return db.localeCompare(da);
          if (da && !db) return -1;
          if (!da && db) return 1;
        }
        return a.title.localeCompare(b.title);
      });
    }
    if (movieSort === 'title') {
      return [...list].sort((a, b) => a.title.localeCompare(b.title));
    }
    return list;
  }, [
    tabBaseMovies,
    onlyWithTrailers,
    hideSeen,
    isMovieSeen,
    genreFilter,
    monthFilter,
    movieTab,
    movieSort,
  ]);

  useEffect(() => {
    setVisibleCount(CATALOG_PAGE_SIZE);
  }, [
    movieTab,
    selectedCity,
    genreFilter,
    monthFilter,
    movieSort,
    onlyWithTrailers,
    hideSeen,
    trimmedSearch,
  ]);

  const paginatedMovies = useMemo(
    () => filteredLiveMovies.slice(0, visibleCount),
    [filteredLiveMovies, visibleCount],
  );

  const trailerQueue = useMemo(
    () => filteredLiveMovies.filter((m) => m.hasTrailer),
    [filteredLiveMovies],
  );

  const activeQueueIndex = useMemo(() => {
    if (!activeLiveMovie) return -1;
    return trailerQueue.findIndex((m) => m.id === activeLiveMovie.id);
  }, [activeLiveMovie, trailerQueue]);

  const modalScrollRef = useRef<HTMLDivElement | null>(null);
  const modalDragY = useMotionValue(0);
  const modalDragControls = useDragControls();
  const touchPullRef = useRef<{
    startY: number;
    startX: number;
    startTime: number;
    active: boolean;
  } | null>(null);

  const openLiveMovie = useCallback(
    (movie: LiveMovie, quickPlay: boolean) => {
      modalDragY.set(0);
      setAutoStartTrailer(quickPlay);
      setActiveLiveMovie(movie);
    },
    [modalDragY],
  );

  const closeLiveMovie = useCallback(() => {
    modalDragY.set(0);
    touchPullRef.current = null;
    setActiveLiveMovie(null);
    setAutoStartTrailer(false);
    setIsTheaterMode(false);
  }, [modalDragY]);

  const handleModalTouchStart = useCallback((e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) {
      touchPullRef.current = null;
      return;
    }
    const scrollEl = modalScrollRef.current;
    if (scrollEl && scrollEl.scrollTop > 2) {
      touchPullRef.current = null;
      return;
    }
    const target = e.target as HTMLElement | null;
    if (target?.closest('iframe, video, input, select, textarea')) {
      touchPullRef.current = null;
      return;
    }
    const touch = e.touches[0];
    touchPullRef.current = {
      startY: touch.clientY,
      startX: touch.clientX,
      startTime: Date.now(),
      active: false,
    };
  }, []);

  const handleModalTouchMove = useCallback(
    (e: React.TouchEvent<HTMLDivElement>) => {
      const state = touchPullRef.current;
      if (!state || e.touches.length !== 1) return;
      const scrollEl = modalScrollRef.current;
      if (!state.active && scrollEl && scrollEl.scrollTop > 2) {
        touchPullRef.current = null;
        return;
      }
      const touch = e.touches[0];
      const dy = touch.clientY - state.startY;
      const dx = Math.abs(touch.clientX - state.startX);

      if (!state.active) {
        if (dy < -6 || dx > 18) {
          touchPullRef.current = null;
          return;
        }
        if (dy > 10 && dy > dx * 1.25) {
          state.active = true;
        } else {
          return;
        }
      }

      if (dy > 0) {
        modalDragY.set(dy * 0.92);
      } else {
        modalDragY.set(0);
      }
    },
    [modalDragY],
  );

  const handleModalTouchEnd = useCallback(() => {
    const state = touchPullRef.current;
    touchPullRef.current = null;
    if (!state || !state.active) return;

    const currentY = modalDragY.get();
    const elapsedMs = Math.max(1, Date.now() - state.startTime);
    const velocityPxPerMs = currentY / elapsedMs;

    if (currentY > 90 || velocityPxPerMs > 0.45) {
      closeLiveMovie();
    } else {
      animate(modalDragY, 0, {type: 'spring', stiffness: 460, damping: 36});
    }
  }, [modalDragY, closeLiveMovie]);

  const handleStepTrailer = useCallback(
    (direction: -1 | 1) => {
      if (trailerQueue.length < 2) return;
      const baseIndex = activeQueueIndex >= 0 ? activeQueueIndex : 0;
      const nextIndex = (baseIndex + direction + trailerQueue.length) % trailerQueue.length;
      setAutoStartTrailer(true);
      setActiveLiveMovie(trailerQueue[nextIndex]);
    },
    [trailerQueue, activeQueueIndex],
  );

  useEffect(() => {
    if (!activeLiveMovie) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.key === 'Escape') {
        e.preventDefault();
        closeLiveMovie();
      } else if (e.key === 'ArrowLeft' && trailerQueue.length > 1) {
        e.preventDefault();
        handleStepTrailer(-1);
      } else if (e.key === 'ArrowRight' && trailerQueue.length > 1) {
        e.preventDefault();
        handleStepTrailer(1);
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        onToggleTrailerMuted();
      } else if (e.key === 't' || e.key === 'T') {
        e.preventDefault();
        setIsTheaterMode((v) => !v);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeLiveMovie, closeLiveMovie, handleStepTrailer, onToggleTrailerMuted, trailerQueue.length]);

  const moviesWithTrailerCount = useMemo(() => {
    if (hasImportedSchedule) {
      return catalog.movies.filter(
        (m) => isValidYoutubeKey(m.youtubeKey) || isSafeVideoUrl(m.trailerUrl),
      ).length;
    }
    return tabBaseMovies.filter((m) => m.hasTrailer).length;
  }, [hasImportedSchedule, catalog.movies, tabBaseMovies]);

  const groupedMovies = useMemo(() => {
    if (!hasImportedSchedule) return [];
    const allowedTheaterIds = new Set(
      activeTheater ? [activeTheater.id] : cityTheaters.map((th) => th.id),
    );
    const q = searchQuery.trim().toLowerCase();

    const filteredScreenings = catalog.screenings.filter((sc) => {
      if (sc.dayOffset !== dayOffset) return false;
      if (!allowedTheaterIds.has(sc.theaterId)) return false;
      if (formatFilter !== 'ALL' && sc.format !== formatFilter) return false;

      const movie = movieMap.get(sc.movieId);
      if (onlyWithTrailers) {
        const hasActiveTrailer =
          Boolean(movie) &&
          (isValidYoutubeKey(movie?.youtubeKey) || isSafeVideoUrl(movie?.trailerUrl));
        if (!hasActiveTrailer) return false;
      }
      if (hideSeen && movie && isMovieSeen(movie.title[lang], movie.originalTitle)) {
        return false;
      }

      if (q) {
        const theater = theaterMap.get(sc.theaterId);
        const haystack = [
          movie?.title.sv,
          movie?.title.en,
          movie?.originalTitle,
          movie?.director,
          movie?.genres.sv,
          movie?.genres.en,
          theater?.name,
          `${t.showtimes.hallPrefix} ${sc.hallNumber}`,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    const byMovie = new Map<string, Screening[]>();
    for (const sc of filteredScreenings) {
      const arr = byMovie.get(sc.movieId) || [];
      arr.push(sc);
      byMovie.set(sc.movieId, arr);
    }

    const result: {movie: Movie; screenings: Screening[]}[] = [];
    for (const [movieId, list] of byMovie.entries()) {
      const movie = movieMap.get(movieId);
      if (!movie) continue;
      list.sort((a, b) => a.time.localeCompare(b.time));
      result.push({movie, screenings: list});
    }

    return result.sort((a, b) => b.screenings.length - a.screenings.length);
  }, [
    hasImportedSchedule,
    catalog.screenings,
    activeTheater,
    cityTheaters,
    dayOffset,
    formatFilter,
    onlyWithTrailers,
    hideSeen,
    isMovieSeen,
    lang,
    searchQuery,
    movieMap,
    theaterMap,
    t.showtimes.hallPrefix,
  ]);

  const currentCityLabel =
    selectedCity === 'all'
      ? t.showtimes.allSwedenLabel
      : CITIES.find((c) => c.id === selectedCity)?.label[lang] || selectedCity;
  const conciseScopeLabel =
    movieTab === 'upcoming'
      ? t.showtimes.swedenScopeShort
      : selectedCity === 'all'
        ? t.showtimes.swedenScopeShort
        : currentCityLabel;
  const selectedDateISO = toLocalISODate(getDateForOffset(dayOffset));

  const favoriteTheatersAll = useMemo(
    () => catalog.theaters.filter((th) => favoriteTheaterIds.includes(th.id)),
    [catalog.theaters, favoriteTheaterIds],
  );

  const sidebarTicketCountdown = useMemo(() => {
    if (!upcomingTicket) return null;
    return formatTicketShowtimeCountdown(
      upcomingTicket.dateISO,
      upcomingTicket.time,
      lang,
      new Date(nowTick),
    );
  }, [upcomingTicket, lang, nowTick]);

  const resetAllFilters = () => {
    setFormatFilter('ALL');
    setGenreFilter('ALL');
    setMonthFilter('ALL');
    setOnlyWithTrailers(false);
    setHideSeen(false);
    onSearchQueryChange('');
    setDayOffset(0);
    onSelectTheater('all');
  };

  const activeTabLoading =
    movieTab === 'upcoming'
      ? upcomingLoading && separatedUpcomingMovies.length === 0
      : movieTab === 'now_playing'
        ? (moviesLoading && separatedLiveMovies.length === 0) ||
          (isCatalogSearchActive && isSearchingCatalog && filteredLiveMovies.length === 0)
        : false;

  const activeTabError =
    movieTab === 'upcoming'
      ? upcomingError && separatedUpcomingMovies.length === 0
      : movieTab === 'now_playing'
        ? moviesError && separatedLiveMovies.length === 0 && !isCatalogSearchActive
        : false;

  const activeSyncUpdatedAt =
    movieTab === 'upcoming'
      ? upcomingUpdatedAt
      : movieTab === 'now_playing'
        ? liveUpdatedAt
        : null;
  const activeSyncFormattedTime = formatSyncTimestamp(activeSyncUpdatedAt, lang);
  const activeSyncSource =
    movieTab === 'upcoming'
      ? upcomingSource
      : movieTab === 'now_playing'
        ? liveSource
        : null;
  const activeSyncSourceLabel =
    activeSyncSource === 'filmstaden'
      ? t.showtimes.providerFilmstaden
      : t.showtimes.providerSwedishCinemas;
  const activeIsRetrying =
    movieTab === 'upcoming' ? upcomingRetrying : movieTab === 'now_playing' ? moviesRetrying : false;
  const activeErrorReason =
    movieTab === 'upcoming'
      ? upcomingErrorReason
      : movieTab === 'now_playing'
        ? liveErrorReason
        : null;
  const activeErrorReasonText =
    activeErrorReason === 'offline' || !isOnline
      ? t.showtimes.syncReasonOffline
      : activeErrorReason === 'timeout'
        ? t.showtimes.syncReasonTimeout
        : activeErrorReason === 'rate_limited'
          ? t.showtimes.syncReasonRateLimited
          : t.showtimes.syncReasonUpstream;
  const activeIsFallback =
    !isCatalogSearchActive &&
    ((movieTab === 'upcoming' &&
      (upcomingIsFallback || upcomingRetrying) &&
      separatedUpcomingMovies.length > 0) ||
      (movieTab === 'now_playing' &&
        (liveIsFallback || moviesRetrying) &&
        separatedLiveMovies.length > 0));

  const catalogTabs: {id: MovieCatalogTab; label: string; count: number}[] = [
    {id: 'now_playing', label: t.showtimes.tabNowPlaying, count: regionScopedLiveMovies.length},
    {id: 'upcoming', label: t.showtimes.tabUpcoming, count: separatedUpcomingMovies.length},
    {id: 'watchlist', label: t.showtimes.tabWatchlist, count: watchlist.length},
  ];

  const activeLiveLetterboxd = useMemo(() => {
    if (!activeLiveMovie) return null;
    return findLetterboxdMatch(letterboxdEntries, activeLiveMovie.title, activeLiveMovie.originalTitle);
  }, [activeLiveMovie, letterboxdEntries]);

  const activeMovieId = activeLiveMovie?.id || null;
  const activeMovieBioSeId = activeLiveMovie?.bioSeId ?? null;
  const activeMovieIsUpcoming = Boolean(activeLiveMovie?.isUpcoming);
  const activeMovieTitle = activeLiveMovie?.title || '';
  const activeMovieYear = activeLiveMovie?.releaseYear ?? null;
  const activeMovieHasTrailer = Boolean(activeLiveMovie?.hasTrailer);

  useEffect(() => {
    if (!activeMovieId || !activeMovieBioSeId || activeMovieIsUpcoming || !isOnline) {
      setActiveShowtimes(null);
      setShowtimesLoading(false);
      setSelectedShowtimeDate('');
      setSelectedShowtimeFormat('ALL');
      setShowAllShowtimeCinemas(false);
      return;
    }
    const controller = new AbortController();
    setActiveShowtimes(null);
    setShowtimesLoading(true);
    setSelectedShowtimeFormat('ALL');
    setShowAllShowtimeCinemas(false);

    fetchLiveMovieShowtimes(activeMovieBioSeId, selectedCity, controller.signal)
      .then((payload) => {
        if (controller.signal.aborted) return;
        setActiveShowtimes(payload);
        setSelectedShowtimeDate(payload?.dates[0] || '');
        if (payload?.youtubeKey) {
          const officialKey = payload.youtubeKey;
          const patchTrailer = (m: LiveMovie): LiveMovie =>
            m.id === activeMovieId && !m.youtubeKey
              ? {...m, youtubeKey: officialKey, hasTrailer: true}
              : m;
          setActiveLiveMovie((prev) => (prev ? patchTrailer(prev) : prev));
          setLiveMovies((prev) => prev.map(patchTrailer));
        }
        setShowtimesLoading(false);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setShowtimesLoading(false);
        }
      });

    return () => controller.abort();
  }, [activeMovieId, activeMovieBioSeId, activeMovieIsUpcoming, selectedCity, isOnline]);

  useEffect(() => {
    if (!activeMovieId || !activeMovieTitle || !isOnline) {
      setActiveFilmDetails(null);
      setActiveImdbLookup(null);
      setFilmDetailsLoading(false);
      return;
    }

    const controller = new AbortController();
    setActiveFilmDetails(null);
    setActiveImdbLookup(null);
    setFilmDetailsLoading(true);

    fetchFilmDetails(activeMovieTitle, {
      year: activeMovieYear,
      needTrailer: !activeMovieHasTrailer,
      signal: controller.signal,
    })
      .then((details) => {
        if (controller.signal.aborted) return;
        if (details) {
          setActiveFilmDetails(details);

          if (
            details.posterUrl ||
            details.youtubeKey ||
            details.previewVideoUrl ||
            details.imdbRating ||
            details.imdbId
          ) {
            const patchMovie = (m: LiveMovie): LiveMovie => {
              if (m.id !== activeMovieId) return m;
              const nextPoster = m.posterUrl || details.posterUrl;
              const nextYt = m.youtubeKey || details.youtubeKey;
              const nextPreview = m.previewVideoUrl || details.previewVideoUrl;
              const nextHasTrailer = Boolean(nextYt || nextPreview);
              const nextImdbId = m.imdbId || details.imdbId || null;
              const nextImdbRating = m.imdbRating ?? details.imdbRating ?? null;
              const nextImdbVotes = m.imdbVotes ?? details.imdbVotes ?? null;
              if (
                nextPoster === m.posterUrl &&
                nextYt === m.youtubeKey &&
                nextPreview === m.previewVideoUrl &&
                nextHasTrailer === m.hasTrailer &&
                nextImdbId === (m.imdbId ?? null) &&
                nextImdbRating === (m.imdbRating ?? null) &&
                nextImdbVotes === (m.imdbVotes ?? null)
              ) {
                return m;
              }
              return {
                ...m,
                posterUrl: nextPoster,
                youtubeKey: nextYt,
                previewVideoUrl: nextPreview,
                hasTrailer: nextHasTrailer,
                imdbId: nextImdbId,
                imdbRating: nextImdbRating,
                imdbVotes: nextImdbVotes,
              };
            };
            setActiveLiveMovie((prev) => {
              if (!prev) return prev;
              const patched = patchMovie(prev);
              if (patched !== prev) {
                onHealWatchlistMedia([patched]);
              }
              return patched;
            });
            setUpcomingMovies((prev) => prev.map(patchMovie));
            setLiveMovies((prev) => prev.map(patchMovie));
          }
          setFilmDetailsLoading(false);
          return;
        }

        return lookupImdbMovie(activeMovieTitle, activeMovieYear, controller.signal).then((res) => {
          if (!controller.signal.aborted) {
            setActiveImdbLookup(res);
            setFilmDetailsLoading(false);
          }
        });
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setFilmDetailsLoading(false);
        }
      });

    return () => controller.abort();
  }, [activeMovieId, activeMovieTitle, activeMovieYear, activeMovieHasTrailer, isOnline, onHealWatchlistMedia]);

  const activeMobileFilterCount =
    (onlyWithTrailers ? 1 : 0) +
    (hideSeen ? 1 : 0) +
    (formatFilter !== 'ALL' ? 1 : 0) +
    (genreFilter !== 'ALL' ? 1 : 0) +
    (movieTab === 'upcoming' && monthFilter !== 'ALL' ? 1 : 0);

  return (
    <div className="space-y-3.5 md:space-y-6">

      <AnimatePresence initial={false}>
        {activePremiereAlerts.length > 0 && (
          <motion.section
            aria-label={t.showtimes.premiereBannerHeading}
            initial={{opacity: 0, y: -8, height: 0}}
            animate={{opacity: 1, y: 0, height: 'auto'}}
            exit={{opacity: 0, y: -6, height: 0}}
            transition={MOVIE_CARD_SPRING}
            className="overflow-hidden"
          >
            <div className="rounded-2xl glass-panel border-[#C81E2B]/25 bg-[#C81E2B]/[0.07] dark:bg-[#C81E2B]/[0.13] p-3.5 sm:p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#B01824] dark:text-[#FF7A85]">
                <BellRing className="w-4 h-4 shrink-0" />
                <span>{t.showtimes.premiereBannerHeading}</span>
              </div>
              <div className="divide-y divide-[#C81E2B]/15">
                {activePremiereAlerts.map(({reminder, stage}) => {
                  const matchedMovie =
                    upcomingMovies.find((m) => m.id === reminder.movieId) ||
                    watchlist.find((m) => m.id === reminder.movieId) ||
                    liveMovies.find((m) => m.id === reminder.movieId) ||
                    null;

                  return (
                    <div
                      key={`${reminder.movieId}-${stage}`}
                      className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[#141417] dark:text-[#F5F5F7] truncate">
                          {reminder.title}
                        </p>
                        <p className="text-xs text-[#52525B] dark:text-[#D4D4D8]">
                          {stage === 'premiere_day'
                            ? t.showtimes.premiereAlertToday
                            : t.showtimes.premiereAlertTomorrow}{' '}
                          · {formatPremiereDate(reminder.releaseDateISO, lang)}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {matchedMovie ? (
                          <button
                            type="button"
                            onClick={() => openLiveMovie(matchedMovie, false)}
                            className="min-h-[38px] px-3 rounded-xl btn-spatial-primary text-xs font-medium whitespace-nowrap cursor-pointer"
                          >
                            {t.showtimes.detailsTitle}
                          </button>
                        ) : (
                          <a
                            href={reminder.officialSearchUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) =>
                              handleFilmstadenLinkClick(e, reminder.officialSearchUrl, reminder.title, lang)
                            }
                            className="min-h-[38px] px-3 rounded-xl btn-spatial-primary text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap"
                          >
                            <span>filmstaden.se</span>
                            <ExternalLink className="w-3 h-3 shrink-0" />
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => onDismissPremiereAlert(reminder.movieId, stage)}
                          aria-label={t.showtimes.dismissReminderAlert}
                          title={t.showtimes.dismissReminderAlert}
                          className="w-9 h-9 rounded-xl flex items-center justify-center text-[#52525B] dark:text-[#D4D4D8] hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </motion.section>
        )}
      </AnimatePresence>

      <section aria-label={t.showtimes.headingToday} className="space-y-2.5 md:space-y-3">
        {hasImportedSchedule && (
          <div className="flex items-start md:items-end justify-between gap-2.5">
            <h1 className="text-lg md:text-2xl font-bold tracking-tight text-[#141417] dark:text-[#F5F5F7]">
              {dayOffset > 0
                ? `${t.showtimes.headingForDate} · ${formatShortDayLabel(dayOffset, lang).top}`
                : t.showtimes.headingToday}
            </h1>
          </div>
        )}

        <div className="flex md:hidden items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <MapPin className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#C81E2B]" />
            <select
              aria-label={t.showtimes.theaterFilterLabel}
              value={selectedCity}
              onChange={(e) => onSelectCity(e.target.value as RegionScope)}
              className="w-full min-h-[44px] pl-9 pr-3 rounded-xl glass-control text-xs font-semibold text-[#141417] dark:text-[#F5F5F7] truncate focus:outline-none focus:border-[#C81E2B] cursor-pointer"
            >
              <option value="all">{t.showtimes.allSwedenLabel}</option>
              {CITIES.map((city) => (
                <option key={city.id} value={city.id}>
                  {city.label[lang]}
                </option>
              ))}
            </select>
          </div>

          {activeTheater && (
            <button
              type="button"
              onClick={() => onToggleFavorite(activeTheater.id)}
              aria-label={t.showtimes.favoriteStar}
              className="w-11 h-11 min-w-[44px] min-h-[44px] shrink-0 rounded-xl glass-control inline-flex items-center justify-center transition-colors cursor-pointer"
            >
              <Star
                className={`w-4 h-4 ${
                  favoriteTheaterIds.includes(activeTheater.id)
                    ? 'fill-[#F5C518] text-[#F5C518]'
                    : 'text-[#52525B] dark:text-[#A1A1AA]'
                }`}
              />
            </button>
          )}

          <motion.button
            type="button"
            whileTap={{scale: 0.95, transition: MOVIE_PRESS_SPRING}}
            aria-expanded={mobileFiltersOpen}
            onClick={() => setMobileFiltersOpen((v) => !v)}
            className={`min-h-[44px] min-w-[44px] px-3 rounded-xl text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              mobileFiltersOpen || activeMobileFilterCount > 0
                ? 'btn-spatial-primary'
                : 'glass-control text-[#141417] dark:text-[#F5F5F7]'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
            <span>{t.showtimes.mobileFiltersBtn}</span>
            {activeMobileFilterCount > 0 && (
              <span className="font-mono tabular-nums text-[11px] opacity-90">
                {activeMobileFilterCount}
              </span>
            )}
          </motion.button>
        </div>

        <AnimatePresence initial={false}>
          {trimmedSearch && (
            <motion.div
              initial={{opacity: 0, height: 0}}
              animate={{opacity: 1, height: 'auto'}}
              exit={{opacity: 0, height: 0}}
              transition={{duration: 0.16, ease: 'easeOut'}}
              className="overflow-hidden"
            >
              <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white dark:bg-[#1B1B1F] border border-[#C81E2B]/30 dark:border-[#FF7A85]/30 text-xs">
                <button
                  type="button"
                  onClick={onFocusHeaderSearch}
                  className="min-w-0 flex items-center gap-2 text-left text-[#141417] dark:text-[#F5F5F7] cursor-pointer"
                >
                  {isSearchingCatalog ? (
                    <Loader2 className="w-3.5 h-3.5 text-[#C81E2B] shrink-0 animate-spin" />
                  ) : (
                    <Search className="w-3.5 h-3.5 text-[#C81E2B] dark:text-[#FF7A85] shrink-0" />
                  )}
                  <span className="truncate font-medium">&ldquo;{trimmedSearch}&rdquo;</span>
                </button>
                <div className="flex items-center gap-2 shrink-0">
                  {!hasImportedSchedule && (
                    <a
                      href={getOfficialFilmstadenSearchUrl(trimmedSearch)}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) =>
                        handleFilmstadenLinkClick(
                          e,
                          getOfficialFilmstadenSearchUrl(trimmedSearch),
                          trimmedSearch,
                          lang,
                        )
                      }
                      className="md:hidden text-[#52525B] dark:text-[#A1A1AA] hover:text-[#C81E2B] dark:hover:text-[#FF7A85] inline-flex items-center gap-1 font-medium whitespace-nowrap"
                    >
                      <span>{t.showtimes.searchActionBtn}</span>
                      <ExternalLink className="w-3 h-3 text-[#C81E2B]" />
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => onSearchQueryChange('')}
                    aria-label={t.showtimes.clearSearch}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-black/[0.05] dark:bg-white/[0.08] text-[#141417] dark:text-[#F5F5F7] hover:bg-black/10 dark:hover:bg-white/15 font-medium cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>{t.showtimes.clearSearch}</span>
                  </button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {!mobileFiltersOpen && activeMobileFilterCount > 0 && (
          <div className="md:hidden flex items-center justify-between gap-2 text-xs text-[#52525B] dark:text-[#A1A1AA] px-0.5">
            <span className="truncate">
              {[
                onlyWithTrailers ? t.showtimes.filterHasTrailer : null,
                hideSeen ? t.showtimes.filterHideSeen : null,
                formatFilter !== 'ALL' ? formatFilter : null,
                movieTab === 'upcoming' && monthFilter !== 'ALL'
                  ? formatMonthBucketLabel(monthFilter, lang)
                  : null,
                genreFilter !== 'ALL' ? genreFilter : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
            <button
              type="button"
              onClick={resetAllFilters}
              className="text-[#C81E2B] dark:text-[#FF7A85] font-medium whitespace-nowrap shrink-0 cursor-pointer"
            >
              {t.showtimes.resetFilters}
            </button>
          </div>
        )}

        <AnimatePresence initial={false}>
          {mobileFiltersOpen && (
            <motion.div
              key="mobile-filter-tray"
              initial={{opacity: 0, height: 0}}
              animate={{opacity: 1, height: 'auto'}}
              exit={{opacity: 0, height: 0}}
              transition={{duration: 0.2, ease: 'easeOut'}}
              className="md:hidden overflow-hidden"
            >
              <div className="rounded-2xl glass-panel p-3 space-y-2.5">

                <div className="flex items-center gap-1 p-1 rounded-xl glass-track overflow-x-auto no-scrollbar">
                  <button
                    type="button"
                    onClick={() => onSelectCity('all')}
                    className={`min-h-[36px] px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      selectedCity === 'all'
                        ? 'bg-[#C81E2B] text-white'
                        : 'text-[#52525B] dark:text-[#A1A1AA]'
                    }`}
                  >
                    {t.showtimes.allSwedenLabel}
                  </button>
                  {CITIES.map((city) => {
                    const active = city.id === selectedCity;
                    return (
                      <button
                        key={city.id}
                        type="button"
                        onClick={() => onSelectCity(city.id)}
                        className={`min-h-[36px] px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#C81E2B] text-white'
                            : 'text-[#52525B] dark:text-[#A1A1AA]'
                        }`}
                      >
                        {city.label[lang]}
                      </button>
                    );
                  })}
                </div>

                {selectedCity !== 'all' && cityTheaters.length > 0 && (
                  <select
                    aria-label={t.showtimes.theaterFilterLabel}
                    value={selectedTheaterId}
                    onChange={(e) => onSelectTheater(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl glass-control text-xs font-medium text-[#141417] dark:text-[#F5F5F7] focus:outline-none focus:border-[#C81E2B] cursor-pointer"
                  >
                    <option value="all">
                      {t.showtimes.allTheatersInCity} {currentCityLabel}
                    </option>
                    {cityTheaters.map((th) => (
                      <option key={th.id} value={th.id}>
                        {favoriteTheaterIds.includes(th.id) ? '★ ' : ''}
                        {th.name}
                      </option>
                    ))}
                  </select>
                )}

                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                  <button
                    type="button"
                    aria-pressed={onlyWithTrailers}
                    onClick={() => setOnlyWithTrailers((v) => !v)}
                    className={`min-h-[36px] px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 border inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                      onlyWithTrailers
                        ? 'bg-[#C81E2B] border-[#C81E2B] text-white'
                        : 'bg-[#F6F6F8] dark:bg-[#242429] border-black/10 dark:border-white/10 text-[#141417] dark:text-[#F5F5F7]'
                    }`}
                  >
                    <Play
                      className={`w-3 h-3 ${onlyWithTrailers ? 'fill-current' : 'text-[#C81E2B]'}`}
                    />
                    <span>{t.showtimes.filterHasTrailer}</span>
                  </button>

                  {hasAnySeenSources && (
                    <button
                      type="button"
                      aria-pressed={hideSeen}
                      onClick={() => setHideSeen((v) => !v)}
                      className={`min-h-[36px] px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 border inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                        hideSeen
                          ? 'bg-[#141417] border-[#141417] text-white dark:bg-[#F5F5F7] dark:border-[#F5F5F7] dark:text-[#111113]'
                          : 'bg-[#F6F6F8] dark:bg-[#242429] border-black/10 dark:border-white/10 text-[#141417] dark:text-[#F5F5F7]'
                      }`}
                    >
                      <EyeOff className="w-3 h-3 shrink-0" />
                      <span>{t.showtimes.filterHideSeen}</span>
                    </button>
                  )}

                  {FORMAT_OPTIONS.map((fmt) => {
                    const active = formatFilter === fmt;
                    return (
                      <button
                        key={fmt}
                        type="button"
                        onClick={() => setFormatFilter(fmt)}
                        className={`min-h-[36px] px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 border transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#C81E2B]/12 border-[#C81E2B] text-[#B71C1C] dark:text-[#FF7A85]'
                            : 'bg-transparent border-black/10 dark:border-white/10 text-[#52525B] dark:text-[#A1A1AA]'
                        }`}
                      >
                        {fmt === 'ALL' ? t.showtimes.allFormats : fmt}
                      </button>
                    );
                  })}
                </div>

                {movieTab === 'upcoming' && availableMonths.length > 1 && (
                  <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                    <button
                      type="button"
                      onClick={() => setMonthFilter('ALL')}
                      className={`min-h-[36px] px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 border transition-colors cursor-pointer ${
                        monthFilter === 'ALL'
                          ? 'bg-[#141417] text-white border-[#141417] dark:bg-[#F5F5F7] dark:text-[#111113] dark:border-[#F5F5F7]'
                          : 'bg-[#F6F6F8] dark:bg-[#242429] border-black/10 dark:border-white/10 text-[#52525B] dark:text-[#A1A1AA]'
                      }`}
                    >
                      {t.showtimes.allMonths}
                    </button>
                    {availableMonths.map((ym) => {
                      const active = monthFilter === ym;
                      return (
                        <button
                          key={ym}
                          type="button"
                          onClick={() => setMonthFilter(active ? 'ALL' : ym)}
                          className={`min-h-[36px] px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 border tabular-nums transition-colors cursor-pointer ${
                            active
                              ? 'bg-[#C81E2B] border-[#C81E2B] text-white'
                              : 'bg-[#F6F6F8] dark:bg-[#242429] border-black/10 dark:border-white/10 text-[#52525B] dark:text-[#A1A1AA]'
                          }`}
                        >
                          {formatMonthBucketLabel(ym, lang)}
                        </button>
                      );
                    })}
                  </div>
                )}

                {availableGenres.length > 1 && (
                  <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                    <button
                      type="button"
                      onClick={() => setGenreFilter('ALL')}
                      className={`min-h-[36px] px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 border transition-colors cursor-pointer ${
                        genreFilter === 'ALL'
                          ? 'bg-[#C81E2B]/12 border-[#C81E2B] text-[#B71C1C] dark:text-[#FF7A85]'
                          : 'bg-transparent border-black/10 dark:border-white/10 text-[#52525B] dark:text-[#A1A1AA]'
                      }`}
                    >
                      {t.showtimes.allGenres}
                    </button>
                    {availableGenres.map((genre) => {
                      const active = genreFilter === genre;
                      return (
                        <button
                          key={genre}
                          type="button"
                          onClick={() => setGenreFilter(active ? 'ALL' : genre)}
                          className={`min-h-[36px] px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 border transition-colors cursor-pointer ${
                            active
                              ? 'bg-[#C81E2B]/12 border-[#C81E2B] text-[#B71C1C] dark:text-[#FF7A85]'
                              : 'bg-transparent border-black/10 dark:border-white/10 text-[#52525B] dark:text-[#A1A1AA]'
                          }`}
                        >
                          {genre}
                        </button>
                      );
                    })}
                  </div>
                )}

                {activeMobileFilterCount > 0 && (
                  <div className="flex justify-end pt-0.5">
                    <button
                      type="button"
                      onClick={resetAllFilters}
                      className="text-xs font-medium text-[#C81E2B] dark:text-[#FF7A85] cursor-pointer"
                    >
                      {t.showtimes.resetFilters}
                    </button>
                  </div>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <div className="hidden md:flex items-center gap-2.5">
          <div className="flex-1 min-w-0 flex items-center gap-1 p-1 rounded-2xl glass-panel overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => onSelectCity('all')}
              className={`relative min-h-[38px] px-3 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                selectedCity === 'all'
                  ? 'text-white'
                  : 'text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7]'
              }`}
            >
              {selectedCity === 'all' && (
                <motion.span
                  layoutId="city-pill-active"
                  transition={{type: 'spring', stiffness: 420, damping: 34}}
                  className="absolute inset-0 rounded-xl bg-[#C81E2B] shadow-[0_6px_16px_-6px_rgba(200,30,43,0.7)]"
                />
              )}
              <span className="relative z-10">{t.showtimes.allSwedenLabel}</span>
            </button>
            {CITIES.map((city) => {
              const active = city.id === selectedCity;
              return (
                <button
                  key={city.id}
                  type="button"
                  onClick={() => onSelectCity(city.id)}
                  className={`relative min-h-[38px] px-3 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active
                      ? 'text-white'
                      : 'text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7]'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="city-pill-active"
                      transition={{type: 'spring', stiffness: 420, damping: 34}}
                      className="absolute inset-0 rounded-xl bg-[#C81E2B] shadow-[0_6px_16px_-6px_rgba(200,30,43,0.7)]"
                    />
                  )}
                  <span className="relative z-10">{city.label[lang]}</span>
                </button>
              );
            })}
          </div>

          {selectedCity !== 'all' && cityTheaters.length > 0 && (
            <select
              aria-label={t.showtimes.theaterFilterLabel}
              value={selectedTheaterId}
              onChange={(e) => onSelectTheater(e.target.value)}
              className="min-h-[44px] min-w-[200px] max-w-[240px] px-3 rounded-xl glass-control text-xs font-medium text-[#141417] dark:text-[#F5F5F7] focus:outline-none focus:border-[#C81E2B] cursor-pointer shrink-0"
            >
              <option value="all">
                {t.showtimes.allTheatersInCity} {currentCityLabel}
              </option>
              {cityTheaters.map((th) => (
                <option key={th.id} value={th.id}>
                  {favoriteTheaterIds.includes(th.id) ? '★ ' : ''}
                  {th.name}
                </option>
              ))}
            </select>
          )}

          {!hasImportedSchedule && (
            <a
              href={getOfficialFilmstadenSearchUrl(searchQuery)}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) =>
                handleFilmstadenLinkClick(
                  e,
                  getOfficialFilmstadenSearchUrl(searchQuery),
                  trimmedSearch || 'Filmstaden',
                  lang,
                )
              }
              className="min-h-[44px] px-3.5 rounded-xl glass-control hover:border-[#C81E2B]/50 text-[#141417] dark:text-[#F5F5F7] text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              <span>{t.showtimes.searchActionBtn}</span>
              <ExternalLink className="w-3.5 h-3.5 text-[#C81E2B]" />
            </a>
          )}
        </div>

        {hasImportedSchedule && (
          <div className="flex items-center gap-1.5 p-1 rounded-2xl glass-panel overflow-x-auto no-scrollbar">
            {Array.from({length: 7}, (_, idx) => {
              const label = formatShortDayLabel(idx, lang);
              const active = dayOffset === idx;
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setDayOffset(idx)}
                  className={`relative min-h-[50px] min-w-[82px] px-3.5 py-2 rounded-xl flex flex-col items-center justify-center text-center whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active
                      ? 'text-white dark:text-[#111113]'
                      : 'text-[#141417] dark:text-[#F5F5F7] hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="imported-day-active"
                      transition={{type: 'spring', stiffness: 460, damping: 34}}
                      className="absolute inset-0 rounded-xl bg-[#141417] dark:bg-[#F5F5F7] shadow-xs"
                    />
                  )}
                  <span className="relative z-10 text-xs font-semibold">{label.top}</span>
                  <span
                    className={`relative z-10 text-[11px] tabular-nums ${
                      active ? 'opacity-80' : 'text-[#52525B] dark:text-[#A1A1AA]'
                    }`}
                  >
                    {label.bottom}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        <div className="hidden md:flex items-center gap-2 overflow-x-auto no-scrollbar">
          <motion.button
            type="button"
            whileTap={{scale: 0.96, transition: MOVIE_PRESS_SPRING}}
            aria-pressed={onlyWithTrailers}
            onClick={() => setOnlyWithTrailers((v) => !v)}
            className={`min-h-[38px] px-3.5 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
              onlyWithTrailers
                ? 'btn-spatial-primary'
                : 'glass-control text-[#141417] dark:text-[#F5F5F7] hover:border-[#C81E2B]/50'
            }`}
          >
            <Play
              className={`w-3.5 h-3.5 ${onlyWithTrailers ? 'fill-current' : 'text-[#C81E2B]'}`}
            />
            <span>{t.showtimes.filterHasTrailer}</span>
            {moviesWithTrailerCount > 0 && (
              <span
                className={`tabular-nums ${
                  onlyWithTrailers ? 'text-white/85' : 'text-[#71717A]'
                }`}
              >
                ({moviesWithTrailerCount})
              </span>
            )}
          </motion.button>

          {hasAnySeenSources && (
            <motion.button
              type="button"
              whileTap={{scale: 0.96, transition: MOVIE_PRESS_SPRING}}
              aria-pressed={hideSeen}
              onClick={() => setHideSeen((v) => !v)}
              className={`min-h-[38px] px-3.5 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                hideSeen
                  ? 'bg-[#141417] text-white dark:bg-[#F5F5F7] dark:text-[#111113] border border-transparent shadow-xs'
                  : 'glass-control text-[#141417] dark:text-[#F5F5F7] hover:border-[#C81E2B]/50'
              }`}
            >
              <EyeOff className="w-3.5 h-3.5 shrink-0" />
              <span>{t.showtimes.filterHideSeen}</span>
              {seenInCurrentTabCount > 0 && (
                <span
                  className={`tabular-nums ${
                    hideSeen ? 'opacity-80' : 'text-[#71717A]'
                  }`}
                >
                  ({seenInCurrentTabCount})
                </span>
              )}
            </motion.button>
          )}

          <span
            aria-hidden="true"
            className="h-5 w-px bg-black/10 dark:bg-white/10 shrink-0"
          />

          {FORMAT_OPTIONS.map((fmt) => {
            const active = formatFilter === fmt;
            return (
              <button
                key={fmt}
                type="button"
                onClick={() => setFormatFilter(fmt)}
                className={`min-h-[38px] px-3.5 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 border transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#C81E2B]/12 border-[#C81E2B]/65 text-[#B71C1C] dark:text-[#FF7A85]'
                    : 'glass-control text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7]'
                }`}
              >
                {fmt === 'ALL' ? t.showtimes.allFormats : fmt}
              </button>
            );
          })}
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-[1fr_330px] gap-4 md:gap-6 items-start">
        <div className="space-y-4 md:space-y-6">
          {hasImportedSchedule ? (
            groupedMovies.length === 0 ? (
              <div className="rounded-2xl glass-panel p-8 text-center space-y-3">
                <p className="text-base font-semibold text-[#141417] dark:text-[#F5F5F7]">
                  {onlyWithTrailers
                    ? t.showtimes.noTrailerMatchesTitle
                    : t.showtimes.noResultsTitle}
                </p>
                <p className="text-sm text-[#52525B] dark:text-[#A1A1AA] max-w-md mx-auto">
                  {onlyWithTrailers
                    ? t.showtimes.noTrailerMatchesBody
                    : t.showtimes.noResultsBody}
                </p>
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="min-h-[44px] px-5 rounded-xl btn-spatial-primary text-sm font-medium cursor-pointer"
                >
                  {t.showtimes.resetFilters}
                </button>
              </div>
            ) : (
              <div className="rounded-2xl glass-panel divide-y divide-black/[0.06] dark:divide-white/[0.07] overflow-hidden">
                {groupedMovies.map(({movie, screenings}, idx) => {
                  const hasTrailer =
                    isValidYoutubeKey(movie.youtubeKey) || isSafeVideoUrl(movie.trailerUrl);
                  return (
                    <motion.article
                      key={movie.id}
                      layout="position"
                      initial={{opacity: 0, y: 10}}
                      animate={{opacity: 1, y: 0}}
                      transition={{...MOVIE_CARD_SPRING, delay: Math.min(idx * 0.03, 0.18)}}
                      whileTap={{scale: 0.99, transition: MOVIE_PRESS_SPRING}}
                      className="p-4 sm:p-5 flex gap-4 hover:bg-black/[0.02] dark:hover:bg-white/[0.025] active:bg-[#C81E2B]/[0.035] dark:active:bg-white/[0.045] transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => setActiveImportedMovie(movie)}
                        className="w-[78px] sm:w-[92px] shrink-0 text-left focus-visible:outline-2 focus-visible:outline-[#C81E2B] rounded-xl overflow-hidden cursor-pointer group"
                      >
                        <MoviePoster
                          src={movie.posterUrl}
                          title={movie.title[lang]}
                          accentTone={movie.accentTone}
                          className="transition-transform duration-300 ease-out group-hover:scale-[1.04]"
                        />
                      </button>

                      <div className="min-w-0 flex-1 space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => setActiveImportedMovie(movie)}
                            className="text-left group cursor-pointer focus-visible:outline-2 focus-visible:outline-[#C81E2B] rounded"
                          >
                            <h2 className="text-base sm:text-lg font-semibold text-[#141417] dark:text-[#F5F5F7] group-hover:text-[#C81E2B] dark:group-hover:text-[#FF7A85] transition-colors">
                              {movie.title[lang]}
                            </h2>
                            <p className="mt-0.5 text-xs text-[#52525B] dark:text-[#A1A1AA] flex items-center flex-wrap gap-x-1.5 gap-y-0.5">
                              <span>{movie.genres[lang]}</span>
                              <span aria-hidden="true">·</span>
                              <span className="tabular-nums">
                                {formatRuntime(movie.runtimeMinutes, lang)}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>{movie.ageRating[lang]}</span>
                              {hasTrailer && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-[#C81E2B] dark:text-[#FF7A85] font-medium">
                                    {t.showtimes.trailerAvailableLabel}
                                  </span>
                                </>
                              )}
                            </p>
                          </button>

                          <button
                            type="button"
                            onClick={() => setActiveImportedMovie(movie)}
                            aria-label={t.showtimes.detailsTitle}
                            className="w-10 h-10 shrink-0 flex items-center justify-center rounded-xl text-[#71717A] hover:text-[#141417] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer"
                          >
                            <ChevronRight className="w-5 h-5" />
                          </button>
                        </div>

                        <div className="flex flex-wrap gap-2">
                          {screenings.map((sc) => {
                            const th = theaterMap.get(sc.theaterId);
                            if (!th) return null;
                            return (
                              <motion.button
                                key={sc.id}
                                type="button"
                                whileHover={{y: -2, transition: MOVIE_HOVER_SPRING}}
                                whileTap={{scale: 0.96, transition: MOVIE_PRESS_SPRING}}
                                onClick={() =>
                                  setActiveScreening({screening: sc, movie, theater: th})
                                }
                                className="min-h-[44px] px-3 py-1.5 rounded-xl glass-control hover:border-[#C81E2B] dark:hover:border-[#FF7A85]/70 hover:shadow-xs transition-[border-color,box-shadow,background-color] text-left flex flex-col justify-center cursor-pointer"
                              >
                                <span className="font-mono tabular-nums text-sm font-semibold text-[#141417] dark:text-[#F5F5F7] leading-tight">
                                  {sc.time}
                                </span>
                                <span className="text-[11px] text-[#52525B] dark:text-[#A1A1AA] leading-tight mt-0.5 whitespace-nowrap">
                                  {activeTheater
                                    ? sc.format
                                    : `${th.name.replace('Filmstaden ', '')} · ${sc.format}`}
                                </span>
                              </motion.button>
                            );
                          })}
                        </div>
                      </div>
                    </motion.article>
                  );
                })}
              </div>
            )
          ) : (
            <>

              <section className="space-y-2.5 md:space-y-3">
                <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2.5 md:gap-3">
                  <div
                    role="tablist"
                    aria-label={t.showtimes.nowPlayingHeading}
                    className="grid grid-cols-3 md:inline-flex items-center gap-1 p-1 rounded-2xl glass-panel w-full md:w-auto"
                  >
                    {catalogTabs.map((tab) => {
                      const active = movieTab === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => handleSelectMovieTab(tab.id)}
                          className={`relative min-h-[44px] px-2 sm:px-3.5 rounded-xl text-xs sm:text-sm font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
                            active
                              ? 'text-[#141417] dark:text-[#F5F5F7]'
                              : 'text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7]'
                          }`}
                        >
                          {active && (
                            <motion.span
                              layoutId="movie-catalog-tab"
                              transition={{type: 'spring', stiffness: 430, damping: 34}}
                              className="absolute inset-0 rounded-xl bg-white/95 dark:bg-white/[0.13] border border-black/[0.07] dark:border-white/[0.12] shadow-xs"
                            />
                          )}
                          <span className="relative z-10 truncate">{tab.label}</span>
                          {tab.count > 0 && (
                            <span
                              className={`relative z-10 text-[11px] font-mono tabular-nums shrink-0 ${
                                active ? 'text-[#C81E2B] dark:text-[#FF7A85]' : 'text-[#71717A]'
                              }`}
                            >
                              {tab.count}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center justify-between md:justify-end gap-2 shrink-0">
                    <select
                      aria-label={t.showtimes.sortDefault}
                      value={movieSort}
                      onChange={(e) => setMovieSort(e.target.value as MovieSortOption)}
                      className="min-h-[44px] px-2.5 rounded-xl glass-control text-xs font-medium text-[#141417] dark:text-[#F5F5F7] focus:outline-none focus:border-[#C81E2B] cursor-pointer"
                    >
                      <option value="default">{t.showtimes.sortDefault}</option>
                      <option value="imdb">{t.showtimes.sortImdbHigh}</option>
                      <option value="release">{t.showtimes.sortReleaseDate}</option>
                      <option value="title">{t.showtimes.sortTitleAZ}</option>
                    </select>

                    <div
                      role="group"
                      aria-label={t.showtimes.viewLayoutLabel}
                      className="inline-flex items-center gap-1 p-1 rounded-xl glass-panel"
                    >
                      <button
                        type="button"
                        aria-pressed={movieViewMode === 'grid'}
                        onClick={() => onChangeMovieViewMode('grid')}
                        title={t.showtimes.viewGridLabel}
                        className={`relative min-h-[36px] min-w-[38px] px-2.5 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
                          movieViewMode === 'grid'
                            ? 'text-[#141417] dark:text-[#F5F5F7]'
                            : 'text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7]'
                        }`}
                      >
                        {movieViewMode === 'grid' && (
                          <motion.span
                            layoutId="movie-view-mode-pill"
                            transition={{type: 'spring', stiffness: 460, damping: 34}}
                            className="absolute inset-0 rounded-lg bg-white/95 dark:bg-white/[0.13] border border-black/[0.06] dark:border-white/[0.1] shadow-xs"
                          />
                        )}
                        <LayoutGrid className="relative z-10 w-3.5 h-3.5" />
                        <span className="relative z-10 hidden sm:inline">
                          {t.showtimes.viewGridLabel}
                        </span>
                      </button>
                      <button
                        type="button"
                        aria-pressed={movieViewMode === 'list'}
                        onClick={() => onChangeMovieViewMode('list')}
                        title={t.showtimes.viewListLabel}
                        className={`relative min-h-[36px] min-w-[38px] px-2.5 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
                          movieViewMode === 'list'
                            ? 'text-[#141417] dark:text-[#F5F5F7]'
                            : 'text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7]'
                        }`}
                      >
                        {movieViewMode === 'list' && (
                          <motion.span
                            layoutId="movie-view-mode-pill"
                            transition={{type: 'spring', stiffness: 460, damping: 34}}
                            className="absolute inset-0 rounded-lg bg-white/95 dark:bg-white/[0.13] border border-black/[0.06] dark:border-white/[0.1] shadow-xs"
                          />
                        )}
                        <List className="relative z-10 w-3.5 h-3.5" />
                        <span className="relative z-10 hidden sm:inline">
                          {t.showtimes.viewListLabel}
                        </span>
                      </button>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 px-0.5 text-xs text-[#52525B] dark:text-[#A1A1AA] tabular-nums">
                  <div className="min-w-0 flex items-center flex-wrap gap-x-1.5 gap-y-0.5 leading-snug">
                    {isCatalogSearchActive ? (
                      <>
                        <span className="font-semibold text-[#141417] dark:text-[#F5F5F7] truncate max-w-[200px] sm:max-w-xs">
                          &ldquo;{trimmedSearch}&rdquo;
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {filteredLiveMovies.length}{' '}
                          {filteredLiveMovies.length === 1
                            ? t.showtimes.filmCountSingle
                            : t.showtimes.filmsCountSuffix}
                        </span>
                        {isSearchingCatalog && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{t.showtimes.searchingCatalog}</span>
                          </>
                        )}
                      </>
                    ) : movieTab === 'watchlist' ? (
                      <>
                        <span className="font-semibold text-[#141417] dark:text-[#F5F5F7]">
                          {filteredLiveMovies.length}{' '}
                          {filteredLiveMovies.length === 1
                            ? t.showtimes.filmCountSingle
                            : t.showtimes.filmsCountSuffix}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="truncate">{t.showtimes.watchlistSub}</span>
                      </>
                    ) : (
                      <>
                        <span className="font-semibold text-[#141417] dark:text-[#F5F5F7] truncate max-w-[140px] sm:max-w-none">
                          {conciseScopeLabel}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">
                          {filteredLiveMovies.length}{' '}
                          {filteredLiveMovies.length === 1
                            ? t.showtimes.filmCountSingle
                            : t.showtimes.filmsCountSuffix}
                        </span>
                        {activeSyncFormattedTime && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1">
                              <Clock className="w-3 h-3 shrink-0 text-[#71717A]" />
                              <span>
                                {t.showtimes.lastUpdatedLabel} {activeSyncFormattedTime}
                              </span>
                            </span>
                          </>
                        )}
                        {(liveProvider || activeSyncSource || !isOnline) && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>
                              {!isOnline ? t.showtimes.cachedOfflineLabel : activeSyncSourceLabel}
                            </span>
                          </>
                        )}
                      </>
                    )}
                  </div>

                  {!isCatalogSearchActive && movieTab !== 'watchlist' && (
                    <button
                      type="button"
                      onClick={() =>
                        movieTab === 'upcoming' ? loadUpcoming(true) : loadMovies(true)
                      }
                      disabled={
                        !isOnline || (movieTab === 'upcoming' ? upcomingLoading : moviesLoading)
                      }
                      aria-label={t.showtimes.refreshMovies}
                      title={t.showtimes.refreshMovies}
                      className="w-11 h-11 min-w-[44px] min-h-[44px] shrink-0 rounded-xl glass-control hover:border-[#C81E2B]/55 text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7] inline-flex items-center justify-center transition-colors cursor-pointer disabled:opacity-45"
                    >
                      <RefreshCw
                        className={`w-4 h-4 ${
                          (movieTab === 'upcoming' ? upcomingLoading : moviesLoading)
                            ? 'animate-spin'
                            : ''
                        }`}
                      />
                    </button>
                  )}
                </div>

                {activeIsFallback && (
                  <div
                    role="status"
                    aria-live="polite"
                    className="rounded-xl bg-amber-500/10 dark:bg-amber-400/10 border border-amber-500/30 px-3.5 py-2 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-2 min-w-0 text-xs text-amber-900 dark:text-amber-200">
                      {activeIsRetrying ? (
                        <Loader2 className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400 animate-spin" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
                      )}
                      <span className="leading-snug truncate sm:whitespace-normal">
                        {activeIsRetrying ? (
                          <>
                            <span className="font-semibold">{t.showtimes.retryingSync}</span>{' '}
                            {t.showtimes.syncFallbackNotice}
                          </>
                        ) : (
                          <>
                            <span className="font-semibold">{activeErrorReasonText}.</span>{' '}
                            {t.showtimes.syncFallbackNotice}
                          </>
                        )}
                      </span>
                    </div>
                    {isOnline && (
                      <button
                        type="button"
                        onClick={() =>
                          movieTab === 'upcoming' ? loadUpcoming(true) : loadMovies(true)
                        }
                        disabled={
                          activeIsRetrying ||
                          (movieTab === 'upcoming' ? upcomingLoading : moviesLoading)
                        }
                        className="min-h-[44px] min-w-[44px] px-3.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {activeIsRetrying ? t.showtimes.retryingSync : t.showtimes.retrySyncBtn}
                      </button>
                    )}
                  </div>
                )}

                {(availableGenres.length > 1 || availableMonths.length > 1) && (
                  <div className="hidden md:block space-y-2">
                    {movieTab === 'upcoming' && availableMonths.length > 1 && (
                      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                        <button
                          type="button"
                          onClick={() => setMonthFilter('ALL')}
                          className={`min-h-[38px] px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 border transition-colors cursor-pointer ${
                            monthFilter === 'ALL'
                              ? 'bg-[#141417] text-white border-[#141417] dark:bg-[#F5F5F7] dark:text-[#111113] dark:border-[#F5F5F7]'
                              : 'bg-white dark:bg-[#1B1B1F] border-black/10 dark:border-white/10 text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7]'
                          }`}
                        >
                          {t.showtimes.allMonths}
                        </button>
                        {availableMonths.map((ym) => {
                          const active = monthFilter === ym;
                          return (
                            <button
                              key={ym}
                              type="button"
                              onClick={() => setMonthFilter(active ? 'ALL' : ym)}
                              className={`min-h-[38px] px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 border tabular-nums transition-colors cursor-pointer ${
                                active
                                  ? 'bg-[#C81E2B] border-[#C81E2B] text-white'
                                  : 'bg-white dark:bg-[#1B1B1F] border-black/10 dark:border-white/10 text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7]'
                              }`}
                            >
                              {formatMonthBucketLabel(ym, lang)}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {availableGenres.length > 1 && (
                      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                        <button
                          type="button"
                          onClick={() => setGenreFilter('ALL')}
                          className={`min-h-[36px] px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 border transition-colors cursor-pointer ${
                            genreFilter === 'ALL'
                              ? 'bg-[#C81E2B]/12 border-[#C81E2B] text-[#B71C1C] dark:text-[#FF7A85]'
                              : 'bg-transparent border-black/10 dark:border-white/10 text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7]'
                          }`}
                        >
                          {t.showtimes.allGenres}
                        </button>
                        {availableGenres.map((genre) => {
                          const active = genreFilter === genre;
                          return (
                            <button
                              key={genre}
                              type="button"
                              onClick={() => setGenreFilter(active ? 'ALL' : genre)}
                              className={`min-h-[36px] px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 border transition-colors cursor-pointer ${
                                active
                                  ? 'bg-[#C81E2B]/12 border-[#C81E2B] text-[#B71C1C] dark:text-[#FF7A85]'
                                  : 'bg-transparent border-black/10 dark:border-white/10 text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7]'
                              }`}
                            >
                              {genre}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {activeTabLoading ? (
                  movieViewMode === 'list' ? (
                    <div className="rounded-2xl glass-panel divide-y divide-black/[0.06] dark:divide-white/[0.06] overflow-hidden">
                      {Array.from({length: 5}, (_, idx) => (
                        <div key={idx} className="p-3.5 flex items-center gap-3.5">
                          <div className="w-12 h-16 rounded-lg skeleton-glass shrink-0" />
                          <div className="flex-1 space-y-2">
                            <div className="h-4 w-1/2 rounded skeleton-glass" />
                            <div className="h-3 w-1/3 rounded skeleton-glass" />
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-3.5">
                      {Array.from({length: 6}, (_, idx) => (
                        <div
                          key={idx}
                          className="rounded-2xl glass-panel p-3 space-y-2.5"
                        >
                          <div className="aspect-[3/4] rounded-xl skeleton-glass" />
                          <div className="h-4 w-3/4 rounded skeleton-glass" />
                          <div className="h-3 w-1/2 rounded skeleton-glass" />
                        </div>
                      ))}
                    </div>
                  )
                ) : activeTabError ? (
                  <div className="rounded-2xl glass-panel p-6 text-center space-y-3">
                    <Film className="w-6 h-6 text-[#71717A] mx-auto" />
                    <div className="space-y-1">
                      <p className="text-sm font-semibold text-[#141417] dark:text-[#F5F5F7]">
                        {movieTab === 'upcoming'
                          ? t.showtimes.upcomingUnavailableTitle
                          : t.showtimes.moviesUnavailableTitle}
                      </p>
                      <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] max-w-md mx-auto">
                        {movieTab === 'upcoming'
                          ? t.showtimes.upcomingUnavailableBody
                          : t.showtimes.moviesUnavailableBody}
                      </p>
                    </div>
                    <div className="flex items-center justify-center gap-2.5">
                      <button
                        type="button"
                        onClick={() =>
                          movieTab === 'upcoming' ? loadUpcoming(true) : loadMovies(true)
                        }
                        className="min-h-[42px] px-4 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] text-xs font-medium text-[#141417] dark:text-[#F5F5F7] cursor-pointer"
                      >
                        {t.showtimes.refreshMovies}
                      </button>
                      <a
                        href={OFFICIAL_LINKS.movies}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) =>
                          handleFilmstadenLinkClick(
                            e,
                            OFFICIAL_LINKS.movies,
                            t.showtimes.openAllMoviesOfficial,
                            lang,
                          )
                        }
                        className="min-h-[42px] px-4 rounded-xl bg-[#C81E2B] text-white text-xs font-medium inline-flex items-center gap-1.5"
                      >
                        <span>{t.showtimes.openAllMoviesOfficial}</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </div>
                  </div>
                ) : movieTab === 'watchlist' && watchlist.length === 0 ? (
                  <div className="rounded-2xl glass-panel p-8 text-center space-y-3">
                    <div className="w-11 h-11 rounded-2xl bg-[#C81E2B]/12 text-[#C81E2B] dark:text-[#FF7A85] flex items-center justify-center mx-auto">
                      <Bookmark className="w-5 h-5" />
                    </div>
                    <div className="space-y-1">
                      <p className="text-base font-semibold text-[#141417] dark:text-[#F5F5F7]">
                        {t.showtimes.watchlistEmptyTitle}
                      </p>
                      <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] max-w-md mx-auto leading-relaxed">
                        {t.showtimes.watchlistEmptyBody}
                      </p>
                    </div>
                    <div className="flex items-center justify-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => handleSelectMovieTab('now_playing')}
                        className="min-h-[42px] px-4 rounded-xl btn-spatial-primary text-xs font-medium cursor-pointer"
                      >
                        {t.showtimes.tabNowPlaying}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSelectMovieTab('upcoming')}
                        className="min-h-[42px] px-4 rounded-xl glass-control text-[#141417] dark:text-[#F5F5F7] text-xs font-medium cursor-pointer"
                      >
                        {t.showtimes.tabUpcoming}
                      </button>
                    </div>
                  </div>
                ) : filteredLiveMovies.length === 0 ? (
                  <div className="rounded-2xl glass-panel p-6 text-center space-y-3">
                    <p className="text-sm font-semibold text-[#141417] dark:text-[#F5F5F7]">
                      {hideSeen
                        ? t.showtimes.noUnseenMatchesTitle
                        : onlyWithTrailers
                          ? t.showtimes.noTrailerMatchesTitle
                          : t.showtimes.noResultsTitle}
                    </p>
                    <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] max-w-md mx-auto">
                      {hideSeen
                        ? t.showtimes.noUnseenMatchesBody
                        : onlyWithTrailers
                          ? t.showtimes.noTrailerMatchesBody
                          : t.showtimes.noResultsBody}
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          setOnlyWithTrailers(false);
                          setHideSeen(false);
                          setGenreFilter('ALL');
                          setMonthFilter('ALL');
                          onSearchQueryChange('');
                        }}
                        className="min-h-[42px] px-4 rounded-xl btn-spatial-primary text-xs font-medium cursor-pointer"
                      >
                        {t.showtimes.resetFilters}
                      </button>
                      {trimmedSearch && (
                        <a
                          href={getOfficialFilmstadenSearchUrl(trimmedSearch)}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) =>
                            handleFilmstadenLinkClick(
                              e,
                              getOfficialFilmstadenSearchUrl(trimmedSearch),
                              trimmedSearch,
                              lang,
                            )
                          }
                          className="min-h-[42px] px-4 rounded-xl glass-control text-[#141417] dark:text-[#F5F5F7] text-xs font-medium inline-flex items-center gap-1.5"
                        >
                          <span>{t.showtimes.searchActionBtn}</span>
                          <ExternalLink className="w-3.5 h-3.5 text-[#C81E2B]" />
                        </a>
                      )}
                    </div>
                  </div>
                ) : movieViewMode === 'list' ? (
                  <div className="rounded-2xl glass-panel divide-y divide-black/[0.06] dark:divide-white/[0.07] overflow-hidden">
                    <AnimatePresence mode="popLayout" initial={false}>
                      {paginatedMovies.map((movie, idx) => {
                        const isSaved = watchlistIds.has(movie.id);
                        const isExpired = movieTab === 'watchlist' && isWatchlistMovieExpired(movie);
                        const premiereCountdown = movie.releaseDateISO
                          ? formatPremiereCountdown(movie.releaseDateISO, lang)
                          : null;
                        const lbMatch = findLetterboxdMatch(
                          letterboxdEntries,
                          movie.title,
                          movie.originalTitle,
                        );
                        return (
                          <motion.article
                            key={movie.id}
                            layout="position"
                            initial={{opacity: 0, y: 10, scale: 0.99}}
                            animate={{opacity: 1, y: 0, scale: 1}}
                            exit={{opacity: 0, y: -4, transition: {duration: 0.12}}}
                            transition={{
                              ...MOVIE_CARD_SPRING,
                              delay: Math.min(idx * 0.02, 0.16),
                            }}
                            whileTap={{scale: 0.985, transition: MOVIE_PRESS_SPRING}}
                            className="group flex items-center gap-3 p-3 sm:px-4 hover:bg-black/[0.025] dark:hover:bg-white/[0.035] active:bg-[#C81E2B]/[0.045] dark:active:bg-white/[0.06] transition-colors duration-200"
                          >
                            <button
                              type="button"
                              onClick={() => openLiveMovie(movie, false)}
                              className="flex items-center gap-3.5 min-w-0 flex-1 text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-[#C81E2B] rounded-xl"
                            >
                              <div className="w-12 shrink-0 overflow-hidden rounded-lg">
                                <MoviePoster
                                  src={movie.posterUrl || ''}
                                  title={movie.title}
                                  className="w-full transition-transform duration-300 ease-out group-hover:scale-[1.05]"
                                />
                              </div>
                              <div className="min-w-0 flex-1 space-y-0.5 transition-transform duration-200 ease-out group-hover:translate-x-0.5">
                                <h3 className="text-sm font-semibold text-[#141417] dark:text-[#F5F5F7] group-hover:text-[#C81E2B] dark:group-hover:text-[#FF7A85] truncate transition-colors">
                                  {movie.title}
                                </h3>
                                <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] flex items-center flex-wrap gap-x-1.5">
                                  {typeof movie.imdbRating === 'number' && movie.imdbRating > 0 && (
                                    <>
                                      <span className="inline-flex items-center gap-1 font-mono font-semibold tabular-nums text-[#141417] dark:text-[#F5F5F7]">
                                        <Star className="w-3 h-3 fill-[#F5C518] text-[#F5C518] shrink-0" />
                                        <span>{movie.imdbRating.toFixed(1)}</span>
                                      </span>
                                      <span aria-hidden="true">·</span>
                                    </>
                                  )}
                                  <span className="truncate">{movie.genre}</span>
                                  {movie.screeningFormat && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span className="font-mono text-[11px] text-[#27272A] dark:text-[#D4D4D8]">
                                        {movie.screeningFormat}
                                      </span>
                                    </>
                                  )}
                                  {movie.releaseDateISO ? (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span className="tabular-nums font-medium text-[#141417] dark:text-[#F5F5F7]">
                                        {formatPremiereDate(movie.releaseDateISO, lang)}
                                      </span>
                                      {premiereCountdown && (
                                        <>
                                          <span aria-hidden="true">·</span>
                                          <span className="tabular-nums text-[#C81E2B] dark:text-[#FF7A85] font-medium">
                                            {premiereCountdown}
                                          </span>
                                        </>
                                      )}
                                    </>
                                  ) : (
                                    <>
                                      {movie.releaseYear && (
                                        <>
                                          <span aria-hidden="true">·</span>
                                          <span className="tabular-nums">{movie.releaseYear}</span>
                                        </>
                                      )}
                                      {movie.runtimeMinutes && (
                                        <>
                                          <span aria-hidden="true">·</span>
                                          <span className="tabular-nums">
                                            {formatRuntime(movie.runtimeMinutes, lang)}
                                          </span>
                                        </>
                                      )}
                                    </>
                                  )}
                                  {isExpired && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span className="text-amber-700 dark:text-amber-400 font-medium">
                                        {t.showtimes.noLongerScreening}
                                      </span>
                                    </>
                                  )}
                                  {lbMatch && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span className="inline-flex items-center gap-1 text-[#27272A] dark:text-[#D4D4D8] font-medium tabular-nums">
                                        <Check className="w-3 h-3 text-[#C81E2B] dark:text-[#FF7A85]" />
                                        <span>
                                          Letterboxd{lbMatch.rating ? ` ★${lbMatch.rating}` : ''}
                                        </span>
                                      </span>
                                    </>
                                  )}
                                </p>
                                {movie.synopsis && (
                                  <p className="hidden sm:block text-xs text-[#71717A] line-clamp-1 pt-0.5">
                                    {movie.synopsis}
                                  </p>
                                )}
                              </div>
                            </button>

                            <div className="flex items-center gap-1 shrink-0">
                              {isUpcomingRemindableDate(movie.releaseDateISO) && (
                                <motion.button
                                  type="button"
                                  whileHover={{scale: 1.07, transition: MOVIE_HOVER_SPRING}}
                                  whileTap={{scale: 0.88, transition: MOVIE_PRESS_SPRING}}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onTogglePremiereReminder(movie);
                                  }}
                                  aria-pressed={reminderIds.has(movie.id)}
                                  aria-label={
                                    reminderIds.has(movie.id)
                                      ? t.showtimes.remindMeActive
                                      : t.showtimes.remindMeBtn
                                  }
                                  title={
                                    reminderIds.has(movie.id)
                                      ? t.showtimes.remindMeActive
                                      : t.showtimes.remindMeBtn
                                  }
                                  className="w-11 h-11 rounded-xl flex items-center justify-center text-[#52525B] dark:text-[#A1A1AA] hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
                                >
                                  {reminderIds.has(movie.id) ? (
                                    <BellRing className="w-4 h-4 text-[#C81E2B] dark:text-[#FF7A85]" />
                                  ) : (
                                    <Bell className="w-4 h-4" />
                                  )}
                                </motion.button>
                              )}
                              <motion.button
                                type="button"
                                whileHover={{scale: 1.07, transition: MOVIE_HOVER_SPRING}}
                                whileTap={{scale: 0.88, transition: MOVIE_PRESS_SPRING}}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onToggleWatchlist(movie);
                                }}
                                aria-label={
                                  isSaved ? t.showtimes.watchlistRemove : t.showtimes.watchlistAdd
                                }
                                title={
                                  isSaved ? t.showtimes.watchlistRemove : t.showtimes.watchlistAdd
                                }
                                className="w-11 h-11 rounded-xl flex items-center justify-center text-[#52525B] dark:text-[#A1A1AA] hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
                              >
                                <Bookmark
                                  className={`w-4 h-4 transition-colors ${
                                    isSaved
                                      ? 'fill-[#C81E2B] text-[#C81E2B] dark:fill-[#FF7A85] dark:text-[#FF7A85]'
                                      : ''
                                  }`}
                                />
                              </motion.button>
                              {movie.hasTrailer && (
                                <motion.button
                                  type="button"
                                  whileHover={{scale: 1.04, transition: MOVIE_HOVER_SPRING}}
                                  whileTap={{scale: 0.95, transition: MOVIE_PRESS_SPRING}}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openLiveMovie(movie, true);
                                  }}
                                  aria-label={`${t.showtimes.playTrailerNow}: ${movie.title}`}
                                  title={t.showtimes.playTrailerNow}
                                  className="min-h-[44px] min-w-[44px] px-3 rounded-xl bg-[#C81E2B] hover:bg-[#B01824] text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer"
                                >
                                  <Play className="w-3.5 h-3.5 fill-current shrink-0" />
                                  <span className="hidden sm:inline">
                                    {t.showtimes.trailerAvailableLabel}
                                  </span>
                                </motion.button>
                              )}
                            </div>
                          </motion.article>
                        );
                      })}
                    </AnimatePresence>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-3.5">
                    <AnimatePresence mode="popLayout" initial={false}>
                      {paginatedMovies.map((movie, idx) => {
                        const isSaved = watchlistIds.has(movie.id);
                        const isRemindable = isUpcomingRemindableDate(movie.releaseDateISO);
                        const isReminded = reminderIds.has(movie.id);
                        const isExpired = movieTab === 'watchlist' && isWatchlistMovieExpired(movie);
                        const premiereCountdown = movie.releaseDateISO
                          ? formatPremiereCountdown(movie.releaseDateISO, lang)
                          : null;
                        const lbMatch = findLetterboxdMatch(
                          letterboxdEntries,
                          movie.title,
                          movie.originalTitle,
                        );
                        return (
                          <motion.article
                            key={movie.id}
                            layout="position"
                            initial={{opacity: 0, y: 12, scale: 0.97}}
                            animate={{opacity: 1, y: 0, scale: 1}}
                            exit={{opacity: 0, scale: 0.95, transition: {duration: 0.12}}}
                            transition={{
                              ...MOVIE_CARD_SPRING,
                              delay: Math.min(idx * 0.025, 0.2),
                            }}
                            whileHover={{y: -4, transition: MOVIE_HOVER_SPRING}}
                            className="group relative rounded-2xl glass-panel glass-panel-interactive p-2.5 sm:p-3 flex flex-col gap-2"
                          >
                            <button
                              type="button"
                              onClick={() => openLiveMovie(movie, false)}
                              aria-label={movie.title}
                              className="block w-full text-left rounded-xl overflow-hidden cursor-pointer focus-visible:outline-2 focus-visible:outline-[#C81E2B]"
                            >
                              <MoviePoster
                                src={movie.posterUrl || ''}
                                title={movie.title}
                                className="w-full transition-transform duration-300 ease-out group-hover:scale-[1.035]"
                              />
                            </button>

                            <button
                              type="button"
                              onClick={() => openLiveMovie(movie, false)}
                              className="space-y-1 min-w-0 text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-[#C81E2B] rounded px-0.5"
                            >
                              <h3 className="text-sm font-semibold text-[#141417] dark:text-[#F5F5F7] group-hover:text-[#C81E2B] dark:group-hover:text-[#FF7A85] line-clamp-2 leading-snug transition-colors">
                                {movie.title}
                              </h3>
                              <p className="text-[11px] text-[#52525B] dark:text-[#A1A1AA] flex items-center flex-wrap gap-x-1.5 gap-y-0.5 tabular-nums">
                                {typeof movie.imdbRating === 'number' && movie.imdbRating > 0 && (
                                  <>
                                    <span
                                      aria-label={`IMDb ${movie.imdbRating.toFixed(1)} / 10`}
                                      className="inline-flex items-center gap-0.5 font-mono font-semibold text-[#141417] dark:text-[#F5F5F7]"
                                    >
                                      <Star className="w-3 h-3 fill-[#F5C518] text-[#F5C518] shrink-0" />
                                      <span>{movie.imdbRating.toFixed(1)}</span>
                                    </span>
                                    <span aria-hidden="true">·</span>
                                  </>
                                )}
                                <span className="truncate">{movie.genre}</span>
                                {movie.screeningFormat && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="font-mono text-[#27272A] dark:text-[#D4D4D8]">
                                      {movie.screeningFormat}
                                    </span>
                                  </>
                                )}
                                {movie.releaseDateISO ? (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span>{formatPremiereDate(movie.releaseDateISO, lang)}</span>
                                  </>
                                ) : movie.runtimeMinutes ? (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span>{formatRuntime(movie.runtimeMinutes, lang)}</span>
                                  </>
                                ) : movie.releaseYear ? (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span>{movie.releaseYear}</span>
                                  </>
                                ) : null}
                              </p>
                              {isExpired ? (
                                <p className="text-[11px] font-medium text-amber-700 dark:text-amber-400 truncate">
                                  {t.showtimes.noLongerScreening}
                                </p>
                              ) : premiereCountdown ? (
                                <p className="text-[11px] font-medium text-[#C81E2B] dark:text-[#FF7A85] truncate tabular-nums">
                                  {premiereCountdown}
                                </p>
                              ) : lbMatch ? (
                                <p className="text-[11px] font-medium text-[#52525B] dark:text-[#D4D4D8] inline-flex items-center gap-1 tabular-nums">
                                  <Check className="w-3 h-3 text-[#C81E2B] dark:text-[#FF7A85] shrink-0" />
                                  <span>
                                    Letterboxd{lbMatch.rating ? ` ★${lbMatch.rating}` : ''}
                                  </span>
                                </p>
                              ) : null}
                            </button>

                            <div className="mt-auto pt-1.5 border-t border-black/[0.06] dark:border-white/[0.06] flex items-center justify-between gap-1">
                              <div className="flex items-center gap-0.5">
                                <motion.button
                                  type="button"
                                  whileTap={{scale: 0.88, transition: MOVIE_PRESS_SPRING}}
                                  onClick={() => onToggleWatchlist(movie)}
                                  aria-pressed={isSaved}
                                  aria-label={
                                    isSaved ? t.showtimes.watchlistRemove : t.showtimes.watchlistAdd
                                  }
                                  title={
                                    isSaved ? t.showtimes.watchlistRemove : t.showtimes.watchlistAdd
                                  }
                                  className={`w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
                                    isSaved
                                      ? 'text-[#C81E2B] dark:text-[#FF7A85] bg-[#C81E2B]/10'
                                      : 'text-[#52525B] dark:text-[#A1A1AA] hover:bg-black/5 dark:hover:bg-white/10'
                                  }`}
                                >
                                  <Bookmark
                                    className={`w-4 h-4 ${isSaved ? 'fill-current' : ''}`}
                                  />
                                </motion.button>

                                {isRemindable && (
                                  <motion.button
                                    type="button"
                                    whileTap={{scale: 0.88, transition: MOVIE_PRESS_SPRING}}
                                    onClick={() => onTogglePremiereReminder(movie)}
                                    aria-pressed={isReminded}
                                    aria-label={
                                      isReminded
                                        ? t.showtimes.remindMeActive
                                        : t.showtimes.remindMeBtn
                                    }
                                    title={
                                      isReminded
                                        ? t.showtimes.remindMeActive
                                        : t.showtimes.remindMeBtn
                                    }
                                    className={`w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
                                      isReminded
                                        ? 'text-[#C81E2B] dark:text-[#FF7A85] bg-[#C81E2B]/10'
                                        : 'text-[#52525B] dark:text-[#A1A1AA] hover:bg-black/5 dark:hover:bg-white/10'
                                    }`}
                                  >
                                    {isReminded ? (
                                      <BellRing className="w-4 h-4" />
                                    ) : (
                                      <Bell className="w-4 h-4" />
                                    )}
                                  </motion.button>
                                )}
                              </div>

                              {movie.hasTrailer && (
                                <motion.button
                                  type="button"
                                  whileTap={{scale: 0.92, transition: MOVIE_PRESS_SPRING}}
                                  onClick={() => openLiveMovie(movie, true)}
                                  aria-label={`${t.showtimes.playTrailerNow}: ${movie.title}`}
                                  title={t.showtimes.playTrailerNow}
                                  className="min-h-[44px] min-w-[44px] px-2.5 rounded-xl bg-[#C81E2B]/10 hover:bg-[#C81E2B] text-[#C81E2B] dark:text-[#FF7A85] hover:text-white text-xs font-medium inline-flex items-center justify-center gap-1 transition-colors cursor-pointer"
                                >
                                  <Play className="w-3.5 h-3.5 fill-current shrink-0" />
                                  <span className="hidden sm:inline">
                                    {t.showtimes.trailerAvailableLabel}
                                  </span>
                                </motion.button>
                              )}
                            </div>
                          </motion.article>
                        );
                      })}
                    </AnimatePresence>
                  </div>
                )}

                {!activeTabLoading &&
                  !activeTabError &&
                  filteredLiveMovies.length > paginatedMovies.length && (
                    <div className="pt-2 flex flex-col sm:flex-row items-center justify-between gap-2.5">
                      <p className="text-xs text-[#71717A] dark:text-[#A1A1AA] tabular-nums">
                        {t.showtimes.showingCountOfTotal
                          .replace('{shown}', String(paginatedMovies.length))
                          .replace('{total}', String(filteredLiveMovies.length))}
                      </p>
                      <div className="flex items-center gap-2 w-full sm:w-auto">
                        <button
                          type="button"
                          onClick={() => setVisibleCount((c) => c + CATALOG_PAGE_SIZE)}
                          className="flex-1 sm:flex-initial min-h-[44px] px-4 rounded-xl btn-spatial-primary text-xs font-medium cursor-pointer"
                        >
                          {t.showtimes.loadMoreMoviesBtn}
                        </button>
                        <button
                          type="button"
                          onClick={() => setVisibleCount(filteredLiveMovies.length)}
                          className="flex-1 sm:flex-initial min-h-[44px] px-4 rounded-xl glass-control hover:border-[#C81E2B]/55 text-xs font-medium text-[#141417] dark:text-[#F5F5F7] tabular-nums transition-colors cursor-pointer"
                        >
                          {t.showtimes.showAllMoviesBtn} ({filteredLiveMovies.length})
                        </button>
                      </div>
                    </div>
                  )}
              </section>

              <section className="space-y-3">
                {visibleTheaters.length === 0 ? (
                  <div className="rounded-2xl glass-panel p-8 text-center space-y-3">
                    <p className="text-base font-semibold text-[#141417] dark:text-[#F5F5F7]">
                      {t.showtimes.noResultsTitle}
                    </p>
                    <p className="text-sm text-[#52525B] dark:text-[#A1A1AA] max-w-md mx-auto">
                      {t.showtimes.noResultsBody}
                    </p>
                    <button
                      type="button"
                      onClick={resetAllFilters}
                      className="min-h-[44px] px-5 rounded-xl btn-spatial-primary text-sm font-medium cursor-pointer"
                    >
                      {t.showtimes.resetFilters}
                    </button>
                  </div>
                ) : (
                  <div className="rounded-2xl glass-panel divide-y divide-black/[0.06] dark:divide-white/[0.07] overflow-hidden">
                    {visibleTheaters.map((theater) => {
                      const isFav = favoriteTheaterIds.includes(theater.id);
                      return (
                        <article key={theater.id} className="p-5 space-y-4">
                          <div className="flex items-start justify-between gap-3">
                            <div className="space-y-1 min-w-0">
                              <h2 className="text-base sm:text-lg font-bold text-[#141417] dark:text-[#F5F5F7]">
                                {theater.name}
                              </h2>
                              <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] flex items-center gap-1.5">
                                <MapPin className="w-3.5 h-3.5 text-[#C81E2B] shrink-0" />
                                <span>{theater.address}</span>
                              </p>
                              <p className="text-xs text-[#27272A] dark:text-[#D4D4D8] tabular-nums pt-0.5">
                                {theater.screensCount} {t.theaters.screensSuffix} ·{' '}
                                {theater.formats.join(' · ')}
                              </p>
                              <p className="text-xs text-[#71717A]">
                                {theater.accessibility[lang]}
                              </p>
                            </div>

                            <button
                              type="button"
                              onClick={() => onToggleFavorite(theater.id)}
                              aria-label={isFav ? t.theaters.unpinFavorite : t.theaters.pinFavorite}
                              className="w-11 h-11 shrink-0 rounded-xl flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
                            >
                              <Star
                                className={`w-5 h-5 ${
                                  isFav
                                    ? 'fill-amber-400 text-amber-400'
                                    : 'text-[#71717A] hover:text-[#141417] dark:hover:text-white'
                                }`}
                              />
                            </button>
                          </div>

                          <div className="flex flex-col sm:flex-row gap-2.5">
                            <motion.button
                              type="button"
                              whileTap={{scale: 0.97, transition: MOVIE_PRESS_SPRING}}
                              onClick={() =>
                                onStartCheckout({
                                  movieTitle: theater.name,
                                  theaterId: theater.id,
                                  format: theater.formats[0] || 'Standard',
                                  officialUrl: theater.officialUrl,
                                })
                              }
                              className="flex-1 min-h-[44px] px-4 rounded-xl btn-spatial-primary text-sm font-medium inline-flex items-center justify-center gap-2 cursor-pointer"
                            >
                              <span>{t.showtimes.selectSeatsAndBook}</span>
                              <Ticket className="w-4 h-4 shrink-0" />
                            </motion.button>

                            <button
                              type="button"
                              onClick={() =>
                                onSaveTicketFromScreening({
                                  theaterName: theater.name,
                                  cityLabel: theater.cityName[lang],
                                })
                              }
                              className="min-h-[44px] px-4 rounded-xl glass-control text-sm font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                            >
                              <Ticket className="w-4 h-4 text-[#C81E2B] shrink-0" />
                              <span>{t.showtimes.saveTicketForTheater}</span>
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>

              <div className="rounded-2xl glass-panel p-5 space-y-3">
                <h2 className="text-sm font-semibold text-[#141417] dark:text-[#F5F5F7]">
                  {t.showtimes.officialLinksHeading}
                </h2>
                <p className="text-xs leading-relaxed text-[#52525B] dark:text-[#A1A1AA]">
                  {t.showtimes.liveHubNote}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                  <a
                    href={OFFICIAL_LINKS.movies}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) =>
                      handleFilmstadenLinkClick(
                        e,
                        OFFICIAL_LINKS.movies,
                        t.showtimes.openAllMoviesOfficial,
                        lang,
                      )
                    }
                    className="min-h-[44px] px-3.5 rounded-xl glass-control text-xs font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center justify-between gap-2 transition-colors"
                  >
                    <span>{t.showtimes.openAllMoviesOfficial}</span>
                    <ExternalLink className="w-3.5 h-3.5 text-[#71717A] shrink-0" />
                  </a>
                  <a
                    href={OFFICIAL_LINKS.showtimes}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) =>
                      handleFilmstadenLinkClick(
                        e,
                        OFFICIAL_LINKS.showtimes,
                        t.showtimes.openAllShowtimesOfficial,
                        lang,
                      )
                    }
                    className="min-h-[44px] px-3.5 rounded-xl glass-control text-xs font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center justify-between gap-2 transition-colors"
                  >
                    <span>{t.showtimes.openAllShowtimesOfficial}</span>
                    <ExternalLink className="w-3.5 h-3.5 text-[#71717A] shrink-0" />
                  </a>
                  <a
                    href={OFFICIAL_LINKS.theaters}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) =>
                      handleFilmstadenLinkClick(
                        e,
                        OFFICIAL_LINKS.theaters,
                        t.showtimes.openAllTheatersOfficial,
                        lang,
                      )
                    }
                    className="min-h-[44px] px-3.5 rounded-xl glass-control text-xs font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center justify-between gap-2 transition-colors"
                  >
                    <span>{t.showtimes.openAllTheatersOfficial}</span>
                    <ExternalLink className="w-3.5 h-3.5 text-[#71717A] shrink-0" />
                  </a>
                </div>
              </div>
            </>
          )}

          <p className="text-xs text-[#71717A] dark:text-[#8E8E98] px-1">
            {t.showtimes.curatedNotice}
          </p>
        </div>

        <aside className="space-y-4">
          {upcomingTicket ? (
            <motion.div
              whileHover={{y: -2.5, transition: MOVIE_HOVER_SPRING}}
              className="rounded-2xl glass-panel glass-panel-interactive p-5 space-y-4"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-[#141417] dark:text-[#F5F5F7]">
                  {t.showtimes.quickTicketCardTitle}
                </h2>
                <button
                  type="button"
                  onClick={onGoToTickets}
                  className="text-xs font-medium text-[#C81E2B] dark:text-[#FF7A85] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {t.showtimes.quickTicketViewAll}
                </button>
              </div>

              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0 space-y-1.5">
                  <p className="text-base font-semibold text-[#141417] dark:text-[#F5F5F7] truncate">
                    {upcomingTicket.movieTitle}
                  </p>
                  <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
                    {upcomingTicket.theaterName} · {t.tickets.hallLabel} {upcomingTicket.hall} ·{' '}
                    {t.tickets.seatLabel} {upcomingTicket.seat}
                  </p>
                  <p className="text-xs font-mono tabular-nums text-[#52525B] dark:text-[#A1A1AA]">
                    {formatFullDate(upcomingTicket.dateISO, lang)} · {upcomingTicket.time}
                  </p>
                  {sidebarTicketCountdown && (
                    <p
                      className={`text-xs font-mono tabular-nums font-semibold flex items-center gap-1 ${
                        sidebarTicketCountdown.isImminent
                          ? 'text-[#C81E2B] dark:text-[#FF7A85]'
                          : 'text-[#141417] dark:text-[#F5F5F7]'
                      }`}
                    >
                      <Clock className="w-3.5 h-3.5 shrink-0" />
                      <span>{sidebarTicketCountdown.label}</span>
                    </p>
                  )}
                  <div className="pt-0.5 flex items-center gap-1.5 text-xs text-[#52525B] dark:text-[#A1A1AA]">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-[#71717A] dark:text-[#A1A1AA]" />
                    <span>{t.offline.readyLabel}</span>
                  </div>
                </div>

                <motion.button
                  type="button"
                  whileHover={{scale: 1.04, transition: MOVIE_HOVER_SPRING}}
                  whileTap={{scale: 0.96, transition: MOVIE_PRESS_SPRING}}
                  onClick={() => onOpenTicketPass(upcomingTicket)}
                  aria-label={t.showtimes.openTicketPass}
                  className="shrink-0 rounded-xl focus-visible:outline-2 focus-visible:outline-[#C81E2B] cursor-pointer"
                >
                  <QrCodeView
                    payload={upcomingTicket.qrPayload}
                    fallbackImageUrl={upcomingTicket.qrImageDataUrl}
                    size={84}
                    masked={privacyBlurDefault}
                    onReveal={() => onOpenTicketPass(upcomingTicket)}
                    revealLabel={t.tickets.showQr}
                    alt={upcomingTicket.movieTitle}
                  />
                </motion.button>
              </div>

              <motion.button
                type="button"
                whileHover={{y: -1, transition: MOVIE_HOVER_SPRING}}
                whileTap={{scale: 0.98, transition: MOVIE_PRESS_SPRING}}
                onClick={() => onOpenTicketPass(upcomingTicket)}
                className="w-full min-h-[44px] rounded-xl glass-control text-sm font-medium text-[#141417] dark:text-[#F5F5F7] flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Ticket className="w-4 h-4 text-[#C81E2B]" />
                <span>{t.showtimes.openTicketPass}</span>
              </motion.button>
            </motion.div>
          ) : (
            <div className="rounded-2xl glass-panel p-5 space-y-3">
              <div className="flex items-center gap-2 text-[#141417] dark:text-[#F5F5F7]">
                <Ticket className="w-4 h-4 text-[#C81E2B]" />
                <h2 className="text-sm font-semibold">{t.tickets.heading}</h2>
              </div>
              <p className="text-xs leading-relaxed text-[#52525B] dark:text-[#A1A1AA]">
                {t.tickets.subtitle}
              </p>
              <button
                type="button"
                onClick={onGoToTickets}
                className="w-full min-h-[44px] rounded-xl glass-control text-sm font-medium text-[#141417] dark:text-[#F5F5F7] transition-colors cursor-pointer"
              >
                {t.tickets.addTicket}
              </button>
            </div>
          )}

          {favoriteTheatersAll.length > 0 && (
            <div className="rounded-2xl glass-panel p-5 space-y-3">
              <h2 className="text-sm font-semibold text-[#141417] dark:text-[#F5F5F7]">
                {t.theaters.favoritesOnly}
              </h2>
              <div className="divide-y divide-black/[0.06] dark:divide-white/[0.06]">
                {favoriteTheatersAll.map((th) => {
                  const isSelected = selectedTheaterId === th.id && selectedCity === th.cityId;
                  return (
                    <button
                      key={th.id}
                      type="button"
                      onClick={() => {
                        onSelectCity(th.cityId);
                        onSelectTheater(th.id);
                      }}
                      className="w-full min-h-[48px] py-2 flex items-center justify-between gap-2 text-left group cursor-pointer"
                    >
                      <div className="min-w-0">
                        <p
                          className={`text-sm font-medium truncate ${
                            isSelected
                              ? 'text-[#C81E2B] dark:text-[#FF7A85]'
                              : 'text-[#141417] dark:text-[#F5F5F7] group-hover:text-[#C81E2B] dark:group-hover:text-[#FF7A85]'
                          }`}
                        >
                          {th.name}
                        </p>
                        <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
                          {th.cityName[lang]} · {th.screensCount} {t.theaters.screensSuffix}
                        </p>
                      </div>
                      <ChevronRight className="w-4 h-4 text-[#71717A] shrink-0" />
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </aside>
      </div>

      <AnimatePresence>
        {activeLiveMovie && (
          <motion.div
            initial={{opacity: 0}}
            animate={{opacity: 1}}
            exit={{opacity: 0}}
            transition={{duration: 0.16}}
            className="fixed inset-0 z-50 flex items-end md:items-center justify-center glass-backdrop p-0 md:p-4"
            onClick={closeLiveMovie}
          >
            <motion.div
              ref={modalScrollRef}
              role="dialog"
              aria-modal="true"
              aria-label={activeLiveMovie.title}
              initial={{opacity: 0, y: 28, scale: 0.985}}
              animate={{opacity: 1, y: 0, scale: 1}}
              exit={{opacity: 0, y: 40, scale: 0.985}}
              transition={{duration: 0.2, ease: [0.16, 1, 0.3, 1]}}
              drag="y"
              dragControls={modalDragControls}
              dragListener={false}
              dragConstraints={{top: 0, bottom: 0}}
              dragElastic={{top: 0, bottom: 0.9}}
              style={{y: modalDragY}}
              onDragEnd={(_, info) => {
                if (info.offset.y > 90 || info.velocity.y > 420) {
                  closeLiveMovie();
                } else {
                  animate(modalDragY, 0, {type: 'spring', stiffness: 460, damping: 36});
                }
              }}
              onTouchStart={handleModalTouchStart}
              onTouchMove={handleModalTouchMove}
              onTouchEnd={handleModalTouchEnd}
              onTouchCancel={handleModalTouchEnd}
              onClick={(e) => e.stopPropagation()}
              className={`w-full max-h-[88dvh] overflow-y-auto overscroll-contain rounded-t-3xl md:rounded-2xl glass-sheet p-4 sm:p-6 sheet-pb-safe md:pb-6 space-y-4 sm:space-y-5 transition-[max-width] duration-200 ${
                isTheaterMode ? 'md:max-w-5xl' : 'md:max-w-2xl'
              }`}
            >

              <div
                onPointerDown={(e) => modalDragControls.start(e)}
                aria-hidden="true"
                className="-mt-2 -mx-2 px-2 py-2.5 flex items-center justify-center cursor-grab active:cursor-grabbing touch-none select-none"
              >
                <span className="w-11 h-1.5 rounded-full bg-zinc-300 dark:bg-zinc-600" />
              </div>

              {(() => {
                const resolvedImdbRating =
                  activeFilmDetails?.imdbRating ?? activeLiveMovie.imdbRating ?? null;
                const resolvedImdbVotes =
                  activeFilmDetails?.imdbVotes ?? activeLiveMovie.imdbVotes ?? null;
                const resolvedImdbUrl =
                  activeFilmDetails?.imdbUrl ||
                  (activeLiveMovie.imdbId
                    ? `https://www.imdb.com/title/${encodeURIComponent(activeLiveMovie.imdbId)}/`
                    : null) ||
                  activeImdbLookup?.url ||
                  buildImdbSearchUrl(activeLiveMovie.title);
                const resolvedRuntime =
                  activeLiveMovie.runtimeMinutes || activeFilmDetails?.runtimeMinutes || null;
                const resolvedDirector =
                  activeFilmDetails?.director || activeLiveMovie.director || null;
                const resolvedGenres =
                  activeFilmDetails && activeFilmDetails.genres.length > 0
                    ? activeFilmDetails.genres.join(', ')
                    : activeLiveMovie.genre;
                const resolvedSynopsis =
                  activeLiveMovie.synopsis || activeFilmDetails?.synopsis || '';
                const resolvedCast =
                  activeFilmDetails && activeFilmDetails.cast.length > 0
                    ? activeFilmDetails.cast.join(', ')
                    : activeImdbLookup?.cast || null;
                const resolvedWriters =
                  activeFilmDetails && activeFilmDetails.writers.length > 0
                    ? activeFilmDetails.writers.join(', ')
                    : null;
                const formattedVotes =
                  resolvedImdbVotes
                    ? resolvedImdbVotes >= 1000
                      ? `${(resolvedImdbVotes / 1000).toFixed(
                          resolvedImdbVotes >= 100000 ? 0 : 1,
                        )}k`
                      : String(resolvedImdbVotes)
                    : null;

                return (
                  <>
                    <div className="flex items-start justify-between gap-3">
                      <div
                        onPointerDown={(e) => modalDragControls.start(e)}
                        className="min-w-0 flex-1 space-y-1.5 cursor-grab active:cursor-grabbing touch-none"
                      >
                        <h2 className="text-xl font-bold text-[#141417] dark:text-[#F5F5F7] text-balance">
                          {activeLiveMovie.title}
                        </h2>
                        <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] flex items-center flex-wrap gap-x-1.5 gap-y-1">
                          {activeFilmDetails?.ageRating && (
                            <>
                              <span className="font-mono font-semibold text-[#27272A] dark:text-[#D4D4D8]">
                                {activeFilmDetails.ageRating}
                              </span>
                              <span aria-hidden="true">·</span>
                            </>
                          )}
                          <span>{resolvedGenres}</span>
                          {resolvedRuntime && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">
                                {formatRuntime(resolvedRuntime, lang)}
                              </span>
                            </>
                          )}
                          {activeLiveMovie.releaseDateISO ? (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="tabular-nums font-medium text-[#141417] dark:text-[#F5F5F7]">
                                {t.showtimes.premiereDateLabel}:{' '}
                                {formatPremiereDate(activeLiveMovie.releaseDateISO, lang)}
                              </span>
                              {formatPremiereCountdown(activeLiveMovie.releaseDateISO, lang) && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="tabular-nums font-medium text-[#C81E2B] dark:text-[#FF7A85]">
                                    {formatPremiereCountdown(activeLiveMovie.releaseDateISO, lang)}
                                  </span>
                                </>
                              )}
                            </>
                          ) : activeLiveMovie.releaseYear ? (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">
                                {activeLiveMovie.releaseYear}
                              </span>
                            </>
                          ) : null}
                          {isWatchlistMovieExpired(activeLiveMovie) && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-amber-700 dark:text-amber-400 font-medium">
                                {t.showtimes.noLongerScreening}
                              </span>
                            </>
                          )}
                          {activeLiveLetterboxd && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-[#27272A] dark:text-[#D4D4D8] font-medium tabular-nums">
                                {t.settings.letterboxdLoggedLabel}
                                {activeLiveLetterboxd.rating
                                  ? ` ★${activeLiveLetterboxd.rating}`
                                  : ''}
                              </span>
                            </>
                          )}
                        </p>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {isUpcomingRemindableDate(activeLiveMovie.releaseDateISO) && (
                          <motion.button
                            type="button"
                            whileTap={{scale: 0.9}}
                            onClick={() => onTogglePremiereReminder(activeLiveMovie)}
                            aria-pressed={reminderIds.has(activeLiveMovie.id)}
                            aria-label={
                              reminderIds.has(activeLiveMovie.id)
                                ? t.showtimes.remindMeActive
                                : t.showtimes.remindMeBtn
                            }
                            title={
                              reminderIds.has(activeLiveMovie.id)
                                ? t.showtimes.remindMeActive
                                : t.showtimes.remindMeBtn
                            }
                            className="w-11 h-11 rounded-xl flex items-center justify-center text-[#52525B] dark:text-[#A1A1AA] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                          >
                            {reminderIds.has(activeLiveMovie.id) ? (
                              <BellRing className="w-5 h-5 text-[#C81E2B] dark:text-[#FF7A85]" />
                            ) : (
                              <Bell className="w-5 h-5" />
                            )}
                          </motion.button>
                        )}
                        <motion.button
                          type="button"
                          whileTap={{scale: 0.9}}
                          onClick={() => onToggleWatchlist(activeLiveMovie)}
                          aria-label={
                            watchlistIds.has(activeLiveMovie.id)
                              ? t.showtimes.watchlistRemove
                              : t.showtimes.watchlistAdd
                          }
                          title={
                            watchlistIds.has(activeLiveMovie.id)
                              ? t.showtimes.watchlistRemove
                              : t.showtimes.watchlistAdd
                          }
                          className="w-11 h-11 rounded-xl flex items-center justify-center text-[#52525B] dark:text-[#A1A1AA] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                        >
                          <Bookmark
                            className={`w-5 h-5 ${
                              watchlistIds.has(activeLiveMovie.id)
                                ? 'fill-[#C81E2B] text-[#C81E2B] dark:fill-[#FF7A85] dark:text-[#FF7A85]'
                                : ''
                            }`}
                          />
                        </motion.button>
                        <button
                          type="button"
                          onClick={closeLiveMovie}
                          aria-label={t.settings.closeBtn}
                          className="w-11 h-11 rounded-xl flex items-center justify-center text-[#71717A] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                        >
                          <X className="w-5 h-5" />
                        </button>
                      </div>
                    </div>

                    {activeLiveMovie.hasTrailer ? (
                      <>
                        <TrailerPlayer
                          movieTitle={activeLiveMovie.title}
                          posterUrl={activeLiveMovie.posterUrl}
                          youtubeKey={activeLiveMovie.youtubeKey}
                          previewVideoUrl={activeLiveMovie.previewVideoUrl}
                          trailerMode={trailerMode}
                          trailerMuted={trailerMuted}
                          autoStartOnOpen={autoStartTrailer}
                          isOnline={isOnline}
                          t={t}
                          onChangeMode={onChangeTrailerMode}
                          onToggleMuted={onToggleTrailerMuted}
                          queueIndex={activeQueueIndex}
                          queueTotal={trailerQueue.length}
                          prevTitle={
                            trailerQueue.length > 1
                              ? trailerQueue[
                                  ((activeQueueIndex >= 0 ? activeQueueIndex : 0) -
                                    1 +
                                    trailerQueue.length) %
                                    trailerQueue.length
                                ]?.title
                              : undefined
                          }
                          nextTitle={
                            trailerQueue.length > 1
                              ? trailerQueue[
                                  ((activeQueueIndex >= 0 ? activeQueueIndex : 0) + 1) %
                                    trailerQueue.length
                                ]?.title
                              : undefined
                          }
                          onPrevTrailer={
                            trailerQueue.length > 1 ? () => handleStepTrailer(-1) : undefined
                          }
                          onNextTrailer={
                            trailerQueue.length > 1 ? () => handleStepTrailer(1) : undefined
                          }
                          isTheaterMode={isTheaterMode}
                          onToggleTheaterMode={() => setIsTheaterMode((v) => !v)}
                        />
                        <p className="hidden md:block text-[11px] text-[#71717A] dark:text-[#8E8E98]">
                          {t.showtimes.shortcutsHint}
                        </p>
                      </>
                    ) : (
                      <a
                        href={activeLiveMovie.officialSearchUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) =>
                          handleFilmstadenLinkClick(
                            e,
                            activeLiveMovie.officialSearchUrl,
                            activeLiveMovie.title,
                            lang,
                          )
                        }
                        className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] border border-black/[0.08] dark:border-white/[0.08] hover:border-[#C81E2B] text-xs font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center justify-between gap-2 transition-colors"
                      >
                        <span className="inline-flex items-center gap-2 min-w-0">
                          <Play className="w-3.5 h-3.5 text-[#C81E2B] shrink-0" />
                          <span className="truncate">{t.showtimes.officialTrailerOnFilmstaden}</span>
                        </span>
                        <ExternalLink className="w-3.5 h-3.5 text-[#71717A] shrink-0" />
                      </a>
                    )}

                    <div className="flex items-start gap-3.5 sm:gap-4">
                      {activeLiveMovie.posterUrl && (
                        <div className="relative w-20 sm:w-24 shrink-0">
                          <MoviePoster
                            src={activeLiveMovie.posterUrl}
                            title={activeLiveMovie.title}
                            className="w-full"
                          />
                        </div>
                      )}
                      <div className="min-w-0 flex-1 space-y-2.5">
                        {typeof resolvedImdbRating === 'number' && resolvedImdbRating > 0 && (
                          <div className="flex items-center flex-wrap gap-x-2 gap-y-1 text-xs">
                            <a
                              href={resolvedImdbUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 font-mono tabular-nums text-[#141417] dark:text-[#F5F5F7] hover:text-[#C81E2B] dark:hover:text-[#FF7A85] transition-colors"
                            >
                              <Star className="w-4 h-4 fill-[#F5C518] text-[#F5C518] shrink-0" />
                              <span className="text-sm font-bold">
                                {resolvedImdbRating.toFixed(1)}
                              </span>
                              <span className="text-[#71717A]">/ 10</span>
                            </a>
                            <span aria-hidden="true" className="text-[#71717A]">
                              ·
                            </span>
                            <span className="font-semibold text-[#27272A] dark:text-[#D4D4D8]">
                              {t.showtimes.imdbRatingLabel}
                            </span>
                            {formattedVotes && (
                              <>
                                <span aria-hidden="true" className="text-[#71717A]">
                                  ·
                                </span>
                                <span className="font-mono tabular-nums text-[#71717A]">
                                  {formattedVotes}
                                </span>
                              </>
                            )}
                          </div>
                        )}

                        {resolvedSynopsis && (
                          <p className="text-sm leading-relaxed text-[#27272A] dark:text-[#D4D4D8]">
                            {resolvedSynopsis}
                          </p>
                        )}

                        {filmDetailsLoading && !resolvedCast && !resolvedImdbRating && (
                          <p className="text-xs text-[#71717A] inline-flex items-center gap-1.5">
                            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                            <span>{t.showtimes.loadingDetails}</span>
                          </p>
                        )}

                        {(resolvedDirector || resolvedWriters || resolvedCast) && (
                          <dl className="space-y-1 text-xs text-[#52525B] dark:text-[#A1A1AA]">
                            {resolvedDirector && (
                              <div className="flex gap-1.5">
                                <dt className="font-semibold text-[#141417] dark:text-[#F5F5F7] shrink-0">
                                  {t.showtimes.directorLabel}:
                                </dt>
                                <dd className="min-w-0">{resolvedDirector}</dd>
                              </div>
                            )}
                            {resolvedWriters && (
                              <div className="flex gap-1.5">
                                <dt className="font-semibold text-[#141417] dark:text-[#F5F5F7] shrink-0">
                                  {t.showtimes.writersLabel}:
                                </dt>
                                <dd className="min-w-0">{resolvedWriters}</dd>
                              </div>
                            )}
                            {resolvedCast && (
                              <div className="flex gap-1.5">
                                <dt className="font-semibold text-[#141417] dark:text-[#F5F5F7] shrink-0">
                                  {t.showtimes.castLabel}:
                                </dt>
                                <dd className="min-w-0">{resolvedCast}</dd>
                              </div>
                            )}
                          </dl>
                        )}
                      </div>
                    </div>

                    {!activeLiveMovie.isUpcoming && activeLiveMovie.bioSeId && (
                      <div className="space-y-3 pt-3 border-t border-black/[0.08] dark:border-white/[0.09]">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#52525B] dark:text-[#A1A1AA]">
                            {t.showtimes.liveShowtimesHeading} · {conciseScopeLabel}
                          </h3>
                          {activeShowtimes && activeShowtimes.totalSessions > 0 && (
                            <span className="text-xs font-mono tabular-nums text-[#71717A]">
                              {activeShowtimes.totalSessions}{' '}
                              {activeShowtimes.totalSessions === 1
                                ? t.showtimes.sessionCountSingle
                                : t.showtimes.sessionsCount}
                            </span>
                          )}
                        </div>

                        {showtimesLoading ? (
                          <div className="space-y-2.5 py-1">
                            <div className="flex gap-1.5">
                              <div className="h-9 w-20 rounded-xl skeleton-glass" />
                              <div className="h-9 w-20 rounded-xl skeleton-glass" />
                              <div className="h-9 w-20 rounded-xl skeleton-glass" />
                            </div>
                            <div className="rounded-2xl glass-panel p-3.5 space-y-2.5">
                              <div className="h-3.5 w-40 rounded skeleton-glass" />
                              <div className="flex gap-2">
                                <div className="h-11 w-20 rounded-xl skeleton-glass" />
                                <div className="h-11 w-20 rounded-xl skeleton-glass" />
                                <div className="h-11 w-20 rounded-xl skeleton-glass" />
                              </div>
                            </div>
                          </div>
                        ) : activeShowtimes && activeShowtimes.cinemas.length > 0 ? (
                          <div className="space-y-3">
                            {activeShowtimes.dates.length > 1 && (
                              <div className="flex items-center gap-1 p-1 rounded-2xl glass-track overflow-x-auto no-scrollbar">
                                {activeShowtimes.dates.slice(0, 7).map((dateISO) => {
                                  const active =
                                    (selectedShowtimeDate || activeShowtimes.dates[0]) === dateISO;
                                  return (
                                    <button
                                      key={dateISO}
                                      type="button"
                                      onClick={() => {
                                        setSelectedShowtimeDate(dateISO);
                                        setSelectedShowtimeFormat('ALL');
                                      }}
                                      className={`relative min-h-[38px] px-3 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 tabular-nums transition-colors cursor-pointer ${
                                        active
                                          ? 'text-white'
                                          : 'text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7]'
                                      }`}
                                    >
                                      {active && (
                                        <motion.span
                                          layoutId="live-showtime-date"
                                          transition={{type: 'spring', stiffness: 460, damping: 34}}
                                          className="absolute inset-0 rounded-xl bg-[#C81E2B] shadow-[0_6px_16px_-6px_rgba(200,30,43,0.75)]"
                                        />
                                      )}
                                      <span className="relative z-10">
                                        {formatPremiereDate(dateISO, lang)}
                                      </span>
                                    </button>
                                  );
                                })}
                              </div>
                            )}

                            {(() => {
                              const activeDate = selectedShowtimeDate || activeShowtimes.dates[0];
                              const dayCinemas = activeShowtimes.cinemas
                                .map((cinema) => ({
                                  ...cinema,
                                  sessions: cinema.sessions.filter((s) => s.dateISO === activeDate),
                                }))
                                .filter((cinema) => cinema.sessions.length > 0);

                              const dayFormats = Array.from(
                                new Set(
                                  dayCinemas.flatMap((cinema) =>
                                    cinema.sessions.flatMap((s) => {
                                      const tags: string[] = [];
                                      if (s.format) tags.push(s.format);
                                      if (s.isAtmos) tags.push('Atmos');
                                      return tags;
                                    }),
                                  ),
                                ),
                              );

                              const matchingCinemas =
                                selectedShowtimeFormat === 'ALL'
                                  ? dayCinemas
                                  : dayCinemas
                                      .map((cinema) => ({
                                        ...cinema,
                                        sessions: cinema.sessions.filter(
                                          (s) =>
                                            s.format === selectedShowtimeFormat ||
                                            (selectedShowtimeFormat === 'Atmos' && s.isAtmos),
                                        ),
                                      }))
                                      .filter((cinema) => cinema.sessions.length > 0);

                              const visibleCinemas = showAllShowtimeCinemas
                                ? matchingCinemas
                                : matchingCinemas.slice(0, 6);

                              return (
                                <div className="space-y-2.5">
                                  {dayFormats.length > 1 && (
                                    <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                                      <button
                                        type="button"
                                        onClick={() => setSelectedShowtimeFormat('ALL')}
                                        className={`min-h-[34px] px-2.5 rounded-lg text-[11px] font-medium whitespace-nowrap shrink-0 border transition-colors cursor-pointer ${
                                          selectedShowtimeFormat === 'ALL'
                                            ? 'bg-[#141417] text-white border-[#141417] dark:bg-[#F5F5F7] dark:text-[#111113] dark:border-[#F5F5F7]'
                                            : 'glass-control text-[#52525B] dark:text-[#A1A1AA]'
                                        }`}
                                      >
                                        {t.showtimes.allFormats}
                                      </button>
                                      {dayFormats.map((fmt) => {
                                        const active = selectedShowtimeFormat === fmt;
                                        return (
                                          <button
                                            key={fmt}
                                            type="button"
                                            onClick={() =>
                                              setSelectedShowtimeFormat(active ? 'ALL' : fmt)
                                            }
                                            className={`min-h-[34px] px-2.5 rounded-lg text-[11px] font-medium whitespace-nowrap shrink-0 border transition-colors cursor-pointer ${
                                              active
                                                ? 'bg-[#C81E2B]/14 border-[#C81E2B] text-[#B71C1C] dark:text-[#FF7A85]'
                                                : 'glass-control text-[#52525B] dark:text-[#A1A1AA]'
                                            }`}
                                          >
                                            {fmt}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  )}

                                  <AnimatePresence mode="wait">
                                    <motion.div
                                      key={`${activeDate}-${selectedShowtimeFormat}`}
                                      initial={{opacity: 0, y: 6}}
                                      animate={{opacity: 1, y: 0}}
                                      exit={{opacity: 0, y: -4}}
                                      transition={{duration: 0.16, ease: [0.16, 1, 0.3, 1]}}
                                      className="space-y-2.5"
                                    >
                                      {matchingCinemas.length === 0 ? (
                                        <p className="text-xs text-[#71717A] py-2">
                                          {t.showtimes.noLiveShowtimes}
                                        </p>
                                      ) : (
                                        <div className="rounded-2xl glass-panel divide-y divide-black/[0.06] dark:divide-white/[0.07] overflow-hidden">
                                          {visibleCinemas.map((cinema) => (
                                            <div key={cinema.cinemaId} className="p-3.5 space-y-2.5">
                                              <div className="flex items-baseline justify-between gap-2">
                                                <p className="text-xs font-semibold text-[#141417] dark:text-[#F5F5F7] truncate">
                                                  {cinema.cinemaName}
                                                </p>
                                                <span className="text-[11px] font-mono tabular-nums text-[#71717A] shrink-0">
                                                  {[
                                                    cinema.address,
                                                    typeof cinema.distanceKm === 'number'
                                                      ? `${cinema.distanceKm} km`
                                                      : null,
                                                  ]
                                                    .filter(Boolean)
                                                    .join(' · ')}
                                                </span>
                                              </div>
                                              <div className="flex flex-wrap gap-1.5">
                                                {cinema.sessions.map((session) => (
                                                  <a
                                                    key={session.id}
                                                    href={
                                                      session.bookingUrl ||
                                                      activeLiveMovie.officialSearchUrl
                                                    }
                                                    target="_blank"
                                                    rel="noopener noreferrer"
                                                    onClick={(e) => {
                                                      if (
                                                        !session.bookingUrl ||
                                                        session.bookingUrl.includes('filmstaden.se')
                                                      ) {
                                                        handleFilmstadenLinkClick(
                                                          e,
                                                          session.bookingUrl ||
                                                            activeLiveMovie.officialSearchUrl,
                                                          `${activeLiveMovie.title} ${session.time}`,
                                                          lang,
                                                        );
                                                      }
                                                    }}
                                                    aria-label={`${t.showtimes.bookSessionAria} ${session.time} ${cinema.cinemaName}`}
                                                    className="min-h-[44px] min-w-[74px] px-3 py-1.5 rounded-xl glass-control hover:border-[#C81E2B] dark:hover:border-[#FF7A85]/75 hover:-translate-y-0.5 transition-[transform,border-color,background-color] duration-150 flex flex-col justify-center"
                                                  >
                                                    <span className="font-mono tabular-nums text-xs font-semibold text-[#141417] dark:text-[#F5F5F7]">
                                                      {session.time}
                                                    </span>
                                                    {(session.format || session.isAtmos) && (
                                                      <span className="text-[10px] text-[#71717A] leading-tight">
                                                        {[
                                                          session.format,
                                                          session.isAtmos ? 'Atmos' : null,
                                                        ]
                                                          .filter(Boolean)
                                                          .join(' · ')}
                                                      </span>
                                                    )}
                                                  </a>
                                                ))}
                                              </div>
                                            </div>
                                          ))}
                                        </div>
                                      )}

                                      {matchingCinemas.length > 6 && !showAllShowtimeCinemas && (
                                        <button
                                          type="button"
                                          onClick={() => setShowAllShowtimeCinemas(true)}
                                          className="min-h-[44px] w-full rounded-xl glass-control text-xs font-medium text-[#141417] dark:text-[#F5F5F7] hover:text-[#C81E2B] dark:hover:text-[#FF7A85] transition-colors cursor-pointer"
                                        >
                                          {t.showtimes.showAllCinemasBtn} ({matchingCinemas.length})
                                        </button>
                                      )}
                                    </motion.div>
                                  </AnimatePresence>
                                </div>
                              );
                            })()}
                          </div>
                        ) : (
                          <p className="text-xs text-[#71717A]">{t.showtimes.noLiveShowtimes}</p>
                        )}
                      </div>
                    )}

                    <div className="flex flex-col sm:flex-row flex-wrap gap-2.5 pt-1">
                      <motion.button
                        type="button"
                        whileTap={{scale: 0.97, transition: MOVIE_PRESS_SPRING}}
                        onClick={() => {
                          const targetMovie = activeLiveMovie;
                          const theater = activeTheater || cityTheaters[0];
                          closeLiveMovie();
                          onStartCheckout({
                            movieTitle: targetMovie.title,
                            posterUrl: targetMovie.posterUrl,
                            theaterId: theater?.id,
                            format: theater?.formats[0] || 'Standard',
                            officialUrl: targetMovie.officialSearchUrl,
                          });
                        }}
                        className="flex-1 min-h-[46px] px-4 rounded-xl btn-spatial-primary text-sm font-medium flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <Ticket className="w-4 h-4 shrink-0" />
                        <span>{t.showtimes.selectSeatsAndBook}</span>
                      </motion.button>

                      {isUpcomingRemindableDate(activeLiveMovie.releaseDateISO) && (
                        <motion.button
                          type="button"
                          whileTap={{scale: 0.96, transition: MOVIE_PRESS_SPRING}}
                          aria-pressed={reminderIds.has(activeLiveMovie.id)}
                          onClick={() => onTogglePremiereReminder(activeLiveMovie)}
                          className={`min-h-[46px] px-4 rounded-xl text-sm font-medium inline-flex items-center justify-center gap-2 border transition-colors cursor-pointer ${
                            reminderIds.has(activeLiveMovie.id)
                              ? 'bg-[#C81E2B]/12 border-[#C81E2B] text-[#B71C1C] dark:text-[#FF7A85]'
                              : 'glass-control text-[#141417] dark:text-[#F5F5F7]'
                          }`}
                        >
                          {reminderIds.has(activeLiveMovie.id) ? (
                            <BellRing className="w-4 h-4 shrink-0" />
                          ) : (
                            <Bell className="w-4 h-4 text-[#C81E2B] shrink-0" />
                          )}
                          <span>
                            {reminderIds.has(activeLiveMovie.id)
                              ? t.showtimes.remindMeActive
                              : t.showtimes.remindMeBtn}
                          </span>
                        </motion.button>
                      )}

                      <a
                        href={
                          activeLiveLetterboxd?.link ||
                          buildLetterboxdFilmSearchUrl(activeLiveMovie.title)
                        }
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[46px] px-4 rounded-xl glass-control text-sm font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center justify-center gap-2 transition-colors"
                      >
                        <span>Letterboxd</span>
                        <ExternalLink className="w-3.5 h-3.5 text-[#71717A] shrink-0" />
                      </a>

                      <a
                        href={
                          activeFilmDetails?.imdbUrl ||
                          activeImdbLookup?.url ||
                          buildImdbSearchUrl(activeLiveMovie.title)
                        }
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[46px] px-4 rounded-xl glass-control text-sm font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center justify-center gap-2 transition-colors"
                      >
                        <span>IMDb</span>
                        <ExternalLink className="w-3.5 h-3.5 text-[#71717A] shrink-0" />
                      </a>

                      <button
                        type="button"
                        onClick={() => {
                          const title = activeLiveMovie.title;
                          const theater = activeTheater || cityTheaters[0];
                          closeLiveMovie();
                          onSaveTicketFromScreening({
                            movieTitle: title,
                            theaterName: theater?.name || '',
                            cityLabel: theater?.cityName[lang] || currentCityLabel,
                          });
                        }}
                        className="min-h-[46px] px-4 rounded-xl glass-control text-sm font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                      >
                        <Ticket className="w-4 h-4 text-[#C81E2B] shrink-0" />
                        <span>{t.showtimes.saveTicketAfterBooking}</span>
                      </button>
                    </div>
                  </>
                );
              })()}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {activeImportedMovie && (
        <div
          className="fixed inset-0 z-50 flex items-end md:items-center justify-center glass-backdrop p-0 md:p-4"
          onClick={() => setActiveImportedMovie(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={activeImportedMovie.title[lang]}
            onClick={(e) => e.stopPropagation()}
            className="w-full md:max-w-xl max-h-[88dvh] overflow-y-auto rounded-t-3xl md:rounded-2xl glass-sheet p-4 sm:p-6 sheet-pb-safe md:pb-6 space-y-4 sm:space-y-5"
          >
            <div className="w-10 h-1.5 rounded-full bg-zinc-300 dark:bg-zinc-700 mx-auto md:hidden" />

            <div className="flex items-start gap-4">
              <div className="w-24 shrink-0">
                <MoviePoster
                  src={activeImportedMovie.posterUrl}
                  title={activeImportedMovie.title[lang]}
                  accentTone={activeImportedMovie.accentTone}
                />
              </div>
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <h2 className="text-xl font-bold text-[#141417] dark:text-[#F5F5F7]">
                    {activeImportedMovie.title[lang]}
                  </h2>
                  <button
                    type="button"
                    onClick={() => setActiveImportedMovie(null)}
                    aria-label={t.settings.closeBtn}
                    className="w-10 h-10 shrink-0 rounded-xl flex items-center justify-center text-[#71717A] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
                <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
                  {activeImportedMovie.genres[lang]} ·{' '}
                  {formatRuntime(activeImportedMovie.runtimeMinutes, lang)} ·{' '}
                  {activeImportedMovie.ageRating[lang]}
                </p>
                <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
                  {t.showtimes.directorLabel}: {activeImportedMovie.director} (
                  {activeImportedMovie.releaseYear})
                </p>
              </div>
            </div>

            <TrailerPlayer
              movieTitle={activeImportedMovie.title[lang]}
              posterUrl={activeImportedMovie.posterUrl}
              youtubeKey={activeImportedMovie.youtubeKey}
              previewVideoUrl={activeImportedMovie.trailerUrl}
              trailerMode={trailerMode}
              trailerMuted={trailerMuted}
              isOnline={isOnline}
              t={t}
              onChangeMode={onChangeTrailerMode}
              onToggleMuted={onToggleTrailerMuted}
            />

            <p className="text-sm leading-relaxed text-[#27272A] dark:text-[#D4D4D8]">
              {activeImportedMovie.synopsis[lang]}
            </p>

            <div className="grid grid-cols-2 gap-3 text-xs border-y border-black/[0.08] dark:border-white/[0.08] py-3.5">
              <div>
                <p className="text-[#71717A]">{t.showtimes.audioLabel}</p>
                <p className="font-medium text-[#141417] dark:text-[#F5F5F7] mt-0.5">
                  {activeImportedMovie.audioLanguage[lang]}
                </p>
              </div>
              <div>
                <p className="text-[#71717A]">{t.showtimes.subtitlesLabel}</p>
                <p className="font-medium text-[#141417] dark:text-[#F5F5F7] mt-0.5">
                  {activeImportedMovie.subtitles[lang]}
                </p>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5">
              <motion.button
                type="button"
                whileTap={{scale: 0.97, transition: MOVIE_PRESS_SPRING}}
                onClick={() => {
                  const targetMovie = activeImportedMovie;
                  const theater = activeTheater || cityTheaters[0];
                  setActiveImportedMovie(null);
                  onStartCheckout({
                    movieTitle: targetMovie.title[lang],
                    posterUrl: targetMovie.posterUrl,
                    theaterId: theater?.id,
                    format: theater?.formats[0] || 'Standard',
                    officialUrl: getOfficialFilmstadenSearchUrl(targetMovie.officialSearchQuery),
                  });
                }}
                className="flex-1 min-h-[46px] px-4 rounded-xl bg-[#C81E2B] hover:bg-[#B01824] text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Ticket className="w-4 h-4 shrink-0" />
                <span>{t.showtimes.selectSeatsAndBook}</span>
              </motion.button>
              <button
                type="button"
                onClick={() => setActiveImportedMovie(null)}
                className="min-h-[46px] px-5 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] text-sm font-medium text-[#141417] dark:text-[#F5F5F7] hover:bg-black/[0.07] dark:hover:bg-white/[0.09] transition-colors cursor-pointer"
              >
                {t.settings.closeBtn}
              </button>
            </div>
          </div>
        </div>
      )}

      {activeScreening && (
        <div
          className="fixed inset-0 z-50 flex items-end md:items-center justify-center glass-backdrop p-0 md:p-4"
          onClick={() => setActiveScreening(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t.showtimes.screeningSheetTitle}
            onClick={(e) => e.stopPropagation()}
            className="w-full md:max-w-md max-h-[88dvh] overflow-y-auto rounded-t-3xl md:rounded-2xl glass-sheet p-4 sm:p-6 sheet-pb-safe md:pb-6 space-y-4 sm:space-y-5"
          >
            <div className="w-10 h-1.5 rounded-full bg-zinc-300 dark:bg-zinc-700 mx-auto md:hidden" />

            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-[#C81E2B] dark:text-[#FF7A85]">
                  {activeScreening.screening.format}
                </p>
                <h2 className="text-lg font-bold text-[#141417] dark:text-[#F5F5F7] mt-0.5">
                  {activeScreening.movie.title[lang]}
                </h2>
                <p className="text-sm text-[#52525B] dark:text-[#A1A1AA] mt-0.5">
                  {activeScreening.theater.name}, {activeScreening.theater.cityName[lang]}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveScreening(null)}
                aria-label={t.settings.closeBtn}
                className="w-10 h-10 shrink-0 rounded-xl flex items-center justify-center text-[#71717A] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 py-3 border-y border-black/[0.08] dark:border-white/[0.08] text-xs">
              <div>
                <p className="text-[#71717A]">{t.tickets.dateLabel}</p>
                <p className="font-medium text-[#141417] dark:text-[#F5F5F7] mt-0.5">
                  {formatShortDayLabel(activeScreening.screening.dayOffset, lang).top}
                </p>
              </div>
              <div>
                <p className="text-[#71717A]">{t.tickets.timeLabel}</p>
                <p className="font-mono tabular-nums font-semibold text-[#141417] dark:text-[#F5F5F7] mt-0.5 flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5 text-[#71717A]" />
                  {activeScreening.screening.time}
                </p>
              </div>
              <div>
                <p className="text-[#71717A]">{t.tickets.hallLabel}</p>
                <p className="font-mono tabular-nums font-semibold text-[#141417] dark:text-[#F5F5F7] mt-0.5">
                  {t.showtimes.hallPrefix} {activeScreening.screening.hallNumber}
                </p>
              </div>
            </div>

            <p className="text-xs leading-relaxed text-[#52525B] dark:text-[#A1A1AA]">
              {t.showtimes.screeningSheetNote}
            </p>

            <div className="space-y-2.5">
              <motion.button
                type="button"
                whileTap={{scale: 0.97, transition: MOVIE_PRESS_SPRING}}
                onClick={() => {
                  const sc = activeScreening;
                  setActiveScreening(null);
                  onStartCheckout({
                    movieTitle: sc.movie.title[lang],
                    posterUrl: sc.movie.posterUrl,
                    theaterId: sc.theater.id,
                    dateISO: selectedDateISO,
                    time: sc.screening.time,
                    format: sc.screening.format,
                    hallNumber: sc.screening.hallNumber,
                    officialUrl: sc.screening.officialBookingUrl,
                  });
                }}
                className="w-full min-h-[48px] px-4 rounded-xl bg-[#C81E2B] hover:bg-[#B01824] text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Ticket className="w-4 h-4 shrink-0" />
                <span>{t.showtimes.selectSeatsAndBook}</span>
              </motion.button>
              <button
                type="button"
                onClick={() => {
                  const sc = activeScreening;
                  setActiveScreening(null);
                  onSaveTicketFromScreening({
                    movieTitle: sc.movie.title[lang],
                    theaterName: sc.theater.name,
                    cityLabel: sc.theater.cityName[lang],
                    hall: String(sc.screening.hallNumber),
                    dateISO: selectedDateISO,
                    time: sc.screening.time,
                  });
                }}
                className="w-full min-h-[46px] px-4 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] hover:bg-black/[0.07] dark:hover:bg-white/[0.09] text-sm font-medium text-[#141417] dark:text-[#F5F5F7] flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Ticket className="w-4 h-4 text-[#C81E2B]" />
                <span>{t.showtimes.saveTicketAfterBooking}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
