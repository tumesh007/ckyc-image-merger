// 490 KB target ceiling (strictly under 500 KB in both decimal KB and binary KiB)
export const TARGET_MAX_BYTES = 490 * 1000;
const QUALITY_MAX = 0.92;
const QUALITY_MIN = 0.40;

/**
 * Rotates a normalized [0..1] rectangle { x, y, w, h } by +90 or -90 degrees.
 */
export function rotateNormRect(rect, deltaDeg) {
  const { x, y, w, h } = rect;
  if (deltaDeg === 90 || deltaDeg === -270) {
    return clampNormRect({
      x: 1 - (y + h),
      y: x,
      w: h,
      h: w
    });
  }
  if (deltaDeg === -90 || deltaDeg === 270) {
    return clampNormRect({
      x: y,
      y: 1 - (x + w),
      w: h,
      h: w
    });
  }
  return clampNormRect(rect);
}

/**
 * Clamps a normalized [0..1] rectangle inside unit bounds.
 */
export function clampNormRect(rect, minSize = 0.01) {
  let w = Math.max(minSize, Math.min(1, rect.w));
  let h = Math.max(minSize, Math.min(1, rect.h));
  let x = Math.max(0, Math.min(1 - w, rect.x));
  let y = Math.max(0, Math.min(1 - h, rect.y));
  return { x, y, w, h };
}

/**
 * Creates a rotated copy of a canvas (0, 90, 180, or 270 degrees CW).
 */
export function rotateCanvas(sourceCanvas, rotationDeg) {
  const rot = ((rotationDeg % 360) + 360) % 360;
  const sw = sourceCanvas.width;
  const sh = sourceCanvas.height;

  const out = document.createElement('canvas');
  out.width = rot === 90 || rot === 270 ? sh : sw;
  out.height = rot === 90 || rot === 270 ? sw : sh;

  const ctx = out.getContext('2d', { alpha: false });
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, out.width, out.height);

  ctx.save();
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate((rot * Math.PI) / 180);
  ctx.drawImage(sourceCanvas, -sw / 2, -sh / 2);
  ctx.restore();

  return out;
}

/**
 * Crops a canvas to a normalized rectangle { x, y, w, h }.
 */
export function cropCanvas(sourceCanvas, cropRect) {
  const sw = sourceCanvas.width;
  const sh = sourceCanvas.height;

  const sx = Math.max(0, Math.min(sw - 1, Math.round(cropRect.x * sw)));
  const sy = Math.max(0, Math.min(sh - 1, Math.round(cropRect.y * sh)));
  const cw = Math.max(10, Math.min(sw - sx, Math.round(cropRect.w * sw)));
  const ch = Math.max(10, Math.min(sh - sy, Math.round(cropRect.h * sh)));

  const out = document.createElement('canvas');
  out.width = cw;
  out.height = ch;
  const ctx = out.getContext('2d', { alpha: false });
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, cw, ch);
  ctx.drawImage(sourceCanvas, sx, sy, cw, ch, 0, 0, cw, ch);
  return out;
}

/**
 * Applies Document Clarity enhancement directly on a canvas:
 * 1) Coarse local paper-illumination estimation to flatten uneven desk shadows.
 * 2) Adaptive levels stretch (keeping photos natural while making ink & text crisp).
 * 3) Subtle 3x3 unsharp mask to preserve small text legibility under JPEG compression.
 */
