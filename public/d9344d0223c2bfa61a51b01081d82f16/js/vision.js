/**
 * Local book-cover visual feature extraction & cosine similarity matching.
 * Zero external API cost; works identically in Browser Canvas and Node tests.
 *
 * Feature vector layout (339 dimensions, L2 normalized):
 *  - Overlapping Spatial HSV Color Histogram (5 regions x 20 bins = 100 dims)
 *  - Soft-binned Sobel Edge Orientation Histogram (4x4 cells x 8 bins = 128 dims, L2-Hys)
 *  - 2D DCT Low-Frequency Structural Descriptor (8x8 minus DC = 63 dims)
 *  - Spatial Opponent-Chromaticity Layout Grid (4x4 cells x 3 channels = 48 dims)
 */

export const FEATURE_DIM = 339;
export const WORK_SIZE = 64;
export const DEFAULT_MATCH_THRESHOLD = 0.62;
export const HIGH_CONFIDENCE_THRESHOLD = 0.78;

const DCT_N = 32;
const DCT_K = 8;

// Precompute 1D DCT-II cosine table for N=32, K=8
const DCT_COS = (() => {
  const table = new Float32Array(DCT_K * DCT_N);
  for (let k = 0; k < DCT_K; k += 1) {
    const scale = k === 0 ? Math.sqrt(1 / DCT_N) : Math.sqrt(2 / DCT_N);
    for (let n = 0; n < DCT_N; n += 1) {
      table[k * DCT_N + n] = scale * Math.cos((Math.PI * (2 * n + 1) * k) / (2 * DCT_N));
    }
  }
  return table;
})();

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function l2Normalize(arr) {
  let sumSq = 0;
  for (let i = 0; i < arr.length; i += 1) {
    sumSq += arr[i] * arr[i];
  }
  if (sumSq <= 1e-12) return arr;
  const inv = 1 / Math.sqrt(sumSq);
  for (let i = 0; i < arr.length; i += 1) {
    arr[i] *= inv;
  }
  return arr;
}

function l2HysNormalize(arr, clip = 0.25) {
  l2Normalize(arr);
  for (let i = 0; i < arr.length; i += 1) {
    if (arr[i] > clip) arr[i] = clip;
    else if (arr[i] < -clip) arr[i] = -clip;
  }
  return l2Normalize(arr);
}

/**
 * Area-averaged resample of an RGBA buffer ROI into 64x64 RGB float arrays.
 */
function resampleRoiTo64(rgba, width, height, cropRatio = 0.88) {
  const ratio = clamp(Number(cropRatio) || 0.88, 0.3, 1.0);
  const roiW = Math.max(1, width * ratio);
  const roiH = Math.max(1, height * ratio);
  const roiX = (width - roiW) * 0.5;
  const roiY = (height - roiH) * 0.5;

  const rOut = new Float32Array(WORK_SIZE * WORK_SIZE);
  const gOut = new Float32Array(WORK_SIZE * WORK_SIZE);
  const bOut = new Float32Array(WORK_SIZE * WORK_SIZE);

  const stepX = roiW / WORK_SIZE;
  const stepY = roiH / WORK_SIZE;

  for (let y = 0; y < WORK_SIZE; y += 1) {
    const sy0 = Math.max(0, Math.floor(roiY + y * stepY));
    const sy1 = Math.min(height, Math.max(sy0 + 1, Math.ceil(roiY + (y + 1) * stepY)));
    for (let x = 0; x < WORK_SIZE; x += 1) {
      const sx0 = Math.max(0, Math.floor(roiX + x * stepX));
      const sx1 = Math.min(width, Math.max(sx0 + 1, Math.ceil(roiX + (x + 1) * stepX)));
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let count = 0;
      for (let sy = sy0; sy < sy1; sy += 1) {
        const rowOffset = sy * width * 4;
        for (let sx = sx0; sx < sx1; sx += 1) {
          const idx = rowOffset + sx * 4;
          sr += rgba[idx];
          sg += rgba[idx + 1];
          sb += rgba[idx + 2];
          count += 1;
        }
      }
      const outIdx = y * WORK_SIZE + x;
      const inv = count > 0 ? 1 / count : 0;
      rOut[outIdx] = sr * inv;
      gOut[outIdx] = sg * inv;
      bOut[outIdx] = sb * inv;
    }
  }

  return { r: rOut, g: gOut, b: bOut };
}

