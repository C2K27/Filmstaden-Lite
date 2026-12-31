import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const iosAppDir = path.join(rootDir, 'ios', 'App');
const appDir = path.join(iosAppDir, 'App');
const infoPlistPath = path.join(appDir, 'Info.plist');
const pbxprojPath = path.join(iosAppDir, 'App.xcodeproj', 'project.pbxproj');
const assetsDir = path.join(appDir, 'Assets.xcassets');
const appIconSetDir = path.join(assetsDir, 'AppIcon.appiconset');
const viewControllerPath = path.join(appDir, 'ViewController.swift');

if (!fs.existsSync(appDir) || !fs.existsSync(infoPlistPath)) {
  throw new Error('iOS project not found. Run "npx cap add ios" first.');
}

const pkgPath = path.join(rootDir, 'package.json');
let configuredVersionName = '1.13.0';
let configuredBuildNumber = 11300;

if (fs.existsSync(pkgPath)) {
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const rawVer =
    typeof pkg.version === 'string' && pkg.version.trim() && pkg.version.trim() !== '0.0.0'
      ? pkg.version.trim()
      : '1.13.0';
  configuredVersionName = rawVer;
  const parts = rawVer.split('.').map((p) => Number.parseInt(p, 10));
  const major = Number.isFinite(parts[0]) ? parts[0] : 1;
  const minor = Number.isFinite(parts[1]) ? parts[1] : 13;
  const patch = Number.isFinite(parts[2]) ? parts[2] : 0;
  const runNum = Number.parseInt(process.env.GITHUB_RUN_NUMBER || '0', 10);
  const runOffset = Number.isFinite(runNum) && runNum > 0 ? runNum : 0;
  configuredBuildNumber = major * 10000 + minor * 100 + patch + runOffset;
}

const distDir = path.join(rootDir, 'dist');
if (fs.existsSync(distDir)) {
  for (const entry of fs.readdirSync(distDir)) {
    if (/^workbox-.*\.js$/i.test(entry)) {
      fs.unlinkSync(path.join(distDir, entry));
    }
  }
  const killSwitchSw = `self.addEventListener('install', function () {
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
    })()
  );
});
`;
  fs.writeFileSync(path.join(distDir, 'sw.js'), killSwitchSw, 'utf8');
}

if (fs.existsSync(pbxprojPath)) {
  let pbx = fs.readFileSync(pbxprojPath, 'utf8');
  pbx = pbx.replace(/MARKETING_VERSION\s*=\s*[^;]+;/g, `MARKETING_VERSION = ${configuredVersionName};`);
  pbx = pbx.replace(
    /CURRENT_PROJECT_VERSION\s*=\s*[^;]+;/g,
    `CURRENT_PROJECT_VERSION = ${configuredBuildNumber};`,
  );
  pbx = pbx.replace(/IPHONEOS_DEPLOYMENT_TARGET\s*=\s*[^;]+;/g, 'IPHONEOS_DEPLOYMENT_TARGET = 14.0;');
  fs.writeFileSync(pbxprojPath, pbx, 'utf8');
}

let plist = fs.readFileSync(infoPlistPath, 'utf8');

function upsertPlistEntry(xml, key, valueXml) {
  const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const existingRe = new RegExp(
    `<key>${escapedKey}</key>\\s*(?:<string>[\\s\\S]*?</string>|<true/>|<false/>|<array>[\\s\\S]*?</array>|<dict>[\\s\\S]*?</dict>)`,
    'm',
  );
  const replacement = `<key>${key}</key>\n\t${valueXml}`;
  if (existingRe.test(xml)) {
    return xml.replace(existingRe, replacement);
  }
  return xml.replace(/<\/dict>\s*<\/plist>\s*$/, `\t${replacement}\n</dict>\n</plist>\n`);
}

plist = upsertPlistEntry(plist, 'CFBundleDisplayName', '<string>Filmstaden Lite</string>');
plist = upsertPlistEntry(
  plist,
  'CFBundleShortVersionString',
  `<string>${configuredVersionName}</string>`,
);
plist = upsertPlistEntry(plist, 'CFBundleVersion', `<string>${configuredBuildNumber}</string>`);
plist = upsertPlistEntry(plist, 'ITSAppUsesNonExemptEncryption', '<false/>');
plist = upsertPlistEntry(
  plist,
  'NSCameraUsageDescription',
  '<string>Camera access is used only to scan cinema ticket QR codes locally on your iPhone.</string>',
);
plist = upsertPlistEntry(plist, 'UIViewControllerBasedStatusBarAppearance', '<true/>');
plist = upsertPlistEntry(plist, 'UIStatusBarStyle', '<string>UIStatusBarStyleLightContent</string>');
plist = upsertPlistEntry(
  plist,
  'LSApplicationQueriesSchemes',
  `<array>
\t\t<string>swish</string>
\t\t<string>bankid</string>
\t\t<string>monero</string>
\t</array>`,
);

