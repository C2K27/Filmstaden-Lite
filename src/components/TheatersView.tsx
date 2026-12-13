import {ArrowRight, ExternalLink, MapPin, Star} from 'lucide-react';
import {useMemo, useState} from 'react';
import {CITIES} from '../data/catalog';
import type {TranslationBundle} from '../i18n/translations';
import type {CityId, ResolvedLanguage, Theater} from '../types/cinema';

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

  const visibleTheaters = useMemo(() => {
    return theaters
      .filter((th) => {
        if (favoritesOnly && !favoriteTheaterIds.includes(th.id)) return false;
        if (cityFilter !== 'all' && th.cityId !== cityFilter) return false;
        return true;
      })
      .sort((a, b) => {
        const aFav = favoriteTheaterIds.includes(a.id) ? 0 : 1;
        const bFav = favoriteTheaterIds.includes(b.id) ? 0 : 1;
        return aFav - bFav || a.cityName[lang].localeCompare(b.cityName[lang]) || a.name.localeCompare(b.name);
      });
  }, [theaters, favoriteTheaterIds, favoritesOnly, cityFilter, lang]);

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-[#141417] dark:text-[#F5F5F7]">
          {t.theaters.heading}
        </h1>
        <p className="text-sm text-[#52525B] dark:text-[#A1A1AA]">{t.theaters.subtitle}</p>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1 p-1 rounded-xl bg-black/[0.04] dark:bg-[#1B1B1F] border border-black/[0.07] dark:border-white/[0.07] overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => setCityFilter('all')}
            className={`min-h-[40px] px-3.5 rounded-lg text-sm font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              cityFilter === 'all'
                ? 'bg-[#C81E2B] text-white'
                : 'text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7]'
            }`}
          >
            {t.theaters.allCities}
          </button>
          {CITIES.map((city) => (
            <button
              key={city.id}
              type="button"
              onClick={() => setCityFilter(city.id)}
              className={`min-h-[40px] px-3.5 rounded-lg text-sm font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                cityFilter === city.id
                  ? 'bg-[#C81E2B] text-white'
                  : 'text-[#52525B] dark:text-[#A1A1AA] hover:text-[#141417] dark:hover:text-[#F5F5F7]'
              }`}
            >
              {city.label[lang]}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setFavoritesOnly((v) => !v)}
          className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
            favoritesOnly
              ? 'bg-amber-500/15 border-amber-500/40 text-amber-800 dark:text-amber-300'
              : 'bg-white dark:bg-[#1B1B1F] border-black/10 dark:border-white/10 text-[#52525B] dark:text-[#A1A1AA]'
          }`}
        >
          <Star className={`w-4 h-4 ${favoritesOnly ? 'fill-amber-400 text-amber-400' : ''}`} />
          <span>{t.theaters.favoritesOnly}</span>
        </button>
      </div>

      {visibleTheaters.length === 0 ? (
        <div className="rounded-2xl bg-white dark:bg-[#1B1B1F] border border-black/[0.08] dark:border-white/[0.08] p-8 text-center space-y-2">
          <p className="text-base font-semibold text-[#141417] dark:text-[#F5F5F7]">
            {t.theaters.noFavoritesTitle}
          </p>
          <p className="text-sm text-[#52525B] dark:text-[#A1A1AA]">{t.theaters.noFavoritesBody}</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {visibleTheaters.map((theater) => {
            const isFav = favoriteTheaterIds.includes(theater.id);
            return (
              <article
                key={theater.id}
                className="rounded-2xl bg-white dark:bg-[#1B1B1F] border border-black/[0.08] dark:border-white/[0.08] p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="text-base sm:text-lg font-semibold text-[#141417] dark:text-[#F5F5F7]">
                        {theater.name}
                      </h2>
                      <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] mt-0.5 flex items-center gap-1">
                        <MapPin className="w-3.5 h-3.5 shrink-0 text-[#C81E2B]" />
                        <span>{theater.address}</span>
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

                  <p className="text-xs text-[#27272A] dark:text-[#D4D4D8] tabular-nums">
                    {theater.screensCount} {t.theaters.screensSuffix} · {theater.formats.join(' · ')}
                  </p>
                  <p className="text-xs text-[#71717A]">{theater.accessibility[lang]}</p>
                </div>

                <div className="pt-3 border-t border-black/[0.07] dark:border-white/[0.07] flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onOpenTheaterShowtimes(theater)}
                    className="min-h-[44px] px-4 rounded-xl bg-[#F6F6F8] dark:bg-[#242429] hover:bg-black/[0.07] dark:hover:bg-white/[0.09] text-sm font-medium text-[#141417] dark:text-[#F5F5F7] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <span>{t.theaters.viewShowtimes}</span>
                    <ArrowRight className="w-4 h-4 text-[#C81E2B]" />
                  </button>

                  <a
                    href={theater.officialUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[44px] px-3 rounded-xl text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] hover:text-[#C81E2B] dark:hover:text-[#FF7A85] inline-flex items-center gap-1.5 transition-colors"
                  >
                    <span>{t.theaters.officialSite}</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
