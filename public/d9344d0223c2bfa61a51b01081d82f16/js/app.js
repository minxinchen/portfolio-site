import { PosApiClient } from './api.js';
import {
  MAX_COVER_SAMPLES,
  calculatePaymentBreakdown,
  findItemByCode,
  formatPaymentMethodLabel,
  generateInternalSku,
  getAvailableStock,
  isLowStock,
  normalizeIsbn,
  normalizeSku,
  searchCatalog,
  toInt,
  validateCartStock,
} from './domain.js';
import {
  BARCODE_NOT_FOUND_MESSAGE,
  DualTrackScanner,
  decodeBarcodeFromFile,
  extractCoverFromFile,
} from './scanner.js';
import { buildVisionCatalogEntries, getCoverRecord } from './storage.js';
import { DEFAULT_MATCH_THRESHOLD, matchCoverCandidates } from './vision.js';

const api = new PosApiClient();

const state = {
  activeTab: 'checkout',
  activeSubtab: 'catalog',
  inventoryFilter: 'all',
  catalog: [],
  inventoryLogs: [],
  salesLogs: [],
  cart: [], // [{ sku, qty }]
  paymentMethod: 'cash',
  requestedCultureCoin: null,
  remainderMethod: 'cash',
  checkoutCandidates: [],
  checkoutQueryThumb: '',
  receiveCandidates: [],
  selectedRestockSku: null,
  enrollSamples: [], // [{ id, q, thumbnailDataUrl, createdAt }]
  enrollAutoSku: '',
  modalTargetSku: null,
  modalSamples: [],
};

let checkoutScanner = null;
let receiveScanner = null;
let enrollIsbnScanner = null;
let modalScanner = null;
let toastTimer = null;

function $(id) {
  return document.getElementById(id);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatMoney(val) {
  return `$${Math.max(0, toInt(val, 0)).toLocaleString('zh-TW')}`;
}

function formatTime(iso) {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    return d.toLocaleString('zh-TW', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  } catch {
    return String(iso);
  }
}

function showToast(message, type = 'default') {
  const el = $('toast');
  el.textContent = message;
  el.className = 'toast';
  if (type === 'error') el.classList.add('toast-error');
  if (type === 'success') el.classList.add('toast-success');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.add('hidden');
  }, 3200);
}

function setFieldHint(id, message, { warn = false } = {}) {
  const el = $(id);
  if (!el) return;
  if (!message) {
    el.textContent = '';
    el.classList.add('hidden');
    el.classList.remove('is-warn');
    return;
  }
  el.textContent = message;
  el.classList.remove('hidden');
  el.classList.toggle('is-warn', Boolean(warn));
}

function setCheckoutToggleLabel(active) {
  const label = $('checkout-camera-toggle-label');
  const sub = $('checkout-camera-toggle-sub');
  if (label) {
    label.textContent = active ? '暫停掃描' : '掃條碼結帳';
  }
  if (sub) {
    sub.textContent = active ? '點擊關閉鏡頭' : '掃書背 ISBN 條碼';
  }
}

function setReceiveStep(stepNum) {
  for (let i = 1; i <= 3; i += 1) {
    const item = $(`step-ind-${i}`);
    if (!item) continue;
    item.classList.toggle('is-active', i === stepNum);
    item.classList.toggle('is-done', i < stepNum);
  }
}

function syncEnrollSkuPreview() {
  const preview = $('enroll-sku-preview');
  if (!preview) return;
  const val = normalizeSku($('enroll-sku-input')?.value || '');
  preview.textContent = val || '自動產生';
}

let mediaVersion = 0;
let submitting = false;
function stopAllCameras() {
  mediaVersion++;
  if (checkoutScanner) {
    checkoutScanner.stop();
    $('checkout-camera-wrap').classList.add('hidden');
    setCheckoutToggleLabel(false);
  }
  if (receiveScanner) {
    receiveScanner.stop();
    $('receive-camera-wrap').classList.add('hidden');
    $('receive-camera-toggle').textContent = '開啟鏡頭掃書背條碼';
  }
  if (enrollIsbnScanner) {
    enrollIsbnScanner.stop();
    $('enroll-isbn-camera-wrap')?.classList.add('hidden');
  }
  if (modalScanner) {
    modalScanner.stop();
    $('modal-camera-wrap').classList.add('hidden');
    $('modal-snap-btn').classList.add('hidden');
    $('modal-camera-btn').textContent = '開啟鏡頭拍攝';
  }
}

function switchTab(tabName) {
  stopAllCameras();
  state.activeTab = tabName;
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `tab-${tabName}`);
  });
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  if (tabName === 'inventory') {
    renderInventoryAll();
  }
}

function updateModeBadge() {
  const badge = $('mode-badge-btn');
  badge.textContent = {
    demo: '本機模擬 Demo',
    connecting: '載入中',
    error: '載入失敗，交易停用',
  }[api.status];
  const locked = submitting || api.status !== 'demo';
  for (const id of ['tab-checkout', 'tab-receive', 'tab-inventory', 'cover-modal']) {
    $(id).inert = locked;
  }
  for (const id of ['confirm-checkout-btn', 'confirm-enroll-btn', 'confirm-restock-btn', 'cover-modal-save']) {
    $(id).disabled = locked;
  }
  $('tab-settings').inert = submitting;
  $('sync-btn').disabled = submitting;
  document.querySelectorAll('.nav-btn,#mode-badge-btn').forEach((b) => (b.disabled = submitting));
}

function resetCheckout() {
  Object.assign(state, {
    cart: [],
    paymentMethod: 'cash',
    remainderMethod: 'cash',
    requestedCultureCoin: null,
    checkoutCandidates: [],
    checkoutQueryThumb: '',
  });
  $('cc-amount-input').value = '';
  $('culture-coin-box').classList.add('hidden');
  document.querySelectorAll('.segment-btn').forEach((btn) =>
    btn.classList.toggle('active', btn.dataset.payment === 'cash')
  );
  $('cc-remainder-method').value = 'cash';
  $('checkout-search-input').value = '';
  $('checkout-search-results').textContent = '';
  $('checkout-search-results').classList.add('hidden');
  $('checkout-query-preview').textContent = '';
  $('checkout-candidates-list').textContent = '';
  renderCheckoutCandidates();
  renderCart();
}

function resetSource() {
  closeCoverModal();
  resetCheckout();
  Object.assign(state, {
    catalog: [],
    salesLogs: [],
    inventoryLogs: [],
    selectedRestockSku: null,
    receiveCandidates: [],
    enrollSamples: [],
    enrollAutoSku: '',
    inventoryFilter: 'all',
  });
  $('enroll-form').reset();
  $('enroll-isbn-scan-panel')?.classList.add('hidden');
  setFieldHint('enroll-isbn-hint', '');
  setFieldHint('enroll-title-hint', '');
  syncEnrollSkuPreview();
  setReceiveStep(1);
  document.querySelectorAll('.chip').forEach((btn) =>
    btn.classList.toggle('active', btn.dataset.filter === 'all')
  );
  renderEnrollSamples();
  renderModalSamples();
  for (const id of [
    'receive-existing-card',
    'receive-search-results',
    'enroll-form',
    'receive-candidates-card',
  ]) {
    $(id).classList.add('hidden');
  }
  for (const id of [
    'receive-lookup-input',
    'inventory-search-input',
    'restock-note-input',
    'restock-qty-input',
  ]) {
    $(id).value = '';
  }
  for (const id of [
    'receive-search-results',
    'receive-candidates-list',
    'restock-title',
    'restock-meta',
    'cover-modal-title',
    'cover-modal-subtitle',
  ]) {
    $(id).textContent = '';
  }
  renderInventoryAll();
}

function beginSubmission() {
  if (submitting || api.status !== 'demo') return false;
  stopAllCameras();
  submitting = true;
  updateModeBadge();
  return true;
}

function endSubmission() {
  submitting = false;
  updateModeBadge();
}

