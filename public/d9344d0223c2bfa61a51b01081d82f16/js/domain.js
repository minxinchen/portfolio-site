export const LOW_STOCK_THRESHOLD = 2;
export const MAX_COVER_SAMPLES = 3;

const SKU_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function normalizeSku(raw) {
  return String(raw ?? '').trim().toUpperCase();
}

export function normalizeIsbn(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return '';
  if (/^[0-9Xx\s-]+$/.test(trimmed)) {
    return trimmed.replace(/[\s-]+/g, '').toUpperCase();
  }
  return trimmed;
}

export function generateInternalSku(existingSkus = [], randomFn = Math.random) {
  const existingSet = new Set(
    Array.from(existingSkus, (sku) => normalizeSku(sku))
  );
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    let suffix = '';
    for (let i = 0; i < 6; i += 1) {
      const idx = Math.floor(randomFn() * SKU_ALPHABET.length) % SKU_ALPHABET.length;
      suffix += SKU_ALPHABET[idx];
    }
    const candidate = `IP-${suffix}`;
    if (!existingSet.has(candidate)) {
      return candidate;
    }
  }
  return `IP-${Date.now().toString(36).slice(-6).toUpperCase()}`;
}

export function toInt(value, fallback = 0) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.trunc(num);
}

export function toBool(value) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  const s = String(value ?? '').trim().toLowerCase();
  return s === 'true' || s === '1' || s === 'yes' || s === 'y';
}

export function getAvailableStock(item) {
  if (!item) return 0;
  const stock = Math.max(0, toInt(item.stock, 0));
  const reserved = Math.max(0, toInt(item.reserved, 0));
  return Math.max(0, stock - reserved);
}

export function isLowStock(item, threshold = LOW_STOCK_THRESHOLD) {
  return getAvailableStock(item) <= threshold;
}

export function findItemByCode(catalog, rawCode) {
  const skuCode = normalizeSku(rawCode);
  const isbnCode = normalizeIsbn(rawCode);
  if (!skuCode && !isbnCode) return null;
  return (
    catalog.find((item) => {
      const itemSku = normalizeSku(item.sku);
      const itemIsbn = normalizeIsbn(item.isbn);
      return (
        (skuCode && itemSku === skuCode) ||
        (isbnCode && itemIsbn && itemIsbn === isbnCode)
      );
    }) || null
  );
}

export function searchCatalog(catalog, query) {
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return catalog.slice();
  const qCode = normalizeIsbn(q).toLowerCase();
  return catalog.filter((item) => {
    const title = String(item.title ?? '').toLowerCase();
    const sku = String(item.sku ?? '').toLowerCase();
    const isbn = normalizeIsbn(item.isbn).toLowerCase();
    return title.includes(q) || sku.includes(q) || (qCode && isbn.includes(qCode));
  });
}

export function parseCoverFeaturesJson(rawJson) {
  if (!rawJson) return { v: 1, samples: [] };
  try {
    const parsed = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson;
    if (Array.isArray(parsed)) {
      return {
        v: 1,
        samples: parsed
          .filter((s) => s && typeof s.q === 'string' && s.q.length > 0)
          .slice(-MAX_COVER_SAMPLES),
      };
    }
    if (parsed && Array.isArray(parsed.samples)) {
      return {
        v: Number(parsed.v) || 1,
        samples: parsed.samples
          .filter((s) => s && typeof s.q === 'string' && s.q.length > 0)
          .slice(-MAX_COVER_SAMPLES),
      };
    }
  } catch {
    // Ignore malformed JSON from manual edits
  }
  return { v: 1, samples: [] };
}

export function serializeCoverFeatures(samples) {
  const clean = (Array.isArray(samples) ? samples : [])
    .filter((s) => s && typeof s.q === 'string' && s.q.length > 0)
    .slice(-MAX_COVER_SAMPLES)
    .map((s, idx) => ({
      id: String(s.id || `s${idx + 1}`),
      q: s.q,
      createdAt: s.createdAt || new Date().toISOString(),
    }));
  if (clean.length === 0) return '';
  return JSON.stringify({ v: 1, samples: clean });
}

export function normalizeCatalogItem(raw) {
  const features = parseCoverFeaturesJson(raw.cover_features_json);
  const sampleCount = Math.max(
    toInt(raw.cover_sample_count, 0),
    features.samples.length
  );
  return {
    sku: normalizeSku(raw.sku),
    isbn: normalizeIsbn(raw.isbn),
    title: String(raw.title ?? '').trim(),
    price: Math.max(0, toInt(raw.price, 0)),
    stock: Math.max(0, toInt(raw.stock, 0)),
    reserved: Math.max(0, toInt(raw.reserved, 0)),
    culture_coin_eligible: toBool(raw.culture_coin_eligible),
    cover_sample_count: sampleCount,
    cover_features_json: serializeCoverFeatures(features.samples),
    updated_at: raw.updated_at || new Date().toISOString(),
  };
}

