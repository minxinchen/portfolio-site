/**
 * Dual-track scanner controller for iPhone Safari & desktop browsers:
 * - Track A: Real-time barcode/ISBN decoding (native BarcodeDetector with direct-canvas ZXing fallback)
 * - Track A2: Multi-stage high-resolution photo barcode decoding (multi-scale, ROI crops, contrast stretch, 90° rotation)
 * - Track B: Local book-cover capture from live camera or uploaded/captured photo
 */

import { extractCoverFromDrawable } from './vision.js';

const WANTED_NATIVE_FORMATS = ['ean_13', 'ean_8', 'code_128', 'upc_a', 'qr_code'];

export const BARCODE_NOT_FOUND_MESSAGE =
  '這張照片裡沒有偵測到清楚的條碼。條碼通常在書本背面，請拉近對準條碼再拍一次，或直接點「開啟鏡頭掃條碼」。';

export const PHOTO_BARCODE_SCALES = [1200, 1800, 800];

export const BOOK_BARCODE_ROIS = [
  { name: 'center-band', x: 0.05, y: 0.25, w: 0.9, h: 0.5, maxDim: 1200 },
  { name: 'bottom-half', x: 0.0, y: 0.45, w: 1.0, h: 0.55, maxDim: 1200 },
  { name: 'bottom-right', x: 0.4, y: 0.4, w: 0.6, h: 0.6, maxDim: 1400 },
  { name: 'bottom-left', x: 0.0, y: 0.4, w: 0.6, h: 0.6, maxDim: 1400 },
  { name: 'bottom-right-tight', x: 0.52, y: 0.52, w: 0.48, h: 0.48, maxDim: 1600 },
  { name: 'bottom-left-tight', x: 0.0, y: 0.52, w: 0.48, h: 0.48, maxDim: 1600 },
  { name: 'top-half', x: 0.0, y: 0.0, w: 1.0, h: 0.55, maxDim: 1200 },
];

export async function createNativeBarcodeDetector() {
  if (typeof window === 'undefined' || typeof window.BarcodeDetector !== 'function') {
    return null;
  }
  try {
    if (typeof window.BarcodeDetector.getSupportedFormats !== 'function') return null;
    const supported = await window.BarcodeDetector.getSupportedFormats();
    const matched = WANTED_NATIVE_FORMATS.filter((f) => supported.includes(f));
    if (!matched.includes('ean_13')) return null;
    return new window.BarcodeDetector({ formats: matched });
  } catch {
    return null;
  }
}

function getZxingNamespace() {
  if (typeof window !== 'undefined' && window.ZXing) return window.ZXing;
  if (typeof globalThis !== 'undefined' && globalThis.ZXing) return globalThis.ZXing;
  return null;
}

export function createZxingHints(zxing = getZxingNamespace()) {
  const hints = new Map();
  if (!zxing) return hints;
  const { BarcodeFormat, DecodeHintType } = zxing;
  if (DecodeHintType && BarcodeFormat) {
    const formats = [
      BarcodeFormat.EAN_13,
      BarcodeFormat.EAN_8,
      BarcodeFormat.CODE_128,
      BarcodeFormat.UPC_A,
      BarcodeFormat.QR_CODE,
    ].filter((f) => f !== undefined);
    if (formats.length > 0) {
      hints.set(DecodeHintType.POSSIBLE_FORMATS, formats);
    }
    hints.set(DecodeHintType.TRY_HARDER, true);
  }
  return hints;
}

export function createZxingReader() {
  const zxing = getZxingNamespace();
  if (!zxing || !zxing.BrowserMultiFormatReader) {
    return null;
  }
  const hints = createZxingHints(zxing);
  return new zxing.BrowserMultiFormatReader(hints, 220);
}

export function createZxingMultiFormatReader(zxing = getZxingNamespace()) {
  if (
    !zxing ||
    !zxing.MultiFormatReader ||
    !zxing.RGBLuminanceSource ||
    !zxing.BinaryBitmap ||
    !zxing.HybridBinarizer
  ) {
    return null;
  }
  const reader = new zxing.MultiFormatReader();
  reader.setHints(createZxingHints(zxing));
  return reader;
}

