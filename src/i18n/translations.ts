import type {LanguageSetting, ResolvedLanguage} from '../types/cinema';

export function resolveLanguage(setting: LanguageSetting): ResolvedLanguage {
  if (setting === 'sv' || setting === 'en') {
    return setting;
  }
  if (typeof navigator !== 'undefined') {
    const langs = navigator.languages?.length ? navigator.languages : [navigator.language];
    for (const lang of langs) {
      if (lang && lang.toLowerCase().startsWith('sv')) {
        return 'sv';
      }
    }
  }
  return 'en';
}

export function getDateForOffset(dayOffset: number): Date {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  d.setDate(d.getDate() + dayOffset);
  return d;
}

export function toLocalISODate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatShortDayLabel(dayOffset: number, lang: ResolvedLanguage): {
  top: string;
  bottom: string;
} {
  const date = getDateForOffset(dayOffset);
  const locale = lang === 'sv' ? 'sv-SE' : 'en-GB';
  const dayNum = String(date.getDate());
  const monthShort = new Intl.DateTimeFormat(locale, {month: 'short'}).format(date).replace('.', '');

  if (dayOffset === 0) {
    return {
      top: lang === 'sv' ? 'Idag' : 'Today',
      bottom: `${dayNum} ${monthShort}`,
    };
  }
  if (dayOffset === 1) {
    return {
      top: lang === 'sv' ? 'Imorgon' : 'Tomorrow',
      bottom: `${dayNum} ${monthShort}`,
    };
  }
  const weekday = new Intl.DateTimeFormat(locale, {weekday: 'short'}).format(date).replace('.', '');
  const capitalized = weekday.charAt(0).toUpperCase() + weekday.slice(1);
  return {
    top: capitalized,
    bottom: `${dayNum} ${monthShort}`,
  };
}

export function formatFullDate(isoDate: string, lang: ResolvedLanguage): string {
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) {
    return isoDate;
  }
  const date = new Date(parts[0], parts[1] - 1, parts[2]);
  const todayISO = toLocalISODate(new Date());
  const tomorrowISO = toLocalISODate(getDateForOffset(1));
  const locale = lang === 'sv' ? 'sv-SE' : 'en-GB';
  const formatted = new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  })
    .format(date)
    .replace(/\./g, '');

  if (isoDate === todayISO) {
    return `${lang === 'sv' ? 'Idag' : 'Today'}, ${formatted}`;
  }
  if (isoDate === tomorrowISO) {
    return `${lang === 'sv' ? 'Imorgon' : 'Tomorrow'}, ${formatted}`;
  }
  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
}

