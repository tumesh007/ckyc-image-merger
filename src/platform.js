import { Capacitor } from '@capacitor/core';
import { Camera, CameraResultType, CameraSource } from '@capacitor/camera';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

const CKYC_DIR = 'CKYC';
const MAX_SOURCE_DIMENSION = 2400;

/**
 * Returns true when running inside the Capacitor Android/iOS native shell.
 */
export function isNative() {
  return Capacitor.isNativePlatform();
}

/**
 * Loads a Blob into an offscreen HTMLCanvasElement, downscaling only if
 * the longest edge exceeds MAX_SOURCE_DIMENSION to guard mobile WebView RAM.
 */
export async function blobToBoundedCanvas(blob) {
  let bitmap = null;
  let img = null;
  let objUrl = null;

  try {
    if (typeof createImageBitmap === 'function') {
      try {
        bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
      } catch {
        bitmap = await createImageBitmap(blob);
      }
    }
  } catch {
    bitmap = null;
  }

  let srcW;
  let srcH;
  let drawable;

  if (bitmap) {
    srcW = bitmap.width;
    srcH = bitmap.height;
    drawable = bitmap;
  } else {
    objUrl = URL.createObjectURL(blob);
    img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Unable to decode selected image.'));
      el.src = objUrl;
    });
    srcW = img.naturalWidth || img.width;
    srcH = img.naturalHeight || img.height;
    drawable = img;
  }

  const maxSide = Math.max(srcW, srcH);
  const scale = maxSide > MAX_SOURCE_DIMENSION ? MAX_SOURCE_DIMENSION / maxSide : 1;
  const targetW = Math.max(1, Math.round(srcW * scale));
  const targetH = Math.max(1, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d', { alpha: false });
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(drawable, 0, 0, targetW, targetH);

  if (bitmap && typeof bitmap.close === 'function') {
    bitmap.close();
  }
  if (objUrl) {
    URL.revokeObjectURL(objUrl);
  }
  return canvas;
}

/**
 * Loads a Capacitor Camera URI/webPath into a bounded HTMLCanvasElement.
 */
async function loadNativePhotoCanvas(photo) {
  if (photo.webPath) {
    try {
      const res = await fetch(photo.webPath);
      if (res.ok) {
        const blob = await res.blob();
        return await blobToBoundedCanvas(blob);
      }
    } catch {
      // Fall back to direct Image decoding below
    }
  }

  const srcUrl = photo.webPath || (photo.path ? Capacitor.convertFileSrc(photo.path) : '');
  if (!srcUrl) {
    throw new Error('Camera returned an empty image path.');
  }

  const img = await new Promise((resolve, reject) => {
    const el = new Image();
    el.crossOrigin = 'anonymous';
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Failed to load captured photo.'));
    el.src = srcUrl;
  });

  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  const maxSide = Math.max(srcW, srcH);
  const scale = maxSide > MAX_SOURCE_DIMENSION ? MAX_SOURCE_DIMENSION / maxSide : 1;
  const targetW = Math.max(1, Math.round(srcW * scale));
  const targetH = Math.max(1, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d', { alpha: false });
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, targetW, targetH);
  return canvas;
}

function isCancelError(err) {
  const msg = String(err?.message || err || '').toLowerCase();
  return (
    msg.includes('cancel') ||
    msg.includes('no image') ||
    msg.includes('user did not')
  );
}

/**
 * Triggers a hidden <input type="file"> on web and resolves with the selected File (or null on cancel).
 */
function pickWebFile(inputEl) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (file) => {
      if (settled) return;
      settled = true;
      inputEl.removeEventListener('change', onChange);
      inputEl.removeEventListener('cancel', onCancel);
      window.removeEventListener('focus', onWindowFocus);
      resolve(file || null);
    };

    const onChange = () => {
      const file = inputEl.files && inputEl.files[0] ? inputEl.files[0] : null;
      inputEl.value = '';
      finish(file);
    };

    const onCancel = () => {
      inputEl.value = '';
      finish(null);
    };

    const onWindowFocus = () => {
      setTimeout(() => {
        if (!settled) {
          const file = inputEl.files && inputEl.files[0] ? inputEl.files[0] : null;
          if (!file) {
            inputEl.value = '';
            finish(null);
          }
        }
      }, 350);
    };

    inputEl.value = '';
    inputEl.addEventListener('change', onChange, { once: true });
    inputEl.addEventListener('cancel', onCancel, { once: true });
    window.addEventListener('focus', onWindowFocus, { once: true });
    inputEl.click();
  });
}

/**
 * Unified Camera / Gallery capture across Native Android (Capacitor Camera)
 * and Web PWA (<input type="file">).
 * Returns an HTMLCanvasElement or null if the user cancelled.
 */
