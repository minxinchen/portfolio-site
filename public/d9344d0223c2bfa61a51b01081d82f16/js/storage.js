/**
 * Local storage (demo ledger) and IndexedDB (cover thumbnails & vectors).
 */

import {
  MAX_COVER_SAMPLES,
  createInitialDemoState,
  normalizeCatalogItem,
  normalizeSku,
  parseCoverFeaturesJson,
  serializeCoverFeatures,
} from './domain.js';
import { dequantizeBase64ToVector } from './vision.js';

const DEMO_STATE_KEY = 'nio_ipaper_demo_state_v1';
const IDB_NAME = 'nio_ipaper_demo_covers_v1';
const IDB_STORE = 'covers';
const IDB_VERSION = 1;

const memoryCoverStore = new Map();

export function loadDemoState() {
  const raw = localStorage.getItem(DEMO_STATE_KEY);
  if (!raw) {
    const initial = createInitialDemoState();
    saveDemoState(initial);
    return initial;
  }
  const parsed = JSON.parse(raw);
  return {
    catalog: Array.isArray(parsed.catalog)
      ? parsed.catalog.map(normalizeCatalogItem)
      : [],
    inventoryLogs: Array.isArray(parsed.inventoryLogs) ? parsed.inventoryLogs : [],
    salesLogs: Array.isArray(parsed.salesLogs) ? parsed.salesLogs : [],
  };
}

export function saveDemoState(state) {
  localStorage.setItem(DEMO_STATE_KEY, JSON.stringify(state));
  return state;
}

export function resetDemoState() {
  const initial = createInitialDemoState();
  saveDemoState(initial);
  return initial;
}

function openCoverDb() {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'sku' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}


function coverKey(sku, source) {
  return JSON.stringify([source, normalizeSku(sku)]);
}

async function accessCover(key, value) {
  const db = await openCoverDb();
  const read = value === undefined;
  if (!db) {
    if (read && !key) return [...memoryCoverStore.values()];
    if (read) return memoryCoverStore.get(key) || null;
    if (value) memoryCoverStore.set(key,value);
    else memoryCoverStore.delete(key);
    return;
  }
  try {
    return await new Promise((resolve,reject) => {
      const tx = db.transaction(IDB_STORE, read ? 'readonly' : 'readwrite');
      tx.onabort = tx.onerror = () => reject(tx.error || new Error('書封快取操作中斷'));
      const store = tx.objectStore(IDB_STORE);
      const req = read ? (key ? store.get(key) : store.getAll())
        : value ? store.put(value) : store.delete(key);
      tx.oncomplete = () => resolve(req.result || null);
    });
  } finally { db.close(); }
}

export function getCoverRecord(sku, source = 'demo') {
  return accessCover(coverKey(sku,source));
}

async function getAllCoverRecords(source) {
  const all = await accessCover(null);
  return all.filter(r => r.source === source);
}

export async function saveCoverSamples(sku, samples, source = 'demo') {
  const key = coverKey(sku,source);
  const trimmed = (Array.isArray(samples) ? samples : [])
    .filter((s) => s && typeof s.q === 'string' && s.q.length > 0)
    .slice(-MAX_COVER_SAMPLES)
    .map((s, idx) => ({
      id: String(s.id || `s-${Date.now()}-${idx + 1}`),
      q: s.q,
      thumbnailDataUrl: s.thumbnailDataUrl || '',
      createdAt: s.createdAt || new Date().toISOString(),
    }));

  const record = {
    sku: key, source, itemSku:normalizeSku(sku),
    samples: trimmed,
    updatedAt: new Date().toISOString(),
  };

  await accessCover(key, trimmed.length ? record : null);
  return {
    record,
    cover_sample_count: trimmed.length,
    cover_features_json: serializeCoverFeatures(trimmed),
  };
}

export async function clearAllCoverRecords(source = 'demo') {
  for (const r of await getAllCoverRecords(source)) await accessCover(r.sku,null);
}

/**
 * Merge compact cover features from Demo catalog into IndexedDB
 * so a new device can immediately match covers without re-shooting.
 */
export async function syncCoversFromCatalog(catalog, source = 'demo', current = () => true) {
  const existingRecords = await getAllCoverRecords(source);
  const localBySku = new Map(existingRecords.map((r) => [r.itemSku, r]));

  for (const item of catalog || []) {
    const sku = normalizeSku(item.sku);
    const parsed = parseCoverFeaturesJson(item.cover_features_json);
    if (!current()) return;
    if (!parsed.samples.length && !localBySku.has(sku)) continue;

    const localRec = localBySku.get(sku);
    const localThumbByQ = new Map(
      (localRec?.samples || []).map((s) => [s.q, s.thumbnailDataUrl || ''])
    );

    const mergedSamples = parsed.samples.map((s) => ({
      id: s.id,
      q: s.q,
      thumbnailDataUrl: localThumbByQ.get(s.q) || '',
      createdAt: s.createdAt,
    }));

    await saveCoverSamples(sku, mergedSamples, source);
  }
}

/**
 * Build searchable catalog entries with decoded Float32Array cover vectors & thumbnails.
 */
export async function buildVisionCatalogEntries(catalog, source = 'demo') {
  const localRecords = await getAllCoverRecords(source);
  const localBySku = new Map(localRecords.map((r) => [r.itemSku, r]));

  const entries = [];
  for (const item of catalog || []) {
    const sku = normalizeSku(item.sku);
    const localRec = localBySku.get(sku);
    const parsed = parseCoverFeaturesJson(item.cover_features_json);
    const rawSamples = parsed.samples.map(s => localRec?.samples.find(t => t.q === s.q) || s);

    const vectors = [];
    let thumbnailDataUrl = '';
    for (const s of rawSamples) {
      if (!s.q) continue;
      try {
        vectors.push(dequantizeBase64ToVector(s.q));
        if (!thumbnailDataUrl && s.thumbnailDataUrl) {
          thumbnailDataUrl = s.thumbnailDataUrl;
        }
      } catch {
        // Skip corrupt sample
      }
    }

    if (vectors.length > 0) {
      entries.push({
        sku: item.sku,
        isbn: item.isbn,
        title: item.title,
        price: item.price,
        stock: item.stock,
        reserved: item.reserved,
        culture_coin_eligible: item.culture_coin_eligible,
        thumbnailDataUrl,
        samples: vectors,
      });
    }
  }
  return entries;
}