function receiptMessage(res) {
  const b = res.breakdown;
  return (
    '結帳完成！單號 ' +
    res.sale.sale_id +
    '，應收 ' +
    formatMoney(b.totalAmount) +
    '，文化幣 ' +
    formatMoney(b.cultureCoinAmount) +
    '，自付 ' +
    formatMoney(b.otherPayAmount)
  );
}

async function completed(res, message) {
  const synced = await refreshData({ silent: true });
  const warning = !synced ? '載入失敗，交易已停用' : res.warning;
  showToast(message + (warning ? '。' + warning : ''), warning ? 'error' : 'success');
  return synced;
}

function rejected(res) {
  if (res.code === 'PRICE_CHANGED' && Array.isArray(res.catalog)) {
    state.catalog = res.catalog;
    state.requestedCultureCoin = null;
    renderCart();
    renderInventoryAll();
  }
  if (res.oversold?.length) showOversellAlert(res.oversold);
  showToast(res.error || '請重新確認交易', 'error');
}

async function refreshData({ silent = false } = {}) {
  stopAllCameras();
  const request = api.bootstrap();
  const version = api.version;
  updateModeBadge();
  try {
    const res = await request;
    if (!res || version !== api.version) return false;
    state.catalog = res.catalog || [];
    state.inventoryLogs = res.inventoryLogs || [];
    state.salesLogs = res.salesLogs || [];
    updateModeBadge();
    renderCart();
    renderInventoryAll();
    if (state.selectedRestockSku) {
      const updated = state.catalog.find(
        (i) => normalizeSku(i.sku) === normalizeSku(state.selectedRestockSku)
      );
      if (updated) renderRestockCard(updated);
    }
    if (!silent) {
      showToast(
        `已載入本機資料（${state.catalog.length} 項商品）`,
        'success'
      );
    }
    return true;
  } catch (err) {
    if (version !== api.version) return false;
    updateModeBadge();
    showToast(err.message || '載入失敗', 'error');
    return false;
  }
}

/* ==================== CHECKOUT TAB ==================== */

function addToCart(sku, delta = 1) {
  if (submitting) return;
  const item = state.catalog.find((c) => normalizeSku(c.sku) === normalizeSku(sku));
  if (!item) {
    showToast('找不到該商品', 'error');
    return false;
  }

  const available = getAvailableStock(item);
  const existing = state.cart.find((line) => normalizeSku(line.sku) === normalizeSku(item.sku));
  const nextQty = (existing ? existing.qty : 0) + delta;

  if (available <= 0) {
    showOversellAlert([
      {
        sku: item.sku,
        title: item.title,
        requested: nextQty,
        available: 0,
        stock: item.stock,
        reserved: item.reserved,
      },
    ]);
    showToast(`《${item.title}》目前無可售庫存`, 'error');
    return false;
  }

  if (nextQty > available) {
    showOversellAlert([
      {
        sku: item.sku,
        title: item.title,
        requested: nextQty,
        available,
        stock: item.stock,
        reserved: item.reserved,
      },
    ]);
    showToast(`超賣攔截：《${item.title}》可售僅 ${available} 本`, 'error');
    return false;
  }

  if (existing) {
    existing.qty = nextQty;
  } else {
    state.cart.push({ sku: item.sku, qty: delta });
  }

  if (state.paymentMethod === 'culture_coin') {
    state.requestedCultureCoin = null; // Auto-recalculate max eligible
  }
  hideOversellAlert();
  renderCart();
  showToast(`已加入購物車：${item.title}`, 'success');
  return true;
}

function setCartItemQty(sku, rawQty) {
  if (submitting) return;
  const qty = Number(rawQty);
  if (rawQty === '' || !Number.isSafeInteger(qty) || qty < 0) {
    showToast('請輸入有效整數', 'error');
    return renderCart();
  }
  if (qty <= 0) {
    state.cart = state.cart.filter((line) => normalizeSku(line.sku) !== normalizeSku(sku));
    if (state.paymentMethod === 'culture_coin') {
      state.requestedCultureCoin = null;
    }
    renderCart();
    return;
  }
  const line = state.cart.find((l) => normalizeSku(l.sku) === normalizeSku(sku));
  if (line) {
    line.qty = qty;
  }
  if (state.paymentMethod === 'culture_coin') {
    state.requestedCultureCoin = null;
  }
  renderCart();
}

function showOversellAlert(oversoldList) {
  const box = $('oversell-alert');
  if (!oversoldList || oversoldList.length === 0) {
    box.classList.add('hidden');
    box.innerHTML = '';
    return;
  }
  const lines = oversoldList.map(
    (o) =>
      `《${escapeHtml(o.title)}》需求 ${o.requested} 本，目前可售僅 ${o.available} 本（庫存 ${o.stock}、保留 ${o.reserved}）`
  );
  box.innerHTML = `⚠️ 防超賣攔截：無法送出結帳。<br/>${lines.join('<br/>')}`;
  box.classList.remove('hidden');
}

function hideOversellAlert() {
  $('oversell-alert').classList.add('hidden');
}

function renderCart() {
  const cartListEl = $('cart-list');
  const paymentSection = $('payment-section');
  const badge = $('cart-count-badge');

  const totalCount = state.cart.reduce((sum, l) => sum + Math.max(0, toInt(l.qty, 0)), 0);
  badge.textContent = `${totalCount} 件`;

  if (state.cart.length === 0) {
    cartListEl.innerHTML =
      '<div class="empty-state">尚未加入商品。可掃條碼結帳、拍封面認書，或於上方輸入書名搜尋。</div>';
    paymentSection.classList.add('hidden');
    hideOversellAlert();
    return;
  }

  const stockCheck = validateCartStock(state.cart, state.catalog);
  const oversoldSkuSet = new Set(stockCheck.oversold.map((o) => normalizeSku(o.sku)));
  if (!stockCheck.ok) {
    showOversellAlert(stockCheck.oversold);
  } else {
    hideOversellAlert();
  }

  const bySku = new Map(state.catalog.map((c) => [normalizeSku(c.sku), c]));

  cartListEl.innerHTML = state.cart
    .map((line) => {
      const item = bySku.get(normalizeSku(line.sku));
      if (!item) return '';
      const available = getAvailableStock(item);
      const isOver = oversoldSkuSet.has(normalizeSku(item.sku));
      const subtotal = item.price * line.qty;
      return `
        <div class="cart-item ${isOver ? 'is-oversold' : ''}" data-sku="${escapeHtml(item.sku)}">
          <div class="cart-item-top">
            <div>
              <div class="record-title">${escapeHtml(item.title)}</div>
              <div class="search-item-meta">
                ${escapeHtml(item.sku)} · 單價 ${formatMoney(item.price)} · 可售 ${available}
                ${item.culture_coin_eligible ? ' · <span class="pill pill-warm">文化幣適用</span>' : ''}
              </div>
            </div>
            <strong>${formatMoney(subtotal)}</strong>
          </div>
          <div class="cart-item-bottom">
            <div class="qty-stepper">
              <button class="qty-btn" data-action="dec" data-sku="${escapeHtml(item.sku)}" type="button" aria-label="減少數量">−</button>
              <input class="qty-input" data-action="qty-input" data-sku="${escapeHtml(item.sku)}" type="number" min="1" value="${line.qty}" aria-label="購買數量" />
              <button class="qty-btn" data-action="inc" data-sku="${escapeHtml(item.sku)}" type="button" aria-label="增加數量">＋</button>
            </div>
            <button class="btn btn-ghost btn-sm" data-action="remove" data-sku="${escapeHtml(item.sku)}" type="button">刪除</button>
          </div>
        </div>
      `;
    })
    .join('');

  paymentSection.classList.remove('hidden');

  const breakdown = calculatePaymentBreakdown(state.cart, state.catalog, {
    paymentMethod: state.paymentMethod,
    requestedCultureCoin: state.requestedCultureCoin,
    remainderMethod: state.remainderMethod,
  });

  // Update payment segments
  document.querySelectorAll('.segment-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.payment === state.paymentMethod);
  });

  const ccBox = $('culture-coin-box');
  if (state.paymentMethod === 'culture_coin') {
    ccBox.classList.remove('hidden');
    $('cc-eligible-amount').textContent = formatMoney(breakdown.eligibleSubtotal);
    const ccInput = $('cc-amount-input');
    ccInput.max = String(breakdown.maxCultureCoin);
    if (document.activeElement !== ccInput) {
      ccInput.value = String(breakdown.cultureCoinAmount);
    }
    const remRow = $('cc-remainder-row');
    if (breakdown.otherPayAmount > 0) {
      remRow.classList.remove('hidden');
      $('cc-other-amount').textContent = formatMoney(breakdown.otherPayAmount);
      $('cc-remainder-method').value = state.remainderMethod;
    } else {
      remRow.classList.add('hidden');
    }
  } else {
    ccBox.classList.add('hidden');
  }

  $('checkout-total-display').textContent = formatMoney(breakdown.totalAmount);
  const splitEl = $('checkout-split-summary');
  if (state.paymentMethod === 'culture_coin') {
    splitEl.textContent =
      breakdown.otherPayAmount > 0
        ? `文化幣折抵 ${formatMoney(breakdown.cultureCoinAmount)} ＋ ${formatPaymentMethodLabel(state.remainderMethod)}自付 ${formatMoney(breakdown.otherPayAmount)}`
        : `全額使用文化幣折抵 ${formatMoney(breakdown.cultureCoinAmount)}`;
  } else {
    splitEl.textContent = `付款方式：${formatPaymentMethodLabel(state.paymentMethod)}`;
  }

  const confirmBtn = $('confirm-checkout-btn');
  confirmBtn.textContent = `確認結帳（${formatMoney(breakdown.totalAmount)}）`;
  confirmBtn.dataset.oversold = stockCheck.ok ? 'false' : 'true';
}