export async function captureImageCanvas(mode, webInputs) {
  if (isNative()) {
    try {
      const photo = await Camera.getPhoto({
        source: mode === 'camera' ? CameraSource.Camera : CameraSource.Photos,
        resultType: CameraResultType.Uri,
        correctOrientation: true,
        quality: 95,
        allowEditing: false
      });
      return await loadNativePhotoCanvas(photo);
    } catch (err) {
      if (isCancelError(err)) return null;
      throw err;
    }
  }

  const inputEl = mode === 'camera' ? webInputs.cameraInput : webInputs.galleryInput;
  const file = await pickWebFile(inputEl);
  if (!file) return null;
  return await blobToBoundedCanvas(file);
}

/**
 * Converts a Blob into raw base64 string (without data URL prefix).
 */
function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || '');
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to encode image bytes.'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Ensures Documents/CKYC exists and resolves a non-overwriting filename
 * (<CUST_ID>_CKYC.jpg, <CUST_ID>_CKYC_2.jpg, _3.jpg, ...).
 */
async function resolveUniqueNativeFilename(custId) {
  const existing = new Set();

  try {
    await Filesystem.mkdir({
      path: CKYC_DIR,
      directory: Directory.Documents,
      recursive: true
    });
  } catch {
    // Directory may already exist
  }

  try {
    const listing = await Filesystem.readdir({
      path: CKYC_DIR,
      directory: Directory.Documents
    });
    for (const entry of listing.files || []) {
      const name = typeof entry === 'string' ? entry : entry.name;
      if (name) existing.add(name);
    }
  } catch {
    // Ignore readdir failure and rely on per-candidate stat checks below
  }

  let index = 1;
  while (index < 1000) {
    const candidate = index === 1 ? `${custId}_CKYC.jpg` : `${custId}_CKYC_${index}.jpg`;
    if (existing.has(candidate)) {
      index += 1;
      continue;
    }
    try {
      await Filesystem.stat({
        path: `${CKYC_DIR}/${candidate}`,
        directory: Directory.Documents
      });
      // stat succeeded => file already exists
      index += 1;
    } catch {
      return candidate;
    }
  }

  return `${custId}_CKYC_${Date.now()}.jpg`;
}

/**
 * Saves the compressed JPG blob on Native Android (Documents/CKYC/ with
 * overwrite protection) or triggers a browser download on Web.
 */
export async function saveMergedJpg(blob, custId) {
  if (isNative()) {
    try {
      const perm = await Filesystem.checkPermissions();
      if (perm.publicStorage !== 'granted') {
        const req = await Filesystem.requestPermissions();
        if (req.publicStorage !== 'granted') {
          throw new Error('Storage permission is required to save to Documents/CKYC.');
        }
      }
    } catch (err) {
      if (err?.message?.includes('Storage permission')) {
        throw err;
      }
    }

    const filename = await resolveUniqueNativeFilename(custId);
    const base64Data = await blobToBase64(blob);
    const relPath = `${CKYC_DIR}/${filename}`;

    const writeRes = await Filesystem.writeFile({
      path: relPath,
      data: base64Data,
      directory: Directory.Documents,
      recursive: true
    });

    return {
      filename,
      displayPath: `Documents/${relPath}`,
      uri: writeRes.uri
    };
  }

  // Web fallback: trigger browser download
  const filename = `${custId}_CKYC.jpg`;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 4000);

  return {
    filename,
    displayPath: 'Browser Downloads',
    uri: null
  };
}

/**
 * Checks whether Share JPG should be visible on the current platform/browser.
 */
export function isShareSupported() {
  if (isNative()) return true;
  if (typeof navigator === 'undefined') return false;
  if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') {
    return false;
  }
  try {
    const probe = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'probe.jpg', {
      type: 'image/jpeg'
    });
    return navigator.canShare({ files: [probe] });
  } catch {
    return false;
  }
}

/**
 * Shares the merged JPG natively via @capacitor/share or Web Share API.
 */
export async function shareMergedJpg(blob, filename, savedNativeUri = null) {
  if (isNative()) {
    let shareUri = savedNativeUri;
    if (!shareUri || !shareUri.startsWith('file:')) {
      const base64Data = await blobToBase64(blob);
      const cacheRes = await Filesystem.writeFile({
        path: `share_${filename}`,
        data: base64Data,
        directory: Directory.Cache,
        recursive: true
      });
      shareUri = cacheRes.uri;
    }

    try {
      await Share.share({
        title: filename,
        text: `CKYC Image: ${filename}`,
        files: [shareUri],
        dialogTitle: 'Share CKYC JPG'
      });
    } catch (err) {
      if (isCancelError(err)) return;
      throw err;
    }
    return;
  }

  const file = new File([blob], filename, { type: 'image/jpeg' });
  if (!navigator.canShare || !navigator.canShare({ files: [file] })) {
    throw new Error('File sharing is not supported by this browser.');
  }
  try {
    await navigator.share({
      title: filename,
      files: [file]
    });
  } catch (err) {
    if (err?.name === 'AbortError' || isCancelError(err)) return;
    throw err;
  }
}
