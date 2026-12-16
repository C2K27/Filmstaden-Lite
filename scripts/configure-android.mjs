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

if (!fs.existsSync(androidMainDir)) {
  throw new Error('Android project not found. Run "npx cap add android" first.');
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

// 2. Ensure AndroidManifest.xml declares camera, flashlight, notifications, and optional hardware features
let manifestXml = fs.readFileSync(manifestPath, 'utf8');
const requiredManifestLines = [
  '    <uses-permission android:name="android.permission.CAMERA" />',
  '    <uses-permission android:name="android.permission.FLASHLIGHT" />',
  '    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />',
  '    <uses-feature android:name="android.hardware.camera" android:required="false" />',
  '    <uses-feature android:name="android.hardware.camera.autofocus" android:required="false" />',
  '    <uses-feature android:name="android.hardware.camera.flash" android:required="false" />',
];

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
  fs.writeFileSync(manifestPath, manifestXml, 'utf8');
}

// 3. Configure MainActivity.java with strict local-origin WebView camera bridge and native premiere notifications
fs.mkdirSync(path.dirname(mainActivityPath), {recursive: true});
const mainActivityJava = `package se.filmstaden.lite;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebView;
import androidx.annotation.NonNull;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;

public class MainActivity extends BridgeActivity {
    private static final int CAMERA_PERMISSION_REQUEST_CODE = 4201;
    private static final int NOTIFICATION_PERMISSION_REQUEST_CODE = 4202;
    private static final String PREMIERE_CHANNEL_ID = "filmstaden_premieres";
    private PermissionRequest pendingCameraRequest = null;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        createPremiereNotificationChannel();

        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebView webView = this.bridge.getWebView();
            webView.setBackgroundColor(Color.parseColor("#111113"));
            webView.addJavascriptInterface(new AndroidNotificationBridge(), "FilmstadenAndroidBridge");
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

    private final class AndroidNotificationBridge {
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

console.log('Configured Android adaptive icons, manifest permissions, camera bridge, and native premiere notifications.');
