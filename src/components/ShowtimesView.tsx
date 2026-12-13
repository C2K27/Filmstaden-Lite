import {
  CalendarPlus,
  CheckCircle2,
  ChevronRight,
  Clock,
  ExternalLink,
  Film,
  LayoutGrid,
  List,
  Loader2,
  MapPin,
  Play,
  RefreshCw,
  Search,
  Star,
  Ticket,
  X,
} from 'lucide-react';
import {type FormEvent, useCallback, useEffect, useMemo, useState} from 'react';
import {CITIES, getOfficialFilmstadenSearchUrl, OFFICIAL_LINKS} from '../data/catalog';
import {
  formatFullDate,
  formatRuntime,
  formatShortDayLabel,
  getDateForOffset,
  toLocalISODate,
  type TranslationBundle,
} from '../i18n/translations';
import {downloadCalendarIcs} from '../services/calendar';
import {
  fetchLiveMovies,
  fetchMovieTrailerKey,
  isSafeVideoUrl,
  isValidYoutubeKey,
  loadCachedLiveMovies,
  searchLiveMovies,
} from '../services/movies';
import type {
  CatalogBundle,
  CityId,
  LiveMovie,
  Movie,
  MovieViewMode,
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

interface ShowtimesViewProps {
  catalog: CatalogBundle;
  lang: ResolvedLanguage;
  t: TranslationBundle;
  isOnline: boolean;
  selectedCity: CityId;
  selectedTheaterId: string | 'all';
  favoriteTheaterIds: string[];
  upcomingTicket: StoredTicket | null;
  privacyBlurDefault: boolean;
  trailerMode: TrailerMode;
  trailerMuted: boolean;
  movieViewMode: MovieViewMode;
  onChangeTrailerMode: (mode: TrailerMode) => void;
  onToggleTrailerMuted: () => void;
  onChangeMovieViewMode: (mode: MovieViewMode) => void;
  onSelectCity: (city: CityId) => void;
  onSelectTheater: (theaterId: string | 'all') => void;
  onToggleFavorite: (theaterId: string) => void;
  onOpenTicketPass: (ticket: StoredTicket) => void;
  onGoToTickets: () => void;
  onNotify: (msg: string) => void;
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
  selectedCity,
  selectedTheaterId,
  favoriteTheaterIds,
  upcomingTicket,
  privacyBlurDefault,
  trailerMode,
  trailerMuted,
  movieViewMode,
  onChangeTrailerMode,
  onToggleTrailerMuted,
  onChangeMovieViewMode,
  onSelectCity,
  onSelectTheater,
  onToggleFavorite,
  onOpenTicketPass,
  onGoToTickets,
  onNotify,
  onSaveTicketFromScreening,
}: ShowtimesViewProps) {
  const [dayOffset, setDayOffset] = useState(0);
  const [formatFilter, setFormatFilter] = useState<ScreeningFormat | 'ALL'>('ALL');
  const [onlyWithTrailers, setOnlyWithTrailers] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeImportedMovie, setActiveImportedMovie] = useState<Movie | null>(null);
  const [activeLiveMovie, setActiveLiveMovie] = useState<LiveMovie | null>(null);
  const [autoStartTrailer, setAutoStartTrailer] = useState(false);
  const [isTheaterMode, setIsTheaterMode] = useState(false);
  const [resolvedYoutubeKey, setResolvedYoutubeKey] = useState<string | null>(null);
  const [activeScreening, setActiveScreening] = useState<{
    screening: Screening;
    movie: Movie;
    theater: Theater;
  } | null>(null);

  // Real Swedish now-playing movies state + local cache
  const [liveMovies, setLiveMovies] = useState<LiveMovie[]>(() => {
    return loadCachedLiveMovies(lang)?.movies || [];
  });
  const [liveProvider, setLiveProvider] = useState<'tmdb' | 'apple' | null>(() => {
    return loadCachedLiveMovies(lang)?.provider || null;
  });
  const [moviesLoading, setMoviesLoading] = useState(false);
  const [moviesError, setMoviesError] = useState(false);

  // Full-catalog live search state
  const [catalogSearchResults, setCatalogSearchResults] = useState<LiveMovie[]>([]);
  const [catalogSearchQueryDone, setCatalogSearchQueryDone] = useState('');
  const [catalogSearchProvider, setCatalogSearchProvider] = useState<'tmdb' | 'apple' | null>(null);
  const [isSearchingCatalog, setIsSearchingCatalog] = useState(false);
  const [catalogSearchError, setCatalogSearchError] = useState(false);

  const hasImportedSchedule = catalog.movies.length > 0 && catalog.screenings.length > 0;
  const trimmedSearch = searchQuery.trim();
  const isCatalogSearchActive = !hasImportedSchedule && trimmedSearch.length >= 2;

  const loadMovies = useCallback(
    async (forceRefresh = false) => {
      const cached = loadCachedLiveMovies(lang);
      if (cached && cached.movies.length > 0 && !forceRefresh) {
        setLiveMovies(cached.movies);
        setLiveProvider(cached.provider);
      }
      if (!isOnline) {
        setMoviesLoading(false);
        return;
      }
      setMoviesLoading(true);
      setMoviesError(false);
      try {
        const res = await fetchLiveMovies(lang, forceRefresh);
        setLiveMovies(res.movies);
        setLiveProvider(res.provider);
      } catch {
        if (!cached || cached.movies.length === 0) {
          setMoviesError(true);
        }
      } finally {
        setMoviesLoading(false);
      }
    },
    [lang, isOnline],
  );

  useEffect(() => {
    if (!hasImportedSchedule) {
      loadMovies(false);
    }
  }, [hasImportedSchedule, loadMovies]);

  // Debounced full-catalog movie search (300ms + AbortController cancellation)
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
        setCatalogSearchProvider(res.provider);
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

  // Resolve on-demand TMDB trailer key if a cached movie didn't include it yet and trailers are not off
  useEffect(() => {
    if (!activeLiveMovie) {
      setResolvedYoutubeKey(null);
      return;
    }
    setResolvedYoutubeKey(activeLiveMovie.youtubeKey);
    if (
      trailerMode !== 'off' &&
      isOnline &&
      activeLiveMovie.provider === 'tmdb' &&
      !activeLiveMovie.youtubeKey &&
      !activeLiveMovie.previewVideoUrl
    ) {
      let active = true;
      fetchMovieTrailerKey(activeLiveMovie.id)
        .then((key) => {
          if (active && key) setResolvedYoutubeKey(key);
        })
        .catch(() => {});
      return () => {
        active = false;
      };
    }
  }, [activeLiveMovie, trailerMode, isOnline]);

  const cityTheaters = useMemo(() => {
    const list = catalog.theaters.filter((th) => th.cityId === selectedCity);
    return list.sort((a, b) => {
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

  // Merge local cached matches + live full-catalog search results cleanly
  const activeMovieDataset = useMemo(() => {
    const q = trimmedSearch.toLowerCase();
    if (!q) return liveMovies;

    const localMatches = liveMovies.filter((m) => {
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
    trimmedSearch,
    liveMovies,
    isCatalogSearchActive,
    isOnline,
    catalogSearchError,
    catalogSearchQueryDone,
    catalogSearchResults,
  ]);

  // Apply "With trailer" quick filter chip on top of the active dataset
  const filteredLiveMovies = useMemo(() => {
    if (!onlyWithTrailers) return activeMovieDataset;
    return activeMovieDataset.filter((m) => m.hasTrailer);
  }, [activeMovieDataset, onlyWithTrailers]);

  // Active trailer queue for Previous / Next skipping inside the player
  const trailerQueue = useMemo(
    () => filteredLiveMovies.filter((m) => m.hasTrailer),
    [filteredLiveMovies],
  );

  const activeQueueIndex = useMemo(() => {
    if (!activeLiveMovie) return -1;
    return trailerQueue.findIndex((m) => m.id === activeLiveMovie.id);
  }, [activeLiveMovie, trailerQueue]);

  const openLiveMovie = useCallback((movie: LiveMovie, quickPlay: boolean) => {
    setAutoStartTrailer(quickPlay);
    setActiveLiveMovie(movie);
  }, []);

  const closeLiveMovie = useCallback(() => {
    setActiveLiveMovie(null);
    setAutoStartTrailer(false);
    setIsTheaterMode(false);
  }, []);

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

  // Keyboard shortcuts while the movie/trailer modal is open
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

  // Count of movies with active trailers for the quick filter chip
  const moviesWithTrailerCount = useMemo(() => {
    if (hasImportedSchedule) {
      return catalog.movies.filter(
        (m) => isValidYoutubeKey(m.youtubeKey) || isSafeVideoUrl(m.trailerUrl),
      ).length;
    }
    return activeMovieDataset.filter((m) => m.hasTrailer).length;
  }, [hasImportedSchedule, catalog.movies, activeMovieDataset]);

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
    searchQuery,
    movieMap,
    theaterMap,
    t.showtimes.hallPrefix,
  ]);

  const currentCityLabel =
    CITIES.find((c) => c.id === selectedCity)?.label[lang] || selectedCity;
  const selectedDateISO = toLocalISODate(getDateForOffset(dayOffset));

  const favoriteTheatersAll = useMemo(
    () => catalog.theaters.filter((th) => favoriteTheaterIds.includes(th.id)),
    [catalog.theaters, favoriteTheaterIds],
  );

  const handleOfficialSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
  };

  const resetAllFilters = () => {
    setFormatFilter('ALL');
    setOnlyWithTrailers(false);
    setSearchQuery('');
    setDayOffset(0);
    onSelectTheater('all');
  };

  return (
    <div className="space-y-6">
      {/* Top Controls Strip: City, Theater & Search */}
      <section aria-label={t.showtimes.headingToday} className="space-y-4">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-[#141417] dark:text-[#F5F5F7]">
              {hasImportedSchedule && dayOffset > 0
                ? `${t.showtimes.headingForDate} · ${formatShortDayLabel(dayOffset, lang).top}`
                : t.showtimes.headingToday}
            </h1>
            <p className="text-sm text-[#52525B] dark:text-[#A1A1AA] flex items-center gap-1.5 flex-wrap">
              <MapPin className="w-4 h-4 text-[#C81E2B] shrink-0" />
              <span>
                {activeTheater
                  ? `${activeTheater.name}, ${activeTheater.cityName[lang]}`
                  : `${t.showtimes.allTheatersInCity} ${currentCityLabel}`}
              </span>
              {activeTheater && (
                <button
                  type="button"
                  onClick={() => onToggleFavorite(activeTheater.id)}
                  aria-label={t.showtimes.favoriteStar}
                  className="ml-1 inline-flex items-center justify-center p-1.5 rounded-md hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
                >
                  <Star
                    className={`w-4 h-4 ${
                      favoriteTheaterIds.includes(activeTheater.id)
                        ? 'fill-amber-400 text-amber-400'
                        : 'text-[#52525B] dark:text-[#A1A1AA]'
                    }`}
                  />
                </button>
              )}
            </p>
          </div>

          <form
            onSubmit={handleOfficialSearchSubmit}
            className="flex items-center gap-2 w-full md:w-auto"
          >
            <div className="relative flex-1 md:w-80">
              {isSearchingCatalog ? (
                <Loader2 className="w-4 h-4 text-[#C81E2B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none animate-spin" />
              ) : (
                <Search className="w-4 h-4 text-[#71717A] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              )}
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape' && searchQuery) {
                    e.preventDefault();
                    setSearchQuery('');
                  }
                }}
                placeholder={t.showtimes.searchPlaceholder}
                className="w-full h-11 pl-10 pr-10 rounded-xl bg-white dark:bg-[#1B1B1F] border border-black/10 dark:border-white/10 text-sm text-[#141417] dark:text-[#F5F5F7] placeholder:text-[#71717A] focus:outline-none focus:border-[#C81E2B] transition-colors"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label={t.showtimes.clearSearch}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 w-9 h-9 flex items-center justify-center rounded-lg text-[#71717A] hover:text-[#141417] dark:hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            {!hasImportedSchedule && (
              <a
                href={getOfficialFilmstadenSearchUrl(searchQuery)}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] px-3.5 rounded-xl bg-[#F6F6F8] dark:bg-[#1B1B1F] border border-black/10 dark:border-white/10 hover:border-[#C81E2B] text-[#141417] dark:text-[#F5F5F7] text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                <span>{t.showtimes.searchActionBtn}</span>
                <ExternalLink className="w-3.5 h-3.5 text-[#C81E2B]" />
              </a>
            )}
          </form>
        </div>

        {/* 10-City Scroller + Theater Selector Row */}
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="flex items-center gap-1 p-1 rounded-xl bg-black/[0.04] dark:bg-[#1B1B1F] border border-black/[0.07] dark:border-white/[0.07] overflow-x-auto no-scrollbar">
            {CITIES.map((city) => {
              const active = city.id === selectedCity;
              return (
                <button
                  key={city.id}
                  type="button"
                  onClick={() => onSelectCity(city.id)}
                  className={`min-h-[40px] px-3.5 rounded-lg text-sm font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#C81E2B] text-white'
                      : 'text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7]'
                  }`}
                >
                  {city.label[lang]}
                </button>
              );
            })}
          </div>

          <select
            aria-label={t.showtimes.theaterFilterLabel}
            value={selectedTheaterId}
            onChange={(e) => onSelectTheater(e.target.value)}
            className="min-h-[44px] sm:min-w-[230px] px-3.5 rounded-xl bg-white dark:bg-[#1B1B1F] border border-black/10 dark:border-white/10 text-sm font-medium text-[#141417] dark:text-[#F5F5F7] focus:outline-none focus:border-[#C81E2B] cursor-pointer"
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
        </div>

        {/* 7-Day Date Scroller (shown when a custom schedule feed is imported) */}
        {hasImportedSchedule && (
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
            {Array.from({length: 7}, (_, idx) => {
              const label = formatShortDayLabel(idx, lang);
              const active = dayOffset === idx;
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setDayOffset(idx)}
                  className={`min-h-[52px] min-w-[82px] px-3.5 py-2 rounded-xl flex flex-col items-center justify-center text-center whitespace-nowrap shrink-0 border transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#141417] text-white border-[#141417] dark:bg-[#F5F5F7] dark:text-[#111113] dark:border-[#F5F5F7]'
                      : 'bg-white dark:bg-[#1B1B1F] text-[#141417] dark:text-[#F5F5F7] border-black/[0.08] dark:border-white/[0.08] hover:border-black/20 dark:hover:border-white/20'
                  }`}
                >
                  <span className="text-xs font-semibold">{label.top}</span>
                  <span
                    className={`text-[11px] tabular-nums ${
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

        {/* Format Filters + Quick "With trailer" Filter Chip */}
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
          <button
            type="button"
            aria-pressed={onlyWithTrailers}
            onClick={() => setOnlyWithTrailers((v) => !v)}
            className={`min-h-[40px] px-3.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 border inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
              onlyWithTrailers
                ? 'bg-[#C81E2B] border-[#C81E2B] text-white'
                : 'bg-white dark:bg-[#1B1B1F] border-black/12 dark:border-white/12 text-[#141417] dark:text-[#F5F5F7] hover:border-[#C81E2B]'
            }`}
          >
            <Play className={`w-3.5 h-3.5 ${onlyWithTrailers ? 'fill-current' : 'text-[#C81E2B]'}`} />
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
          </button>

          <span aria-hidden="true" className="h-5 w-px bg-black/10 dark:bg-white/10 shrink-0" />

          {FORMAT_OPTIONS.map((fmt) => {
            const active = formatFilter === fmt;
            return (
              <button
                key={fmt}
                type="button"
                onClick={() => setFormatFilter(fmt)}
                className={`min-h-[40px] px-3.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 border transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#C81E2B]/12 border-[#C81E2B] text-[#B71C1C] dark:text-[#FF7A85]'
                    : 'bg-transparent border-black/10 dark:border-white/10 text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7]'
                }`}
              >
                {fmt === 'ALL' ? t.showtimes.allFormats : fmt}
              </button>
            );
          })}
        </div>
      </section>

      {/* Main Content Split */}
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_330px] gap-6 items-start">
        <div className="space-y-6">
          {hasImportedSchedule ? (
            groupedMovies.length === 0 ? (
              <div className="rounded-2xl bg-white dark:bg-[#1B1B1F] border border-black/[0.08] dark:border-white/[0.08] p-8 text-center space-y-3">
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
                  className="min-h-[44px] px-5 rounded-xl bg-[#C81E2B] text-white text-sm font-medium hover:bg-[#B01824] transition-colors cursor-pointer"
                >
                  {t.showtimes.resetFilters}
                </button>
              </div>
            ) : (
              <div className="rounded-2xl bg-white dark:bg-[#1B1B1F] border border-black/[0.08] dark:border-white/[0.08] divide-y divide-black/[0.07] dark:divide-white/[0.07] overflow-hidden">
                {groupedMovies.map(({movie, screenings}) => {
                  const hasTrailer =
                    isValidYoutubeKey(movie.youtubeKey) || isSafeVideoUrl(movie.trailerUrl);
                  return (
                    <article key={movie.id} className="p-4 sm:p-5 flex gap-4">
                      <button
                        type="button"
                        onClick={() => setActiveImportedMovie(movie)}
                        className="w-[78px] sm:w-[92px] shrink-0 text-left focus-visible:outline-2 focus-visible:outline-[#C81E2B] rounded-xl cursor-pointer group"
                      >
                        <MoviePoster
                          src={movie.posterUrl}
                          title={movie.title[lang]}
                          accentTone={movie.accentTone}
                          className="transition-transform duration-150 group-hover:scale-[1.02]"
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
                              <button
                                key={sc.id}
                                type="button"
                                onClick={() =>
                                  setActiveScreening({screening: sc, movie, theater: th})
                                }
                                className="min-h-[44px] px-3 py-1.5 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] border border-black/[0.08] dark:border-white/[0.08] hover:border-[#C81E2B] dark:hover:border-[#C81E2B] transition-colors text-left flex flex-col justify-center cursor-pointer active:scale-[0.98]"
                              >
                                <span className="font-mono tabular-nums text-sm font-semibold text-[#141417] dark:text-[#F5F5F7] leading-tight">
                                  {sc.time}
                                </span>
                                <span className="text-[11px] text-[#52525B] dark:text-[#A1A1AA] leading-tight mt-0.5 whitespace-nowrap">
                                  {activeTheater
                                    ? sc.format
                                    : `${th.name.replace('Filmstaden ', '')} · ${sc.format}`}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )
          ) : (
            <>
              {/* Real Now Playing & Full-Catalog Search Movies Hub (Grid / List + Quick-Play Trailers) */}
              <section className="space-y-3">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-baseline gap-2 flex-wrap">
                      <h2 className="text-lg font-bold text-[#141417] dark:text-[#F5F5F7]">
                        {isCatalogSearchActive
                          ? `${t.showtimes.searchResultsHeading}: "${trimmedSearch}"`
                          : t.showtimes.nowPlayingHeading}
                      </h2>
                      {filteredLiveMovies.length > 0 && (
                        <span className="text-xs font-mono tabular-nums text-[#71717A]">
                          {filteredLiveMovies.length}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] mt-0.5 flex items-center flex-wrap gap-x-1.5">
                      {isCatalogSearchActive ? (
                        isSearchingCatalog ? (
                          <span>{t.showtimes.searchingCatalog}</span>
                        ) : !isOnline ? (
                          <span>{t.showtimes.searchOfflineHint}</span>
                        ) : catalogSearchError ? (
                          <span>{t.showtimes.searchCatalogError}</span>
                        ) : (
                          <span>
                            {(catalogSearchProvider || liveProvider) === 'tmdb'
                              ? t.showtimes.providerTmdb
                              : t.showtimes.providerApple}
                          </span>
                        )
                      ) : (
                        <>
                          <span>{t.showtimes.nowPlayingSub}</span>
                          {liveProvider && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>
                                {!isOnline
                                  ? t.showtimes.cachedOfflineLabel
                                  : liveProvider === 'tmdb'
                                    ? t.showtimes.providerTmdb
                                    : t.showtimes.providerApple}
                              </span>
                            </>
                          )}
                        </>
                      )}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {/* Grid / List View Segmented Toggle */}
                    <div
                      role="group"
                      aria-label={t.showtimes.viewLayoutLabel}
                      className="inline-flex items-center gap-0.5 p-1 rounded-xl bg-black/[0.04] dark:bg-[#1B1B1F] border border-black/[0.08] dark:border-white/[0.08]"
                    >
                      <button
                        type="button"
                        aria-pressed={movieViewMode === 'grid'}
                        onClick={() => onChangeMovieViewMode('grid')}
                        title={t.showtimes.viewGridLabel}
                        className={`min-h-[36px] min-w-[38px] px-2.5 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
                          movieViewMode === 'grid'
                            ? 'bg-white dark:bg-[#2A2A31] text-[#141417] dark:text-[#F5F5F7] shadow-xs'
                            : 'text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7]'
                        }`}
                      >
                        <LayoutGrid className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">{t.showtimes.viewGridLabel}</span>
                      </button>
                      <button
                        type="button"
                        aria-pressed={movieViewMode === 'list'}
                        onClick={() => onChangeMovieViewMode('list')}
                        title={t.showtimes.viewListLabel}
                        className={`min-h-[36px] min-w-[38px] px-2.5 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
                          movieViewMode === 'list'
                            ? 'bg-white dark:bg-[#2A2A31] text-[#141417] dark:text-[#F5F5F7] shadow-xs'
                            : 'text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7]'
                        }`}
                      >
                        <List className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">{t.showtimes.viewListLabel}</span>
                      </button>
                    </div>

                    {isOnline && !isCatalogSearchActive && (
                      <button
                        type="button"
                        onClick={() => loadMovies(true)}
                        disabled={moviesLoading}
                        className="min-h-[44px] px-3 rounded-xl bg-white dark:bg-[#1B1B1F] border border-black/10 dark:border-white/10 text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${moviesLoading ? 'animate-spin' : ''}`} />
                        <span className="hidden sm:inline">{t.showtimes.refreshMovies}</span>
                      </button>
                    )}
                  </div>
                </div>

                {(moviesLoading && liveMovies.length === 0) ||
                (isCatalogSearchActive && isSearchingCatalog && filteredLiveMovies.length === 0) ? (
                  movieViewMode === 'list' ? (
                    <div className="rounded-2xl bg-white dark:bg-[#1B1B1F] border border-black/[0.08] dark:border-white/[0.08] divide-y divide-black/[0.06] dark:divide-white/[0.06] overflow-hidden">
                      {Array.from({length: 5}, (_, idx) => (
                        <div key={idx} className="p-3.5 flex items-center gap-3.5 animate-pulse">
                          <div className="w-12 h-16 rounded-lg bg-black/[0.06] dark:bg-white/[0.06] shrink-0" />
                          <div className="flex-1 space-y-2">
                            <div className="h-4 w-1/2 rounded bg-black/[0.06] dark:bg-white/[0.06]" />
                            <div className="h-3 w-1/3 rounded bg-black/[0.05] dark:bg-white/[0.05]" />
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3.5">
                      {Array.from({length: 6}, (_, idx) => (
                        <div
                          key={idx}
                          className="rounded-2xl bg-white dark:bg-[#1B1B1F] border border-black/[0.08] dark:border-white/[0.08] p-3 space-y-2.5 animate-pulse"
                        >
                          <div className="aspect-[3/4] rounded-xl bg-black/[0.06] dark:bg-white/[0.06]" />
                          <div className="h-4 w-3/4 rounded bg-black/[0.06] dark:bg-white/[0.06]" />
                          <div className="h-3 w-1/2 rounded bg-black/[0.05] dark:bg-white/[0.05]" />
                        </div>
                      ))}
                    </div>
                  )
                ) : moviesError && liveMovies.length === 0 && !isCatalogSearchActive ? (
                  <div className="rounded-2xl bg-white dark:bg-[#1B1B1F] border border-black/[0.08] dark:border-white/[0.08] p-6 text-center space-y-3">
                    <Film className="w-6 h-6 text-[#71717A] mx-auto" />
                    <div className="space-y-1">
                      <p className="text-sm font-semibold text-[#141417] dark:text-[#F5F5F7]">
                        {t.showtimes.moviesUnavailableTitle}
                      </p>
                      <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] max-w-md mx-auto">
                        {t.showtimes.moviesUnavailableBody}
                      </p>
                    </div>
                    <div className="flex items-center justify-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => loadMovies(true)}
                        className="min-h-[42px] px-4 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] text-xs font-medium text-[#141417] dark:text-[#F5F5F7] cursor-pointer"
                      >
                        {t.showtimes.refreshMovies}
                      </button>
                      <a
                        href={OFFICIAL_LINKS.movies}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[42px] px-4 rounded-xl bg-[#C81E2B] text-white text-xs font-medium inline-flex items-center gap-1.5"
                      >
                        <span>{t.showtimes.openAllMoviesOfficial}</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </div>
                  </div>
                ) : filteredLiveMovies.length === 0 ? (
                  <div className="rounded-2xl bg-white dark:bg-[#1B1B1F] border border-black/[0.08] dark:border-white/[0.08] p-6 text-center space-y-3">
                    <p className="text-sm font-semibold text-[#141417] dark:text-[#F5F5F7]">
                      {onlyWithTrailers
                        ? t.showtimes.noTrailerMatchesTitle
                        : t.showtimes.noResultsTitle}
                    </p>
                    <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] max-w-md mx-auto">
                      {onlyWithTrailers
                        ? t.showtimes.noTrailerMatchesBody
                        : t.showtimes.noResultsBody}
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          setOnlyWithTrailers(false);
                          setSearchQuery('');
                        }}
                        className="min-h-[42px] px-4 rounded-xl bg-[#C81E2B] text-white text-xs font-medium cursor-pointer"
                      >
                        {t.showtimes.resetFilters}
                      </button>
                      {trimmedSearch && (
                        <a
                          href={getOfficialFilmstadenSearchUrl(trimmedSearch)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[42px] px-4 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] text-[#141417] dark:text-[#F5F5F7] text-xs font-medium inline-flex items-center gap-1.5"
                        >
                          <span>{t.showtimes.searchActionBtn}</span>
                          <ExternalLink className="w-3.5 h-3.5 text-[#C81E2B]" />
                        </a>
                      )}
                    </div>
                  </div>
                ) : movieViewMode === 'list' ? (
                  <div className="rounded-2xl bg-white dark:bg-[#1B1B1F] border border-black/[0.08] dark:border-white/[0.08] divide-y divide-black/[0.07] dark:divide-white/[0.07] overflow-hidden">
                    {filteredLiveMovies.map((movie) => (
                      <article
                        key={movie.id}
                        className="flex items-center gap-3.5 p-3 sm:px-4 hover:bg-black/[0.02] dark:hover:bg-white/[0.02] transition-colors"
                      >
                        <button
                          type="button"
                          onClick={() => openLiveMovie(movie, false)}
                          className="flex items-center gap-3.5 min-w-0 flex-1 text-left group cursor-pointer focus-visible:outline-2 focus-visible:outline-[#C81E2B] rounded-xl"
                        >
                          <div className="w-12 shrink-0">
                            <MoviePoster
                              src={movie.posterUrl || ''}
                              title={movie.title}
                              className="w-full"
                            />
                          </div>
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <h3 className="text-sm font-semibold text-[#141417] dark:text-[#F5F5F7] group-hover:text-[#C81E2B] dark:group-hover:text-[#FF7A85] truncate transition-colors">
                              {movie.title}
                            </h3>
                            <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] flex items-center flex-wrap gap-x-1.5">
                              <span className="truncate">{movie.genre}</span>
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
                              {movie.director && (
                                <>
                                  <span aria-hidden="true" className="hidden sm:inline">
                                    ·
                                  </span>
                                  <span className="hidden sm:inline truncate">{movie.director}</span>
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

                        <div className="flex items-center gap-1.5 shrink-0">
                          {movie.hasTrailer && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openLiveMovie(movie, true);
                              }}
                              aria-label={`${t.showtimes.playTrailerNow}: ${movie.title}`}
                              title={t.showtimes.playTrailerNow}
                              className="min-h-[44px] min-w-[44px] px-3 rounded-xl bg-[#C81E2B] hover:bg-[#B01824] text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer active:scale-[0.98]"
                            >
                              <Play className="w-3.5 h-3.5 fill-current shrink-0" />
                              <span className="hidden sm:inline">{t.showtimes.trailerAvailableLabel}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openLiveMovie(movie, false)}
                            aria-label={`${t.showtimes.detailsTitle}: ${movie.title}`}
                            className="w-11 h-11 rounded-xl flex items-center justify-center text-[#71717A] hover:text-[#141417] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
                          >
                            <ChevronRight className="w-4 h-4" />
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3.5">
                    {filteredLiveMovies.map((movie) => (
                      <article
                        key={movie.id}
                        className="group relative rounded-2xl bg-white dark:bg-[#1B1B1F] border border-black/[0.08] dark:border-white/[0.08] hover:border-[#C81E2B]/60 p-3 flex flex-col gap-2.5 transition-colors"
                      >
                        <div className="relative w-full">
                          <button
                            type="button"
                            onClick={() => openLiveMovie(movie, false)}
                            aria-label={movie.title}
                            className="block w-full text-left rounded-xl cursor-pointer focus-visible:outline-2 focus-visible:outline-[#C81E2B]"
                          >
                            <MoviePoster
                              src={movie.posterUrl || ''}
                              title={movie.title}
                              className="w-full transition-transform duration-150 group-hover:scale-[1.015]"
                            />
                          </button>
                          {movie.hasTrailer && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openLiveMovie(movie, true);
                              }}
                              aria-label={`${t.showtimes.playTrailerNow}: ${movie.title}`}
                              title={t.showtimes.playTrailerNow}
                              className="absolute bottom-2 right-2 w-11 h-11 rounded-full bg-black/80 hover:bg-[#C81E2B] text-white backdrop-blur-xs flex items-center justify-center shadow-md transition-colors cursor-pointer active:scale-95 focus-visible:outline-2 focus-visible:outline-white"
                            >
                              <Play className="w-4 h-4 fill-current ml-0.5" />
                            </button>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={() => openLiveMovie(movie, false)}
                          className="space-y-1 min-w-0 text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-[#C81E2B] rounded"
                        >
                          <h3 className="text-sm font-semibold text-[#141417] dark:text-[#F5F5F7] group-hover:text-[#C81E2B] dark:group-hover:text-[#FF7A85] line-clamp-2 leading-snug transition-colors">
                            {movie.title}
                          </h3>
                          <p className="text-[11px] text-[#52525B] dark:text-[#A1A1AA] truncate tabular-nums">
                            {movie.genre}
                            {movie.runtimeMinutes
                              ? ` · ${formatRuntime(movie.runtimeMinutes, lang)}`
                              : movie.releaseYear
                                ? ` · ${movie.releaseYear}`
                                : ''}
                          </p>
                          {movie.hasTrailer && (
                            <p className="text-[11px] font-medium text-[#C81E2B] dark:text-[#FF7A85]">
                              {t.showtimes.trailerAvailableLabel}
                            </p>
                          )}
                        </button>
                      </article>
                    ))}
                  </div>
                )}
              </section>

              {/* Verified Real Filmstaden Venues for Selected City / Theater */}
              <section className="space-y-3">
                {visibleTheaters.length === 0 ? (
                  <div className="rounded-2xl bg-white dark:bg-[#1B1B1F] border border-black/[0.08] dark:border-white/[0.08] p-8 text-center space-y-3">
                    <p className="text-base font-semibold text-[#141417] dark:text-[#F5F5F7]">
                      {t.showtimes.noResultsTitle}
                    </p>
                    <p className="text-sm text-[#52525B] dark:text-[#A1A1AA] max-w-md mx-auto">
                      {t.showtimes.noResultsBody}
                    </p>
                    <button
                      type="button"
                      onClick={resetAllFilters}
                      className="min-h-[44px] px-5 rounded-xl bg-[#C81E2B] text-white text-sm font-medium hover:bg-[#B01824] transition-colors cursor-pointer"
                    >
                      {t.showtimes.resetFilters}
                    </button>
                  </div>
                ) : (
                  <div className="rounded-2xl bg-white dark:bg-[#1B1B1F] border border-black/[0.08] dark:border-white/[0.08] divide-y divide-black/[0.07] dark:divide-white/[0.07] overflow-hidden">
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
                            <a
                              href={theater.officialUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="flex-1 min-h-[44px] px-4 rounded-xl bg-[#C81E2B] hover:bg-[#B01824] text-white text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors"
                            >
                              <span>{t.showtimes.bookOfficial}</span>
                              <ExternalLink className="w-4 h-4 shrink-0" />
                            </a>

                            <button
                              type="button"
                              onClick={() =>
                                onSaveTicketFromScreening({
                                  theaterName: theater.name,
                                  cityLabel: theater.cityName[lang],
                                })
                              }
                              className="min-h-[44px] px-4 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] hover:bg-black/[0.07] dark:hover:bg-white/[0.09] text-sm font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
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

              {/* Direct Official Filmstaden Shortcuts */}
              <div className="rounded-2xl bg-white dark:bg-[#1B1B1F] border border-black/[0.08] dark:border-white/[0.08] p-5 space-y-3">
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
                    className="min-h-[44px] px-3.5 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] hover:bg-black/[0.07] dark:hover:bg-white/[0.09] text-xs font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center justify-between gap-2 transition-colors"
                  >
                    <span>{t.showtimes.openAllMoviesOfficial}</span>
                    <ExternalLink className="w-3.5 h-3.5 text-[#71717A] shrink-0" />
                  </a>
                  <a
                    href={OFFICIAL_LINKS.showtimes}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[44px] px-3.5 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] hover:bg-black/[0.07] dark:hover:bg-white/[0.09] text-xs font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center justify-between gap-2 transition-colors"
                  >
                    <span>{t.showtimes.openAllShowtimesOfficial}</span>
                    <ExternalLink className="w-3.5 h-3.5 text-[#71717A] shrink-0" />
                  </a>
                  <a
                    href={OFFICIAL_LINKS.theaters}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[44px] px-3.5 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] hover:bg-black/[0.07] dark:hover:bg-white/[0.09] text-xs font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center justify-between gap-2 transition-colors"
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

        {/* Right Sidebar: Quick Offline Ticket Pass & Favorite Theaters */}
        <aside className="space-y-4">
          {upcomingTicket ? (
            <div className="rounded-2xl bg-white dark:bg-[#1B1B1F] border border-black/[0.08] dark:border-white/[0.08] p-5 space-y-4">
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
                  <div className="pt-1 flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>{t.offline.readyLabel}</span>
                  </div>
                </div>

                <button
                  type="button"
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
                </button>
              </div>

              <button
                type="button"
                onClick={() => onOpenTicketPass(upcomingTicket)}
                className="w-full min-h-[44px] rounded-xl bg-[#F6F6F8] dark:bg-[#242429] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] text-sm font-medium text-[#141417] dark:text-[#F5F5F7] flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Ticket className="w-4 h-4 text-[#C81E2B]" />
                <span>{t.showtimes.openTicketPass}</span>
              </button>
            </div>
          ) : (
            <div className="rounded-2xl bg-white dark:bg-[#1B1B1F] border border-black/[0.08] dark:border-white/[0.08] p-5 space-y-3">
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
                className="w-full min-h-[44px] rounded-xl bg-[#F6F6F8] dark:bg-[#242429] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] text-sm font-medium text-[#141417] dark:text-[#F5F5F7] transition-colors cursor-pointer"
              >
                {t.tickets.addTicket}
              </button>
            </div>
          )}

          {favoriteTheatersAll.length > 0 && (
            <div className="rounded-2xl bg-white dark:bg-[#1B1B1F] border border-black/[0.08] dark:border-white/[0.08] p-5 space-y-3">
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

      {/* Live Swedish Movie Detail & Privacy-First Trailer Modal (with Prev/Next, Theater Mode & Shortcuts) */}
      {activeLiveMovie && (
        <div
          className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/75 backdrop-blur-sm p-0 md:p-4"
          onClick={closeLiveMovie}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={activeLiveMovie.title}
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-h-[94vh] overflow-y-auto rounded-t-3xl md:rounded-2xl bg-white dark:bg-[#1B1B1F] border-t md:border border-black/10 dark:border-white/10 p-5 sm:p-6 space-y-5 transition-[max-width] duration-200 ${
              isTheaterMode ? 'md:max-w-5xl' : 'md:max-w-2xl'
            }`}
          >
            <div className="w-10 h-1.5 rounded-full bg-zinc-300 dark:bg-zinc-700 mx-auto md:hidden" />

            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <h2 className="text-xl font-bold text-[#141417] dark:text-[#F5F5F7]">
                  {activeLiveMovie.title}
                </h2>
                <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] flex items-center flex-wrap gap-x-1.5 gap-y-0.5">
                  <span>{activeLiveMovie.genre}</span>
                  {activeLiveMovie.runtimeMinutes && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {formatRuntime(activeLiveMovie.runtimeMinutes, lang)}
                      </span>
                    </>
                  )}
                  {activeLiveMovie.releaseYear && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{activeLiveMovie.releaseYear}</span>
                    </>
                  )}
                  {activeLiveMovie.director && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>
                        {t.showtimes.directorLabel}: {activeLiveMovie.director}
                      </span>
                    </>
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={closeLiveMovie}
                aria-label={t.settings.closeBtn}
                className="w-11 h-11 shrink-0 rounded-xl flex items-center justify-center text-[#71717A] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <TrailerPlayer
              movieTitle={activeLiveMovie.title}
              posterUrl={activeLiveMovie.posterUrl}
              youtubeKey={resolvedYoutubeKey}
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
                      ((activeQueueIndex >= 0 ? activeQueueIndex : 0) - 1 + trailerQueue.length) %
                        trailerQueue.length
                    ]?.title
                  : undefined
              }
              nextTitle={
                trailerQueue.length > 1
                  ? trailerQueue[
                      ((activeQueueIndex >= 0 ? activeQueueIndex : 0) + 1) % trailerQueue.length
                    ]?.title
                  : undefined
              }
              onPrevTrailer={trailerQueue.length > 1 ? () => handleStepTrailer(-1) : undefined}
              onNextTrailer={trailerQueue.length > 1 ? () => handleStepTrailer(1) : undefined}
              isTheaterMode={isTheaterMode}
              onToggleTheaterMode={() => setIsTheaterMode((v) => !v)}
            />

            <p className="hidden md:block text-[11px] text-[#71717A] dark:text-[#8E8E98]">
              {t.showtimes.shortcutsHint}
            </p>

            {activeLiveMovie.synopsis && (
              <p className="text-sm leading-relaxed text-[#27272A] dark:text-[#D4D4D8]">
                {activeLiveMovie.synopsis}
              </p>
            )}

            <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
              <a
                href={activeLiveMovie.officialSearchUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 min-h-[46px] px-4 rounded-xl bg-[#C81E2B] hover:bg-[#B01824] text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors"
              >
                <span>{t.showtimes.bookOfficial}</span>
                <ExternalLink className="w-4 h-4 shrink-0" />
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
                className="min-h-[46px] px-4 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] hover:bg-black/[0.07] dark:hover:bg-white/[0.09] text-sm font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Ticket className="w-4 h-4 text-[#C81E2B] shrink-0" />
                <span>{t.showtimes.saveTicketAfterBooking}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Optional Imported Movie Detail Modal (also includes TrailerPlayer) */}
      {activeImportedMovie && (
        <div
          className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/60 backdrop-blur-sm p-0 md:p-4"
          onClick={() => setActiveImportedMovie(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={activeImportedMovie.title[lang]}
            onClick={(e) => e.stopPropagation()}
            className="w-full md:max-w-xl max-h-[90vh] overflow-y-auto rounded-t-3xl md:rounded-2xl bg-white dark:bg-[#1B1B1F] border-t md:border border-black/10 dark:border-white/10 p-5 sm:p-6 space-y-5"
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
              <a
                href={getOfficialFilmstadenSearchUrl(activeImportedMovie.officialSearchQuery)}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 min-h-[46px] px-4 rounded-xl bg-[#C81E2B] hover:bg-[#B01824] text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors"
              >
                <span>{t.showtimes.bookOfficial}</span>
                <ExternalLink className="w-4 h-4" />
              </a>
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

      {/* Optional Imported Screening Action Sheet with .ics Calendar Export */}
      {activeScreening && (
        <div
          className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/60 backdrop-blur-sm p-0 md:p-4"
          onClick={() => setActiveScreening(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t.showtimes.screeningSheetTitle}
            onClick={(e) => e.stopPropagation()}
            className="w-full md:max-w-md rounded-t-3xl md:rounded-2xl bg-white dark:bg-[#1B1B1F] border-t md:border border-black/10 dark:border-white/10 p-5 sm:p-6 space-y-5"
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
              <a
                href={activeScreening.screening.officialBookingUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full min-h-[48px] px-4 rounded-xl bg-[#C81E2B] hover:bg-[#B01824] text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors"
              >
                <span>{t.showtimes.bookOfficial}</span>
                <ExternalLink className="w-4 h-4" />
              </a>
              <button
                type="button"
                onClick={() => {
                  const sc = activeScreening;
                  downloadCalendarIcs({
                    title: sc.movie.title[lang],
                    location: `${sc.theater.name}, ${sc.theater.address}`,
                    description: `${t.showtimes.hallPrefix} ${sc.screening.hallNumber} (${sc.screening.format})`,
                    dateISO: selectedDateISO,
                    time: sc.screening.time,
                    durationMinutes: sc.movie.runtimeMinutes,
                  });
                  onNotify(t.toasts.calendarDownloaded);
                }}
                className="w-full min-h-[46px] px-4 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] hover:bg-black/[0.07] dark:hover:bg-white/[0.09] text-sm font-medium text-[#141417] dark:text-[#F5F5F7] flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <CalendarPlus className="w-4 h-4 text-[#C81E2B]" />
                <span>{t.showtimes.addToCalendar}</span>
              </button>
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
