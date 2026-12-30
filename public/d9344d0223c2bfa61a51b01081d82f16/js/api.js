import {
  applyCheckoutToState,
  applyReceiveToState,
  normalizeCatalogItem, serializeCoverFeatures,
  normalizeSku,
} from './domain.js';
import {
  clearAllCoverRecords,
  loadDemoState,
  resetDemoState,
  saveCoverSamples,
  saveDemoState,
  syncCoversFromCatalog,
} from './storage.js';

function coverFields(samples) {
  return {cover_sample_count:samples.length, cover_features_json:serializeCoverFeatures(samples)};
}

function newId() {
  return 'req-' + Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8,'0')).join('');
}

export class PosApiClient {
  constructor() {
    this.status = 'connecting';
    this.version = 0;
    this.busy = false;
  }

  get source() { return 'demo'; }

  async bootstrap() {
    const mode = 'demo';
    if (this.busy) throw new Error('交易處理中');
    const version = ++this.version;
    this.status = 'connecting';
    const current = () => version === this.version;
    try {
      const data = loadDemoState();
      if (!current()) return null;
      if (![data?.catalog,data?.inventoryLogs,data?.salesLogs].every(Array.isArray)) throw new Error('同步資料不完整');
      const seen = new Set();
      const catalog = data.catalog.map(raw => {
        const key = normalizeSku(raw.sku);
        if (!key || seen.has(key) || ![raw.price,raw.stock,raw.reserved].every(n => Number.isSafeInteger(n) && n >= 0) ||
            typeof raw.culture_coin_eligible !== 'boolean') throw new Error('主檔欄位錯誤或 SKU 重複');
        seen.add(key);
        return normalizeCatalogItem(raw);
      });
      await syncCoversFromCatalog(catalog,this.source,current);
      if (!current()) return null;
      this.status = mode;
      return {...data,ok:true,mode,catalog};
    } catch (err) {
      if (!current()) return null;
      this.status = 'error';
      throw err;
    }
  }

  async submit(action, input, samples = null) {
    if (this.busy || this.status !== 'demo') throw new Error('交易中或尚未載入成功');
    this.busy = true;
    try {
      const payload = {...input,requestId:newId()};
      if (samples) Object.assign(payload,coverFields(samples));
      let result;
      const state = loadDemoState();
      if (action === 'checkout') result = applyCheckoutToState(state,payload);
      else if (action === 'update_cover') {
        const item = state.catalog.find(i => i.sku === payload.sku);
        if (!item) throw new Error('找不到商品');
        Object.assign(item,coverFields(samples),{updated_at:new Date().toISOString()});
        result = {ok:true,item,state};
      } else result = applyReceiveToState(state,payload);
      if (!result.ok) return result;
      saveDemoState(result.state);
      if (samples) {
        try { await saveCoverSamples(result.item.sku,samples,this.source); }
        catch { result.warning = '書封縮圖快取失敗'; }
      }
      return result;
    } finally { this.busy = false; }
  }

  checkout(payload) { return this.submit('checkout',payload); }
  receiveOrEnroll(payload, samples = null) {
    return this.submit(payload.isNew ? 'create_item' : 'receive',payload,payload.isNew ? samples : null);
  }
  updateCoverSamples(sku,samples) {
    return this.submit('update_cover',{sku:normalizeSku(sku)},samples);
  }
  async resetDemo() {
    if (this.status !== 'demo' || this.busy) throw new Error('請先切換至 Demo');
    await clearAllCoverRecords('demo');
    resetDemoState();
  }
}
