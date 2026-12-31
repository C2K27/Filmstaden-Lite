import {
  Building2,
  CalendarClock,
  Download,
  Languages,
  Loader2,
  Moon,
  Plus,
  Search,
  Settings,
  Sun,
  Ticket,
  WifiOff,
  X,
} from 'lucide-react';
import {AnimatePresence, motion, MotionConfig} from 'motion/react';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  InteractiveCheckoutModal,
  type CheckoutLaunchContext,
} from './components/InteractiveCheckoutModal';
import {LiveQrScannerModal} from './components/LiveQrScannerModal';
import {SettingsView} from './components/SettingsView';
import {ShowtimesView} from './components/ShowtimesView';
import {TheatersView} from './components/TheatersView';
import {
  TicketImportModal,
  type TicketImportMode,
  type TicketImportPrefill,
} from './components/TicketImportModal';
import {TicketPassModal} from './components/TicketPassModal';
import {TicketsView} from './components/TicketsView';
import {loadCatalog} from './data/catalog';
import {useOnlineStatus, usePWAInstall} from './hooks/usePWA';
import {resolveLanguage, translations} from './i18n/translations';
import {triggerUiTapHaptic} from './services/feedback';
import {
  clearCachedLetterboxd,
  fetchLetterboxdFeed,
  findLetterboxdMatch,
  loadCachedLetterboxd,
  sanitizeLetterboxdUsername,
} from './services/letterboxd';
import {useLiveUpdater} from './services/liveUpdater';
import {purgeLegacyCatalogCaches} from './services/movies';
import {
  type BrowserNotificationState,
  createPremiereReminder,
  getNotificationPermissionState,
  getPremiereReminderStage,
  loadPremiereReminders,
  requestBrowserNotificationPermission,
  savePremiereReminders,
  sendLocalPremiereNotification,
} from './services/reminders';
import {
  DEFAULT_PREFERENCES,
  eraseAllLocalData,
  isTicketUpcoming,
  loadPreferences,
  loadTickets,
  loadWatchlist,
  savePreferences,
  saveTickets,
  saveWatchlist,
} from './services/vault';
import {detectDeviceProfile, isFdroidBuild, subscribeMediaQuery} from './services/runtime';
import type {
  AppTab,
  LetterboxdEntry,
  LiveMovie,
  PremiereReminder,
  PremiereReminderStage,
  RegionScope,
  StoredTicket,
  Theater,
  UserPreferences,
} from './types/cinema';

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('showtimes');
  const [prefs, setPrefs] = useState<UserPreferences>(() => loadPreferences());
  const [tickets, setTickets] = useState<StoredTicket[]>(() => loadTickets());
  const [watchlist, setWatchlist] = useState<LiveMovie[]>(() => loadWatchlist());
  const [premiereReminders, setPremiereReminders] = useState<PremiereReminder[]>(() =>
    loadPremiereReminders(),
  );
  const [notificationPermission, setNotificationPermission] = useState<BrowserNotificationState>(
    () => getNotificationPermissionState(),
  );
  const [reminderCheckTick, setReminderCheckTick] = useState(() => Date.now());
  const [letterboxdEntries, setLetterboxdEntries] = useState<LetterboxdEntry[]>(
    () => loadCachedLetterboxd()?.entries || [],
  );
  const [letterboxdLoading, setLetterboxdLoading] = useState(false);
  const [letterboxdError, setLetterboxdError] = useState<string | null>(null);
  const [catalog] = useState(() => loadCatalog());

  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return true;
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  });

  const [importModalOpen, setImportModalOpen] = useState(false);
  const [liveScannerOpen, setLiveScannerOpen] = useState(false);
  const [importMode, setImportMode] = useState<TicketImportMode>('qr_image');
  const [importPrefill, setImportPrefill] = useState<TicketImportPrefill | null>(null);
  const [editingTicket, setEditingTicket] = useState<StoredTicket | null>(null);
  const [activePassTicket, setActivePassTicket] = useState<StoredTicket | null>(null);
  const [checkoutContext, setCheckoutContext] = useState<CheckoutLaunchContext | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [movieSearchQuery, setMovieSearchQuery] = useState('');
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const desktopSearchRef = useRef<HTMLInputElement | null>(null);
  const mobileSearchRef = useRef<HTMLInputElement | null>(null);

  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();
  const isOnline = useOnlineStatus();
  const liveUpdate = useLiveUpdater();
  const deviceProfile = useMemo(() => detectDeviceProfile(), []);

  const lang = useMemo(() => resolveLanguage(prefs.language), [prefs.language]);
  const t = translations[lang];

  const isDark =
    prefs.theme === 'dark' || (prefs.theme === 'system' && systemPrefersDark);

  const showToast = useCallback((message: string) => {
    setToast(message);
  }, []);

  useEffect(() => {
    purgeLegacyCatalogCaches();
  }, []);

  const handleHeaderSearchChange = useCallback(
    (nextValue: string) => {
      setMovieSearchQuery(nextValue);
      if (nextValue.trim().length > 0 && activeTab !== 'showtimes') {
        setActiveTab('showtimes');
        window.scrollTo({top: 0, behavior: 'smooth'});
      }
    },
    [activeTab],
  );

  useEffect(() => {
    if (prefs.hapticsMode !== 'all') return;
    const onInteractiveClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (target.closest('[data-custom-haptic="true"]')) return;
      const interactive = target.closest(
        'button, a, [role="button"], [role="switch"], select, summary',
      ) as HTMLElement | null;
      if (!interactive) return;
      if (
        interactive.hasAttribute('disabled') ||
        interactive.getAttribute('aria-disabled') === 'true'
      ) {
        return;
      }
      triggerUiTapHaptic(prefs.hapticsMode, prefs.hapticsStrength);
    };
    document.addEventListener('click', onInteractiveClick, {passive: true, capture: true});
    return () => document.removeEventListener('click', onInteractiveClick, {capture: true});
  }, [prefs.hapticsMode, prefs.hapticsStrength]);

  useEffect(() => {
    if (!mobileSearchOpen) return;
    const frame = window.requestAnimationFrame(() => {
      mobileSearchRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [mobileSearchOpen]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (window.innerWidth >= 768) {
          desktopSearchRef.current?.focus();
          desktopSearchRef.current?.select();
        } else {
          setMobileSearchOpen(true);
        }
        return;
      }
      if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const target = e.target as HTMLElement | null;
        const tag = target?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
          return;
        }
        e.preventDefault();
        if (window.innerWidth >= 768) {
          desktopSearchRef.current?.focus();
        } else {
          setMobileSearchOpen(true);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 2800);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemPrefersDark(e.matches);
    setSystemPrefersDark(media.matches);
    return subscribeMediaQuery(media, onChange);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', isDark);
    root.dataset.theme = isDark ? 'dark' : 'light';
    root.style.colorScheme = isDark ? 'dark' : 'light';
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) {
      themeMeta.setAttribute('content', isDark ? '#111113' : '#F6F6F8');
    }
    try {
      const win = window as Window & {
        FilmstadenAndroidBridge?: {setSystemBarTheme?: (dark: boolean) => void};
        webkit?: {
          messageHandlers?: {
            FilmstadenIOSBridge?: {postMessage?: (payload: Record<string, unknown>) => void};
          };
        };
      };
      win.FilmstadenAndroidBridge?.setSystemBarTheme?.(isDark);
      win.webkit?.messageHandlers?.FilmstadenIOSBridge?.postMessage?.({
        action: 'setSystemBarTheme',
        isDark,
      });
    } catch {

    }
  }, [isDark]);

  useEffect(() => {
    const syncNativeMode = () => {
      try {
        const win = window as Window & {
          FilmstadenAndroidBridge?: {
            getSafeAreaInsetsJson?: () => string;
            setSystemBarTheme?: (dark: boolean) => void;
          };
          webkit?: {
            messageHandlers?: {
              FilmstadenIOSBridge?: {postMessage?: (payload: Record<string, unknown>) => void};
            };
          };
        };
        if (win.FilmstadenAndroidBridge) {
          document.documentElement.classList.add('android-native-inset');
          win.FilmstadenAndroidBridge.setSystemBarTheme?.(isDark);
        }
        if (win.webkit?.messageHandlers?.FilmstadenIOSBridge?.postMessage) {
          document.documentElement.classList.add('is-native-ios');
          win.webkit.messageHandlers.FilmstadenIOSBridge.postMessage({
            action: 'setSystemBarTheme',
            isDark,
          });
        }
      } catch {

      }
    };
    syncNativeMode();
    window.addEventListener('focus', syncNativeMode);
    return () => {
      window.removeEventListener('focus', syncNativeMode);
    };
  }, [isDark]);

  useEffect(() => {
    savePreferences(prefs);
  }, [prefs]);

  useEffect(() => {
    saveTickets(tickets);
  }, [tickets]);

  useEffect(() => {
    saveWatchlist(watchlist);
  }, [watchlist]);

  useEffect(() => {
    savePremiereReminders(premiereReminders);
  }, [premiereReminders]);

  useEffect(() => {
    const id = window.setInterval(() => setReminderCheckTick(Date.now()), 15 * 60 * 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (premiereReminders.length === 0) return;
    const perm = getNotificationPermissionState();
    setNotificationPermission(perm);
    if (perm !== 'granted') return;

    const now = new Date(reminderCheckTick);
    const due: {reminder: PremiereReminder; stage: PremiereReminderStage}[] = [];

    for (const r of premiereReminders) {
      const stage = getPremiereReminderStage(r.releaseDateISO, now);
      if (stage === 'day_before' && !r.notifiedDayBefore) {
        due.push({reminder: r, stage});
      } else if (stage === 'premiere_day' && !r.notifiedPremiereDay) {
        due.push({reminder: r, stage});
      }
    }

    if (due.length === 0) return;

    let cancelled = false;
    (async () => {
      const sentIds = new Map<string, PremiereReminderStage>();
      for (const item of due) {
        const ok = await sendLocalPremiereNotification(item.reminder, item.stage, lang);
        if (ok) {
          sentIds.set(item.reminder.movieId, item.stage);
        }
      }
      if (!cancelled && sentIds.size > 0) {
        setPremiereReminders((prev) =>
          prev.map((r) => {
            const sentStage = sentIds.get(r.movieId);
            if (!sentStage) return r;
            return sentStage === 'day_before'
              ? {...r, notifiedDayBefore: true}
              : {...r, notifiedPremiereDay: true};
          }),
        );
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [premiereReminders, lang, reminderCheckTick]);

  useEffect(() => {
    if (!prefs.letterboxdUsername || !isOnline) return;
    let cancelled = false;
    fetchLetterboxdFeed(prefs.letterboxdUsername)
      .then((res) => {
        if (!cancelled) {
          setLetterboxdEntries(res.entries);
        }
      })
      .catch(() => {

      });
    return () => {
      cancelled = true;
    };
  }, [prefs.letterboxdUsername, isOnline]);

  const updatePrefs = useCallback((patch: Partial<UserPreferences>) => {
    setPrefs((prev) => ({...prev, ...patch}));
  }, []);

  const handleQuickToggleTheme = () => {
    updatePrefs({theme: isDark ? 'light' : 'dark'});
  };

  const handleToggleWatchlist = useCallback(
    (movie: LiveMovie) => {
      setWatchlist((prev) => {
        const exists = prev.some((item) => item.id === movie.id);
        showToast(exists ? t.toasts.watchlistRemoved : t.toasts.watchlistAdded);
        if (exists) {
          return prev.filter((item) => item.id !== movie.id);
        }
        return [movie, ...prev];
      });
    },
    [showToast, t.toasts.watchlistAdded, t.toasts.watchlistRemoved],
  );

  const handleHealWatchlistMedia = useCallback((freshMovies: LiveMovie[]) => {
    if (!freshMovies || freshMovies.length === 0) return;
    setWatchlist((prev) => {
      if (prev.length === 0) return prev;
      const byId = new Map<string, LiveMovie>();
      const byTitle = new Map<string, LiveMovie>();
      for (const m of freshMovies) {
        byId.set(m.id, m);
        byTitle.set(m.title.trim().toLowerCase(), m);
      }
      let changed = false;
      const next = prev.map((saved) => {
        const match = byId.get(saved.id) || byTitle.get(saved.title.trim().toLowerCase());
        if (!match) return saved;
        const nextPoster = saved.posterUrl || match.posterUrl;
        const nextYt = saved.youtubeKey || match.youtubeKey;
        const nextPreview = saved.previewVideoUrl || match.previewVideoUrl;
        const nextHasTrailer = Boolean(nextYt || nextPreview);
        const nextImdbId = saved.imdbId || match.imdbId || null;
        const nextImdbRating = saved.imdbRating ?? match.imdbRating ?? null;
        const nextImdbVotes = saved.imdbVotes ?? match.imdbVotes ?? null;
        if (
          nextPoster !== saved.posterUrl ||
          nextYt !== saved.youtubeKey ||
          nextPreview !== saved.previewVideoUrl ||
          nextHasTrailer !== saved.hasTrailer ||
          nextImdbRating !== (saved.imdbRating ?? null) ||
          nextImdbVotes !== (saved.imdbVotes ?? null) ||
          nextImdbId !== (saved.imdbId ?? null)
        ) {
          changed = true;
          return {
            ...saved,
            posterUrl: nextPoster,
            youtubeKey: nextYt,
            previewVideoUrl: nextPreview,
            hasTrailer: nextHasTrailer,
            imdbId: nextImdbId,
            imdbRating: nextImdbRating,
            imdbVotes: nextImdbVotes,
          };
        }
        return saved;
      });
      return changed ? next : prev;
    });
  }, []);

  const handleTogglePremiereReminder = useCallback(
    async (movie: LiveMovie) => {
      const existing = premiereReminders.some((r) => r.movieId === movie.id);
      if (existing) {
        setPremiereReminders((prev) => prev.filter((r) => r.movieId !== movie.id));
        showToast(t.toasts.reminderRemoved);
        return;
      }

      const created = createPremiereReminder(movie);
      if (!created) return;

      setWatchlist((prev) => (prev.some((m) => m.id === movie.id) ? prev : [movie, ...prev]));
      setPremiereReminders((prev) => [created, ...prev.filter((r) => r.movieId !== movie.id)]);

      let perm = getNotificationPermissionState();
      if (perm === 'default') {
        perm = await requestBrowserNotificationPermission();
      }
      setNotificationPermission(perm);

      showToast(
        perm === 'granted' ? t.toasts.reminderAdded : t.toasts.reminderAddedInAppOnly,
      );
    },
    [
      premiereReminders,
      showToast,
      t.toasts.reminderAdded,
      t.toasts.reminderAddedInAppOnly,
      t.toasts.reminderRemoved,
    ],
  );

  const handleDismissPremiereAlert = useCallback(
    (movieId: string, stage: PremiereReminderStage) => {
      setPremiereReminders((prev) =>
        prev.map((r) => (r.movieId === movieId ? {...r, dismissedStage: stage} : r)),
      );
    },
    [],
  );

  const handleRequestNotificationPermission = useCallback(async () => {
    const next = await requestBrowserNotificationPermission();
    setNotificationPermission(next);
    if (next === 'granted') {
      showToast(t.toasts.notificationsEnabled);
    }
  }, [showToast, t.toasts.notificationsEnabled]);

  const handleClearPremiereReminders = useCallback(() => {
    setPremiereReminders([]);
    showToast(t.toasts.remindersCleared);
  }, [showToast, t.toasts.remindersCleared]);

  const handleSyncLetterboxd = useCallback(
    async (rawUsername: string) => {
      const clean = sanitizeLetterboxdUsername(rawUsername);
      if (!clean) {
        setLetterboxdError(t.settings.letterboxdNotFound);
        return;
      }
      setLetterboxdLoading(true);
      setLetterboxdError(null);
      try {
        const feed = await fetchLetterboxdFeed(clean);
        setLetterboxdEntries(feed.entries);
        updatePrefs({letterboxdUsername: feed.username});

        if (feed.entries.length > 0) {
          setWatchlist((prev) =>
            prev.filter((m) => !findLetterboxdMatch(feed.entries, m.title, m.originalTitle)),
          );
        }
        showToast(`${t.toasts.letterboxdSynced} (${feed.entries.length})`);
      } catch (err) {
        if (err instanceof Error && err.message === 'USER_NOT_FOUND') {
          setLetterboxdError(t.settings.letterboxdNotFound);
        } else {
          setLetterboxdError(t.settings.letterboxdError);
        }
      } finally {
        setLetterboxdLoading(false);
      }
    },
    [
      showToast,
      t.settings.letterboxdError,
      t.settings.letterboxdNotFound,
      t.toasts.letterboxdSynced,
      updatePrefs,
    ],
  );

  const handleDisconnectLetterboxd = useCallback(() => {
    clearCachedLetterboxd();
    setLetterboxdEntries([]);
    setLetterboxdError(null);
    updatePrefs({letterboxdUsername: undefined});
    showToast(t.toasts.letterboxdDisconnected);
  }, [showToast, t.toasts.letterboxdDisconnected, updatePrefs]);

  const handleSelectCity = (region: RegionScope) => {
    if (region === 'all') {
      updatePrefs({
        selectedCity: 'all',
        selectedTheaterId: 'all',
      });
      return;
    }
    const cityTheaters = catalog.theaters.filter((th) => th.cityId === region);
    const pinnedInCity = cityTheaters.find((th) => prefs.favoriteTheaterIds.includes(th.id));
    updatePrefs({
      selectedCity: region,
      selectedTheaterId: pinnedInCity ? pinnedInCity.id : 'all',
    });
  };

  const handleToggleFavorite = (theaterId: string) => {
    const exists = prefs.favoriteTheaterIds.includes(theaterId);
    const next = exists
      ? prefs.favoriteTheaterIds.filter((id) => id !== theaterId)
      : [...prefs.favoriteTheaterIds, theaterId];
    updatePrefs({favoriteTheaterIds: next});
    showToast(exists ? t.toasts.favoriteRemoved : t.toasts.favoriteAdded);
  };

  const handleOpenImport = (mode: TicketImportMode = 'qr_image') => {
    setEditingTicket(null);
    setImportPrefill(null);
    setImportMode(mode);
    setImportModalOpen(true);
  };

  const handleEditTicket = (ticket: StoredTicket) => {
    setImportPrefill(null);
    setEditingTicket(ticket);
    setImportMode('manual');
    setImportModalOpen(true);
  };

  const handleSaveTicket = (ticket: StoredTicket, isEdit: boolean) => {
    if (isEdit) {
      setTickets((prev) => prev.map((tk) => (tk.id === ticket.id ? ticket : tk)));
      if (activePassTicket?.id === ticket.id) {
        setActivePassTicket(ticket);
      }
      showToast(t.toasts.ticketUpdated);
    } else {
      setTickets((prev) => [ticket, ...prev]);
      showToast(t.toasts.ticketSaved);
    }
  };

  const handleUpdateTicketSeen = (id: string, watched: boolean, rating?: number) => {
    setTickets((prev) =>
      prev.map((tk) =>
        tk.id === id
          ? {...tk, watched, userRating: watched ? rating : undefined}
          : tk,
      ),
    );
    if (watched) {
      showToast(t.toasts.ticketMarkedSeen);
    }
  };

  const handleDeleteTicket = (id: string) => {
    setTickets((prev) => prev.filter((tk) => tk.id !== id));
    if (activePassTicket?.id === id) {
      setActivePassTicket(null);
    }
    showToast(t.toasts.ticketDeleted);
  };

  const handleOpenTheaterShowtimes = (theater: Theater) => {
    updatePrefs({
      selectedCity: theater.cityId,
      selectedTheaterId: theater.id,
    });
    setActiveTab('showtimes');
  };

  const handleWipeAllData = () => {
    eraseAllLocalData();
    setTickets([]);
    setWatchlist([]);
    setPremiereReminders([]);
    setLetterboxdEntries([]);
    setLetterboxdError(null);
    setPrefs(DEFAULT_PREFERENCES);
    showToast(t.toasts.dataWiped);
  };

  const handleQuickToggleLanguage = () => {
    updatePrefs({language: lang === 'sv' ? 'en' : 'sv'});
  };

  const nextUpcomingTicket = useMemo(() => {
    const upcoming = tickets.filter(isTicketUpcoming);
    upcoming.sort((a, b) => `${a.dateISO} ${a.time}`.localeCompare(`${b.dateISO} ${b.time}`));
    return upcoming[0] || null;
  }, [tickets]);

  const seenTicketTitles = useMemo(
    () => tickets.filter((tk) => tk.watched).map((tk) => tk.movieTitle),
    [tickets],
  );

  const activePremiereAlerts = useMemo(() => {
    const now = new Date(reminderCheckTick);
    const alerts: {reminder: PremiereReminder; stage: PremiereReminderStage}[] = [];
    for (const reminder of premiereReminders) {
      const stage = getPremiereReminderStage(reminder.releaseDateISO, now);
      if (stage && reminder.dismissedStage !== stage) {
        alerts.push({reminder, stage});
      }
    }
    alerts.sort((a, b) => {
      if (a.stage === b.stage) return a.reminder.title.localeCompare(b.reminder.title);
      return a.stage === 'premiere_day' ? -1 : 1;
    });
    return alerts;
  }, [premiereReminders, reminderCheckTick]);

  const defaultScannerTheater = useMemo(() => {
    if (prefs.selectedTheaterId && prefs.selectedTheaterId !== 'all') {
      const exact = catalog.theaters.find((th) => th.id === prefs.selectedTheaterId);
      if (exact) return exact;
    }
    const favorite = catalog.theaters.find((th) => prefs.favoriteTheaterIds.includes(th.id));
    if (favorite) return favorite;
    if (prefs.selectedCity !== 'all') {
      const cityMatch = catalog.theaters.find((th) => th.cityId === prefs.selectedCity);
      if (cityMatch) return cityMatch;
    }
    return catalog.theaters[0] || null;
  }, [catalog.theaters, prefs.favoriteTheaterIds, prefs.selectedCity, prefs.selectedTheaterId]);

  const navItems: {id: AppTab; label: string; icon: typeof CalendarClock}[] = [
    {id: 'showtimes', label: t.nav.showtimes, icon: CalendarClock},
    {id: 'tickets', label: t.nav.tickets, icon: Ticket},
    {id: 'theaters', label: t.nav.theaters, icon: Building2},
    {id: 'settings', label: t.nav.settings, icon: Settings},
  ];

  return (
    <MotionConfig reducedMotion={deviceProfile.isLiteDevice ? 'always' : 'user'}>
      <div className="relative min-h-screen-safe bg-[#F2F3F7] dark:bg-[#0D0D10] text-[#141417] dark:text-[#F5F5F7] transition-colors duration-200">
        <div aria-hidden="true" className="spatial-ambient" />

        <div className="relative z-10">
          {/* Desktop floating frosted spatial bar */}
          <div className="hidden md:block sticky top-3 z-30 px-4 lg:px-6 pointer-events-none">
            <header className="pointer-events-auto max-w-6xl mx-auto rounded-2xl glass-bar transition-colors duration-200">
              <div className="px-4 lg:px-5 h-[60px] flex items-center justify-between gap-5">
                <button
                  type="button"
                  onClick={() => setActiveTab('showtimes')}
                  className="flex items-center gap-2.5 text-[16px] font-bold tracking-tight text-[#141417] dark:text-[#F5F5F7] whitespace-nowrap shrink-0 rounded-xl px-1.5 py-1 hover:opacity-90 transition-opacity cursor-pointer"
                >
                  <img
                    src="/pwa-192x192.png"
                    alt="Filmstaden Lite"
                    className="w-7 h-7 rounded-lg object-cover shrink-0 shadow-xs"
                  />
                  <span>{t.appName}</span>
                </button>

                <nav
                  aria-label="Main navigation"
                  className="flex items-center gap-1 p-1 rounded-xl glass-track"
                >
                  {navItems.map((item) => {
                    const active = activeTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setActiveTab(item.id)}
                        className={`relative px-3.5 py-1.5 rounded-lg text-[13px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                          active
                            ? 'text-[#141417] dark:text-[#F5F5F7]'
                            : 'text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7]'
                        }`}
                      >
                        {active && (
                          <motion.span
                            layoutId="desktop-nav-capsule"
                            transition={{type: 'spring', stiffness: 460, damping: 34}}
                            className="absolute inset-0 rounded-lg bg-white/95 dark:bg-white/[0.13] border border-black/[0.06] dark:border-white/[0.12] shadow-xs"
                          />
                        )}
                        <span className="relative z-10">{item.label}</span>
                      </button>
                    );
                  })}
                </nav>

                <div className="flex items-center gap-2 shrink-0">
                  <div className="relative w-44 lg:w-60">
                    <Search className="w-4 h-4 text-[#71717A] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      ref={desktopSearchRef}
                      type="search"
                      value={movieSearchQuery}
                      onChange={(e) => handleHeaderSearchChange(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          if (movieSearchQuery) {
                            e.preventDefault();
                            setMovieSearchQuery('');
                          } else {
                            desktopSearchRef.current?.blur();
                          }
                        }
                      }}
                      placeholder={t.nav.searchPlaceholder}
                      aria-label={t.nav.openSearch}
                      className="w-full h-9 pl-9 pr-8 rounded-xl glass-control text-sm text-[#141417] dark:text-[#F5F5F7] placeholder:text-[#71717A] focus:border-[#C81E2B] focus:outline-none transition-colors"
                    />
                    {movieSearchQuery ? (
                      <button
                        type="button"
                        onClick={() => setMovieSearchQuery('')}
                        aria-label={t.showtimes.clearSearch}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 w-7 h-7 flex items-center justify-center rounded-lg text-[#71717A] hover:text-[#141417] dark:hover:text-white cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    ) : (
                      <kbd
                        aria-hidden="true"
                        className="hidden lg:inline-flex items-center justify-center absolute right-2.5 top-1/2 -translate-y-1/2 px-1.5 h-5 rounded border border-black/10 dark:border-white/10 text-[10px] font-mono text-[#71717A] pointer-events-none"
                      >
                        /
                      </kbd>
                    )}
                  </div>

                  <motion.button
                    type="button"
                    whileTap={{scale: 0.92}}
                    onClick={handleQuickToggleTheme}
                    aria-label={isDark ? t.nav.switchToLight : t.nav.switchToDark}
                    title={isDark ? t.nav.switchToLight : t.nav.switchToDark}
                    className="w-9 h-9 rounded-xl glass-control flex items-center justify-center text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7] transition-colors cursor-pointer"
                  >
                    <AnimatePresence mode="wait" initial={false}>
                      <motion.span
                        key={isDark ? 'sun' : 'moon'}
                        initial={{rotate: -45, opacity: 0, scale: 0.8}}
                        animate={{rotate: 0, opacity: 1, scale: 1}}
                        exit={{rotate: 45, opacity: 0, scale: 0.8}}
                        transition={{duration: 0.16}}
                        className="flex items-center justify-center"
                      >
                        {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                      </motion.span>
                    </AnimatePresence>
                  </motion.button>

                  <motion.button
                    type="button"
                    whileTap={{scale: 0.97}}
                    onClick={() => handleOpenImport('qr_image')}
                    className="h-9 px-3.5 rounded-xl btn-spatial-primary text-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>{t.nav.addTicket}</span>
                  </motion.button>
                </div>
              </div>
            </header>
          </div>

          {/* Mobile frosted spatial header */}
          <header className="md:hidden sticky top-0 z-30 mobile-header-top px-safe glass-bar border-x-0 border-t-0 transition-colors duration-200">
            <div className="h-[48px] px-3.5 flex items-center justify-between">
              <AnimatePresence mode="wait" initial={false}>
                {mobileSearchOpen ? (
                  <motion.form
                    key="mobile-header-search"
                    initial={{opacity: 0, x: 10}}
                    animate={{opacity: 1, x: 0}}
                    exit={{opacity: 0, x: 10}}
                    transition={{duration: 0.16, ease: 'easeOut'}}
                    onSubmit={(e) => {
                      e.preventDefault();
                      mobileSearchRef.current?.blur();
                    }}
                    className="flex items-center gap-1.5 w-full"
                  >
                    <div className="relative flex-1">
                      <Search className="w-4 h-4 text-[#C81E2B] dark:text-[#FF7A85] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        ref={mobileSearchRef}
                        type="search"
                        enterKeyHint="search"
                        value={movieSearchQuery}
                        onChange={(e) => handleHeaderSearchChange(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            e.preventDefault();
                            if (movieSearchQuery) {
                              setMovieSearchQuery('');
                            } else {
                              setMobileSearchOpen(false);
                            }
                          }
                        }}
                        placeholder={t.nav.searchPlaceholder}
                        aria-label={t.nav.openSearch}
                        className="w-full h-10 pl-9 pr-9 rounded-xl glass-control border-[#C81E2B]/55 dark:border-[#FF7A85]/50 text-sm text-[#141417] dark:text-[#F5F5F7] placeholder:text-[#71717A] focus:outline-none focus:border-[#C81E2B]"
                      />
                      {movieSearchQuery && (
                        <button
                          type="button"
                          onClick={() => {
                            setMovieSearchQuery('');
                            mobileSearchRef.current?.focus();
                          }}
                          aria-label={t.showtimes.clearSearch}
                          className="absolute right-1 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center rounded-lg text-[#71717A] hover:text-[#141417] dark:hover:text-white cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                    <motion.button
                      type="button"
                      whileTap={{scale: 0.9}}
                      onClick={() => setMobileSearchOpen(false)}
                      aria-label={t.nav.closeSearch}
                      className="min-h-[44px] px-2.5 rounded-xl flex items-center justify-center text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7] shrink-0 cursor-pointer"
                    >
                      {t.settings.closeBtn}
                    </motion.button>
                  </motion.form>
                ) : (
                  <motion.div
                    key="mobile-header-default"
                    initial={{opacity: 0, x: -8}}
                    animate={{opacity: 1, x: 0}}
                    exit={{opacity: 0, x: -8}}
                    transition={{duration: 0.14, ease: 'easeOut'}}
                    className="flex items-center justify-between w-full gap-2"
                  >
                    <button
                      type="button"
                      onClick={() => setActiveTab('showtimes')}
                      className="flex items-center gap-2 text-[15px] font-bold tracking-tight text-[#141417] dark:text-[#F5F5F7] whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <img
                        src="/pwa-192x192.png"
                        alt="Filmstaden Lite"
                        className="w-6 h-6 rounded-md object-cover shrink-0 shadow-xs"
                      />
                      <span>{t.appName}</span>
                    </button>

                    <div className="flex items-center gap-0.5">
                      <motion.button
                        type="button"
                        whileTap={{scale: 0.9}}
                        onClick={() => setMobileSearchOpen(true)}
                        aria-label={t.nav.openSearch}
                        className={`relative min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
                          movieSearchQuery.trim()
                            ? 'text-[#C81E2B] dark:text-[#FF7A85]'
                            : 'text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7]'
                        }`}
                      >
                        <Search className="w-4 h-4" />
                        {movieSearchQuery.trim() && (
                          <span
                            aria-hidden="true"
                            className="absolute top-2.5 right-2.5 w-1.5 h-1.5 rounded-full bg-[#C81E2B] dark:bg-[#FF7A85]"
                          />
                        )}
                      </motion.button>

                      <motion.button
                        type="button"
                        whileTap={{scale: 0.9}}
                        onClick={handleQuickToggleTheme}
                        aria-label={isDark ? t.nav.switchToLight : t.nav.switchToDark}
                        className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7] cursor-pointer"
                      >
                        {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                      </motion.button>

                      <button
                        type="button"
                        onClick={handleQuickToggleLanguage}
                        aria-label={t.settings.languageTitle}
                        className="min-h-[44px] min-w-[44px] px-2 rounded-xl flex items-center justify-center gap-1 text-xs font-semibold text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7] cursor-pointer"
                      >
                        <Languages className="w-4 h-4" />
                        <span className="uppercase">{lang}</span>
                      </button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </header>

          <AnimatePresence>
            {!isOnline && (
              <motion.div
                role="status"
                initial={{opacity: 0, height: 0}}
                animate={{opacity: 1, height: 'auto'}}
                exit={{opacity: 0, height: 0}}
                className="overflow-hidden bg-amber-500/14 backdrop-blur-md border-b border-amber-500/25 text-amber-900 dark:text-amber-200"
              >
                <div className="max-w-6xl mx-auto px-4 md:px-6 py-2.5 flex items-center gap-2.5 text-xs">
                  <WifiOff className="w-4 h-4 shrink-0" />
                  <p>
                    <strong className="font-semibold">{t.offline.bannerTitle}:</strong>{' '}
                    {t.offline.bannerBody}
                  </p>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          <AnimatePresence>
            {!isFdroidBuild() &&
              isOnline &&
              !liveUpdate.dismissed &&
              (liveUpdate.status === 'available' || liveUpdate.status === 'updating') && (
                <motion.div
                  role="status"
                  initial={{opacity: 0, height: 0}}
                  animate={{opacity: 1, height: 'auto'}}
                  exit={{opacity: 0, height: 0}}
                  className="overflow-hidden bg-[#C81E2B]/10 dark:bg-[#C81E2B]/18 backdrop-blur-md border-b border-[#C81E2B]/25 text-[#141417] dark:text-[#F5F5F7]"
                >
                  <div className="max-w-6xl mx-auto px-4 md:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2.5 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <Download className="w-4 h-4 text-[#C81E2B] dark:text-[#FF7A85] shrink-0" />
                      <p className="truncate">
                        <strong className="font-semibold">
                          {t.settings.liveUpdateBannerTitle}
                          {liveUpdate.availableVersion ? ` (v${liveUpdate.availableVersion})` : ''}:
                        </strong>{' '}
                        <span className="text-[#52525B] dark:text-[#D4D4D8]">
                          {t.settings.liveUpdateBannerBody}
                        </span>
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={liveUpdate.status === 'updating'}
                        onClick={() => {
                          void liveUpdate.applyUpdate();
                        }}
                        className="min-h-[34px] px-3 rounded-lg btn-spatial-primary disabled:opacity-70 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        {liveUpdate.status === 'updating' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Download className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {liveUpdate.status === 'updating'
                            ? t.settings.liveUpdateUpdatingBtn
                            : t.settings.liveUpdateApplyBtn}
                        </span>
                      </button>
                      {liveUpdate.status !== 'updating' && (
                        <button
                          type="button"
                          onClick={liveUpdate.dismissBanner}
                          aria-label={t.settings.closeBtn}
                          className="min-h-[34px] min-w-[34px] rounded-lg flex items-center justify-center text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7] cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </motion.div>
              )}
          </AnimatePresence>

          <main className="max-w-6xl mx-auto px-3.5 sm:px-4 md:px-6 pt-3 main-pb-safe md:pt-7 md:pb-10">
            <AnimatePresence mode="wait">
              <motion.div
                key={activeTab}
                initial={{opacity: 0, y: 8, scale: 0.992}}
                animate={{opacity: 1, y: 0, scale: 1}}
                exit={{opacity: 0, y: -4, scale: 0.996}}
                transition={{duration: 0.18, ease: [0.16, 1, 0.3, 1]}}
              >
                {activeTab === 'showtimes' && (
                  <ShowtimesView
                    catalog={catalog}
                    lang={lang}
                    t={t}
                    isOnline={isOnline}
                    searchQuery={movieSearchQuery}
                    onSearchQueryChange={handleHeaderSearchChange}
                    onFocusHeaderSearch={() => {
                      if (window.innerWidth >= 768) {
                        desktopSearchRef.current?.focus();
                      } else {
                        setMobileSearchOpen(true);
                      }
                    }}
                    selectedCity={prefs.selectedCity}
                    selectedTheaterId={prefs.selectedTheaterId}
                    favoriteTheaterIds={prefs.favoriteTheaterIds}
                    upcomingTicket={nextUpcomingTicket}
                    watchlist={watchlist}
                    premiereReminders={premiereReminders}
                    activePremiereAlerts={activePremiereAlerts}
                    letterboxdEntries={letterboxdEntries}
                    seenTicketTitles={seenTicketTitles}
                    onToggleWatchlist={handleToggleWatchlist}
                    onHealWatchlistMedia={handleHealWatchlistMedia}
                    onTogglePremiereReminder={handleTogglePremiereReminder}
                    onDismissPremiereAlert={handleDismissPremiereAlert}
                    privacyBlurDefault={prefs.privacyBlurDefault}
                    trailerMode={prefs.trailerMode}
                    trailerMuted={prefs.trailerMuted}
                    movieViewMode={prefs.movieViewMode}
                    onChangeTrailerMode={(mode) => updatePrefs({trailerMode: mode})}
                    onToggleTrailerMuted={() => updatePrefs({trailerMuted: !prefs.trailerMuted})}
                    onChangeMovieViewMode={(mode) => updatePrefs({movieViewMode: mode})}
                    onSelectCity={handleSelectCity}
                    onSelectTheater={(theaterId) => updatePrefs({selectedTheaterId: theaterId})}
                    onToggleFavorite={handleToggleFavorite}
                    onOpenTicketPass={(tk) => setActivePassTicket(tk)}
                    onGoToTickets={() => setActiveTab('tickets')}
                    onStartCheckout={(ctx) => setCheckoutContext(ctx)}
                    onSaveTicketFromScreening={(prefill) => {
                      setEditingTicket(null);
                      setImportPrefill(prefill);
                      setImportMode('qr_image');
                      setImportModalOpen(true);
                    }}
                  />
                )}

                {activeTab === 'tickets' && (
                  <TicketsView
                    tickets={tickets}
                    letterboxdEntries={letterboxdEntries}
                    lang={lang}
                    t={t}
                    privacyBlurDefault={prefs.privacyBlurDefault}
                    onOpenImport={handleOpenImport}
                    onOpenLiveScanner={() => setLiveScannerOpen(true)}
                    onEditTicket={handleEditTicket}
                    onUpdateTicketSeen={handleUpdateTicketSeen}
                    onOpenPass={(tk) => setActivePassTicket(tk)}
                    onDeleteTicket={handleDeleteTicket}
                  />
                )}

                {activeTab === 'theaters' && (
                  <TheatersView
                    theaters={catalog.theaters}
                    favoriteTheaterIds={prefs.favoriteTheaterIds}
                    lang={lang}
                    t={t}
                    onToggleFavorite={handleToggleFavorite}
                    onOpenTheaterShowtimes={handleOpenTheaterShowtimes}
                  />
                )}

                {activeTab === 'settings' && (
                  <SettingsView
                    prefs={prefs}
                    isDark={isDark}
                    lang={lang}
                    t={t}
                    isOnline={isOnline}
                    isInstallable={isInstallable}
                    isInstalled={isInstalled}
                    isIOS={isIOS}
                    liveUpdate={liveUpdate}
                    letterboxdCount={letterboxdEntries.length}
                    letterboxdLoading={letterboxdLoading}
                    letterboxdError={letterboxdError}
                    premiereRemindersCount={premiereReminders.length}
                    notificationPermission={notificationPermission}
                    onRequestNotificationPermission={handleRequestNotificationPermission}
                    onClearPremiereReminders={handleClearPremiereReminders}
                    onSyncLetterboxd={handleSyncLetterboxd}
                    onDisconnectLetterboxd={handleDisconnectLetterboxd}
                    onInstallApp={install}
                    onUpdatePrefs={updatePrefs}
                    onWipeAllData={handleWipeAllData}
                    onNotify={showToast}
                  />
                )}
              </motion.div>
            </AnimatePresence>
          </main>

          {/* Mobile floating frosted glass dock */}
          <nav
            aria-label="Mobile navigation"
            className="md:hidden fixed dock-bottom-safe left-3 right-3 z-40 rounded-2xl glass-bar px-1.5 py-1 transition-colors duration-200"
          >
            <div className="grid grid-cols-4 h-[52px] gap-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    className={`relative flex flex-col items-center justify-center gap-0.5 min-h-[44px] rounded-xl transition-colors cursor-pointer ${
                      active
                        ? 'text-[#C81E2B] dark:text-[#FF7A85]'
                        : 'text-[#52525B] dark:text-[#A1A1AA]'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="mobile-nav-capsule"
                        transition={{type: 'spring', stiffness: 460, damping: 34}}
                        className="absolute inset-0 rounded-xl bg-[#C81E2B]/10 dark:bg-white/[0.11] border border-[#C81E2B]/20 dark:border-white/[0.12]"
                      />
                    )}
                    <Icon
                      className="relative z-10 w-[20px] h-[20px]"
                      strokeWidth={active ? 2.25 : 1.8}
                    />
                    <span className="relative z-10 text-[10px] font-medium tracking-tight truncate max-w-[74px]">
                      {item.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </nav>

          <LiveQrScannerModal
            open={liveScannerOpen}
            tickets={tickets}
            theaters={catalog.theaters}
            defaultTheater={defaultScannerTheater}
            lang={lang}
            t={t}
            onClose={() => setLiveScannerOpen(false)}
            onImportTicket={(ticket) => handleSaveTicket(ticket, false)}
            onEditTicket={(ticket) => handleEditTicket(ticket)}
            onOpenPass={(ticket) => setActivePassTicket(ticket)}
            onSwitchToFileImport={() => {
              setLiveScannerOpen(false);
              handleOpenImport('qr_image');
            }}
          />

          <TicketImportModal
            open={importModalOpen}
            initialMode={importMode}
            editingTicket={editingTicket}
            prefill={importPrefill}
            theaters={catalog.theaters}
            lang={lang}
            t={t}
            onClose={() => {
              setImportModalOpen(false);
              setEditingTicket(null);
            }}
            onSave={handleSaveTicket}
          />

          <TicketPassModal
            ticket={activePassTicket}
            lang={lang}
            t={t}
            privacyBlurDefault={prefs.privacyBlurDefault}
            pinHash={prefs.pinHash}
            pinSalt={prefs.pinSalt}
            onClose={() => setActivePassTicket(null)}
          />

          <InteractiveCheckoutModal
            context={checkoutContext}
            theaters={catalog.theaters}
            lang={lang}
            t={t}
            hapticsMode={prefs.hapticsMode}
            hapticsStrength={prefs.hapticsStrength}
            seatSoundEnabled={prefs.seatSoundEnabled}
            onClose={() => setCheckoutContext(null)}
            onImportPurchasedTicket={(prefill) => {
              setEditingTicket(null);
              setImportPrefill(prefill);
              setImportMode('qr_image');
              setImportModalOpen(true);
            }}
          />

          <AnimatePresence>
            {toast && (
              <motion.div
                role="status"
                aria-live="polite"
                initial={{opacity: 0, y: 16, scale: 0.96}}
                animate={{opacity: 1, y: 0, scale: 1}}
                exit={{opacity: 0, y: 12, scale: 0.96}}
                transition={{duration: 0.18, ease: [0.16, 1, 0.3, 1]}}
                className="fixed toast-bottom-safe md:bottom-6 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-2xl bg-[#141417]/92 dark:bg-[#F5F5F7]/92 backdrop-blur-xl border border-white/15 dark:border-black/10 text-white dark:text-[#111113] text-xs font-medium shadow-xl whitespace-nowrap"
              >
                {toast}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </MotionConfig>
  );
}
