import type {CatalogBundle, CityId, Theater} from '../types/cinema';

const CUSTOM_CATALOG_KEY = 'fslite_custom_catalog_v1';

export const CITIES: {id: CityId; label: {sv: string; en: string}}[] = [
  {id: 'stockholm', label: {sv: 'Stockholm', en: 'Stockholm'}},
  {id: 'goteborg', label: {sv: 'Göteborg', en: 'Gothenburg'}},
  {id: 'malmo', label: {sv: 'Malmö', en: 'Malmö'}},
  {id: 'uppsala', label: {sv: 'Uppsala', en: 'Uppsala'}},
  {id: 'linkoping', label: {sv: 'Linköping', en: 'Linköping'}},
  {id: 'lund', label: {sv: 'Lund', en: 'Lund'}},
  {id: 'orebro', label: {sv: 'Örebro', en: 'Örebro'}},
  {id: 'vasteras', label: {sv: 'Västerås', en: 'Västerås'}},
  {id: 'helsingborg', label: {sv: 'Helsingborg', en: 'Helsingborg'}},
  {id: 'umea', label: {sv: 'Umeå', en: 'Umeå'}},
];

export const DEFAULT_THEATERS: Theater[] = [
  {
    id: 'rigoletto',
    name: 'Rigoletto',
    cityId: 'stockholm',
    cityName: {sv: 'Stockholm', en: 'Stockholm'},
    address: 'Kungsgatan 16, Stockholm',
    screensCount: 5,
    formats: ['Standard', 'VIP', 'Dolby Atmos'],
    accessibility: {
      sv: 'Hiss, rullstolsplatser, hörslinga',
      en: 'Elevator, wheelchair seating, hearing loop',
    },
    officialUrl: 'https://www.filmstaden.se/biograf/rigoletto/',
  },
  {
    id: 'scandinavia',
    name: 'Filmstaden Scandinavia',
    cityId: 'stockholm',
    cityName: {sv: 'Stockholm', en: 'Stockholm'},
    address: 'Råsta Strandväg 19A, Solna',
    screensCount: 15,
    formats: ['Standard', 'IMAX', 'Dolby Atmos', 'VIP', '3D'],
    accessibility: {
      sv: 'Full tillgänglighet, IMAX-salong, hörslinga',
      en: 'Full accessibility, IMAX auditorium, hearing loop',
    },
    officialUrl: 'https://www.filmstaden.se/biograf/filmstaden-scandinavia/',
  },
  {
    id: 'sergel',
    name: 'Filmstaden Sergel',
    cityId: 'stockholm',
    cityName: {sv: 'Stockholm', en: 'Stockholm'},
    address: 'Hötorget, Stockholm',
    screensCount: 14,
    formats: ['Standard', 'Dolby Atmos', '3D'],
    accessibility: {
      sv: 'Hiss, rullstolsplatser, hörslinga',
      en: 'Elevator, wheelchair seating, hearing loop',
    },
    officialUrl: 'https://www.filmstaden.se/biograf/filmstaden-sergel/',
  },
  {
    id: 'soder',
    name: 'Filmstaden Söder',
    cityId: 'stockholm',
    cityName: {sv: 'Stockholm', en: 'Stockholm'},
    address: 'Medborgarplatsen 2, Stockholm',
    screensCount: 10,
    formats: ['Standard', 'Dolby Atmos'],
    accessibility: {
      sv: 'Hiss, rullstolsplatser, hörslinga',
      en: 'Elevator, wheelchair seating, hearing loop',
    },
    officialUrl: 'https://www.filmstaden.se/biograf/filmstaden-soder/',
  },
  {
    id: 'bergakungen',
    name: 'Filmstaden Bergakungen',
    cityId: 'goteborg',
    cityName: {sv: 'Göteborg', en: 'Gothenburg'},
    address: 'Skånegatan 16B, Göteborg',
    screensCount: 14,
    formats: ['Standard', 'IMAX', 'Dolby Atmos', 'VIP', '3D'],
    accessibility: {
      sv: 'Full tillgänglighet, IMAX-salong, hörslinga',
      en: 'Full accessibility, IMAX auditorium, hearing loop',
    },
    officialUrl: 'https://www.filmstaden.se/biograf/filmstaden-bergakungen/',
  },
  {
    id: 'biopalatset',
    name: 'Biopalatset',
    cityId: 'goteborg',
    cityName: {sv: 'Göteborg', en: 'Gothenburg'},
    address: 'Kungstorget 2, Göteborg',
    screensCount: 10,
    formats: ['Standard', 'Dolby Atmos'],
    accessibility: {
      sv: 'Hiss, rullstolsplatser, hörslinga',
      en: 'Elevator, wheelchair seating, hearing loop',
    },
    officialUrl: 'https://www.filmstaden.se/biograf/biopalatset/',
  },
  {
    id: 'gota',
    name: 'Biograf Göta',
    cityId: 'goteborg',
    cityName: {sv: 'Göteborg', en: 'Gothenburg'},
    address: 'Götaplatsen 9, Göteborg',
    screensCount: 4,
    formats: ['Standard', 'VIP'],
    accessibility: {
      sv: 'Rullstolsplatser, hörslinga',
      en: 'Wheelchair seating, hearing loop',
    },
    officialUrl: 'https://www.filmstaden.se/biograf/gota/',
  },
  {
    id: 'storgatan',
    name: 'Filmstaden Storgatan',
    cityId: 'malmo',
    cityName: {sv: 'Malmö', en: 'Malmö'},
    address: 'Storgatan 22, Malmö',
    screensCount: 8,
    formats: ['Standard', 'Dolby Atmos'],
    accessibility: {
      sv: 'Hiss, rullstolsplatser, hörslinga',
      en: 'Elevator, wheelchair seating, hearing loop',
    },
    officialUrl: 'https://www.filmstaden.se/biograf/filmstaden-storgatan/',
  },
  {
    id: 'entre',
    name: 'Filmstaden Entré',
    cityId: 'malmo',
    cityName: {sv: 'Malmö', en: 'Malmö'},
    address: 'Fredsgatan 14, Malmö',
    screensCount: 5,
    formats: ['Standard', '3D'],
    accessibility: {
      sv: 'Hiss, rullstolsplatser, hörslinga',
      en: 'Elevator, wheelchair seating, hearing loop',
    },
    officialUrl: 'https://www.filmstaden.se/biograf/filmstaden-entre/',
  },
  {
    id: 'royal',
    name: 'Royal Malmö',
    cityId: 'malmo',
    cityName: {sv: 'Malmö', en: 'Malmö'},
    address: 'Södra Förstadsgatan 37, Malmö',
    screensCount: 1,
    formats: ['Standard', 'Dolby Atmos'],
    accessibility: {
      sv: 'Rullstolsplatser, klassisk storsalong',
      en: 'Wheelchair seating, grand single screen',
    },
    officialUrl: 'https://www.filmstaden.se/biograf/royal-malmo/',
  },
  {
    id: 'luxe-uppsala',
    name: 'Filmstaden Luxe Uppsala',
    cityId: 'uppsala',
    cityName: {sv: 'Uppsala', en: 'Uppsala'},
    address: 'Dragarbrunnsgatan 44, Uppsala',
    screensCount: 12,
    formats: ['Standard', 'IMAX', 'Dolby Atmos', 'VIP'],
    accessibility: {
      sv: 'Full tillgänglighet, recliner-fåtöljer, hörslinga',
      en: 'Full accessibility, recliner seats, hearing loop',
    },
    officialUrl: 'https://www.filmstaden.se/biograf/filmstaden-luxe-uppsala/',
  },
  {
    id: 'linkoping',
    name: 'Filmstaden Linköping',
    cityId: 'linkoping',
    cityName: {sv: 'Linköping', en: 'Linköping'},
    address: 'Ågatan 39, Linköping',
    screensCount: 8,
    formats: ['Standard', 'Dolby Atmos', '3D'],
    accessibility: {
      sv: 'Hiss, rullstolsplatser, hörslinga',
      en: 'Elevator, wheelchair seating, hearing loop',
    },
    officialUrl: 'https://www.filmstaden.se/biograf/filmstaden-linkoping/',
  },
  {
    id: 'lund',
    name: 'Filmstaden Lund',
    cityId: 'lund',
    cityName: {sv: 'Lund', en: 'Lund'},
    address: 'Västra Mårtensgatan 12, Lund',
    screensCount: 7,
    formats: ['Standard', 'Dolby Atmos'],
    accessibility: {
      sv: 'Hiss, rullstolsplatser, hörslinga',
      en: 'Elevator, wheelchair seating, hearing loop',
    },
    officialUrl: 'https://www.filmstaden.se/biograf/filmstaden-lund/',
  },
  {
    id: 'orebro',
    name: 'Filmstaden Örebro',
    cityId: 'orebro',
    cityName: {sv: 'Örebro', en: 'Örebro'},
    address: 'Drottninggatan 6, Örebro',
    screensCount: 10,
    formats: ['Standard', 'Dolby Atmos', 'VIP', '3D'],
    accessibility: {
      sv: 'Full tillgänglighet, hörslinga',
      en: 'Full accessibility, hearing loop',
    },
    officialUrl: 'https://www.filmstaden.se/biograf/filmstaden-orebro/',
  },
  {
    id: 'vasteras',
    name: 'Filmstaden Västerås',
    cityId: 'vasteras',
    cityName: {sv: 'Västerås', en: 'Västerås'},
    address: 'Smedjegatan 3, Västerås',
    screensCount: 7,
    formats: ['Standard', 'Dolby Atmos'],
    accessibility: {
      sv: 'Hiss, rullstolsplatser, hörslinga',
      en: 'Elevator, wheelchair seating, hearing loop',
    },
    officialUrl: 'https://www.filmstaden.se/biograf/filmstaden-vasteras/',
  },
  {
    id: 'helsingborg',
    name: 'Filmstaden Helsingborg',
    cityId: 'helsingborg',
    cityName: {sv: 'Helsingborg', en: 'Helsingborg'},
    address: 'Mäster Palms plats 10, Helsingborg',
    screensCount: 7,
    formats: ['Standard', 'Dolby Atmos', '3D'],
    accessibility: {
      sv: 'Hiss, rullstolsplatser, hörslinga',
      en: 'Elevator, wheelchair seating, hearing loop',
    },
    officialUrl: 'https://www.filmstaden.se/biograf/filmstaden-helsingborg/',
  },
  {
    id: 'umea',
    name: 'Filmstaden Umeå',
    cityId: 'umea',
    cityName: {sv: 'Umeå', en: 'Umeå'},
    address: 'Östra Rådhusgatan 2D, Umeå',
    screensCount: 9,
    formats: ['Standard', 'Dolby Atmos', 'VIP'],
    accessibility: {
      sv: 'Full tillgänglighet, hörslinga',
      en: 'Full accessibility, hearing loop',
    },
    officialUrl: 'https://www.filmstaden.se/biograf/filmstaden-umea/',
  },
];

