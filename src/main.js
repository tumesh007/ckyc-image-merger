import './styles.css';
import { createImageEditor } from './editor.js';
import {
  compressUnderLimit,
  mergeEditedCanvases,
  renderSlotCanvas
} from './imagePipeline.js';
import {
  captureImageCanvas,
  isNative,
  isShareSupported,
  saveMergedJpg,
  shareMergedJpg
} from './platform.js';

const SLOT_META = {
  photoSig: { label: 'Photo & Signature' },
  idProof: { label: 'ID Proof / OVD' }
};

const state = {
  custId: '',
  layout: 'vertical', // 'vertical' | 'side-by-side'
  slots: {
    photoSig: null,
    idProof: null
  },
  merged: null, // { blob, url, width, height, quality, scale }
  lastSaved: null // { filename, displayPath, uri }
};

const dom = {
  platformBadge: document.getElementById('platformBadge'),
  custIdInput: document.getElementById('custIdInput'),
  clearCustIdBtn: document.getElementById('clearCustIdBtn'),
  custIdValidation: document.getElementById('custIdValidation'),
  custIdFilenameHint: document.getElementById('custIdFilenameHint'),
  targetFilenameCode: document.getElementById('targetFilenameCode'),

  webCameraInput: document.getElementById('webCameraInput'),
  webGalleryInput: document.getElementById('webGalleryInput'),

  layoutVerticalBtn: document.getElementById('layoutVerticalBtn'),
  layoutSideBtn: document.getElementById('layoutSideBtn'),
  mergeBtn: document.getElementById('mergeBtn'),
  resetAllBtnTop: document.getElementById('resetAllBtnTop'),
  mergeStatusHint: document.getElementById('mergeStatusHint'),

  outputSection: document.getElementById('outputSection'),
  outputFilenameText: document.getElementById('outputFilenameText'),
  sizeBadge: document.getElementById('sizeBadge'),
  outputDimensions: document.getElementById('outputDimensions'),
  outputCompressionInfo: document.getElementById('outputCompressionInfo'),
  outputPathHint: document.getElementById('outputPathHint'),
  mergedPreviewImg: document.getElementById('mergedPreviewImg'),

  saveBtn: document.getElementById('saveBtn'),
  shareBtn: document.getElementById('shareBtn'),
  resetNextBtn: document.getElementById('resetNextBtn'),

  postSaveBanner: document.getElementById('postSaveBanner'),
  postSaveTitle: document.getElementById('postSaveTitle'),
  postSaveSub: document.getElementById('postSaveSub'),
  postSaveShareBtn: document.getElementById('postSaveShareBtn'),
  postSaveNextBtn: document.getElementById('postSaveNextBtn'),

  toast: document.getElementById('toast'),
  toastText: document.getElementById('toastText'),
  toastActionBtn: document.getElementById('toastActionBtn')
};

const editor = createImageEditor();
const shareAvailable = isShareSupported();
let toastTimer = null;
let pendingCaptureSlot = null;

