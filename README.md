<p align="center">
  <img src="./public/assets/aistudio/1797612934870_7d73fb3c.jpg" alt="Filmstaden Lite — Faster. Cleaner. Private." width="100%" />
</p>

<h1 align="center">Filmstaden Lite</h1>

<p align="center">
  <strong>Faster. Cleaner. Private.</strong><br />
  An independent, ad-free Swedish cinema companion for live showtimes, upcoming premieres, IMDb ratings, trailers, seat planning, and offline QR / <code>.pkpass</code> ticket access — in Swedish &amp; English.
</p>

<p align="center">
  <a href="https://github.com/C2K27/Filmstaden-Lite/releases/latest/download/Filmstaden-Lite.apk">
    <img src="https://img.shields.io/badge/Download-Android%20APK%20v1.9.0-C81E2B?style=for-the-badge&logo=android&logoColor=white" alt="Download Android APK v1.9.0" />
  </a>
  <a href="https://github.com/C2K27/Filmstaden-Lite/releases/latest">
    <img src="https://img.shields.io/badge/Latest%20Release-v1.9.0-1B1B1F?style=for-the-badge&logo=github&logoColor=white" alt="Latest Release v1.9.0" />
  </a>
  <a href="https://github.com/C2K27/Filmstaden-Lite/actions/workflows/android-apk.yml">
    <img src="https://img.shields.io/badge/APK%20Builds-Automated-22C55E?style=for-the-badge&logo=githubactions&logoColor=white" alt="Automated APK Builds" />
  </a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Android-8.0%2B%20(API%2023%2B)-27272A?style=flat-square&logo=android&logoColor=white" alt="Android 8.0+" />
  <img src="https://img.shields.io/badge/iOS%20PWA-14%2B-27272A?style=flat-square&logo=apple&logoColor=white" alt="iOS 14+ PWA" />
  <img src="https://img.shields.io/badge/Tracking-Zero%20Ads%20%E2%80%A2%20Zero%20Telemetry-27272A?style=flat-square" alt="Zero Ads Zero Telemetry" />
  <img src="https://img.shields.io/badge/Languages-Svenska%20%E2%80%A2%20English-27272A?style=flat-square" alt="Swedish and English" />
</p>

---

## Download & Install (Android APK)