fs.writeFileSync(infoPlistPath, plist, 'utf8');

const iconSrc = fs.existsSync(path.join(rootDir, 'public', 'pwa-512x512.png'))
  ? path.join(rootDir, 'public', 'pwa-512x512.png')
  : path.join(rootDir, 'public', 'apple-touch-icon.png');

if (fs.existsSync(iconSrc)) {
  fs.mkdirSync(appIconSetDir, {recursive: true});
  const targetIcon1024 = path.join(appIconSetDir, 'AppIcon-512@2x.png');
  let resized = false;
  if (process.platform === 'darwin') {
    try {
      execFileSync('sips', ['-z', '1024', '1024', iconSrc, '--out', targetIcon1024], {
        stdio: 'ignore',
      });
      resized = fs.existsSync(targetIcon1024);
    } catch {
      resized = false;
    }
  }
  if (!resized) {
    fs.copyFileSync(iconSrc, targetIcon1024);
  }
  const contentsJson = {
    images: [
      {
        filename: 'AppIcon-512@2x.png',
        idiom: 'universal',
        platform: 'ios',
        size: '1024x1024',
      },
    ],
    info: {
      author: 'xcode',
      version: 1,
    },
  };
  fs.writeFileSync(
    path.join(appIconSetDir, 'Contents.json'),
    `${JSON.stringify(contentsJson, null, 2)}\n`,
    'utf8',
  );
}

const viewControllerSwift = `import UIKit
import WebKit
import SafariServices
import Capacitor

class FilmstadenViewController: CAPBridgeViewController, WKScriptMessageHandler {
    private var currentIsDark = true

    override var preferredStatusBarStyle: UIStatusBarStyle {
        return currentIsDark ? .lightContent : .darkContent
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        applyBackgroundTheme(isDark: true)
        if let webView = self.webView {
            webView.configuration.userContentController.add(self, name: "FilmstadenIOSBridge")
            webView.isOpaque = false
            webView.scrollView.contentInsetAdjustmentBehavior = .never
        }
    }

    deinit {
        self.webView?.configuration.userContentController.removeScriptMessageHandler(forName: "FilmstadenIOSBridge")
    }

    private func applyBackgroundTheme(isDark: Bool) {
        currentIsDark = isDark
        let color = isDark
            ? UIColor(red: 17.0 / 255.0, green: 17.0 / 255.0, blue: 19.0 / 255.0, alpha: 1.0)
            : UIColor(red: 246.0 / 255.0, green: 246.0 / 255.0, blue: 248.0 / 255.0, alpha: 1.0)
        DispatchQueue.main.async {
            self.view.backgroundColor = color
            self.webView?.backgroundColor = color
            self.webView?.scrollView.backgroundColor = color
            self.setNeedsStatusBarAppearanceUpdate()
        }
    }

    private func triggerHaptic(kind: String, strength: String) {
        DispatchQueue.main.async {
            switch kind {
            case "warning":
                let gen = UINotificationFeedbackGenerator()
                gen.prepare()
                gen.notificationOccurred(.warning)
            case "confirm":
                let gen = UINotificationFeedbackGenerator()
                gen.prepare()
                gen.notificationOccurred(.success)
            case "deselect":
                let style: UIImpactFeedbackGenerator.FeedbackStyle = strength == "strong" ? .medium : .light
                let gen = UIImpactFeedbackGenerator(style: style)
                gen.prepare()
                gen.impactOccurred()
            case "select":
                let style: UIImpactFeedbackGenerator.FeedbackStyle = strength == "light" ? .light : (strength == "strong" ? .heavy : .medium)
                let gen = UIImpactFeedbackGenerator(style: style)
                gen.prepare()
                gen.impactOccurred()
            default:
                let style: UIImpactFeedbackGenerator.FeedbackStyle = strength == "strong" ? .medium : .light
                let gen = UIImpactFeedbackGenerator(style: style)
                gen.prepare()
                gen.impactOccurred()
            }
        }
    }

    private func isAllowedFilmstadenUrl(_ url: URL) -> Bool {
        guard let scheme = url.scheme?.lowercased(), scheme == "https",
              let host = url.host?.lowercased() else {
            return false
        }
        return host == "filmstaden.se" || host.hasSuffix(".filmstaden.se")
    }

    private func openPrivateCheckout(urlString: String, isDark: Bool) {
        guard let url = URL(string: urlString.trimmingCharacters(in: .whitespacesAndNewlines)),
              isAllowedFilmstadenUrl(url) else {
            return
        }
        DispatchQueue.main.async {
            let config = SFSafariViewController.Configuration()
            config.entersReaderIfAvailable = false
            config.barCollapsingEnabled = true
            let safariVC = SFSafariViewController(url: url, configuration: config)
            safariVC.preferredBarTintColor = isDark
                ? UIColor(red: 17.0 / 255.0, green: 17.0 / 255.0, blue: 19.0 / 255.0, alpha: 1.0)
                : UIColor(red: 246.0 / 255.0, green: 246.0 / 255.0, blue: 248.0 / 255.0, alpha: 1.0)
            safariVC.preferredControlTintColor = UIColor(red: 200.0 / 255.0, green: 30.0 / 255.0, blue: 43.0 / 255.0, alpha: 1.0)
            safariVC.dismissButtonStyle = .close
            safariVC.modalPresentationStyle = .pageSheet
            self.present(safariVC, animated: true)
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "FilmstadenIOSBridge",
              let payload = message.body as? [String: Any],
              let action = payload["action"] as? String else {
            return
        }

        switch action {
        case "setSystemBarTheme":
            let isDark = (payload["isDark"] as? Bool) ?? true
            applyBackgroundTheme(isDark: isDark)
        case "triggerHaptic":
            let kind = (payload["kind"] as? String) ?? "tap"
            let strength = (payload["strength"] as? String) ?? "medium"
            triggerHaptic(kind: kind, strength: strength)
        case "openPrivateCheckout":
            if let urlString = payload["url"] as? String {
                let isDark = (payload["isDark"] as? Bool) ?? currentIsDark
                openPrivateCheckout(urlString: urlString, isDark: isDark)
            }
        default:
            break
        }
    }
}
`;

