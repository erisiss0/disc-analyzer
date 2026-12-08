/**
 * 挽晝驅動盤分析器 — 瀏覽器端 PP-OCRv4 (ONNX Runtime Web + esearch-ocr) 懶載入與智慧 ROI 辨識封裝。
 * 零 API Key、零後端、WASM 單執行緒執行，可在 GitHub Pages / Cloudflare Pages 無 COOP/COEP 運作。
 */

import { parseOcrBoxesToDisc } from './disc_parser.js';
import { normalizeDisc, validateDisc } from './validator.js';

let ocrEnginePromise = null;

async function fetchWithCacheAndProgress(url, cacheName, label, onPartProgress) {
  let cache = null;
  if (typeof caches !== 'undefined') {
    try {
      cache = await caches.open(cacheName);
      const cached = await cache.match(url);
      if (cached) {
        const buf = await cached.arrayBuffer();
        onPartProgress?.(1, 1, `${label}（快取命中）`, { cacheHit: true });
        return buf;
      }
    } catch {
      cache = null;
    }
  }

  const resp = await fetch(url, { mode: 'cors' });
  if (!resp.ok) {
    throw new Error(`下載 ${label} 失敗（HTTP ${resp.status}）`);
  }

  const total = Number(resp.headers.get('content-length')) || 0;
  let buffer;

  if (resp.body && typeof resp.body.getReader === 'function') {
    const reader = resp.body.getReader();
    const chunks = [];
    let loaded = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      loaded += value.byteLength;
      onPartProgress?.(loaded, total || loaded, `下載 ${label}...`);
    }
    const merged = new Uint8Array(loaded);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    buffer = merged.buffer;
  } else {
    buffer = await resp.arrayBuffer();
    onPartProgress?.(buffer.byteLength, buffer.byteLength, `下載 ${label}...`);
  }

  if (cache) {
    try {
      await cache.put(
        url,
        new Response(buffer.slice(0), {
          status: 200,
          headers: { 'Content-Type': resp.headers.get('content-type') || 'application/octet-stream' },
        })
      );
    } catch {
      // Cache API 配額滿或跨網域限制時靜默忽略，仍繼續執行
    }
  }

  return buffer;
}

/**
 * 單例懶載入 ONNX Runtime Web + esearch-ocr + PP-OCRv4 模型（約 15.1 MB，首次下載後快取於瀏覽器）。
 * @param {object} config
 * @param {(info: {phase: string, progress: number, message: string, code?: string, params?: object}) => void} [onProgress]
 * @returns {Promise<object>}
 */
export async function initLocalOcr(config, onProgress) {
  if (ocrEnginePromise) return ocrEnginePromise;

  ocrEnginePromise = (async () => {
    const cdn = config?.ocrCdn;
    if (!cdn) {
      const err = new Error('設定檔缺少 ocrCdn 區段');
      err.code = 'OCR_CONFIG_MISSING_CDN';
      err.params = {};
      throw err;
    }

    onProgress?.({
      phase: 'downloading',
      progress: 0.02,
      message: '載入 ONNX Runtime Web 與 OCR 引擎...',
      code: 'OCR_ENGINE_LOADING',
      params: {},
    });

    const [ortMod, esearchMod] = await Promise.all([
      import(/* @vite-ignore */ cdn.ortModuleUrl),
      import(/* @vite-ignore */ cdn.esearchOcrUrl),
    ]);
    const ort = ortMod.default && ortMod.InferenceSession ? ortMod : ortMod;
    if (!ort?.env?.wasm) {
      const err = new Error('ONNX Runtime Web 模組格式異常');
      err.code = 'OCR_ENGINE_BAD_MODULE';
      err.params = {};
      throw err;
    }

    // 強制單執行緒與停用 worker proxy，確保無 COOP/COEP header 之靜態頁面不觸發 SharedArrayBuffer 錯誤
    ort.env.wasm.wasmPaths = cdn.ortWasmDir;
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;

    const weights = { det: 0.3, rec: 0.68, dict: 0.02 };
    const partProgress = { det: 0, rec: 0, dict: 0 };
    let lastPartKey = 'det';
    let lastCacheHit = false;
    const emitTotal = (msg) => {
      const total =
        partProgress.det * weights.det + partProgress.rec * weights.rec + partProgress.dict * weights.dict;
      onProgress?.({
        phase: 'downloading',
        progress: Math.min(0.95, total),
        message: msg,
        code: 'OCR_MODEL_DOWNLOADING',
        params: { partKey: lastPartKey },
        cacheHit: lastCacheHit,
      });
    };

    const [detBytes, recBytes, dictBytes] = await Promise.all([
      fetchWithCacheAndProgress(cdn.detModelUrl, cdn.cacheName, '文字偵測模型 (4.6 MB)', (loaded, total, msg, meta) => {
        lastPartKey = 'det';
        lastCacheHit = Boolean(meta?.cacheHit);
        partProgress.det = total > 0 ? loaded / total : 0;
        emitTotal(msg);
      }),
      fetchWithCacheAndProgress(cdn.recModelUrl, cdn.cacheName, '文字辨識模型 (10.5 MB)', (loaded, total, msg, meta) => {
        lastPartKey = 'rec';
        lastCacheHit = Boolean(meta?.cacheHit);
        partProgress.rec = total > 0 ? loaded / total : 0;
        emitTotal(msg);
      }),
      fetchWithCacheAndProgress(cdn.dictUrl, cdn.cacheName, '簡繁字典', (loaded, total, msg, meta) => {
        lastPartKey = 'dict';
        lastCacheHit = Boolean(meta?.cacheHit);
        partProgress.dict = total > 0 ? loaded / total : 0;
        emitTotal(msg);
      }),
    ]);

    const dictText = new TextDecoder('utf-8').decode(dictBytes);

    onProgress?.({
      phase: 'initializing',
      progress: 0.97,
      message: '正在初始化本地 WASM 推理引擎...',
      code: 'OCR_WASM_INITIALIZING',
      params: {},
    });

    const engine = await esearchMod.init({
      ort,
      ortOption: { executionProviders: ['wasm'] },
      det: { input: detBytes },
      rec: { input: recBytes, decodeDic: dictText, imgh: 48 },
    });

    onProgress?.({
      phase: 'ready',
      progress: 1,
      message: '本地 OCR 引擎就緒',
      code: 'OCR_ENGINE_READY',
      params: {},
    });
    return engine;
  })().catch((err) => {
    ocrEnginePromise = null;
    throw err;
  });

  return ocrEnginePromise;
}

