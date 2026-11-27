# Building the CKYC Image Merger Android APK & Web App

This project builds both:
1. **Offline Android APK** (`com.local.ckycmerger` / `CKYC Merger`) via Capacitor 6
2. **Offline Web App / PWA** (`dist/`) via Vite + Service Worker

All image processing (rotation, cropping, document clarity, Aadhaar masking, merging, and `< 490 KB` JPEG binary-search compression) runs 100% locally on-device using HTML5 Canvas.

---

## Prerequisites

- **Node.js** 18+ (tested with v24.19.0) & **npm**
- **Java JDK** 17 or 21 (Gradle wrapper configured with Gradle 8.7 for JDK 17/21 compatibility)
- **Android SDK** (`ANDROID_HOME` set, with Android SDK Platform 34 & Build-Tools 34.0.0+)

Verify your environment:
```bash
node -v
java -version
echo "$ANDROID_HOME"
```

If `android/local.properties` does not exist yet, Gradle uses `ANDROID_HOME` automatically, or create it:
```bash
echo "sdk.dir=$ANDROID_HOME" > android/local.properties
```

---

## 1. Install Dependencies & Build Web Bundle

```bash
npm install
npm run build
```

This outputs the production web & PWA bundle (including `manifest.json`, icons, and precached `sw.js`) into `dist/`.

To test the Web App / PWA locally:
```bash
npm run preview
```

---

## 2. Sync Web Assets & Plugins to Capacitor Android

Whenever you modify files in `src/`, `public/`, or `index.html`, rebuild and sync to Android:

```bash
npm run cap:sync
# Equivalent to:
# npm run build && npx cap sync android
```

---

## 3. Compile Debug APK (`./gradlew assembleDebug`)

```bash
cd android
./gradlew assembleDebug
```

Output APK path:
```text
android/app/build/outputs/apk/debug/app-debug.apk
```

### Install directly to a connected Android phone via ADB

```bash
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

---

## 4. Compile Signed Release APK (`./gradlew assembleRelease`)

### Step A: Generate an upload/signing keystore (one-time)

```bash
keytool -genkeypair -v \
  -keystore ckyc-release.keystore \
  -alias ckyc-key \
  -keyalg RSA \
  -keysize 2048 \
  -validity 10000
```

Keep `ckyc-release.keystore` secure and out of version control.

### Step B: Build unsigned release APK

```bash
cd android
./gradlew assembleRelease
```

Unsigned output:
```text
android/app/build/outputs/apk/release/app-release-unsigned.apk
```

### Step C: Align & Sign with `zipalign` and `apksigner`

```bash
BUILD_TOOLS="$ANDROID_HOME/build-tools/34.0.0"

"$BUILD_TOOLS/zipalign" -v -p 4 \
  android/app/build/outputs/apk/release/app-release-unsigned.apk \
  android/app/build/outputs/apk/release/app-release-aligned.apk

"$BUILD_TOOLS/apksigner" sign \
  --ks ckyc-release.keystore \
  --ks-key-alias ckyc-key \
  --out android/app/build/outputs/apk/release/CKYC-Merger-release.apk \
  android/app/build/outputs/apk/release/app-release-aligned.apk
```

Or configure `signingConfigs` in `android/app/build.gradle` to have `./gradlew assembleRelease` sign automatically.

---

## Android Permissions Configured

`android/app/src/main/AndroidManifest.xml` includes:
- `android.permission.CAMERA` (direct camera capture via `@capacitor/camera`)
- `android.permission.READ_MEDIA_IMAGES` & `android.permission.READ_MEDIA_VISUAL_USER_SELECTED` (Android 13–15 scoped media picker)
- `android.permission.READ_EXTERNAL_STORAGE` (`maxSdkVersion="32"`) & `android.permission.WRITE_EXTERNAL_STORAGE` (`maxSdkVersion="29"`) for legacy Android devices
- `FileProvider` paths (`android/app/src/main/res/xml/file_paths.xml`) enabling native `@capacitor/share` for JPGs saved under `Documents/CKYC/`