export function validateCartStock(cartItems, catalog) {
  const bySku = new Map(catalog.map((item) => [normalizeSku(item.sku), item]));
  const aggregated = new Map();

  for (const line of cartItems || []) {
    const sku = normalizeSku(line?.sku);
    const qty = line?.qty;
    if (!sku || typeof line.sku !== 'string' || !Number.isSafeInteger(qty) || qty <= 0 || !Number.isSafeInteger((aggregated.get(sku)||0)+qty)) {
      return {ok:false, code:'INVALID_INPUT', oversold:[]};
    }
    aggregated.set(sku, (aggregated.get(sku) || 0) + qty);
  }

  const oversold = [];
  for (const [sku, requested] of aggregated.entries()) {
    const item = bySku.get(sku);
    if (!item) {
      oversold.push({
        sku,
        title: sku,
        requested,
        available: 0,
        stock: 0,
        reserved: 0,
        reason: 'NOT_FOUND',
      });
      continue;
    }
    const available = getAvailableStock(item);
    if (requested > available) {
      oversold.push({
        sku,
        title: item.title,
        requested,
        available,
        stock: toInt(item.stock, 0),
        reserved: toInt(item.reserved, 0),
        reason: 'INSUFFICIENT_STOCK',
      });
    }
  }

  return {
    ok: oversold.length === 0,
    oversold,
  };
}

function validPayment(method, remainder, cc) {
  const methods = ['cash', 'card', 'mobile'];
  return methods.includes(remainder) && (methods.includes(method) || method === 'culture_coin') &&
    (cc == null || cc === '' || (Number.isSafeInteger(cc) && cc >= 0));
}

export function calculatePaymentBreakdown(cartItems, catalog, options = {}) {
  const {
    paymentMethod = 'cash',
    requestedCultureCoin = null,
    remainderMethod = 'cash',
  } = options;
  if (!validPayment(paymentMethod, remainderMethod, requestedCultureCoin)) {
    throw new Error('付款設定無效');
  }

  const bySku = new Map(catalog.map((item) => [normalizeSku(item.sku), item]));
  const lineItems = [];
  let totalAmount = 0;
  let eligibleSubtotal = 0;

  for (const line of cartItems || []) {
    const sku = normalizeSku(line.sku);
    const qty = line.qty;
    if (!sku || !Number.isSafeInteger(qty) || qty <= 0) throw new Error('商品或數量無效');
    const item = bySku.get(sku);
    if (!item) continue;
    const unitPrice = item.price;
    if (!Number.isSafeInteger(unitPrice) || unitPrice < 0) throw new Error("定價無效");
    const subtotal = unitPrice * qty;
    const eligible = toBool(item.culture_coin_eligible);
    totalAmount += subtotal;
    if (eligible) {
      eligibleSubtotal += subtotal;
    }
    lineItems.push({
      sku: item.sku,
      title: item.title,
      qty,
      unit_price: unitPrice,
      subtotal,
      culture_coin_eligible: eligible,
    });
  }

  const maxCultureCoin = eligibleSubtotal;
  const ineligibleSubtotal = totalAmount - eligibleSubtotal;

  let cultureCoinAmount = 0;
  if (paymentMethod === 'culture_coin') {
    if (requestedCultureCoin === null || requestedCultureCoin === undefined || requestedCultureCoin === '') {
      cultureCoinAmount = maxCultureCoin;
    } else {
      cultureCoinAmount = Math.max(
        0,
        Math.min(maxCultureCoin, toInt(requestedCultureCoin, 0))
      );
    }
  }

  const otherPayAmount = Math.max(0, totalAmount - cultureCoinAmount);

  return {
    totalAmount,
    eligibleSubtotal,
    ineligibleSubtotal,
    maxCultureCoin,
    cultureCoinAmount,
    otherPayAmount,
    paymentMethod,
    remainderMethod: otherPayAmount > 0 ? remainderMethod : null,
    lineItems,
  };
}

export function formatPaymentMethodLabel(paymentMethod, remainderMethod = null, otherPayAmount = 0) {
  const labels = {
    cash: '現金',
    card: '刷卡',
    mobile: '行動支付',
    culture_coin: '文化幣',
  };
  const base = labels[paymentMethod] || paymentMethod;
  if (paymentMethod === 'culture_coin' && otherPayAmount > 0 && remainderMethod) {
    return `${base}＋${labels[remainderMethod] || remainderMethod}`;
  }
  return base;
}

export function makeId(prefix, now = new Date()) {
  const stamp = now.toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
  const rand = Math.floor(Math.random() * 10000)
    .toString()
    .padStart(4, '0');
  return `${prefix}-${stamp}-${rand}`;
}