function sanitizeCustId(raw) {
  return String(raw || '')
    .replace(/\s+/g, '')
    .replace(/[/\\:*?"<>|]/g, '')
    .trim();
}

function isCustIdValid(id = state.custId) {
  return id.length > 0 && /^[A-Za-z0-9_-]+$/.test(id);
}

function getDefaultFilename() {
  return `${state.custId}_CKYC.jpg`;
}

function showToast(message, variant = 'default', actionLabel = null, onAction = null) {
  if (toastTimer) {
    clearTimeout(toastTimer);
    toastTimer = null;
  }

  dom.toastText.textContent = message;
  dom.toast.className = `toast ${variant !== 'default' ? variant : ''}`;

  if (actionLabel && typeof onAction === 'function') {
    dom.toastActionBtn.textContent = actionLabel;
    dom.toastActionBtn.classList.remove('hidden');
    dom.toastActionBtn.onclick = () => {
      hideToast();
      onAction();
    };
  } else {
    dom.toastActionBtn.classList.add('hidden');
    dom.toastActionBtn.onclick = null;
  }

  dom.toast.classList.remove('hidden');
  toastTimer = setTimeout(hideToast, actionLabel ? 8000 : 3800);
}

function hideToast() {
  dom.toast.classList.add('hidden');
  if (toastTimer) {
    clearTimeout(toastTimer);
    toastTimer = null;
  }
}

function updateCustIdUI() {
  const raw = dom.custIdInput.value;
  const cleaned = sanitizeCustId(raw);
  if (raw !== cleaned) {
    dom.custIdInput.value = cleaned;
  }

  if (state.custId !== cleaned) {
    state.custId = cleaned;
    // Cust ID changed: clear any previous saved file reference
    state.lastSaved = null;
    dom.postSaveBanner.classList.add('hidden');
    dom.outputPathHint.classList.add('hidden');
  }

  const hasText = cleaned.length > 0;
  const valid = isCustIdValid(cleaned);

  dom.clearCustIdBtn.classList.toggle('hidden', !hasText);
  dom.custIdInput.classList.toggle('invalid', !valid);

  if (!hasText) {
    dom.custIdValidation.textContent =
      'Enter Customer ID (CIF) to enable Merge, Save & Share.';
    dom.custIdValidation.classList.remove('hidden');
    dom.custIdFilenameHint.classList.add('hidden');
  } else if (!valid) {
    dom.custIdValidation.textContent =
      'Customer ID must be alphanumeric (letters, numbers, - or _).';
    dom.custIdValidation.classList.remove('hidden');
    dom.custIdFilenameHint.classList.add('hidden');
  } else {
    dom.custIdValidation.classList.add('hidden');
    dom.targetFilenameCode.textContent = getDefaultFilename();
    dom.custIdFilenameHint.classList.remove('hidden');
  }

  if (state.merged) {
    dom.outputFilenameText.textContent = state.lastSaved
      ? state.lastSaved.filename
      : valid
        ? getDefaultFilename()
        : '(Cust ID required)';
  }

  updateActionStates();
}

function isCropped(cropRect) {
  return (
    cropRect.x > 0.005 ||
    cropRect.y > 0.005 ||
    cropRect.w < 0.995 ||
    cropRect.h < 0.995
  );
}

function renderSlotCard(slotKey) {
  const slot = state.slots[slotKey];
  const statusEl = document.getElementById(`status-${slotKey}`);
  const previewBox = document.getElementById(`previewBox-${slotKey}`);
  const placeholder = previewBox.querySelector('.empty-placeholder');
  const thumbImg = document.getElementById(`thumb-${slotKey}`);
  const chipsEl = document.getElementById(`chips-${slotKey}`);
  const editBtn = document.getElementById(`editBtn-${slotKey}`);

  if (!slot || !slot.editedCanvas) {
    statusEl.textContent = 'Pending';
    statusEl.className = 'pill pill-empty';
    previewBox.classList.remove('filled');
    previewBox.classList.add('empty');
    placeholder.classList.remove('hidden');
    thumbImg.classList.add('hidden');
    thumbImg.removeAttribute('src');
    chipsEl.classList.add('hidden');
    chipsEl.innerHTML = '';
    editBtn.classList.add('hidden');
    return;
  }

  const ew = slot.editedCanvas.width;
  const eh = slot.editedCanvas.height;
  statusEl.textContent = `Ready · ${ew}×${eh}`;
  statusEl.className = 'pill pill-ready';

  previewBox.classList.remove('empty');
  previewBox.classList.add('filled');
  placeholder.classList.add('hidden');

  thumbImg.src = slot.thumbDataUrl;
  thumbImg.classList.remove('hidden');
  editBtn.classList.remove('hidden');

  const chips = [];
  if (slot.rotation !== 0) chips.push(`Rotated ${slot.rotation}°`);
  if (isCropped(slot.cropRect)) chips.push('Cropped');
  if (slot.clarity) chips.push('Clarity ON');
  if (slot.masks.length > 0) {
    chips.push({ text: `${slot.masks.length} Aadhaar Mask${slot.masks.length > 1 ? 's' : ''}`, isMask: true });
  }

  if (chips.length > 0) {
    chipsEl.innerHTML = '';
    for (const item of chips) {
      const span = document.createElement('span');
      if (typeof item === 'string') {
        span.className = 'edit-chip';
        span.textContent = item;
      } else {
        span.className = 'edit-chip mask';
        span.textContent = item.text;
      }
      chipsEl.appendChild(span);
    }
    chipsEl.classList.remove('hidden');
  } else {
    chipsEl.classList.add('hidden');
    chipsEl.innerHTML = '';
  }
}

function clearMergedOutput() {
  if (state.merged && state.merged.url) {
    URL.revokeObjectURL(state.merged.url);
  }
  state.merged = null;
  state.lastSaved = null;
  dom.mergedPreviewImg.removeAttribute('src');
  dom.outputSection.classList.add('hidden');
  dom.postSaveBanner.classList.add('hidden');
  dom.outputPathHint.classList.add('hidden');
  updateActionStates();
}

function updateActionStates() {
  const validId = isCustIdValid();
  const bothReady = Boolean(state.slots.photoSig && state.slots.idProof);
  const hasMerged = Boolean(state.merged);

  dom.mergeBtn.disabled = !(validId && bothReady);

  if (!validId) {
    dom.mergeStatusHint.textContent =
      'Enter Customer ID (CIF) above to unlock Merge, Save, and Share.';
  } else if (!bothReady) {
    dom.mergeStatusHint.textContent =
      'Capture both Photo & Signature and ID Proof / OVD to merge.';
  } else {
    dom.mergeStatusHint.textContent =
      'Ready to merge cleanly on white canvas (< 490 KB JPG).';
  }

  dom.saveBtn.disabled = !(validId && hasMerged);
  dom.shareBtn.disabled = !(validId && hasMerged);

  // Cleanly hide Share button on web browsers that lack file Web Share API
  dom.shareBtn.classList.toggle('hidden', !shareAvailable);
  dom.postSaveShareBtn.classList.toggle('hidden', !shareAvailable || !validId || !hasMerged);
}

async function handleCapture(slotKey, sourceMode) {
  if (pendingCaptureSlot) return;
  pendingCaptureSlot = slotKey;
  try {
    const rawCanvas = await captureImageCanvas(sourceMode, {
      cameraInput: dom.webCameraInput,
      galleryInput: dom.webGalleryInput
    });
    if (!rawCanvas) return;

    const initialSlot = {
      rawCanvas,
      rotation: 0,
      cropRect: { x: 0, y: 0, w: 1, h: 1 },
      clarity: false,
      masks: []
    };

    const edited = await editor.open(initialSlot, SLOT_META[slotKey].label, 'crop');
    if (!edited) return;

    commitEditedSlot(slotKey, edited);
  } catch (err) {
    showToast(err?.message || 'Unable to capture image.', 'error');
  } finally {
    pendingCaptureSlot = null;
  }
}

async function handleReEdit(slotKey) {
  const current = state.slots[slotKey];
  if (!current) return;
  const edited = await editor.open(current, SLOT_META[slotKey].label, 'crop');
  if (!edited) return;
  commitEditedSlot(slotKey, edited);
}

function commitEditedSlot(slotKey, edited) {
  const editedCanvas = renderSlotCanvas(edited);
  const thumbDataUrl = editedCanvas.toDataURL('image/jpeg', 0.82);
  state.slots[slotKey] = {
    ...edited,
    editedCanvas,
    thumbDataUrl
  };

  renderSlotCard(slotKey);
  clearMergedOutput();
  updateActionStates();
}

async function runMergeAndCompress() {
  if (!isCustIdValid()) {
    updateCustIdUI();
    dom.custIdInput.focus();
    showToast('Please enter Cust ID (CIF) first.', 'error');
    return;
  }
  if (!state.slots.photoSig || !state.slots.idProof) {
    showToast('Please capture both documents before merging.', 'error');
    return;
  }

  dom.mergeBtn.disabled = true;
  const prevText = dom.mergeBtn.textContent;
  dom.mergeBtn.textContent = 'Merging & Compressing (< 490 KB)...';

  try {
    const mergedCanvas = mergeEditedCanvases(
      state.slots.photoSig.editedCanvas,
      state.slots.idProof.editedCanvas,
      state.layout
    );

    const compressed = await compressUnderLimit(mergedCanvas);
    const previewUrl = URL.createObjectURL(compressed.blob);

    clearMergedOutput();
    state.merged = {
      ...compressed,
      url: previewUrl
    };

    const sizeKiB = compressed.blob.size / 1024;
    const sizeKB = compressed.blob.size / 1000;
    dom.mergedPreviewImg.src = previewUrl;
    dom.outputDimensions.textContent = `${compressed.width} × ${compressed.height} px`;
    dom.outputCompressionInfo.textContent =
      compressed.scale < 1
        ? `JPEG Q=${compressed.quality} · ${Math.round(compressed.scale * 100)}% scale`
        : `JPEG Q=${compressed.quality}`;

    dom.sizeBadge.textContent = `${sizeKiB.toFixed(1)} KB · < 500 KB ✓`;
    dom.sizeBadge.className = sizeKB <= 500 ? 'pill pill-success' : 'pill pill-empty';

    dom.outputFilenameText.textContent = getDefaultFilename();
    dom.outputSection.classList.remove('hidden');
    updateActionStates();

    dom.outputSection.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (err) {
    showToast(err?.message || 'Failed to merge images.', 'error');
  } finally {
    dom.mergeBtn.textContent = prevText;
    updateActionStates();
  }
}

async function handleSave() {
  if (!isCustIdValid() || !state.merged) return;

  dom.saveBtn.disabled = true;
  try {
    const result = await saveMergedJpg(state.merged.blob, state.custId);
    state.lastSaved = result;

    dom.outputFilenameText.textContent = result.filename;
    dom.outputPathHint.textContent = result.displayPath;
    dom.outputPathHint.classList.remove('hidden');

    dom.postSaveTitle.textContent = `Saved ${result.filename}`;
    dom.postSaveSub.textContent = isNative()
      ? `Stored in ${result.displayPath}. Ready for next customer?`
      : 'Downloaded to your device. Ready for next customer?';
    dom.postSaveBanner.classList.remove('hidden');

    showToast(
      `Saved ${result.filename}`,
      'success',
      'Next Customer →',
      resetForNextCustomer
    );
    updateActionStates();
  } catch (err) {
    showToast(err?.message || 'Unable to save JPG.', 'error');
  } finally {
    updateActionStates();
  }
}

async function handleShare() {
  if (!isCustIdValid() || !state.merged) return;
  const filename = state.lastSaved ? state.lastSaved.filename : getDefaultFilename();
  const savedUri = state.lastSaved ? state.lastSaved.uri : null;

  try {
    await shareMergedJpg(state.merged.blob, filename, savedUri);
  } catch (err) {
    showToast(err?.message || 'Unable to share JPG.', 'error');
  }
}

function resetForNextCustomer() {
  clearMergedOutput();
  state.slots.photoSig = null;
  state.slots.idProof = null;
  renderSlotCard('photoSig');
  renderSlotCard('idProof');

  dom.custIdInput.value = '';
  state.custId = '';
  updateCustIdUI();
  hideToast();

  window.scrollTo({ top: 0, behavior: 'smooth' });
  dom.custIdInput.focus();
  showToast('Cleared all images & Cust ID for next customer.');
}

function initEventListeners() {
  dom.custIdInput.addEventListener('input', updateCustIdUI);
  dom.custIdInput.addEventListener('blur', updateCustIdUI);
  dom.clearCustIdBtn.addEventListener('click', () => {
    dom.custIdInput.value = '';
    updateCustIdUI();
    dom.custIdInput.focus();
  });

  document.querySelectorAll('.capture-cam-btn').forEach((btn) => {
    btn.addEventListener('click', () => handleCapture(btn.dataset.slot, 'camera'));
  });

  document.querySelectorAll('.capture-gallery-btn').forEach((btn) => {
    btn.addEventListener('click', () => handleCapture(btn.dataset.slot, 'gallery'));
  });

  document.querySelectorAll('.edit-slot-btn').forEach((btn) => {
    btn.addEventListener('click', () => handleReEdit(btn.dataset.slot));
  });

  ['photoSig', 'idProof'].forEach((slotKey) => {
    const previewBox = document.getElementById(`previewBox-${slotKey}`);
    previewBox.addEventListener('click', () => {
      if (state.slots[slotKey]) {
        handleReEdit(slotKey);
      }
    });
  });

  const setLayout = (nextLayout) => {
    if (state.layout === nextLayout) return;
    state.layout = nextLayout;
    dom.layoutVerticalBtn.classList.toggle('active', nextLayout === 'vertical');
    dom.layoutSideBtn.classList.toggle('active', nextLayout === 'side-by-side');
    if (state.merged && isCustIdValid() && state.slots.photoSig && state.slots.idProof) {
      runMergeAndCompress();
    }
  };

  dom.layoutVerticalBtn.addEventListener('click', () => setLayout('vertical'));
  dom.layoutSideBtn.addEventListener('click', () => setLayout('side-by-side'));

  dom.mergeBtn.addEventListener('click', runMergeAndCompress);
  dom.saveBtn.addEventListener('click', handleSave);
  dom.shareBtn.addEventListener('click', handleShare);
  dom.postSaveShareBtn.addEventListener('click', handleShare);
  dom.resetAllBtnTop.addEventListener('click', resetForNextCustomer);
  dom.resetNextBtn.addEventListener('click', resetForNextCustomer);
  dom.postSaveNextBtn.addEventListener('click', resetForNextCustomer);
}

function registerWebPwaServiceWorker() {
  if (!isNative() && 'serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {
        // Non-fatal in dev or unsupported contexts
      });
    });
  }
}

function bootstrap() {
  dom.platformBadge.textContent = isNative() ? 'Android App' : 'Web PWA';
  initEventListeners();
  updateCustIdUI();
  renderSlotCard('photoSig');
  renderSlotCard('idProof');
  registerWebPwaServiceWorker();
}

bootstrap();