export function applyDocumentClarity(sourceCanvas) {
  const w = sourceCanvas.width;
  const h = sourceCanvas.height;

  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d', { alpha: false, willReadFrequently: true });
  ctx.drawImage(sourceCanvas, 0, 0);

  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;
  const pixelCount = w * h;

  // Step 1: Build coarse 24x24 local background brightness grid (90th percentile per cell)
  const gridCols = 24;
  const gridRows = 24;
  const cellW = w / gridCols;
  const cellH = h / gridRows;
  const bgGrid = new Float32Array(gridCols * gridRows);

  for (let gy = 0; gy < gridRows; gy++) {
    const y0 = Math.floor(gy * cellH);
    const y1 = Math.min(h, Math.ceil((gy + 1) * cellH));
    const stepY = Math.max(1, Math.floor((y1 - y0) / 8));

    for (let gx = 0; gx < gridCols; gx++) {
      const x0 = Math.floor(gx * cellW);
      const x1 = Math.min(w, Math.ceil((gx + 1) * cellW));
      const stepX = Math.max(1, Math.floor((x1 - x0) / 8));

      const samples = [];
      for (let y = y0; y < y1; y += stepY) {
        const rowOff = y * w;
        for (let x = x0; x < x1; x += stepX) {
          const i = (rowOff + x) * 4;
          const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
          samples.push(lum);
        }
      }

      if (samples.length === 0) {
        bgGrid[gy * gridCols + gx] = 235;
      } else {
        samples.sort((a, b) => a - b);
        const pIdx = Math.min(samples.length - 1, Math.floor(samples.length * 0.88));
        bgGrid[gy * gridCols + gx] = Math.max(95, samples[pIdx]);
      }
    }
  }

  // Smooth the illumination grid with a 3x3 pass so transitions are seamless
  const smoothGrid = new Float32Array(gridCols * gridRows);
  for (let gy = 0; gy < gridRows; gy++) {
    for (let gx = 0; gx < gridCols; gx++) {
      let sum = 0;
      let count = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = gy + dy;
        if (ny < 0 || ny >= gridRows) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = gx + dx;
          if (nx < 0 || nx >= gridCols) continue;
          sum += bgGrid[ny * gridCols + nx];
          count += 1;
        }
      }
      smoothGrid[gy * gridCols + gx] = sum / count;
    }
  }

  // Step 2: Shadow normalization & histogram collection for global contrast stretch
  const lumHist = new Uint32Array(256);
  const adjusted = new Uint8ClampedArray(data.length);

  for (let y = 0; y < h; y++) {
    const fy = (y + 0.5) / cellH - 0.5;
    const gy0 = Math.max(0, Math.min(gridRows - 1, Math.floor(fy)));
    const gy1 = Math.max(0, Math.min(gridRows - 1, gy0 + 1));
    const ty = Math.max(0, Math.min(1, fy - gy0));

    for (let x = 0; x < w; x++) {
      const fx = (x + 0.5) / cellW - 0.5;
      const gx0 = Math.max(0, Math.min(gridCols - 1, Math.floor(fx)));
      const gx1 = Math.max(0, Math.min(gridCols - 1, gx0 + 1));
      const tx = Math.max(0, Math.min(1, fx - gx0));

      const b00 = smoothGrid[gy0 * gridCols + gx0];
      const b10 = smoothGrid[gy0 * gridCols + gx1];
      const b01 = smoothGrid[gy1 * gridCols + gx0];
      const b11 = smoothGrid[gy1 * gridCols + gx1];
      const localBg =
        (b00 * (1 - tx) + b10 * tx) * (1 - ty) +
        (b01 * (1 - tx) + b11 * tx) * ty;

      const idx = (y * w + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;

      // Lift shadows softly toward clean paper white without blowing out dark ink/photos
      const rawGain = 244 / Math.max(localBg, 80);
      const clippedGain = Math.max(1.0, Math.min(1.85, rawGain));
      const toneWeight = lum > 65 ? 0.72 : 0.25;
      const gain = 1 + (clippedGain - 1) * toneWeight;

      const nr = Math.min(255, r * gain);
      const ng = Math.min(255, g * gain);
      const nb = Math.min(255, b * gain);
      adjusted[idx] = nr;
      adjusted[idx + 1] = ng;
      adjusted[idx + 2] = nb;
      adjusted[idx + 3] = 255;

      const nLum = Math.max(0, Math.min(255, Math.round(0.299 * nr + 0.587 * ng + 0.114 * nb)));
      lumHist[nLum] += 1;
    }
  }

  // Find 1.5% black point and 92% white point for crisp document contrast
  const lowTarget = Math.floor(pixelCount * 0.015);
  const highTarget = Math.floor(pixelCount * 0.92);
  let acc = 0;
  let blackPt = 10;
  let whitePt = 242;
  for (let i = 0; i < 256; i++) {
    acc += lumHist[i];
    if (acc >= lowTarget) {
      blackPt = Math.min(75, i);
      break;
    }
  }
  acc = 0;
  for (let i = 0; i < 256; i++) {
    acc += lumHist[i];
    if (acc >= highTarget) {
      whitePt = Math.max(175, i);
      break;
    }
  }

  const span = Math.max(60, whitePt - blackPt);
  const lut = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) {
    let norm = (i - blackPt) / span;
    norm = Math.max(0, Math.min(1, norm));
    // Gentle S-curve to deepen dark ink and keep white paper clean
    const curved = norm < 0.5
      ? 0.5 * Math.pow(norm * 2, 1.12)
      : 1 - 0.5 * Math.pow((1 - norm) * 2, 1.12);
    lut[i] = Math.round(curved * 255);
  }

  for (let i = 0; i < data.length; i += 4) {
    adjusted[i] = lut[adjusted[i]];
    adjusted[i + 1] = lut[adjusted[i + 1]];
    adjusted[i + 2] = lut[adjusted[i + 2]];
  }

  // Step 3: Light 3x3 unsharp mask on interior pixels for crisp small text
  const sharpAmount = 0.28;
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = (row + x) * 4;
      const top = ((row - w + x) * 4);
      const bot = ((row + w + x) * 4);
      const lft = ((row + x - 1) * 4);
      const rgt = ((row + x + 1) * 4);

      for (let c = 0; c < 3; c++) {
        const center = adjusted[idx + c];
        const avgNeighbors =
          (adjusted[top + c] + adjusted[bot + c] + adjusted[lft + c] + adjusted[rgt + c]) * 0.25;
        data[idx + c] = Math.max(0, Math.min(255, Math.round(center + sharpAmount * (center - avgNeighbors))));
      }
      data[idx + 3] = 255;
    }
  }
  // Copy border rows/cols cleanly
  for (let x = 0; x < w; x++) {
    const topIdx = x * 4;
    const botIdx = ((h - 1) * w + x) * 4;
    for (let c = 0; c < 4; c++) {
      data[topIdx + c] = adjusted[topIdx + c];
      data[botIdx + c] = adjusted[botIdx + c];
    }
  }
  for (let y = 0; y < h; y++) {
    const lIdx = y * w * 4;
    const rIdx = (y * w + (w - 1)) * 4;
    for (let c = 0; c < 4; c++) {
      data[lIdx + c] = adjusted[lIdx + c];
      data[rIdx + c] = adjusted[rIdx + c];
    }
  }

  ctx.putImageData(imgData, 0, 0);
  return out;
}