export function applyReceiveToState(state, input, now = new Date()) {
  const timestamp = now.toISOString();
  const catalog = state.catalog.map((item) => ({ ...item }));
  const inventoryLogs = state.inventoryLogs.slice();

  if ([input.sku,input.isbn,input.note].some(v => v !== undefined && typeof v !== 'string')) {
    return {ok:false, error:'商品欄位無效'};
  }
  const incomingSku = normalizeSku(input.sku);
  const incomingIsbn = normalizeIsbn(input.isbn);
  const deltaQty = input.deltaQty;
  const isNew = input.isNew === true;
  const idx = catalog.findIndex(item => normalizeSku(item.sku) === incomingSku);
  if (!Number.isSafeInteger(deltaQty) || deltaQty < (isNew ? 0 : 1)) {
    return {ok:false, error:'入庫數量無效'};
  }
  let updatedItem;
  if (!isNew) {
    const prev = catalog[idx];
    if (!prev || (incomingIsbn && incomingIsbn !== prev.isbn) || !Number.isSafeInteger(prev.stock + deltaQty)) {
      return {ok:false, error:'請核對商品與庫存'};
    }
    updatedItem = {...prev, stock:prev.stock + deltaQty, updated_at:timestamp};
    catalog[idx] = updatedItem;
  } else {
    if ([incomingSku,incomingIsbn].some(k => k && findItemByCode(catalog,k))) {
      return {ok:false, code:'ITEM_CONFLICT', error:'SKU 或 ISBN 已存在'};
    }
    if (!Number.isSafeInteger(input.price) || input.price < 0 || typeof input.culture_coin_eligible !== 'boolean') {
      return {ok:false, error:'定價或文化幣資格無效'};
    }
    const title = typeof input.title === 'string' ? input.title.trim() : '';
    if (!title) {
      return { ok: false, error: '新商品必須填寫書名或品名' };
    }

    const sku = incomingSku || generateInternalSku(catalog.map((c) => c.sku));
    const features = parseCoverFeaturesJson(input.cover_features_json);
    updatedItem = normalizeCatalogItem({
      sku,
      isbn: incomingIsbn,
      title,
      price: Math.max(0, toInt(input.price, 0)),
      stock: Math.max(0, deltaQty),
      reserved: 0,
      culture_coin_eligible: toBool(input.culture_coin_eligible),
      cover_sample_count: Math.max(toInt(input.cover_sample_count, 0), features.samples.length),
      cover_features_json: serializeCoverFeatures(features.samples),
      updated_at: timestamp,
    });
    catalog.unshift(updatedItem);
  }

  let logEntry = null;
  if (deltaQty !== 0 || isNew) {
    logEntry = {
      request_id: input.requestId,
      log_id: makeId('INV', now),
      timestamp,
      sku: updatedItem.sku,
      title: updatedItem.title,
      delta_qty: deltaQty,
      stock_after: updatedItem.stock,
      note: String(input.note ?? (isNew ? '新書建檔初始入庫' : '日常進貨入庫')).trim(),
      source: String(input.source ?? (isNew ? 'enroll' : 'receive')).trim(),
    };
    // Append-only: add new entry without mutating any existing log entries
    inventoryLogs.push(logEntry);
  }

  return {
    ok: true,
    item: updatedItem,
    isNew,
    log: logEntry,
    state: {
      ...state,
      catalog,
      inventoryLogs,
    },
  };
}

