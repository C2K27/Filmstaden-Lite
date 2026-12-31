<p align="center">
  <img src="./public/assets/banner.jpg" alt="Filmstaden Lite banner" width="100%" />
</p>

<h1 align="center">Filmstaden Lite</h1>

<p align="center">
  <strong>Faster. Cleaner. Private.</strong><br /> 
  Ad-free Swedish cinema companion for live showtimes, upcoming premieres, IMDb ratings, trailers, and offline QR / <code>.pkpass</code> tickets in Swedish and English.
</p>

<p align="center">
  <a href="https://github.com/C2K27/Filmstaden-Lite/releases/latest/download/Filmstaden-Lite.apk">
    <img src="https://img.shields.io/badge/Download_Android_APK-v1.13.0-C81E2B?style=for-the-badge&logo=android&logoColor=white" alt="Download Android APK v1.13.0" />
  </a>
  <a href="https://github.com/C2K27/Filmstaden-Lite/releases/latest/download/Filmstaden-Lite.ipa">
    <img src="https://img.shields.io/badge/Download_iPhone_IPA-v1.13.0-18181B?style=for-the-badge&logo=apple&logoColor=white" alt="Download iPhone IPA v1.13.0" />
  </a>
  <a href="https://github.com/C2K27/Filmstaden-Lite/releases/latest/download/Filmstaden-Lite.apk.sha256">
    <img src="https://img.shields.io/badge/APK_SHA--256-v1.13.0-27272A?style=for-the-badge&logo=checkmarx&logoColor=white" alt="Download Android APK SHA-256 Checksum v1.13.0" />
  </a>
  <a href="https://github.com/C2K27/Filmstaden-Lite/releases/latest/download/Filmstaden-Lite.ipa.sha256">
    <img src="https://img.shields.io/badge/IPA_SHA--256-v1.13.0-27272A?style=for-the-badge&logo=checkmarx&logoColor=white" alt="Download iPhone IPA SHA-256 Checksum v1.13.0" />
  </a>
  <a href="https://github.com/C2K27/Filmstaden-Lite/releases/latest">
    <img src="https://img.shields.io/badge/Latest_Release-v1.13.0-27272A?style=for-the-badge&logo=github&logoColor=white" alt="Latest Release v1.13.0" />
  </a>
  <a href="https://filmstaden-lite.ai.studio/">
    <img src="https://img.shields.io/badge/Launch_Web_App-PWA-141417?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Launch Web App" />
  </a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Android-8.0%2B-27272A?style=flat-square&logo=android&logoColor=white" alt="Android 8.0+" />
  <img src="https://img.shields.io/badge/iOS-14%2B_%C2%B7_Native_IPA_%26_PWA-27272A?style=flat-square&logo=apple&logoColor=white" alt="iOS 14+ Native IPA and PWA" />
  <a href="https://github.com/C2K27/Filmstaden-Lite/blob/main/fdroid/se.filmstaden.lite.yml">
    <img src="https://img.shields.io/badge/F--Droid-Ready-1976D2?style=flat-square&logo=f-droid&logoColor=white" alt="F-Droid Ready" />
  </a>
  <a href="./LICENSE">
    <img src="https://img.shields.io/badge/License-MIT-27272A?style=flat-square" alt="MIT License" />
  </a>
  <img src="https://img.shields.io/badge/Privacy-Zero_Ads_%C2%B7_Zero_Tracking-27272A?style=flat-square" alt="Zero Ads Zero Tracking" />
  <img src="https://img.shields.io/badge/Languages-Svenska_%C2%B7_English-27272A?style=flat-square" alt="Swedish and English" />
</p>

<p align="center">
  <a href="https://filmstaden-lite.ai.studio/">filmstaden-lite.ai.studio</a> &middot;
  <a href="https://github.com/C2K27/Filmstaden-Lite/releases">All Releases</a> &middot;
  <a href="https://github.com/C2K27/Filmstaden-Lite/actions">Build Status</a>
</p>

---

## Features

- **Glassmorphic Spatial UI & Smooth Motion:** Frosted floating navigation rails, tactile glass sheets, spring focus transitions, and full light and dark theme parity with automatic low-power fallbacks.
- **Theater-Only Swedish Catalog & Fluid Live Showtimes:** Now Showing and Upcoming cinema releases across 10 Swedish regions plus All Sweden scope, partitioned by Europe/Stockholm dates with a rebuilt date/format showtimes guide, IMDb sorting, and hourly sync.
- **Official Trailers & Clean Poster Cards:** Plays official cinema-supplied trailers via privacy-enhanced `youtube-nocookie.com` (linking to Filmstaden when unavailable), with zero artwork overlays and footer action controls.
- **Verified Security & Checksums:** Strict exact-host HTTPS media allowlisting, versioned offline caches with retry-aware fallback states, and SHA-256 verified Android APK, iPhone IPA, and OTA live updates.
- **Native iPhone App (IPA) & Safari PWA:** Automated macOS GitHub Actions build producing an unsigned `Filmstaden-Lite.ipa` with native Taptic Engine haptics, status bar theme sync, Swish/BankID URL schemes, and in-app `SFSafariViewController` checkout (ready for AltStore, SideStore, TrollStore, Sideloadly, or Xcode signing), alongside instant Safari Add to Home Screen support.
- **17 Cinemas Across 10 Regions:** Nearest theater sorting, favorite pinning, format filters (IMAX, Dolby Atmos, VIP, 3D), and interactive seat planning.
- **Offline Ticket Vault & Cinema-Gate Mode:** Store QR screenshots or `.pkpass` tickets locally with PIN lock, privacy blur, max-contrast scanner mode, `.ics` calendar export, and isolated Swish/BankID checkout.
- **F-Droid Ready FOSS Build:** Includes MIT `LICENSE`, Fastlane Triple-T metadata (`fastlane/metadata/android/`), F-Droid build recipe (`fdroid/se.filmstaden.lite.yml`), disabled Play `DependencyInfoBlock`, zero external font requests, and no self-updater when built with `VITE_DIST_CHANNEL=fdroid` and `FDROID_BUILD=1`.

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

*Licensed under the MIT License. Independent, unofficial companion app. Not affiliated with or endorsed by Filmstaden AB.*
