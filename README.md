<p align="center">
  <img src="./public/assets/aistudio/1797612934870_7d73fb3c.jpg" alt="Filmstaden Lite banner" width="100%" />
</p>

<h1 align="center">Filmstaden Lite</h1>

<p align="center">
  <strong>Faster. Cleaner. Private.</strong><br />
  An ad-free Swedish cinema companion for live showtimes, upcoming premieres, IMDb ratings, trailers, and offline QR / <code>.pkpass</code> tickets in Swedish and English.
</p>

<p align="center">
  <a href="https://github.com/C2K27/Filmstaden-Lite/releases/latest/download/Filmstaden-Lite.apk">
    <img src="https://img.shields.io/badge/Download_Android_APK-v1.12.0-C81E2B?style=for-the-badge&logo=android&logoColor=white" alt="Download Android APK v1.12.0" />
  </a>
  <a href="https://github.com/C2K27/Filmstaden-Lite/releases/latest">
    <img src="https://img.shields.io/badge/Latest_Release-v1.12.0-18181B?style=for-the-badge&logo=github&logoColor=white" alt="Latest Release v1.12.0" />
  </a>
  <a href="https://github.com/C2K27/Filmstaden-Lite/releases">
    <img src="https://img.shields.io/badge/All_Releases-Archive-27272A?style=for-the-badge&logo=github&logoColor=white" alt="All Releases" />
  </a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Android-8.0%2B_(API_23%2B)-27272A?style=flat-square&logo=android&logoColor=white" alt="Android 8.0+" />
  <img src="https://img.shields.io/badge/iOS_PWA-14%2B-27272A?style=flat-square&logo=apple&logoColor=white" alt="iOS 14+ PWA" />
  <img src="https://img.shields.io/badge/Privacy-Zero_Ads_%C2%B7_Zero_Tracking-27272A?style=flat-square" alt="Zero Ads Zero Tracking" />
  <img src="https://img.shields.io/badge/Languages-Svenska_%C2%B7_English-27272A?style=flat-square" alt="Swedish and English" />
</p>

---

## Download (Android)

1. Tap **[Download Filmstaden-Lite.apk (v1.12.0)](https://github.com/C2K27/Filmstaden-Lite/releases/latest/download/Filmstaden-Lite.apk)** on your Android phone.
2. Open the downloaded file and approve installing apps from your browser when prompted.
3. Upgrading over an older version clears stale WebView caches automatically while keeping your tickets, watchlist, and settings safe.

Direct links: [Latest APK (v1.12.0)](https://github.com/C2K27/Filmstaden-Lite/releases/latest/download/Filmstaden-Lite.apk) · [Release Notes](https://github.com/C2K27/Filmstaden-Lite/releases/latest) · [Automated Builds](https://github.com/C2K27/Filmstaden-Lite/actions/workflows/android-apk.yml)

---

## Highlights

- **Verified Swedish Theater-Only Catalog:** Live Now Playing and full Upcoming Swedish cinema catalogs verified directly against active theater screenings (zero Netflix exclusives or expired VOD rentals), strictly separated with zero overlap.
- **Hourly Live Sync & Full Pagination:** Automatic hourly refresh with a visible Last Updated timestamp, graceful fallback banner if a feed drops, and Load More / Show All pagination across the entire catalog.
- **Private Autoplay Trailers:** Muted `youtube-nocookie.com` trailers with one-tap unmute, clean Replay stop on finish (never auto-plays another video), and drag-down sheet dismissal.
- **17 Cinemas Across 10 Cities:** Nearest theater sorting, favorite pinning, format filters (IMAX, Dolby Atmos, VIP, 3D), and interactive seat planning.
- **Offline Ticket Vault:** Scan or import QR screenshots, Apple Wallet `.pkpass` files, or manual tickets with optional local PIN lock and privacy blur.
- **Private Checkout on Android:** Process-isolated checkout with tracker blocking, automatic cookie wipe on close, and direct Swish and BankID handoff.
- **100% Self-Contained & Local:** No accounts, no analytics, no proxy server dependencies, and broad compatibility back to Android 8 and iOS 14.

---

## Support with Monero (Optional)

Filmstaden Lite is free and ad-free. If you find it useful, you can optionally donate with Monero (XMR).

<details open>
  <summary><strong>Show / Hide Monero QR &amp; Address</strong></summary>
  <br />
  <p align="center">
    <img src="./public/assets/monero-qr.png" alt="Monero donation QR code" width="180" height="180" />
  </p>

```text
84mcKLoCHRAjUugKx7Ru5vQFkU671xZYac8qczU6BLtH4HRsp6JgcE5Zri1YEDgyRo2B2ex739BupUsG5jgdbyVdJt8eCVd
```

</details>

---

## Local Development

```bash
npm install
npm run dev
```

Build and type-check:

```bash
npm run lint
npm run build
```

---

## Disclaimer

Filmstaden Lite is an independent, unofficial companion app and is not affiliated with or endorsed by Filmstaden AB. All official ticket purchases happen directly on `filmstaden.se`.