function renderCheckoutSearchResults(query) {
  const box = $('checkout-search-results');
  const clearBtn = $('checkout-search-clear');
  const trimmed = String(query || '').trim();
  clearBtn.classList.toggle('hidden', !trimmed);

  if (!trimmed) {
    box.classList.add('hidden');
    box.innerHTML = '';
    return;
  }

  const hits = searchCatalog(state.catalog, trimmed).slice(0, 8);
  if (hits.length === 0) {
    box.innerHTML = `
      <div class="empty-state">
        找不到「${escapeHtml(trimmed)}」。
        <button class="link-btn" id="jump-enroll-from-checkout" type="button">前往入庫建檔</button>
      </div>
    `;
    box.classList.remove('hidden');
    $('jump-enroll-from-checkout')?.addEventListener('click', () => {
      switchTab('receive');
      const looksLikeIsbn = /^[0-9Xx\s-]{8,17}$/.test(trimmed);
      openEnrollForm({
        isbn: looksLikeIsbn ? trimmed : '',
        initialQuery: looksLikeIsbn ? '' : trimmed,
      });
    });
    return;
  }

  box.innerHTML = hits
    .map((item) => {
      const avail = getAvailableStock(item);
      return `
        <div class="search-item">
          <div class="search-item-info">
            <div class="search-item-title">${escapeHtml(item.title)}</div>
            <div class="search-item-meta">
              ${escapeHtml(item.sku)} · ${formatMoney(item.price)} · 可售 ${avail}
            </div>
          </div>
          <button class="btn btn-primary btn-sm" data-add-sku="${escapeHtml(item.sku)}" type="button">
            加入
          </button>
        </div>
      `;
    })
    .join('');
  box.classList.remove('hidden');
}

async function runCoverMatch(extracted, targetMode = 'checkout') {
  stopAllCameras();
  const token = mediaVersion;
  const entries = await buildVisionCatalogEntries(state.catalog, api.source);
  if (token !== mediaVersion) return;
  stopAllCameras();
  if (entries.length === 0) {
    showToast('目前尚無已建檔的書封特徵，請先到「入庫建檔」步驟 3 拍書本封面', 'error');
    return;
  }

  const candidates = matchCoverCandidates(extracted.vector, entries, { topK: 3 });
  if (targetMode === 'checkout') {
    state.checkoutCandidates = candidates;
    state.checkoutQueryThumb = extracted.thumbnailDataUrl || '';
    renderCheckoutCandidates();
  } else {
    state.receiveCandidates = candidates;
    renderReceiveCandidates();
  }
}

function confidenceBadgeHtml(c) {
  if (c.confidenceLevel === 'high') {
    return `<span class="pill pill-accent">高信心 ${c.confidencePercent}%</span>`;
  }
  if (c.confidenceLevel === 'medium') {
    return `<span class="pill pill-low">中信心 ${c.confidencePercent}%</span>`;
  }
  return `<span class="pill pill-danger">低信心 ${c.confidencePercent}%</span>`;
}

function renderCheckoutCandidates() {
  const card = $('checkout-candidates-card');
  const preview = $('checkout-query-preview');
  const list = $('checkout-candidates-list');

  if (state.checkoutCandidates.length === 0) {
    card.classList.add('hidden');
    return;
  }

  const topScore = state.checkoutCandidates[0]?.similarity || 0;
  preview.innerHTML = `
    ${state.checkoutQueryThumb ? `<img src="${state.checkoutQueryThumb}" alt="拍攝的書封縮圖" />` : ''}
    <div>
      <strong>本次拍攝比對結果</strong><br />
      ${
        topScore < DEFAULT_MATCH_THRESHOLD
          ? '最佳分數低於建議門檻，可能因反光或尚未建檔，請核對後再操作或改掃條碼。'
          : '請核對書名與封面，確認無誤後點擊「加入購物車」。'
      }
    </div>
  `;

  list.innerHTML = state.checkoutCandidates
    .map((c, idx) => {
      const avail = getAvailableStock(c);
      return `
        <div class="candidate-item" data-rank="${idx + 1}" data-sku="${escapeHtml(c.sku)}">
          ${
            c.thumbnailDataUrl
              ? `<img class="candidate-thumb" src="${c.thumbnailDataUrl}" alt="${escapeHtml(c.title)}" />`
              : `<div class="candidate-thumb">已同步<br/>特徵</div>`
          }
          <div class="candidate-body">
            <div class="candidate-title">#${idx + 1} ${escapeHtml(c.title)}</div>
            <div class="candidate-meta">
              ${confidenceBadgeHtml(c)}
              <span>${formatMoney(c.price)}</span>
              <span>可售 ${avail}</span>
              <span>樣本 ${c.sampleCount} 張</span>
            </div>
          </div>
          <button class="btn btn-primary btn-sm" data-confirm-cover-sku="${escapeHtml(c.sku)}" type="button">
            加入購物車
          </button>
        </div>
      `;
    })
    .join('');

  card.classList.remove('hidden');
}

function handleCheckoutBarcode(code) {
  stopAllCameras();
  const item = findItemByCode(state.catalog, code);
  if (item) {
    addToCart(item.sku, 1);
  } else {
    showToast(`查無條碼 ${code}，可至「入庫建檔」新增商品`, 'error');
    $('checkout-search-input').value = code;
    renderCheckoutSearchResults(code);
  }
}

/* ==================== RECEIVE / ENROLL TAB ==================== */

function renderReceiveCandidates() {
  const card = $('receive-candidates-card');
  const list = $('receive-candidates-list');
  if (state.receiveCandidates.length === 0) {
    card.classList.add('hidden');
    return;
  }
  list.innerHTML = state.receiveCandidates
    .map(
      (c, idx) => `
      <div class="candidate-item" data-rank="${idx + 1}">
        ${
          c.thumbnailDataUrl
            ? `<img class="candidate-thumb" src="${c.thumbnailDataUrl}" alt="${escapeHtml(c.title)}" />`
            : `<div class="candidate-thumb">特徵</div>`
        }
        <div class="candidate-body">
          <div class="candidate-title">#${idx + 1} ${escapeHtml(c.title)}</div>
          <div class="candidate-meta">
            ${confidenceBadgeHtml(c)}
            <span>庫存 ${c.stock}</span>
          </div>
        </div>
        <button class="btn btn-primary btn-sm" data-select-restock-sku="${escapeHtml(c.sku)}" type="button">
          選擇入庫
        </button>
      </div>
    `
    )
    .join('');
  card.classList.remove('hidden');
}

