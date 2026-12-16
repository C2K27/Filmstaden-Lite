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

// 2. Ensure AndroidManifest.xml declares camera, flashlight, and optional hardware features
let manifestXml = fs.readFileSync(manifestPath, 'utf8');
const requiredManifestLines = [
  '    <uses-permission android:name="android.permission.CAMERA" />',
  '    <uses-permission android:name="android.permission.FLASHLIGHT" />',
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

// 3. Configure MainActivity.java with strict local-origin WebView camera permission bridge
fs.mkdirSync(path.dirname(mainActivityPath), {recursive: true});
const mainActivityJava = `package se.filmstaden.lite;

import android.Manifest;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.PermissionRequest;
import android.webkit.WebView;
import androidx.annotation.NonNull;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;

public class MainActivity extends BridgeActivity {
    private static final int CAMERA_PERMISSION_REQUEST_CODE = 4201;
    private PermissionRequest pendingCameraRequest = null;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebView webView = this.bridge.getWebView();
            webView.setBackgroundColor(Color.parseColor("#111113"));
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
        }
    }
}
`;
fs.writeFileSync(mainActivityPath, mainActivityJava, 'utf8');

console.log('Configured Android adaptive icons, manifest permissions, and local WebView camera bridge.');