/**
 * Draws solid #000000 Aadhaar mask rectangles onto a cropped canvas.
 * Mask rects are stored in rotated-image normalized coordinates [0..1],
 * so they remain pinned to the right document pixels regardless of crop tweaks.
 */
export function drawMasksOnCroppedCanvas(croppedCanvas, cropRect, masks) {
  if (!masks || masks.length === 0) return croppedCanvas;
  const ctx = croppedCanvas.getContext('2d', { alpha: false });
  const cw = croppedCanvas.width;
  const ch = croppedCanvas.height;

  ctx.save();
  ctx.fillStyle = '#000000';
  for (const m of masks) {
    const relX = (m.x - cropRect.x) / cropRect.w;
    const relY = (m.y - cropRect.y) / cropRect.h;
    const relW = m.w / cropRect.w;
    const relH = m.h / cropRect.h;

    const px = Math.round(relX * cw);
    const py = Math.round(relY * ch);
    const pw = Math.round(relW * cw);
    const ph = Math.round(relH * ch);

    if (px + pw > 0 && py + ph > 0 && px < cw && py < ch) {
      ctx.fillRect(px, py, pw, ph);
    }
  }
  ctx.restore();
  return croppedCanvas;
}

/**
 * Renders the full non-destructive edit pipeline for one capture slot:
 * rawCanvas -> rotate -> crop -> clarity (optional) -> solid black Aadhaar masks.
 */
export function renderSlotCanvas(slotState) {
  if (!slotState || !slotState.rawCanvas) return null;
  const rotated = slotState.rotation === 0
    ? slotState.rawCanvas
    : rotateCanvas(slotState.rawCanvas, slotState.rotation);
  const cropped = cropCanvas(rotated, slotState.cropRect);
  const clarified = slotState.clarity ? applyDocumentClarity(cropped) : cropped;
  return drawMasksOnCroppedCanvas(clarified, slotState.cropRect, slotState.masks);
}

/**
 * Merges Photo & Signature (top/left) and ID Proof / OVD (bottom/right)
 * on a clean pure-white canvas with normalized dimensions and zero text stamped.
 */
