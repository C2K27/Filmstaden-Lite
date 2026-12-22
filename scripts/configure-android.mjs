import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const androidMainDir = path.join(rootDir, 'android', 'app', 'src', 'main');
const resDir = path.join(androidMainDir, 'res');
const manifestPath = path.join(androidMainDir, 'AndroidManifest.xml');
const mainActivityPath = path.join(
  androidMainDir,
  'java',
  'se',
  'filmstaden',
  'lite',
  'MainActivity.java',
);
const checkoutActivityPath = path.join(
  androidMainDir,
  'java',
  'se',
  'filmstaden',
  'lite',
  'PrivateCheckoutActivity.java',
);

if (!fs.existsSync(androidMainDir)) {
  throw new Error('Android project not found. Run "npx cap add android" first.');
}

// 0. Sync Android app versionName and monotonically increasing versionCode from package.json
const pkgPath = path.join(rootDir, 'package.json');
const buildGradlePath = path.join(rootDir, 'android', 'app', 'build.gradle');
let configuredVersionName = '1.11.0';
let configuredVersionCode = 11100;
if (fs.existsSync(pkgPath)) {
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const rawVer = typeof pkg.version === 'string' && pkg.version.trim() && pkg.version.trim() !== '0.0.0'
    ? pkg.version.trim()
    : '1.11.0';
  configuredVersionName = rawVer;
  const parts = rawVer.split('.').map((p) => Number.parseInt(p, 10));
  const major = Number.isFinite(parts[0]) ? parts[0] : 1;
  const minor = Number.isFinite(parts[1]) ? parts[1] : 11;
  const patch = Number.isFinite(parts[2]) ? parts[2] : 0;
  const runNum = Number.parseInt(process.env.GITHUB_RUN_NUMBER || '0', 10);
  const runOffset = Number.isFinite(runNum) && runNum > 0 ? runNum : 0;
  configuredVersionCode = major * 10000 + minor * 100 + patch + runOffset;
}
if (fs.existsSync(buildGradlePath)) {
  let gradle = fs.readFileSync(buildGradlePath, 'utf8');
  gradle = gradle.replace(/versionCode\s+\d+/, `versionCode ${configuredVersionCode}`);
  gradle = gradle.replace(/versionName\s+"[^"]*"/, `versionName "${configuredVersionName}"`);
  fs.writeFileSync(buildGradlePath, gradle, 'utf8');
}
// Keep Android minSdkVersion at 23 (Android 6.0+, comfortably covering Android 8 / API 26+)
const variablesGradlePath = path.join(rootDir, 'android', 'variables.gradle');
if (fs.existsSync(variablesGradlePath)) {
  let varsGradle = fs.readFileSync(variablesGradlePath, 'utf8');
  varsGradle = varsGradle.replace(/minSdkVersion\s*=\s*\d+/, 'minSdkVersion = 23');
  fs.writeFileSync(variablesGradlePath, varsGradle, 'utf8');
}

// 0b. Neutralize PWA Workbox Service Worker in dist/ before Capacitor syncs it into the APK!
// Replaces dist/sw.js with a tiny self-destructing kill-switch so any phone upgrading from an
// older APK (v1.0-v1.8) immediately evicts old Workbox precached bundles without touching localStorage.
const distDir = path.join(rootDir, 'dist');
if (fs.existsSync(distDir)) {
  for (const entry of fs.readdirSync(distDir)) {
    if (/^workbox-.*\.js$/i.test(entry)) {
      fs.unlinkSync(path.join(distDir, entry));
    }
  }
  const killSwitchSw = `// Filmstaden Lite Android APK Service Worker Kill-Switch (v${configuredVersionName})
self.addEventListener('install', function () {
  self.skipWaiting();
});
self.addEventListener('activate', function (event) {
  event.waitUntil(
    (async function () {
      try {
        var keys = await caches.keys();
        await Promise.all(keys.map(function (k) { return caches.delete(k); }));
      } catch (e) {}
      try {
        await self.registration.unregister();
      } catch (e) {}
      try {
        var clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        for (var i = 0; i < clients.length; i++) {
          var client = clients[i];
          if (client && typeof client.navigate === 'function' && client.url) {
            client.navigate(client.url);
          }
        }
      } catch (e) {}
    })()
  );
});
`;
  fs.writeFileSync(path.join(distDir, 'sw.js'), killSwitchSw, 'utf8');
}

// 1. Configure Filmstaden Lite adaptive & legacy launcher icons
const standardIconSrc = path.join(rootDir, 'public', 'pwa-512x512.png');
const maskableIconSrc = fs.existsSync(path.join(rootDir, 'public', 'pwa-maskable-512x512.png'))
  ? path.join(rootDir, 'public', 'pwa-maskable-512x512.png')
  : standardIconSrc;

if (!fs.existsSync(standardIconSrc)) {
  throw new Error('Missing public/pwa-512x512.png launcher icon asset.');
}

const mipmapBuckets = [
  'mipmap-mdpi',
  'mipmap-hdpi',
  'mipmap-xhdpi',
  'mipmap-xxhdpi',
  'mipmap-xxxhdpi',
];

for (const bucket of mipmapBuckets) {
  const targetDir = path.join(resDir, bucket);
  fs.mkdirSync(targetDir, {recursive: true});
  fs.copyFileSync(standardIconSrc, path.join(targetDir, 'ic_launcher.png'));
  fs.copyFileSync(standardIconSrc, path.join(targetDir, 'ic_launcher_round.png'));
  fs.copyFileSync(maskableIconSrc, path.join(targetDir, 'ic_launcher_foreground.png'));
}

// Remove Capacitor's default vector foreground drawables to prevent duplicate resource collisions
for (const staleRel of [
  path.join('drawable', 'ic_launcher_foreground.xml'),
  path.join('drawable-v24', 'ic_launcher_foreground.xml'),
  path.join('drawable', 'ic_launcher_background.xml'),
]) {
  const stalePath = path.join(resDir, staleRel);
  if (fs.existsSync(stalePath)) {
    fs.unlinkSync(stalePath);
  }
}

