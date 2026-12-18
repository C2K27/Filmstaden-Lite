import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';
import {applyDeviceCompatibilityClasses, isNativeAndroidApp} from './services/runtime';

// Apply older-phone/low-memory compatibility class before first React render
applyDeviceCompatibilityClasses();

if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  if (isNativeAndroidApp()) {
    // Inside the packaged Android APK, assets are bundled locally.
    // Actively purge any legacy Workbox Service Worker + caches so APK upgrades never serve stale builds.
    navigator.serviceWorker
      .getRegistrations()
      .then((regs) => Promise.all(regs.map((reg) => reg.unregister())))
      .catch(() => {});
    if (typeof caches !== 'undefined' && typeof caches.keys === 'function') {
      caches
        .keys()
        .then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
        .catch(() => {});
    }
  } else {
    registerSW({immediate: true});
  }
}

createRoot(document.getElementById('root')!).render(<App />);
