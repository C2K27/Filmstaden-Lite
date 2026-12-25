export type LanguageSetting = 'system' | 'sv' | 'en';
export type ResolvedLanguage = 'sv' | 'en';
export type ThemeSetting = 'dark' | 'light' | 'system';
export type TrailerMode = 'click' | 'auto' | 'off';
export type MovieViewMode = 'grid' | 'list';
export type MovieSortOption = 'default' | 'imdb' | 'release' | 'title';
export type MovieCatalogTab = 'now_playing' | 'upcoming' | 'watchlist';
export type HapticsMode = 'all' | 'seats' | 'off';
export type HapticsStrength = 'light' | 'medium' | 'strong';

export type CityId =
  | 'stockholm'
  | 'goteborg'
  | 'malmo'
  | 'uppsala'
  | 'linkoping'
  | 'vasteras'
  | 'orebro'
  | 'umea'
  | 'karlstad'
  | 'vaxjo';

export type RegionScope = 'all' | CityId;

export type CatalogSourceId = 'filmstaden' | 'swedish_cinemas';
export type CatalogConfidence = 'verified_direct' | 'verified_showtime' | 'verified_upcoming';

export type ScreeningFormat = 'Standard' | 'IMAX' | 'Dolby Atmos' | 'VIP' | '3D';

export type AppTab = 'showtimes' | 'tickets' | 'theaters' | 'settings';

export interface LocalizedText {
  sv: string;
  en: string;
}

export interface Theater {
  id: string;
  name: string;
  cityId: CityId;
  cityName: LocalizedText;
  address: string;
  lat: number;
  lng: number;
  screensCount: number;
  formats: ScreeningFormat[];
  accessibility: LocalizedText;
  officialUrl: string;
}

export interface Movie {
  id: string;
  title: LocalizedText;
  originalTitle: string;
  synopsis: LocalizedText;
  runtimeMinutes: number;
  ageRating: LocalizedText;
  genres: LocalizedText;
  audioLanguage: LocalizedText;
  subtitles: LocalizedText;
  director: string;
  releaseYear: number;
  posterUrl: string;
  accentTone: string;
  officialSearchQuery: string;
  trailerUrl?: string;
  youtubeKey?: string;
}

export interface LiveMovie {
  id: string;
  bioSeId?: number | null;
  provider: 'filmstaden' | 'swedish_cinemas' | 'upcoming';
  source?: CatalogSourceId;
  confidence?: CatalogConfidence;
  screeningFormat?: string;
  regions?: CityId[];
  title: string;
  originalTitle: string;
  synopsis: string;
  runtimeMinutes: number | null;
  genre: string;
  releaseYear: number | null;
  releaseDateISO?: string | null;
  isUpcoming?: boolean;
  verifiedTheaterOnly?: boolean;
  director: string | null;
  posterUrl: string | null;
  officialSearchUrl: string;
  previewVideoUrl: string | null;
  youtubeKey: string | null;
  hasTrailer: boolean;
  imdbId?: string | null;
  imdbRating?: number | null;
  imdbVotes?: number | null;
}

export interface LiveScreeningSlot {
  id: string;
  dateISO: string;
  time: string;
  showDateTimeISO: string;
  bookingUrl: string | null;
  format: string | null;
  isAtmos: boolean;
  attributes: string[];
}

export interface LiveCinemaShowtimeGroup {
  cinemaId: string;
  cinemaName: string;
  address: string | null;
  distanceKm: number | null;
  websiteUrl: string | null;
  sessions: LiveScreeningSlot[];
}

export interface LiveMovieShowtimesPayload {
  filmId: number;
  updatedAt: string;
  runtimeMinutes: number | null;
  ageRating: string | null;
  youtubeKey: string | null;
  cinemas: LiveCinemaShowtimeGroup[];
  dates: string[];
  totalSessions: number;
}

export interface Screening {
  id: string;
  movieId: string;
  theaterId: string;
  hallNumber: number;
  dayOffset: number;
  time: string;
  format: ScreeningFormat;
  subtitles: LocalizedText;
  hearingLoop: boolean;
  officialBookingUrl: string;
}

export interface StoredTicket {
  id: string;
  movieTitle: string;
  theaterName: string;
  cityLabel: string;
  hall: string;
  row: string;
  seat: string;
  dateISO: string;
  time: string;
  bookingRef: string;
  qrPayload: string;
  qrImageDataUrl?: string;
  source: 'qr_image' | 'pkpass' | 'camera' | 'manual';
  createdAt: number;
  watched?: boolean;
  userRating?: number;
}

export interface LetterboxdEntry {
  title: string;
  normalizedTitle: string;
  year: number | null;
  watchedDate: string | null;
  rating: number | null;
  link: string;
}

export interface ImdbLookupResult {
  imdbId: string;
  title: string;
  year: number | null;
  cast: string | null;
  url: string;
}

export interface FilmDetails {
  imdbId: string | null;
  imdbRating: number | null;
  imdbVotes: number | null;
  runtimeMinutes: number | null;
  ageRating: string | null;
  genres: string[];
  director: string | null;
  writers: string[];
  cast: string[];
  synopsis: string | null;
  posterUrl: string | null;
  youtubeKey: string | null;
  previewVideoUrl: string | null;
  imdbUrl: string | null;
}

export type PremiereReminderStage = 'day_before' | 'premiere_day';

export interface PremiereReminder {
  movieId: string;
  title: string;
  releaseDateISO: string;
  officialSearchUrl: string;
  posterUrl: string | null;
  createdAt: number;
  notifiedDayBefore?: boolean;
  notifiedPremiereDay?: boolean;
  dismissedStage?: PremiereReminderStage | null;
}

export interface UserPreferences {
  language: LanguageSetting;
  theme: ThemeSetting;
  selectedCity: RegionScope;
  selectedTheaterId: string | 'all';
  favoriteTheaterIds: string[];
  privacyBlurDefault: boolean;
  trailerMode: TrailerMode;
  trailerMuted: boolean;
  movieViewMode: MovieViewMode;
  hapticsMode: HapticsMode;
  hapticsStrength: HapticsStrength;
  seatSoundEnabled: boolean;
  letterboxdUsername?: string;
  pinSalt?: string;
  pinHash?: string;
}

export interface CatalogBundle {
  updatedAt: string;
  sourceLabel: LocalizedText;
  theaters: Theater[];
  movies: Movie[];
  screenings: Screening[];
}
