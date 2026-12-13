import {
  Building2,
  CalendarClock,
  Languages,
  Plus,
  Settings,
  Ticket,
  WifiOff,
} from 'lucide-react';
import {useCallback, useEffect, useMemo, useState} from 'react';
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
import {loadCatalog, resetCustomCatalog, saveCustomCatalog} from './data/catalog';
import {useOnlineStatus, usePWAInstall} from './hooks/usePWA';
import {resolveLanguage, translations} from './i18n/translations';
import {downloadCalendarIcs} from './services/calendar';
import {
  DEFAULT_PREFERENCES,
  eraseAllLocalData,
  exportLocalBackupJson,
  isTicketUpcoming,
  loadPreferences,
  loadTickets,
  parseLocalBackupJson,
  savePreferences,
  saveTickets,
} from './services/vault';
import type {AppTab, CityId, StoredTicket, Theater, UserPreferences} from './types/cinema';

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('showtimes');
  const [prefs, setPrefs] = useState<UserPreferences>(() => loadPreferences());
  const [tickets, setTickets] = useState<StoredTicket[]>(() => loadTickets());
  const [{catalog, isCustom: isCustomCatalog}, setCatalogState] = useState(() => loadCatalog());
  const [simulatedOffline, setSimulatedOffline] = useState(false);

  const [importModalOpen, setImportModalOpen] = useState(false);
  const [liveScannerOpen, setLiveScannerOpen] = useState(false);
  const [importMode, setImportMode] = useState<TicketImportMode>('qr_image');
  const [importPrefill, setImportPrefill] = useState<TicketImportPrefill | null>(null);
  const [editingTicket, setEditingTicket] = useState<StoredTicket | null>(null);
  const [activePassTicket, setActivePassTicket] = useState<StoredTicket | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();
  const isOnline = useOnlineStatus(simulatedOffline);

  const lang = useMemo(() => resolveLanguage(prefs.language), [prefs.language]);
  const t = translations[lang];

  const showToast = useCallback((message: string) => {
    setToast(message);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 2800);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // Sync HTML language attribute
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  // Sync Dark / Light / System theme with Tailwind v4 @custom-variant dark
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');

    const applyTheme = () => {
      const useDark =
        prefs.theme === 'dark' || (prefs.theme === 'system' && media.matches);
      document.documentElement.classList.toggle('dark', useDark);
      const themeMeta = document.querySelector('meta[name="theme-color"]');
      if (themeMeta) {
        themeMeta.setAttribute('content', useDark ? '#111113' : '#F6F6F8');
      }
    };

    applyTheme();
    media.addEventListener('change', applyTheme);
    return () => media.removeEventListener('change', applyTheme);
  }, [prefs.theme]);

  // Persist preferences locally
  useEffect(() => {
    savePreferences(prefs);
  }, [prefs]);

  // Persist tickets locally
  useEffect(() => {
    saveTickets(tickets);
  }, [tickets]);

  const updatePrefs = useCallback((patch: Partial<UserPreferences>) => {
    setPrefs((prev) => ({...prev, ...patch}));
  }, []);

  const handleSelectCity = (city: CityId) => {
    const cityTheaters = catalog.theaters.filter((th) => th.cityId === city);
    const pinnedInCity = cityTheaters.find((th) => prefs.favoriteTheaterIds.includes(th.id));
    updatePrefs({
      selectedCity: city,
      selectedTheaterId: pinnedInCity ? pinnedInCity.id : cityTheaters[0]?.id || 'all',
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

  const handleDeleteTicket = (id: string) => {
    setTickets((prev) => prev.filter((tk) => tk.id !== id));
    if (activePassTicket?.id === id) {
      setActivePassTicket(null);
    }
    showToast(t.toasts.ticketDeleted);
  };

  const handleExportTicketCalendar = (ticket: StoredTicket) => {
    const location = ticket.cityLabel
      ? `${ticket.theaterName}, ${ticket.cityLabel}`
      : ticket.theaterName;
    const seatDetails = `${t.tickets.hallLabel} ${ticket.hall}, ${t.tickets.rowLabel} ${ticket.row}, ${t.tickets.seatLabel} ${ticket.seat}`;
    downloadCalendarIcs({
      title: ticket.movieTitle,
      location,
      description: `${seatDetails} (${t.tickets.bookingRefLabel}: ${ticket.bookingRef})`,
      dateISO: ticket.dateISO,
      time: ticket.time,
      durationMinutes: 130,
    });
    showToast(t.toasts.calendarDownloaded);
  };

  const handleOpenTheaterShowtimes = (theater: Theater) => {
    updatePrefs({
      selectedCity: theater.cityId,
      selectedTheaterId: theater.id,
    });
    setActiveTab('showtimes');
  };

  const handleRestoreBackupJson = (rawJson: string) => {
    try {
      const restored = parseLocalBackupJson(rawJson);
      setTickets((prev) => {
        const byId = new Map(prev.map((tk) => [tk.id, tk]));
        for (const tk of restored.tickets) {
          byId.set(tk.id, tk);
        }
        return Array.from(byId.values()).sort((a, b) => b.createdAt - a.createdAt);
      });
      if (restored.preferences) {
        updatePrefs(restored.preferences);
      }
      showToast(`${t.toasts.backupRestored} (${restored.tickets.length})`);
    } catch {
      showToast(t.toasts.backupRestoreError);
    }
  };

  const handleImportScheduleJson = (rawJson: string) => {
    try {
      const next = saveCustomCatalog(rawJson);
      setCatalogState({catalog: next, isCustom: true});
      showToast(t.toasts.scheduleImported);
    } catch {
      showToast(t.toasts.scheduleImportError);
    }
  };

  const handleResetSchedule = () => {
    const next = resetCustomCatalog();
    setCatalogState({catalog: next, isCustom: false});
    showToast(t.toasts.scheduleReset);
  };

  const handleWipeAllData = () => {
    eraseAllLocalData();
    setTickets([]);
    setPrefs(DEFAULT_PREFERENCES);
    setCatalogState({catalog: resetCustomCatalog(), isCustom: false});
    setSimulatedOffline(false);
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

  const defaultScannerTheater = useMemo(() => {
    if (prefs.selectedTheaterId && prefs.selectedTheaterId !== 'all') {
      const exact = catalog.theaters.find((th) => th.id === prefs.selectedTheaterId);
      if (exact) return exact;
    }
    const favorite = catalog.theaters.find((th) => prefs.favoriteTheaterIds.includes(th.id));
    if (favorite) return favorite;
    return catalog.theaters.find((th) => th.cityId === prefs.selectedCity) || catalog.theaters[0] || null;
  }, [catalog.theaters, prefs.favoriteTheaterIds, prefs.selectedCity, prefs.selectedTheaterId]);

  const navItems: {id: AppTab; label: string; icon: typeof CalendarClock}[] = [
    {id: 'showtimes', label: t.nav.showtimes, icon: CalendarClock},
    {id: 'tickets', label: t.nav.tickets, icon: Ticket},
    {id: 'theaters', label: t.nav.theaters, icon: Building2},
    {id: 'settings', label: t.nav.settings, icon: Settings},
  ];

  return (
    <div className="min-h-screen bg-[#F6F6F8] dark:bg-[#111113] text-[#141417] dark:text-[#F5F5F7] transition-colors">
      {/* Desktop Top Bar (3-Zone Contract) */}
      <header className="hidden md:block sticky top-0 z-30 bg-[#F6F6F8]/90 dark:bg-[#111113]/90 backdrop-blur-md border-b border-black/[0.08] dark:border-white/[0.08]">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Brand Title */}
          <button
            type="button"
            onClick={() => setActiveTab('showtimes')}
            className="flex items-center gap-2.5 text-lg font-bold tracking-tight text-[#141417] dark:text-[#F5F5F7] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <img
              src="/pwa-192x192.png"
              alt="Filmstaden Lite"
              className="w-8 h-8 rounded-lg object-cover shrink-0"
            />
            <span>{t.appName}</span>
          </button>

          {/* Zone 2: 4 Clean Single-Line Nav Links */}
          <nav aria-label="Main navigation" className="flex items-center gap-7">
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`relative py-2 text-sm font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active
                      ? 'text-[#141417] dark:text-[#F5F5F7]'
                      : 'text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7]'
                  }`}
                >
                  {item.label}
                  {active && (
                    <span className="absolute left-0 right-0 -bottom-[13px] h-0.5 bg-[#C81E2B] rounded-full" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: 1 Primary Action */}
          <button
            type="button"
            onClick={() => handleOpenImport('qr_image')}
            className="min-h-[40px] px-4 rounded-xl bg-[#C81E2B] hover:bg-[#B01824] text-white text-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{t.nav.addTicket}</span>
          </button>
        </div>
      </header>

      {/* Mobile Compact Top Header (52px) */}
      <header className="md:hidden sticky top-0 z-30 h-[52px] px-4 flex items-center justify-between bg-[#F6F6F8]/95 dark:bg-[#111113]/95 backdrop-blur-md border-b border-black/[0.08] dark:border-white/[0.08]">
        <button
          type="button"
          onClick={() => setActiveTab('showtimes')}
          className="flex items-center gap-2 text-base font-bold tracking-tight text-[#141417] dark:text-[#F5F5F7] whitespace-nowrap shrink-0 cursor-pointer"
        >
          <img
            src="/pwa-192x192.png"
            alt="Filmstaden Lite"
            className="w-7 h-7 rounded-lg object-cover shrink-0"
          />
          <span>{t.appName}</span>
        </button>

        <button
          type="button"
          onClick={handleQuickToggleLanguage}
          aria-label={t.settings.languageTitle}
          className="min-h-[44px] min-w-[44px] px-2.5 rounded-xl flex items-center justify-center gap-1.5 text-xs font-semibold text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7] cursor-pointer"
        >
          <Languages className="w-4 h-4" />
          <span className="uppercase">{lang}</span>
        </button>
      </header>

      {/* Offline Status Banner (Non-intrusive, explicit icon + text) */}
      {!isOnline && (
        <div
          role="status"
          className="bg-amber-500/15 border-b border-amber-500/25 text-amber-900 dark:text-amber-200"
        >
          <div className="max-w-6xl mx-auto px-4 md:px-6 py-2.5 flex items-center gap-2.5 text-xs">
            <WifiOff className="w-4 h-4 shrink-0" />
            <p>
              <strong className="font-semibold">{t.offline.bannerTitle}:</strong>{' '}
              {t.offline.bannerBody}
            </p>
          </div>
        </div>
      )}

      {/* Main Content Container */}
      <main className="max-w-6xl mx-auto px-4 md:px-6 pt-5 pb-24 md:py-8">
        {activeTab === 'showtimes' && (
          <ShowtimesView
            catalog={catalog}
            lang={lang}
            t={t}
            isOnline={isOnline}
            selectedCity={prefs.selectedCity}
            selectedTheaterId={prefs.selectedTheaterId}
            favoriteTheaterIds={prefs.favoriteTheaterIds}
            upcomingTicket={nextUpcomingTicket}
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
            onNotify={showToast}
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
            lang={lang}
            t={t}
            privacyBlurDefault={prefs.privacyBlurDefault}
            onOpenImport={handleOpenImport}
            onOpenLiveScanner={() => setLiveScannerOpen(true)}
            onEditTicket={handleEditTicket}
            onOpenPass={(tk) => setActivePassTicket(tk)}
            onExportCalendar={handleExportTicketCalendar}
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
            lang={lang}
            t={t}
            isOnline={isOnline}
            isInstallable={isInstallable}
            isInstalled={isInstalled}
            isIOS={isIOS}
            isCustomCatalog={isCustomCatalog}
            simulatedOffline={simulatedOffline}
            onInstallApp={install}
            onUpdatePrefs={updatePrefs}
            onToggleSimulatedOffline={() => setSimulatedOffline((v) => !v)}
            onExportBackup={() => {
              exportLocalBackupJson(tickets, prefs);
              showToast(t.toasts.backupExported);
            }}
            onRestoreBackupJson={handleRestoreBackupJson}
            onImportScheduleJson={handleImportScheduleJson}
            onResetSchedule={handleResetSchedule}
            onWipeAllData={handleWipeAllData}
            onNotify={showToast}
          />
        )}
      </main>

      {/* Mobile Bottom Tab Bar (Thumb Zone, 58px height) */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#F6F6F8]/95 dark:bg-[#111113]/95 backdrop-blur-md border-t border-black/[0.08] dark:border-white/[0.08] pb-safe"
      >
        <div className="grid grid-cols-4 h-[58px]">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] transition-colors cursor-pointer ${
                  active
                    ? 'text-[#C81E2B] dark:text-[#FF7A85]'
                    : 'text-[#52525B] dark:text-[#A1A1AA]'
                }`}
              >
                <Icon className="w-[21px] h-[21px]" strokeWidth={active ? 2.25 : 1.8} />
                <span className="text-[10px] font-medium tracking-tight truncate max-w-[78px]">
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Modals */}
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
        onExportCalendar={handleExportTicketCalendar}
        onClose={() => setActivePassTicket(null)}
      />

      {/* Completion Toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-xl bg-[#141417] dark:bg-[#F5F5F7] text-white dark:text-[#111113] text-xs font-medium shadow-lg whitespace-nowrap"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