function renderRestockCard(item) {
  stopAllCameras();
  state.selectedRestockSku = item.sku;
  $('enroll-form').classList.add('hidden');
  $('receive-search-results').classList.add('hidden');
  $('receive-candidates-card').classList.add('hidden');

  $('restock-title').textContent = item.title;
  const avail = getAvailableStock(item);
  $('restock-meta').innerHTML = `
    <span class="pill">SKU: ${escapeHtml(item.sku)}</span>
    ${item.isbn ? `<span class="pill">ISBN: ${escapeHtml(item.isbn)}</span>` : '<span class="pill">無條碼商品</span>'}
    <span class="pill pill-accent">目前庫存 ${item.stock}（可售 ${avail}）</span>
    <span class="pill">封面特徵 ${item.cover_sample_count} 張</span>
  `;
  $('restock-qty-input').value = '1';
  $('restock-note-input').value = '';
  updateRestockButtonLabel();
  setReceiveStep(2);
  $('receive-existing-card').classList.remove('hidden');
}

function updateRestockButtonLabel() {
  const qty = $('restock-qty-input').valueAsNumber;
  $('confirm-restock-btn').textContent =
    Number.isSafeInteger(qty) && qty > 0 ? `確認入庫（+${qty}）` : '請輸入正整數';
  document.querySelectorAll('.quick-qty-btn').forEach((btn) => {
    btn.classList.toggle('active', toInt(btn.dataset.qty, 0) === qty);
  });
}

function openEnrollForm({ isbn = '', initialQuery = '', fromBarcode = false } = {}) {
  stopAllCameras();
  state.selectedRestockSku = null;
  state.enrollSamples = [];
  $('receive-existing-card').classList.add('hidden');
  $('receive-search-results').classList.add('hidden');
  $('receive-candidates-card').classList.add('hidden');
  $('enroll-isbn-scan-panel')?.classList.add('hidden');

  const cleanIsbn = normalizeIsbn(isbn);
  const autoSku =
    cleanIsbn && /^[0-9X]{8,13}$/.test(cleanIsbn)
      ? cleanIsbn
      : generateInternalSku(state.catalog.map((c) => c.sku));

  state.enrollAutoSku = autoSku;
  $('enroll-sku-input').value = autoSku;
  $('enroll-isbn-input').value = cleanIsbn;
  $('enroll-title-input').value = cleanIsbn ? '' : initialQuery;
  $('enroll-price-input').value = '350';
  $('enroll-qty-input').value = '1';
  $('enroll-culture-coin').checked = true;
  $('enroll-note-input').value = cleanIsbn ? '新書建檔初始入庫' : '無條碼商品建檔';
  setFieldHint('enroll-isbn-hint', fromBarcode && cleanIsbn ? `已自動填入 ISBN：${cleanIsbn}` : '');
  setFieldHint('enroll-title-hint', '');
  syncEnrollSkuPreview();
  renderEnrollSamples();
  setReceiveStep(2);
  $('enroll-form').classList.remove('hidden');
  $('enroll-form').scrollIntoView?.({ behavior: 'smooth', block: 'start' });

}

/**
 * Fill ONLY #enroll-isbn-input (and untouched auto SKU) while preserving
 * user-entered title, price, qty, note, culture-coin toggle, and cover samples.
 */
function fillEnrollIsbnFromBarcode(rawCode) {
  stopAllCameras();
  $('enroll-isbn-scan-panel')?.classList.add('hidden');

  const cleanIsbn = normalizeIsbn(rawCode);
  if (!cleanIsbn) return;

  const existing = findItemByCode(state.catalog, cleanIsbn);
  if (existing) {
    const warnMsg = `主檔已有此條碼（ISBN ${existing.isbn || existing.sku}：《${existing.title}》），請確認是否改為補貨`;
    setFieldHint('enroll-isbn-hint', warnMsg, { warn: true });
    showToast(warnMsg, 'error');
    return;
  }

  $('enroll-isbn-input').value = cleanIsbn;
  const currentSku = normalizeSku($('enroll-sku-input').value);
  if (
    /^[0-9X]{8,13}$/.test(cleanIsbn) &&
    (!currentSku || currentSku === state.enrollAutoSku || /^IP-[A-Z2-9]{6}$/.test(currentSku))
  ) {
    $('enroll-sku-input').value = cleanIsbn;
    state.enrollAutoSku = cleanIsbn;
    syncEnrollSkuPreview();
  }

  setFieldHint('enroll-isbn-hint', `已自動填入 ISBN：${cleanIsbn}`);
  showToast(`已自動填入 ISBN：${cleanIsbn}`, 'success');

}

function renderEnrollSamples() {
  $('enroll-sample-count').textContent = String(state.enrollSamples.length);
  if (!$('enroll-form').classList.contains('hidden')) {
    setReceiveStep(state.enrollSamples.length > 0 ? 3 : 2);
  }
  const grid = $('enroll-samples-grid');
  if (state.enrollSamples.length === 0) {
    grid.innerHTML =
      '<div class="sample-card">封面 1<br/>尚未拍攝</div><div class="sample-card">封面 2<br/>選填</div><div class="sample-card">封面 3<br/>選填</div>';
    return;
  }

  const slots = [];
  for (let i = 0; i < MAX_COVER_SAMPLES; i += 1) {
    const s = state.enrollSamples[i];
    if (s) {
      slots.push(`
        <div class="sample-card">
          ${s.thumbnailDataUrl ? `<img src="${s.thumbnailDataUrl}" alt="書封樣本 ${i + 1}" />` : `<span>特徵 ${i + 1}</span>`}
          <button class="sample-remove-btn" data-remove-enroll-sample="${i}" type="button" aria-label="移除樣本">×</button>
        </div>
      `);
    } else {
      slots.push(`<div class="sample-card">封面 ${i + 1}<br/>選填</div>`);
    }
  }
  grid.innerHTML = slots.join('');
}

function handleReceiveLookup(rawQuery, { fromBarcode = false } = {}) {
  const q = String(rawQuery || '').trim();
  if (!q) {
    showToast('請輸入 ISBN、內部編號或書名', 'error');
    return;
  }

  const exact = findItemByCode(state.catalog, q);
  if (exact) {
    renderRestockCard(exact);
    const idLabel = exact.isbn ? `ISBN ${exact.isbn}` : exact.sku;
    showToast(`找到既有書目（${idLabel}）：${exact.title}`, 'success');
    return;
  }

  if (fromBarcode) {
    const enrollOpen = !$('enroll-form').classList.contains('hidden');
    if (enrollOpen) {
      fillEnrollIsbnFromBarcode(q);
      return;
    }
    const cleanIsbn = normalizeIsbn(q);
    openEnrollForm({ isbn: cleanIsbn, fromBarcode: true });
    showToast(`已自動填入 ISBN：${cleanIsbn}`, 'success');
    return;
  }

  const hits = searchCatalog(state.catalog, q);
  const box = $('receive-search-results');
  if (hits.length === 1) {
    renderRestockCard(hits[0]);
    return;
  }
  if (hits.length === 0) {
    box.innerHTML = `
      <div class="empty-state">
        找不到「${escapeHtml(q)}」。
        <button class="btn btn-primary btn-sm" id="create-from-lookup-btn" type="button" style="margin-top:8px;">
          以此建立新商品
        </button>
      </div>
    `;
    box.classList.remove('hidden');
    $('create-from-lookup-btn')?.addEventListener('click', () => {
      const looksLikeIsbn = /^[0-9Xx\s-]{8,17}$/.test(q);
      openEnrollForm({
        isbn: looksLikeIsbn ? q : '',
        initialQuery: looksLikeIsbn ? '' : q,
      });
    });
    return;
  }

  box.innerHTML = hits
    .slice(0, 8)
    .map(
      (item) => `
      <div class="search-item">
        <div class="search-item-info">
          <div class="search-item-title">${escapeHtml(item.title)}</div>
          <div class="search-item-meta">${escapeHtml(item.sku)} · 目前庫存 ${item.stock}</div>
        </div>
        <button class="btn btn-primary btn-sm" data-select-restock-sku="${escapeHtml(item.sku)}" type="button">
          入庫
        </button>
      </div>
    `
    )
    .join('');
  box.classList.remove('hidden');
}