const valuesDir = path.join(resDir, 'values');
fs.mkdirSync(valuesDir, {recursive: true});
fs.writeFileSync(
  path.join(valuesDir, 'ic_launcher_background.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">#111113</color>
</resources>
`,
  'utf8',
);

const anyDpiDir = path.join(resDir, 'mipmap-anydpi-v26');
fs.mkdirSync(anyDpiDir, {recursive: true});
const adaptiveIconXml = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background" />
    <foreground android:drawable="@mipmap/ic_launcher_foreground" />
</adaptive-icon>
`;
fs.writeFileSync(path.join(anyDpiDir, 'ic_launcher.xml'), adaptiveIconXml, 'utf8');
fs.writeFileSync(path.join(anyDpiDir, 'ic_launcher_round.xml'), adaptiveIconXml, 'utf8');

// 2. Ensure AndroidManifest.xml declares camera, flashlight, notifications, vibration, and optional hardware features
let manifestXml = fs.readFileSync(manifestPath, 'utf8');
const requiredManifestLines = [
  '    <uses-permission android:name="android.permission.CAMERA" />',
  '    <uses-permission android:name="android.permission.FLASHLIGHT" />',
  '    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />',
  '    <uses-permission android:name="android.permission.VIBRATE" />',
  '    <uses-feature android:name="android.hardware.camera" android:required="false" />',
  '    <uses-feature android:name="android.hardware.camera.autofocus" android:required="false" />',
  '    <uses-feature android:name="android.hardware.camera.flash" android:required="false" />',
];

let manifestChanged = false;
const missingManifestLines = requiredManifestLines.filter((line) => !manifestXml.includes(line.trim()));
if (missingManifestLines.length > 0) {
  const internetTag = '<uses-permission android:name="android.permission.INTERNET" />';
  if (manifestXml.includes(internetTag)) {
    manifestXml = manifestXml.replace(
      internetTag,
      `${internetTag}\n${missingManifestLines.join('\n')}`,
    );
  } else {
    manifestXml = manifestXml.replace(
      '</manifest>',
      `${missingManifestLines.join('\n')}\n</manifest>`,
    );
  }
  manifestChanged = true;
}

// Ensure Android 11+ package visibility for Swedish payment apps (Swish & BankID schemes + App Links)
if (!manifestXml.includes('se.bankgirot.swish')) {
  const paymentQueriesXml = `    <queries>
        <intent>
            <action android:name="android.intent.action.VIEW" />
            <data android:scheme="swish" />
        </intent>
        <intent>
            <action android:name="android.intent.action.VIEW" />
            <data android:scheme="bankid" />
        </intent>
        <intent>
            <action android:name="android.intent.action.VIEW" />
            <data android:scheme="https" android:host="app.bankid.com" />
        </intent>
        <intent>
            <action android:name="android.intent.action.VIEW" />
            <data android:scheme="https" android:host="mpc.getswish.net" />
        </intent>
        <intent>
            <action android:name="android.intent.action.VIEW" />
            <data android:scheme="https" android:host="app.swish.nu" />
        </intent>
        <package android:name="se.bankgirot.swish" />
        <package android:name="com.bankid.bus" />
    </queries>`;
  manifestXml = manifestXml.replace('</manifest>', `${paymentQueriesXml}\n</manifest>`);
  manifestChanged = true;
}

// Register process-isolated, non-exported PrivateCheckoutActivity for ephemeral tracker-blocked checkout
if (!manifestXml.includes('android:name=".PrivateCheckoutActivity"')) {
  const checkoutActivityXml = `        <activity
            android:name=".PrivateCheckoutActivity"
            android:exported="false"
            android:process=":checkout"
            android:configChanges="orientation|keyboardHidden|keyboard|screenSize|locale|smallestScreenSize|screenLayout|uiMode"
            android:theme="@style/AppTheme.NoActionBar" />`;
  manifestXml = manifestXml.replace('</application>', `${checkoutActivityXml}\n    </application>`);
  manifestChanged = true;
}

if (manifestChanged) {
  fs.writeFileSync(manifestPath, manifestXml, 'utf8');
}

// 3. Configure MainActivity.java with strict local-origin camera bridge, native notifications, and edge-to-edge safe-area insets
fs.mkdirSync(path.dirname(mainActivityPath), {recursive: true});
const mainActivityJava = `package se.filmstaden.lite;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.view.HapticFeedbackConstants;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.annotation.NonNull;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import java.io.File;

public class MainActivity extends BridgeActivity {
    private static final int CAMERA_PERMISSION_REQUEST_CODE = 4201;
    private static final int NOTIFICATION_PERMISSION_REQUEST_CODE = 4202;
    private static final String PREMIERE_CHANNEL_ID = "filmstaden_premieres";
    private static final String RUNTIME_PREFS_NAME = "fslite_runtime_meta";
    private static final String KEY_LAST_VERSION_CODE = "last_version_code";
    private PermissionRequest pendingCameraRequest = null;

    private volatile boolean currentIsDark = true;
    private boolean upgradedThisLaunch = false;

    @SuppressWarnings("deprecation")
    private long getInstalledVersionCode() {
        try {
            PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                return info.getLongVersionCode();
            }
            return info.versionCode;
        } catch (Exception ignored) {
            return -1L;
        }
    }

    private void deleteRecursive(File target) {
        if (target == null || !target.exists()) return;
        if (target.isDirectory()) {
            File[] children = target.listFiles();
            if (children != null) {
                for (File child : children) {
                    deleteRecursive(child);
                }
            }
        }
        try {
            target.delete();
        } catch (Exception ignored) {
            // Non-fatal
        }
    }

    /**
     * Runs BEFORE super.onCreate(savedInstanceState) so Chromium WebView has not opened its
     * Service Worker or HTTP cache DBs yet. Removes ONLY stale Service Worker and Cache dirs
     * on APK versionCode upgrade while keeping Local Storage (tickets, watchlist, prefs) intact.
     */
    private void purgeStaleServiceWorkerBeforeWebViewBoot() {
        long currentCode = getInstalledVersionCode();
        if (currentCode <= 0L) return;
        try {
            SharedPreferences prefs = getSharedPreferences(RUNTIME_PREFS_NAME, Context.MODE_PRIVATE);
            long previousCode = prefs.getLong(KEY_LAST_VERSION_CODE, -1L);
            if (previousCode != currentCode) {
                upgradedThisLaunch = true;
                String dataDir = getApplicationInfo().dataDir;
                if (dataDir != null && !dataDir.isEmpty()) {
                    String[] staleSubpaths = new String[]{
                        "app_webview/Service Worker",
                        "app_webview/Default/Service Worker",
                        "app_webview/Cache",
                        "app_webview/Default/Cache",
                        "app_webview/Code Cache",
                        "app_webview/Default/Code Cache",
                        "app_webview/GPUCache",
                        "app_webview/Default/GPUCache"
                    };
                    for (String rel : staleSubpaths) {
                        deleteRecursive(new File(dataDir, rel));
                    }
                }
                prefs.edit().putLong(KEY_LAST_VERSION_CODE, currentCode).apply();
            }
        } catch (Exception ignored) {
            // Non-fatal
        }
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        purgeStaleServiceWorkerBeforeWebViewBoot();
        super.onCreate(savedInstanceState);
        configureEdgeToEdgeWindow();
        createPremiereNotificationChannel();
        attachNativeSafeAreaPadding();

        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebView webView = this.bridge.getWebView();
            if (upgradedThisLaunch) {
                try {
                    webView.clearCache(true);
                } catch (Exception ignored) {
                    // Non-fatal
                }
            }
            WebSettings settings = webView.getSettings();
            if (settings != null) {
                settings.setMediaPlaybackRequiresUserGesture(false);
                settings.setDomStorageEnabled(true);
            }
            webView.setBackgroundColor(Color.parseColor("#111113"));
            webView.setHapticFeedbackEnabled(true);
            webView.addJavascriptInterface(new AndroidAppBridge(), "FilmstadenAndroidBridge");
            webView.setDownloadListener(new DownloadListener() {
                @Override
                public void onDownloadStart(
                    String url,
                    String userAgent,
                    String contentDisposition,
                    String mimetype,
                    long contentLength
                ) {
                    openAllowedExternalDownload(url);
                }
            });
            webView.setWebChromeClient(new BridgeWebChromeClient(this.bridge) {
                @Override
                public void onPermissionRequest(final PermissionRequest request) {
                    if (request == null) {
                        return;
                    }

                    Uri origin = request.getOrigin();
                    boolean isLocalAppOrigin =
                        origin != null
                            && "https".equalsIgnoreCase(origin.getScheme())
                            && "localhost".equalsIgnoreCase(origin.getHost());

                    boolean wantsVideo = false;
                    for (String resource : request.getResources()) {
                        if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource)) {
                            wantsVideo = true;
                            break;
                        }
                    }

                    if (!isLocalAppOrigin || !wantsVideo) {
                        runOnUiThread(request::deny);
                        return;
                    }

                    runOnUiThread(() -> {
                        if (
                            ContextCompat.checkSelfPermission(
                                MainActivity.this,
                                Manifest.permission.CAMERA
                            ) == PackageManager.PERMISSION_GRANTED
                        ) {
                            request.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
                        } else {
                            if (pendingCameraRequest != null) {
                                pendingCameraRequest.deny();
                            }
                            pendingCameraRequest = request;
                            ActivityCompat.requestPermissions(
                                MainActivity.this,
                                new String[]{Manifest.permission.CAMERA},
                                CAMERA_PERMISSION_REQUEST_CODE
                            );
                        }
                    });
                }
            });
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        requestInsetRefresh();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            requestInsetRefresh();
            applySystemBarAppearance(currentIsDark);
        }
    }

    private int getFallbackStatusBarHeightPx() {
        int resId = getResources().getIdentifier("status_bar_height", "dimen", "android");
        if (resId > 0) {
            int px = getResources().getDimensionPixelSize(resId);
            if (px > 0) {
                return px;
            }
        }
        float density = getResources().getDisplayMetrics().density;
        return Math.round(32f * (density > 0f ? density : 1f));
    }

    private void configureEdgeToEdgeWindow() {
        Window window = getWindow();
        if (window == null) {
            return;
        }
        window.clearFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
        WindowCompat.setDecorFitsSystemWindows(window, false);
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams lp = window.getAttributes();
            lp.layoutInDisplayCutoutMode =
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            window.setAttributes(lp);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.setNavigationBarContrastEnforced(false);
        }
        applySystemBarAppearance(currentIsDark);
    }

    private void applySystemBarAppearance(final boolean isDark) {
        currentIsDark = isDark;
        runOnUiThread(() -> {
            Window window = getWindow();
            int bgColor = Color.parseColor(isDark ? "#111113" : "#F6F6F8");
            if (window != null) {
                View decor = window.getDecorView();
                if (decor != null) {
                    decor.setBackgroundColor(bgColor);
                    WindowInsetsControllerCompat controller =
                        WindowCompat.getInsetsController(window, decor);
                    if (controller != null) {
                        controller.setAppearanceLightStatusBars(!isDark);
                        controller.setAppearanceLightNavigationBars(!isDark);
                    }
                }
            }
            View rootView = findViewById(android.R.id.content);
            if (rootView != null) {
                rootView.setBackgroundColor(bgColor);
            }
            if (this.bridge != null && this.bridge.getWebView() != null) {
                this.bridge.getWebView().setBackgroundColor(bgColor);
            }
        });
    }

    private void attachNativeSafeAreaPadding() {
        View rootView = findViewById(android.R.id.content);
        if (rootView == null) {
            return;
        }
        int bgColor = Color.parseColor(currentIsDark ? "#111113" : "#F6F6F8");
        rootView.setBackgroundColor(bgColor);
        // Apply immediate frame-0 status bar clearance before first WindowInsets pass completes
        rootView.setPadding(0, getFallbackStatusBarHeightPx(), 0, 0);

        ViewCompat.setOnApplyWindowInsetsListener(rootView, (view, windowInsets) -> {
            Insets systemAndCutout = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
            );
            Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());

            int top = systemAndCutout.top;
            if (top <= 0 && windowInsets.isVisible(WindowInsetsCompat.Type.statusBars())) {
                top = getFallbackStatusBarHeightPx();
            }
            int bottom = Math.max(systemAndCutout.bottom, ime.bottom);
            int left = Math.max(0, systemAndCutout.left);
            int right = Math.max(0, systemAndCutout.right);

            view.setPadding(left, top, right, bottom);
            markWebViewNativeInsetActive();
            return WindowInsetsCompat.CONSUMED;
        });
        ViewCompat.requestApplyInsets(rootView);
    }

    private void requestInsetRefresh() {
        View rootView = findViewById(android.R.id.content);
        if (rootView != null) {
            ViewCompat.requestApplyInsets(rootView);
        }
    }

    private void markWebViewNativeInsetActive() {
        if (this.bridge == null || this.bridge.getWebView() == null) {
            return;
        }
        runOnUiThread(() -> {
            WebView webView = this.bridge.getWebView();
            if (webView != null) {
                webView.evaluateJavascript(
                    "(function(){var el=document.documentElement;if(el)el.classList.add('android-native-inset');})();",
                    null
                );
            }
        });
    }

    private void createPremiereNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                PREMIERE_CHANNEL_ID,
                "Premiere Reminders",
                NotificationManager.IMPORTANCE_DEFAULT
            );
            channel.setDescription("Day-before and opening-day reminders for upcoming cinema releases.");
            NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null) {
                manager.createNotificationChannel(channel);
            }
        }
    }

    private boolean hasNotificationPermission() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            return true;
        }
        return ContextCompat.checkSelfPermission(
            MainActivity.this,
            Manifest.permission.POST_NOTIFICATIONS
        ) == PackageManager.PERMISSION_GRANTED;
    }

    private void dispatchNotificationPermissionResult(final String state) {
        if (this.bridge == null || this.bridge.getWebView() == null) {
            return;
        }
        final String safeState = "granted".equals(state) ? "granted" : "denied";
        runOnUiThread(() -> {
            WebView webView = this.bridge.getWebView();
            if (webView != null) {
                webView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('fslite:android-notification-permission', { detail: { state: '" + safeState + "' } }));",
                    null
                );
            }
        });
    }

    @SuppressWarnings("deprecation")
    private Vibrator getHardwareVibrator() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                VibratorManager manager = (VibratorManager) getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
                if (manager != null) {
                    return manager.getDefaultVibrator();
                }
            }
            return (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
        } catch (Exception ignored) {
            return null;
        }
    }

    @SuppressWarnings("deprecation")
    private void performHardwareHaptic(String kind, String strength) {
        final String safeKind = kind == null ? "tap" : kind;
        final String safeStrength =
            "light".equals(strength) || "strong".equals(strength) ? strength : "medium";

        final boolean isLight = "light".equals(safeStrength);
        final boolean isStrong = "strong".equals(safeStrength);

        final Vibrator vibrator = getHardwareVibrator();
        if (vibrator != null && vibrator.hasVibrator()) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    if ("deselect".equals(safeKind)) {
                        long[] timings = isLight
                            ? new long[]{0, 10, 20, 8}
                            : isStrong
                                ? new long[]{0, 24, 30, 18}
                                : new long[]{0, 16, 26, 12};
                        int amp1 = isLight ? 85 : isStrong ? 225 : 155;
                        int amp2 = isLight ? 60 : isStrong ? 175 : 115;
                        vibrator.vibrate(VibrationEffect.createWaveform(timings, new int[]{0, amp1, 0, amp2}, -1));
                        return;
                    }
                    if ("confirm".equals(safeKind)) {
                        long[] timings = isLight
                            ? new long[]{0, 14, 26, 18}
                            : isStrong
                                ? new long[]{0, 32, 36, 44}
                                : new long[]{0, 22, 32, 30};
                        int amp1 = isLight ? 105 : isStrong ? 235 : 170;
                        int amp2 = isLight ? 130 : isStrong ? 255 : 210;
                        vibrator.vibrate(VibrationEffect.createWaveform(timings, new int[]{0, amp1, 0, amp2}, -1));
                        return;
                    }
                    if ("warning".equals(safeKind)) {
                        long[] timings = isLight
                            ? new long[]{0, 22, 34, 22}
                            : isStrong
                                ? new long[]{0, 48, 46, 48}
                                : new long[]{0, 34, 40, 34};
                        int amp = isLight ? 130 : isStrong ? 255 : 205;
                        vibrator.vibrate(VibrationEffect.createWaveform(timings, new int[]{0, amp, 0, amp}, -1));
                        return;
                    }
                    if ("select".equals(safeKind)) {
                        long duration = isLight ? 16L : isStrong ? 38L : 26L;
                        int amp = isLight ? 105 : isStrong ? 245 : 185;
                        vibrator.vibrate(VibrationEffect.createOneShot(duration, amp));
                        return;
                    }
                    // Default UI tap
                    long duration = isLight ? 11L : isStrong ? 28L : 18L;
                    int amp = isLight ? 85 : isStrong ? 220 : 150;
                    vibrator.vibrate(VibrationEffect.createOneShot(duration, amp));
                    return;
                } else {
                    long duration = "warning".equals(safeKind)
                        ? (isStrong ? 50L : 34L)
                        : "select".equals(safeKind) || "confirm".equals(safeKind)
                            ? (isLight ? 16L : isStrong ? 38L : 26L)
                            : (isLight ? 12L : isStrong ? 28L : 18L);
                    vibrator.vibrate(duration);
                    return;
                }
            } catch (Exception ignored) {
                // Fall back to view haptic feedback
            }
        }

        final int constant;
        if ("confirm".equals(safeKind) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            constant = HapticFeedbackConstants.CONFIRM;
        } else if ("warning".equals(safeKind) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            constant = HapticFeedbackConstants.REJECT;
        } else if ("select".equals(safeKind)) {
            constant = HapticFeedbackConstants.KEYBOARD_TAP;
        } else {
            constant = HapticFeedbackConstants.VIRTUAL_KEY;
        }
        runOnUiThread(() -> {
            View target =
                (MainActivity.this.bridge != null && MainActivity.this.bridge.getWebView() != null)
                    ? MainActivity.this.bridge.getWebView()
                    : findViewById(android.R.id.content);
            if (target != null) {
                target.performHapticFeedback(
                    constant,
                    HapticFeedbackConstants.FLAG_IGNORE_VIEW_SETTING
                );
            }
        });
    }

    private boolean isAllowedDownloadHost(String host) {
        if (host == null || host.isEmpty()) {
            return false;
        }
        String lower = host.toLowerCase(java.util.Locale.ROOT);
        return "github.com".equals(lower)
            || "objects.githubusercontent.com".equals(lower)
            || "release-assets.githubusercontent.com".equals(lower);
    }

    private boolean openAllowedExternalDownload(String rawUrl) {
        if (rawUrl == null || rawUrl.trim().isEmpty()) {
            return false;
        }
        try {
            Uri uri = Uri.parse(rawUrl.trim());
            if (!"https".equalsIgnoreCase(uri.getScheme()) || !isAllowedDownloadHost(uri.getHost())) {
                return false;
            }
            runOnUiThread(() -> {
                try {
                    Intent downloadIntent = new Intent(Intent.ACTION_VIEW, uri);
                    downloadIntent.addCategory(Intent.CATEGORY_BROWSABLE);
                    downloadIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(downloadIntent);
                } catch (ActivityNotFoundException ignored) {
                    // No external browser/downloader installed
                }
            });
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    private final class AndroidAppBridge {
        @JavascriptInterface
        public String getSafeAreaInsetsJson() {
            return "{\\"top\\":0,\\"bottom\\":0,\\"left\\":0,\\"right\\":0,\\"nativeInset\\":true}";
        }

        @JavascriptInterface
        public void setSystemBarTheme(boolean isDark) {
            applySystemBarAppearance(isDark);
        }

        @JavascriptInterface
        public void triggerHaptic(String kind) {
            performHardwareHaptic(kind, "medium");
        }

        @JavascriptInterface
        public void triggerHapticWithStrength(String kind, String strength) {
            performHardwareHaptic(kind, strength);
        }

        @JavascriptInterface
        public boolean openExternalDownload(String url) {
            return openAllowedExternalDownload(url);
        }

        @JavascriptInterface
        public boolean hasPrivateCheckout() {
            return true;
        }

        @JavascriptInterface
        public boolean openPrivateCheckout(String url, String title, boolean isDark, String lang) {
            return openPrivateCheckoutWithTimer(url, title, isDark, lang, 600);
        }

        @JavascriptInterface
        public boolean openPrivateCheckoutWithTimer(
            String url,
            String title,
            boolean isDark,
            String lang,
            int remainingSeconds
        ) {
            if (url == null || url.trim().isEmpty()) {
                return false;
            }
            Uri parsed;
            try {
                parsed = Uri.parse(url.trim());
            } catch (Exception e) {
                return false;
            }
            String scheme = parsed.getScheme();
            String host = parsed.getHost();
            if (scheme == null || host == null) {
                return false;
            }
            String lowerHost = host.toLowerCase(java.util.Locale.ROOT);
            boolean isHttps = "https".equalsIgnoreCase(scheme);
            boolean isFilmstadenHost =
                "filmstaden.se".equals(lowerHost) || lowerHost.endsWith(".filmstaden.se");
            if (!isHttps || !isFilmstadenHost) {
                return false;
            }

            final String safeUrl = parsed.toString();
            final String safeTitle =
                (title == null || title.trim().isEmpty())
                    ? "Filmstaden"
                    : title.trim().substring(0, Math.min(title.trim().length(), 80));
            final String safeLang = "sv".equalsIgnoreCase(lang) ? "sv" : "en";
            final int safeSeconds = Math.max(60, Math.min(3600, remainingSeconds > 0 ? remainingSeconds : 600));

            runOnUiThread(() -> {
                Intent intent = new Intent(MainActivity.this, PrivateCheckoutActivity.class);
                intent.putExtra(PrivateCheckoutActivity.EXTRA_URL, safeUrl);
                intent.putExtra(PrivateCheckoutActivity.EXTRA_TITLE, safeTitle);
                intent.putExtra(PrivateCheckoutActivity.EXTRA_IS_DARK, isDark);
                intent.putExtra(PrivateCheckoutActivity.EXTRA_LANG, safeLang);
                intent.putExtra(PrivateCheckoutActivity.EXTRA_SESSION_SECONDS, safeSeconds);
                startActivity(intent);
            });
            return true;
        }

        @JavascriptInterface
        public String getNotificationPermission() {
            return hasNotificationPermission() ? "granted" : "default";
        }

        @JavascriptInterface
        public void requestNotificationPermission() {
            if (hasNotificationPermission()) {
                dispatchNotificationPermissionResult("granted");
                return;
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                runOnUiThread(() -> ActivityCompat.requestPermissions(
                    MainActivity.this,
                    new String[]{Manifest.permission.POST_NOTIFICATIONS},
                    NOTIFICATION_PERMISSION_REQUEST_CODE
                ));
            } else {
                dispatchNotificationPermissionResult("granted");
            }
        }

        @JavascriptInterface
        public boolean showPremiereNotification(String tag, String title, String body) {
            if (!hasNotificationPermission()) {
                return false;
            }
            final String safeTitle = title == null ? "Filmstaden Lite" : title.trim().substring(0, Math.min(title.trim().length(), 140));
            final String safeBody = body == null ? "" : body.trim().substring(0, Math.min(body.trim().length(), 280));
            final int notifId = (tag == null || tag.isEmpty() ? safeTitle : tag).hashCode();

            runOnUiThread(() -> {
                NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                if (manager == null) {
                    return;
                }
                Intent intent = new Intent(MainActivity.this, MainActivity.class);
                intent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                int flags = PendingIntent.FLAG_UPDATE_CURRENT;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    flags |= PendingIntent.FLAG_IMMUTABLE;
                }
                PendingIntent pendingIntent = PendingIntent.getActivity(MainActivity.this, notifId, intent, flags);

                NotificationCompat.Builder builder = new NotificationCompat.Builder(MainActivity.this, PREMIERE_CHANNEL_ID)
                    .setSmallIcon(getApplicationInfo().icon)
                    .setContentTitle(safeTitle)
                    .setContentText(safeBody)
                    .setStyle(new NotificationCompat.BigTextStyle().bigText(safeBody))
                    .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                    .setAutoCancel(true)
                    .setContentIntent(pendingIntent);

                manager.notify(notifId, builder.build());
            });
            return true;
        }
    }

    @Override
    public void onRequestPermissionsResult(
        int requestCode,
        @NonNull String[] permissions,
        @NonNull int[] grantResults
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == CAMERA_PERMISSION_REQUEST_CODE && pendingCameraRequest != null) {
            final PermissionRequest request = pendingCameraRequest;
            pendingCameraRequest = null;
            boolean granted =
                grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            runOnUiThread(() -> {
                if (granted) {
                    request.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
                } else {
                    request.deny();
                }
            });
        } else if (requestCode == NOTIFICATION_PERMISSION_REQUEST_CODE) {
            boolean granted =
                grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            dispatchNotificationPermissionResult(granted ? "granted" : "denied");
        }
    }
}
`;
fs.writeFileSync(mainActivityPath, mainActivityJava, 'utf8');

// 4. Generate process-isolated, privacy-hardened PrivateCheckoutActivity.java
const privateCheckoutJava = `package se.filmstaden.lite;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.ClipDrawable;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.LayerDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Message;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import androidx.activity.OnBackPressedCallback;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import java.io.ByteArrayInputStream;
import java.net.URISyntaxException;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;

public class PrivateCheckoutActivity extends AppCompatActivity {
    public static final String EXTRA_URL = "se.filmstaden.lite.CHECKOUT_URL";
    public static final String EXTRA_TITLE = "se.filmstaden.lite.CHECKOUT_TITLE";
    public static final String EXTRA_IS_DARK = "se.filmstaden.lite.CHECKOUT_IS_DARK";
    public static final String EXTRA_LANG = "se.filmstaden.lite.CHECKOUT_LANG";
    public static final String EXTRA_SESSION_SECONDS = "se.filmstaden.lite.CHECKOUT_SESSION_SECONDS";

    private static volatile boolean dataDirSuffixSet = false;

    private static final byte[] TRANSPARENT_GIF = new byte[]{
        71, 73, 70, 56, 57, 97, 1, 0, 1, 0, -128, 0, 0, 0, 0, 0,
        -1, -1, -1, 33, -7, 4, 1, 0, 0, 0, 0, 44, 0, 0, 0, 0,
        1, 0, 1, 0, 0, 2, 2, 68, 1, 0, 59
    };

    private static final Set<String> BLOCKED_TRACKER_DOMAINS = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
        "googletagmanager.com",
        "google-analytics.com",
        "analytics.google.com",
        "doubleclick.net",
        "googlesyndication.com",
        "googleadservices.com",
        "adservice.google.com",
        "facebook.net",
        "facebook.com",
        "fbcdn.net",
        "tiktok.com",
        "sc-static.net",
        "snapchat.com",
        "pinterest.com",
        "ads-twitter.com",
        "ads.linkedin.com",
        "px.ads.linkedin.com",
        "snap.licdn.com",
        "hotjar.com",
        "hotjar.io",
        "clarity.ms",
        "fullstory.com",
        "mouseflow.com",
        "crazyegg.com",
        "optimizely.com",
        "vwo.com",
        "segment.io",
        "segment.com",
        "mixpanel.com",
        "amplitude.com",
        "sentry.io",
        "bugsnag.com",
        "newrelic.com",
        "nr-data.net",
        "datadoghq.com",
        "datadoghq.eu",
        "bat.bing.com",
        "criteo.com",
        "criteo.net",
        "adform.net",
        "taboola.com",
        "outbrain.com",
        "adnxs.com",
        "rubiconproject.com",
        "pubmatic.com",
        "openx.net",
        "casalemedia.com",
        "demdex.net",
        "omtrdc.net",
        "2o7.net",
        "cookielaw.org",
        "onetrust.com",
        "cookiebot.com",
        "usercentrics.eu",
        "didomi.io",
        "quantserve.com",
        "scorecardresearch.com",
        "krxd.net",
        "bluekai.com",
        "rlcdn.com",
        "agkn.com",
        "everesttech.net",
        "branch.io",
        "adjust.com",
        "appsflyer.com",
        "braze.com",
        "braze.eu",
        "klaviyo.com",
        "hubspot.com",
        "hs-analytics.net",
        "hs-scripts.com",
        "intercom.io",
        "intercomcdn.com"
    )));

    private static final Set<String> ALLOWED_PAYMENT_PACKAGES = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
        "se.bankgirot.swish",
        "com.bankid.bus"
    )));

    private WebView webView;
    private ProgressBar progressBar;
    private TextView titleView;
    private TextView subtitleView;
    private LinearLayout errorBanner;
    private TextView errorTextView;

    private final AtomicInteger blockedCount = new AtomicInteger(0);
    private final Handler sessionTimerHandler = new Handler(Looper.getMainLooper());
    private int sessionSecondsRemaining = 600;
    private final Runnable sessionTimerTick = new Runnable() {
        @Override
        public void run() {
            if (sessionSecondsRemaining > 0) {
                sessionSecondsRemaining--;
                updateShieldSubtitle();
                if (sessionSecondsRemaining > 0) {
                    sessionTimerHandler.postDelayed(this, 1000L);
                }
            }
        }
    };
    private boolean isDark = true;
    private boolean isSwedish = false;
    private String initialUrl = "https://www.filmstaden.se/";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        configureIsolatedWebViewDirectory();
        super.onCreate(savedInstanceState);

        Intent launchIntent = getIntent();
        String requestedUrl = launchIntent != null ? launchIntent.getStringExtra(EXTRA_URL) : null;
        if (!isValidFilmstadenEntryUrl(requestedUrl)) {
            finish();
            return;
        }
        initialUrl = requestedUrl.trim();
        isDark = launchIntent.getBooleanExtra(EXTRA_IS_DARK, true);
        String langExtra = launchIntent.getStringExtra(EXTRA_LANG);
        isSwedish = "sv".equalsIgnoreCase(langExtra);
        int extraSeconds = launchIntent.getIntExtra(EXTRA_SESSION_SECONDS, 600);
        sessionSecondsRemaining = Math.max(60, Math.min(3600, extraSeconds));
        String pageTitle = launchIntent.getStringExtra(EXTRA_TITLE);
        if (pageTitle == null || pageTitle.trim().isEmpty()) {
            pageTitle = "Filmstaden";
        }

        configureSystemBars();
        buildLayout(pageTitle.trim());
        attachNativeSafeAreaPadding();
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                handleBackNavigation();
            }
        });

        // Start from a completely clean ephemeral session
        wipeCheckoutSession(false);
        configureHardenedWebView();
        sessionTimerHandler.postDelayed(sessionTimerTick, 1000L);
        webView.loadUrl(initialUrl);
    }

    private void configureIsolatedWebViewDirectory() {
        if (!dataDirSuffixSet && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            try {
                WebView.setDataDirectorySuffix("private_checkout");
                dataDirSuffixSet = true;
            } catch (IllegalStateException ignored) {
                dataDirSuffixSet = true;
            }
        }
    }

    private boolean isValidFilmstadenEntryUrl(String url) {
        if (url == null || url.trim().isEmpty()) {
            return false;
        }
        try {
            Uri uri = Uri.parse(url.trim());
            String scheme = uri.getScheme();
            String host = uri.getHost();
            if (scheme == null || host == null) {
                return false;
            }
            String lowerHost = host.toLowerCase(Locale.ROOT);
            return "https".equalsIgnoreCase(scheme)
                && ("filmstaden.se".equals(lowerHost) || lowerHost.endsWith(".filmstaden.se"));
        } catch (Exception e) {
            return false;
        }
    }

    private int dp(int value) {
        return Math.round(
            TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP,
                value,
                getResources().getDisplayMetrics()
            )
        );
    }

    private int getFallbackStatusBarHeightPx() {
        int resId = getResources().getIdentifier("status_bar_height", "dimen", "android");
        if (resId > 0) {
            int px = getResources().getDimensionPixelSize(resId);
            if (px > 0) {
                return px;
            }
        }
        return dp(32);
    }

    private void configureSystemBars() {
        Window window = getWindow();
        if (window == null) {
            return;
        }
        window.clearFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
        WindowCompat.setDecorFitsSystemWindows(window, false);
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams lp = window.getAttributes();
            lp.layoutInDisplayCutoutMode =
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            window.setAttributes(lp);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.setNavigationBarContrastEnforced(false);
        }

        int bgColor = Color.parseColor(isDark ? "#111113" : "#F6F6F8");
        View decor = window.getDecorView();
        if (decor != null) {
            decor.setBackgroundColor(bgColor);
            WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, decor);
            if (controller != null) {
                controller.setAppearanceLightStatusBars(!isDark);
                controller.setAppearanceLightNavigationBars(!isDark);
            }
        }
    }

    private void attachNativeSafeAreaPadding() {
        View rootView = findViewById(android.R.id.content);
        if (rootView == null) {
            return;
        }
        int bgColor = Color.parseColor(isDark ? "#111113" : "#F6F6F8");
        rootView.setBackgroundColor(bgColor);
        rootView.setPadding(0, getFallbackStatusBarHeightPx(), 0, 0);

        ViewCompat.setOnApplyWindowInsetsListener(rootView, (view, windowInsets) -> {
            Insets systemAndCutout = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
            );
            Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());

            int top = systemAndCutout.top;
            if (top <= 0 && windowInsets.isVisible(WindowInsetsCompat.Type.statusBars())) {
                top = getFallbackStatusBarHeightPx();
            }
            int bottom = Math.max(systemAndCutout.bottom, ime.bottom);
            int left = Math.max(0, systemAndCutout.left);
            int right = Math.max(0, systemAndCutout.right);

            view.setPadding(left, top, right, bottom);
            return WindowInsetsCompat.CONSUMED;
        });
        ViewCompat.requestApplyInsets(rootView);
    }

    private TextView createToolbarIconButton(String symbol, String contentDesc, int textColor, View.OnClickListener listener) {
        TextView btn = new TextView(this);
        btn.setText(symbol);
        btn.setContentDescription(contentDesc);
        btn.setTextColor(textColor);
        btn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
        btn.setGravity(Gravity.CENTER);
        btn.setClickable(true);
        btn.setFocusable(true);
        btn.setOnClickListener(listener);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(44), dp(44));
        btn.setLayoutParams(lp);
        return btn;
    }

    private void buildLayout(String initialTitle) {
        int bgColor = Color.parseColor(isDark ? "#111113" : "#F6F6F8");
        int borderColor = Color.parseColor(isDark ? "#26262C" : "#E4E4E8");
        int textPrimary = Color.parseColor(isDark ? "#F5F5F7" : "#141417");
        int textMuted = Color.parseColor(isDark ? "#A1A1AA" : "#52525B");
        int accentCrimson = Color.parseColor("#C81E2B");
        int bannerBg = Color.parseColor(isDark ? "#2A1F18" : "#FEF3C7");
        int bannerText = Color.parseColor(isDark ? "#FDE68A" : "#78350F");

        LinearLayout container = new LinearLayout(this);
        container.setOrientation(LinearLayout.VERTICAL);
        container.setBackgroundColor(bgColor);
        container.setLayoutParams(new ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        ));

        // Top Privacy-Hardened Toolbar (with 8dp visual breathing cushion)
        LinearLayout toolbar = new LinearLayout(this);
        toolbar.setOrientation(LinearLayout.HORIZONTAL);
        toolbar.setGravity(Gravity.CENTER_VERTICAL);
        toolbar.setBackgroundColor(bgColor);
        toolbar.setPadding(dp(6), dp(8), dp(6), dp(4));
        toolbar.setLayoutParams(new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        ));

        TextView backBtn = createToolbarIconButton(
            "←",
            isSwedish ? "Tillbaka" : "Back",
            textPrimary,
            v -> handleBackNavigation()
        );
        toolbar.addView(backBtn);

        LinearLayout titleCol = new LinearLayout(this);
        titleCol.setOrientation(LinearLayout.VERTICAL);
        titleCol.setPadding(dp(4), 0, dp(4), 0);
        LinearLayout.LayoutParams titleColLp = new LinearLayout.LayoutParams(
            0,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            1f
        );
        titleCol.setLayoutParams(titleColLp);

        titleView = new TextView(this);
        titleView.setText(initialTitle);
        titleView.setTextColor(textPrimary);
        titleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        titleView.setTypeface(Typeface.DEFAULT_BOLD);
        titleView.setSingleLine(true);
        titleView.setEllipsize(TextUtils.TruncateAt.END);
        titleCol.addView(titleView);

        subtitleView = new TextView(this);
        subtitleView.setTextColor(textMuted);
        subtitleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        subtitleView.setSingleLine(true);
        subtitleView.setEllipsize(TextUtils.TruncateAt.END);
        updateShieldSubtitle();
        titleCol.addView(subtitleView);

        toolbar.addView(titleCol);

        TextView reloadBtn = createToolbarIconButton(
            "↻",
            isSwedish ? "Ladda om" : "Reload",
            textMuted,
            v -> {
                hideErrorBanner();
                if (webView != null) {
                    webView.reload();
                }
            }
        );
        toolbar.addView(reloadBtn);

        TextView externalBtn = createToolbarIconButton(
            "↗",
            isSwedish ? "Öppna i webbläsare" : "Open in browser",
            textMuted,
            v -> openCurrentInExternalBrowser()
        );
        toolbar.addView(externalBtn);

        TextView closeBtn = createToolbarIconButton(
            "✕",
            isSwedish ? "Stäng och rensa cookies" : "Close and clear cookies",
            textPrimary,
            v -> closeAndWipe()
        );
        toolbar.addView(closeBtn);

        container.addView(toolbar);

        // Crisp 3dp Crimson Progress Bar
        progressBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progressBar.setMax(100);
        progressBar.setProgress(0);
        ClipDrawable progressClip = new ClipDrawable(
            new ColorDrawable(accentCrimson),
            Gravity.START,
            ClipDrawable.HORIZONTAL
        );
        LayerDrawable progressLayers = new LayerDrawable(new android.graphics.drawable.Drawable[]{
            new ColorDrawable(borderColor),
            progressClip
        });
        progressLayers.setId(0, android.R.id.background);
        progressLayers.setId(1, android.R.id.progress);
        progressBar.setProgressDrawable(progressLayers);
        progressBar.setLayoutParams(new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            dp(3)
        ));
        container.addView(progressBar);

        // Calm Inline Network / VPN Recovery Banner (hidden until needed)
        errorBanner = new LinearLayout(this);
        errorBanner.setOrientation(LinearLayout.VERTICAL);
        errorBanner.setBackgroundColor(bannerBg);
        errorBanner.setPadding(dp(14), dp(10), dp(14), dp(10));
        errorBanner.setVisibility(View.GONE);

        errorTextView = new TextView(this);
        errorTextView.setTextColor(bannerText);
        errorTextView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        errorTextView.setText(
            isSwedish
                ? "Sidan kunde inte laddas. Om du använder VPN eller strikt DNS, prova att ladda om eller öppna i din webbläsare."
                : "Page could not load. If you use a VPN or strict DNS filter, try reloading or opening in your browser."
        );
        errorBanner.addView(errorTextView);

        LinearLayout errorActions = new LinearLayout(this);
        errorActions.setOrientation(LinearLayout.HORIZONTAL);
        errorActions.setPadding(0, dp(8), 0, 0);

        TextView retryBtn = createPillActionButton(
            isSwedish ? "Försök igen" : "Retry",
            accentCrimson,
            Color.WHITE,
            v -> {
                hideErrorBanner();
                if (webView != null) {
                    webView.reload();
                }
            }
        );
        LinearLayout.LayoutParams retryLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            dp(38)
        );
        retryLp.setMarginEnd(dp(8));
        retryBtn.setLayoutParams(retryLp);
        errorActions.addView(retryBtn);

        TextView openBrowserBtn = createPillActionButton(
            isSwedish ? "Öppna i webbläsare" : "Open in browser",
            bgColor,
            textPrimary,
            v -> openCurrentInExternalBrowser()
        );
        openBrowserBtn.setLayoutParams(new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            dp(38)
        ));
        errorActions.addView(openBrowserBtn);

        errorBanner.addView(errorActions);
        container.addView(errorBanner);

        // Main Isolated Checkout WebView
        FrameLayout webHolder = new FrameLayout(this);
        webHolder.setLayoutParams(new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            0,
            1f
        ));
        webView = new WebView(this);
        webView.setBackgroundColor(bgColor);
        webView.setLayoutParams(new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        ));
        webHolder.addView(webView);
        container.addView(webHolder);

        setContentView(container);
    }

    private TextView createPillActionButton(String label, int bgColor, int fgColor, View.OnClickListener listener) {
        TextView btn = new TextView(this);
        btn.setText(label);
        btn.setTextColor(fgColor);
        btn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        btn.setTypeface(Typeface.DEFAULT_BOLD);
        btn.setGravity(Gravity.CENTER);
        btn.setPadding(dp(14), 0, dp(14), 0);
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(bgColor);
        shape.setCornerRadius(dp(10));
        btn.setBackground(shape);
        btn.setClickable(true);
        btn.setFocusable(true);
        btn.setOnClickListener(listener);
        return btn;
    }

    private String formatSessionClock(int totalSeconds) {
        int safe = Math.max(0, totalSeconds);
        int mins = safe / 60;
        int secs = safe % 60;
        return String.format(Locale.US, "%02d:%02d", mins, secs);
    }

    private void updateShieldSubtitle() {
        if (subtitleView == null) {
            return;
        }
        int count = blockedCount.get();
        int secs = sessionSecondsRemaining;
        String clock = formatSessionClock(secs);
        final boolean isLowTime = secs < 120;
        final String label;
        if (isSwedish) {
            if (secs <= 0) {
                label = "Session utgången · " + (count > 0 ? count + " spårare blockerade" : "Privat");
            } else {
                label = count > 0
                    ? clock + " · " + count + " spårare blockerade"
                    : clock + " · Privat spårningsskydd";
            }
        } else {
            if (secs <= 0) {
                label = "Session expired · " + (count > 0 ? count + " trackers blocked" : "Private");
            } else {
                label = count > 0
                    ? clock + " · " + count + " trackers blocked"
                    : clock + " · Private tracker shield";
            }
        }
        final int color = isLowTime
            ? Color.parseColor(isDark ? "#FCD34D" : "#B45309")
            : Color.parseColor(isDark ? "#A1A1AA" : "#52525B");
        runOnUiThread(() -> {
            if (subtitleView != null) {
                subtitleView.setText(label);
                subtitleView.setTextColor(color);
            }
        });
    }

    private void showErrorBanner() {
        runOnUiThread(() -> {
            if (errorBanner != null) {
                errorBanner.setVisibility(View.VISIBLE);
            }
        });
    }

    private void hideErrorBanner() {
        runOnUiThread(() -> {
            if (errorBanner != null) {
                errorBanner.setVisibility(View.GONE);
            }
        });
    }

    private void configureHardenedWebView() {
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSupportMultipleWindows(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);
        settings.setSaveFormData(false);
        settings.setGeolocationEnabled(false);
        settings.setMediaPlaybackRequiresUserGesture(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            settings.setSafeBrowsingEnabled(true);
        }

        // Ephemeral cookies enabled only for the live checkout session, wiped completely on close
        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        cookieManager.setAcceptThirdPartyCookies(webView, true);

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                if (progressBar != null) {
                    progressBar.setProgress(newProgress);
                    progressBar.setVisibility(newProgress >= 100 ? View.INVISIBLE : View.VISIBLE);
                }
            }

            @Override
            public void onReceivedTitle(WebView view, String title) {
                if (titleView != null && title != null && !title.trim().isEmpty()) {
                    titleView.setText(title.trim());
                }
            }

            @Override
            public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, Message resultMsg) {
                if (resultMsg == null || !(resultMsg.obj instanceof WebView.WebViewTransport)) {
                    return false;
                }
                final WebView popupBridge = new WebView(PrivateCheckoutActivity.this);
                popupBridge.setWebViewClient(new WebViewClient() {
                    @Override
                    public boolean shouldOverrideUrlLoading(WebView popup, WebResourceRequest request) {
                        if (request != null && request.getUrl() != null) {
                            handleNavigationUri(request.getUrl(), true);
                        }
                        popup.destroy();
                        return true;
                    }
                });
                WebView.WebViewTransport transport = (WebView.WebViewTransport) resultMsg.obj;
                transport.setWebView(popupBridge);
                resultMsg.sendToTarget();
                return true;
            }
        });

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (request == null || request.getUrl() == null) {
                    return null;
                }
                if (request.isForMainFrame()) {
                    return null;
                }
                Uri uri = request.getUrl();
                String host = uri.getHost();
                if (isBlockedTrackerHost(host)) {
                    blockedCount.incrementAndGet();
                    updateShieldSubtitle();
                    return buildDnsSafeEmptyStub(uri);
                }
                return null;
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (request == null || request.getUrl() == null) {
                    return true;
                }
                return handleNavigationUri(request.getUrl(), false);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                if (progressBar != null) {
                    progressBar.setVisibility(View.INVISIBLE);
                }
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request != null && request.isForMainFrame()) {
                    showErrorBanner();
                }
            }
        });
    }

    private String getPaymentPackageForHttpsUri(Uri uri) {
        if (uri == null || uri.getHost() == null) {
            return null;
        }
        String host = uri.getHost().toLowerCase(Locale.ROOT);
        if ("app.bankid.com".equals(host)) {
            return "com.bankid.bus";
        }
        if ("mpc.getswish.net".equals(host) || "app.swish.nu".equals(host)) {
            return "se.bankgirot.swish";
        }
        return null;
    }

    private boolean handleNavigationUri(Uri uri, boolean fromPopup) {
        if (uri == null) {
            return true;
        }
        String scheme = uri.getScheme();
        if (scheme == null) {
            return true;
        }
        String lowerScheme = scheme.toLowerCase(Locale.ROOT);

        // Allow verified Swedish payment app handoffs (Swish & BankID custom schemes)
        if ("swish".equals(lowerScheme) || "bankid".equals(lowerScheme)) {
            launchPaymentUri(uri, "swish".equals(lowerScheme) ? "se.bankgirot.swish" : "com.bankid.bus");
            return true;
        }

        if ("intent".equals(lowerScheme)) {
            handlePaymentIntentUrl(uri.toString());
            return true;
        }

        if ("https".equals(lowerScheme)) {
            // Intercept modern HTTPS App Links for Swish & BankID and launch the native app directly
            String paymentPkg = getPaymentPackageForHttpsUri(uri);
            if (paymentPkg != null && launchPaymentUri(uri, paymentPkg)) {
                return true;
            }
            hideErrorBanner();
            if (fromPopup && webView != null) {
                webView.loadUrl(uri.toString());
                return true;
            }
            return false;
        }

        // Block http://, file://, content://, javascript:, data:, and arbitrary schemes
        return true;
    }

    private boolean isBlockedTrackerHost(String host) {
        if (host == null || host.isEmpty()) {
            return false;
        }
        String lower = host.toLowerCase(Locale.ROOT);
        if ("filmstaden.se".equals(lower) || lower.endsWith(".filmstaden.se")) {
            return false;
        }
        if (BLOCKED_TRACKER_DOMAINS.contains(lower)) {
            return true;
        }
        int dot = lower.indexOf('.');
        while (dot > 0 && dot < lower.length() - 1) {
            String suffix = lower.substring(dot + 1);
            if (BLOCKED_TRACKER_DOMAINS.contains(suffix)) {
                return true;
            }
            dot = lower.indexOf('.', dot + 1);
        }
        return false;
    }

    private WebResourceResponse buildDnsSafeEmptyStub(Uri uri) {
        String path = uri.getPath() != null ? uri.getPath().toLowerCase(Locale.ROOT) : "";
        Map<String, String> headers = new HashMap<>();
        headers.put("Access-Control-Allow-Origin", "*");
        headers.put("Cache-Control", "no-store");

        if (path.endsWith(".gif") || path.endsWith(".png") || path.endsWith(".jpg") || path.endsWith(".webp") || path.contains("pixel") || path.contains("beacon")) {
            return new WebResourceResponse(
                "image/gif",
                null,
                200,
                "OK",
                headers,
                new ByteArrayInputStream(TRANSPARENT_GIF)
            );
        }
        if (path.endsWith(".css")) {
            return new WebResourceResponse(
                "text/css",
                "utf-8",
                200,
                "OK",
                headers,
                new ByteArrayInputStream("/* blocked */".getBytes(StandardCharsets.UTF_8))
            );
        }
        if (path.endsWith(".json")) {
            return new WebResourceResponse(
                "application/json",
                "utf-8",
                200,
                "OK",
                headers,
                new ByteArrayInputStream("{}".getBytes(StandardCharsets.UTF_8))
            );
        }
        return new WebResourceResponse(
            "application/javascript",
            "utf-8",
            200,
            "OK",
            headers,
            new ByteArrayInputStream("/* blocked */".getBytes(StandardCharsets.UTF_8))
        );
    }

    private boolean launchPaymentUri(Uri uri, String preferredPackage) {
        if (preferredPackage != null && !preferredPackage.isEmpty()) {
            try {
                Intent directIntent = new Intent(Intent.ACTION_VIEW, uri);
                directIntent.setPackage(preferredPackage);
                directIntent.addCategory(Intent.CATEGORY_BROWSABLE);
                directIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(directIntent);
                return true;
            } catch (ActivityNotFoundException ignored) {
                // Fall back to generic custom-scheme resolution below if non-https
            }
        }
        String scheme = uri != null && uri.getScheme() != null ? uri.getScheme().toLowerCase(Locale.ROOT) : "";
        if ("https".equals(scheme)) {
            // Do not bounce HTTPS payment App Links to Chrome when the native payment app is not installed
            return false;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, uri);
            intent.addCategory(Intent.CATEGORY_BROWSABLE);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
            return true;
        } catch (ActivityNotFoundException ignored) {
            return false;
        }
    }

    private void handlePaymentIntentUrl(String rawUrl) {
        try {
            Intent parsed = Intent.parseUri(rawUrl, Intent.URI_INTENT_SCHEME);
            String pkg = parsed.getPackage();
            Uri data = parsed.getData();
            String innerScheme = data != null && data.getScheme() != null
                ? data.getScheme().toLowerCase(Locale.ROOT)
                : "";

            boolean isAllowedPayment =
                (pkg != null && ALLOWED_PAYMENT_PACKAGES.contains(pkg))
                    || "swish".equals(innerScheme)
                    || "bankid".equals(innerScheme);

            if (!isAllowedPayment) {
                return;
            }

            parsed.setAction(Intent.ACTION_VIEW);
            parsed.setComponent(null);
            parsed.setSelector(null);
            parsed.addCategory(Intent.CATEGORY_BROWSABLE);
            parsed.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);

            try {
                startActivity(parsed);
            } catch (ActivityNotFoundException notFound) {
                String fallback = parsed.getStringExtra("browser_fallback_url");
                if (isSafeHttpsUrl(fallback) && webView != null) {
                    webView.loadUrl(fallback.trim());
                }
            }
        } catch (URISyntaxException ignored) {
            // Ignore malformed intent URI
        }
    }

    private boolean isSafeHttpsUrl(String raw) {
        if (raw == null || raw.trim().isEmpty()) {
            return false;
        }
        try {
            Uri uri = Uri.parse(raw.trim());
            return "https".equalsIgnoreCase(uri.getScheme())
                && uri.getHost() != null
                && !uri.getHost().isEmpty();
        } catch (Exception e) {
            return false;
        }
    }

    private void openCurrentInExternalBrowser() {
        String current = webView != null ? webView.getUrl() : null;
        String target = isSafeHttpsUrl(current) ? current.trim() : initialUrl;
        try {
            Intent browserIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(target));
            browserIntent.addCategory(Intent.CATEGORY_BROWSABLE);
            startActivity(browserIntent);
        } catch (ActivityNotFoundException ignored) {
            // No external browser available
        }
    }

    private void handleBackNavigation() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            closeAndWipe();
        }
    }

    private void closeAndWipe() {
        wipeCheckoutSession(true);
        finish();
    }

    private void wipeCheckoutSession(boolean destroyWebView) {
        try {
            CookieManager cookieManager = CookieManager.getInstance();
            cookieManager.removeAllCookies(null);
            cookieManager.flush();
        } catch (Exception ignored) {
        }
        try {
            WebStorage.getInstance().deleteAllData();
        } catch (Exception ignored) {
        }
        if (webView != null) {
            try {
                webView.stopLoading();
                webView.clearCache(true);
                webView.clearHistory();
                webView.clearFormData();
                if (destroyWebView) {
                    webView.loadUrl("about:blank");
                }
            } catch (Exception ignored) {
            }
        }
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        handleBackNavigation();
    }

    @Override
    protected void onDestroy() {
        sessionTimerHandler.removeCallbacks(sessionTimerTick);
        wipeCheckoutSession(true);
        if (webView != null) {
            ViewGroup parent = (ViewGroup) webView.getParent();
            if (parent != null) {
                parent.removeView(webView);
            }
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
`;
fs.writeFileSync(checkoutActivityPath, privateCheckoutJava, 'utf8');

console.log('Configured Android adaptive icons, manifest permissions, camera bridge, native premiere notifications, edge-to-edge safe areas, and isolated PrivateCheckoutActivity.');