export function applyCheckoutToState(state, input, now = new Date()) {
  const timestamp = now.toISOString();
  const items = Array.isArray(input.items) ? input.items : [];
  if (items.length === 0) {
    return { ok: false, code: 'EMPTY_CART', error: '購物車目前沒有商品' };
  }

  const stockCheck = validateCartStock(items, state.catalog);
  if (!stockCheck.ok) {
    return {
      ok: false,
      code: stockCheck.code || 'OVERSELL',
      error: '庫存不足，已攔截結帳',
      oversold: stockCheck.oversold,
    };
  }

  const {paymentMethod = 'cash', remainderMethod = 'cash', cultureCoinAmount:cc} = input;
  if (!validPayment(paymentMethod, remainderMethod, cc)) {
    return {ok:false, code:'INVALID_INPUT', error:'付款設定無效'};
  }
  for (const line of items) {
    if (!Number.isSafeInteger(line.price) || line.price < 0 || typeof line.culture_coin_eligible !== 'boolean') {
      return {ok:false,code:'INVALID_INPUT',error:'缺少正確定價或文化幣資格'};
    }
    const item = state.catalog.find(c => c.sku === normalizeSku(line.sku));
    if (line.price !== item.price || line.culture_coin_eligible !== item.culture_coin_eligible) {
      return {ok:false, code:'PRICE_CHANGED', catalog:state.catalog, error:'價格或文化幣資格已變動，請重新確認'};
    }
  }
  const breakdown = calculatePaymentBreakdown(items, state.catalog, {
    paymentMethod: input.paymentMethod || 'cash',
    requestedCultureCoin: input.cultureCoinAmount,
    remainderMethod: input.remainderMethod || 'cash',
  });

  if (!Number.isSafeInteger(breakdown.totalAmount)) return {ok:false,error:'金額超出範圍'};
  if (breakdown.lineItems.length === 0) {
    return { ok: false, code: 'EMPTY_CART', error: '購物車沒有有效品項' };
  }

  const qtyBySku = new Map();
  for (const line of breakdown.lineItems) {
    qtyBySku.set(line.sku, (qtyBySku.get(line.sku) || 0) + line.qty);
  }

  const catalog = state.catalog.map((item) => {
    const deduct = qtyBySku.get(item.sku) || 0;
    if (!deduct) return { ...item };
    return {
      ...item,
      stock: Math.max(0, toInt(item.stock, 0) - deduct),
      updated_at: timestamp,
    };
  });

  const paymentMethodStored =
    breakdown.paymentMethod === 'culture_coin' &&
    breakdown.otherPayAmount > 0 &&
    breakdown.remainderMethod
      ? `culture_coin+${breakdown.remainderMethod}`
      : breakdown.paymentMethod;

  const saleLog = {
    request_id: input.requestId,
    sale_id: makeId('SALE', now),
    timestamp,
    items_json: JSON.stringify(breakdown.lineItems),
    total_amount: breakdown.totalAmount,
    culture_coin_amount: breakdown.cultureCoinAmount,
    other_pay_amount: breakdown.otherPayAmount,
    payment_method: paymentMethodStored,
    status: 'COMPLETED',
  };

  // Append-only sales ledger
  const salesLogs = state.salesLogs.concat(saleLog);

  return {
    ok: true,
    sale: saleLog,
    breakdown,
    state: {
      ...state,
      catalog,
      salesLogs,
    },
  };
}

export function createInitialDemoState() {
  const now = new Date().toISOString();
  const catalog = [
    normalizeCatalogItem({
      sku: '9789860001235',
      isbn: '9789860001235',
      title: '死語復興辭典',
      price: 420,
      stock: 3,
      reserved: 0,
      culture_coin_eligible: true,
      cover_sample_count: 0,
      cover_features_json: '',
      updated_at: now,
    }),
    normalizeCatalogItem({
      sku: 'IP-NB0001',
      isbn: '',
      title: 'iPaper 手工線裝筆記本 A5（米白方眼）',
      price: 280,
      stock: 8,
      reserved: 1,
      culture_coin_eligible: false,
      cover_sample_count: 0,
      cover_features_json: '',
      updated_at: now,
    }),
    normalizeCatalogItem({
      sku: '4710000112233',
      isbn: '4710000112233',
      title: 'Book Darts 金屬書籤（12 入銅色）',
      price: 190,
      stock: 2,
      reserved: 0,
      culture_coin_eligible: false,
      cover_sample_count: 0,
      cover_features_json: '',
      updated_at: now,
    }),
    normalizeCatalogItem({
      sku: 'IP-BK0004',
      isbn: '',
      title: '紙的溫度：獨立出版與裝幀紀事（二手書）',
      price: 320,
      stock: 1,
      reserved: 0,
      culture_coin_eligible: true,
      cover_sample_count: 0,
      cover_features_json: '',
      updated_at: now,
    }),
  ];

  const inventoryLogs = [
    {
      log_id: 'INV-DEMO-0001',
      timestamp: now,
      sku: '9789860001235',
      title: '死語復興辭典',
      delta_qty: 3,
      stock_after: 3,
      note: 'Demo 初始示範庫存',
      source: 'demo_seed',
    },
    {
      log_id: 'INV-DEMO-0002',
      timestamp: now,
      sku: 'IP-NB0001',
      title: 'iPaper 手工線裝筆記本 A5（米白方眼）',
      delta_qty: 8,
      stock_after: 8,
      note: 'Demo 初始示範庫存（1 本客訂保留）',
      source: 'demo_seed',
    },
  ];

  const salesLogs = [
    {
      sale_id: 'SALE-DEMO-0001',
      timestamp: now,
      items_json: JSON.stringify([
        {
          sku: '9789860001235',
          title: '死語復興辭典',
          qty: 1,
          unit_price: 420,
          subtotal: 420,
          culture_coin_eligible: true,
        },
      ]),
      total_amount: 420,
      culture_coin_amount: 420,
      other_pay_amount: 0,
      payment_method: 'culture_coin',
      status: 'COMPLETED',
    },
  ];

  return {
    catalog,
    inventoryLogs,
    salesLogs,
  };
}
