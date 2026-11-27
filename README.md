# CKYC Image Merger

100% offline, client-side **CKYC Image Merger** built with Vite + Vanilla JavaScript and wrapped with Capacitor 6 for Android APK and offline Web App / PWA.

- **Live Web App (PWA):** https://tumesh007.github.io/ckyc-image-merger/
- **Android APK Releases:** https://github.com/tumesh007/ckyc-image-merger/releases
- **Portfolio Hub:** https://tumesh007.github.io/

## Features

- **100% On-Device Privacy:** Zero backend or network uploads; all cropping, enhancement, masking, merging, and compression run locally via HTML5 Canvas.
- **Mandatory Customer ID (CIF) Filename Tagging:** Auto-trimmed, space-stripped `<CUST_ID>_CKYC.jpg` output with overwrite protection (`_2.jpg`, `_3.jpg`) on Android (`Documents/CKYC/`) and never stamped onto the image.
- **Two-Step Capture & Inline Editor:**
  - **Photo & Signature** + **ID Proof / OVD** (native Capacitor Camera/Photos on Android; `capture="environment"` / file picker on Web).
  - **Rotate 90° L/R**, **Drag-to-Crop**, **Document Clarity** (shadow reduction + adaptive contrast), and **Aadhaar Masking Tool** (drag black rectangles over first 8 digits + Undo).
- **Merge & `< 490 KB` Compression:** Vertical Stack & Side-by-Side layouts on clean white canvas with automated binary-search JPEG quality (`0.92`–`0.40`) and 10% dimension downscaling.
- **Native Save / Share & Offline PWA:** Saves directly to `Documents/CKYC/` with 1-tap native Share on Android, or browser download + Web Share API + Service Worker offline caching on Web.

See [BUILD_APK.md](./BUILD_APK.md) for local Android APK build steps.