export function mergeEditedCanvases(canvas1, canvas2, layout = 'vertical') {
  const out = document.createElement('canvas');

  if (layout === 'side-by-side') {
    const targetH = Math.min(1600, Math.max(canvas1.height, canvas2.height));
    let w1 = Math.round((canvas1.width / canvas1.height) * targetH);
    let w2 = Math.round((canvas2.width / canvas2.height) * targetH);
    let h = targetH;

    const maxCombinedWidth = 2200;
    if (w1 + w2 > maxCombinedWidth) {
      const factor = maxCombinedWidth / (w1 + w2);
      w1 = Math.max(1, Math.round(w1 * factor));
      w2 = Math.max(1, Math.round(w2 * factor));
      h = Math.max(1, Math.round(h * factor));
    }

    const pad = Math.max(12, Math.min(28, Math.round((w1 + w2) * 0.015)));
    const gap = pad;

    out.width = pad * 2 + w1 + gap + w2;
    out.height = pad * 2 + h;

    const ctx = out.getContext('2d', { alpha: false });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    ctx.drawImage(canvas1, pad, pad, w1, h);
    ctx.drawImage(canvas2, pad + w1 + gap, pad, w2, h);
    return out;
  }

  // Default: Vertical Stack (Photo & Signature on top, ID Proof / OVD on bottom)
  const targetW = Math.min(1800, Math.max(canvas1.width, canvas2.width));
  const h1 = Math.max(1, Math.round((canvas1.height / canvas1.width) * targetW));
  const h2 = Math.max(1, Math.round((canvas2.height / canvas2.width) * targetW));
  const pad = Math.max(12, Math.min(28, Math.round(targetW * 0.018)));
  const gap = pad;

  out.width = pad * 2 + targetW;
  out.height = pad * 2 + h1 + gap + h2;

  const ctx = out.getContext('2d', { alpha: false });
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  ctx.drawImage(canvas1, pad, pad, targetW, h1);
  ctx.drawImage(canvas2, pad, pad + h1 + gap, targetW, h2);
  return out;
}

function canvasToJpegBlob(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Canvas JPEG encoding failed.'));
        } else {
          resolve(blob);
        }
      },
      'image/jpeg',
      quality
    );
  });
}

function resizeCanvas(sourceCanvas, width, height) {
  const scaled = document.createElement('canvas');
  scaled.width = width;
  scaled.height = height;
  const ctx = scaled.getContext('2d', { alpha: false });
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(sourceCanvas, 0, 0, width, height);
  return scaled;
}

/**
 * Compresses sourceCanvas strictly to image/jpeg under TARGET_MAX_BYTES (490 KB):
 * 1) Binary-searches JPEG quality between 0.92 and 0.40 via canvas.toBlob().
 * 2) If > 490 KB at 0.40 quality, downscales dimensions by 10% increments
 *    and re-runs the quality search until < 490 KB.
 */
export async function compressUnderLimit(sourceCanvas, maxBytes = TARGET_MAX_BYTES) {
  let scale = 1.0;

  for (let step = 0; step < 20; step++) {
    const w = Math.max(120, Math.round(sourceCanvas.width * scale));
    const h = Math.max(120, Math.round(sourceCanvas.height * scale));
    const workCanvas = scale === 1.0 ? sourceCanvas : resizeCanvas(sourceCanvas, w, h);

    // Check upper quality bound first
    const topBlob = await canvasToJpegBlob(workCanvas, QUALITY_MAX);
    if (topBlob.size <= maxBytes) {
      return {
        blob: topBlob,
        width: w,
        height: h,
        quality: QUALITY_MAX,
        scale
      };
    }

    // Check lower quality bound before binary search
    const lowBlob = await canvasToJpegBlob(workCanvas, QUALITY_MIN);
    if (lowBlob.size <= maxBytes) {
      let low = QUALITY_MIN;
      let high = QUALITY_MAX;
      let bestBlob = lowBlob;
      let bestQ = QUALITY_MIN;

      for (let iter = 0; iter < 8; iter++) {
        const mid = (low + high) / 2;
        const candidate = await canvasToJpegBlob(workCanvas, mid);
        if (candidate.size <= maxBytes) {
          bestBlob = candidate;
          bestQ = mid;
          low = mid;
        } else {
          high = mid;
        }
      }

      return {
        blob: bestBlob,
        width: w,
        height: h,
        quality: Number(bestQ.toFixed(2)),
        scale
      };
    }

    // Still > maxBytes at 0.40 quality: downscale by 10% increments
    scale = scale > 0.15 ? Number((scale - 0.1).toFixed(2)) : Number((scale * 0.9).toFixed(3));
  }

  // Emergency fallback at smallest scale
  const tinyW = Math.max(120, Math.round(sourceCanvas.width * 0.1));
  const tinyH = Math.max(120, Math.round(sourceCanvas.height * 0.1));
  const tinyCanvas = resizeCanvas(sourceCanvas, tinyW, tinyH);
  const fallbackBlob = await canvasToJpegBlob(tinyCanvas, QUALITY_MIN);
  return {
    blob: fallbackBlob,
    width: tinyW,
    height: tinyH,
    quality: QUALITY_MIN,
    scale: 0.1
  };
}