fs.writeFileSync(viewControllerPath, viewControllerSwift, 'utf8');

const storyboardPath = path.join(appDir, 'Base.lproj', 'Main.storyboard');
if (fs.existsSync(storyboardPath)) {
  let sb = fs.readFileSync(storyboardPath, 'utf8');
  sb = sb.replace(
    /customClass="CAPBridgeViewController"\s+customModule="Capacitor"/g,
    'customClass="FilmstadenViewController" customModule="App"',
  );
  fs.writeFileSync(storyboardPath, sb, 'utf8');
}

if (fs.existsSync(pbxprojPath)) {
  let pbx = fs.readFileSync(pbxprojPath, 'utf8');
  if (!pbx.includes('ViewController.swift')) {
    const fileRefId = 'FS1000010000000000000001';
    const buildFileId = 'FS1000010000000000000002';

    pbx = pbx.replace(
      /(\/\* Begin PBXBuildFile section \*\/\n)/,
      `$1\t\t${buildFileId} /* ViewController.swift in Sources */ = {isa = PBXBuildFile; fileRef = ${fileRefId} /* ViewController.swift */; };\n`,
    );
    pbx = pbx.replace(
      /(\/\* Begin PBXFileReference section \*\/\n)/,
      `$1\t\t${fileRefId} /* ViewController.swift */ = {isa = PBXFileReference; lastKnownFileType = sourcecode.swift; path = ViewController.swift; sourceTree = "<group>"; };\n`,
    );
    pbx = pbx.replace(
      /(AppDelegate\.swift \*\/,)/,
      `$1\n\t\t\t\t${fileRefId} /* ViewController.swift */,`,
    );
    pbx = pbx.replace(
      /(AppDelegate\.swift in Sources \*\/,)/,
      `$1\n\t\t\t\t${buildFileId} /* ViewController.swift in Sources */,`,
    );
    fs.writeFileSync(pbxprojPath, pbx, 'utf8');
  }
}

console.log(
  `Configured iOS Capacitor app (versionName=${configuredVersionName}, buildNumber=${configuredBuildNumber}) with AppIcon, camera QR usage string, Swish/BankID/Monero URL schemes, Taptic Engine haptics, status bar theme sync, and SFSafariViewController checkout.`,
);