/* ==================== INVENTORY & LOGS TAB ==================== */

function renderInventoryAll() {
  renderCatalogList();
  renderInventoryLogs();
  renderSalesLogs();
}

function renderCatalogList() {
  const listEl = $('inventory-catalog-list');
  const query = $('inventory-search-input').value;
  let items = searchCatalog(state.catalog, query);

  if (state.inventoryFilter === 'low') {
    items = items.filter((i) => isLowStock(i));
  } else if (state.inventoryFilter === 'covered') {
    items = items.filter((i) => toInt(i.cover_sample_count, 0) > 0);
  } else if (state.inventoryFilter === 'culture') {
    items = items.filter((i) => Boolean(i.culture_coin_eligible));
  }

  if (items.length === 0) {
    listEl.innerHTML = '<div class="empty-state">沒有符合條件的商品。</div>';
    return;
  }

  listEl.innerHTML = items
    .map((item) => {
      const avail = getAvailableStock(item);
      const low = isLowStock(item);
      return `
        <article class="record-card">
          <div class="record-top">
            <div>
              <div class="record-title">${escapeHtml(item.title)}</div>
              <div class="search-item-meta">
                SKU：${escapeHtml(item.sku)}${item.isbn ? ` · ISBN：${escapeHtml(item.isbn)}` : ' · 無條碼'}
              </div>
            </div>
            <div class="record-price">${formatMoney(item.price)}</div>
          </div>
          <div class="record-badges">
            <span class="pill ${low ? 'pill-low' : 'pill-accent'}">
              可售 ${avail}（庫存 ${item.stock}${item.reserved > 0 ? ` / 保留 ${item.reserved}` : ''}）
            </span>
            ${low ? '<span class="pill pill-low">低庫存</span>' : ''}
            ${item.culture_coin_eligible ? '<span class="pill pill-warm">文化幣適用</span>' : ''}
            <span class="pill">封面特徵 ${item.cover_sample_count} 張</span>
          </div>
          <div class="record-actions">
            <button class="btn btn-outline" data-inv-action="cover" data-sku="${escapeHtml(item.sku)}" type="button">
              補拍封面
            </button>
            <button class="btn btn-outline" data-inv-action="restock" data-sku="${escapeHtml(item.sku)}" type="button">
              快速入庫
            </button>
            <button class="btn btn-secondary" data-inv-action="cart" data-sku="${escapeHtml(item.sku)}" type="button">
              加入結帳
            </button>
          </div>
        </article>
      `;
    })
    .join('');
}

function renderInventoryLogs() {
  const el = $('inventory-log-list');
  const logs = state.inventoryLogs.slice().reverse();
  if (logs.length === 0) {
    el.innerHTML = '<div class="empty-state">尚無入庫紀錄。</div>';
    return;
  }
  el.innerHTML = logs
    .map(
      (log) => `
      <article class="record-card">
        <div class="record-top">
          <div>
            <div class="record-title">${escapeHtml(log.title)}</div>
            <div class="search-item-meta">${escapeHtml(log.sku)} · ${formatTime(log.timestamp)}</div>
          </div>
          <span class="pill pill-accent">+${toInt(log.delta_qty, 0)}（後存 ${toInt(log.stock_after, 0)}）</span>
        </div>
        <div class="search-item-meta">
          來源：${escapeHtml(log.source || '-')} · 備註：${escapeHtml(log.note || '無')} · 單號：${escapeHtml(log.log_id)}
        </div>
      </article>
    `
    )
    .join('');
}

function renderSalesLogs() {
  const el = $('sales-log-list');
  const logs = state.salesLogs.slice().reverse();
  if (logs.length === 0) {
    el.innerHTML = '<div class="empty-state">尚無結帳紀錄。</div>';
    return;
  }
  el.innerHTML = logs
    .map((log) => {
      let itemsSummary = '';
      try {
        const items = typeof log.items_json === 'string' ? JSON.parse(log.items_json) : log.items_json;
        if (Array.isArray(items)) {
          itemsSummary = items.map((i) => `${i.title} ×${i.qty}`).join('、');
        }
      } catch {
        itemsSummary = String(log.items_json || '');
      }
      const pmParts = String(log.payment_method || 'cash').split('+');
      const pmLabel = formatPaymentMethodLabel(
        pmParts[0],
        pmParts[1] || null,
        toInt(log.other_pay_amount, 0)
      );
      return `
        <article class="record-card">
          <div class="record-top">
            <div>
              <div class="record-title">${escapeHtml(log.sale_id)}</div>
              <div class="search-item-meta">${formatTime(log.timestamp)} · ${escapeHtml(pmLabel)}</div>
            </div>
            <div class="record-price">${formatMoney(log.total_amount)}</div>
          </div>
          <div class="record-badges">
            <span class="pill pill-accent">${escapeHtml(log.status || 'COMPLETED')}</span>
            ${toInt(log.culture_coin_amount, 0) > 0 ? `<span class="pill pill-warm">文化幣 ${formatMoney(log.culture_coin_amount)}</span>` : ''}
            ${toInt(log.other_pay_amount, 0) > 0 ? `<span class="pill">自付 ${formatMoney(log.other_pay_amount)}</span>` : ''}
          </div>
          <div class="search-item-meta">${escapeHtml(itemsSummary)}</div>
        </article>
      `;
    })
    .join('');
}

/* ==================== COVER MODAL (FOR EXISTING ITEMS) ==================== */

async function openCoverModal(sku) {
  const item = state.catalog.find((c) => normalizeSku(c.sku) === normalizeSku(sku));
  if (!item) return;

  stopAllCameras();
  state.modalTargetSku = item.sku;
  const token = mediaVersion;
  let rec;
  try {
    rec = await getCoverRecord(item.sku, api.source);
  } catch (err) {
    return showToast(err.message, 'error');
  }
  if (token !== mediaVersion) return;
  state.modalSamples = (rec?.samples || []).map((s) => ({ ...s }));

  $('cover-modal-title').textContent = `補拍書封特徵：${item.title}`;
  $('cover-modal-subtitle').textContent = `SKU：${item.sku}（最多保存 3 張不同光線／角度）`;
  renderModalSamples();
  $('cover-modal').classList.remove('hidden');
}

function renderModalSamples() {
  const grid = $('cover-modal-samples');
  const slots = [];
  for (let i = 0; i < MAX_COVER_SAMPLES; i += 1) {
    const s = state.modalSamples[i];
    if (s) {
      slots.push(`
        <div class="sample-card">
          ${s.thumbnailDataUrl ? `<img src="${s.thumbnailDataUrl}" alt="樣本 ${i + 1}" />` : `<span>雲端特徵 ${i + 1}</span>`}
          <button class="sample-remove-btn" data-remove-modal-sample="${i}" type="button" aria-label="移除樣本">×</button>
        </div>
      `);
    } else {
      slots.push(`<div class="sample-card">空位 ${i + 1}</div>`);
    }
  }
  grid.innerHTML = slots.join('');
}

function closeCoverModal() {
  stopAllCameras();
  state.modalTargetSku = null;
  state.modalSamples = [];
  $('cover-modal').classList.add('hidden');
}

/* ==================== EVENT WIRING ==================== */