export const OFFICIAL_LINKS = {
  home: 'https://www.filmstaden.se/',
  movies: 'https://www.filmstaden.se/film/',
  showtimes: 'https://www.filmstaden.se/forestallningar/',
  theaters: 'https://www.filmstaden.se/biografer/',
} as const;

export function buildDefaultCatalog(): CatalogBundle {
  return {
    updatedAt: new Date().toISOString(),
    sourceLabel: {
      sv: 'Verifierad svensk biografkatalog med officiella filmstaden.se-länkar',
      en: 'Verified Swedish theater directory with official filmstaden.se links',
    },
    theaters: DEFAULT_THEATERS,
    movies: [],
    screenings: [],
  };
}

export function loadCatalog(): {catalog: CatalogBundle; isCustom: boolean} {
  try {
    const raw = localStorage.getItem(CUSTOM_CATALOG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as CatalogBundle;
      if (
        Array.isArray(parsed.theaters) &&
        Array.isArray(parsed.movies) &&
        Array.isArray(parsed.screenings) &&
        parsed.theaters.length > 0
      ) {
        return {catalog: parsed, isCustom: true};
      }
    }
  } catch {
    // Fallback cleanly to default verified theater catalog
  }
  return {catalog: buildDefaultCatalog(), isCustom: false};
}

export function saveCustomCatalog(rawJson: string): CatalogBundle {
  const parsed = JSON.parse(rawJson) as CatalogBundle;
  if (
    !parsed ||
    !Array.isArray(parsed.theaters) ||
    !Array.isArray(parsed.movies) ||
    !Array.isArray(parsed.screenings)
  ) {
    throw new Error('Invalid catalog structure');
  }
  localStorage.setItem(CUSTOM_CATALOG_KEY, JSON.stringify(parsed));
  return parsed;
}

export function resetCustomCatalog(): CatalogBundle {
  localStorage.removeItem(CUSTOM_CATALOG_KEY);
  return buildDefaultCatalog();
}

export function getOfficialFilmstadenSearchUrl(query: string): string {
  const trimmed = query.trim();
  if (!trimmed) return OFFICIAL_LINKS.movies;
  return `https://www.filmstaden.se/sok/?q=${encodeURIComponent(trimmed)}`;
}
