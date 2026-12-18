import {ArrowRight, ExternalLink, Loader2, LocateFixed, MapPin, Navigation, Star} from 'lucide-react';
import {AnimatePresence, motion} from 'motion/react';
import {useCallback, useMemo, useState} from 'react';
import {CITIES} from '../data/catalog';
import type {TranslationBundle} from '../i18n/translations';
import {handleFilmstadenLinkClick} from '../services/checkout';
import type {CityId, ResolvedLanguage, Theater} from '../types/cinema';

const THEATER_CARD_SPRING = {
  type: 'spring' as const,
  stiffness: 390,
  damping: 30,
  mass: 0.85,
};

const THEATER_HOVER_SPRING = {
  type: 'spring' as const,
  stiffness: 450,
  damping: 28,
};

const THEATER_PRESS_SPRING = {
  type: 'spring' as const,
  stiffness: 520,
  damping: 28,
};

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function formatDistance(km: number, lang: ResolvedLanguage): string {
  if (!Number.isFinite(km) || km < 0) return '';
  if (km < 1) {
    const meters = Math.max(50, Math.round((km * 1000) / 50) * 50);
    return `${meters} m`;
  }
  const rounded = km < 10 ? km.toFixed(1) : String(Math.round(km));
  return `${lang === 'sv' ? rounded.replace('.', ',') : rounded} km`;
}

