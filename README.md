![Filmstaden Lite Banner](./public/assets/aistudio/1797164134015_9d1bf86b.jpg)

# Filmstaden Lite

A fast, private, ad-free Swedish cinema companion for browsing real Swedish movies and trailers, reaching official Filmstaden showtimes, and storing ticket QR codes offline in Swedish and English.

## Working Features

- **Live Swedish movie search, Grid/List views, and privacy-first trailers**: Fetches real Swedish-region releases (`/api/movies`) and live full-catalog search results (`/api/movies/search`) via a local server proxy with offline caching. Switch between Poster Grid and Compact List views, filter by **With trailer**, launch trailers in one tap from any card or row, skip **Previous / Next** trailers, toggle wide **Theater mode**, use keyboard shortcuts (`ArrowLeft`, `ArrowRight`, `M`, `T`, `Escape`), and choose **Click to play**, **Auto-play**, or **Off** (plus **Start muted**) using `youtube-nocookie.com` or direct streams with zero third-party video loads when off or idle.
- **Verified Swedish theater directory**: 17 Filmstaden cinemas across 10 Swedish cities (Stockholm, Gothenburg, Malmo, Uppsala, Linkoping, Lund, Orebro, Vasteras, Helsingborg, and Umea) with real addresses, hall counts, formats, favorite pinning, and direct links to official `filmstaden.se` live showtimes and movie search.
- **Offline ticket vault**: Import tickets locally from Apple Wallet `.pkpass` files, QR screenshots, an on-demand rear camera QR scanner, or manual booking details, plus in-place ticket editing.
- **Ticket protection and reminders**: Optional QR privacy mask, local 4-digit PIN lock (salted SHA-256 hash stored only on-device), Wake Lock toggle at the gate, and offline `.ics` calendar export with a 30-minute reminder.
- **Backup and portability**: Export and restore local JSON backups on-device, import an optional custom schedule JSON, or wipe all local data in one step.
- **Localization and theming**: Full Swedish and English UI, dates, and 24-hour times, plus Dark, Light, and System themes.
- **Web and phone PWA**: Offline-ready service worker with home-screen installation on Android, iOS, and desktop.

## Setup

```bash
npm install
npm run dev
```

Build and run for production:

```bash
npm run build
npm start
```

Optional environment variable (server-side only): set `TMDB_ACCESS_TOKEN` or `TMDB_API_KEY` (see `.env.example`) to use TMDB `region=SE` theatrical now-playing listings and official YouTube trailers. When unset, the server automatically uses Apple's public Sweden movie catalog with direct trailers.

To install on Android, open the app in Chrome or Firefox and select **Install app** from Settings or the browser menu. On iOS, open in Safari and choose **Share > Add to Home Screen**.

## Privacy Principles

- Zero analytics, ad SDKs, or third-party trackers.
- Zero trailer iframes or video streams load until clicked (in default Click-to-play mode) or ever (when set to Off).
- Camera permission is requested only when you tap **Start Camera QR Scanner** and is released immediately after scanning or closing.
- Tickets, favorites, preferences, and PIN hashes stay strictly on-device.

## Known Limitations

- Filmstaden does not publish a public third-party developer API. Live showtimes, seat selection, member login, and payment stay on official `filmstaden.se` pages without bypassing authentication or validation.

## Planned Improvements

- Optional native Android Kotlin / Jetpack Compose client sharing the same local vault format and bilingual architecture.
