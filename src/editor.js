import {
  applyDocumentClarity,
  clampNormRect,
  cropCanvas,
  drawMasksOnCroppedCanvas,
  rotateCanvas,
  rotateNormRect
} from './imagePipeline.js';

const STAGE_PAD = 16;
const HANDLE_RADIUS = 24;
const MIN_CROP_NORM = 0.06;

/**
 * Interactive full-screen inline document editor supporting:
 * - Rotate 90° Left / Right
 * - Drag-to-Crop bounding box with corner, edge, move, and redraw handles
 * - Document Clarity toggle (live preview)
 * - Aadhaar Masking Tool (drag-to-draw multiple solid black rectangles + Undo)
 */
export function createImageEditor() {
  const overlay = document.getElementById('editorOverlay');
  const titleEl = document.getElementById('editorTitle');
  const metaEl = document.getElementById('editorMeta');
  const stageEl = document.getElementById('editorStage');
  const canvas = document.getElementById('editorCanvas');
  const ctx = canvas.getContext('2d');

  const cancelBtn = document.getElementById('editorCancelBtn');
  const doneBtn = document.getElementById('editorDoneBtn');
  const rotateLeftBtn = document.getElementById('rotateLeftBtn');
  const rotateRightBtn = document.getElementById('rotateRightBtn');
  const clarityToggleBtn = document.getElementById('clarityToggleBtn');
  const resetBtn = document.getElementById('editorResetBtn');

  const modeCropBtn = document.getElementById('modeCropBtn');
  const modeMaskBtn = document.getElementById('modeMaskBtn');
  const resetCropBtn = document.getElementById('resetCropBtn');
  const undoMaskBtn = document.getElementById('undoMaskBtn');
  const maskCountSpan = document.getElementById('maskCountSpan');
  const instructionEl = document.getElementById('editorInstruction');

  let activeResolve = null;
  let draft = null;
  let mode = 'crop'; // 'crop' | 'mask'

  // Cached intermediate canvases to keep pointer dragging at 60 FPS
  let cacheKeyRotated = '';
  let cachedRotated = null;
  let cacheKeyClarity = '';
  let cachedClarityView = null;

  // Layout geometry in CSS pixels inside editorCanvas
  let cssW = 300;
  let cssH = 300;
  let dpr = 1;
  let imgBox = { x: 0, y: 0, w: 100, h: 100 };

  // Active pointer gesture state
  let gesture = null;

  function getRotatedCanvas() {
    const key = `${draft.rotation}`;
    if (cacheKeyRotated === key && cachedRotated) {
      return cachedRotated;
    }
    cachedRotated = draft.rotation === 0
      ? draft.rawCanvas
      : rotateCanvas(draft.rawCanvas, draft.rotation);
    cacheKeyRotated = key;
    return cachedRotated;
  }

  function getDisplayCanvas() {
    const rot = getRotatedCanvas();
    if (mode === 'crop') {
      const key = `crop|${draft.rotation}|${draft.clarity}`;
      if (cacheKeyClarity === key && cachedClarityView) {
        return cachedClarityView;
      }
      cachedClarityView = draft.clarity ? applyDocumentClarity(rot) : rot;
      cacheKeyClarity = key;
      return cachedClarityView;
    }

    // Mask mode displays only the cropped region zoomed-to-fit
    const c = draft.cropRect;
    const key = `mask|${draft.rotation}|${draft.clarity}|${c.x.toFixed(4)},${c.y.toFixed(4)},${c.w.toFixed(4)},${c.h.toFixed(4)}`;
    if (cacheKeyClarity === key && cachedClarityView) {
      return cachedClarityView;
    }
    const cropped = cropCanvas(rot, c);
    cachedClarityView = draft.clarity ? applyDocumentClarity(cropped) : cropped;
    cacheKeyClarity = key;
    return cachedClarityView;
  }

  function updateToolbarUI() {
    clarityToggleBtn.classList.toggle('active', draft.clarity);
    clarityToggleBtn.setAttribute('aria-pressed', String(draft.clarity));
    clarityToggleBtn.textContent = draft.clarity ? '✦ Clarity: ON' : '✦ Clarity: OFF';

    modeCropBtn.classList.toggle('active', mode === 'crop');
    modeCropBtn.setAttribute('aria-selected', String(mode === 'crop'));
    modeMaskBtn.classList.toggle('active', mode === 'mask');
    modeMaskBtn.setAttribute('aria-selected', String(mode === 'mask'));

    resetCropBtn.classList.toggle('hidden', mode !== 'crop');
    undoMaskBtn.classList.toggle('hidden', mode !== 'mask');

    const maskCount = draft.masks.length;
    maskCountSpan.textContent = String(maskCount);
    undoMaskBtn.disabled = maskCount === 0;

    if (mode === 'crop') {
      instructionEl.textContent =
        'Drag corners or edges to crop out desk clutter and margins.';
    } else {
      instructionEl.textContent =
        'Drag across the first 8 digits of Aadhaar to cover them in solid black.';
    }

    const rot = getRotatedCanvas();
    const cw = Math.round(draft.cropRect.w * rot.width);
    const ch = Math.round(draft.cropRect.h * rot.height);
    metaEl.textContent = `${cw}×${ch} · ${draft.rotation}° · ${maskCount} mask${maskCount === 1 ? '' : 's'}`;
  }

  function computeCanvasMetrics() {
    if (!draft) return;
    const displayImg = getDisplayCanvas();
    const stageRect = stageEl.getBoundingClientRect();
    const maxW = Math.max(200, Math.floor(stageRect.width - 24));
    const maxH = Math.max(200, Math.floor(stageRect.height - 24));

    const availW = Math.max(80, maxW - STAGE_PAD * 2);
    const availH = Math.max(80, maxH - STAGE_PAD * 2);
    const scale = Math.min(availW / displayImg.width, availH / displayImg.height);

    const drawW = Math.max(40, Math.round(displayImg.width * scale));
    const drawH = Math.max(40, Math.round(displayImg.height * scale));

    cssW = drawW + STAGE_PAD * 2;
    cssH = drawH + STAGE_PAD * 2;
    dpr = Math.min(window.devicePixelRatio || 1, 2);

    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);

    imgBox = { x: STAGE_PAD, y: STAGE_PAD, w: drawW, h: drawH };
  }

  function renderEditorCanvas() {
    if (!draft) return;
    computeCanvasMetrics();
    const displayImg = getDisplayCanvas();

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, cssW, cssH);

    // Subtle backdrop around image so corner handles stand out clearly
    ctx.fillStyle = '#0b1220';
    ctx.fillRect(0, 0, cssW, cssH);

    ctx.drawImage(displayImg, imgBox.x, imgBox.y, imgBox.w, imgBox.h);

    if (mode === 'crop') {
      drawCropOverlay();
    } else {
      drawMaskOverlay();
    }

    ctx.restore();
  }

  function drawCropOverlay() {
    const c = draft.cropRect;
    const rx = imgBox.x + c.x * imgBox.w;
    const ry = imgBox.y + c.y * imgBox.h;
    const rw = c.w * imgBox.w;
    const rh = c.h * imgBox.h;

    // Draw existing masks in their true positions on the document
    if (draft.masks.length > 0) {
      ctx.fillStyle = '#000000';
      for (const m of draft.masks) {
        ctx.fillRect(
          imgBox.x + m.x * imgBox.w,
          imgBox.y + m.y * imgBox.h,
          m.w * imgBox.w,
          m.h * imgBox.h
        );
      }
    }

    // Dim outer region outside crop box
    ctx.fillStyle = 'rgba(2, 6, 23, 0.58)';
    ctx.fillRect(imgBox.x, imgBox.y, imgBox.w, ry - imgBox.y);
    ctx.fillRect(imgBox.x, ry + rh, imgBox.w, imgBox.y + imgBox.h - (ry + rh));
    ctx.fillRect(imgBox.x, ry, rx - imgBox.x, rh);
    ctx.fillRect(rx + rw, ry, imgBox.x + imgBox.w - (rx + rw), rh);

    // Rule-of-thirds guides
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(rx + rw / 3, ry);
    ctx.lineTo(rx + rw / 3, ry + rh);
    ctx.moveTo(rx + (2 * rw) / 3, ry);
    ctx.lineTo(rx + (2 * rw) / 3, ry + rh);
    ctx.moveTo(rx, ry + rh / 3);
    ctx.lineTo(rx + rw, ry + rh / 3);
    ctx.moveTo(rx, ry + (2 * rh) / 3);
    ctx.lineTo(rx + rw, ry + (2 * rh) / 3);
    ctx.stroke();

    // Crop bounding border
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2;
    ctx.strokeRect(rx, ry, rw, rh);

    // Corner & edge handles
    const handlePoints = [
      [rx, ry],
      [rx + rw, ry],
      [rx, ry + rh],
      [rx + rw, ry + rh],
      [rx + rw / 2, ry],
      [rx + rw / 2, ry + rh],
      [rx, ry + rh / 2],
      [rx + rw, ry + rh / 2]
    ];

    for (let i = 0; i < handlePoints.length; i++) {
      const [hx, hy] = handlePoints[i];
      const isCorner = i < 4;
      const size = isCorner ? 12 : 9;
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#1d4ed8';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.rect(hx - size / 2, hy - size / 2, size, size);
      ctx.fill();
      ctx.stroke();
    }
  }

  function drawMaskOverlay() {
    const c = draft.cropRect;
    // Draw committed solid black Aadhaar masks visible inside the crop viewport
    for (const m of draft.masks) {
      const relX = (m.x - c.x) / c.w;
      const relY = (m.y - c.y) / c.h;
      const relW = m.w / c.w;
      const relH = m.h / c.h;

      const px = imgBox.x + relX * imgBox.w;
      const py = imgBox.y + relY * imgBox.h;
      const pw = relW * imgBox.w;
      const ph = relH * imgBox.h;

      ctx.save();
      ctx.beginPath();
      ctx.rect(imgBox.x, imgBox.y, imgBox.w, imgBox.h);
      ctx.clip();
      ctx.fillStyle = '#000000';
      ctx.fillRect(px, py, pw, ph);
      ctx.strokeStyle = 'rgba(248, 113, 113, 0.85)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(px, py, pw, ph);
      ctx.restore();
    }

    // Draw live drag preview rectangle
    if (gesture && gesture.type === 'mask-draw' && gesture.currentRect) {
      const r = gesture.currentRect;
      const px = imgBox.x + r.x * imgBox.w;
      const py = imgBox.y + r.y * imgBox.h;
      const pw = r.w * imgBox.w;
      const ph = r.h * imgBox.h;

      ctx.fillStyle = 'rgba(0, 0, 0, 0.85)';
      ctx.fillRect(px, py, pw, ph);
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]);
      ctx.strokeRect(px, py, pw, ph);
      ctx.setLineDash([]);
    }
  }

  function getPointerCanvasPos(ev) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: ev.clientX - rect.left,
      y: ev.clientY - rect.top
    };
  }

  function posToNorm(px, py) {
    return {
      u: Math.max(0, Math.min(1, (px - imgBox.x) / imgBox.w)),
      v: Math.max(0, Math.min(1, (py - imgBox.y) / imgBox.h))
    };
  }

  function hitTestCropHandle(px, py) {
    const c = draft.cropRect;
    const rx = imgBox.x + c.x * imgBox.w;
    const ry = imgBox.y + c.y * imgBox.h;
    const rw = c.w * imgBox.w;
    const rh = c.h * imgBox.h;

    const handles = [
      { kind: 'nw', x: rx, y: ry },
      { kind: 'ne', x: rx + rw, y: ry },
      { kind: 'sw', x: rx, y: ry + rh },
      { kind: 'se', x: rx + rw, y: ry + rh },
      { kind: 'n', x: rx + rw / 2, y: ry },
      { kind: 's', x: rx + rw / 2, y: ry + rh },
      { kind: 'w', x: rx, y: ry + rh / 2 },
      { kind: 'e', x: rx + rw, y: ry + rh / 2 }
    ];

    let bestKind = null;
    let bestDist = HANDLE_RADIUS;
    for (const h of handles) {
      const dist = Math.hypot(px - h.x, py - h.y);
      if (dist <= bestDist) {
        bestDist = dist;
        bestKind = h.kind;
      }
    }
    if (bestKind) return bestKind;

    if (px >= rx && px <= rx + rw && py >= ry && py <= ry + rh) {
      return 'move';
    }
    return 'new';
  }

  function onPointerDown(ev) {
    if (!draft) return;
    ev.preventDefault();
    canvas.setPointerCapture(ev.pointerId);
    const { x, y } = getPointerCanvasPos(ev);
    const norm = posToNorm(x, y);

    if (mode === 'crop') {
      const kind = hitTestCropHandle(x, y);
      gesture = {
        pointerId: ev.pointerId,
        type: 'crop',
        kind,
        startNorm: norm,
        origCrop: { ...draft.cropRect }
      };
    } else {
      gesture = {
        pointerId: ev.pointerId,
        type: 'mask-draw',
        startNorm: norm,
        currentRect: { x: norm.u, y: norm.v, w: 0, h: 0 }
      };
    }
  }

  function onPointerMove(ev) {
    if (!draft || !gesture || ev.pointerId !== gesture.pointerId) return;
    ev.preventDefault();
    const { x, y } = getPointerCanvasPos(ev);
    const norm = posToNorm(x, y);

    if (gesture.type === 'crop') {
      const o = gesture.origCrop;
      const du = norm.u - gesture.startNorm.u;
      const dv = norm.v - gesture.startNorm.v;
      let left = o.x;
      let top = o.y;
      let right = o.x + o.w;
      let bottom = o.y + o.h;

      switch (gesture.kind) {
        case 'move': {
          const nx = Math.max(0, Math.min(1 - o.w, o.x + du));
          const ny = Math.max(0, Math.min(1 - o.h, o.y + dv));
          draft.cropRect = { x: nx, y: ny, w: o.w, h: o.h };
          break;
        }
        case 'new': {
          const x0 = Math.min(gesture.startNorm.u, norm.u);
          const y0 = Math.min(gesture.startNorm.v, norm.v);
          const w0 = Math.abs(norm.u - gesture.startNorm.u);
          const h0 = Math.abs(norm.v - gesture.startNorm.v);
          if (w0 >= MIN_CROP_NORM && h0 >= MIN_CROP_NORM) {
            draft.cropRect = clampNormRect({ x: x0, y: y0, w: w0, h: h0 }, MIN_CROP_NORM);
          }
          break;
        }
        default: {
          if (gesture.kind.includes('w')) {
            left = Math.min(right - MIN_CROP_NORM, Math.max(0, o.x + du));
          }
          if (gesture.kind.includes('e')) {
            right = Math.max(left + MIN_CROP_NORM, Math.min(1, o.x + o.w + du));
          }
          if (gesture.kind.includes('n')) {
            top = Math.min(bottom - MIN_CROP_NORM, Math.max(0, o.y + dv));
          }
          if (gesture.kind.includes('s')) {
            bottom = Math.max(top + MIN_CROP_NORM, Math.min(1, o.y + o.h + dv));
          }
          draft.cropRect = {
            x: left,
            y: top,
            w: right - left,
            h: bottom - top
          };
        }
      }

      updateToolbarUI();
      renderEditorCanvas();
      return;
    }

    if (gesture.type === 'mask-draw') {
      const rx = Math.min(gesture.startNorm.u, norm.u);
      const ry = Math.min(gesture.startNorm.v, norm.v);
      const rw = Math.abs(norm.u - gesture.startNorm.u);
      const rh = Math.abs(norm.v - gesture.startNorm.v);
      gesture.currentRect = { x: rx, y: ry, w: rw, h: rh };
      renderEditorCanvas();
    }
  }

  function onPointerUp(ev) {
    if (!draft || !gesture || ev.pointerId !== gesture.pointerId) return;
    if (canvas.hasPointerCapture(ev.pointerId)) {
      canvas.releasePointerCapture(ev.pointerId);
    }

    if (gesture.type === 'mask-draw' && gesture.currentRect) {
      const r = gesture.currentRect;
      const pxW = r.w * imgBox.w;
      const pxH = r.h * imgBox.h;
      if (pxW >= 6 && pxH >= 4) {
        // Convert viewport crop-space coordinates into rotated-image normalized space
        const c = draft.cropRect;
        draft.masks.push(
          clampNormRect(
            {
              x: c.x + r.x * c.w,
              y: c.y + r.y * c.h,
              w: r.w * c.w,
              h: r.h * c.h
            },
            0.003
          )
        );
      }
    }

    gesture = null;
    updateToolbarUI();
    renderEditorCanvas();
  }

  function applyRotate(delta) {
    draft.rotation = (((draft.rotation + delta) % 360) + 360) % 360;
    draft.cropRect = rotateNormRect(draft.cropRect, delta);
    draft.masks = draft.masks.map((m) => rotateNormRect(m, delta));
    cacheKeyRotated = '';
    cacheKeyClarity = '';
    updateToolbarUI();
    renderEditorCanvas();
  }

  function switchMode(nextMode) {
    if (mode === nextMode) return;
    mode = nextMode;
    cacheKeyClarity = '';
    updateToolbarUI();
    renderEditorCanvas();
  }

  function closeEditor(result) {
    overlay.classList.add('hidden');
    document.body.style.overflow = '';
    cachedRotated = null;
    cachedClarityView = null;
    cacheKeyRotated = '';
    cacheKeyClarity = '';
    gesture = null;
    const resFn = activeResolve;
    activeResolve = null;
    draft = null;
    if (resFn) resFn(result);
  }

  // Event bindings
  rotateLeftBtn.addEventListener('click', () => applyRotate(-90));
  rotateRightBtn.addEventListener('click', () => applyRotate(90));
  clarityToggleBtn.addEventListener('click', () => {
    draft.clarity = !draft.clarity;
    cacheKeyClarity = '';
    updateToolbarUI();
    renderEditorCanvas();
  });

  resetBtn.addEventListener('click', () => {
    draft.rotation = 0;
    draft.cropRect = { x: 0, y: 0, w: 1, h: 1 };
    draft.clarity = false;
    draft.masks = [];
    cacheKeyRotated = '';
    cacheKeyClarity = '';
    updateToolbarUI();
    renderEditorCanvas();
  });

  modeCropBtn.addEventListener('click', () => switchMode('crop'));
  modeMaskBtn.addEventListener('click', () => switchMode('mask'));

  resetCropBtn.addEventListener('click', () => {
    draft.cropRect = { x: 0, y: 0, w: 1, h: 1 };
    cacheKeyClarity = '';
    updateToolbarUI();
    renderEditorCanvas();
  });

  undoMaskBtn.addEventListener('click', () => {
    if (draft.masks.length > 0) {
      draft.masks.pop();
      updateToolbarUI();
      renderEditorCanvas();
    }
  });

  cancelBtn.addEventListener('click', () => closeEditor(null));
  doneBtn.addEventListener('click', () => {
    const committed = {
      rawCanvas: draft.rawCanvas,
      rotation: draft.rotation,
      cropRect: { ...draft.cropRect },
      clarity: draft.clarity,
      masks: draft.masks.map((m) => ({ ...m }))
    };
    closeEditor(committed);
  });

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);

  window.addEventListener('resize', () => {
    if (draft && !overlay.classList.contains('hidden')) {
      renderEditorCanvas();
    }
  });

  window.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && draft && !overlay.classList.contains('hidden')) {
      closeEditor(null);
    }
  });

  /**
   * Opens the inline editor for a slot state and resolves with updated state
   * on Apply & Done, or null on Cancel.
   */
  function open(slotState, label, initialMode = 'crop') {
    return new Promise((resolve) => {
      activeResolve = resolve;
      mode = initialMode;
      draft = {
        rawCanvas: slotState.rawCanvas,
        rotation: slotState.rotation || 0,
        cropRect: slotState.cropRect ? { ...slotState.cropRect } : { x: 0, y: 0, w: 1, h: 1 },
        clarity: Boolean(slotState.clarity),
        masks: (slotState.masks || []).map((m) => ({ ...m }))
      };
      cacheKeyRotated = '';
      cacheKeyClarity = '';

      titleEl.textContent = `Edit: ${label}`;
      overlay.classList.remove('hidden');
      document.body.style.overflow = 'hidden';

      requestAnimationFrame(() => {
        updateToolbarUI();
        renderEditorCanvas();
      });
    });
  }

  return { open };
}
