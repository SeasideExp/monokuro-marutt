/**
 * モノクロまるっ - UI コントローラ & アプリケーション状態管理
 */
(function () {
  'use strict';

  const Processor = window.MonokuroProcessor;
  const Filename = window.MonokuroFilename;
  const Zip = window.MonokuroZip;

  const PREVIEW_MAX_DIM = 1600;
  const MAX_MASK_HISTORY = 15;
  const SUPPORTED_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
  const SUPPORTED_EXT_RE = /\.(jpe?g|png|webp)$/i;

  // ===== アプリ状態 =====
  const state = {
    items: [], // Array<ImageItem>
    activeId: null,
    nextId: 1,
    pasteCounter: 1,

    // 補正パラメータ（現在表示中の値）
    grayscale: true,
    screenStrength: 0,
    whiteThreshold: 250,
    shadowLift: 0,
    autoPercentile: 3.0,

    // エアブラシ詳細補正（ツール設定）
    brushMode: 'erase', // 'erase' (消し込み) | 'restore' (復元)
    brushSize: 120,     // プレビュー座標基準の直径 px (10〜200)
    brushHardness: 20,  // 硬さ 0〜100%
    brushOpacity: 25,   // 強さ・流量 5〜100%
    showMaskOverlay: false,
    altKeyDown: false,
    isBrushPainting: false,
    lastCursorClient: null,

    // バッチ処理モード: 'per-image-auto' | 'apply-current'
    batchMode: 'per-image-auto',

    // プレビュー状態
    viewMode: 'split', // 'split' | 'after' | 'before'
    showHighlight: true,
    splitPercent: 50,

    // 出力・命名設定
    outputFormat: 'png', // 'png' (デフォルト) | 'original' | 'jpeg'
    jpegQuality: 92,
    prefix: '',
    suffix: '',
    includeTimestamp: false,
    timestampPosition: 'end', // 'end' | 'start'
    useSeparator: true,

    // 状態フラグ
    isExporting: false,
    dragDepth: 0,
    darkMode: false,
    activeDrawerTab: null, // null | 'export'

    // 傾き補正 UI 状態
    tiltRange30: false, // false: ±15° / true: ±30°
    isTiltPanelOpen: false,
    isTiltDragging: false,
  };

  let tiltPointerDragging = false;
  let tiltSettleTimer = null;
  let screenAllowOver200 = false;
  let shadowAllowOver100 = false;

  function cancelPendingTiltDrag() {
    if (tiltSettleTimer) {
      clearTimeout(tiltSettleTimer);
      tiltSettleTimer = null;
    }
    tiltPointerDragging = false;
    state.isTiltDragging = false;
  }

  function resetSliderStoppers() {
    screenAllowOver200 = false;
    shadowAllowOver100 = false;
  }

  // ===== DOM 参照 =====
  const els = {
    globalDropOverlay: document.getElementById('globalDropOverlay'),
    workspace: document.getElementById('workspace'),
    stageColumn: document.getElementById('stageColumn'),
    fileInput: document.getElementById('fileInput'),
    sidebarDropZone: document.getElementById('sidebarDropZone'),
    selectFilesBtn: document.getElementById('selectFilesBtn'),
    loadSampleBtn: document.getElementById('loadSampleBtn'),
    editorArea: document.getElementById('editorArea'),
    clearAllBtn: document.getElementById('clearAllBtn'),

    activeFilename: document.getElementById('activeFilename'),
    activeDimensions: document.getElementById('activeDimensions'),
    autoStatusBadge: document.getElementById('autoStatusBadge'),
    highlightToggle: document.getElementById('highlightToggle'),
    clippedRatioBadge: document.getElementById('clippedRatioBadge'),
    afterTagHighlightDot: document.getElementById('afterTagHighlightDot'),

    compareStage: document.getElementById('compareStage'),
    stageEmptyState: document.getElementById('stageEmptyState'),
    stageSelectFilesBtn: document.getElementById('stageSelectFilesBtn'),
    stageLoadSampleBtn: document.getElementById('stageLoadSampleBtn'),
    stageOpenHelpBtn: document.getElementById('stageOpenHelpBtn'),
    canvasFrame: document.getElementById('canvasFrame'),
    beforeCanvas: document.getElementById('beforeCanvas'),
    afterClipLayer: document.getElementById('afterClipLayer'),
    afterCanvas: document.getElementById('afterCanvas'),
    tiltCropOverlay: document.getElementById('tiltCropOverlay'),
    tagBefore: document.getElementById('tagBefore'),
    tagAfter: document.getElementById('tagAfter'),
    brushCursor: document.getElementById('brushCursor'),
    splitDivider: document.getElementById('splitDivider'),

    tiltPanel: document.getElementById('tiltPanel'),
    tiltSummaryBadge: document.getElementById('tiltSummaryBadge'),
    tiltOutputSizePill: document.getElementById('tiltOutputSizePill'),
    tiltSlider: document.getElementById('tiltSlider'),
    tiltMinLabel: document.getElementById('tiltMinLabel'),
    tiltMaxLabel: document.getElementById('tiltMaxLabel'),
    tiltDecBtn: document.getElementById('tiltDecBtn'),
    tiltIncBtn: document.getElementById('tiltIncBtn'),
    tiltAngleResetBtn: document.getElementById('tiltAngleResetBtn'),
    tiltRange30Toggle: document.getElementById('tiltRange30Toggle'),
    tiltLimitNote: document.getElementById('tiltLimitNote'),

    queueCountLabel: document.getElementById('queueCountLabel'),
    queueList: document.getElementById('queueList'),

    batchModeRow: document.getElementById('batchModeRow'),
    batchModeHint: document.getElementById('batchModeHint'),
    reAutoBtn: document.getElementById('reAutoBtn'),
    resetAllSettingsBtn: document.getElementById('resetAllSettingsBtn'),
    grayscaleToggle: document.getElementById('grayscaleToggle'),
    curveCanvas: document.getElementById('curveCanvas'),
    curveMeta: document.getElementById('curveMeta'),

    blackCrushCard: document.getElementById('blackCrushCard'),
    crushBadge: document.getElementById('crushBadge'),
    crushTitle: document.getElementById('crushTitle'),
    crushDetail: document.getElementById('crushDetail'),
    crushHistCanvas: document.getElementById('crushHistCanvas'),
    crushDarkRatio: document.getElementById('crushDarkRatio'),
    crushSpikeRatio: document.getElementById('crushSpikeRatio'),
    crushMedianLuma: document.getElementById('crushMedianLuma'),

    screenSlider: document.getElementById('screenSlider'),
    screenValue: document.getElementById('screenValue'),
    screenPValue: document.getElementById('screenPValue'),
    whiteThresholdSlider: document.getElementById('whiteThresholdSlider'),
    whiteThresholdValue: document.getElementById('whiteThresholdValue'),
    shadowLiftSlider: document.getElementById('shadowLiftSlider'),
    shadowLiftValue: document.getElementById('shadowLiftValue'),

    splitLayerToggle: document.getElementById('splitLayerToggle'),
    splitLayerControls: document.getElementById('splitLayerControls'),
    splitRatioSlider: document.getElementById('splitRatioSlider'),
    splitRatioValue: document.getElementById('splitRatioValue'),
    splitBreakdown: document.getElementById('splitBreakdown'),
    brushSizeSlider: document.getElementById('brushSizeSlider'),
    brushSizeValue: document.getElementById('brushSizeValue'),
    brushHardnessSlider: document.getElementById('brushHardnessSlider'),
    brushHardnessValue: document.getElementById('brushHardnessValue'),
    brushOpacitySlider: document.getElementById('brushOpacitySlider'),
    brushOpacityValue: document.getElementById('brushOpacityValue'),
    maskOverlayRow: document.getElementById('maskOverlayRow'),
    maskOverlayToggle: document.getElementById('maskOverlayToggle'),
    maskUndoBtn: document.getElementById('maskUndoBtn'),
    maskRedoBtn: document.getElementById('maskRedoBtn'),
    maskResetBtn: document.getElementById('maskResetBtn'),

    autoPercentileSlider: document.getElementById('autoPercentileSlider'),
    autoPercentileValue: document.getElementById('autoPercentileValue'),

    outputFormatBadge: document.getElementById('outputFormatBadge'),
    jpegQualityBlock: document.getElementById('jpegQualityBlock'),
    jpegQualitySlider: document.getElementById('jpegQualitySlider'),
    jpegQualityValue: document.getElementById('jpegQualityValue'),

    prefixInput: document.getElementById('prefixInput'),
    suffixInput: document.getElementById('suffixInput'),
    forbiddenWarning: document.getElementById('forbiddenWarning'),
    timestampToggle: document.getElementById('timestampToggle'),
    timestampPositionRow: document.getElementById('timestampPositionRow'),
    separatorToggle: document.getElementById('separatorToggle'),

    previewSourceName: document.getElementById('previewSourceName'),
    previewOutputName: document.getElementById('previewOutputName'),
    fallbackBadge: document.getElementById('fallbackBadge'),

    exportProgress: document.getElementById('exportProgress'),
    exportProgressBar: document.getElementById('exportProgressBar'),
    exportProgressText: document.getElementById('exportProgressText'),
    downloadBtn: document.getElementById('downloadBtn'),
    downloadSingleBtn: document.getElementById('downloadSingleBtn'),
    headerSaveBtn: document.getElementById('headerSaveBtn'),

    exportDrawer: document.getElementById('exportDrawer'),
    exportDrawerBody: document.getElementById('exportDrawerBody'),
    exportDrawerTab: document.getElementById('exportDrawerTab'),
    closeExportDrawerBtn: document.getElementById('closeExportDrawerBtn'),
    darkModeToggle: document.getElementById('darkModeToggle'),

    aboutBtn: document.getElementById('aboutBtn'),
    aboutDialog: document.getElementById('aboutDialog'),
    closeAboutBtn: document.getElementById('closeAboutBtn'),
    helpBtn: document.getElementById('helpBtn'),
    helpDialog: document.getElementById('helpDialog'),
    closeHelpBtn: document.getElementById('closeHelpBtn'),
    splitLayerHelpBtn: document.getElementById('splitLayerHelpBtn'),
    splitLayerHelpDialog: document.getElementById('splitLayerHelpDialog'),
    closeSplitLayerHelpBtn: document.getElementById('closeSplitLayerHelpBtn'),
    resetAllDialog: document.getElementById('resetAllDialog'),
    closeResetAllBtn: document.getElementById('closeResetAllBtn'),
    cancelResetAllBtn: document.getElementById('cancelResetAllBtn'),
    confirmResetAllBtn: document.getElementById('confirmResetAllBtn'),
    toastContainer: document.getElementById('toastContainer'),
  };

  const beforeCtx = els.beforeCanvas.getContext('2d');
  const afterCtx = els.afterCanvas.getContext('2d');
  let afterImageData = null;

  // ===== ユーティリティ =====
  function showToast(message, isError = false) {
    const el = document.createElement('div');
    el.className = `toast${isError ? ' toast-error' : ''}`;
    el.textContent = message;
    els.toastContainer.appendChild(el);
    requestAnimationFrame(() => el.classList.add('is-visible'));
    setTimeout(() => {
      el.classList.remove('is-visible');
      setTimeout(() => el.remove(), 220);
    }, 3200);
  }

  function getActiveItem() {
    return state.items.find((it) => it.id === state.activeId) || null;
  }

  function isAnyModalOpen() {
    return Boolean(
      (els.helpDialog && els.helpDialog.open) ||
        (els.aboutDialog && els.aboutDialog.open) ||
        (els.splitLayerHelpDialog && els.splitLayerHelpDialog.open) ||
        (els.resetAllDialog && els.resetAllDialog.open)
    );
  }

  function isTextInputFocused() {
    const el = document.activeElement;
    if (!el) return false;
    if (el.isContentEditable) return true;
    const tag = el.tagName;
    if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (tag === 'INPUT') {
      const type = (el.type || 'text').toLowerCase();
      return type !== 'checkbox' && type !== 'radio' && type !== 'range' && type !== 'button';
    }
    return false;
  }

  function isSupportedImageFile(file) {
    if (!file) return false;
    if (file.type) {
      return SUPPORTED_TYPES.has(file.type.toLowerCase());
    }
    return SUPPORTED_EXT_RE.test(file.name || '');
  }

  function releasePreviewCanvases() {
    els.beforeCanvas.width = 0;
    els.beforeCanvas.height = 0;
    els.afterCanvas.width = 0;
    els.afterCanvas.height = 0;
    afterImageData = null;
  }

  function triggerBlobDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  function formatStrengthPct(val) {
    const rounded = Math.round(val * 10) / 10;
    return Number.isInteger(rounded) ? `${rounded}%` : `${rounded.toFixed(1)}%`;
  }

  function formatTiltDeg(deg) {
    const rounded = Math.round((Number(deg) || 0) * 10) / 10;
    if (Math.abs(rounded) < 0.05) return '0.0°';
    return `${rounded > 0 ? '+' : ''}${rounded.toFixed(1)}°`;
  }

  function getTiltBoundsForItem(item) {
    const requestedMax = state.tiltRange30 ? 30 : 15;
    if (!item) {
      return { maxAngleDeg: requestedMax, isRestricted: false, minShortPx: 100 };
    }
    return Processor.computeMaxSafeTiltAngle(
      item.origWidth,
      item.origHeight,
      requestedMax,
      item.tiltCropMode || 'keep-aspect'
    );
  }

  function getPreviewCropGeom(item) {
    return Processor.computeTiltCropGeometry(
      item.prevWidth,
      item.prevHeight,
      item.tiltAngle || 0,
      item.tiltCropMode || 'keep-aspect'
    );
  }

  function getItemCropMask(item) {
    if (!item) return null;
    const geom = getPreviewCropGeom(item);
    if (!geom.isRotated) {
      item._cropMask = null;
      item._cropMaskKey = null;
      return null;
    }
    const key = `${geom.angleDeg.toFixed(2)}:${geom.cropMode}`;
    if (item._cropMask && item._cropMaskKey === key) {
      return item._cropMask;
    }
    item._cropMask = Processor.buildTiltCropMask(item.prevWidth, item.prevHeight, geom);
    item._cropMaskKey = key;
    return item._cropMask;
  }

  /**
   * 傾き角度・トリミング方式・ドラッグ状態（案A）に合わせて比較ステージの表示サイズと回転を更新する
   */
  function applyStageTiltLayout() {
    const item = getActiveItem();
    if (!item) {
      els.canvasFrame.classList.remove('is-tilt-dragging');
      els.tiltCropOverlay.hidden = true;
      return;
    }

    const stageStyle = getComputedStyle(els.compareStage);
    const padX = (parseFloat(stageStyle.paddingLeft) || 16) + (parseFloat(stageStyle.paddingRight) || 16);
    const padY = (parseFloat(stageStyle.paddingTop) || 16) + (parseFloat(stageStyle.paddingBottom) || 16);
    const borderY =
      (parseFloat(stageStyle.borderTopWidth) || 0) + (parseFloat(stageStyle.borderBottomWidth) || 0);
    const availW = Math.max(120, els.compareStage.clientWidth - padX);
    const availH = Math.max(120, Math.floor(window.innerHeight * 0.7) - padY - borderY);

    const geom = getPreviewCropGeom(item);
    const prevW = item.prevWidth;
    const prevH = item.prevHeight;
    const restScale = Math.min(availW / geom.cropW, availH / geom.cropH, Math.max(1, prevW / geom.cropW));

    let dispScale = restScale;
    if (state.isTiltDragging) {
      const alpha = Math.abs(geom.angleRad);
      const rotBBoxW = prevW * Math.cos(alpha) + prevH * Math.sin(alpha);
      const rotBBoxH = prevW * Math.sin(alpha) + prevH * Math.cos(alpha);
      const fitRotScale = Math.min((availW * 0.94) / rotBBoxW, (availH * 0.94) / rotBBoxH);
      dispScale = Math.min(restScale * 0.94, fitRotScale);
    }

    const frameW = Math.max(1, geom.cropW * dispScale);
    const frameH = Math.max(1, geom.cropH * dispScale);

    els.canvasFrame.style.width = `${frameW.toFixed(2)}px`;
    els.canvasFrame.style.height = `${frameH.toFixed(2)}px`;
    els.canvasFrame.style.setProperty('--canvas-scale-x', `${((prevW / geom.cropW) * 100).toFixed(4)}%`);
    els.canvasFrame.style.setProperty('--canvas-scale-y', `${((prevH / geom.cropH) * 100).toFixed(4)}%`);
    els.canvasFrame.style.setProperty('--tilt-deg', `${geom.angleDeg.toFixed(2)}deg`);
    els.canvasFrame.classList.toggle('is-tilt-dragging', state.isTiltDragging);
    els.tiltCropOverlay.hidden = !state.isTiltPanelOpen;
  }

  // ===== マスク管理ヘルパー =====
  function ensureItemMask(item) {
    if (!item) return null;
    if (!item.maskCanvas) {
      const canvas = document.createElement('canvas');
      canvas.width = item.prevWidth;
      canvas.height = item.prevHeight;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, item.prevWidth, item.prevHeight);
      item.maskCanvas = canvas;
    }
    if (!item.maskBuffer) {
      item.maskBuffer = new Uint8Array(item.prevWidth * item.prevHeight);
      item.maskBuffer.fill(255);
    }
    return item.maskCanvas;
  }

  function releaseItemResources(item) {
    if (!item) return;
    if (item.objectUrl) {
      URL.revokeObjectURL(item.objectUrl);
    }
    if (item.maskCanvas) {
      item.maskCanvas.width = 0;
      item.maskCanvas.height = 0;
      item.maskCanvas = null;
    }
    item.maskBuffer = null;
    item.maskHistory = [];
    item.maskRedoStack = [];
    item._cropMask = null;
    item._cropMaskKey = null;
  }

  function isMaskEdited(item) {
    if (!item || !item.maskBuffer) return false;
    const buf = item.maskBuffer;
    for (let i = 0; i < buf.length; i++) {
      if (buf[i] < 255) return true;
    }
    return false;
  }

  function writeMaskBufferToCanvas(item, buffer) {
    ensureItemMask(item);
    const ctx = item.maskCanvas.getContext('2d', { willReadFrequently: true });
    const imgData = ctx.createImageData(item.prevWidth, item.prevHeight);
    const d = imgData.data;
    for (let i = 0, j = 0; i < buffer.length; i++, j += 4) {
      const v = buffer[i];
      d[j] = v;
      d[j + 1] = v;
      d[j + 2] = v;
      d[j + 3] = 255;
    }
    ctx.putImageData(imgData, 0, 0);
    item.maskBuffer = buffer;
  }

  function pushMaskHistory(item) {
    ensureItemMask(item);
    item.maskHistory.push(new Uint8Array(item.maskBuffer));
    if (item.maskHistory.length > MAX_MASK_HISTORY) {
      item.maskHistory.shift();
    }
    item.maskRedoStack = [];
  }

  function undoMask() {
    if (state.isExporting || state.isBrushPainting) return;
    const item = getActiveItem();
    if (!item || !item.splitLayerEnabled || item.maskHistory.length === 0) return;
    ensureItemMask(item);
    item.maskRedoStack.push(new Uint8Array(item.maskBuffer));
    const prev = item.maskHistory.pop();
    writeMaskBufferToCanvas(item, prev);
    syncControlDisplays();
    renderActivePreview();
    syncQueueItemStates();
  }

  function redoMask() {
    if (state.isExporting || state.isBrushPainting) return;
    const item = getActiveItem();
    if (!item || !item.splitLayerEnabled || item.maskRedoStack.length === 0) return;
    ensureItemMask(item);
    item.maskHistory.push(new Uint8Array(item.maskBuffer));
    if (item.maskHistory.length > MAX_MASK_HISTORY) {
      item.maskHistory.shift();
    }
    const next = item.maskRedoStack.pop();
    writeMaskBufferToCanvas(item, next);
    syncControlDisplays();
    renderActivePreview();
    syncQueueItemStates();
  }

  function resetMask() {
    if (state.isExporting || state.isBrushPainting) return;
    const item = getActiveItem();
    if (!item || !item.splitLayerEnabled || !isMaskEdited(item)) return;
    pushMaskHistory(item);
    const ctx = item.maskCanvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, item.prevWidth, item.prevHeight);
    item.maskBuffer.fill(255);
    syncControlDisplays();
    renderActivePreview();
    syncQueueItemStates();
    showToast('マスクをリセットしました（Ctrl+Z で元に戻せます）');
  }

  /**
   * File を HTMLImageElement として安全に読み込む（file:// 環境でも汚染されない）
   */
  function loadImageFromFile(file) {
    return new Promise((resolve, reject) => {
      const objectUrl = URL.createObjectURL(file);
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => resolve({ img, objectUrl });
      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        reject(new Error(`「${file.name}」の読み込みに失敗しました。`));
      };
      img.src = objectUrl;
    });
  }

  /**
   * 読み込んだ画像をプレビュー用に解析して ImageItem を生成する
   */
  async function createImageItem(file) {
    const { img, objectUrl } = await loadImageFromFile(file);
    const origWidth = img.naturalWidth;
    const origHeight = img.naturalHeight;

    // プレビュー用スケール計算（最大 1600px）
    const scale = Math.min(1, PREVIEW_MAX_DIM / Math.max(origWidth, origHeight));
    const prevWidth = Math.max(1, Math.round(origWidth * scale));
    const prevHeight = Math.max(1, Math.round(origHeight * scale));

    const offCanvas = document.createElement('canvas');
    offCanvas.width = prevWidth;
    offCanvas.height = prevHeight;
    const offCtx = offCanvas.getContext('2d', { willReadFrequently: true });
    // 透過PNGの alpha === 0 領域を正しく検出するため白塗りせず描画（白紙合成は analyzeImagePixels 内で実施）
    offCtx.clearRect(0, 0, prevWidth, prevHeight);
    offCtx.drawImage(img, 0, 0, prevWidth, prevHeight);

    const rawImageData = offCtx.getImageData(0, 0, prevWidth, prevHeight);
    const { grayBuffer, opaqueMask, compositedRGBA, histogram } = Processor.analyzeImagePixels(
      rawImageData.data,
      prevWidth * prevHeight
    );

    // サムネイル用 DataURL（キュー表示高速化）
    const thumbCanvas = document.createElement('canvas');
    const thumbScale = Math.min(1, 220 / Math.max(origWidth, origHeight));
    thumbCanvas.width = Math.max(1, Math.round(origWidth * thumbScale));
    thumbCanvas.height = Math.max(1, Math.round(origHeight * thumbScale));
    const thumbCtx = thumbCanvas.getContext('2d');
    thumbCtx.fillStyle = '#ffffff';
    thumbCtx.fillRect(0, 0, thumbCanvas.width, thumbCanvas.height);
    thumbCtx.drawImage(img, 0, 0, thumbCanvas.width, thumbCanvas.height);
    const thumbUrl = thumbCanvas.toDataURL('image/jpeg', 0.72);

    // メモリ解放
    offCanvas.width = 0;
    offCanvas.height = 0;
    thumbCanvas.width = 0;
    thumbCanvas.height = 0;

    // 自動補正を算出
    const autoResult = Processor.computeAutoCorrection(
      histogram,
      state.whiteThreshold,
      state.autoPercentile
    );

    const lowerName = (file.name || '').toLowerCase();
    const mimeType =
      file.type ||
      (lowerName.endsWith('.png')
        ? 'image/png'
        : lowerName.endsWith('.webp')
        ? 'image/webp'
        : 'image/jpeg');
    const itemId = state.nextId++;

    return {
      id: itemId,
      name: file.name || `image_${itemId}.png`,
      type: mimeType,
      file,
      img,
      objectUrl,
      thumbUrl,
      origWidth,
      origHeight,
      prevWidth,
      prevHeight,
      grayBuffer,
      opaqueMask,
      compositedRGBA,
      histogram,
      autoScreenStrength: autoResult.screenStrength,
      autoP: autoResult.p,
      // 個別の手動微調整値（null のときは自動補正値を使用）
      manualScreenStrength: null,
      // 詳細補正（2層分割＋エアブラシマスク：画像ごとに独立管理、デフォルトON）
      splitLayerEnabled: true,
      splitRatio: 50,
      maskCanvas: null,
      maskBuffer: null,
      maskHistory: [],
      maskRedoStack: [],
      // 傾き補正（画像ごとに独立管理・初期値0°）
      tiltAngle: 0,
      tiltCropMode: 'keep-aspect',
    };
  }

  /**
   * 複数ファイルの読み込みエントリポイント
   */
  async function ingestFiles(fileList) {
    if (state.isExporting) {
      showToast('書き出し処理の完了後に画像を追加してください', true);
      return;
    }
    const incoming = Array.from(fileList || []);
    if (incoming.length === 0) return;

    const validFiles = incoming.filter(isSupportedImageFile);
    const rejectedCount = incoming.length - validFiles.length;

    if (rejectedCount > 0) {
      showToast(`非対応形式のファイル (${rejectedCount}件) をスキップしました（対応: JPEG/PNG/WebP）`, true);
    }
    if (validFiles.length === 0) return;

    const newlyAdded = [];
    for (const file of validFiles) {
      try {
        const item = await createImageItem(file);
        state.items.push(item);
        newlyAdded.push(item);
      } catch (err) {
        showToast(err.message || '画像の読み込みに失敗しました。', true);
      }
    }

    if (newlyAdded.length === 0) return;

    if (!state.activeId || state.items.length === newlyAdded.length) {
      selectItem(newlyAdded[0].id);
    } else {
      selectItem(newlyAdded[newlyAdded.length - 1].id);
    }

    const usesSharedBatch = state.batchMode === 'apply-current' && state.items.length > 1;
    const applyLabel = usesSharedBatch ? '現在の共通設定を適用しました' : '初期補正を適用しました';
    if (newlyAdded.length === 1) {
      showToast(`「${newlyAdded[0].name}」を読み込み、${applyLabel}`);
    } else {
      showToast(`${newlyAdded.length}枚の画像を読み込み、${applyLabel}`);
    }
  }

  function setBatchMode(mode) {
    const nextMode = mode === 'apply-current' ? 'apply-current' : 'per-image-auto';
    state.batchMode = nextMode;
    document.querySelectorAll('[data-batch-mode]').forEach((b) => {
      const isSelected = b.getAttribute('data-batch-mode') === nextMode;
      b.classList.toggle('active', isSelected);
      b.setAttribute('aria-pressed', String(isSelected));
    });
    if (nextMode === 'per-image-auto') {
      els.batchModeHint.textContent = '各画像の明るさに合わせてスクリーン強度を初期算出します（標準）。';
    } else {
      els.batchModeHint.textContent = '現在スライダーに設定中の補正値をすべての画像に一括適用します。';
    }
  }

  /**
   * Before Canvas へ元画像を描画する
   * グレースケール化 ON 時は変換後と同じ Rec.709 基準の白黒、OFF 時はカラー（白紙合成済み）を表示
   */
  function renderBeforeCanvas(item) {
    if (!item) return;
    const w = item.prevWidth;
    const h = item.prevHeight;
    if (els.beforeCanvas.width !== w || els.beforeCanvas.height !== h) {
      els.beforeCanvas.width = w;
      els.beforeCanvas.height = h;
    }
    if (state.grayscale) {
      const imgData = beforeCtx.createImageData(w, h);
      const dst = imgData.data;
      const gray = item.grayBuffer;
      for (let i = 0, j = 0; i < gray.length; i++, j += 4) {
        const v = gray[i];
        dst[j] = v;
        dst[j + 1] = v;
        dst[j + 2] = v;
        dst[j + 3] = 255;
      }
      beforeCtx.putImageData(imgData, 0, 0);
    } else {
      const imgData = new ImageData(new Uint8ClampedArray(item.compositedRGBA), w, h);
      beforeCtx.putImageData(imgData, 0, 0);
    }
  }

  /**
   * 指定アイテムをアクティブ表示に切り替え
   */
  function selectItem(id) {
    cancelPendingTiltDrag();
    resetSliderStoppers();
    const item = state.items.find((it) => it.id === id);
    if (!item) {
      state.activeId = null;
      els.brushCursor.hidden = true;
      els.canvasFrame.classList.remove('is-brush-hover');
      releasePreviewCanvases();
      syncLayoutVisibility();
      syncControlDisplays();
      updateNamingPreview();
      drawToneCurve();
      updateBlackCrushDisplay(null);
      return;
    }

    state.activeId = item.id;

    // すでに ±15° 超の角度を持つ画像へ切り替えたときは自動的に ±30° 範囲を有効化
    if (Math.abs(item.tiltAngle || 0) > 15 && !state.tiltRange30) {
      state.tiltRange30 = true;
    }

    // スクリーン強度スライダーを反映（1枚以下または各画像ごとモード時は対象画像の値を使用）
    if (state.batchMode === 'per-image-auto' || state.items.length <= 1) {
      state.screenStrength =
        item.manualScreenStrength !== null ? item.manualScreenStrength : item.autoScreenStrength;
    }

    // プレビュー Canvas サイズを合わせる
    els.beforeCanvas.width = item.prevWidth;
    els.beforeCanvas.height = item.prevHeight;
    els.afterCanvas.width = item.prevWidth;
    els.afterCanvas.height = item.prevHeight;

    // Before Canvas へ元画像を描画（グレースケール化 ON 時は白黒表示）
    renderBeforeCanvas(item);
    afterImageData = afterCtx.createImageData(item.prevWidth, item.prevHeight);

    els.brushCursor.hidden = true;
    syncLayoutVisibility();
    syncControlDisplays();
    applyStageTiltLayout();
    renderActivePreview();
    syncQueueItemStates();
    updateNamingPreview();
  }

  /**
   * アイテムを削除
   */
  function removeItem(id) {
    if (state.isExporting) return;
    const idx = state.items.findIndex((it) => it.id === id);
    if (idx === -1) return;
    const [removed] = state.items.splice(idx, 1);
    releaseItemResources(removed);

    const revertedBatchMode = state.items.length < 2 && state.batchMode !== 'per-image-auto';
    if (revertedBatchMode) {
      setBatchMode('per-image-auto');
    }

    if (state.items.length === 0) {
      cancelPendingTiltDrag();
      resetSliderStoppers();
      state.activeId = null;
      state.screenStrength = 0;
      els.brushCursor.hidden = true;
      els.canvasFrame.classList.remove('is-brush-hover');
      els.tiltCropOverlay.hidden = true;
      releasePreviewCanvases();
      syncLayoutVisibility();
      syncControlDisplays();
      renderQueue();
      updateNamingPreview();
      drawToneCurve();
      updateBlackCrushDisplay(null);
    } else if (state.activeId === id) {
      const nextItem = state.items[Math.min(idx, state.items.length - 1)];
      selectItem(nextItem.id);
    } else {
      if (revertedBatchMode) {
        resetSliderStoppers();
        const active = getActiveItem();
        if (active) {
          state.screenStrength =
            active.manualScreenStrength !== null ? active.manualScreenStrength : active.autoScreenStrength;
        }
      }
      syncLayoutVisibility();
      syncControlDisplays();
      if (revertedBatchMode) {
        renderActivePreview();
      }
      renderQueue();
      updateNamingPreview();
    }
  }

  /**
   * 全画像をクリア
   */
  function clearAllItems() {
    if (state.isExporting) return;
    cancelPendingTiltDrag();
    resetSliderStoppers();
    for (const item of state.items) {
      releaseItemResources(item);
    }
    state.items = [];
    state.activeId = null;
    state.screenStrength = 0;
    setBatchMode('per-image-auto');
    els.brushCursor.hidden = true;
    els.canvasFrame.classList.remove('is-brush-hover');
    els.tiltCropOverlay.hidden = true;
    releasePreviewCanvases();
    syncLayoutVisibility();
    syncControlDisplays();
    renderQueue();
    updateNamingPreview();
    drawToneCurve();
    updateBlackCrushDisplay(null);
  }

  /**
   * 単一画像の自動補正値を現在の閾値 T / 上位 N% で再計算する
   */
  function recomputeAutoForItem(item, resetManual = false) {
    if (!item) return;
    const res = Processor.computeAutoCorrection(
      item.histogram,
      state.whiteThreshold,
      state.autoPercentile
    );
    item.autoScreenStrength = res.screenStrength;
    item.autoP = res.p;
    if (resetManual) {
      item.manualScreenStrength = null;
    }
  }

  /**
   * 全画像の自動補正値を現在の閾値 T / 上位 N% で再計算する
   */
  function recomputeAllAutoValues(resetManual = false) {
    for (const item of state.items) {
      recomputeAutoForItem(item, resetManual);
    }
    const active = getActiveItem();
    if (active && (state.batchMode === 'per-image-auto' || state.items.length <= 1)) {
      if (resetManual || active.manualScreenStrength === null) {
        state.screenStrength = active.autoScreenStrength;
      }
    }
  }

  /**
   * 全設定を初期状態へリセットする（読み込み済み画像自体は保持）
   */
  function resetAllSettings() {
    if (state.isExporting) return;
    cancelPendingTiltDrag();
    resetSliderStoppers();

    // 補正パラメータ初期化
    state.grayscale = true;
    state.whiteThreshold = 250;
    state.shadowLift = 0;
    state.autoPercentile = 3.0;
    setBatchMode('per-image-auto');

    // エアブラシ設定初期化
    state.brushMode = 'erase';
    state.brushSize = 120;
    state.brushHardness = 20;
    state.brushOpacity = 25;
    state.showMaskOverlay = false;

    // プレビュー表示設定初期化
    state.viewMode = 'split';
    els.compareStage.setAttribute('data-mode', 'split');
    document.querySelectorAll('[data-view-mode]').forEach((b) => {
      const isSelected = b.getAttribute('data-view-mode') === 'split';
      b.classList.toggle('active', isSelected);
      b.setAttribute('aria-pressed', String(isSelected));
    });
    state.showHighlight = true;
    setSplitPercent(50);

    // 傾き補正UI設定初期化
    state.tiltRange30 = false;
    state.isTiltDragging = false;

    // 出力・ファイル名設定初期化
    state.outputFormat = 'png';
    document.querySelectorAll('[data-format]').forEach((b) => {
      const isSelected = b.getAttribute('data-format') === 'png';
      b.classList.toggle('active', isSelected);
      b.setAttribute('aria-pressed', String(isSelected));
    });
    state.jpegQuality = 92;
    state.prefix = '';
    state.suffix = '';
    els.prefixInput.value = '';
    els.suffixInput.value = '';
    state.includeTimestamp = false;
    els.timestampToggle.checked = false;
    state.timestampPosition = 'end';
    document.querySelectorAll('[data-ts-pos]').forEach((b) => {
      const isSelected = b.getAttribute('data-ts-pos') === 'end';
      b.classList.toggle('active', isSelected);
      b.setAttribute('aria-pressed', String(isSelected));
    });
    state.useSeparator = true;
    els.separatorToggle.checked = true;

    // 読み込み済み全画像の個別補正・マスク・傾きを初期化
    for (const item of state.items) {
      recomputeAutoForItem(item, true);
      item.splitLayerEnabled = true;
      item.splitRatio = 50;
      if (item.maskCanvas) {
        item.maskCanvas.width = 0;
        item.maskCanvas.height = 0;
        item.maskCanvas = null;
      }
      item.maskBuffer = null;
      item.maskHistory = [];
      item.maskRedoStack = [];
      item.tiltAngle = 0;
      item.tiltCropMode = 'keep-aspect';
      item._cropMask = null;
      item._cropMaskKey = null;
    }

    const active = getActiveItem();
    state.screenStrength = active ? active.autoScreenStrength : 0;

    if (active) {
      renderBeforeCanvas(active);
    }
    syncLayoutVisibility();
    syncControlDisplays();
    applyStageTiltLayout();
    renderActivePreview();
    renderQueue();
    updateNamingPreview();
    showToast('全ての設定を初期化しました');
  }

  /**
   * 指定アイテムに実際に適用すべき補正パラメータを返す
   */
  function getEffectiveParamsForItem(item) {
    let screenStrength = state.screenStrength;
    if (state.batchMode === 'per-image-auto' || state.items.length <= 1) {
      screenStrength =
        item.manualScreenStrength !== null ? item.manualScreenStrength : item.autoScreenStrength;
    }
    return {
      screenStrength,
      whiteThreshold: state.whiteThreshold,
      shadowLift: state.shadowLift,
      grayscale: state.grayscale,
      splitLayerEnabled: Boolean(item.splitLayerEnabled),
      splitRatio: item.splitRatio,
      maskCanvas: item.maskCanvas,
      tiltAngle: item.tiltAngle || 0,
      tiltCropMode: item.tiltCropMode || 'keep-aspect',
    };
  }

  // ===== 描画・UI 同期 =====
  function isBrushPaintingAllowed(item = getActiveItem()) {
    return Boolean(item && item.splitLayerEnabled && state.viewMode !== 'before' && !state.isExporting);
  }

  function getEffectiveBrushMode(altOverride) {
    const inverted = altOverride !== undefined ? altOverride : state.altKeyDown;
    if (!inverted) return state.brushMode;
    return state.brushMode === 'erase' ? 'restore' : 'erase';
  }

  function syncLayoutVisibility() {
    const count = state.items.length;
    const hasImages = count > 0;

    els.stageEmptyState.hidden = hasImages;
    els.canvasFrame.hidden = !hasImages;
    els.batchModeRow.hidden = count < 2;
    els.downloadBtn.disabled = !hasImages || state.isExporting;
    els.headerSaveBtn.disabled = !hasImages || state.isExporting;
    els.downloadSingleBtn.disabled = !hasImages || state.isExporting;
    els.downloadSingleBtn.hidden = count < 2;
    els.clearAllBtn.disabled = !hasImages || state.isExporting;
    els.reAutoBtn.disabled = !hasImages || state.isExporting;
    els.selectFilesBtn.disabled = state.isExporting;
    els.loadSampleBtn.disabled = state.isExporting;
    els.stageSelectFilesBtn.disabled = state.isExporting;
    els.stageLoadSampleBtn.disabled = state.isExporting;
    els.resetAllSettingsBtn.disabled = state.isExporting;
    els.queueList.classList.toggle('is-exporting', state.isExporting);

    if (count <= 1) {
      els.downloadBtn.textContent = '変換画像をダウンロード';
    } else {
      els.downloadBtn.textContent = `ZIPで一括ダウンロード (${count}枚)`;
    }

    // JPEG 品質スライダー・出力形式バッジの更新
    const formatLabels = {
      png: 'PNG（標準）',
      original: '元形式',
      jpeg: 'JPEG',
    };
    els.outputFormatBadge.textContent = formatLabels[state.outputFormat] || 'PNG（標準）';

    const hasAnyJpeg = state.items.some((it) => it.type === 'image/jpeg' || it.type === 'image/jpg');
    const showJpegQuality =
      state.outputFormat === 'jpeg' || (state.outputFormat === 'original' && (hasAnyJpeg || count === 0));
    els.jpegQualityBlock.hidden = !showJpegQuality;
  }

  function syncControlDisplays() {
    const p = 1.0 + state.screenStrength / 100.0;
    els.screenSlider.value = String(state.screenStrength);
    els.screenValue.textContent = `${state.screenStrength}%`;
    els.screenValue.classList.toggle('is-extreme', state.screenStrength > 200);
    els.screenPValue.textContent = `p = ${p.toFixed(2)}`;

    els.whiteThresholdSlider.value = String(state.whiteThreshold);
    els.whiteThresholdValue.textContent = String(state.whiteThreshold);

    els.shadowLiftSlider.value = String(state.shadowLift);
    els.shadowLiftValue.textContent = `${state.shadowLift}%`;
    els.shadowLiftValue.classList.toggle('is-extreme', state.shadowLift > 100);

    els.autoPercentileSlider.value = String(state.autoPercentile);
    els.autoPercentileValue.textContent = `${state.autoPercentile.toFixed(1)}%`;

    els.jpegQualitySlider.value = String(state.jpegQuality);
    els.jpegQualityValue.textContent = `${state.jpegQuality}%`;

    els.grayscaleToggle.checked = state.grayscale;
    els.highlightToggle.checked = state.showHighlight;
    els.afterTagHighlightDot.hidden = !state.showHighlight;

    els.curveMeta.textContent = `p = ${p.toFixed(2)} / T = ${state.whiteThreshold}`;

    const active = getActiveItem();
    const splitOn = active ? Boolean(active.splitLayerEnabled) : true;
    const splitRatio = active ? active.splitRatio : 50;
    const baseRatio = 100 - splitRatio;

    els.splitLayerToggle.disabled = !active || state.isExporting;
    els.splitLayerToggle.checked = splitOn;
    els.splitRatioSlider.disabled = !active || state.isExporting;
    els.maskOverlayRow.hidden = !splitOn;
    els.splitLayerControls.hidden = !splitOn;

    els.splitRatioSlider.value = String(baseRatio);
    els.splitRatioSlider.style.setProperty('--base-ratio', `${baseRatio}%`);
    els.splitRatioValue.textContent = `${baseRatio} : ${splitRatio}`;
    const strengths = Processor.computeSplitStrengths(state.screenStrength, splitRatio);
    els.splitBreakdown.textContent = `ベース ${formatStrengthPct(strengths.base)} ｜ 調整層 ${formatStrengthPct(strengths.mask)}`;

    els.brushSizeSlider.value = String(state.brushSize);
    els.brushSizeValue.textContent = `${state.brushSize}px`;
    els.brushHardnessSlider.value = String(state.brushHardness);
    els.brushHardnessValue.textContent = `${state.brushHardness}%`;
    els.brushOpacitySlider.value = String(state.brushOpacity);
    els.brushOpacityValue.textContent = `${state.brushOpacity}%`;
    els.maskOverlayToggle.checked = state.showMaskOverlay;

    els.maskUndoBtn.disabled = state.isExporting || !splitOn || !active || active.maskHistory.length === 0;
    els.maskRedoBtn.disabled = state.isExporting || !splitOn || !active || active.maskRedoStack.length === 0;
    els.maskResetBtn.disabled = state.isExporting || !splitOn || !isMaskEdited(active);

    const brushActiveNow = isBrushPaintingAllowed(active);
    els.canvasFrame.classList.toggle('is-brush-active', brushActiveNow);
    if (!brushActiveNow) {
      els.brushCursor.hidden = true;
      els.canvasFrame.classList.remove('is-brush-hover');
    }
    els.brushCursor.classList.toggle('is-restore', getEffectiveBrushMode() === 'restore');

    if (active) {
      els.activeFilename.textContent = active.name;
      els.activeFilename.title = active.name;
      const tiltActive = Math.abs(active.tiltAngle || 0) >= 1e-6;
      if (tiltActive) {
        const origGeom = Processor.computeTiltCropGeometry(
          active.origWidth,
          active.origHeight,
          active.tiltAngle,
          active.tiltCropMode || 'keep-aspect'
        );
        els.activeDimensions.textContent = `${active.origWidth} × ${active.origHeight} → ${origGeom.outW} × ${origGeom.outH} px`;
      } else {
        els.activeDimensions.textContent = `${active.origWidth} × ${active.origHeight} px`;
      }
      els.activeDimensions.hidden = false;
      els.autoStatusBadge.hidden = false;

      if (state.batchMode === 'apply-current' && state.items.length > 1) {
        els.autoStatusBadge.textContent = `共通設定 +${state.screenStrength}%`;
      } else if (active.manualScreenStrength === null) {
        els.autoStatusBadge.textContent = `初期補正 +${active.autoScreenStrength}%`;
      } else {
        els.autoStatusBadge.textContent = `手動微調整 +${active.manualScreenStrength}%`;
      }
    } else {
      els.activeFilename.textContent = '画像未選択';
      els.activeFilename.title = '';
      els.activeDimensions.textContent = '';
      els.activeDimensions.hidden = true;
      els.autoStatusBadge.textContent = '';
      els.autoStatusBadge.hidden = true;
      els.clippedRatioBadge.textContent = '0.0%';
    }

    syncTiltControls();
  }

  function syncTiltControls() {
    const active = getActiveItem();
    const bounds = getTiltBoundsForItem(active);
    const maxDeg = bounds.maxAngleDeg;
    const minStr = Number.isInteger(maxDeg) ? `-${maxDeg}°` : `-${maxDeg.toFixed(1)}°`;
    const maxStr = Number.isInteger(maxDeg) ? `+${maxDeg}°` : `+${maxDeg.toFixed(1)}°`;

    els.tiltSlider.min = String(-maxDeg);
    els.tiltSlider.max = String(maxDeg);
    els.tiltMinLabel.textContent = minStr;
    els.tiltMaxLabel.textContent = maxStr;
    els.tiltRange30Toggle.checked = state.tiltRange30;
    els.tiltRange30Toggle.disabled = state.isExporting;

    const disabled = !active || state.isExporting;
    els.tiltSlider.disabled = disabled;
    els.tiltDecBtn.disabled = disabled;
    els.tiltIncBtn.disabled = disabled;
    els.tiltAngleResetBtn.disabled = disabled;

    const cropMode = active ? active.tiltCropMode || 'keep-aspect' : 'keep-aspect';
    document.querySelectorAll('[data-crop-mode]').forEach((btn) => {
      const isSelected = btn.getAttribute('data-crop-mode') === cropMode;
      btn.classList.toggle('active', isSelected);
      btn.setAttribute('aria-pressed', String(isSelected));
      btn.disabled = disabled;
    });

    if (!active) {
      els.tiltSlider.value = '0';
      els.tiltAngleResetBtn.textContent = '0.0°';
      els.tiltAngleResetBtn.classList.remove('is-active');
      els.tiltSummaryBadge.textContent = '0.0°';
      els.tiltSummaryBadge.classList.remove('is-active');
      els.tiltOutputSizePill.hidden = true;
      els.tiltLimitNote.hidden = true;
      return;
    }

    const angle = Processor.clamp(Math.round((active.tiltAngle || 0) * 10) / 10, -maxDeg, maxDeg);
    active.tiltAngle = Math.abs(angle) < 0.05 ? 0 : angle;
    const formatted = formatTiltDeg(active.tiltAngle);
    const isTilted = Math.abs(active.tiltAngle) >= 0.05;

    els.tiltSlider.value = String(active.tiltAngle);
    els.tiltAngleResetBtn.textContent = formatted;
    els.tiltAngleResetBtn.classList.toggle('is-active', isTilted);
    els.tiltSummaryBadge.textContent = formatted;
    els.tiltSummaryBadge.classList.toggle('is-active', isTilted);

    if (isTilted) {
      const origGeom = Processor.computeTiltCropGeometry(
        active.origWidth,
        active.origHeight,
        active.tiltAngle,
        cropMode
      );
      els.tiltOutputSizePill.textContent = `出力 ${origGeom.outW} × ${origGeom.outH} px`;
      els.tiltOutputSizePill.hidden = false;
    } else {
      els.tiltOutputSizePill.hidden = true;
    }

    if (bounds.isRestricted) {
      els.tiltLimitNote.textContent = `細長画像のため上限 ±${maxDeg.toFixed(1)}°（短辺 ${bounds.minShortPx}px 以上を保護）`;
      els.tiltLimitNote.hidden = false;
    } else {
      els.tiltLimitNote.hidden = true;
    }
  }

  function drawCrushHistogram(histogram, medianLuma) {
    const canvas = els.crushHistCanvas;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    const padX = 4;
    const padT = 6;
    const padB = 4;
    const plotW = w - padX * 2;
    const plotH = h - padT - padB;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = state.darkMode ? '#13181b' : '#ffffff';
    ctx.fillRect(0, 0, w, h);

    // 暗部判定帯の背景（0〜15: 薄い橙、0〜2: 薄い赤）
    const x15 = padX + (16 / 256) * plotW;
    const x2 = padX + (3 / 256) * plotW;
    ctx.fillStyle = state.darkMode ? 'rgba(217, 119, 6, 0.18)' : 'rgba(245, 158, 11, 0.14)';
    ctx.fillRect(padX, padT, x15 - padX, plotH);
    ctx.fillStyle = state.darkMode ? 'rgba(239, 68, 68, 0.28)' : 'rgba(220, 38, 38, 0.20)';
    ctx.fillRect(padX, padT, x2 - padX, plotH);

    // 4分割ガイド線
    ctx.strokeStyle = state.darkMode ? '#2c3840' : '#dde6eb';
    ctx.lineWidth = 1;
    for (let i = 1; i <= 3; i++) {
      const gx = padX + (plotW * i) / 4;
      ctx.beginPath();
      ctx.moveTo(gx, padT);
      ctx.lineTo(gx, padT + plotH);
      ctx.stroke();
    }

    if (!histogram) return;

    let maxBin = 1;
    for (let i = 0; i < 256; i++) {
      if (histogram[i] > maxBin) maxBin = histogram[i];
    }
    const logMax = Math.log1p(maxBin);
    const barW = Math.max(1.5, plotW / 256);

    for (let i = 0; i < 256; i++) {
      const count = histogram[i];
      if (count === 0) continue;
      const norm = Math.log1p(count) / logMax;
      const barH = Math.max(1, norm * plotH);
      const x = padX + (i / 256) * plotW;
      const y = padT + plotH - barH;

      if (i <= 2) {
        ctx.fillStyle = '#dc2626';
      } else if (i <= 15) {
        ctx.fillStyle = '#d97706';
      } else if (i === 255) {
        ctx.fillStyle = '#e11d48';
      } else {
        ctx.fillStyle = state.darkMode ? '#9caeb7' : '#46606e';
      }
      ctx.fillRect(x, y, barW, barH);
    }

    // 中央輝度（50%点）の破線ガイド
    if (medianLuma !== undefined && medianLuma !== null) {
      const mx = padX + ((medianLuma + 0.5) / 256) * plotW;
      ctx.strokeStyle = state.darkMode ? 'rgba(56, 189, 248, 0.85)' : 'rgba(2, 132, 199, 0.80)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(mx, padT);
      ctx.lineTo(mx, padT + plotH);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  function updateBlackCrushDisplay(histogram) {
    if (!histogram) {
      els.blackCrushCard.setAttribute('data-level', 'idle');
      els.crushBadge.textContent = '待機中';
      els.crushTitle.textContent = '画像を読み込むと暗さをチェックします';
      els.crushDetail.textContent = '変換後の明るさから、黒つぶれしやすさを自動で判定します。';
      els.crushDarkRatio.textContent = '--';
      els.crushSpikeRatio.textContent = '--';
      els.crushMedianLuma.textContent = '--';
      drawCrushHistogram(null, null);
      return;
    }

    const res = Processor.analyzeBlackCrush(histogram);
    els.blackCrushCard.setAttribute('data-level', res.level);
    els.crushBadge.textContent = res.badge;
    els.crushTitle.textContent = res.title;
    els.crushDetail.textContent = res.detail;
    els.crushDarkRatio.textContent = `${(res.darkRatio * 100).toFixed(1)}%`;
    els.crushSpikeRatio.textContent =
      res.clipRatio < 0.005
        ? 'なし'
        : res.spikeRatio >= 50
        ? '極大'
        : `${res.spikeRatio.toFixed(2)}x`;
    els.crushMedianLuma.textContent = `${res.medianLuma} / 255`;
    drawCrushHistogram(histogram, res.medianLuma);
  }

  /**
   * 256段階 LUT（およびデュアルLUTマスク補間）を用いたリアルタイムプレビュー描画
   */
  function renderActivePreview() {
    const item = getActiveItem();
    if (!item || !afterImageData) {
      drawToneCurve();
      updateBlackCrushDisplay(null);
      return;
    }

    const lutFull = Processor.buildLUT({
      screenStrength: state.screenStrength,
      whiteThreshold: state.whiteThreshold,
      shadowLift: state.shadowLift,
    });

    let lutBase = null;
    let maskBuffer = null;

    if (item.splitLayerEnabled) {
      const { base: baseStrength } = Processor.computeSplitStrengths(state.screenStrength, item.splitRatio);
      lutBase = Processor.buildLUT({
        screenStrength: baseStrength,
        whiteThreshold: state.whiteThreshold,
        shadowLift: state.shadowLift,
      });
      if (item.maskBuffer) {
        maskBuffer = item.maskBuffer;
      }
    }

    const stats = Processor.applyLUTToBuffers({
      grayBuffer: item.grayBuffer,
      opaqueMask: item.opaqueMask,
      cropMask: getItemCropMask(item),
      compositedRGBA: item.compositedRGBA,
      lut: lutFull,
      lutBase,
      maskBuffer,
      showMaskOverlay: Boolean(item.splitLayerEnabled && state.showMaskOverlay),
      grayscale: state.grayscale,
      showHighlight: state.showHighlight,
      destRGBA: afterImageData.data,
    });

    afterCtx.putImageData(afterImageData, 0, 0);
    els.clippedRatioBadge.textContent = `${(stats.clippedRatio * 100).toFixed(1)}%`;
    updateStageTagContrast(item, afterImageData.data);
    updateBlackCrushDisplay(stats.outputHistogram);

    drawToneCurve(
      lutFull,
      item.histogram,
      item.splitLayerEnabled && item.splitRatio > 0 ? lutBase : null
    );
  }

  /**
   * 「元画像」「変換後」タグの背景領域の明るさをサンプリングし、高コントラスト配色へ自動切替する
   * 傾き補正時は切り抜き後の表示座標から元画像座標へ逆変換して実際にタグ背後にある画素を参照する
   */
  function sampleRegionLuminance(rgba, width, height, x0, y0, x1, y1, tiltGeom) {
    const sx0 = Math.max(0, Math.floor(x0));
    const sy0 = Math.max(0, Math.floor(y0));
    const sx1 = Math.max(sx0, Math.ceil(x1));
    const sy1 = Math.max(sy0, Math.ceil(y1));
    const stepX = Math.max(1, Math.floor((sx1 - sx0) / 10));
    const stepY = Math.max(1, Math.floor((sy1 - sy0) / 6));

    let sum = 0;
    let count = 0;
    if (!tiltGeom || !tiltGeom.isRotated) {
      const clampedX1 = Math.min(width - 1, sx1);
      const clampedY1 = Math.min(height - 1, sy1);
      for (let y = sy0; y <= clampedY1; y += stepY) {
        const row = y * width;
        for (let x = sx0; x <= clampedX1; x += stepX) {
          const j = (row + x) * 4;
          sum += 0.2126 * rgba[j] + 0.7152 * rgba[j + 1] + 0.0722 * rgba[j + 2];
          count++;
        }
      }
      return count > 0 ? sum / count : 128;
    }

    const halfCropW = tiltGeom.cropW * 0.5;
    const halfCropH = tiltGeom.cropH * 0.5;
    const halfW = width * 0.5;
    const halfH = height * 0.5;
    const cosT = Math.cos(tiltGeom.angleRad);
    const sinT = Math.sin(tiltGeom.angleRad);

    for (let vy = sy0; vy <= sy1; vy += stepY) {
      const yc = vy - halfCropH;
      for (let vx = sx0; vx <= sx1; vx += stepX) {
        const xc = vx - halfCropW;
        const px = Math.round(xc * cosT + yc * sinT + halfW);
        const py = Math.round(-xc * sinT + yc * cosT + halfH);
        if (px >= 0 && px < width && py >= 0 && py < height) {
          const j = (py * width + px) * 4;
          sum += 0.2126 * rgba[j] + 0.7152 * rgba[j + 1] + 0.0722 * rgba[j + 2];
          count++;
        }
      }
    }
    return count > 0 ? sum / count : 128;
  }

  function updateStageTagContrast(item, afterRGBA) {
    if (!item || !afterRGBA) return;
    const w = item.prevWidth;
    const h = item.prevHeight;
    const geom = getPreviewCropGeom(item);
    const viewW = geom.isRotated ? geom.cropW : w;
    const viewH = geom.isRotated ? geom.cropH : h;
    const tagW = Math.min(viewW * 0.22, Math.max(40, viewW * 0.14));
    const tagH = Math.min(viewH * 0.14, Math.max(24, viewH * 0.08));

    const beforeLuma = sampleRegionLuminance(item.compositedRGBA, w, h, 4, 4, tagW, tagH, geom);
    const afterLuma = sampleRegionLuminance(afterRGBA, w, h, viewW - tagW, 4, viewW - 4, tagH, geom);

    // 背景が暗い（輝度 < 130）ときは白地・黒文字、明るいときは黒地・白文字で確実に読めるようにする
    els.tagBefore.classList.toggle('is-light', beforeLuma < 130);
    els.tagAfter.classList.toggle('is-light', afterLuma < 130);
  }

  /**
   * トーンカーブ＆ヒストグラム ミニグラフを描画
   * 部分消し込み ON かつ splitRatio > 0 のときは lutFull（黒実線）と lutBase（グレー破線）および間の範囲を表示
   */
  function drawToneCurve(lutOverride, histogram, lutBaseOverride) {
    const canvas = els.curveCanvas;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    const padL = 10;
    const padR = 10;
    const padT = 10;
    const padB = 10;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    const lut =
      lutOverride ||
      Processor.buildLUT({
        screenStrength: state.screenStrength,
        whiteThreshold: state.whiteThreshold,
        shadowLift: state.shadowLift,
      });

    const lutBase = lutBaseOverride || null;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = state.darkMode ? '#13181b' : '#ffffff';
    ctx.fillRect(0, 0, w, h);

    // 4分割グリッド
    ctx.strokeStyle = state.darkMode ? '#2c3840' : '#dde6eb';
    ctx.lineWidth = 1;
    for (let i = 1; i <= 3; i++) {
      const gx = padL + (plotW * i) / 4;
      const gy = padT + (plotH * i) / 4;
      ctx.beginPath();
      ctx.moveTo(gx, padT);
      ctx.lineTo(gx, padT + plotH);
      ctx.moveTo(padL, gy);
      ctx.lineTo(padL + plotW, gy);
      ctx.stroke();
    }

    // ヒストグラム背景（対数スケールで見やすく表示）
    if (histogram) {
      let maxBin = 1;
      for (let i = 0; i < 256; i++) {
        if (histogram[i] > maxBin) maxBin = histogram[i];
      }
      const logMax = Math.log1p(maxBin);
      ctx.fillStyle = state.darkMode ? 'rgba(156, 174, 183, 0.26)' : 'rgba(70, 96, 110, 0.20)';
      ctx.beginPath();
      ctx.moveTo(padL, padT + plotH);
      for (let i = 0; i < 256; i++) {
        const x = padL + (i / 255) * plotW;
        const norm = Math.log1p(histogram[i]) / logMax;
        const y = padT + plotH - norm * plotH * 0.85;
        ctx.lineTo(x, y);
      }
      ctx.lineTo(padL + plotW, padT + plotH);
      ctx.closePath();
      ctx.fill();
    }

    // リニア基準線 (y = x)
    ctx.strokeStyle = state.darkMode ? '#3b4c56' : '#b8c6ce';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.moveTo(padL, padT + plotH);
    ctx.lineTo(padL + plotW, padT);
    ctx.stroke();
    ctx.setLineDash([]);

    // 白丸め閾値 T の縦線（出力が 255 に張り付く入力位置）
    let clipStartIdx = 255;
    for (let i = 0; i < 256; i++) {
      if (lut[i] >= 255) {
        clipStartIdx = i;
        break;
      }
    }
    if (clipStartIdx < 255) {
      const clipX = padL + (clipStartIdx / 255) * plotW;
      ctx.fillStyle = 'rgba(225, 29, 72, 0.08)';
      ctx.fillRect(clipX, padT, padL + plotW - clipX, plotH);

      ctx.strokeStyle = 'rgba(225, 29, 72, 0.65)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(clipX, padT);
      ctx.lineTo(clipX, padT + plotH);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // デュアルLUT間のエアブラシ制御可能範囲（半透明塗りつぶし＋ベース層破線）
    if (lutBase) {
      ctx.fillStyle = 'rgba(14, 165, 233, 0.16)';
      ctx.beginPath();
      for (let i = 0; i < 256; i++) {
        const x = padL + (i / 255) * plotW;
        const y = padT + plotH - (lut[i] / 255) * plotH;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      for (let i = 255; i >= 0; i--) {
        const x = padL + (i / 255) * plotW;
        const y = padT + plotH - (lutBase[i] / 255) * plotH;
        ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = '#71717a';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      for (let i = 0; i < 256; i++) {
        const x = padL + (i / 255) * plotW;
        const y = padT + plotH - (lutBase[i] / 255) * plotH;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // LUT トーンカーブ本体（lutFull）
    ctx.strokeStyle = state.darkMode ? '#f3f6f8' : '#161c20';
    ctx.lineWidth = 3;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (let i = 0; i < 256; i++) {
      const x = padL + (i / 255) * plotW;
      const y = padT + plotH - (lut[i] / 255) * plotH;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // 白飽和区間を赤でハイライト
    if (clipStartIdx < 255) {
      const clipX = padL + (clipStartIdx / 255) * plotW;
      ctx.strokeStyle = '#e11d48';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.moveTo(clipX, padT);
      ctx.lineTo(padL + plotW, padT);
      ctx.stroke();
    }
  }

  /**
   * 読み込み済み画像キューを再描画（スクロール位置を維持）
   */
  function renderQueue() {
    const prevScrollLeft = els.queueList.scrollLeft;
    els.queueCountLabel.textContent = `読み込み済み画像 (${state.items.length}枚)`;
    els.queueList.textContent = '';

    for (const item of state.items) {
      const card = document.createElement('div');
      card.className = `queue-item${item.id === state.activeId ? ' is-active' : ''}`;
      card.dataset.itemId = String(item.id);
      card.setAttribute('role', 'option');
      card.setAttribute('aria-selected', String(item.id === state.activeId));
      card.tabIndex = 0;

      const thumbWrap = document.createElement('div');
      thumbWrap.className = 'queue-thumb-wrap';
      const thumbImg = document.createElement('img');
      thumbImg.src = item.thumbUrl;
      thumbImg.alt = item.name;
      thumbWrap.appendChild(thumbImg);
      if (Math.abs(item.tiltAngle || 0) >= 0.05) {
        const tiltBadge = document.createElement('span');
        tiltBadge.className = 'queue-tilt-badge';
        tiltBadge.textContent = formatTiltDeg(item.tiltAngle);
        thumbWrap.appendChild(tiltBadge);
      }

      const nameEl = document.createElement('span');
      nameEl.className = 'queue-item-name';
      nameEl.textContent = item.name;
      nameEl.title = item.name;

      const effective = getEffectiveParamsForItem(item);
      const metaEl = document.createElement('span');
      metaEl.className = 'queue-item-meta';
      const tag =
        state.items.length > 1 && state.batchMode === 'apply-current'
          ? '共通'
          : item.manualScreenStrength !== null
          ? '手動'
          : '初期';
      metaEl.textContent = `${tag} +${effective.screenStrength}%`;

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'queue-remove-btn';
      removeBtn.setAttribute('aria-label', `${item.name} を削除`);
      removeBtn.textContent = '×';
      removeBtn.disabled = state.isExporting;
      removeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        removeItem(item.id);
      });

      card.addEventListener('click', () => selectItem(item.id));
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          selectItem(item.id);
        }
      });

      card.append(thumbWrap, nameEl, metaEl, removeBtn);
      if (item.splitLayerEnabled && isMaskEdited(item)) {
        const badge = document.createElement('span');
        badge.className = 'queue-mask-badge';
        badge.textContent = 'マスク';
        card.appendChild(badge);
      }
      els.queueList.appendChild(card);
    }

    els.queueList.scrollLeft = prevScrollLeft;
  }

  /**
   * 既存キューDOMを破棄せずに状態・メタテキスト・バッジのみ差分更新する（スクロール位置保持・チラつき防止）
   */
  function syncQueueItemStates() {
    const cards = els.queueList.children;
    if (cards.length !== state.items.length) {
      renderQueue();
      return;
    }

    for (let i = 0; i < state.items.length; i++) {
      const item = state.items[i];
      const card = cards[i];
      if (!card || card.dataset.itemId !== String(item.id)) {
        renderQueue();
        return;
      }

      const isActive = item.id === state.activeId;
      card.classList.toggle('is-active', isActive);
      card.setAttribute('aria-selected', String(isActive));

      const effective = getEffectiveParamsForItem(item);
      const tag =
        state.items.length > 1 && state.batchMode === 'apply-current'
          ? '共通'
          : item.manualScreenStrength !== null
          ? '手動'
          : '初期';
      const metaEl = card.querySelector('.queue-item-meta');
      if (metaEl) {
        metaEl.textContent = `${tag} +${effective.screenStrength}%`;
      }

      const thumbWrap = card.querySelector('.queue-thumb-wrap');
      if (thumbWrap) {
        let tiltBadge = thumbWrap.querySelector('.queue-tilt-badge');
        if (Math.abs(item.tiltAngle || 0) >= 0.05) {
          if (!tiltBadge) {
            tiltBadge = document.createElement('span');
            tiltBadge.className = 'queue-tilt-badge';
            thumbWrap.appendChild(tiltBadge);
          }
          tiltBadge.textContent = formatTiltDeg(item.tiltAngle);
        } else if (tiltBadge) {
          tiltBadge.remove();
        }
      }

      let maskBadge = card.querySelector('.queue-mask-badge');
      const showMaskBadge = Boolean(item.splitLayerEnabled && isMaskEdited(item));
      if (showMaskBadge) {
        if (!maskBadge) {
          maskBadge = document.createElement('span');
          maskBadge.className = 'queue-mask-badge';
          maskBadge.textContent = 'マスク';
          card.appendChild(maskBadge);
        }
      } else if (maskBadge) {
        maskBadge.remove();
      }

      const removeBtn = card.querySelector('.queue-remove-btn');
      if (removeBtn) {
        removeBtn.disabled = state.isExporting;
      }
    }
  }

  /**
   * 命名規則プレビューと禁止文字警告を更新
   */
  function updateNamingPreview() {
    const hasForbidden =
      Filename.hasForbiddenChars(state.prefix) || Filename.hasForbiddenChars(state.suffix);
    els.forbiddenWarning.hidden = !hasForbidden;
    els.timestampPositionRow.hidden = !state.includeTimestamp;

    const active = getActiveItem();
    const sampleName = active ? active.name : 'photo.jpg';
    const sampleMime = active ? active.type : 'image/jpeg';

    const result = Filename.buildOutputFilename(sampleName, sampleMime, {
      prefix: state.prefix,
      suffix: state.suffix,
      includeTimestamp: state.includeTimestamp,
      timestampPosition: state.timestampPosition,
      useSeparator: state.useSeparator,
      outputFormat: state.outputFormat,
    });

    els.previewSourceName.textContent = sampleName;
    els.previewOutputName.textContent = result.filename;
    els.fallbackBadge.hidden = !result.usedFallback;
  }

  // ===== 比較スライダー & エアブラシ操作（競合完全分離） =====
  function setSplitPercent(pct) {
    const clamped = Processor.clamp(pct, 0, 100);
    state.splitPercent = clamped;
    els.canvasFrame.style.setProperty('--split', `${clamped.toFixed(2)}%`);
    els.canvasFrame.classList.toggle('is-split-all-after', clamped <= 0.01);
    els.canvasFrame.classList.toggle('is-split-all-before', clamped >= 99.99);
    els.splitDivider.setAttribute('aria-valuenow', String(Math.round(clamped)));
  }

  function isClientOnBeforeSide(clientX, rect) {
    if (state.viewMode !== 'split' || !rect || rect.width <= 0) return false;
    const relX = clientX - rect.left;
    const splitX = rect.width * (state.splitPercent / 100);
    return relX < splitX;
  }

  function hideBrushCursor() {
    els.brushCursor.hidden = true;
    els.canvasFrame.classList.remove('is-brush-hover');
  }

  function updateBrushCursorVisual(clientX, clientY, altOverride, forceRestore) {
    const item = getActiveItem();
    if (!isBrushPaintingAllowed(item)) {
      hideBrushCursor();
      return;
    }
    const rect = els.canvasFrame.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      hideBrushCursor();
      return;
    }
    const relX = clientX - rect.left;
    const relY = clientY - rect.top;
    if (relX < 0 || relY < 0 || relX > rect.width || relY > rect.height) {
      hideBrushCursor();
      return;
    }
    // 比較モードの「元画像」側では新規描画できないためブラシカーソルを隠して通常カーソルを表示
    if (!state.isBrushPainting && isClientOnBeforeSide(clientX, rect)) {
      hideBrushCursor();
      return;
    }
    const geom = getPreviewCropGeom(item);
    const displayDiameter = Math.max(6, state.brushSize * (rect.width / geom.cropW));
    els.brushCursor.style.width = `${displayDiameter}px`;
    els.brushCursor.style.height = `${displayDiameter}px`;
    els.brushCursor.style.left = `${relX}px`;
    els.brushCursor.style.top = `${relY}px`;
    const isRestore =
      forceRestore !== undefined ? Boolean(forceRestore) : getEffectiveBrushMode(altOverride) === 'restore';
    els.brushCursor.classList.toggle('is-restore', isRestore);
    els.brushCursor.hidden = false;
    els.canvasFrame.classList.add('is-brush-hover');
  }

  function initStageInteractions() {
    let splitDragging = false;
    let splitCaptureTarget = null;
    let splitPointerId = null;
    let brushPainting = false;
    let brushPointerId = null;
    let lastPt = null;
    let rafPending = false;
    let strokeRestoreMode = false;

    const updateSplitFromClientX = (clientX) => {
      const rect = els.canvasFrame.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = ((clientX - rect.left) / rect.width) * 100;
      setSplitPercent(pct);
    };

    const schedulePreviewRender = () => {
      if (rafPending) return;
      rafPending = true;
      requestAnimationFrame(() => {
        rafPending = false;
        renderActivePreview();
      });
    };

    const clientToPreviewCoords = (clientX, clientY, item) => {
      const rect = els.canvasFrame.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      const geom = getPreviewCropGeom(item);
      if (!geom.isRotated) {
        return {
          x: ((clientX - rect.left) / rect.width) * item.prevWidth,
          y: ((clientY - rect.top) / rect.height) * item.prevHeight,
        };
      }
      // 傾き補正・切り抜き後の表示座標から元の未回転プレビュー座標へ逆変換（完全非破壊）
      const xc = ((clientX - rect.left) / rect.width - 0.5) * geom.cropW;
      const yc = ((clientY - rect.top) / rect.height - 0.5) * geom.cropH;
      const cosT = Math.cos(geom.angleRad);
      const sinT = Math.sin(geom.angleRad);
      return {
        x: xc * cosT + yc * sinT + item.prevWidth * 0.5,
        y: -xc * sinT + yc * cosT + item.prevHeight * 0.5,
      };
    };

    /**
     * maskCanvas にソフトブラシスタンプを補間描画し、変更矩形のみ maskBuffer へ部分同期する
     * skipStart = true のときは始点 (x0, y0) を除外して前セグメント終点との二重スタンプを防止する
     */
    const stampBrushSegment = (item, x0, y0, x1, y1, isRestore, skipStart = false) => {
      const dx = x1 - x0;
      const dy = y1 - y0;
      const dist = Math.hypot(dx, dy);
      if (skipStart && dist < 0.01) return;

      const maskCanvas = ensureItemMask(item);
      const ctx = maskCanvas.getContext('2d', { willReadFrequently: true });
      const radius = Math.max(2, state.brushSize / 2);
      const hardness = Processor.clamp(state.brushHardness, 0, 100) / 100.0;
      const flow = Processor.clamp(state.brushOpacity, 5, 100) / 100.0;

      // 重ね塗りしやすいエアブラシ流量カーブ（100%時はほぼ一撃、25%時は数回なぞって滑らかに蓄積）
      const stampAlpha = flow >= 0.99 ? 0.96 : Processor.clamp(flow * 0.42, 0.02, 0.95);
      const innerRadius = radius * (hardness * 0.92);
      const rgb = isRestore ? '255, 255, 255' : '0, 0, 0';

      const step = Math.max(1.5, radius * 0.20); // 半径の20%間隔で線形補間
      const steps = dist < 0.01 ? 0 : Math.max(1, Math.ceil(dist / step));
      const startStep = skipStart ? 1 : 0;

      ctx.save();
      ctx.globalCompositeOperation = 'source-over';
      for (let s = startStep; s <= steps; s++) {
        const t = steps === 0 ? 0 : s / steps;
        const cx = x0 + dx * t;
        const cy = y0 + dy * t;
        const grad = ctx.createRadialGradient(cx, cy, innerRadius, cx, cy, radius);
        grad.addColorStop(0, `rgba(${rgb}, ${stampAlpha})`);
        grad.addColorStop(1, `rgba(${rgb}, 0)`);
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // 変更バウンディングボックスのみ getImageData して maskBuffer へ高速部分同期
      const pad = Math.ceil(radius) + 2;
      const minX = Math.max(0, Math.floor(Math.min(x0, x1)) - pad);
      const minY = Math.max(0, Math.floor(Math.min(y0, y1)) - pad);
      const maxX = Math.min(item.prevWidth - 1, Math.ceil(Math.max(x0, x1)) + pad);
      const maxY = Math.min(item.prevHeight - 1, Math.ceil(Math.max(y0, y1)) + pad);
      const rw = maxX - minX + 1;
      const rh = maxY - minY + 1;
      if (rw <= 0 || rh <= 0) return;

      const patch = ctx.getImageData(minX, minY, rw, rh).data;
      const buf = item.maskBuffer;
      const stride = item.prevWidth;
      for (let row = 0; row < rh; row++) {
        const dstRow = (minY + row) * stride + minX;
        const srcRow = row * rw * 4;
        for (let col = 0; col < rw; col++) {
          buf[dstRow + col] = patch[srcRow + col * 4]; // Rチャンネル同期
        }
      }

      schedulePreviewRender();
    };

    // 1. splitDivider 直接ドラッグ（部分消し込み ON でも比較スライダーを操作可能）
    els.splitDivider.addEventListener('pointerdown', (e) => {
      if (state.viewMode !== 'split' || e.button !== 0 || splitDragging || brushPainting) return;
      e.stopPropagation();
      e.preventDefault();
      splitDragging = true;
      splitCaptureTarget = els.splitDivider;
      splitPointerId = e.pointerId;
      hideBrushCursor();
      els.splitDivider.setPointerCapture(e.pointerId);
      updateSplitFromClientX(e.clientX);
    });

    els.splitDivider.addEventListener('pointermove', (e) => {
      if (!splitDragging || splitCaptureTarget !== els.splitDivider || e.pointerId !== splitPointerId) return;
      updateSplitFromClientX(e.clientX);
    });

    const endDividerDrag = (e) => {
      if (!splitDragging || splitCaptureTarget !== els.splitDivider || e.pointerId !== splitPointerId) return;
      splitDragging = false;
      splitCaptureTarget = null;
      splitPointerId = null;
      if (els.splitDivider.hasPointerCapture(e.pointerId)) {
        els.splitDivider.releasePointerCapture(e.pointerId);
      }
    };
    els.splitDivider.addEventListener('pointerup', endDividerDrag);
    els.splitDivider.addEventListener('pointercancel', endDividerDrag);
    els.splitDivider.addEventListener('pointerenter', () => {
      if (!brushPainting) hideBrushCursor();
    });

    // 2. canvasFrame 操作（部分消し込み OFF: 比較スライダー / ON: エアブラシ描画）
    els.canvasFrame.addEventListener('pointerdown', (e) => {
      if (e.target.closest('#splitDivider')) return;
      if (e.button !== 0 || splitDragging || brushPainting) return;

      const item = getActiveItem();
      if (!item) return;

      if (!item.splitLayerEnabled) {
        // 従来動作：canvasFrame 全体のドラッグで比較スライダーを移動
        if (state.viewMode !== 'split') return;
        splitDragging = true;
        splitCaptureTarget = els.canvasFrame;
        splitPointerId = e.pointerId;
        els.canvasFrame.setPointerCapture(e.pointerId);
        updateSplitFromClientX(e.clientX);
        return;
      }

      // 部分消し込み ON 時：before 表示・書き出し中は描画無効
      if (state.viewMode === 'before' || state.isExporting) return;

      // 比較モードで「元画像」側（境界線より左）からの不可視描画開始を抑止
      const rect = els.canvasFrame.getBoundingClientRect();
      if (isClientOnBeforeSide(e.clientX, rect)) return;

      const pt = clientToPreviewCoords(e.clientX, e.clientY, item);
      if (!pt) return;

      e.preventDefault();
      brushPainting = true;
      brushPointerId = e.pointerId;
      state.isBrushPainting = true;
      lastPt = pt;
      strokeRestoreMode = getEffectiveBrushMode(e.altKey) === 'restore';
      pushMaskHistory(item);
      els.canvasFrame.setPointerCapture(e.pointerId);
      state.lastCursorClient = { x: e.clientX, y: e.clientY };
      updateBrushCursorVisual(e.clientX, e.clientY, e.altKey, strokeRestoreMode);
      stampBrushSegment(item, pt.x, pt.y, pt.x, pt.y, strokeRestoreMode, false);
    });

    els.canvasFrame.addEventListener('pointermove', (e) => {
      if (splitDragging && splitCaptureTarget === els.canvasFrame) {
        if (e.pointerId === splitPointerId) {
          updateSplitFromClientX(e.clientX);
        }
        return;
      }

      const item = getActiveItem();
      if (!item || !item.splitLayerEnabled) return;

      if (!brushPainting && e.target.closest('#splitDivider')) {
        hideBrushCursor();
        return;
      }

      if (brushPainting && e.pointerId !== brushPointerId) return;

      state.lastCursorClient = { x: e.clientX, y: e.clientY };
      updateBrushCursorVisual(
        e.clientX,
        e.clientY,
        e.altKey,
        brushPainting ? strokeRestoreMode : undefined
      );

      if (!brushPainting) return;
      const pt = clientToPreviewCoords(e.clientX, e.clientY, item);
      if (!pt) return;
      stampBrushSegment(item, lastPt.x, lastPt.y, pt.x, pt.y, strokeRestoreMode, true);
      lastPt = pt;
    });

    const endCanvasPointer = (e) => {
      if (splitDragging && splitCaptureTarget === els.canvasFrame) {
        if (e.pointerId !== splitPointerId) return;
        splitDragging = false;
        splitCaptureTarget = null;
        splitPointerId = null;
        if (els.canvasFrame.hasPointerCapture(e.pointerId)) {
          els.canvasFrame.releasePointerCapture(e.pointerId);
        }
        return;
      }

      if (!brushPainting || e.pointerId !== brushPointerId) return;
      brushPainting = false;
      brushPointerId = null;
      state.isBrushPainting = false;
      lastPt = null;
      if (els.canvasFrame.hasPointerCapture(e.pointerId)) {
        els.canvasFrame.releasePointerCapture(e.pointerId);
      }
      if (e.pointerType && e.pointerType !== 'mouse') {
        state.lastCursorClient = null;
        hideBrushCursor();
      } else if (state.lastCursorClient) {
        updateBrushCursorVisual(state.lastCursorClient.x, state.lastCursorClient.y, e.altKey);
      }
      syncControlDisplays();
      renderActivePreview();
      syncQueueItemStates();
    };

    els.canvasFrame.addEventListener('pointerup', endCanvasPointer);
    els.canvasFrame.addEventListener('pointercancel', endCanvasPointer);
    els.canvasFrame.addEventListener('pointerleave', () => {
      state.lastCursorClient = null;
      if (!brushPainting) {
        hideBrushCursor();
      }
    });

    // ダブルクリックで比較位置を 50% リセット（部分消し込み OFF 時、または境界線ダブルクリック時）
    els.canvasFrame.addEventListener('dblclick', (e) => {
      const item = getActiveItem();
      if (state.viewMode !== 'split') return;
      if (!item || !item.splitLayerEnabled || e.target.closest('#splitDivider')) {
        setSplitPercent(50);
      }
    });

    // キーボード操作（比較スライダー・アクセシビリティ対応）
    els.splitDivider.addEventListener('keydown', (e) => {
      if (state.viewMode !== 'split') return;
      const step = e.shiftKey ? 10 : 2;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setSplitPercent(state.splitPercent - step);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setSplitPercent(state.splitPercent + step);
      } else if (e.key === 'Home') {
        e.preventDefault();
        setSplitPercent(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        setSplitPercent(100);
      }
    });
  }

  // ===== エクスポート（単体 / 複数ZIP） =====
  function getNamingOptions(nowDate) {
    return {
      prefix: state.prefix,
      suffix: state.suffix,
      includeTimestamp: state.includeTimestamp,
      timestampPosition: state.timestampPosition,
      useSeparator: state.useSeparator,
      outputFormat: state.outputFormat,
      date: nowDate,
    };
  }

  async function exportSingleItem(item) {
    if (!item || state.isExporting) return;
    state.isExporting = true;
    syncLayoutVisibility();
    syncControlDisplays();
    syncQueueItemStates();
    els.exportProgress.hidden = false;
    els.exportProgressBar.style.width = '40%';
    els.exportProgressText.textContent = `フル解像度で変換中: ${item.name}`;

    try {
      const now = new Date();
      const naming = Filename.buildOutputFilename(item.name, item.type, getNamingOptions(now));
      const params = getEffectiveParamsForItem(item);
      const snapshotJpegQuality = state.jpegQuality / 100.0;

      const hasTilt = Math.abs(params.tiltAngle || 0) >= 1e-6;
      els.exportProgressBar.style.width = hasTilt ? '12%' : '40%';
      els.exportProgressText.textContent = hasTilt
        ? `傾き補正(Bicubic)＆変換中: ${item.name}`
        : `フル解像度で変換中: ${item.name}`;
      els.headerSaveBtn.textContent = hasTilt ? '傾き補正中 (12%)...' : '保存中...';

      const blob = await Processor.renderFullResolutionBlob(item.img, {
        ...params,
        mimeType: naming.mimeType,
        jpegQuality: snapshotJpegQuality,
        onProgress: hasTilt
          ? (p) => {
              const pct = Math.round(12 + p * 82);
              els.exportProgressBar.style.width = `${pct}%`;
              els.headerSaveBtn.textContent = `傾き補正中 (${pct}%)...`;
            }
          : null,
      });

      els.exportProgressBar.style.width = '100%';
      els.headerSaveBtn.textContent = '保存中...';
      triggerBlobDownload(blob, naming.filename);
      showToast(`「${naming.filename}」を保存しました`);
    } catch (err) {
      showToast(err.message || '画像の書き出しに失敗しました。', true);
    } finally {
      state.isExporting = false;
      els.exportProgress.hidden = true;
      els.exportProgressBar.style.width = '0%';
      els.headerSaveBtn.textContent = '表示中の補正画像を保存';
      syncLayoutVisibility();
      syncControlDisplays();
      syncQueueItemStates();
    }
  }

  async function exportAllAsZip() {
    if (state.items.length === 0 || state.isExporting) return;
    if (state.items.length === 1) {
      await exportSingleItem(state.items[0]);
      return;
    }

    state.isExporting = true;
    syncLayoutVisibility();
    syncControlDisplays();
    syncQueueItemStates();
    els.exportProgress.hidden = false;
    els.exportProgressBar.style.width = '0%';
    els.headerSaveBtn.textContent = 'ZIP生成中...';

    try {
      const now = new Date();
      // 非同期処理中の配列変更・設定変更による参照ズレを防ぐためスナップショットを固定
      const exportItems = state.items.slice();
      const exportParams = exportItems.map((it) => getEffectiveParamsForItem(it));
      const batchNames = Filename.buildBatchFilenames(exportItems, getNamingOptions(now));
      const snapshotJpegQuality = state.jpegQuality / 100.0;
      const zipEntries = [];

      for (let i = 0; i < exportItems.length; i++) {
        const item = exportItems[i];
        const nameInfo = batchNames[i];
        const params = exportParams[i];

        els.exportProgressText.textContent = `変換中 (${i + 1} / ${exportItems.length}): ${item.name}`;
        els.exportProgressBar.style.width = `${Math.round(((i + 0.5) / exportItems.length) * 90)}%`;
        els.headerSaveBtn.textContent = `ZIP生成中 (${i + 1}/${exportItems.length})...`;

        // UI描画をブロックしないよう1フレーム譲る
        await new Promise((r) => requestAnimationFrame(r));

        const hasTilt = Math.abs(params.tiltAngle || 0) >= 1e-6;
        const basePct = (i / exportItems.length) * 90;
        const slicePct = 90 / exportItems.length;

        const blob = await Processor.renderFullResolutionBlob(item.img, {
          ...params,
          mimeType: nameInfo.mimeType,
          jpegQuality: snapshotJpegQuality,
          onProgress: hasTilt
            ? (p) => {
                els.exportProgressBar.style.width = `${Math.round(basePct + p * slicePct)}%`;
              }
            : null,
        });
        const buffer = await blob.arrayBuffer();
        zipEntries.push({
          name: nameInfo.filename,
          data: new Uint8Array(buffer),
          date: now,
        });
      }

      els.exportProgressText.textContent = 'ZIP アーカイブを生成中...';
      els.exportProgressBar.style.width = '96%';
      els.headerSaveBtn.textContent = 'ZIP圧縮中...';
      const zipBlob = Zip.createZipBlob(zipEntries);
      const zipName = `monokuro_marutt_${Filename.formatTimestamp12(now)}.zip`;

      els.exportProgressBar.style.width = '100%';
      triggerBlobDownload(zipBlob, zipName);
      showToast(`${exportItems.length}枚の画像を「${zipName}」にまとめて保存しました`);
    } catch (err) {
      showToast(err.message || '一括ZIP出力に失敗しました。', true);
    } finally {
      state.isExporting = false;
      els.exportProgress.hidden = true;
      els.exportProgressBar.style.width = '0%';
      els.headerSaveBtn.textContent = '表示中の補正画像を保存';
      syncLayoutVisibility();
      syncControlDisplays();
      syncQueueItemStates();
    }
  }

  // ===== イベントバインディング =====
  function bindEvents() {
    // ファイル選択
    els.selectFilesBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (state.isExporting) return;
      els.fileInput.click();
    });

    els.sidebarDropZone.addEventListener('click', (e) => {
      if (e.target.closest('button') || state.isExporting) return;
      els.fileInput.click();
    });

    els.fileInput.addEventListener('change', (e) => {
      if (e.target.files && e.target.files.length > 0) {
        ingestFiles(e.target.files);
      }
      e.target.value = '';
    });

    // サンプル画像読み込み（サイドバー・中央空状態の共通ハンドラ）
    const handleLoadSample = async (e) => {
      e.stopPropagation();
      if (state.isExporting) return;
      try {
        const sampleFile = await Processor.generateSamplePhotoFile();
        await ingestFiles([sampleFile]);
      } catch (err) {
        showToast(err.message || 'サンプル画像の読み込みに失敗しました。', true);
      }
    };
    els.loadSampleBtn.addEventListener('click', handleLoadSample);

    // 中央ステージ空状態ガイド操作
    els.stageEmptyState.addEventListener('click', (e) => {
      if (e.target.closest('button') || state.isExporting) return;
      els.fileInput.click();
    });
    els.stageSelectFilesBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (state.isExporting) return;
      els.fileInput.click();
    });
    els.stageLoadSampleBtn.addEventListener('click', handleLoadSample);
    els.stageOpenHelpBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (typeof els.helpDialog.showModal === 'function' && !els.helpDialog.open) {
        els.helpDialog.showModal();
      }
    });

    // 全クリア
    els.clearAllBtn.addEventListener('click', () => {
      if (state.isExporting || state.items.length === 0) return;
      clearAllItems();
      showToast('読み込み済み画像をすべてクリアしました');
    });

    // グローバル ドラッグ＆ドロップ（モーダル展開中・書き出し中は取り込みを抑止しつつブラウザ遷移も防止）
    const hideGlobalDropOverlay = () => {
      state.dragDepth = 0;
      els.globalDropOverlay.classList.remove('is-visible');
      els.globalDropOverlay.setAttribute('aria-hidden', 'true');
    };

    window.addEventListener('dragenter', (e) => {
      if (!e.dataTransfer || !Array.from(e.dataTransfer.types).includes('Files')) return;
      e.preventDefault();
      if (isAnyModalOpen() || state.isExporting) {
        hideGlobalDropOverlay();
        return;
      }
      state.dragDepth++;
      els.globalDropOverlay.classList.add('is-visible');
      els.globalDropOverlay.setAttribute('aria-hidden', 'false');
    });

    window.addEventListener('dragover', (e) => {
      if (!e.dataTransfer || !Array.from(e.dataTransfer.types).includes('Files')) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = isAnyModalOpen() || state.isExporting ? 'none' : 'copy';
    });

    window.addEventListener('dragleave', (e) => {
      if (!e.dataTransfer || !Array.from(e.dataTransfer.types).includes('Files')) return;
      e.preventDefault();
      if (e.relatedTarget === null) {
        hideGlobalDropOverlay();
        return;
      }
      state.dragDepth = Math.max(0, state.dragDepth - 1);
      if (state.dragDepth === 0) {
        hideGlobalDropOverlay();
      }
    });

    window.addEventListener('dragend', hideGlobalDropOverlay);

    window.addEventListener('drop', (e) => {
      if (!e.dataTransfer || !Array.from(e.dataTransfer.types).includes('Files')) {
        hideGlobalDropOverlay();
        return;
      }
      e.preventDefault();
      hideGlobalDropOverlay();
      if (isAnyModalOpen()) return;
      if (state.isExporting) {
        showToast('書き出し処理の完了後に画像を追加してください', true);
        return;
      }
      if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        ingestFiles(e.dataTransfer.files);
      }
    });

    // クリップボード貼付 (Ctrl+V)（モーダル展開中・テキスト入力フォーカス時はテキスト貼付を優先）
    window.addEventListener('paste', (e) => {
      if (isAnyModalOpen() || isTextInputFocused()) return;
      const items = e.clipboardData && e.clipboardData.items;
      if (!items) return;

      const imageBlobs = [];
      for (const clipItem of items) {
        if (clipItem.kind === 'file' && clipItem.type.startsWith('image/')) {
          const blob = clipItem.getAsFile();
          if (blob) {
            imageBlobs.push({
              blob,
              mime: (blob.type || clipItem.type || '').toLowerCase(),
            });
          }
        }
      }

      if (imageBlobs.length === 0) return;
      e.preventDefault();
      if (state.isExporting) {
        showToast('書き出し処理の完了後に画像を追加してください', true);
        return;
      }

      const pastedFiles = imageBlobs.map(({ blob, mime }) => {
        const isSupported = SUPPORTED_TYPES.has(mime);
        const ext =
          mime === 'image/jpeg' || mime === 'image/jpg'
            ? 'jpg'
            : mime === 'image/webp'
            ? 'webp'
            : mime === 'image/png'
            ? 'png'
            : (mime.split('/')[1] || 'bin').replace(/[^a-z0-9]/g, '') || 'bin';
        const filename = isSupported
          ? `clipboard_${String(state.pasteCounter++).padStart(2, '0')}.${ext}`
          : `clipboard_unsupported.${ext}`;
        return new File([blob], filename, { type: mime || 'image/png' });
      });

      ingestFiles(pastedFiles);
    });

    // キーボードショートカット（モーダル展開中・テキスト入力フォーカス時は無効化）
    window.addEventListener('keydown', (e) => {
      if (isAnyModalOpen()) return;
      if (e.key === 'Alt') {
        state.altKeyDown = true;
        if (!state.isBrushPainting) {
          if (state.lastCursorClient) {
            updateBrushCursorVisual(state.lastCursorClient.x, state.lastCursorClient.y, true);
          } else {
            els.brushCursor.classList.toggle('is-restore', getEffectiveBrushMode(true) === 'restore');
          }
        }
        return;
      }

      if (isTextInputFocused()) return;

      const active = getActiveItem();
      const mod = e.ctrlKey || e.metaKey;

      // Ctrl+Z / Cmd+Z (Undo) & Ctrl+Shift+Z / Cmd+Shift+Z / Ctrl+Y (Redo)
      if (mod && !e.altKey && active && active.splitLayerEnabled) {
        const keyLower = e.key.toLowerCase();
        if (keyLower === 'z' && !e.shiftKey) {
          e.preventDefault();
          undoMask();
          return;
        }
        if ((keyLower === 'z' && e.shiftKey) || keyLower === 'y') {
          e.preventDefault();
          redoMask();
          return;
        }
      }

      if (mod || e.altKey) return;

      // W: 白飛び確認オーバーレイ ON/OFF
      if (e.key === 'w' || e.key === 'W') {
        if (state.items.length === 0) return;
        state.showHighlight = !state.showHighlight;
        syncControlDisplays();
        renderActivePreview();
        return;
      }

      // [ / ]: ブラシサイズの縮小・拡大
      if ((e.key === '[' || e.key === ']') && active && active.splitLayerEnabled) {
        e.preventDefault();
        const delta = state.brushSize <= 30 ? 5 : 10;
        const nextSize = Processor.clamp(
          e.key === '[' ? state.brushSize - delta : state.brushSize + delta,
          10,
          200
        );
        state.brushSize = nextSize;
        syncControlDisplays();
        if (state.lastCursorClient) {
          updateBrushCursorVisual(state.lastCursorClient.x, state.lastCursorClient.y);
        }
      }
    });

    window.addEventListener('keyup', (e) => {
      if (e.key === 'Alt') {
        state.altKeyDown = false;
        if (!state.isBrushPainting) {
          if (state.lastCursorClient) {
            updateBrushCursorVisual(state.lastCursorClient.x, state.lastCursorClient.y, false);
          } else {
            els.brushCursor.classList.toggle('is-restore', getEffectiveBrushMode(false) === 'restore');
          }
        }
      }
    });

    window.addEventListener('blur', () => {
      state.altKeyDown = false;
      state.lastCursorClient = null;
      els.brushCursor.classList.toggle('is-restore', getEffectiveBrushMode(false) === 'restore');
      if (!state.isBrushPainting) {
        hideBrushCursor();
      }
    });

    // プレビュー表示モード切替
    document.querySelectorAll('[data-view-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-view-mode');
        state.viewMode = mode;
        els.compareStage.setAttribute('data-mode', mode);
        document.querySelectorAll('[data-view-mode]').forEach((b) => {
          const active = b === btn;
          b.classList.toggle('active', active);
          b.setAttribute('aria-pressed', String(active));
        });
        syncControlDisplays();
      });
    });

    // 白飛び確認オーバーレイ
    els.highlightToggle.addEventListener('change', () => {
      state.showHighlight = els.highlightToggle.checked;
      syncControlDisplays();
      renderActivePreview();
    });

    // 一括処理モード切替
    document.querySelectorAll('[data-batch-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-batch-mode');
        setBatchMode(mode);

        if (state.batchMode === 'per-image-auto') {
          const active = getActiveItem();
          if (active) {
            state.screenStrength =
              active.manualScreenStrength !== null ? active.manualScreenStrength : active.autoScreenStrength;
          }
        }
        syncControlDisplays();
        renderActivePreview();
        syncQueueItemStates();
      });
    });

    // グレースケール化トグル（ON 時は元画像表示も Rec.709 白黒へ同期）
    els.grayscaleToggle.addEventListener('change', () => {
      state.grayscale = els.grayscaleToggle.checked;
      const active = getActiveItem();
      if (active) {
        renderBeforeCanvas(active);
      }
      renderActivePreview();
    });

    // 初期補正に戻す（選択中の画像のみ再計算し、他の画像の手動調整は保持）
    els.reAutoBtn.addEventListener('click', () => {
      if (state.isExporting) return;
      const active = getActiveItem();
      if (!active) return;

      const switchedFromBatch = state.batchMode === 'apply-current' && state.items.length > 1;
      if (switchedFromBatch) {
        setBatchMode('per-image-auto');
      }
      resetSliderStoppers();
      state.shadowLift = 0;
      recomputeAutoForItem(active, true);
      state.screenStrength = active.autoScreenStrength;
      syncControlDisplays();
      renderActivePreview();
      syncQueueItemStates();
      if (switchedFromBatch) {
        showToast(`各画像ごとの補正へ切り替え、表示中の画像に初期補正を再適用しました（スクリーン強度 ${state.screenStrength}%）`);
      } else {
        showToast(`表示中の画像に初期補正を再適用しました（スクリーン強度 ${state.screenStrength}%）`);
      }
    });

    // 共通: モーダル背景クリック閉じ（モーダル内のテキスト選択ドラッグ終了での誤閉鎖を防止）
    const openModalDialog = (dialog) => {
      if (dialog && typeof dialog.showModal === 'function' && !dialog.open) {
        dialog.showModal();
      }
    };
    const bindDialogBackdropClose = (dialog) => {
      if (!dialog) return;
      let startedOnBackdrop = false;
      dialog.addEventListener('pointerdown', (e) => {
        if (e.target !== dialog) {
          startedOnBackdrop = false;
          return;
        }
        const rect = dialog.getBoundingClientRect();
        startedOnBackdrop =
          e.clientX < rect.left ||
          e.clientX > rect.right ||
          e.clientY < rect.top ||
          e.clientY > rect.bottom;
      });
      dialog.addEventListener('click', (e) => {
        if (startedOnBackdrop && e.target === dialog) {
          dialog.close();
        }
        startedOnBackdrop = false;
      });
    };

    // 全ての設定を初期化（別窓モーダルで警告・確認）
    els.resetAllSettingsBtn.addEventListener('click', () => {
      if (state.isExporting) return;
      if (typeof els.resetAllDialog.showModal === 'function') {
        openModalDialog(els.resetAllDialog);
      } else if (window.confirm('全ての設定を初期状態に戻しますか？この操作は元に戻せません。')) {
        resetAllSettings();
      }
    });
    els.closeResetAllBtn.addEventListener('click', () => els.resetAllDialog.close());
    els.cancelResetAllBtn.addEventListener('click', () => els.resetAllDialog.close());
    els.confirmResetAllBtn.addEventListener('click', () => {
      els.resetAllDialog.close();
      resetAllSettings();
    });
    bindDialogBackdropClose(els.resetAllDialog);

    // スクリーン強度スライダー（200%ストッパー：200%未満からのドラッグ・キー押下は200%で一旦停止し、離して再操作で201〜300%を解放）
    els.screenSlider.addEventListener('pointerdown', () => {
      screenAllowOver200 = state.screenStrength >= 200;
    });
    els.screenSlider.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'PageUp' || e.key === 'End') {
        if (!e.repeat) {
          screenAllowOver200 = state.screenStrength >= 200;
        }
      }
    });
    els.screenSlider.addEventListener('change', () => {
      if (state.screenStrength < 200) screenAllowOver200 = false;
    });
    els.screenSlider.addEventListener('input', () => {
      let nextVal = Number(els.screenSlider.value);
      if (!screenAllowOver200 && nextVal > 200) {
        nextVal = 200;
        els.screenSlider.value = '200';
      }
      state.screenStrength = nextVal;
      const active = getActiveItem();
      if (active && (state.batchMode === 'per-image-auto' || state.items.length <= 1)) {
        active.manualScreenStrength = state.screenStrength;
      }
      syncControlDisplays();
      renderActivePreview();
      if (state.items.length > 0) syncQueueItemStates();
    });

    // 白の丸め込み閾値スライダー（現在のスクリーン強度を維持し、白丸め変化を直接確認できる）
    els.whiteThresholdSlider.addEventListener('input', () => {
      state.whiteThreshold = Number(els.whiteThresholdSlider.value);
      syncControlDisplays();
      renderActivePreview();
    });

    // シャドウ持ち上げスライダー（100%ストッパー：100%未満からのドラッグ・キー押下は100%で一旦停止し、離して再操作で101〜200%を解放）
    els.shadowLiftSlider.addEventListener('pointerdown', () => {
      shadowAllowOver100 = state.shadowLift >= 100;
    });
    els.shadowLiftSlider.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'PageUp' || e.key === 'End') {
        if (!e.repeat) {
          shadowAllowOver100 = state.shadowLift >= 100;
        }
      }
    });
    els.shadowLiftSlider.addEventListener('change', () => {
      if (state.shadowLift < 100) shadowAllowOver100 = false;
    });
    els.shadowLiftSlider.addEventListener('input', () => {
      let nextVal = Number(els.shadowLiftSlider.value);
      if (!shadowAllowOver100 && nextVal > 100) {
        nextVal = 100;
        els.shadowLiftSlider.value = '100';
      }
      state.shadowLift = nextVal;
      syncControlDisplays();
      renderActivePreview();
    });

    // 部分消し込み（2層分割）トグル
    els.splitLayerToggle.addEventListener('change', () => {
      if (state.isExporting) return;
      const active = getActiveItem();
      if (!active) return;
      active.splitLayerEnabled = els.splitLayerToggle.checked;
      if (active.splitLayerEnabled) {
        ensureItemMask(active);
      }
      syncControlDisplays();
      renderActivePreview();
      syncQueueItemStates();
    });

    // 層配分スライダー（左:ベース / 右:調整層の割合）
    els.splitRatioSlider.addEventListener('input', () => {
      if (state.isExporting) return;
      const active = getActiveItem();
      if (!active) return;
      active.splitRatio = 100 - Number(els.splitRatioSlider.value);
      syncControlDisplays();
      renderActivePreview();
    });

    // ブラシ設定スライダー
    els.brushSizeSlider.addEventListener('input', () => {
      state.brushSize = Number(els.brushSizeSlider.value);
      syncControlDisplays();
    });
    els.brushHardnessSlider.addEventListener('input', () => {
      state.brushHardness = Number(els.brushHardnessSlider.value);
      syncControlDisplays();
    });
    els.brushOpacitySlider.addEventListener('input', () => {
      state.brushOpacity = Number(els.brushOpacitySlider.value);
      syncControlDisplays();
    });

    // マスク表示オーバーレイ
    els.maskOverlayToggle.addEventListener('change', () => {
      state.showMaskOverlay = els.maskOverlayToggle.checked;
      renderActivePreview();
    });

    // マスク Undo / Redo / リセット
    els.maskUndoBtn.addEventListener('click', () => undoMask());
    els.maskRedoBtn.addEventListener('click', () => redoMask());
    els.maskResetBtn.addEventListener('click', () => resetMask());

    // 自動補正 上位パーセンタイル N% スライダー
    els.autoPercentileSlider.addEventListener('input', () => {
      state.autoPercentile = Number(els.autoPercentileSlider.value);
      recomputeAllAutoValues(false);
      syncControlDisplays();
      renderActivePreview();
      if (state.items.length > 0) syncQueueItemStates();
    });

    // 出力形式
    document.querySelectorAll('[data-format]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.outputFormat = btn.getAttribute('data-format');
        document.querySelectorAll('[data-format]').forEach((b) => {
          const active = b === btn;
          b.classList.toggle('active', active);
          b.setAttribute('aria-pressed', String(active));
        });
        syncLayoutVisibility();
        updateNamingPreview();
      });
    });

    // JPEG 品質
    els.jpegQualitySlider.addEventListener('input', () => {
      state.jpegQuality = Number(els.jpegQualitySlider.value);
      els.jpegQualityValue.textContent = `${state.jpegQuality}%`;
    });

    // 命名入力
    els.prefixInput.addEventListener('input', () => {
      state.prefix = els.prefixInput.value;
      updateNamingPreview();
    });
    els.suffixInput.addEventListener('input', () => {
      state.suffix = els.suffixInput.value;
      updateNamingPreview();
    });

    els.timestampToggle.addEventListener('change', () => {
      state.includeTimestamp = els.timestampToggle.checked;
      updateNamingPreview();
    });

    document.querySelectorAll('[data-ts-pos]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.timestampPosition = btn.getAttribute('data-ts-pos');
        document.querySelectorAll('[data-ts-pos]').forEach((b) => {
          const active = b === btn;
          b.classList.toggle('active', active);
          b.setAttribute('aria-pressed', String(active));
        });
        updateNamingPreview();
      });
    });

    els.separatorToggle.addEventListener('change', () => {
      state.useSeparator = els.separatorToggle.checked;
      updateNamingPreview();
    });

    // ダウンロード実行
    els.downloadBtn.addEventListener('click', () => {
      if (state.items.length === 1) {
        exportSingleItem(state.items[0]);
      } else if (state.items.length > 1) {
        exportAllAsZip();
      }
    });

    els.downloadSingleBtn.addEventListener('click', () => {
      const active = getActiveItem();
      if (active) exportSingleItem(active);
    });

    els.headerSaveBtn.addEventListener('click', () => {
      const active = getActiveItem();
      if (active) exportSingleItem(active);
    });

    // 右端 折りたたみメニュー（出力・ファイル設定・UI設定 統合）開閉
    const setDrawerOpen = (isOpen) => {
      const focusWasInside = !isOpen && els.exportDrawerBody.contains(document.activeElement);
      state.activeDrawerTab = isOpen ? 'export' : null;
      els.exportDrawer.classList.toggle('is-open', isOpen);
      els.exportDrawerBody.inert = !isOpen;
      els.exportDrawerBody.setAttribute('aria-hidden', String(!isOpen));
      els.exportDrawerTab.classList.toggle('is-active', isOpen);
      els.exportDrawerTab.setAttribute('aria-expanded', String(isOpen));
      if (focusWasInside) {
        els.exportDrawerTab.focus();
      }
    };

    els.exportDrawerTab.addEventListener('click', () => {
      setDrawerOpen(state.activeDrawerTab === null);
    });
    els.closeExportDrawerBtn.addEventListener('click', () => setDrawerOpen(false));
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && state.activeDrawerTab !== null && !isAnyModalOpen()) {
        setDrawerOpen(false);
      }
    });

    // ダークモード切替（localStorage に保存）
    const applyDarkMode = (enabled, persist = true) => {
      state.darkMode = Boolean(enabled);
      document.documentElement.setAttribute('data-theme', state.darkMode ? 'dark' : 'light');
      els.darkModeToggle.checked = state.darkMode;
      if (persist) {
        try {
          localStorage.setItem('monokuro_theme', state.darkMode ? 'dark' : 'light');
        } catch (_) {
          // file:// 等でストレージ利用不可時は無視
        }
      }
      renderActivePreview();
    };
    els.darkModeToggle.addEventListener('change', () => {
      applyDarkMode(els.darkModeToggle.checked, true);
    });
    try {
      const savedTheme = localStorage.getItem('monokuro_theme');
      if (savedTheme === 'dark') {
        applyDarkMode(true, false);
      }
    } catch (_) {
      // 無視
    }

    // このツールについてダイアログ
    els.aboutBtn.addEventListener('click', () => openModalDialog(els.aboutDialog));
    els.closeAboutBtn.addEventListener('click', () => els.aboutDialog.close());
    bindDialogBackdropClose(els.aboutDialog);

    // ===== 画像の傾き補正（折りたたみパネル・0°スナップ・案A外側マスク） =====
    const setTiltDragging = (dragging) => {
      if (tiltSettleTimer) {
        clearTimeout(tiltSettleTimer);
        tiltSettleTimer = null;
      }
      const wasDragging = state.isTiltDragging;
      if (wasDragging !== dragging) {
        state.isTiltDragging = dragging;
        applyStageTiltLayout();
        if (wasDragging && !dragging) {
          // ドラッグ終了時に切り抜き後の実領域で白飛び率・暗部チェック・タグ背景輝度を再集計
          renderActivePreview();
        }
      }
    };

    const flashTiltDragging = (durationMs = 450) => {
      setTiltDragging(true);
      tiltSettleTimer = setTimeout(() => {
        tiltSettleTimer = null;
        if (!tiltPointerDragging) {
          state.isTiltDragging = false;
          applyStageTiltLayout();
          renderActivePreview();
        }
      }, durationMs);
    };

    const updateActiveTiltAngle = (nextDeg, allowSnap = false) => {
      if (state.isExporting) return;
      const active = getActiveItem();
      if (!active) return;
      const bounds = getTiltBoundsForItem(active);
      let val = Number(nextDeg) || 0;
      if (allowSnap && Math.abs(val) <= 0.4) {
        val = 0;
      }
      val = Processor.clamp(Math.round(val * 10) / 10, -bounds.maxAngleDeg, bounds.maxAngleDeg);
      if (Math.abs(val) < 0.05) val = 0;
      active.tiltAngle = val;
      syncControlDisplays();
      applyStageTiltLayout();
      syncQueueItemStates();
    };

    els.tiltPanel.addEventListener('toggle', () => {
      state.isTiltPanelOpen = els.tiltPanel.open;
      if (!state.isTiltPanelOpen) {
        tiltPointerDragging = false;
        setTiltDragging(false);
      }
      applyStageTiltLayout();
    });

    els.tiltSlider.addEventListener('pointerdown', () => {
      if (els.tiltSlider.disabled || state.isExporting) return;
      tiltPointerDragging = true;
      setTiltDragging(true);
    });

    const endTiltSliderDrag = () => {
      if (!tiltPointerDragging) return;
      tiltPointerDragging = false;
      setTiltDragging(false);
    };
    window.addEventListener('pointerup', endTiltSliderDrag);
    window.addEventListener('pointercancel', endTiltSliderDrag);
    window.addEventListener('blur', endTiltSliderDrag);

    els.tiltSlider.addEventListener('input', () => {
      if (state.isExporting) return;
      const raw = Number(els.tiltSlider.value);
      if (!tiltPointerDragging) {
        // キーボード操作（←/→）時も一時的に9×9グリッド＆外側マスクを表示
        flashTiltDragging(450);
      }
      updateActiveTiltAngle(raw, tiltPointerDragging);
    });

    els.tiltSlider.addEventListener('change', () => {
      if (tiltPointerDragging) {
        endTiltSliderDrag();
      }
    });

    // -0.1° / +0.1° 微調整ボタン（スナップなしで 0.1° 単位の細かな角度を設定可能）
    const nudgeTilt = (delta) => {
      if (state.isExporting) return;
      const active = getActiveItem();
      if (!active) return;
      flashTiltDragging(450);
      updateActiveTiltAngle((active.tiltAngle || 0) + delta, false);
    };
    els.tiltDecBtn.addEventListener('click', () => nudgeTilt(-0.1));
    els.tiltIncBtn.addEventListener('click', () => nudgeTilt(0.1));

    // 数値タップで 0.0° リセット
    els.tiltAngleResetBtn.addEventListener('click', () => {
      if (state.isExporting) return;
      const active = getActiveItem();
      if (!active || Math.abs(active.tiltAngle || 0) < 0.05) return;
      setTiltDragging(false);
      updateActiveTiltAngle(0, false);
      renderActivePreview();
      showToast('画像の傾きを 0.0° にリセットしました');
    });

    // 角度範囲 ±30° 拡張オプション
    els.tiltRange30Toggle.addEventListener('change', () => {
      if (state.isExporting) return;
      state.tiltRange30 = els.tiltRange30Toggle.checked;
      const active = getActiveItem();
      if (active) {
        const bounds = getTiltBoundsForItem(active);
        if (Math.abs(active.tiltAngle || 0) > bounds.maxAngleDeg) {
          active.tiltAngle = Processor.clamp(active.tiltAngle, -bounds.maxAngleDeg, bounds.maxAngleDeg);
        }
      }
      syncControlDisplays();
      applyStageTiltLayout();
      renderActivePreview();
      if (state.items.length > 0) syncQueueItemStates();
    });

    // 切り抜き方式切替（比率維持 / 最大面積）
    document.querySelectorAll('[data-crop-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (state.isExporting) return;
        const active = getActiveItem();
        if (!active) return;
        const mode = btn.getAttribute('data-crop-mode');
        active.tiltCropMode = mode === 'max-area' ? 'max-area' : 'keep-aspect';
        const bounds = getTiltBoundsForItem(active);
        if (Math.abs(active.tiltAngle || 0) > bounds.maxAngleDeg) {
          active.tiltAngle = Processor.clamp(active.tiltAngle, -bounds.maxAngleDeg, bounds.maxAngleDeg);
        }
        syncControlDisplays();
        applyStageTiltLayout();
        renderActivePreview();
        syncQueueItemStates();
      });
    });

    // ステージ幅・ウィンドウサイズ変化に合わせてフレームサイズを再計算
    if (typeof ResizeObserver === 'function') {
      const stageObserver = new ResizeObserver(() => {
        if (getActiveItem()) applyStageTiltLayout();
      });
      stageObserver.observe(els.compareStage);
    }
    window.addEventListener('resize', () => {
      if (getActiveItem()) applyStageTiltLayout();
    });

    // ヘルプダイアログ
    els.helpBtn.addEventListener('click', () => openModalDialog(els.helpDialog));
    els.closeHelpBtn.addEventListener('click', () => els.helpDialog.close());
    bindDialogBackdropClose(els.helpDialog);

    // 部分消し込み（2層分割）説明ダイアログ
    els.splitLayerHelpBtn.addEventListener('click', () => openModalDialog(els.splitLayerHelpDialog));
    els.closeSplitLayerHelpBtn.addEventListener('click', () => els.splitLayerHelpDialog.close());
    bindDialogBackdropClose(els.splitLayerHelpDialog);
  }

  // ===== 初期化 =====
  function init() {
    initStageInteractions();
    bindEvents();
    syncLayoutVisibility();
    syncControlDisplays();
    updateNamingPreview();
    drawToneCurve();
    updateBlackCrushDisplay(null);
  }

  init();
})();