export function formatRuntime(minutes: number, lang: ResolvedLanguage): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (lang === 'sv') {
    return h > 0 ? `${h} tim ${m} min` : `${m} min`;
  }
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export const translations = {
  sv: {
    appName: 'Filmstaden Lite',
    nav: {
      showtimes: 'Föreställningar',
      tickets: 'Mina biljetter',
      theaters: 'Biografer',
      settings: 'Inställningar',
      addTicket: 'Lägg till biljett',
    },
    offline: {
      bannerTitle: 'Offline-läge aktivt',
      bannerBody: 'Sparade biljetter och lokala föreställningstider fungerar som vanligt.',
      readyLabel: 'Tillgänglig offline',
      simulateOffline: 'Simulera offline-läge (test)',
      simulateHint: 'Testa biljettvisning och lokalt schema utan nätverk.',
    },
    showtimes: {
      headingToday: 'Föreställningar & biografer',
      headingForDate: 'Importerat schema',
      allTheatersInCity: 'Alla biografer i',
      searchPlaceholder: 'Sök filmer, regissör eller genre i hela katalogen...',
      searchActionBtn: 'filmstaden.se',
      clearSearch: 'Rensa sökning',
      allFormats: 'Alla format',
      theaterFilterLabel: 'Biograf',
      cityFilterLabel: 'Stad',
      noResultsTitle: 'Inga föreställningar hittades',
      noResultsBody: 'Prova att välja en annan dag, biograf eller rensa formatfiltret.',
      resetFilters: 'Återställ filter',
      hallPrefix: 'Salong',
      bookOfficial: 'Öppna live-tider på filmstaden.se',
      openAllMoviesOfficial: 'Aktuella filmer',
      openAllShowtimesOfficial: 'Alla föreställningar',
      openAllTheatersOfficial: 'Alla biografer',
      officialLinksHeading: 'Officiella genvägar på filmstaden.se',
      liveHubNote:
        'Inga påhittade filmer visas här. Välj din biograf för riktiga live-tider direkt hos Filmstaden, och spara köpta biljetter offline i Mina biljetter.',
      saveTicketForTheater: 'Lägg till biljett här',
      saveTicketAfterBooking: 'Spara köpt biljett lokalt',
      addToCalendar: 'Lägg till i kalender (.ics)',
      detailsTitle: 'Om filmen',
      directorLabel: 'Regi',
      audioLabel: 'Tal',
      subtitlesLabel: 'Textning',
      ageLabel: 'Åldersgräns',
      runtimeLabel: 'Speltid',
      hearingLoop: 'Hörslinga',
      screeningSheetTitle: 'Välj åtgärd för föreställning',
      screeningSheetNote:
        'Biljettköp sker alltid direkt hos Filmstaden för din säkerhet. Efter köp kan du spara QR-biljetten offline här.',
      quickTicketCardTitle: 'Din nästa biljett',
      quickTicketViewAll: 'Visa alla',
      openTicketPass: 'Öppna QR-biljett',
      curatedNotice: '17 verifierade svenska Filmstaden-biografer i 10 städer med officiella direktlänkar.',
      timesAvailable: 'tider',
      timeAvailable: 'tid',
      favoriteStar: 'Favoritbiograf',
      nowPlayingHeading: 'Aktuellt i Sverige',
      nowPlayingSub: 'Riktiga filmer hämtade via serverproxy och cachade lokalt för offline-läsning.',
      filterHasTrailer: 'Med trailer',
      refreshMovies: 'Uppdatera',
      loadingMovies: 'Hämtar aktuella filmer...',
      moviesUnavailableTitle: 'Kunde inte hämta filmer just nu',
      moviesUnavailableBody:
        'Kontrollera din anslutning eller öppna aktuella filmer direkt på officiella filmstaden.se.',
      noTrailerMatchesTitle: 'Inga filmer med aktiv trailer matchar filtret',
      noTrailerMatchesBody: 'Rensa trailer-filtret eller uppdatera listan för att se alla filmer.',
      trailerAvailableLabel: 'Trailer',
      watchTrailerBtn: 'Spela trailer',
      trailerModeLabel: 'Trailer-läge',
      trailerModeClick: 'Klicka för att spela',
      trailerModeAuto: 'Spela automatiskt',
      trailerModeOff: 'Av',
      trailerMutedLabel: 'Starta trailers ljudlösa',
      trailerMutedDesc: 'Praktiskt i kollektivtrafiken eller biograffoajén.',
      trailerPrivacyNote: 'Inga tredjepartsvideor laddas förrän du trycker på Spela.',
      trailerPrivacyYoutube: 'Integritetsläge (youtube-nocookie.com)',
      trailerPrivacyDirect: 'Direkt förhandsvisning utan spårningskakor',
      trailerDisabledNote: 'Trailers är avstängda i inställningarna. Ingen video laddas.',
      trailerEnableBtn: 'Aktivera trailers',
      trailerOfflineNote: 'Du är offline. Anslut till internet för att strömma trailern.',
      trailerUnavailable: 'Ingen aktiv videotrailer tillgänglig för den här filmen.',
      cachedOfflineLabel: 'Lokal cache',
      providerTmdb: 'TMDB Sverige',
      providerApple: 'Svensk filmkatalog',
      viewGridLabel: 'Rutnät',
      viewListLabel: 'Lista',
      viewLayoutLabel: 'Visningsläge',
      searchResultsHeading: 'Sökresultat i katalogen',
      searchingCatalog: 'Söker i hela filmkatalogen...',
      searchOfflineHint: 'Offline: filtrerar sparade filmer lokalt.',
      searchCatalogError: 'Kunde inte nå katalogen just nu. Visar lokala träffar.',
      playTrailerNow: 'Spela trailer direkt',
      prevTrailerBtn: 'Föregående',
      nextTrailerBtn: 'Nästa',
      theaterModeOn: 'Standardvy',
      theaterModeOff: 'Bioläge',
      shortcutsHint: 'Genvägar: ← / → byt trailer · M ljud · T bioläge · Esc stäng',
    },
    tickets: {
      heading: 'Mina biljetter',
      subtitle: 'Sparas endast lokalt på din enhet. Inga koder skickas till externa servrar.',
      addTicket: 'Importera biljett',
      loadSample: 'Ladda exempelbiljett',
      upcomingHeading: 'Kommande',
      pastHeading: 'Tidigare visningar',
      emptyTitle: 'Inga sparade biljetter ännu',
      emptyBody:
        'Importera en skärmbild med QR-kod från din bokningsbekräftelse eller fyll i bokningsuppgifterna manuellt för snabb åtkomst offline.',
      privacyMaskedHint: 'Skyddad av integritetsfilter. Tryck för att visa.',
      showQr: 'Visa QR-kod',
      hideQr: 'Dölj QR-kod',
      editTicket: 'Redigera',
      addToCalendar: 'Kalender (.ics)',
      deleteTicket: 'Ta bort biljett',
      deleteConfirm: 'Tryck igen för att bekräfta borttagning',
      hallLabel: 'Salong',
      rowLabel: 'Rad',
      seatLabel: 'Plats',
      bookingRefLabel: 'Bokningsnummer',
      dateLabel: 'Datum',
      timeLabel: 'Tid',
      passTitle: 'Biljett för skanning',
      wakeLockOn: 'Skärmen hålls vaken',
      wakeLockOff: 'Håll skärmen vaken',
      brightnessTip: 'Höj skärmens ljusstyrka vid behov i biograffoajén.',
      revealQr: 'Visa QR-kod för skanning',
      pinRequiredTitle: 'Ange lokal PIN-kod',
      pinRequiredBody: 'Lås upp biljettens QR-kod med din lokala 4-siffriga PIN-kod.',
      pinInvalid: 'Fel PIN-kod. Försök igen.',
      unlockBtn: 'Lås upp',
      sourceQrImage: 'Importerad QR-bild',
      sourcePkpass: 'Importerad .pkpass',
      sourceCamera: 'Skannad med kamera',
      sourceManual: 'Manuellt inlagd',
      sourceSample: 'Exempelbiljett (för test)',
      modalTitle: 'Importera biljett till lokalt valv',
      modalEditTitle: 'Redigera sparad biljett',
      tabQrImage: 'Fil / .pkpass',
      tabCamera: 'Kamera',
      tabManual: 'Manuell',
      uploadLabel: 'Välj QR-skärmbild eller .pkpass-fil',
      uploadHint: 'Bearbetas helt lokalt i webbläsaren. Ingen uppladdning sker.',
      qrDecodedSuccess: 'QR-kod avläst lokalt',
      pkpassSuccess: '.pkpass-biljett inläst lokalt. Kontrollera uppgifterna nedan.',
      pkpassError: 'Kunde inte läsa .pkpass-filen. Kontrollera att arkivet innehåller pass.json.',
      qrDecodedFallback:
        'Ingen standard-QR kunde avkodas automatiskt. Din bild sparas lokalt så du fortfarande kan visa den offline.',
      qrDecodeError: 'Kunde inte läsa filen. Välj en PNG-, JPG-, WebP-bild eller .pkpass-fil.',
      cameraStartBtn: 'Starta kamera för QR-skanning',
      cameraStopBtn: 'Stoppa kamera',
      cameraHint: 'Rikta bakre kameran mot pappersbiljettens eller skärmens QR-kod.',
      cameraPermissionNote: 'Kameraåtkomst begärs bara när du startar skanning och stängs av direkt efteråt.',
      cameraDetected: 'QR-kod skannad med kamera',
      cameraErrorDenied: 'Kameraåtkomst nekades eller saknas på den här enheten.',
      fieldMovie: 'Filmtitel',
      fieldMoviePlaceholder: 'Ange filmens titel',
      fieldTheater: 'Biograf',
      fieldTheaterPlaceholder: 't.ex. Rigoletto, Stockholm',
      fieldHall: 'Salong',
      fieldRow: 'Rad',
      fieldSeat: 'Plats',
      fieldDate: 'Datum',
      fieldTime: 'Tid',
      fieldBookingRef: 'Bokningsnummer / QR-innehåll',
      fieldBookingRefPlaceholder: 't.ex. FS-8492-RIG',
      saveTicketBtn: 'Spara biljett offline',
      saveChangesBtn: 'Spara ändringar',
      cancelBtn: 'Avbryt',
      validationRequired: 'Fyll i filmtitel, biograf och antingen en QR-bild eller bokningsnummer.',
    },
    theaters: {
      heading: 'Biografer',
      subtitle: 'Fäst dina favoritbiografer för snabbare åtkomst under Föreställningar.',
      screensSuffix: 'salonger',
      pinFavorite: 'Fäst som favorit',
      unpinFavorite: 'Ta bort favorit',
      viewShowtimes: 'Visa tider',
      officialSite: 'Officiell sida',
      favoritesOnly: 'Endast favoriter',
      allCities: 'Alla städer',
      noFavoritesTitle: 'Inga fästa favoriter ännu',
      noFavoritesBody: 'Tryck på stjärnan vid valfri biograf för att fästa den överst.',
    },
    settings: {
      heading: 'Inställningar & integritet',
      subtitle: 'Anpassa språk, utseende, offline-app och lokalt dataskydd.',
      languageTitle: 'Språk',
      languageBody: 'Växla direkt mellan svenska, engelska eller enhetens systemspråk.',
      langSystem: 'Följ enheten',
      langSv: 'Svenska',
      langEn: 'English',
      themeTitle: 'Utseende',
      themeBody: 'Mörkt biograftema som standard för bekväm läsning i mörka salonger.',
      themeDark: 'Mörkt',
      themeLight: 'Ljust',
      themeSystem: 'System',
      trailersTitle: 'Trailers & uppspelning',
      trailersBody: 'Välj om filmtrailers ska spelas automatiskt, vid klick eller stängas av helt.',
      installTitle: 'Installera på telefon eller dator',
      installBody:
        'Installera Filmstaden Lite som en fristående app för helskärmsläge och snabb offline-start.',
      installBtn: 'Installera Filmstaden Lite',
      installedNote: 'Appen körs redan i installerat läge.',
      installIosBtn: 'Så installerar du på iPhone / iPad',
      installAndroidHint:
        'På Android i Chrome/Firefox: öppna webbläsarmenyn och välj "Installera app" eller "Lägg till på startskärmen".',
      iosGuideTitle: 'Installera på iPhone eller iPad',
      iosGuideStep1: '1. Tryck på Dela-knappen i Safaris verktygsfält.',
      iosGuideStep2: '2. Bläddra ned och välj "Lägg till på hemskärmen".',
      iosGuideStep3: '3. Tryck på "Lägg till" för offline-åtkomst med egen appikon.',
      closeBtn: 'Stäng',
      privacyTitle: 'Biljettskydd & integritet',
      privacyBlurLabel: 'Dölj QR-koder tills du trycker',
      privacyBlurDesc: 'Förhindrar insyn om du öppnar Mina biljetter bland andra.',
      pinLabel: 'Lokal 4-siffrig PIN-kod för biljetter',
      pinActive: 'PIN-skydd aktivt (sparas endast som lokal hash)',
      pinInactive: 'Inget PIN-skydd aktiverat',
      pinPlaceholder: '4 siffror',
      setPinBtn: 'Aktivera PIN',
      removePinBtn: 'Ta bort PIN',
      pinFormatError: 'PIN-koden måste bestå av exakt 4 siffror.',
      dataTitle: 'Lokal lagring & säkerhetskopia',
      dataBody:
        'All data stannar på din enhet. Ingen spårning, inga annonser och ingen molnsynk.',
      exportBackup: 'Exportera lokal backup (JSON)',
      restoreBackup: 'Återställ lokal backup (JSON)',
      importSchedule: 'Importera eget schema (JSON)',
      resetSchedule: 'Återställ standardschema',
      wipeData: 'Radera all lokal data',
      wipeConfirm: 'Tryck igen för att radera biljetter och inställningar',
      apiTransparencyTitle: 'Transparens & begränsningar',
      apiTransparencyItems: [
        'Filmstaden tillhandahåller inget öppet, publikt utvecklar-API. Appen kringgår inte inloggning, betalning eller biljettvalidering och visar inga påhittade filmer.',
        'Alla 17 biografer i 10 svenska städer länkar direkt till officiella filmstaden.se för aktuella föreställningstider och biljettköp. Du kan även importera ett eget JSON-schema lokalt.',
        'Biljetter från .pkpass, QR-skärmbild, kamera eller manuell inmatning lagras enbart lokalt på din enhet utan spårning eller tredjepartsanalys.',
      ],
      supportTitle: 'Stöd projektet (valfritt)',
      supportBody: 'Filmstaden Lite är helt gratis och utan reklam. Om appen är till nytta kan du valfritt bjuda på en kaffe.',
      supportBtn: 'Buy Me a Coffee',
    },
    toasts: {
      ticketSaved: 'Biljett sparad för offline-åtkomst.',
      ticketUpdated: 'Biljettuppgifter uppdaterade.',
      ticketDeleted: 'Biljett borttagen från enheten.',
      sampleLoaded: 'Exempelbiljett tillagd för verifiering.',
      favoriteAdded: 'Biograf fäst som favorit.',
      favoriteRemoved: 'Biograf borttagen från favoriter.',
      pinEnabled: 'Lokalt PIN-skydd aktiverat.',
      pinRemoved: 'PIN-skydd borttaget.',
      backupExported: 'Lokal säkerhetskopia nedladdad.',
      backupRestored: 'Lokal säkerhetskopia återställd.',
      backupRestoreError: 'Ogiltig backup-fil. Välj en JSON-fil skapad av Filmstaden Lite.',
      calendarDownloaded: 'Kalenderfil (.ics) nedladdad.',
      dataWiped: 'All lokal data har raderats.',
      scheduleImported: 'Eget schema importerat lokalt.',
      scheduleImportError: 'Ogiltig JSON-fil för schema.',
      scheduleReset: 'Standardschema återställt.',
    },
  },
  en: {
    appName: 'Filmstaden Lite',
    nav: {
      showtimes: 'Showtimes',
      tickets: 'My Tickets',
      theaters: 'Theaters',
      settings: 'Settings',
      addTicket: 'Add Ticket',
    },
    offline: {
      bannerTitle: 'Offline mode active',
      bannerBody: 'Saved tickets and local cinema schedules remain fully available.',
      readyLabel: 'Offline Ready',
      simulateOffline: 'Simulate offline mode (test)',
      simulateHint: 'Verify ticket QR access and local schedules without a network.',
    },
    showtimes: {
      headingToday: 'Showtimes & Theaters',
      headingForDate: 'Imported Schedule',
      allTheatersInCity: 'All theaters in',
      searchPlaceholder: 'Search movies, director, or genre across catalog...',
      searchActionBtn: 'filmstaden.se',
      clearSearch: 'Clear search',
      allFormats: 'All formats',
      theaterFilterLabel: 'Theater',
      cityFilterLabel: 'City',
      noResultsTitle: 'No screenings match your filters',
      noResultsBody: 'Try another day, theater, or reset the screening format filter.',
      resetFilters: 'Reset filters',
      hallPrefix: 'Hall',
      bookOfficial: 'Open live showtimes on filmstaden.se',
      openAllMoviesOfficial: 'Now Showing',
      openAllShowtimesOfficial: 'All Showtimes',
      openAllTheatersOfficial: 'All Theaters',
      officialLinksHeading: 'Official filmstaden.se shortcuts',
      liveHubNote:
        'No fake or placeholder movies are included. Pick your cinema to open real live showtimes on Filmstaden, then store purchased tickets offline in My Tickets.',
      saveTicketForTheater: 'Add ticket here',
      saveTicketAfterBooking: 'Save purchased ticket locally',
      addToCalendar: 'Add to calendar (.ics)',
      detailsTitle: 'About this film',
      directorLabel: 'Director',
      audioLabel: 'Audio',
      subtitlesLabel: 'Subtitles',
      ageLabel: 'Age rating',
      runtimeLabel: 'Runtime',
      hearingLoop: 'Hearing loop',
      screeningSheetTitle: 'Screening options',
      screeningSheetNote:
        'Ticket purchases always happen directly on official Filmstaden pages. Once booked, save your QR ticket here for instant offline access.',
      quickTicketCardTitle: 'Your Next Ticket',
      quickTicketViewAll: 'View all',
      openTicketPass: 'Open QR Pass',
      curatedNotice: '17 verified Swedish Filmstaden cinemas across 10 cities with direct official links.',
      timesAvailable: 'times',
      timeAvailable: 'time',
      favoriteStar: 'Favorite theater',
      nowPlayingHeading: 'Now Playing in Sweden',
      nowPlayingSub: 'Real movies fetched via server proxy and cached locally for offline browsing.',
      filterHasTrailer: 'With trailer',
      refreshMovies: 'Refresh',
      loadingMovies: 'Loading current movies...',
      moviesUnavailableTitle: 'Could not load live movies right now',
      moviesUnavailableBody:
        'Check your connection or open current releases directly on official filmstaden.se.',
      noTrailerMatchesTitle: 'No movies with active video trailers match',
      noTrailerMatchesBody: 'Clear the trailer filter or refresh to view all movies.',
      trailerAvailableLabel: 'Trailer',
      watchTrailerBtn: 'Play trailer',
      trailerModeLabel: 'Trailer playback',
      trailerModeClick: 'Click to play',
      trailerModeAuto: 'Auto-play',
      trailerModeOff: 'Off',
      trailerMutedLabel: 'Start trailers muted',
      trailerMutedDesc: 'Helpful on public transit or in quiet cinema lobbies.',
      trailerPrivacyNote: 'Zero third-party video data loads until you tap Play.',
      trailerPrivacyYoutube: 'Privacy-enhanced embed (youtube-nocookie.com)',
      trailerPrivacyDirect: 'Direct preview stream without tracking cookies',
      trailerDisabledNote: 'Trailers are disabled in settings. Zero video requests are made.',
      trailerEnableBtn: 'Enable trailers',
      trailerOfflineNote: 'You are offline. Reconnect to stream video trailers.',
      trailerUnavailable: 'No active video trailer is available for this movie.',
      cachedOfflineLabel: 'Local cache',
      providerTmdb: 'TMDB Sweden',
      providerApple: 'Swedish movie catalog',
      viewGridLabel: 'Grid',
      viewListLabel: 'List',
      viewLayoutLabel: 'View layout',
      searchResultsHeading: 'Catalog search results',
      searchingCatalog: 'Searching full movie catalog...',
      searchOfflineHint: 'Offline: filtering locally cached movies.',
      searchCatalogError: 'Catalog search temporarily unavailable. Showing local matches.',
      playTrailerNow: 'Play trailer now',
      prevTrailerBtn: 'Previous',
      nextTrailerBtn: 'Next',
      theaterModeOn: 'Standard view',
      theaterModeOff: 'Theater mode',
      shortcutsHint: 'Shortcuts: ← / → prev/next · M mute · T theater · Esc close',
    },
    tickets: {
      heading: 'My Tickets',
      subtitle: 'Stored strictly on this device. Ticket codes never leave your browser.',
      addTicket: 'Import Ticket',
      loadSample: 'Load Sample Ticket',
      upcomingHeading: 'Upcoming',
      pastHeading: 'Past Screenings',
      emptyTitle: 'No saved tickets yet',
      emptyBody:
        'Import a QR screenshot from your confirmation email or enter booking details manually for instant offline access at the cinema.',
      privacyMaskedHint: 'Hidden by privacy shield. Tap to reveal.',
      showQr: 'Show QR Code',
      hideQr: 'Hide QR Code',
      editTicket: 'Edit',
      addToCalendar: 'Calendar (.ics)',
      deleteTicket: 'Remove ticket',
      deleteConfirm: 'Tap again to confirm removal',
      hallLabel: 'Hall',
      rowLabel: 'Row',
      seatLabel: 'Seat',
      bookingRefLabel: 'Booking Ref',
      dateLabel: 'Date',
      timeLabel: 'Time',
      passTitle: 'Scanner Pass',
      wakeLockOn: 'Screen wake lock active',
      wakeLockOff: 'Keep screen awake',
      brightnessTip: 'Increase screen brightness if needed at the theater gate.',
      revealQr: 'Reveal QR code for scanning',
      pinRequiredTitle: 'Enter Local PIN',
      pinRequiredBody: 'Unlock this ticket QR code with your local 4-digit PIN.',
      pinInvalid: 'Incorrect PIN. Please try again.',
      unlockBtn: 'Unlock',
      sourceQrImage: 'Imported QR image',
      sourcePkpass: 'Imported .pkpass',
      sourceCamera: 'Scanned via camera',
      sourceManual: 'Manual entry',
      sourceSample: 'Sample ticket (for testing)',
      modalTitle: 'Import Ticket to Local Vault',
      modalEditTitle: 'Edit Saved Ticket',
      tabQrImage: 'File / .pkpass',
      tabCamera: 'Camera',
      tabManual: 'Manual',
      uploadLabel: 'Select QR screenshot or .pkpass file',
      uploadHint: 'Processed completely locally on your device. Never uploaded.',
      qrDecodedSuccess: 'QR code decoded locally',
      pkpassSuccess: '.pkpass ticket parsed locally. Review the details below.',
      pkpassError: 'Could not read .pkpass file. Make sure the archive contains pass.json.',
      qrDecodedFallback:
        'No standard QR payload detected automatically. Your image is saved locally so you can still display it offline.',
      qrDecodeError: 'Could not read file. Select a PNG, JPG, WebP image or .pkpass file.',
      cameraStartBtn: 'Start Camera QR Scanner',
      cameraStopBtn: 'Stop Camera',
      cameraHint: 'Point your rear camera at a printed ticket or screen QR code.',
      cameraPermissionNote: 'Camera access is requested only on demand and turns off immediately after scanning.',
      cameraDetected: 'QR code scanned from camera',
      cameraErrorDenied: 'Camera permission was denied or no camera is available on this device.',
      fieldMovie: 'Movie title',
      fieldMoviePlaceholder: 'Enter movie title',
      fieldTheater: 'Theater',
      fieldTheaterPlaceholder: 'e.g. Rigoletto, Stockholm',
      fieldHall: 'Hall',
      fieldRow: 'Row',
      fieldSeat: 'Seat',
      fieldDate: 'Date',
      fieldTime: 'Time',
      fieldBookingRef: 'Booking reference / QR payload',
      fieldBookingRefPlaceholder: 'e.g. FS-8492-RIG',
      saveTicketBtn: 'Save Ticket Offline',
      saveChangesBtn: 'Save Changes',
      cancelBtn: 'Cancel',
      validationRequired: 'Enter a movie title, theater, and either a QR image or booking reference.',
    },
    theaters: {
      heading: 'Theaters',
      subtitle: 'Pin your regular Swedish Filmstaden venues for instant filtering under Showtimes.',
      screensSuffix: 'halls',
      pinFavorite: 'Pin favorite',
      unpinFavorite: 'Remove favorite',
      viewShowtimes: 'Showtimes',
      officialSite: 'Official page',
      favoritesOnly: 'Favorites only',
      allCities: 'All cities',
      noFavoritesTitle: 'No pinned favorites yet',
      noFavoritesBody: 'Tap the star on any theater to keep it pinned at the top.',
    },
    settings: {
      heading: 'Settings & Privacy',
      subtitle: 'Manage language, appearance, offline app installation, and local vault controls.',
      languageTitle: 'Language',
      languageBody: 'Switch immediately between Swedish, English, or your device default.',
      langSystem: 'Follow device',
      langSv: 'Svenska',
      langEn: 'English',
      themeTitle: 'Appearance',
      themeBody: 'Dark cinema theme by default for comfortable viewing in dim auditoriums.',
      themeDark: 'Dark',
      themeLight: 'Light',
      themeSystem: 'System',
      trailersTitle: 'Trailers & Playback',
      trailersBody: 'Choose whether movie trailers auto-play, wait for your click, or stay off completely.',
      installTitle: 'Install on Phone or Desktop',
      installBody:
        'Install Filmstaden Lite as a standalone app for full-screen navigation and instant offline launch.',
      installBtn: 'Install Filmstaden Lite',
      installedNote: 'Running in installed standalone mode.',
      installIosBtn: 'How to install on iPhone / iPad',
      installAndroidHint:
        'On Android in Chrome or Firefox: open the browser menu and select "Install app" or "Add to Home screen".',
      iosGuideTitle: 'Install on iPhone or iPad',
      iosGuideStep1: '1. Tap the Share button in the Safari toolbar.',
      iosGuideStep2: '2. Scroll down and tap "Add to Home Screen".',
      iosGuideStep3: '3. Tap "Add" for offline access with the Filmstaden Lite icon.',
      closeBtn: 'Close',
      privacyTitle: 'Ticket Protection & Privacy',
      privacyBlurLabel: 'Mask QR codes until tapped',
      privacyBlurDesc: 'Prevents shoulder-surfing when opening My Tickets in public.',
      pinLabel: 'Local 4-digit PIN lock for tickets',
      pinActive: 'PIN lock active (stored only as a local hash)',
      pinInactive: 'No PIN lock set',
      pinPlaceholder: '4 digits',
      setPinBtn: 'Enable PIN',
      removePinBtn: 'Remove PIN',
      pinFormatError: 'PIN must be exactly 4 numeric digits.',
      dataTitle: 'Local Storage & Backup',
      dataBody:
        'Everything stays on your device. Zero tracking, zero ads, and zero cloud accounts.',
      exportBackup: 'Export Local Backup (JSON)',
      restoreBackup: 'Restore Local Backup (JSON)',
      importSchedule: 'Import Custom Schedule (JSON)',
      resetSchedule: 'Restore Default Schedule',
      wipeData: 'Erase All Local Data',
      wipeConfirm: 'Tap again to erase tickets and settings',
      apiTransparencyTitle: 'Transparency & API Limitations',
      apiTransparencyItems: [
        'Filmstaden does not publish an open third-party developer API. This app never bypasses login, payment, or ticket validation and contains zero fake movies.',
        'All 17 verified cinemas across 10 Swedish cities link directly to official filmstaden.se pages for live showtimes and booking. Optional local JSON schedule import is also supported.',
        'Tickets added via .pkpass, QR screenshot, camera scan, or manual entry stay strictly on-device with zero analytics SDKs or tracking.',
      ],
      supportTitle: 'Support the project (optional)',
      supportBody: 'Filmstaden Lite is completely free and ad-free. If you find it useful, you can optionally buy me a coffee.',
      supportBtn: 'Buy Me a Coffee',
    },
    toasts: {
      ticketSaved: 'Ticket saved for offline access.',
      ticketUpdated: 'Ticket details updated.',
      ticketDeleted: 'Ticket removed from this device.',
      sampleLoaded: 'Sample ticket added for verification.',
      favoriteAdded: 'Theater pinned to favorites.',
      favoriteRemoved: 'Theater removed from favorites.',
      pinEnabled: 'Local PIN lock enabled.',
      pinRemoved: 'PIN lock removed.',
      backupExported: 'Local backup downloaded.',
      backupRestored: 'Local backup restored.',
      backupRestoreError: 'Invalid backup file. Select a JSON backup exported from Filmstaden Lite.',
      calendarDownloaded: 'Calendar file (.ics) downloaded.',
      dataWiped: 'All local data has been erased.',
      scheduleImported: 'Custom schedule imported locally.',
      scheduleImportError: 'Invalid schedule JSON file.',
      scheduleReset: 'Default Swedish schedule restored.',
    },
  },
} as const;

export type TranslationBundle = (typeof translations)['en'] | (typeof translations)['sv'];