export function rgbaToGrayscale(rgba, width, height) {
  const len = width * height;
  const gray = new Uint8ClampedArray(len);
  for (let i = 0, p = 0; p < len; i += 4, p += 1) {
    if (rgba[i + 3] === 0) {
      gray[p] = 255;
    } else {
      gray[p] = (306 * rgba[i] + 601 * rgba[i + 1] + 117 * rgba[i + 2] + 512) >> 10;
    }
  }
  return gray;
}

export function stretchContrastGrayscale(gray) {
  const len = gray.length;
  if (len === 0) return gray;
  const hist = new Uint32Array(256);
  for (let i = 0; i < len; i += 1) {
    hist[gray[i]] += 1;
  }

  const lowDrop = Math.floor(len * 0.02);
  const highDrop = Math.floor(len * 0.02);
  let acc = 0;
  let lo = 0;
  let hi = 255;

  for (let v = 0; v < 256; v += 1) {
    acc += hist[v];
    if (acc > lowDrop) {
      lo = v;
      break;
    }
  }
  acc = 0;
  for (let v = 255; v >= 0; v -= 1) {
    acc += hist[v];
    if (acc > highDrop) {
      hi = v;
      break;
    }
  }

  const range = hi - lo;
  if (range < 8) return gray;
  if (lo <= 5 && hi >= 250) return gray;

  const out = new Uint8ClampedArray(len);
  const scale = 255 / range;
  for (let i = 0; i < len; i += 1) {
    const val = (gray[i] - lo) * scale;
    out[i] = val <= 0 ? 0 : val >= 255 ? 255 : Math.round(val);
  }
  return out;
}

export function rotateGrayscale90(gray, width, height) {
  const outW = height;
  const outH = width;
  const out = new Uint8ClampedArray(width * height);
  for (let y = 0; y < height; y += 1) {
    const rowOff = y * width;
    const dstX = height - 1 - y;
    for (let x = 0; x < width; x += 1) {
      out[x * outW + dstX] = gray[rowOff + x];
    }
  }
  return { data: out, width: outW, height: outH };
}

function decodeLuminanceWithZxing(gray, width, height, reader, zxing = getZxingNamespace()) {
  if (!reader || !zxing || width < 16 || height < 16) return null;
  const { RGBLuminanceSource, BinaryBitmap, HybridBinarizer, GlobalHistogramBinarizer } = zxing;
  const source = new RGBLuminanceSource(gray, width, height);
  const binarizers = [HybridBinarizer];
  if (GlobalHistogramBinarizer) binarizers.push(GlobalHistogramBinarizer);

  for (const Binarizer of binarizers) {
    try {
      const bitmap = new BinaryBitmap(new Binarizer(source));
      const result = reader.decodeWithState(bitmap);
      if (result && typeof result.getText === 'function') {
        const code = String(result.getText() || '').trim();
        if (code) {
          return {
            code,
            format: String(result.getBarcodeFormat?.() ?? 'ZXING'),
            engine: 'ZXing',
          };
        }
      }
    } catch {
      // Not found with this binarizer
    } finally {
      try {
        reader.reset();
      } catch {
        // Ignore cleanup errors
      }
    }
  }
  return null;
}

function tryDecodeGrayVariants(gray, width, height, reader, zxing, { tryRotate = true, tryContrast = true } = {}) {
  const direct = decodeLuminanceWithZxing(gray, width, height, reader, zxing);
  if (direct) return direct;

  let stretched = null;
  if (tryContrast) {
    stretched = stretchContrastGrayscale(gray);
    if (stretched !== gray) {
      const res = decodeLuminanceWithZxing(stretched, width, height, reader, zxing);
      if (res) return res;
    }
  }

  if (tryRotate) {
    const rot = rotateGrayscale90(gray, width, height);
    const resRot = decodeLuminanceWithZxing(rot.data, rot.width, rot.height, reader, zxing);
    if (resRot) return resRot;

    if (tryContrast && stretched && stretched !== gray) {
      const rotStretched = rotateGrayscale90(stretched, width, height);
      const resRotStretched = decodeLuminanceWithZxing(
        rotStretched.data,
        rotStretched.width,
        rotStretched.height,
        reader,
        zxing
      );
      if (resRotStretched) return resRotStretched;
    }
  }

  return null;
}