function buildDirectionsUrl(theater: Theater): string {
  const lat = Number.isFinite(theater.lat) ? theater.lat.toFixed(6) : '';
  const lng = Number.isFinite(theater.lng) ? theater.lng.toFixed(6) : '';
  if (lat && lng) {
    return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${lat},${lng}`)}`;
  }
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
    `${theater.name}, ${theater.address}`,
  )}`;
}

interface TheatersViewProps {
  theaters: Theater[];
  favoriteTheaterIds: string[];
  lang: ResolvedLanguage;
  t: TranslationBundle;
  onToggleFavorite: (theaterId: string) => void;
  onOpenTheaterShowtimes: (theater: Theater) => void;
}

export function TheatersView({
  theaters,
  favoriteTheaterIds,
  lang,
  t,
  onToggleFavorite,
  onOpenTheaterShowtimes,
}: TheatersViewProps) {
  const [cityFilter, setCityFilter] = useState<CityId | 'all'>('all');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [userCoords, setUserCoords] = useState<{lat: number; lng: number} | null>(null);
  const [nearestEnabled, setNearestEnabled] = useState(false);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);

  const handleToggleNearest = useCallback(() => {
    if (nearestEnabled) {
      setNearestEnabled(false);
      setLocationError(null);
      return;
    }

    if (userCoords) {
      setNearestEnabled(true);
      setCityFilter('all');
      setLocationError(null);
      return;
    }

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setLocationError(t.theaters.locationUnavailable);
      return;
    }

    setLocating(true);
    setLocationError(null);

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const {latitude, longitude} = pos.coords;
        if (Number.isFinite(latitude) && Number.isFinite(longitude)) {
          setUserCoords({lat: latitude, lng: longitude});
          setNearestEnabled(true);
          setCityFilter('all');
        } else {
          setLocationError(t.theaters.locationUnavailable);
        }
        setLocating(false);
      },
      (err) => {
        setLocating(false);
        if (err.code === err.PERMISSION_DENIED) {
          setLocationError(t.theaters.locationDenied);
        } else {
          setLocationError(t.theaters.locationUnavailable);
        }
      },
      {
        enableHighAccuracy: false,
        timeout: 8000,
        maximumAge: 300000,
      },
    );
  }, [nearestEnabled, userCoords, t.theaters.locationDenied, t.theaters.locationUnavailable]);

  const theaterDistances = useMemo(() => {
    const map = new Map<string, number>();
    if (!userCoords) return map;
    for (const th of theaters) {
      map.set(th.id, haversineKm(userCoords.lat, userCoords.lng, th.lat, th.lng));
    }
    return map;
  }, [theaters, userCoords]);

  const visibleTheaters = useMemo(() => {
    return theaters
      .filter((th) => {
        if (favoritesOnly && !favoriteTheaterIds.includes(th.id)) return false;
        if (cityFilter !== 'all' && th.cityId !== cityFilter) return false;
        return true;
      })
      .sort((a, b) => {
        if (nearestEnabled && userCoords) {
          const dA = theaterDistances.get(a.id) ?? Number.POSITIVE_INFINITY;
          const dB = theaterDistances.get(b.id) ?? Number.POSITIVE_INFINITY;
          if (dA !== dB) return dA - dB;
        }
        const aFav = favoriteTheaterIds.includes(a.id) ? 0 : 1;
        const bFav = favoriteTheaterIds.includes(b.id) ? 0 : 1;
        return (
          aFav - bFav ||
          a.cityName[lang].localeCompare(b.cityName[lang]) ||
          a.name.localeCompare(b.name)
        );
      });
  }, [theaters, favoriteTheaterIds, favoritesOnly, cityFilter, lang, nearestEnabled, userCoords, theaterDistances]);

  return (
    <div className="space-y-4 md:space-y-6">
      <div className="space-y-0.5 sm:space-y-1">
        <h1 className="text-xl md:text-3xl font-bold tracking-tight text-[#141417] dark:text-[#F5F5F7]">
          {t.theaters.heading}
        </h1>
        <p className="text-xs sm:text-sm text-[#52525B] dark:text-[#A1A1AA]">{t.theaters.subtitle}</p>
      </div>

      {/* Filters & Nearest Me */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 rounded-xl bg-black/[0.04] dark:bg-[#1B1B1F] border border-black/[0.07] dark:border-white/[0.07] overflow-x-auto no-scrollbar max-w-full">
            <button
              type="button"
              onClick={() => setCityFilter('all')}
              className={`relative min-h-[40px] px-3.5 rounded-lg text-sm font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                cityFilter === 'all'
                  ? 'text-white'
                  : 'text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7]'
              }`}
            >
              {cityFilter === 'all' && (
                <motion.span
                  layoutId="theaters-city-active"
                  transition={{type: 'spring', stiffness: 440, damping: 34}}
                  className="absolute inset-0 rounded-lg bg-[#C81E2B]"
                />
              )}
              <span className="relative z-10">{t.theaters.allCities}</span>
            </button>
            {CITIES.map((city) => {
              const active = cityFilter === city.id;
              return (
                <button
                  key={city.id}
                  type="button"
                  onClick={() => setCityFilter(city.id)}
                  className={`relative min-h-[40px] px-3.5 rounded-lg text-sm font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active
                      ? 'text-white'
                      : 'text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7]'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="theaters-city-active"
                      transition={{type: 'spring', stiffness: 440, damping: 34}}
                      className="absolute inset-0 rounded-lg bg-[#C81E2B]"
                    />
                  )}
                  <span className="relative z-10">{city.label[lang]}</span>
                </button>
              );
            })}
          </div>

          <motion.button
            type="button"
            whileHover={{y: -1, transition: THEATER_HOVER_SPRING}}
            whileTap={{scale: 0.96, transition: THEATER_PRESS_SPRING}}
            onClick={handleToggleNearest}
            disabled={locating}
            aria-pressed={nearestEnabled}
            className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-60 ${
              nearestEnabled
                ? 'bg-[#C81E2B]/12 border-[#C81E2B]/45 text-[#B71C1C] dark:text-[#FF7A85]'
                : 'bg-white dark:bg-[#1B1B1F] border-black/10 dark:border-white/10 text-[#141417] dark:text-[#F5F5F7] hover:border-black/25 dark:hover:border-white/25'
            }`}
          >
            {locating ? (
              <Loader2 className="w-4 h-4 animate-spin shrink-0 text-[#C81E2B]" />
            ) : (
              <LocateFixed
                className={`w-4 h-4 shrink-0 ${
                  nearestEnabled ? 'text-[#C81E2B] dark:text-[#FF7A85]' : 'text-[#52525B] dark:text-[#A1A1AA]'
                }`}
              />
            )}
            <span>{locating ? t.theaters.locatingNearest : t.theaters.sortNearest}</span>
          </motion.button>

          <motion.button
            type="button"
            whileHover={{y: -1, transition: THEATER_HOVER_SPRING}}
            whileTap={{scale: 0.96, transition: THEATER_PRESS_SPRING}}
            onClick={() => setFavoritesOnly((v) => !v)}
            aria-pressed={favoritesOnly}
            className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              favoritesOnly
                ? 'bg-amber-500/15 border-amber-500/40 text-amber-800 dark:text-amber-300'
                : 'bg-white dark:bg-[#1B1B1F] border-black/10 dark:border-white/10 text-[#52525B] dark:text-[#A1A1AA] hover:border-black/25 dark:hover:border-white/25'
            }`}
          >
            <Star className={`w-4 h-4 ${favoritesOnly ? 'fill-amber-400 text-amber-400' : ''}`} />
            <span>{t.theaters.favoritesOnly}</span>
          </motion.button>
        </div>

        {nearestEnabled && !locationError && (
          <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
            {t.theaters.nearestActive} · {t.theaters.localLocationNote}
          </p>
        )}

        {locationError && (
          <p className="text-xs text-[#B71C1C] dark:text-[#FF7A85]">{locationError}</p>
        )}
      </div>

      {visibleTheaters.length === 0 ? (
        <motion.div
          initial={{opacity: 0, y: 10, scale: 0.985}}
          animate={{opacity: 1, y: 0, scale: 1}}
          transition={THEATER_CARD_SPRING}
          className="rounded-2xl bg-white dark:bg-[#1B1B1F] border border-black/[0.08] dark:border-white/[0.08] p-8 text-center space-y-2"
        >
          <p className="text-base font-semibold text-[#141417] dark:text-[#F5F5F7]">
            {t.theaters.noFavoritesTitle}
          </p>
          <p className="text-sm text-[#52525B] dark:text-[#A1A1AA]">{t.theaters.noFavoritesBody}</p>
        </motion.div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 md:gap-4">
          <AnimatePresence mode="popLayout" initial={false}>
            {visibleTheaters.map((theater, idx) => {
              const isFav = favoriteTheaterIds.includes(theater.id);
              const distanceKm = theaterDistances.get(theater.id);
              const distanceLabel =
                distanceKm !== undefined ? formatDistance(distanceKm, lang) : '';
              return (
                <motion.article
                  key={theater.id}
                  layout="position"
                  initial={{opacity: 0, y: 12, scale: 0.985}}
                  animate={{opacity: 1, y: 0, scale: 1}}
                  exit={{opacity: 0, scale: 0.96, transition: {duration: 0.12}}}
                  transition={{...THEATER_CARD_SPRING, delay: Math.min(idx * 0.025, 0.18)}}
                  whileHover={{y: -3, transition: THEATER_HOVER_SPRING}}
                  whileTap={{scale: 0.975, transition: THEATER_PRESS_SPRING}}
                  className="group rounded-2xl bg-white dark:bg-[#1B1B1F] border border-black/[0.08] dark:border-white/[0.08] hover:border-[#C81E2B]/45 dark:hover:border-[#FF7A85]/40 active:border-[#C81E2B]/65 dark:active:border-[#FF7A85]/55 active:bg-[#C81E2B]/[0.025] dark:active:bg-white/[0.035] hover:shadow-[0_12px_28px_-14px_rgba(0,0,0,0.18)] dark:hover:shadow-[0_14px_32px_-12px_rgba(0,0,0,0.68)] p-4 sm:p-5 flex flex-col justify-between gap-3 sm:gap-4 transition-[border-color,box-shadow,background-color] duration-200"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h2 className="text-base sm:text-lg font-semibold text-[#141417] dark:text-[#F5F5F7] group-hover:text-[#C81E2B] dark:group-hover:text-[#FF7A85] transition-colors">
                          {theater.name}
                        </h2>
                        <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] mt-0.5 flex items-center flex-wrap gap-x-1.5 gap-y-0.5">
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="w-3.5 h-3.5 shrink-0 text-[#C81E2B]" />
                            <span>{theater.address}</span>
                          </span>
                          {distanceLabel && (
                            <>
                              <span aria-hidden="true" className="text-[#71717A]">
                                ·
                              </span>
                              <span className="font-mono font-semibold tabular-nums text-[#141417] dark:text-[#F5F5F7]">
                                {distanceLabel}
                              </span>
                            </>
                          )}
                        </p>
                      </div>

                      <motion.button
                        type="button"
                        whileHover={{scale: 1.12, transition: THEATER_HOVER_SPRING}}
                        whileTap={{scale: 0.86, transition: THEATER_PRESS_SPRING}}
                        onClick={() => onToggleFavorite(theater.id)}
                        aria-label={isFav ? t.theaters.unpinFavorite : t.theaters.pinFavorite}
                        className="w-11 h-11 shrink-0 rounded-xl flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
                      >
                        <Star
                          className={`w-5 h-5 transition-colors ${
                            isFav
                              ? 'fill-amber-400 text-amber-400'
                              : 'text-[#71717A] hover:text-[#141417] dark:hover:text-white'
                          }`}
                        />
                      </motion.button>
                    </div>

                    <p className="text-xs text-[#27272A] dark:text-[#D4D4D8] tabular-nums">
                      {theater.screensCount} {t.theaters.screensSuffix} · {theater.formats.join(' · ')}
                    </p>
                    <p className="text-xs text-[#71717A]">{theater.accessibility[lang]}</p>
                  </div>

                  <div className="pt-3 border-t border-black/[0.07] dark:border-white/[0.07] flex flex-wrap items-center justify-between gap-2">
                    <motion.button
                      type="button"
                      whileHover={{x: 1.5, transition: THEATER_HOVER_SPRING}}
                      whileTap={{scale: 0.97, transition: THEATER_PRESS_SPRING}}
                      onClick={() => onOpenTheaterShowtimes(theater)}
                      className="min-h-[44px] px-4 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] hover:bg-black/[0.07] dark:hover:bg-white/[0.09] text-sm font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <span>{t.theaters.viewShowtimes}</span>
                      <ArrowRight className="w-4 h-4 text-[#C81E2B]" />
                    </motion.button>

                    <div className="flex items-center gap-1">
                      <a
                        href={buildDirectionsUrl(theater)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[44px] px-3 rounded-xl text-xs font-medium text-[#141417] dark:text-[#F5F5F7] hover:text-[#C81E2B] dark:hover:text-[#FF7A85] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] inline-flex items-center gap-1.5 transition-colors"
                      >
                        <Navigation className="w-3.5 h-3.5 text-[#C81E2B] shrink-0" />
                        <span>{t.theaters.directionsBtn}</span>
                      </a>

                      <a
                        href={theater.officialUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => handleFilmstadenLinkClick(e, theater.officialUrl, theater.name, lang)}
                        className="min-h-[44px] px-2.5 rounded-xl text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] hover:text-[#C81E2B] dark:hover:text-[#FF7A85] inline-flex items-center gap-1 transition-colors"
                      >
                        <span>{t.theaters.officialSite}</span>
                        <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                      </a>
                    </div>
                  </div>
                </motion.article>
              );
            })}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}