async function decodeImageSource(file) {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file);
    return {
      source: bitmap,
      origWidth: bitmap.width,
      origHeight: bitmap.height,
      cleanup: () => bitmap.close?.(),
    };
  }
  const objUrl = URL.createObjectURL(file);
  const img = await new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => {
      const err = new Error('無法讀取圖片內容');
      err.code = 'OCR_IMAGE_DECODE_FAILED';
      err.params = {};
      reject(err);
    };
    el.src = objUrl;
  });
  return {
    source: img,
    origWidth: img.naturalWidth || img.width,
    origHeight: img.naturalHeight || img.height,
    cleanup: () => URL.revokeObjectURL(objUrl),
  };
}

function renderSourceRegionToCanvas(source, origWidth, origHeight, box = { x0: 0, x1: 1, y0: 0, y1: 1 }, isCropped = false, maxEdge = 1280) {
  const sx = Math.max(0, Math.floor(origWidth * box.x0));
  const sy = Math.max(0, Math.floor(origHeight * box.y0));
  const sw = Math.max(1, Math.min(origWidth - sx, Math.floor(origWidth * box.x1) - sx));
  const sh = Math.max(1, Math.min(origHeight - sy, Math.floor(origHeight * box.y1) - sy));

  let w = sw;
  let h = sh;
  if (isCropped && sw < 480) {
    const scale = 640 / sw;
    w = 640;
    h = Math.max(1, Math.round(sh * scale));
  }
  const longest = Math.max(w, h);
  if (longest > maxEdge) {
    const scale = maxEdge / longest;
    w = Math.max(1, Math.round(w * scale));
    h = Math.max(1, Math.round(h * scale));
  }

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, w, h);
  return canvas;
}

/**
 * 將 ZZZ 黑底白字／橘黃強化字（#E89D1E）轉為高對比「白底純黑字」供 PP-OCRv4 辨識。
 * @param {HTMLCanvasElement} srcCanvas
 * @returns {HTMLCanvasElement}
 */
function createInvertedHighContrastCanvas(srcCanvas) {
  const outCanvas = document.createElement('canvas');
  outCanvas.width = srcCanvas.width;
  outCanvas.height = srcCanvas.height;
  const outCtx = outCanvas.getContext('2d');
  const srcCtx = srcCanvas.getContext('2d');
  const imgData = srcCtx.getImageData(0, 0, srcCanvas.width, srcCanvas.height);
  const data = imgData.data;

  const low = 60;
  const high = 205;
  const span = high - low;

  for (let i = 0; i < data.length; i += 4) {
    const v = Math.max(data[i], data[i + 1], data[i + 2]);
    let stretched;
    if (v <= low) {
      stretched = 0;
    } else if (v >= high) {
      stretched = 255;
    } else {
      stretched = Math.round(((v - low) / span) * 255);
    }
    const inv = 255 - stretched;
    data[i] = inv;
    data[i + 1] = inv;
    data[i + 2] = inv;
    data[i + 3] = 255;
  }

  outCtx.putImageData(imgData, 0, 0);
  return outCanvas;
}