function computeTargetDimensions(srcW, srcH, maxDim) {
  const maxSide = Math.max(srcW, srcH);
  if (maxSide <= maxDim) return { width: Math.round(srcW), height: Math.round(srcH) };
  const scale = maxDim / maxSide;
  return {
    width: Math.max(16, Math.round(srcW * scale)),
    height: Math.max(16, Math.round(srcH * scale)),
  };
}

function uniqueScalesForImage(srcW, srcH, scales = PHOTO_BARCODE_SCALES) {
  const maxSide = Math.max(srcW, srcH);
  const seen = new Set();
  const dims = [];
  for (const maxDim of scales) {
    const d = computeTargetDimensions(srcW, srcH, maxDim);
    const key = `${d.width}x${d.height}`;
    if (!seen.has(key)) {
      seen.add(key);
      dims.push({ ...d, maxDim });
    }
    if (maxSide <= maxDim && dims.length > 0) {
      // Also allow smaller scale if later entry is smaller than native
      continue;
    }
  }
  return dims;
}

function cropAndScaleGrayscale(srcGray, srcW, srcH, roi, maxDim) {
  const sx = Math.max(0, Math.min(srcW - 1, Math.floor(roi.x * srcW)));
  const sy = Math.max(0, Math.min(srcH - 1, Math.floor(roi.y * srcH)));
  const sw = Math.max(1, Math.min(srcW - sx, Math.ceil(roi.w * srcW)));
  const sh = Math.max(1, Math.min(srcH - sy, Math.ceil(roi.h * srcH)));

  const { width: dw, height: dh } = computeTargetDimensions(sw, sh, maxDim);
  const out = new Uint8ClampedArray(dw * dh);

  if (dw === sw && dh === sh) {
    for (let y = 0; y < dh; y += 1) {
      const srcOff = (sy + y) * srcW + sx;
      out.set(srcGray.subarray(srcOff, srcOff + dw), y * dw);
    }
    return { data: out, width: dw, height: dh };
  }

  // Area-averaged downsampling preserves crisp 1D bar edges without aliasing
  const stepX = sw / dw;
  const stepY = sh / dh;
  for (let y = 0; y < dh; y += 1) {
    const y0 = sy + Math.floor(y * stepY);
    const y1 = Math.min(sy + sh, Math.max(y0 + 1, sy + Math.ceil((y + 1) * stepY)));
    for (let x = 0; x < dw; x += 1) {
      const x0 = sx + Math.floor(x * stepX);
      const x1 = Math.min(sx + sw, Math.max(x0 + 1, sx + Math.ceil((x + 1) * stepX)));
      let sum = 0;
      let count = 0;
      for (let py = y0; py < y1; py += 1) {
        const rowOff = py * srcW;
        for (let px = x0; px < x1; px += 1) {
          sum += srcGray[rowOff + px];
          count += 1;
        }
      }
      out[y * dw + x] = count > 0 ? Math.round(sum / count) : 255;
    }
  }
  return { data: out, width: dw, height: dh };
}

/**
 * Pure RGBA multi-stage barcode decoder (multi-scale + book-back ROIs + contrast stretch + 90° rotation).
 * Works identically in browser and Node.js unit tests.
 */
export function decodeBarcodeFromRgba(rgba, width, height, options = {}) {
  const zxing = options.zxing || getZxingNamespace();
  const reader = createZxingMultiFormatReader(zxing);
  if (!reader) return null;

  const fullGray = rgbaToGrayscale(rgba, width, height);

  // Stage 1: Full-frame multi-scale (1200 -> 1800 -> 800)
  const scaleTargets = uniqueScalesForImage(width, height, options.scales || PHOTO_BARCODE_SCALES);
  for (const target of scaleTargets) {
    const scaled = cropAndScaleGrayscale(
      fullGray,
      width,
      height,
      { x: 0, y: 0, w: 1, h: 1 },
      target.maxDim
    );
    const res = tryDecodeGrayVariants(scaled.data, scaled.width, scaled.height, reader, zxing, {
      tryRotate: target.maxDim !== 1800,
      tryContrast: true,
    });
    if (res) return { ...res, stage: `full-${target.maxDim}` };
  }

  // Stage 2: Targeted book-back ROIs + contrast stretch + 90° rotation
  for (const roi of options.rois || BOOK_BARCODE_ROIS) {
    const roiMaxDim = options.roiMaxDim || roi.maxDim || 1200;
    const cropped = cropAndScaleGrayscale(fullGray, width, height, roi, roiMaxDim);
    const res = tryDecodeGrayVariants(cropped.data, cropped.width, cropped.height, reader, zxing, {
      tryRotate: true,
      tryContrast: true,
    });
    if (res) return { ...res, stage: `roi-${roi.name}` };
  }

  return null;
}

