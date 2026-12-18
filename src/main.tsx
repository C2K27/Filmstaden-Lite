import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';
import {applyDeviceCompatibilityClasses, isNativeAndroidApp} from './services/runtime';

// Apply older-phone/low-memory compatibility class before first React render
applyDeviceCompatibilityClasses();

if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  if (isNativeAndroidApp()) {
    // Inside the packaged Android APK, all web assets are bundled natively inside assets/public.
    // Actively purge any legacy Workbox Service Worker + caches from older APK versions and
    // reload once if a stale Service Worker was still controlling the document.
    const hadController = Boolean(navigator.serviceWorker.controller);
    const cleanupTasks: Promise<unknown>[] = [
      navigator.serviceWorker
        .getRegistrations()
        .then((regs) => Promise.all(regs.map((reg) => reg.unregister())))
        .catch(() => {}),
    ];
    if (typeof caches !== 'undefined' && typeof caches.keys === 'function') {
      cleanupTasks.push(
        caches
          .keys()
          .then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
          .catch(() => {}),
      );
    }
    Promise.all(cleanupTasks).then(() => {
      if (hadController) {
        try {
          if (!sessionStorage.getItem('fslite_sw_purged_reload')) {
            sessionStorage.setItem('fslite_sw_purged_reload', '1');
            window.location.reload();
          }
        } catch {
          // Ignore storage unavailability
        }
      }
    });
  } else {
    registerSW({immediate: true});
  }
}

createRoot(document.getElementById('root')!).render(<App />);