- **Direct APK download:** [Filmstaden-Lite.apk (v1.9.0)](https://github.com/C2K27/Filmstaden-Lite/releases/latest/download/Filmstaden-Lite.apk)
- **Release pages:** [Latest Release](https://github.com/C2K27/Filmstaden-Lite/releases/latest) · [All Releases](https://github.com/C2K27/Filmstaden-Lite/releases) · [GitHub Actions APK Builds](https://github.com/C2K27/Filmstaden-Lite/actions/workflows/android-apk.yml)

### Quick install or upgrade on Android

1. Tap **[Filmstaden-Lite.apk (v1.9.0)](https://github.com/C2K27/Filmstaden-Lite/releases/latest/download/Filmstaden-Lite.apk)** on your Android phone.
2. Open the downloaded file and approve installing apps from your browser when prompted.
3. Upgrading over an older version automatically clears legacy WebView Service Worker caches while keeping your saved tickets, watchlist, and preferences intact.

> Every push to `main` automatically compiles, verifies, and publishes an updated `Filmstaden-Lite.apk` to the `latest` GitHub Release.

---

## Key Features

### Live Movies, IMDb Scores & Trailers
- **Now Playing & Upcoming in Sweden** — Browse current Swedish cinema charts, upcoming theatrical premieres, and live movie search with instant poster grids or compact list views.
- **Live IMDb Ratings & Full Film Details** — Gold-star IMDb corner badges on movie cards, plus full cast, director, writers, runtime, age rating, vote count, genres, and synopsis inside the movie detail sheet.
- **Autoplaying Muted Trailers** — Privacy-enhanced (`youtube-nocookie.com`) official trailers autoplay muted on open with one-tap unmute and smooth swipe-down dismissal.
- **Premiere Reminders & Watchlist** — Save upcoming films locally and receive day-before and opening-day premiere notifications.

### Swedish Theaters, Seat Planning & Booking
- **All Major Swedish Cities** — Filter showtimes across Stockholm, Göteborg, Malmö, Uppsala, Linköping, Lund, Örebro, Västerås, Helsingborg, and Umeå with Standard, IMAX, Dolby Atmos, VIP, and 3D format tags.
- **Nearest Theater Sorting** — Optional on-device distance sorting (location never leaves your phone) with one-tap external directions and favorite cinema pinning.
- **Interactive Auditorium Seat Planner** — Preview sightlines and pick seats with optional haptic feedback before opening official Filmstaden booking.

### Offline Ticket Vault & Personal Cinema Stats
- **Offline QR & `.pkpass` Wallet** — Scan ticket QR codes with your camera, import ticket screenshots or Apple Wallet `.pkpass` files, or add tickets manually for instant offline door scanning.
- **Vault Privacy Controls** — Optional local PIN lock and privacy blur for sensitive ticket codes.
- **Cinema Stats & History Sync** — Local Year-in-Review statistics, personal ratings, Letterboxd RSS sync, and IMDb watch-history matching stored exclusively on your device.

---

## Privacy & Architecture

- **100% Self-Contained Android APK** — No private proxy servers or external app backends. The Android app fetches public movie metadata, live IMDb GraphQL scores/credits, high-resolution portrait posters, and official YouTube trailers directly on device via native Capacitor HTTP (`CapacitorHttp.request`).
- **Zero Tracking, Zero Accounts** — No analytics SDKs, no ad networks, no crash telemetry, and no cloud user accounts. Your tickets, watchlist, ratings, and preferences stay strictly in local device storage and can be wiped in one tap from Settings.
- **Privacy-Hardened In-App Checkout (Android)** — Opening Filmstaden checkout launches a process-isolated `PrivateCheckoutActivity` with built-in tracker/ad domain blocking, automatic cookie and storage wipe on close, and direct native handoff to **Swish** and **BankID**.

---

## Device Compatibility & Performance

- **Broad Older-Phone Support** — Targets **Android 8.0+ (API 23+ / Chrome 80+)** and **iOS 14+ (Safari 14+)** with safe viewport fallbacks (`vh`/`dvh`) and edge-to-edge notch/cutout inset handling.
- **Adaptive Smooth Mode** — Automatically reduces heavy blur and animation effects on older WebViews and low-RAM phones while keeping full visual polish on modern devices.
- **Guaranteed Fresh Upgrades** — Packaging the APK replaces the web PWA Workbox Service Worker with a self-destructing upgrade cleaner and purges stale Chromium Service Worker caches on `versionCode` bump, ensuring upgraded phones always render the newly installed version immediately.

---

## Development & Self-Hosting

### Prerequisites
- Node.js 22+
- Java 21 + Android SDK (only needed if compiling the Android APK locally)

### Run locally

```bash
npm install
npm run dev
```

The development server runs on `http://localhost:3000`.

### Build & type-check

```bash
npm run lint
npm run build
```

### Automated Android APK Pipeline

The GitHub Actions workflow (`.github/workflows/android-apk.yml`) automatically:
1. Installs dependencies and builds the web bundle (`npm run build`).
2. Initializes Capacitor 7 Android, runs `scripts/configure-android.mjs` (icons, `minSdkVersion = 23`, `MainActivity.java`, `PrivateCheckoutActivity.java`, and Service Worker upgrade cleaner), and syncs assets (`npx cap sync android`).
3. Compiles and verifies `Filmstaden-Lite.apk` with `gradlew assembleDebug` and `apksigner`.
4. Publishes `Filmstaden-Lite.apk` to the rolling `latest` GitHub Release (and versioned `v*` tag releases).

---

## Disclaimer

Filmstaden Lite is an independent, unofficial, privacy-focused companion app and is not affiliated with, endorsed by, or sponsored by Filmstaden AB. All official ticket purchases take place directly on `filmstaden.se`.