async function detectWithNative(detector, source) {
  if (!detector) return null;
  try {
    const results = await detector.detect(source);
    if (results && results.length > 0 && results[0].rawValue) {
      return {
        code: String(results[0].rawValue).trim(),
        format: results[0].format || 'unknown',
        engine: 'BarcodeDetector',
      };
    }
  } catch {
    // Fall through
  }
  return null;
}

export function loadImageFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('無法讀取圖片檔案'));
    };
    img.src = url;
  });
}

async function loadOrientedDrawable(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      if (bitmap && bitmap.width > 0 && bitmap.height > 0) {
        return { drawable: bitmap, close: () => bitmap.close?.() };
      }
      bitmap?.close?.();
    } catch {
      // Fallback to Image element
    }
  }
  const img = await loadImageFile(file);
  return { drawable: img, close: () => {} };
}

/**
 * Browser Canvas multi-stage barcode decoder for high-resolution photos (e.g., iPhone 12MP).
 */
export async function decodeBarcodeFromDrawable(drawable, options = {}) {
  const srcW = drawable.naturalWidth || drawable.videoWidth || drawable.width;
  const srcH = drawable.naturalHeight || drawable.videoHeight || drawable.height;
  if (!srcW || !srcH) return null;

  const detector = options.detector !== undefined ? options.detector : await createNativeBarcodeDetector();

  // Stage 0: Fast native detector on original drawable
  const nativeFull = await detectWithNative(detector, drawable);
  if (nativeFull) return { ...nativeFull, stage: 'native-full' };

  const zxing = options.zxing || getZxingNamespace();
  const reader = createZxingMultiFormatReader(zxing);

  if (typeof document !== 'undefined' && typeof document.createElement === 'function' && reader) {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    if (ctx) {
      const renderAndDecode = async (sx, sy, sw, sh, maxDim, stageName, { tryRotate = true } = {}) => {
        const { width: dw, height: dh } = computeTargetDimensions(sw, sh, maxDim);
        canvas.width = dw;
        canvas.height = dh;
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(drawable, sx, sy, sw, sh, 0, 0, dw, dh);

        const nativeRes = await detectWithNative(detector, canvas);
        if (nativeRes) return { ...nativeRes, stage: stageName };

        const imgData = ctx.getImageData(0, 0, dw, dh);
        const gray = rgbaToGrayscale(imgData.data, dw, dh);
        const zxingRes = tryDecodeGrayVariants(gray, dw, dh, reader, zxing, {
          tryRotate,
          tryContrast: true,
        });
        if (zxingRes) return { ...zxingRes, stage: stageName };
        return null;
      };

      // Stage 1: Full-frame multi-scale (1200 -> 1800 -> 800)
      const scaleTargets = uniqueScalesForImage(srcW, srcH, options.scales || PHOTO_BARCODE_SCALES);
      for (const target of scaleTargets) {
        const res = await renderAndDecode(0, 0, srcW, srcH, target.maxDim, `full-${target.maxDim}`, {
          tryRotate: target.maxDim !== 1800,
        });
        if (res) return res;
      }

      // Stage 2: Targeted book-back ROIs + contrast stretch + 90° rotation
      for (const roi of options.rois || BOOK_BARCODE_ROIS) {
        const roiMaxDim = options.roiMaxDim || roi.maxDim || 1200;
        const sx = Math.max(0, Math.floor(roi.x * srcW));
        const sy = Math.max(0, Math.floor(roi.y * srcH));
        const sw = Math.max(16, Math.min(srcW - sx, Math.ceil(roi.w * srcW)));
        const sh = Math.max(16, Math.min(srcH - sy, Math.ceil(roi.h * srcH)));
        const res = await renderAndDecode(sx, sy, sw, sh, roiMaxDim, `roi-${roi.name}`, {
          tryRotate: true,
        });
        if (res) return res;
      }

      return null;
    }
  }

  // Fallback for environments where only BrowserMultiFormatReader is mocked
  const fallbackReader = createZxingReader();
  if (fallbackReader) {
    try {
      const result = await fallbackReader.decodeFromImageElement(drawable);
      if (result && typeof result.getText === 'function') {
        return {
          code: result.getText().trim(),
          format: String(result.getBarcodeFormat?.() ?? 'ZXING'),
          engine: 'ZXing',
        };
      }
    } catch {
      // No barcode found
    } finally {
      try {
        fallbackReader.reset();
      } catch {
        // Ignore
      }
    }
  }

  return null;
}