function rgbToHsv(r, g, b) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  const s = max <= 1e-6 ? 0 : d / max;
  let h = 0;
  if (d > 1e-6) {
    if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
    else if (max === gn) h = ((bn - rn) / d + 2) / 6;
    else h = ((rn - gn) / d + 4) / 6;
  }
  return { h, s, v: max };
}

/**
 * Extract 339-dim L2-normalized book-cover feature vector from RGBA pixels.
 * @param {Uint8ClampedArray|Uint8Array} rgba
 * @param {number} width
 * @param {number} height
 * @param {{ cropRatio?: number }} [options]
 * @returns {Float32Array}
 */
export function extractCoverFeatureFromRGBA(rgba, width, height, options = {}) {
  const { cropRatio = 0.88 } = options;
  if (![width,height,width*height*4].every(n => Number.isSafeInteger(n) && n > 0) ||
      !(rgba instanceof Uint8Array || rgba instanceof Uint8ClampedArray) ||
      rgba.length !== width*height*4 || !Number.isFinite(cropRatio) || cropRatio <= 0 || cropRatio > 1) {
    throw new Error('圖片尺寸或 RGBA 資料無效');
  }
  const { r, g, b } = resampleRoiTo64(rgba, width, height, cropRatio);
  const nPixels = WORK_SIZE * WORK_SIZE;

  // Luminance and exposure normalization
  const lum = new Float32Array(nPixels);
  let meanL = 0;
  for (let i = 0; i < nPixels; i += 1) {
    const l = 0.299 * r[i] + 0.587 * g[i] + 0.114 * b[i];
    lum[i] = l;
    meanL += l;
  }
  meanL /= nPixels;

  let varL = 0;
  for (let i = 0; i < nPixels; i += 1) {
    const d = lum[i] - meanL;
    varL += d * d;
  }
  if (varL / nPixels < 4) throw new Error("書封細節不足，請重新拍攝");
  const stdL = Math.max(12, Math.sqrt(varL / nPixels));

  const lumNorm = new Float32Array(nPixels);
  const rNorm = new Float32Array(nPixels);
  const gNorm = new Float32Array(nPixels);
  const bNorm = new Float32Array(nPixels);
  const exposureGain = 128 / Math.max(18, meanL);

  for (let i = 0; i < nPixels; i += 1) {
    lumNorm[i] = clamp((lum[i] - meanL) / (2.5 * stdL) + 0.5, 0, 1);
    rNorm[i] = clamp(r[i] * exposureGain, 0, 255);
    gNorm[i] = clamp(g[i] * exposureGain, 0, 255);
    bNorm[i] = clamp(b[i] * exposureGain, 0, 255);
  }

  // 1. Overlapping Spatial HSV Color Histogram (5 regions x 20 bins = 100 dims)
  const regions = [
    [0, 0, 64, 64],
    [0, 0, 40, 40],
    [24, 0, 64, 40],
    [0, 24, 40, 64],
    [24, 24, 64, 64],
  ];
  const hsvBlock = new Float32Array(100);
  for (let rIdx = 0; rIdx < regions.length; rIdx += 1) {
    const [x0, y0, x1, y1] = regions[rIdx];
    const base = rIdx * 20;
    const area = (x1 - x0) * (y1 - y0);
    for (let y = y0; y < y1; y += 1) {
      const row = y * WORK_SIZE;
      for (let x = x0; x < x1; x += 1) {
        const p = row + x;
        const { h, s } = rgbToHsv(rNorm[p], gNorm[p], bNorm[p]);
        // 12 soft hue bins weighted by saturation
        const hPos = h * 12;
        const h0 = Math.floor(hPos) % 12;
        const h1 = (h0 + 1) % 12;
        const hf = hPos - Math.floor(hPos);
        const w = 0.15 + s;
        hsvBlock[base + h0] += w * (1 - hf);
        hsvBlock[base + h1] += w * hf;

        // 4 saturation bins
        const sBin = Math.min(3, Math.floor(s * 4));
        hsvBlock[base + 12 + sBin] += 1;

        // 4 normalized-luminance bins
        const lBin = Math.min(3, Math.floor(lumNorm[p] * 4));
        hsvBlock[base + 16 + lBin] += 1;
      }
    }
    const invArea = 1 / area;
    for (let k = 0; k < 20; k += 1) {
      hsvBlock[base + k] *= invArea;
    }
  }
  l2Normalize(hsvBlock);

  // 2. Soft-binned Sobel Edge Orientation Histogram (4x4 cells x 8 bins = 128 dims)
  const hogBlock = new Float32Array(128);
  const cellSize = 16;
  for (let y = 1; y < WORK_SIZE - 1; y += 1) {
    for (let x = 1; x < WORK_SIZE - 1; x += 1) {
      const tl = lumNorm[(y - 1) * WORK_SIZE + (x - 1)];
      const tc = lumNorm[(y - 1) * WORK_SIZE + x];
      const tr = lumNorm[(y - 1) * WORK_SIZE + (x + 1)];
      const ml = lumNorm[y * WORK_SIZE + (x - 1)];
      const mr = lumNorm[y * WORK_SIZE + (x + 1)];
      const bl = lumNorm[(y + 1) * WORK_SIZE + (x - 1)];
      const bc = lumNorm[(y + 1) * WORK_SIZE + x];
      const br = lumNorm[(y + 1) * WORK_SIZE + (x + 1)];

      const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
      const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
      const mag = Math.hypot(gx, gy);
      if (mag <= 1e-5) continue;

      let angle = Math.atan2(gy, gx);
      if (angle < 0) angle += Math.PI;
      if (angle >= Math.PI) angle -= Math.PI;

      const binPos = (angle / Math.PI) * 8;
      const b0 = Math.floor(binPos) % 8;
      const b1 = (b0 + 1) % 8;
      const bf = binPos - Math.floor(binPos);

      // Soft bilinear spatial voting across 4x4 grid
      const cx = (x + 0.5) / cellSize - 0.5;
      const cy = (y + 0.5) / cellSize - 0.5;
      const ix0 = Math.floor(cx);
      const iy0 = Math.floor(cy);
      const fx = cx - ix0;
      const fy = cy - iy0;

      for (let dy = 0; dy <= 1; dy += 1) {
        const iy = iy0 + dy;
        if (iy < 0 || iy >= 4) continue;
        const wy = dy === 0 ? 1 - fy : fy;
        for (let dx = 0; dx <= 1; dx += 1) {
          const ix = ix0 + dx;
          if (ix < 0 || ix >= 4) continue;
          const wx = dx === 0 ? 1 - fx : fx;
          const weight = mag * wx * wy;
          const cellBase = (iy * 4 + ix) * 8;
          hogBlock[cellBase + b0] += weight * (1 - bf);
          hogBlock[cellBase + b1] += weight * bf;
        }
      }
    }
  }
  l2HysNormalize(hogBlock, 0.25);

  // 3. 2D DCT Low-Frequency Structural Descriptor (32x32 -> 8x8 minus DC = 63 dims)
  const small = new Float32Array(DCT_N * DCT_N);
  for (let y = 0; y < DCT_N; y += 1) {
    const sy = y * 2;
    for (let x = 0; x < DCT_N; x += 1) {
      const sx = x * 2;
      small[y * DCT_N + x] =
        0.25 *
        (lumNorm[sy * WORK_SIZE + sx] +
          lumNorm[sy * WORK_SIZE + sx + 1] +
          lumNorm[(sy + 1) * WORK_SIZE + sx] +
          lumNorm[(sy + 1) * WORK_SIZE + sx + 1]);
    }
  }

  // Separable 2D DCT: rows first (DCT_N x DCT_K), then cols (DCT_K x DCT_K)
  const rowTmp = new Float32Array(DCT_N * DCT_K);
  for (let y = 0; y < DCT_N; y += 1) {
    const rowOffset = y * DCT_N;
    for (let u = 0; u < DCT_K; u += 1) {
      const cosOffset = u * DCT_N;
      let sum = 0;
      for (let x = 0; x < DCT_N; x += 1) {
        sum += small[rowOffset + x] * DCT_COS[cosOffset + x];
      }
      rowTmp[y * DCT_K + u] = sum;
    }
  }

  const dctBlock = new Float32Array(63);
  let dIdx = 0;
  for (let v = 0; v < DCT_K; v += 1) {
    const cosOffset = v * DCT_N;
    for (let u = 0; u < DCT_K; u += 1) {
      if (u === 0 && v === 0) continue; // skip DC
      let sum = 0;
      for (let y = 0; y < DCT_N; y += 1) {
        sum += rowTmp[y * DCT_K + u] * DCT_COS[cosOffset + y];
      }
      dctBlock[dIdx] = sum;
      dIdx += 1;
    }
  }
  l2Normalize(dctBlock);

  // 4. Spatial Opponent-Chromaticity Layout Grid (4x4 x 3 = 48 dims)
  const layoutBlock = new Float32Array(48);
  for (let cy = 0; cy < 4; cy += 1) {
    for (let cx = 0; cx < 4; cx += 1) {
      let sRG = 0;
      let sYB = 0;
      let sL = 0;
      const yStart = cy * 16;
      const xStart = cx * 16;
      for (let y = yStart; y < yStart + 16; y += 1) {
        const row = y * WORK_SIZE;
        for (let x = xStart; x < xStart + 16; x += 1) {
          const p = row + x;
          sRG += (rNorm[p] - gNorm[p]) / 255;
          sYB += (2 * bNorm[p] - rNorm[p] - gNorm[p]) / 510;
          sL += lumNorm[p] - 0.5;
        }
      }
      const base = (cy * 4 + cx) * 3;
      layoutBlock[base] = sRG / 256;
      layoutBlock[base + 1] = sYB / 256;
      layoutBlock[base + 2] = sL / 256;
    }
  }
  l2Normalize(layoutBlock);

  // Combine weighted blocks & global L2 normalize
  const feature = new Float32Array(FEATURE_DIM);
  let offset = 0;
  for (let i = 0; i < hsvBlock.length; i += 1) feature[offset++] = hsvBlock[i] * 0.95;
  for (let i = 0; i < hogBlock.length; i += 1) feature[offset++] = hogBlock[i] * 1.15;
  for (let i = 0; i < dctBlock.length; i += 1) feature[offset++] = dctBlock[i] * 1.0;
  for (let i = 0; i < layoutBlock.length; i += 1) feature[offset++] = layoutBlock[i] * 0.9;

  validateVector(feature);
  return l2Normalize(feature);
}