function scoreParsedDisc(parsed) {
  if (!parsed || !parsed.disc || !parsed.validation) return -Infinity;
  const { disc, validation } = parsed;
  let score = 0;
  if (validation.status === 'ok') score += 1000;
  else if (validation.status === 'warning') score += 100;

  if (disc.setId && disc.slot) score += 100;
  else if (disc.setId || disc.slot) score += 30;

  if (disc.mainStat?.type && !validation.fieldIssues?.mainStat) score += 200;
  else if (disc.mainStat?.type) score += 50;

  const issueSubs = new Set(validation.fieldIssues?.substats || []);
  const validSubsCount = (disc.substats || []).filter(
    (s, idx) => Boolean(s?.type) && !issueSubs.has(idx) && validation.substatRolls?.[idx] !== null
  ).length;
  score += validSubsCount * 100;

  score -= (validation.warnings?.length || 0) * 15;
  return score;
}

const yieldToMain = () => new Promise((resolve) => setTimeout(resolve, 0));

async function runOcrAndParseCanvas(engine, canvas, config) {
  await yieldToMain();
  const res = await engine.ocr(canvas);
  const items = Array.isArray(res?.src) ? res.src : [];
  return parseOcrBoxesToDisc(items, config);
}

/**
 * 對單張圖片檔執行瀏覽器本地 OCR 與驅動盤解析（原圖裁切、黑底反相高對比與多候選 ROI 智慧擇優）。
 * @param {File} file
 * @param {object} config
 * @param {(info: {phase: string, progress: number, message: string}) => void} [onProgress]
 */
export async function recognizeDiscFromFile(file, config, onProgress) {
  let cleanup = () => {};
  try {
    const engine = await initLocalOcr(config, onProgress);
    const decoded = await decodeImageSource(file);
    cleanup = decoded.cleanup;
    const { source, origWidth, origHeight } = decoded;

    const isWideScreenshot = origHeight > 0 && origWidth / origHeight >= 1.45 && origWidth >= 900;
    // 優先僅擷取上方 64%（跳過底部「套裝效果」6~7 行無用文字），未達 ok 再退回完整高度
    const candidateRegions = isWideScreenshot
      ? [
          { box: { x0: 0.28, x1: 0.55, y0: 0.06, y1: 0.63 }, isCropped: true, usedRoi: true },
          { box: { x0: 0.55, x1: 1.0, y0: 0.04, y1: 0.63 }, isCropped: true, usedRoi: true },
          { box: { x0: 0.28, x1: 0.55, y0: 0.06, y1: 0.94 }, isCropped: true, usedRoi: true },
          { box: { x0: 0.55, x1: 1.0, y0: 0.04, y1: 0.96 }, isCropped: true, usedRoi: true },
          { box: { x0: 0, x1: 1, y0: 0, y1: 1 }, isCropped: false, usedRoi: false },
        ]
      : [
          { box: { x0: 0, x1: 1, y0: 0, y1: 0.64 }, isCropped: true, usedRoi: false },
          { box: { x0: 0, x1: 1, y0: 0, y1: 1 }, isCropped: false, usedRoi: false },
        ];

    let bestCandidate = null;
    let bestScore = -Infinity;

    for (const region of candidateRegions) {
      const origCanvas = renderSourceRegionToCanvas(
        source,
        origWidth,
        origHeight,
        region.box,
        region.isCropped,
        1280
      );

      const invCanvas = createInvertedHighContrastCanvas(origCanvas);
      const invParsed = await runOcrAndParseCanvas(engine, invCanvas, config);
      const invScore = scoreParsedDisc(invParsed);
      if (invScore > bestScore) {
        bestScore = invScore;
        bestCandidate = { parsed: invParsed, usedRoi: region.usedRoi };
      }
      if (invParsed.validation.status === 'ok') {
        break;
      }

      await yieldToMain();
      const rawParsed = await runOcrAndParseCanvas(engine, origCanvas, config);
      const rawScore = scoreParsedDisc(rawParsed);
      if (rawScore > bestScore) {
        bestScore = rawScore;
        bestCandidate = { parsed: rawParsed, usedRoi: region.usedRoi };
      }
      if (rawParsed.validation.status === 'ok') {
        break;
      }
    }

    const chosen = bestCandidate.parsed;
    return {
      ok: true,
      disc: chosen.disc,
      validation: chosen.validation,
      rawLineCount: chosen.rawLineCount,
      ocrRawRows: chosen.disc.ocrRawRows || [],
      usedRoi: bestCandidate.usedRoi,
    };
  } catch (err) {
    const fallbackDisc = normalizeDisc(
      {
        isDisc: false,
        source: 'ocr',
        note: `本地辨識異常：${err?.message || String(err)}`,
        ocrRawRows: [],
      },
      config
    );
    const validation = validateDisc(fallbackDisc, config);
    fallbackDisc.validation = validation;
    return {
      ok: false,
      disc: fallbackDisc,
      validation,
      rawLineCount: 0,
      ocrRawRows: [],
      usedRoi: false,
      error: err?.message || String(err),
      errorCode: err?.code || 'OCR_RECOGNIZE_FAILED',
      errorParams: err?.params || {},
    };
  } finally {
    cleanup();
  }
}