export async function decodeBarcodeFromFile(file) {
  const { drawable, close } = await loadOrientedDrawable(file);
  try {
    return await decodeBarcodeFromDrawable(drawable);
  } finally {
    close();
  }
}

export async function extractCoverFromFile(file, options = {}) {
  const img = await loadImageFile(file);
  return extractCoverFromDrawable(img, options);
}

export class DualTrackScanner {
  constructor(videoEl, callbacks = {}) {
    this.videoEl = videoEl;
    this.onBarcode = callbacks.onBarcode || (() => {});
    this.onStatus = callbacks.onStatus || (() => {});
    this.onError = callbacks.onError || (() => {});

    this.stream = null;
    this.running = false;
    this.barcodeActive = false;
    this.engineName = 'none';
    this._rafId = null;
    this._scanTimer = null;
    this._nativeDetector = null;
    this._zxingReader = null;
    this._multiReader = null;
    this.starting = false;
    this.generation = 0;
  }

  async start({ enableBarcode = true } = {}) {
    this.stop();

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      const msg =
        '此瀏覽器不支援即時鏡頭（iPhone Safari 請確認以 HTTPS 開啟）。請改用「拍條碼照片」或手動輸入。';
      this.onError(msg);
      return false;
    }

    const gen = this.generation;
    this.starting = true;
    try {
      this.onStatus('正在啟動後置鏡頭…');
      // iOS Safari requires playsinline + muted + autoplay before play()
      this.videoEl.setAttribute('playsinline', '');
      this.videoEl.setAttribute('webkit-playsinline', '');
      this.videoEl.muted = true;
      this.videoEl.autoplay = true;

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      });

      if (gen !== this.generation) {
        for (const track of stream.getTracks()) track.stop();
        return false;
      }
      this.stream = stream;
      this.videoEl.srcObject = stream;
      await this.videoEl.play();
      if (gen !== this.generation) return false;
      this.running = true;

      if (enableBarcode) {
        await this._startBarcodeLoop(gen);
        if (gen !== this.generation) return false;
      } else {
        this.onStatus('鏡頭已就緒，請對準書封按下拍攝');
      }
      this.starting = false;
      return true;
    } catch (err) {
      if (gen !== this.generation) return false;
      let friendly = '無法開啟鏡頭，請改用「拍條碼照片」或手動輸入。';
      if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
        friendly =
          '未取得相機權限。請在 iPhone「設定 > Safari > 相機」允許權限，或改用「拍條碼照片」。';
      } else if (err?.name === 'NotFoundError' || err?.name === 'DevicesNotFoundError') {
        friendly = '裝置上找不到可用鏡頭，請改用「拍條碼照片」或手動輸入 ISBN／書名。';
      } else if (err?.name === 'NotReadableError') {
        friendly = '鏡頭正被其他應用程式佔用，請關閉後重試，或改用拍照／相簿。';
      }
      this.onError(friendly);
      this.stop();
      return false;
    }
  }

  async _startBarcodeLoop(gen) {
    this.barcodeActive = true;
    const active = () => gen === this.generation && this.running && this.barcodeActive;
    const detector = await createNativeBarcodeDetector();
    if (!active()) return;
    this._nativeDetector = detector;
    let misses = 0;

    if (this._nativeDetector) {
      this.engineName = 'BarcodeDetector';
      this.onStatus('鏡頭已開啟 — 請將書背條碼對準中央橫線');
      const tick = async () => {
        if (!active()) return;
        if (this.videoEl.readyState >= 2) {
          try {
            const found = await this._nativeDetector.detect(this.videoEl);
            if (!active()) return;
            if (found && found.length > 0 && found[0].rawValue) {
              this._emitBarcode(found[0].rawValue, found[0].format || 'native');
            }
          } catch {
            // Continue scanning
          }
        }
        if (!active()) return;
        if (this.videoEl.readyState >= 2 && ++misses >= 8) return this._startZxing(active);
        this._scanTimer = window.setTimeout(tick, 220);
      };
      tick();
      return;
    }

    this._startZxing(active);
  }

  _startZxing(active) {
    this._zxingReader = createZxingReader();
    const zxing = getZxingNamespace();
    this._multiReader = createZxingMultiFormatReader(zxing);

    if (this._zxingReader || this._multiReader) {
      this.engineName = 'ZXing';
      this.onStatus('鏡頭已開啟 — 請將書背條碼對準中央橫線');
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      let frameCount = 0;

      const tick = () => {
        if (!active()) return;
        if (
          ctx &&
          this._multiReader &&
          this.videoEl.readyState >= 2 &&
          this.videoEl.videoWidth > 0 &&
          this.videoEl.videoHeight > 0
        ) {
          const vw = this.videoEl.videoWidth;
          const vh = this.videoEl.videoHeight;
          frameCount += 1;

          // Alternate between crisp viewfinder horizontal band and wider square crop (with 90° fallback)
          const widePass = frameCount % 3 === 0;
          const cropW = Math.round(vw * (widePass ? 0.86 : 0.88));
          const cropH = Math.round(vh * (widePass ? 0.86 : 0.54));
          const cropX = Math.round((vw - cropW) * 0.5);
          const cropY = Math.round((vh - cropH) * 0.5);
          const { width: dw, height: dh } = computeTargetDimensions(
            cropW,
            cropH,
            widePass ? 800 : 960
          );

          canvas.width = dw;
          canvas.height = dh;
          ctx.drawImage(this.videoEl, cropX, cropY, cropW, cropH, 0, 0, dw, dh);

          try {
            const imgData = ctx.getImageData(0, 0, dw, dh);
            const gray = rgbaToGrayscale(imgData.data, dw, dh);
            const decoded = tryDecodeGrayVariants(gray, dw, dh, this._multiReader, zxing, {
              tryRotate: widePass,
              tryContrast: widePass,
            });
            if (!active()) return;
            if (decoded?.code) {
              this._emitBarcode(decoded.code, decoded.format);
              return;
            }
          } catch {
            // Expected when no barcode is in frame
          }
        }
        if (active()) this._scanTimer = window.setTimeout(tick, 220);
      };
      tick();
      return;
    }

    this.engineName = 'cover-only';
    this.onStatus('鏡頭已開啟（條碼解碼引擎未載入，可使用書封比對或手動輸入）');
  }

  _emitBarcode(rawCode, format) {
    const code = String(rawCode || '').trim();
    if (!code || !this.barcodeActive) return;
    this.barcodeActive = false;
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(40);
      } catch {
        // Ignore on iOS Safari
      }
    }
    this.onBarcode({ code, format, engine: this.engineName });
  }

  captureCover(options = {}) {
    if (!this.running || !this.videoEl || this.videoEl.readyState < 2) {
      throw new Error('鏡頭尚未啟動，請先開啟鏡頭或改用拍照／相簿');
    }
    return extractCoverFromDrawable(this.videoEl, {
      cropRatio: 0.82,
      ...options,
    });
  }

  stop() {
    this.generation++;
    this.starting = false;
    this.running = false;
    this.barcodeActive = false;
    if (this._scanTimer) {
      clearTimeout(this._scanTimer);
      this._scanTimer = null;
    }
    if (this._rafId) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
    if (this._zxingReader) {
      try {
        this._zxingReader.reset();
      } catch {
        // Ignore
      }
      this._zxingReader = null;
    }
    if (this._multiReader) {
      try {
        this._multiReader.reset();
      } catch {
        // Ignore
      }
      this._multiReader = null;
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
    if (this.videoEl) {
      this.videoEl.srcObject = null;
    }
  }
}