/**
 * Browser helper: extract feature + thumbnail Data URL from a Canvas or Image/Video element.
 */
export function extractCoverFromDrawable(drawable, options = {}) {
  const { cropRatio = 0.88, thumbWidth = 160 } = options;
  const srcW = drawable.videoWidth || drawable.naturalWidth || drawable.width;
  const srcH = drawable.videoHeight || drawable.naturalHeight || drawable.height;
  if (!srcW || !srcH) {
    throw new Error('無法讀取影像尺寸');
  }

  // Draw to bounded working canvas for fast pixel readback on mobile Safari
  const maxSide = 320;
  const scale = Math.min(1, maxSide / Math.max(srcW, srcH));
  const w = Math.max(64, Math.round(srcW * scale));
  const h = Math.max(64, Math.round(srcH * scale));

  const workCanvas = document.createElement('canvas');
  workCanvas.width = w;
  workCanvas.height = h;
  const ctx = workCanvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(drawable, 0, 0, w, h);
  const imageData = ctx.getImageData(0, 0, w, h);
  const vector = extractCoverFeatureFromRGBA(imageData.data, w, h, { cropRatio });

  // Generate cropped thumbnail for UI preview
  const roiW = Math.round(w * cropRatio);
  const roiH = Math.round(h * cropRatio);
  const roiX = Math.round((w - roiW) * 0.5);
  const roiY = Math.round((h - roiH) * 0.5);

  const tScale = thumbWidth / Math.max(1, roiW);
  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = Math.max(64, Math.round(roiW * tScale));
  thumbCanvas.height = Math.max(64, Math.round(roiH * tScale));
  const tCtx = thumbCanvas.getContext('2d');
  tCtx.drawImage(
    workCanvas,
    roiX,
    roiY,
    roiW,
    roiH,
    0,
    0,
    thumbCanvas.width,
    thumbCanvas.height
  );
  const thumbnailDataUrl = thumbCanvas.toDataURL('image/jpeg', 0.72);

  return {
    vector,
    quantized: quantizeVectorToBase64(vector),
    thumbnailDataUrl,
  };
}