function bindEvents() {
  window.addEventListener('pagehide', stopAllCameras);
  document.addEventListener('visibilitychange', stopAllCameras);
  // Bottom nav
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  $('mode-badge-btn').addEventListener('click', () => switchTab('settings'));
  $('sync-btn').addEventListener('click', () => refreshData({ silent: false }));

  // Checkout camera
  checkoutScanner = new DualTrackScanner($('checkout-video'), {
    onBarcode: ({ code }) => handleCheckoutBarcode(code),
    onStatus: (msg) => {
      $('checkout-camera-status').textContent = msg;
    },
    onError: (msg) => {
      $('checkout-camera-status').textContent = msg;
      showToast(msg, 'error');
    },
  });

  $('checkout-camera-toggle').addEventListener('click', async () => {
    if (checkoutScanner.running || checkoutScanner.starting) {
      checkoutScanner.stop();
      $('checkout-camera-wrap').classList.add('hidden');
      setCheckoutToggleLabel(false);
      $('checkout-camera-status').textContent = '鏡頭已暫停。';
    } else {
      stopAllCameras();
      $('checkout-camera-wrap').classList.remove('hidden');
      const start = checkoutScanner.start({
        enableBarcode: $('checkout-candidates-card').classList.contains('hidden'),
      });
      const token = mediaVersion;
      const ok = await start;
      if (token !== mediaVersion) return;
      if (ok) {
        setCheckoutToggleLabel(true);
      } else {
        $('checkout-camera-wrap').classList.add('hidden');
      }
    }
  });

  $('checkout-snap-cover-btn').addEventListener('click', async () => {
    if (checkoutScanner.running) {
      try {
        const extracted = checkoutScanner.captureCover();
        await runCoverMatch(extracted, 'checkout');
      } catch (err) {
        showToast(err.message || '擷取書封失敗', 'error');
      }
    } else {
      $('checkout-cover-camera').click();
    }
  });

  for (const input of document.querySelectorAll('#checkout-cover-upload,#checkout-cover-camera')) {
    input.addEventListener('change', async (e) => {
      stopAllCameras();
      const token = mediaVersion;
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      try {
        const extracted = await extractCoverFromFile(file);
        if (token !== mediaVersion) return;
        await runCoverMatch(extracted, 'checkout');
      } catch (err) {
        showToast(err.message || '書封比對失敗', 'error');
      }
    });
  }

  for (const input of document.querySelectorAll(
    '#checkout-barcode-upload,#checkout-barcode-camera,#receive-barcode-upload,#receive-barcode-camera,#enroll-isbn-barcode-camera,#enroll-isbn-barcode-upload'
  )) {
    input.addEventListener('change', async (e) => {
      stopAllCameras();
      const token = mediaVersion;
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      const isEnrollInline = input.id.startsWith('enroll-isbn');
      const isReceive = input.id.startsWith('receive');
      try {
        const decoded = await decodeBarcodeFromFile(file);
        if (token !== mediaVersion) return;
        if (decoded?.code) {
          if (isEnrollInline) {
            fillEnrollIsbnFromBarcode(decoded.code);
          } else if (isReceive) {
            handleReceiveLookup(decoded.code, { fromBarcode: true });
          } else {
            handleCheckoutBarcode(decoded.code);
          }
        } else {
          if (isEnrollInline) {
            setFieldHint('enroll-isbn-hint', BARCODE_NOT_FOUND_MESSAGE, { warn: true });
          }
          showToast(BARCODE_NOT_FOUND_MESSAGE, 'error');
        }
      } catch (err) {
        showToast(err.message || '條碼讀取失敗', 'error');
      }
    });
  }

  // Checkout search
  $('checkout-search-input').addEventListener('input', (e) => {
    renderCheckoutSearchResults(e.target.value);
  });
  $('checkout-search-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const val = e.target.value.trim();
      const exact = findItemByCode(state.catalog, val);
      if (exact) {
        addToCart(exact.sku, 1);
        e.target.value = '';
        renderCheckoutSearchResults('');
      }
    }
  });
  $('checkout-search-clear').addEventListener('click', () => {
    $('checkout-search-input').value = '';
    renderCheckoutSearchResults('');
  });
  $('checkout-search-results').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-add-sku]');
    if (!btn) return;
    addToCart(btn.dataset.addSku, 1);
  });

  // Checkout candidates
  $('checkout-candidates-close').addEventListener('click', () => {
    state.checkoutCandidates = [];
    $('checkout-candidates-card').classList.add('hidden');
  });
  $('checkout-candidates-list').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-confirm-cover-sku]');
    if (!btn) return;
    if (addToCart(btn.dataset.confirmCoverSku, 1)) {
      state.checkoutCandidates = [];
      $('checkout-candidates-card').classList.add('hidden');
    }
  });
  $('checkout-fallback-barcode').addEventListener('click', () => {
    state.checkoutCandidates = [];
    $('checkout-candidates-card').classList.add('hidden');
    if (!checkoutScanner.running) {
      $('checkout-camera-toggle').click();
    }
  });
  $('checkout-fallback-search').addEventListener('click', () => {
    state.checkoutCandidates = [];
    $('checkout-candidates-card').classList.add('hidden');
    $('checkout-search-input').focus();
  });

  // Cart actions
  $('cart-clear-btn').addEventListener('click', () => {
    if (!submitting) resetCheckout();
  });

  $('cart-list').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const sku = btn.dataset.sku;
    const action = btn.dataset.action;
    const line = state.cart.find((l) => normalizeSku(l.sku) === normalizeSku(sku));
    if (!line) return;
    if (action === 'dec') {
      setCartItemQty(sku, line.qty - 1);
    } else if (action === 'inc') {
      setCartItemQty(sku, line.qty + 1);
    } else if (action === 'remove') {
      setCartItemQty(sku, 0);
    }
  });

  $('cart-list').addEventListener('change', (e) => {
    const input = e.target.closest('[data-action="qty-input"]');
    if (!input) return;
    setCartItemQty(input.dataset.sku, input.value);
  });

  // Payment methods
  document.querySelectorAll('.segment-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.paymentMethod = btn.dataset.payment;
      if (state.paymentMethod === 'culture_coin') {
        state.requestedCultureCoin = null;
      }
      renderCart();
    });
  });

  $('cc-amount-input').addEventListener('input', (e) => {
    if (
      e.target.validity.badInput ||
      (e.target.value !== '' &&
        (!Number.isSafeInteger(e.target.valueAsNumber) || e.target.valueAsNumber < 0))
    ) {
      e.target.value = '';
      showToast('文化幣請輸入非負整數', 'error');
    }
    state.requestedCultureCoin = e.target.value === '' ? null : e.target.valueAsNumber;
    renderCart();
  });

  $('cc-remainder-method').addEventListener('change', (e) => {
    state.remainderMethod = e.target.value;
    renderCart();
  });

  $('confirm-checkout-btn').addEventListener('click', async () => {
    const stockCheck = validateCartStock(state.cart, state.catalog);
    if (!stockCheck.ok) {
      showOversellAlert(stockCheck.oversold);
      showToast('庫存不足，已阻擋結帳送出', 'error');
      return;
    }

    const breakdown = calculatePaymentBreakdown(state.cart, state.catalog, {
      paymentMethod: state.paymentMethod,
      requestedCultureCoin: state.requestedCultureCoin,
      remainderMethod: state.remainderMethod,
    });

    if (!Number.isSafeInteger(breakdown.totalAmount)) return showToast('金額超出範圍', 'error');
    if (!beginSubmission()) return;
    try {
      const items = Object.freeze(
        state.cart.map(({ sku, qty }) => {
          const { price, culture_coin_eligible } = state.catalog.find((item) => item.sku === sku);
          return Object.freeze({ sku, qty, price, culture_coin_eligible });
        })
      );
      const res = await api.checkout({
        items,
        paymentMethod: state.paymentMethod,
        cultureCoinAmount: breakdown.cultureCoinAmount,
        remainderMethod: state.remainderMethod,
      });
      if (!res.ok) return rejected(res);
      resetCheckout();
      await completed(res, receiptMessage(res));
    } catch (err) {
      showToast(err.message || '結帳發生錯誤', 'error');
    } finally {
      endSubmission();
    }
  });

  // Receive camera (Step 1)
  receiveScanner = new DualTrackScanner($('receive-video'), {
    onBarcode: ({ code }) => handleReceiveLookup(code, { fromBarcode: true }),
    onStatus: (msg) => {
      $('receive-camera-status').textContent = msg;
    },
    onError: (msg) => {
      $('receive-camera-status').textContent = msg;
      showToast(msg, 'error');
    },
  });

  // Inline ISBN camera (Step 2, preserves form fields & cover samples)
  enrollIsbnScanner = new DualTrackScanner($('enroll-isbn-video'), {
    onBarcode: ({ code }) => fillEnrollIsbnFromBarcode(code),
    onStatus: (msg) => {
      $('enroll-isbn-camera-status').textContent = msg;
    },
    onError: (msg) => {
      $('enroll-isbn-camera-status').textContent = msg;
      showToast(msg, 'error');
    },
  });

  $('receive-camera-toggle').addEventListener('click', async () => {
    if (receiveScanner.running || receiveScanner.starting) {
      receiveScanner.stop();
      $('receive-camera-wrap').classList.add('hidden');
      $('receive-camera-toggle').textContent = '開啟鏡頭掃書背條碼';
      $('receive-camera-status').textContent = '鏡頭已暫停。';
    } else {
      stopAllCameras();
      $('receive-camera-wrap').classList.remove('hidden');
      const start = receiveScanner.start({
        enableBarcode: ['receive-candidates-card', 'receive-existing-card'].every((id) =>
          $(id).classList.contains('hidden')
        ),
      });
      const token = mediaVersion;
      const ok = await start;
      if (token !== mediaVersion) return;
      if (ok) {
        $('receive-camera-toggle').textContent = '暫停鏡頭';
      } else {
        $('receive-camera-wrap').classList.add('hidden');
      }
    }
  });

  $('enroll-isbn-scan-btn').addEventListener('click', async () => {
    const panel = $('enroll-isbn-scan-panel');
    if (!panel.classList.contains('hidden')) {
      stopAllCameras();
      panel.classList.add('hidden');
      return;
    }
    stopAllCameras();
    panel.classList.remove('hidden');
    $('enroll-isbn-camera-wrap').classList.remove('hidden');
    const start = enrollIsbnScanner.start({ enableBarcode: true });
    const token = mediaVersion;
    const ok = await start;
    if (token !== mediaVersion) return;
    if (!ok) {
      $('enroll-isbn-camera-wrap').classList.add('hidden');
    }
  });

  $('enroll-isbn-scan-close').addEventListener('click', () => {
    stopAllCameras();
    $('enroll-isbn-scan-panel').classList.add('hidden');
  });

  $('enroll-isbn-input').addEventListener('change', (e) => {
    const clean = normalizeIsbn(e.target.value);
    if (clean !== e.target.value) e.target.value = clean;
  });

  $('enroll-sku-input').addEventListener('input', syncEnrollSkuPreview);

  $('receive-snap-lookup-btn').addEventListener('click', async () => {
    if (receiveScanner.running) {
      try {
        const extracted = receiveScanner.captureCover();
        await runCoverMatch(extracted, 'receive');
      } catch (err) {
        showToast(err.message || '擷取書封失敗', 'error');
      }
    } else {
      $('receive-cover-lookup-camera').click();
    }
  });

  for (const input of document.querySelectorAll(
    '#receive-cover-lookup-upload,#receive-cover-lookup-camera'
  )) {
    input.addEventListener('change', async (e) => {
      stopAllCameras();
      const token = mediaVersion;
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      try {
        const extracted = await extractCoverFromFile(file);
        if (token !== mediaVersion) return;
        await runCoverMatch(extracted, 'receive');
      } catch (err) {
        showToast(err.message || '書封比對失敗', 'error');
      }
    });
  }

  $('receive-start-new-btn').addEventListener('click', () => openEnrollForm({}));
  $('receive-lookup-btn').addEventListener('click', () => {
    handleReceiveLookup($('receive-lookup-input').value);
  });
  $('receive-lookup-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleReceiveLookup(e.target.value);
    }
  });

  $('receive-search-results').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-select-restock-sku]');
    if (!btn) return;
    const item = state.catalog.find(
      (c) => normalizeSku(c.sku) === normalizeSku(btn.dataset.selectRestockSku)
    );
    if (item) renderRestockCard(item);
  });

  $('receive-candidates-close').addEventListener('click', () => {
    state.receiveCandidates = [];
    $('receive-candidates-card').classList.add('hidden');
  });
  $('receive-candidates-list').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-select-restock-sku]');
    if (!btn) return;
    const item = state.catalog.find(
      (c) => normalizeSku(c.sku) === normalizeSku(btn.dataset.selectRestockSku)
    );
    if (item) renderRestockCard(item);
  });

  // Restock form
  document.querySelectorAll('.quick-qty-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      $('restock-qty-input').value = btn.dataset.qty;
      updateRestockButtonLabel();
    });
  });
  $('restock-qty-input').addEventListener('input', updateRestockButtonLabel);
  $('restock-cancel-btn').addEventListener('click', () => {
    state.selectedRestockSku = null;
    $('receive-existing-card').classList.add('hidden');
    setReceiveStep(1);
  });
  $('restock-add-cover-btn').addEventListener('click', () => {
    if (state.selectedRestockSku) openCoverModal(state.selectedRestockSku);
  });

  $('confirm-restock-btn').addEventListener('click', async () => {
    if (!state.selectedRestockSku) return;
    const qty = $('restock-qty-input').valueAsNumber;
    if (!Number.isSafeInteger(qty) || qty <= 0) {
      showToast('入庫數量須大於 0', 'error');
      return;
    }
    if (!beginSubmission()) return;
    try {
      const res = await api.receiveOrEnroll({
        isNew: false,
        sku: state.selectedRestockSku,
        deltaQty: qty,
        note: $('restock-note-input').value.trim() || '門市入庫補貨',
        source: 'receive',
      });
      if (!res.ok) {
        showToast(res.error || '入庫失敗', 'error');
        return;
      }
      await completed(res, `已入庫 +${qty}，最新庫存 ${res.item.stock}`);
    } catch (err) {
      showToast(err.message || '入庫失敗', 'error');
    } finally {
      endSubmission();
    }
  });

  // Enroll new item form
  $('enroll-cancel-btn').addEventListener('click', () => {
    stopAllCameras();
    $('enroll-form').classList.add('hidden');
    $('enroll-isbn-scan-panel')?.classList.add('hidden');
    state.enrollSamples = [];
    setReceiveStep(1);
  });
  $('enroll-regen-sku-btn').addEventListener('click', () => {
    const sku = generateInternalSku(state.catalog.map((c) => c.sku));
    $('enroll-sku-input').value = sku;
    state.enrollAutoSku = sku;
    syncEnrollSkuPreview();
  });

  $('enroll-snap-cover-btn').addEventListener('click', () => {
    if (state.enrollSamples.length >= MAX_COVER_SAMPLES) {
      showToast('最多建立 3 張書封樣本，可先刪除舊樣本再重拍', 'error');
      return;
    }
    if (!receiveScanner.running) {
      $('enroll-cover-camera').click();
      return;
    }
    try {
      const extracted = receiveScanner.captureCover();
      state.enrollSamples.push({
        id: `s-${Date.now()}-${state.enrollSamples.length + 1}`,
        q: extracted.quantized,
        thumbnailDataUrl: extracted.thumbnailDataUrl,
        createdAt: new Date().toISOString(),
      });
      renderEnrollSamples();
      showToast(`已擷取第 ${state.enrollSamples.length} 張書封特徵`, 'success');
    } catch (err) {
      showToast(err.message || '擷取書封失敗', 'error');
    }
  });

  for (const input of document.querySelectorAll('#enroll-cover-upload,#enroll-cover-camera')) {
    input.addEventListener('change', async (e) => {
      stopAllCameras();
      const token = mediaVersion;
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      if (state.enrollSamples.length >= MAX_COVER_SAMPLES) {
        showToast('最多建立 3 張書封樣本', 'error');
        return;
      }
      try {
        const extracted = await extractCoverFromFile(file);
        if (token !== mediaVersion) return;
        state.enrollSamples.push({
          id: `s-${Date.now()}-${state.enrollSamples.length + 1}`,
          q: extracted.quantized,
          thumbnailDataUrl: extracted.thumbnailDataUrl,
          createdAt: new Date().toISOString(),
        });
        renderEnrollSamples();
        showToast(`已建立第 ${state.enrollSamples.length} 張書封特徵`, 'success');
      } catch (err) {
        showToast(err.message || '解析圖片失敗', 'error');
      }
    });
  }

  $('enroll-samples-grid').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-remove-enroll-sample]');
    if (!btn) return;
    const idx = toInt(btn.dataset.removeEnrollSample, -1);
    if (idx >= 0) {
      state.enrollSamples.splice(idx, 1);
      renderEnrollSamples();
    }
  });

  $('enroll-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const sku = normalizeSku($('enroll-sku-input').value);
    const isbn = normalizeIsbn($('enroll-isbn-input').value);
    const title = $('enroll-title-input').value.trim();
    const price = $('enroll-price-input').valueAsNumber;
    const deltaQty = $('enroll-qty-input').valueAsNumber;
    const cultureCoinEligible = $('enroll-culture-coin').checked;
    const note = $('enroll-note-input').value.trim() || '新書建檔初始入庫';

    if (![price, deltaQty].every((n) => Number.isSafeInteger(n) && n >= 0)) {
      return showToast('定價與數量須為非負整數', 'error');
    }
    if (!title) {
      showToast('請填寫書名／品名', 'error');
      return;
    }

    if (!beginSubmission()) return;
    try {
      const res = await api.receiveOrEnroll(
        {
          isNew: true,
          sku,
          isbn,
          title,
          price,
          deltaQty,
          culture_coin_eligible: cultureCoinEligible,
          note,
          source: 'enroll',
        },
        state.enrollSamples
      );
      if (!res.ok) {
        showToast(res.error || '建檔失敗', 'error');
        return;
      }
      const savedItem = res.item;
      $('enroll-form').classList.add('hidden');
      $('enroll-isbn-scan-panel')?.classList.add('hidden');
      state.enrollSamples = [];
      if (await completed(res, `已建檔《${savedItem.title}》（SKU：${savedItem.sku}）`)) {
        renderRestockCard(savedItem);
      }
    } catch (err) {
      showToast(err.message || '建檔發生錯誤', 'error');
    } finally {
      endSubmission();
    }
  });

  // Inventory subtabs & filters
  document.querySelectorAll('.subtab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeSubtab = btn.dataset.subtab;
      document.querySelectorAll('.subtab-btn').forEach((b) =>
        b.classList.toggle('active', b === btn)
      );
      document.querySelectorAll('.subtab-panel').forEach((panel) =>
        panel.classList.toggle('active', panel.id === `subtab-${state.activeSubtab}`)
      );
    });
  });

  $('inventory-search-input').addEventListener('input', () => renderCatalogList());
  document.querySelectorAll('.chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      state.inventoryFilter = chip.dataset.filter;
      document.querySelectorAll('.chip').forEach((c) => c.classList.toggle('active', c === chip));
      renderCatalogList();
    });
  });

  $('inventory-catalog-list').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-inv-action]');
    if (!btn) return;
    const sku = btn.dataset.sku;
    const action = btn.dataset.invAction;
    const item = state.catalog.find((c) => normalizeSku(c.sku) === normalizeSku(sku));
    if (!item) return;

    if (action === 'cover') {
      openCoverModal(sku);
    } else if (action === 'restock') {
      switchTab('receive');
      renderRestockCard(item);
    } else if (action === 'cart') {
      switchTab('checkout');
      addToCart(sku, 1);
    }
  });

  // Cover Modal
  modalScanner = new DualTrackScanner($('modal-video'), {
    onStatus: () => {},
    onError: (msg) => showToast(msg, 'error'),
  });

  $('cover-modal-close').addEventListener('click', closeCoverModal);
  $('cover-modal').addEventListener('click', (e) => {
    if (e.target === $('cover-modal')) closeCoverModal();
  });

  $('modal-camera-btn').addEventListener('click', async () => {
    if (modalScanner.running || modalScanner.starting) {
      modalScanner.stop();
      $('modal-camera-wrap').classList.add('hidden');
      $('modal-snap-btn').classList.add('hidden');
      $('modal-camera-btn').textContent = '開啟鏡頭拍攝';
    } else {
      $('modal-camera-wrap').classList.remove('hidden');
      const start = modalScanner.start({ enableBarcode: false });
      const token = mediaVersion;
      const ok = await start;
      if (token !== mediaVersion) return;
      if (ok) {
        $('modal-snap-btn').classList.remove('hidden');
        $('modal-camera-btn').textContent = '關閉鏡頭';
      } else {
        $('modal-camera-wrap').classList.add('hidden');
      }
    }
  });

  $('modal-snap-btn').addEventListener('click', () => {
    if (state.modalSamples.length >= MAX_COVER_SAMPLES) {
      showToast('最多保存 3 張書封樣本，請先刪除舊樣本', 'error');
      return;
    }
    try {
      const extracted = modalScanner.captureCover();
      state.modalSamples.push({
        id: `s-${Date.now()}-${state.modalSamples.length + 1}`,
        q: extracted.quantized,
        thumbnailDataUrl: extracted.thumbnailDataUrl,
        createdAt: new Date().toISOString(),
      });
      renderModalSamples();
    } catch (err) {
      showToast(err.message || '擷取失敗', 'error');
    }
  });

  for (const input of document.querySelectorAll('#modal-cover-upload,#modal-cover-camera')) {
    input.addEventListener('change', async (e) => {
      stopAllCameras();
      const token = mediaVersion;
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      if (state.modalSamples.length >= MAX_COVER_SAMPLES) {
        showToast('最多保存 3 張書封樣本', 'error');
        return;
      }
      try {
        const extracted = await extractCoverFromFile(file);
        if (token !== mediaVersion) return;
        state.modalSamples.push({
          id: `s-${Date.now()}-${state.modalSamples.length + 1}`,
          q: extracted.quantized,
          thumbnailDataUrl: extracted.thumbnailDataUrl,
          createdAt: new Date().toISOString(),
        });
        renderModalSamples();
      } catch (err) {
        showToast(err.message || '讀取圖片失敗', 'error');
      }
    });
  }

  $('cover-modal-samples').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-remove-modal-sample]');
    if (!btn) return;
    const idx = toInt(btn.dataset.removeModalSample, -1);
    if (idx >= 0) {
      state.modalSamples.splice(idx, 1);
      renderModalSamples();
    }
  });

  $('cover-modal-save').addEventListener('click', async () => {
    if (!state.modalTargetSku) return;
    if (!beginSubmission()) return;
    try {
      const res = await api.updateCoverSamples(state.modalTargetSku, state.modalSamples);
      if (!res.ok) {
        showToast(res.error || '儲存書封特徵失敗', 'error');
        return;
      }
      await completed(res, `已更新書封特徵（共 ${state.modalSamples.length} 張）`);
      closeCoverModal();
    } catch (err) {
      showToast(err.message || '儲存書封特徵失敗', 'error');
    } finally {
      endSubmission();
    }
  });

  $('reset-demo-btn').addEventListener('click', async () => {
    if (!beginSubmission()) return;
    try {
      await api.resetDemo();
      resetSource();
      await refreshData();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      endSubmission();
    }
  });
}

async function initApp() {
  bindEvents();
  await refreshData({ silent: true });
}

initApp();
