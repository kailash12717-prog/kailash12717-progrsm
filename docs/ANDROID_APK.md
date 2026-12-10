# Android APK build (Capacitor)

The web client is already Capacitor-ready: `capacitor.config.json` uses `dist/` as `webDir`,
`appId` `com.dangerzone7.client` and the app name `DANGER_ZONE_7 CLIENT`.

**This environment cannot build an APK.** It has no Android SDK/Studio, and native compilation is
outside what it can run. The steps below are the supported path on your own machine.

## 1. Prerequisites (one time)

- Node.js 20+
- Android Studio (includes the Android SDK and a JDK)
- On Windows/macOS, install Android Studio's "Android SDK Platform 34+" and build tools

## 2. Add Capacitor to the project

```bash
npm install
npm run build

npm install @capacitor/core @capacitor/cli @capacitor/android
npm install @capacitor/filesystem @capacitor/app-launcher
npx cap add android
npx cap sync android
```

`@capacitor/filesystem` is what the download engine uses to write the package into the app's
document folder on the device. `@capacitor/app-launcher` is optional: it is what allows the
**Check launch method** / **Open Trainz** features. Without it the button stays hidden and the
installation handoff steps are still shown.

## 3. Talk to your server

The app must reach the DANGER_ZONE_7 API. Two options:

**A. Remote server (recommended).** Keep `webDir`/`server` as configured and load your deployed
URL, or set in `capacitor.config.json`:

```json
"server": { "url": "https://your-app-url", "androidScheme": "https" }
```

**B. Bundled copy.** Leave the bundle local and point the client at your API base by serving the
same origin — simplest is option A.

Also add your server host to `android/app/src/main/res/xml/network_security_config.xml` only if you
must use plain HTTP; HTTPS needs nothing.

## 4. Build

```bash
npx cap sync android
cd android
./gradlew assembleDebug      # debug APK
./gradlew assembleRelease    # release APK (needs signing config)
```

Output: `android/app/build/outputs/apk/debug/app-debug.apk`.

## 5. Install on the phone

```bash
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

or copy the APK to the device and open it (allow "Install unknown apps" for your file manager).

## 6. Storage and Trainz compatibility

- Downloads are written with Capacitor Filesystem into the app's own document directory — no root,
  no access to Trainz private data, no overwriting of the game's files.
- **Save copy** exports the verified ZIP to a location you choose so Trainz can import it.
- The ZIP is stored exactly as downloaded: route, session and asset identifiers are never renamed.
- Automatic installation into Trainz is **not** performed and not claimed. Trainz Simulator 1.3.7
  has its own content import path; the app shows the supported, user-authorised steps.
- **Open Trainz** appears only after Android confirms a launch method (`trainz://`). If your build
  does not register a scheme, the button stays hidden — that is intentional, not a bug.
- Verify these on your device: which import menu your 1.3.7 build uses, whether it accepts a ZIP
  from shared storage, and whether it registers a launch scheme. Those three facts cannot be
  verified without the physical device and the game.

## 7. Release checklist

- [ ] `DZ7_SIGNING_SECRET` set on the server
- [ ] `DZ7_DEMO_MODE` unset (demo data must never ship)
- [ ] Firestore rules reviewed and deployed by you
- [ ] Tested with a real approved order and a real pending order
- [ ] Signing keystore created and kept safe (`android/keystore.jks` is git-ignored)