function bytesToBase64(bytes) {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function base64ToBytes(b64) {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

/**
 * Compact Int8 quantization -> Base64 (~452 chars per 339-dim vector) for local storage.
 */
function validateVector(vec) {
  if (vec?.length !== 339 || typeof vec.every !== 'function' || !vec.every(Number.isFinite) || !vec.some(x => x !== 0)) {
    throw new Error('書封向量無效');
  }
}

export function quantizeVectorToBase64(vec) {
  validateVector(vec);
  const bytes = new Uint8Array(vec.length);
  for (let i = 0; i < vec.length; i += 1) {
    const q = Math.round(clamp(vec[i], -1, 1) * 127);
    bytes[i] = q & 0xff;
  }
  return bytesToBase64(bytes);
}

export function dequantizeBase64ToVector(b64) {
  if (!/^[A-Za-z0-9+/]{452}$/.test(b64)) throw new Error('書封編碼無效');
  const bytes = base64ToBytes(b64);
  const vec = new Float32Array(bytes.length);
  for (let i = 0; i < bytes.length; i += 1) {
    const signed = bytes[i] > 127 ? bytes[i] - 256 : bytes[i];
    vec[i] = signed / 127;
  }
  validateVector(vec);
  return l2Normalize(vec);
}

export function cosineSimilarity(vecA, vecB) {
  if (!vecA || !vecB || vecA.length !== vecB.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < vecA.length; i += 1) {
    dot += vecA[i] * vecB[i];
    normA += vecA[i] * vecA[i];
    normB += vecB[i] * vecB[i];
  }
  const denom = Math.sqrt(normA * normB);
  if (!Number.isFinite(dot) || !Number.isFinite(denom) || denom <= 1e-12) return 0;
  return clamp(dot / denom, -1, 1);
}

export function similarityToPercent(sim) {
  return Math.round(clamp(sim, 0, 1) * 100);
}

export function getConfidenceLevel(sim) {
  if (sim >= HIGH_CONFIDENCE_THRESHOLD) return 'high';
  if (sim >= DEFAULT_MATCH_THRESHOLD) return 'medium';
  return 'low';
}

/**
 * Match query feature vector against catalog entries with 1-3 samples each.
 * Returns Top-K candidates sorted by best sample cosine similarity descending.
 * Never auto-commits; UI must ask staff to tap a candidate to confirm.
 */
export function matchCoverCandidates(queryVec, catalogEntries, options = {}) {
  const { topK = 3, minScore = 0 } = options;
  const results = [];

  for (const entry of catalogEntries || []) {
    const samples = Array.isArray(entry.samples) ? entry.samples : [];
    if (samples.length === 0) continue;

    let bestSim = -1;
    let bestSampleIndex = 0;
    for (let i = 0; i < samples.length; i += 1) {
      let sVec = samples[i];
      try {
        if (typeof sVec === 'string') sVec = dequantizeBase64ToVector(sVec);
        validateVector(sVec);
      } catch { continue; }
      const sim = cosineSimilarity(queryVec, sVec);
      if (sim > bestSim) {
        bestSim = sim;
        bestSampleIndex = i;
      }
    }

    if (similarityToPercent(bestSim) > 0 && bestSim >= minScore) {
      results.push({
        sku: entry.sku,
        isbn: entry.isbn || '',
        title: entry.title,
        price: entry.price,
        stock: entry.stock,
        reserved: entry.reserved || 0,
        culture_coin_eligible: Boolean(entry.culture_coin_eligible),
        thumbnailDataUrl: entry.thumbnailDataUrl || '',
        similarity: bestSim,
        confidencePercent: similarityToPercent(bestSim),
        confidenceLevel: getConfidenceLevel(bestSim),
        sampleCount: samples.length,
        bestSampleIndex,
      });
    }
  }

  results.sort((a, b) => b.similarity - a.similarity);
  return results.slice(0, topK);
}
