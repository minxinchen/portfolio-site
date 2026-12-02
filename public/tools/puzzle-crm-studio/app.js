// PuzzleCRM Studio v3 — Modular Puzzle Workflow + B2B Business Logic + Item Catalog CRUD + Gantt & Charts
import {
  escapeHtml,
  classifyDueDate as coreClassifyDueDate,
  checkStageExitCriteria,
  isDealRotting,
  computeSalesVelocity
} from "./lib/crm-core.mjs";

const THEMES = [
  { id: "lab-dark",     label: "Research Lab Dark",  dot: "#0b1015", defaultAccent: "#10b981" },
  { id: "nordic-light", label: "Nordic Clean Light", dot: "#f4f7f9", defaultAccent: "#059669" },
  { id: "exec-legal",   label: "Executive Legal",    dot: "#162133", defaultAccent: "#e5b567" },
  { id: "warm-paper",   label: "Warm Paper",         dot: "#f7f3ec", defaultAccent: "#b45309" },
  { id: "ops-contrast", label: "High-Contrast Ops",  dot: "#000000", defaultAccent: "#38bdf8" },
  { id: "saas-indigo",  label: "SaaS Indigo",        dot: "#eef0ff", defaultAccent: "#4f46e5" }
];
const ACCENT_SWATCHES = ["#10b981", "#38bdf8", "#4f46e5", "#e5b567", "#f43f5e", "#f97316"];
const CHART_COLORS = ["#10b981", "#38bdf8", "#818cf8", "#fbbf24", "#f97316", "#f43f5e", "#a855f7"];

const PUZZLE_ZONES = [
  {
    id: "input", title: "01 · 入口拼圖 INPUT",
    blocks: [
      { id: "gasSync", label: "Google Sheet GAS" },
      { id: "wpForm",  label: "WP 進線表單" }
    ]
  },
  {
    id: "data", title: "02 · 資料拼圖 DATA",
    blocks: [
      { id: "casesCrud",    label: "案件 CRUD", locked: true },
      { id: "itemsCrud",    label: "項目型錄 CRUD" },
      { id: "customFields", label: "自訂類別欄位" },
      { id: "b2bLogic",     label: "B2B 雙客戶/報價" }
    ]
  },
  {
    id: "visual", title: "03 · 視覺拼圖 VISUAL",
    blocks: [
      { id: "kanbanView",  label: "Pipedrive 看板" },
      { id: "ganttChart",  label: "甘特圖" },
      { id: "multiCharts", label: "環形/氣泡/流速" }
    ]
  },
  {
    id: "ext", title: "04 · 延伸實戰 FAQ",
    blocks: [
      { id: "extFaq", label: "Power Query · n8n · ERP" }
    ]
  }
];

const DEFAULT_STAGES = [
  { id: "lead",        label: "詢價立案",   color: "#38bdf8", probability: 15, rottingDays: 5 },
  { id: "qualified",   label: "規格確認",   color: "#818cf8", probability: 35, rottingDays: 10 },
  { id: "proposal",    label: "提案報價",   color: "#fbbf24", probability: 60, rottingDays: 14 },
  { id: "negotiation", label: "談判／批示", color: "#f97316", probability: 85, rottingDays: 14 },
  { id: "won",         label: "已成交",     color: "#10b981", probability: 100, rottingDays: 365 },
  { id: "lost",        label: "已流失",     color: "#94a3b8", probability: 0, rottingDays: 365 }
];

const DEFAULT_CUSTOM_FIELDS = [
  { id: "cf_category", label: "商機類別", type: "select", options: ["企業新購", "年度續約", "擴充加購", "顧問專案"], visibleOnCard: true },
  { id: "cf_source",   label: "來源管道", type: "select", options: ["官網表單", "客戶轉介", "主動開發", "線上活動"], visibleOnCard: false }
];

const QUOTE_STATUS_LABELS = {
  draft: "草稿",
  pending_approval: "待主管批示",
  approved: "已核准",
  sent: "已寄送（鎖定）",
  expired: "已過期"
};

function relDate(offsetDays) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}
function relIso(offsetDays) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return d.toISOString();
}
function colLetter(idxZeroBased) {
  let n = idxZeroBased;
  let s = "";
  while (n >= 0) {
    s = String.fromCharCode((n % 26) + 65) + s;
    n = Math.floor(n / 26) - 1;
  }
  return s;
}

function defaultSeedItems() {
  const now = new Date().toISOString();
  return [
    { id: "item_1", code: "PLAN-PRO", name: "企業標準年約方案（10 席次）", category: "核心方案", unitPrice: 120000, spec: "含基礎導入與線上客服", active: true, updatedAt: now },
    { id: "item_2", code: "ADD-ON",   name: "專屬導入與團隊教育訓練",     category: "加值服務", unitPrice: 45000,  spec: "含 2 場線上工作坊", active: true, updatedAt: now },
    { id: "item_3", code: "SUP-YR",   name: "年度優先技術支援合約",       category: "維運合約", unitPrice: 36000,  spec: "SLA 4 小時內回覆", active: true, updatedAt: now }
  ];
}

function defaultSeedRecords() {
  return [
    {
      id: "rec_seed_1",
      name: "晨光雲端企業年約導入案",
      company: "晨光雲端科技",
      dealer: "亞太整合夥伴",
      endUser: "晨光雲端科技",
      email: "alex.lin@sunrise-cloud.example",
      stage: "proposal",
      value: 165000,
      itemIds: ["item_1", "item_2"],
      startDate: relDate(-16),
      dueDate: relDate(4),
      quoteVersion: "v2",
      quoteStatus: "pending_approval",
      quoteValidUntil: relDate(24),
      lostReason: "",
      tags: ["高優先", "企業新購"],
      owner: "Nio",
      customValues: { cf_category: "企業新購", cf_source: "客戶轉介" },
      notes: [{ id: "n1", at: relIso(-2), text: "[主管批注] v2 已更新教育訓練折扣，待核准後寄出。" }],
      stageEnteredAt: relIso(-16),
      lastActivityAt: relIso(-16),
      updatedAt: relIso(-2)
    },
    {
      id: "rec_seed_2",
      name: "WP 官網詢價：團隊導入與年約評估",
      company: "海風數位零售",
      dealer: "",
      endUser: "海風數位零售",
      email: "ops@seabreeze.example",
      stage: "lead",
      value: 120000,
      itemIds: ["item_1"],
      startDate: relDate(-6),
      dueDate: relDate(-1),
      quoteVersion: "v1",
      quoteStatus: "draft",
      quoteValidUntil: "",
      lostReason: "",
      tags: ["WP-Form", "Inbound"],
      owner: "Nio",
      customValues: { cf_category: "企業新購", cf_source: "官網表單" },
      notes: [{ id: "n2", at: relIso(-6), text: "[來信回覆] 透過官網聯絡表單進線，需安排初次需求訪談。" }],
      stageEnteredAt: relIso(-6),
      lastActivityAt: relIso(-6),
      updatedAt: relIso(-6)
    },
    {
      id: "rec_seed_3",
      name: "星曜貿易年度續約與席次擴充",
      company: "星曜國際貿易",
      dealer: "合夥經銷商 A",
      endUser: "星曜國際貿易",
      email: "sales@starlight-trade.example",
      stage: "negotiation",
      value: 156000,
      itemIds: ["item_1", "item_3"],
      startDate: relDate(-10),
      dueDate: relDate(12),
      quoteVersion: "v1",
      quoteStatus: "sent",
      quoteValidUntil: relDate(18),
      lostReason: "",
      tags: ["續約", "大單"],
      owner: "Nio",
      customValues: { cf_category: "年度續約", cf_source: "客戶轉介" },
      notes: [{ id: "n3", at: relIso(-1), text: "[視訊會議] 客戶已確認報價條件，預計下週簽回合約。" }],
      stageEnteredAt: relIso(-5),
      lastActivityAt: relIso(-1),
      updatedAt: relIso(-1)
    },
    {
      id: "rec_seed_4",
      name: "綠葉品牌顧問專案（第一階段）",
      company: "綠葉生活選物",
      dealer: "",
      endUser: "綠葉生活選物",
      email: "pm@greenleaf.example",
      stage: "won",
      value: 81000,
      itemIds: ["item_2", "item_3"],
      startDate: relDate(-22),
      dueDate: relDate(15),
      quoteVersion: "v1",
      quoteStatus: "sent",
      quoteValidUntil: relDate(8),
      lostReason: "",
      tags: ["已成交"],
      owner: "Nio",
      customValues: { cf_category: "顧問專案", cf_source: "線上活動" },
      notes: [{ id: "n4", at: relIso(-2), text: "[電話聯繫] 款項已確認，正式進入導入排程。" }],
      stageEnteredAt: relIso(-2),
      lastActivityAt: relIso(-2),
      updatedAt: relIso(-2)
    }
  ];
}

function defaultWorkspace(wsId) {
  return {
    workspaceId: wsId,
    title: "PuzzleCRM Studio",
    stages: DEFAULT_STAGES.map(s => ({ ...s })),
    customFields: DEFAULT_CUSTOM_FIELDS.map(f => ({ ...f, options: [...(f.options || [])] })),
    items: defaultSeedItems(),
    ui: {
      view: "kanban",
      theme: "lab-dark",
      accent: "#10b981",
      radius: "10px",
      density: "normal",
      chartFieldId: "cf_category",
      puzzleCollapsed: false,
      puzzleBlocks: {
        gasSync: true, wpForm: true,
        casesCrud: true, itemsCrud: true, customFields: true, b2bLogic: true,
        kanbanView: true, ganttChart: true, multiCharts: true,
        extFaq: true
      }
    },
    sheetUrl: "",
    records: defaultSeedRecords()
  };
}

function classifyDueDate(dueDateStr) {
  const { status, daysDiff } = coreClassifyDueDate(dueDateStr);
  if (status === "empty") return { bucket: "none", label: "未排定", days: null };
  if (status === "overdue") return { bucket: "overdue", label: `已逾期 ${Math.abs(daysDiff)} 天`, days: daysDiff };
  if (status === "urgent") return { bucket: "urgent", label: daysDiff === 0 ? "今天到期" : `${daysDiff} 天內`, days: daysDiff };
  if (status === "soon") return { bucket: "soon", label: `${daysDiff} 天後`, days: daysDiff };
  return { bucket: "safe", label: String(dueDateStr), days: daysDiff };
}

function formatMoney(n) { return `NT$ ${(Number(n) || 0).toLocaleString("zh-TW")}`; }
function safeJsonForScript(val) {
  return JSON.stringify(val).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026").replace(/\//g, "\\/");
}

function getWorkspaceIdFromUrl() {
  const ws = (new URLSearchParams(window.location.search).get("ws") || "").trim();
  return ws && /^[a-zA-Z0-9_-]{3,80}$/.test(ws) ? ws : "local-default";
}
function setWorkspaceUrl(wsId) {
  const u = new URL(window.location.href);
  u.searchParams.set("ws", wsId);
  window.history.replaceState({}, "", u.toString());
}

const STORAGE_PREFIX = "puzzle_crm_ws_v3_gen:";
const ENDPOINT_KEY = "wp_crm_designer_endpoint_v1";
const PENDING_PREFIX = "puzzle_crm_pending_v3:";

function normalizeWorkspace(raw, wsId) {
  const base = defaultWorkspace(wsId);
  if (!raw || typeof raw !== "object") return base;
  return {
    workspaceId: wsId,
    title: raw.title || base.title,
    stages: Array.isArray(raw.stages) && raw.stages.length ? raw.stages : base.stages,
    customFields: Array.isArray(raw.customFields) ? raw.customFields : base.customFields,
    items: Array.isArray(raw.items) ? raw.items : base.items,
    ui: {
      ...base.ui,
      ...(raw.ui || {}),
      puzzleBlocks: { ...base.ui.puzzleBlocks, ...(raw.ui?.puzzleBlocks || {}), casesCrud: true }
    },
    sheetUrl: raw.sheetUrl || "",
    records: Array.isArray(raw.records) ? raw.records : base.records
  };
}

function loadLocalWorkspace(wsId) {
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + wsId);
    if (raw) return normalizeWorkspace(JSON.parse(raw), wsId);
  } catch {}
  return defaultWorkspace(wsId);
}
function saveLocalWorkspace() {
  try { localStorage.setItem(STORAGE_PREFIX + state.ws.workspaceId, JSON.stringify(state.ws)); } catch {}
}
function getEndpoint() { try { return (localStorage.getItem(ENDPOINT_KEY) || "").trim(); } catch { return ""; } }
function setEndpoint(url) { try { localStorage.setItem(ENDPOINT_KEY, url.trim()); } catch {} }
function hasPendingSync(wsId) { try { return localStorage.getItem(PENDING_PREFIX + wsId) === "1"; } catch { return false; } }
function markPendingSync(wsId, flag) {
  try { flag ? localStorage.setItem(PENDING_PREFIX + wsId, "1") : localStorage.removeItem(PENDING_PREFIX + wsId); } catch {}
}

const state = {
  ws: loadLocalWorkspace(getWorkspaceIdFromUrl()),
  search: "",
  categoryFilter: "",
  quickFilter: "all", // "all" | "open" | "rotting"
  editingItemId: null,
  drawerRecordId: null
};

let toastTimer = null;
function showToast(title, body, isGood = false) {
  const el = document.getElementById("toast");
  el.className = `toast ${isGood ? "good" : ""}`;
  document.getElementById("toast-title").textContent = title;
  document.getElementById("toast-body").textContent = body;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), 3800);
}

let remoteQueue = Promise.resolve();
function setSyncUI(mode, text) {
  const pill = document.getElementById("sync-pill");
  pill.className = `sync-pill ${mode === "error" ? "error" : ""}`;
  document.getElementById("sync-label").textContent = text;
}
async function callRemote(payload, method = "POST") {
  const ep = getEndpoint();
  if (!ep) return null;
  try {
    setSyncUI("local", "同步中…");
    let res;
    if (method === "GET") {
      const u = new URL(ep, window.location.origin);
      Object.entries(payload).forEach(([k, v]) => u.searchParams.set(k, String(v)));
      res = await fetch(u.toString());
    } else {
      res = await fetch(ep, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(payload) });
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!data || data.ok === false) throw new Error(data?.error || "Remote error");
    setSyncUI("live", "Google Drive 已同步");
    return data;
  } catch (err) {
    setSyncUI("error", "遠端離線（已存本機）");
    return { ok: false, error: err.message };
  }
}
function enqueueWrite(wsId, payload) {
  if (!getEndpoint() || wsId.startsWith("local-")) return;
  markPendingSync(wsId, true);
  remoteQueue = remoteQueue.then(async () => {
    const res = await callRemote(payload, "POST");
    if (res && res.ok) markPendingSync(wsId, false);
  });
}
const syncRecordUpsert = rec => { saveLocalWorkspace(); enqueueWrite(state.ws.workspaceId, { action: "upsert_record", ws: state.ws.workspaceId, record: rec }); };
const syncRecordDelete = id  => { saveLocalWorkspace(); enqueueWrite(state.ws.workspaceId, { action: "delete_record", ws: state.ws.workspaceId, id }); };
const syncItemUpsert   = item => { saveLocalWorkspace(); enqueueWrite(state.ws.workspaceId, { action: "upsert_item", ws: state.ws.workspaceId, item }); };
const syncItemDelete   = id   => { saveLocalWorkspace(); enqueueWrite(state.ws.workspaceId, { action: "delete_item", ws: state.ws.workspaceId, id }); };
const syncSchema = () => {
  saveLocalWorkspace();
  enqueueWrite(state.ws.workspaceId, {
    action: "save_schema", ws: state.ws.workspaceId,
    schema: { title: state.ws.title, stages: state.ws.stages, customFields: state.ws.customFields, ui: state.ws.ui }
  });
};

function applyDesignTokens() {
  const { ui } = state.ws;
  const root = document.documentElement;
  root.dataset.theme = ui.theme;
  root.dataset.density = ui.density;
  root.style.setProperty("--accent", ui.accent);
  root.style.setProperty("--radius", ui.radius);
  document.getElementById("ws-title-display").textContent = state.ws.title;
  document.getElementById("ws-id-display").textContent = `ws: ${state.ws.workspaceId} · 零月費高響應`;
  document.getElementById("btn-wp-form").classList.toggle("hidden", !ui.puzzleBlocks.wpForm);
  document.getElementById("btn-open-cf-modal").classList.toggle("hidden", !ui.puzzleBlocks.customFields);
}

// --- 1. Render Interactive SVG + Vibe Motion Puzzle Flow Canvas ---
function renderPuzzleCanvas() {
  const blocks = state.ws.ui.puzzleBlocks;
  const allBlocks = PUZZLE_ZONES.flatMap(z => z.blocks);
  const activeCount = allBlocks.filter(b => blocks[b.id]).length;
  document.getElementById("puzzle-active-summary").textContent = `已接上 ${activeCount} / ${allBlocks.length} 塊拼圖`;
  document.getElementById("puzzle-flow-wrap").classList.toggle("hidden", state.ws.ui.puzzleCollapsed);
  document.getElementById("btn-collapse-puzzle").textContent = state.ws.ui.puzzleCollapsed ? "展開拼圖區" : "收合拼圖區";

  // Light up SVG connectors dynamically
  const z1 = blocks.gasSync || blocks.wpForm;
  const z2 = blocks.casesCrud;
  const z3 = blocks.kanbanView || blocks.ganttChart || blocks.multiCharts;
  const z4 = blocks.extFaq;
  document.getElementById("flow-1-2").classList.toggle("active", Boolean(z1 && z2));
  document.getElementById("flow-2-3").classList.toggle("active", Boolean(z2 && z3));
  document.getElementById("flow-3-4").classList.toggle("active", Boolean(z3 && z4));

  const zonesEl = document.getElementById("puzzle-zones");
  zonesEl.innerHTML = PUZZLE_ZONES.map(z => `
    <div class="puzzle-zone">
      <div class="puzzle-zone-title"><span>${z.title}</span></div>
      <div class="puzzle-chips">
        ${z.blocks.map(b => `
          <button class="puzzle-chip ${blocks[b.id] ? "active" : ""} ${b.locked ? "locked" : ""}" data-puzzle-toggle="${b.id}" type="button" title="${b.locked ? "核心必開模組" : "點擊切換此拼圖塊"}">
            <span class="p-dot"></span>
            <span>${escapeHtml(b.label)}</span>
          </button>
        `).join("")}
      </div>
    </div>
  `).join("");

  zonesEl.querySelectorAll("[data-puzzle-toggle]").forEach(btn => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.puzzleToggle;
      if (id === "casesCrud") return;
      state.ws.ui.puzzleBlocks[id] = !state.ws.ui.puzzleBlocks[id];
      renderAll();
      syncSchema();
    });
  });

  // Sync tab visibility with active puzzle blocks
  document.querySelector('[data-view="items"]').classList.toggle("hidden", !blocks.itemsCrud);
  document.querySelector('[data-view="insights"]').classList.toggle("hidden", !blocks.ganttChart && !blocks.multiCharts);
  document.querySelector('[data-view="faq"]').classList.toggle("hidden", !blocks.extFaq);
  document.querySelector('[data-view="kanban"]').classList.toggle("hidden", !blocks.kanbanView);

  // If current active view was turned off, fall back cleanly
  const curTab = document.querySelector(`[data-view="${state.ws.ui.view}"]`);
  if (curTab && curTab.classList.contains("hidden")) {
    state.ws.ui.view = "table";
  }
}

function getFilteredRecords() {
  const q = state.search.trim().toLowerCase();
  const cat = state.categoryFilter;
  const qf = state.quickFilter;
  return state.ws.records.filter(r => {
    if (qf === "open" && (r.stage === "won" || r.stage === "lost")) return false;
    if (qf === "rotting" && !isDealRotting(r, state.ws.stages).rotting) return false;
    if (cat) {
      const [fid, val] = cat.split("::");
      if (String(r.customValues?.[fid] ?? "") !== val) return false;
    }
    if (!q) return true;
    const cfText = Object.values(r.customValues || {}).join(" ");
    const hay = [r.name, r.company, r.dealer, r.endUser, r.email, r.owner, cfText, ...(r.tags || [])].join(" ").toLowerCase();
    return hay.includes(q);
  });
}

// --- 2. Sales Velocity & Clickable KPI Strip ---
function renderKpiAndFilters() {
  const allRecs = state.ws.records;
  const vel = computeSalesVelocity(allRecs, state.ws.stages);
  const stageMap = Object.fromEntries(state.ws.stages.map(s => [s.id, s]));
  const openRecs = allRecs.filter(r => r.stage !== "won" && r.stage !== "lost");
  const openVal = openRecs.reduce((s, r) => s + (Number(r.value) || 0), 0);
  const weightedVal = Math.round(openRecs.reduce((s, r) => s + (Number(r.value) || 0) * ((Number(stageMap[r.stage]?.probability) || 0) / 100), 0));
  const rottingCnt = openRecs.filter(r => isDealRotting(r, state.ws.stages).rotting).length;

  const strip = document.getElementById("kpi-strip");
  strip.innerHTML = `
    <div class="kpi-card clickable ${state.quickFilter === "open" ? "filter-active" : ""}" data-qf="open" title="點擊只看進行中商機"><span>進行中商機 (${openRecs.length})</span><strong>${formatMoney(openVal)}</strong><small>加權估算 ${formatMoney(weightedVal)}</small></div>
    <div class="kpi-card good clickable ${state.quickFilter === "all" ? "filter-active" : ""}" data-qf="all" title="點擊顯示全部案件"><span>銷售流速 (Velocity)</span><strong>${formatMoney(vel.dailyVelocity)}/天</strong><small>週期 ${vel.avgCycleDays} 天 · 勝率 ${vel.winRatePct}%</small></div>
    <div class="kpi-card"><span>平均客單價</span><strong>${formatMoney(vel.avgDealSize)}</strong><small>有效商機 ${vel.openCount} 筆</small></div>
    <div class="kpi-card clickable ${rottingCnt > 0 ? "bad" : ""} ${state.quickFilter === "rotting" ? "filter-active" : ""}" data-qf="rotting" title="點擊只看停滯警示案件"><span>停滯警示 (ROTTING)</span><strong>${rottingCnt} 筆</strong><small>${state.quickFilter === "rotting" ? "篩選中（再點取消）" : "點擊快速篩選"}</small></div>
    <div class="kpi-card clickable" data-jump-items="1" title="點擊前往項目型錄 CRUD"><span>項目型錄數</span><strong>${state.ws.items.filter(i => i.active !== false).length} 項</strong><small>總項目 ${state.ws.items.length}（點擊管理）</small></div>
  `;
  strip.querySelectorAll("[data-qf]").forEach(el => {
    el.addEventListener("click", () => {
      const target = el.dataset.qf;
      state.quickFilter = state.quickFilter === target ? "all" : target;
      renderAll();
    });
  });
  const jumpItems = strip.querySelector("[data-jump-items]");
  if (jumpItems) {
    jumpItems.addEventListener("click", () => {
      if (state.ws.ui.puzzleBlocks.itemsCrud) { state.ws.ui.view = "items"; renderView(); }
    });
  }

  const catFilterEl = document.getElementById("category-filter");
  const opts = [];
  state.ws.customFields.filter(f => f.type === "select").forEach(f => {
    (f.options || []).forEach(o => opts.push({ key: `${f.id}::${o}`, label: `${f.label}：${o}` }));
  });
  catFilterEl.innerHTML = `<option value="">全部自訂類別</option>` +
    opts.map(o => `<option value="${escapeHtml(o.key)}" ${o.key === state.categoryFilter ? "selected" : ""}>${escapeHtml(o.label)}</option>`).join("");
}

// --- 3. SVG Chart Renderers (Gantt, Donut, Bubble, Funnel) ---
function renderGanttSvg(records, stages) {
  const scheduled = records.filter(r => r.dueDate || r.startDate);
  const unscheduled = records.filter(r => !r.dueDate && !r.startDate);
  if (!scheduled.length && !unscheduled.length) return `<div class="empty-state">尚無案件資料</div>`;

  const stageMap = Object.fromEntries(stages.map(s => [s.id, s]));
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const todayMs = today.getTime();
  const DAY = 86400000;

  const parsed = scheduled.map(r => {
    const endRaw = r.dueDate ? new Date(`${r.dueDate}T00:00:00`).getTime() : NaN;
    const startRaw = r.startDate ? new Date(`${r.startDate}T00:00:00`).getTime() : NaN;
    const hasBoth = Number.isFinite(startRaw) && Number.isFinite(endRaw) && endRaw >= startRaw;
    const milestoneMs = Number.isFinite(endRaw) ? endRaw : startRaw;
    return {
      rec: r,
      hasBoth,
      startMs: hasBoth ? startRaw : milestoneMs,
      endMs: hasBoth ? endRaw : milestoneMs,
      due: classifyDueDate(r.dueDate),
      rot: isDealRotting(r, stages)
    };
  }).sort((a, b) => a.startMs - b.startMs);

  const minMs = parsed.length ? Math.min(todayMs - 5 * DAY, ...parsed.map(p => p.startMs)) - 2 * DAY : todayMs - 5 * DAY;
  const maxMs = parsed.length ? Math.max(todayMs + 14 * DAY, ...parsed.map(p => p.endMs)) + 3 * DAY : todayMs + 14 * DAY;
  const spanMs = Math.max(7 * DAY, maxMs - minMs);

  const labelW = 205, chartW = 640, svgW = labelW + chartW + 30, topH = 28, rowH = 36;
  const svgH = topH + Math.max(1, parsed.length) * rowH + 14;
  const xOf = ms => labelW + ((ms - minMs) / spanMs) * chartW;

  const ticks = [];
  const stepDays = Math.max(5, Math.ceil((spanMs / DAY) / 7));
  for (let ms = minMs; ms <= maxMs; ms += stepDays * DAY) {
    const d = new Date(ms);
    const x = xOf(ms);
    ticks.push(`<line x1="${x}" y1="${topH}" x2="${x}" y2="${svgH - 8}" stroke="var(--line)" stroke-dasharray="2 3" /><text x="${x}" y="17" text-anchor="middle" fill="var(--muted)" font-size="10" font-family="var(--font-mono)">${d.getMonth() + 1}/${d.getDate()}</text>`);
  }

  const todayX = xOf(todayMs);
  const rows = parsed.map((p, i) => {
    const y = topH + i * rowH;
    const x1 = xOf(p.startMs);
    const w = Math.max(18, xOf(p.endMs) - x1);
    const st = stageMap[p.rec.stage];
    const barColor = (p.due.bucket === "overdue" || p.rot.rotting) ? "var(--bad)" : (st?.color || "var(--accent)");
    const shape = p.hasBoth
      ? `<rect class="gantt-bar" x="${x1}" y="7" width="${w}" height="20" rx="5" fill="${escapeHtml(barColor)}" opacity="0.9" />`
      : `<polygon class="gantt-bar" points="${x1},8 ${x1 + 9},17 ${x1},26 ${x1 - 9},17" fill="${escapeHtml(barColor)}" />`;
    const labelX = p.hasBoth ? x1 + w + 6 : x1 + 14;
    return `
      <g class="gantt-bar-group" data-open-record="${escapeHtml(p.rec.id)}" transform="translate(0,${y})">
        <line x1="0" y1="${rowH}" x2="${svgW}" y2="${rowH}" stroke="var(--line)" opacity="0.45" />
        <text x="6" y="15" fill="var(--ink)" font-size="12" font-weight="600">${escapeHtml(p.rec.name.slice(0, 14))}</text>
        <text x="6" y="29" fill="var(--muted)" font-size="10" font-family="var(--font-mono)">${escapeHtml(st?.label || "")} · ${formatMoney(p.rec.value)}</text>
        ${shape}
        <text x="${labelX}" y="21" fill="var(--ink-2)" font-size="10" font-family="var(--font-mono)">${escapeHtml(p.rot.rotting ? `停滯 ${p.rot.idleDays}天` : p.due.label)}${p.hasBoth ? "" : " (里程碑)"}</text>
      </g>
    `;
  }).join("");

  const unschedHtml = unscheduled.length ? `
    <div style="margin-top:10px;font-size:12px;color:var(--muted)">
      未排定日期案件（不編造假工期）：${unscheduled.map(r => `<button class="btn ghost sm" data-open-record="${escapeHtml(r.id)}" type="button">${escapeHtml(r.name)}（未排定）</button>`).join(" ")}
    </div>
  ` : "";

  return `
    <div class="gantt-wrap">
      <svg viewBox="0 0 ${svgW} ${svgH}" style="width:100%;min-width:680px;height:auto;display:block">
        ${ticks.join("")}
        ${rows}
        <line x1="${todayX}" y1="${topH - 4}" x2="${todayX}" y2="${svgH - 4}" stroke="var(--bad)" stroke-width="1.6" stroke-dasharray="4 3" />
        <rect x="${todayX - 20}" y="2" width="40" height="15" rx="4" fill="var(--bad)" />
        <text x="${todayX}" y="13" text-anchor="middle" fill="#fff" font-size="9.5" font-weight="700" font-family="var(--font-mono)">TODAY</text>
      </svg>
    </div>
    ${unschedHtml}
  `;
}

function renderDonutChart(records, fieldId) {
  const field = state.ws.customFields.find(f => f.id === fieldId);
  const buckets = new Map();
  records.forEach(r => {
    const key = (field ? String(r.customValues?.[field.id] ?? "").trim() : "") || "未分類";
    const cur = buckets.get(key) || { label: key, count: 0, value: 0 };
    cur.count += 1; cur.value += Number(r.value) || 0;
    buckets.set(key, cur);
  });
  const list = Array.from(buckets.values()).sort((a, b) => b.value - a.value);
  const totalVal = list.reduce((s, x) => s + x.value, 0);
  if (!list.length || totalVal === 0) return `<div class="empty-state">尚無金額資料</div>`;

  const r = 56, cx = 75, cy = 75, circ = 2 * Math.PI * r;
  let offset = 0;
  const arcs = list.map((item, idx) => {
    const dash = (item.value / totalVal) * circ;
    const arc = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${CHART_COLORS[idx % CHART_COLORS.length]}" stroke-width="20" stroke-dasharray="${dash} ${circ - dash}" stroke-dashoffset="${-offset}" transform="rotate(-90 ${cx} ${cy})" />`;
    offset += dash;
    return arc;
  }).join("");

  return `
    <div class="donut-layout">
      <svg viewBox="0 0 150 150" style="width:150px;height:150px;display:block;margin:auto">
        <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="var(--surface-2)" stroke-width="20" />
        ${arcs}
        <text x="${cx}" y="${cy - 4}" text-anchor="middle" fill="var(--muted)" font-size="10" font-family="var(--font-mono)">TOTAL</text>
        <text x="${cx}" y="${cy + 13}" text-anchor="middle" fill="var(--ink)" font-size="12.5" font-weight="700" font-family="var(--font-mono)">${(totalVal / 1000).toFixed(0)}k</text>
      </svg>
      <div>${list.map((item, idx) => `
        <div class="bar-row"><div class="bar-row-head">
          <span><span class="col-dot" style="background:${CHART_COLORS[idx % CHART_COLORS.length]};margin-right:6px"></span>${escapeHtml(item.label)} (${item.count})</span>
          <b>${Math.round((item.value / totalVal) * 100)}% · ${formatMoney(item.value)}</b>
        </div></div>
      `).join("")}</div>
    </div>
  `;
}

function renderBubbleScatterSvg(records, stages) {
  const openRecs = records.filter(r => r.stage !== "lost");
  if (!openRecs.length) return `<div class="empty-state">尚無有效商機</div>`;
  const stageMap = Object.fromEntries(stages.map(s => [s.id, s]));
  const maxVal = Math.max(50000, ...openRecs.map(r => Number(r.value) || 0));
  const svgW = 420, svgH = 195, padL = 48, padB = 26, padT = 14, padR = 18;
  const plotW = svgW - padL - padR, plotH = svgH - padT - padB;

  const grid = [0, 25, 50, 75, 100].map(p => {
    const x = padL + (p / 100) * plotW;
    return `<line x1="${x}" y1="${padT}" x2="${x}" y2="${padT + plotH}" stroke="var(--line)" stroke-dasharray="2 3" /><text x="${x}" y="${svgH - 6}" text-anchor="middle" fill="var(--muted)" font-size="10" font-family="var(--font-mono)">${p}%</text>`;
  }).join("");

  const dots = openRecs.map(r => {
    const prob = Number(stageMap[r.stage]?.probability ?? 50);
    const val = Number(r.value) || 0;
    const rot = isDealRotting(r, stages).rotting;
    const due = classifyDueDate(r.dueDate);
    const x = padL + (prob / 100) * plotW;
    const y = padT + plotH - (val / maxVal) * plotH;
    const rad = Math.max(6, Math.min(16, 6 + (val / maxVal) * 10));
    const fill = (rot || due.bucket === "overdue") ? "var(--bad)" : due.bucket === "urgent" ? "var(--warn)" : "var(--accent)";
    return `<g class="scatter-dot" data-open-record="${escapeHtml(r.id)}"><circle cx="${x}" cy="${y}" r="${rad}" fill="${fill}" opacity="0.8" /><title>${escapeHtml(r.name)} · ${formatMoney(val)} · ${prob}%</title></g>`;
  }).join("");

  return `
    <svg viewBox="0 0 ${svgW} ${svgH}" style="width:100%;height:auto;display:block">
      ${grid}
      <line x1="${padL}" y1="${padT + plotH}" x2="${padL + plotW}" y2="${padT + plotH}" stroke="var(--line-strong)" />
      <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" stroke="var(--line-strong)" />
      <text x="4" y="${padT + 8}" fill="var(--muted)" font-size="10" font-family="var(--font-mono)">${(maxVal / 1000).toFixed(0)}k</text>
      ${dots}
    </svg>
    <div style="font:500 11px/1.3 var(--font-mono);color:var(--muted);margin-top:4px">X 軸：階段勝率 % · Y 軸：金額 · 紅=逾期/停滯 · 點氣泡直接編輯</div>
  `;
}

// --- 4. Render Main Views ---
function renderDealCardHtml(r) {
  const due = classifyDueDate(r.dueDate);
  const rot = isDealRotting(r, state.ws.stages);
  const stageIdx = state.ws.stages.findIndex(s => s.id === r.stage);
  const b2bOn = state.ws.ui.puzzleBlocks.b2bLogic;
  const itemMap = Object.fromEntries(state.ws.items.map(i => [i.id, i]));
  const linkedCodes = (r.itemIds || []).map(id => itemMap[id]?.code).filter(Boolean);

  const customPills = state.ws.ui.puzzleBlocks.customFields
    ? state.ws.customFields.filter(f => f.visibleOnCard && r.customValues?.[f.id]).map(f => `<span class="cat-pill">${escapeHtml(r.customValues[f.id])}</span>`).join("")
    : "";

  return `
    <article class="deal-card ${rot.rotting ? "is-rotting" : ""}" draggable="true" data-drag-id="${escapeHtml(r.id)}" data-open-record="${escapeHtml(r.id)}">
      <div class="deal-card-top">
        <div class="deal-card-title">${escapeHtml(r.name)}</div>
        ${rot.rotting ? `<span class="badge rotting">停滯 ${rot.idleDays}天</span>` : ""}
      </div>
      <div class="deal-card-sub">
        ${b2bOn && (r.dealer || r.endUser)
          ? `${r.dealer ? `代理：${escapeHtml(r.dealer)}` : ""}${r.dealer && r.endUser ? " → " : ""}${r.endUser ? `終端：${escapeHtml(r.endUser)}` : ""}`
          : escapeHtml(r.company || "未填公司")}
      </div>
      <div class="deal-card-row">
        <span class="deal-value">${formatMoney(r.value)}</span>
        <span class="badge ${due.bucket}">${escapeHtml(due.label)}</span>
      </div>
      <div class="deal-tags">
        ${b2bOn && r.quoteVersion ? `<span class="tag-chip">${escapeHtml(r.quoteVersion)} · ${escapeHtml(QUOTE_STATUS_LABELS[r.quoteStatus] || r.quoteStatus)}</span>` : ""}
        ${linkedCodes.map(c => `<span class="cat-pill">${escapeHtml(c)}</span>`).join("")}
        ${customPills}
      </div>
      <div class="card-quick-actions">
        ${r.stage === "lost"
          ? `<button class="btn sm ghost" data-set-stage="${escapeHtml(r.id)}" data-target="lead" type="button">↺ 重新開啟</button>`
          : `
            <button class="btn sm ghost" data-move="${escapeHtml(r.id)}" data-dir="-1" type="button" ${stageIdx <= 0 ? "disabled" : ""}>← 上一階</button>
            ${r.stage === "won"
              ? `<span style="font:600 11px/1 var(--font-mono);color:var(--good);align-self:center">✓ 已成交</span>`
              : `<button class="btn sm ghost" data-move="${escapeHtml(r.id)}" data-dir="1" type="button">下一階 →</button>`}
          `}
      </div>
    </article>
  `;
}

function renderView() {
  const root = document.getElementById("view-root");
  const view = state.ws.ui.view;
  const recs = getFilteredRecords();
  const blocks = state.ws.ui.puzzleBlocks;

  document.querySelectorAll("#view-tabs button").forEach(b => b.classList.toggle("active", b.dataset.view === view));

  if (view === "kanban") {
    root.innerHTML = `<div class="kanban-board">${state.ws.stages.map(st => {
      const colRecs = recs.filter(r => r.stage === st.id);
      const colSum = colRecs.reduce((s, r) => s + (Number(r.value) || 0), 0);
      return `
        <section class="kanban-col" data-stage-drop="${escapeHtml(st.id)}">
          <div class="chevron-head" style="--stage-color:${escapeHtml(st.color)}">
            <div class="chevron-top">
              <strong><span class="col-dot" style="background:${escapeHtml(st.color)}"></span>${escapeHtml(st.label)}</strong>
              <span class="prob-pill">${st.probability}%</span>
            </div>
            <div class="chevron-sub">
              <span>${colRecs.length} 筆</span>
              <span>${formatMoney(colSum)}</span>
            </div>
          </div>
          <div class="kanban-cards">
            ${colRecs.length ? colRecs.map(renderDealCardHtml).join("") : `<div class="empty-state">尚無案件</div>`}
          </div>
        </section>
      `;
    }).join("")}</div>`;
  } else if (view === "items") {
    const editIt = state.editingItemId ? state.ws.items.find(x => x.id === state.editingItemId) : null;
    root.innerHTML = `
      <div class="chart-panel" style="margin-bottom:14px">
        <div class="chart-head">
          <h4>獨立項目／產品型錄 CRUD（同步至 Google Sheet Items_Catalog 分頁）</h4>
          <span style="font:600 11px/1 var(--font-mono);color:var(--muted)">${editIt ? `編輯中：${escapeHtml(editIt.code)}` : "案件可直接勾選關聯項目，改價不影響歷史報價"}</span>
        </div>
        <form id="item-add-form" class="item-crud-form">
          <div class="field"><label>項目編號 *</label><input name="code" required maxlength="24" value="${escapeHtml(editIt?.code || "")}" placeholder="PLAN-ENT"></div>
          <div class="field"><label>項目／產品名稱 *</label><input name="name" required maxlength="80" value="${escapeHtml(editIt?.name || "")}" placeholder="企業旗艦年約"></div>
          <div class="field"><label>類別／系列</label><input name="category" maxlength="40" value="${escapeHtml(editIt?.category || "")}" placeholder="核心方案"></div>
          <div class="field"><label>參考單價 (NT$)</label><input name="unitPrice" type="number" min="0" value="${editIt ? Number(editIt.unitPrice) || 0 : 100000}"></div>
          <div class="field"><label>規格摘要</label><input name="spec" maxlength="100" value="${escapeHtml(editIt?.spec || "")}" placeholder="含導入與支援"></div>
          <div style="display:flex;gap:6px">
            <button class="btn primary" type="submit">${editIt ? "儲存更新" : "＋ 新增項目"}</button>
            ${editIt ? `<button class="btn ghost" id="btn-cancel-edit-item" type="button">取消</button>` : ""}
          </div>
        </form>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>編號</th><th>項目名稱</th><th>類別</th><th>參考單價</th><th>規格摘要</th><th>狀態</th><th>操作</th></tr></thead>
          <tbody>
            ${state.ws.items.map(it => `
              <tr>
                <td style="font-family:var(--font-mono);font-weight:700">${escapeHtml(it.code)}</td>
                <td><strong>${escapeHtml(it.name)}</strong></td>
                <td><span class="cat-pill">${escapeHtml(it.category || "一般")}</span></td>
                <td style="font-family:var(--font-mono)">${formatMoney(it.unitPrice)}</td>
                <td>${escapeHtml(it.spec || "—")}</td>
                <td><span class="badge ${it.active !== false ? "safe" : "none"}">${it.active !== false ? "啟用中" : "已停用"}</span></td>
                <td style="white-space:nowrap">
                  <button class="btn sm ghost" data-edit-item="${escapeHtml(it.id)}" type="button">編輯</button>
                  <button class="btn sm ghost" data-toggle-item="${escapeHtml(it.id)}" type="button">${it.active !== false ? "停用" : "啟用"}</button>
                  <button class="btn sm danger" data-del-item="${escapeHtml(it.id)}" type="button">刪除</button>
                </td>
              </tr>
            `).join("")}
          </tbody>
        </table>
      </div>
    `;
    const cancelEditBtn = document.getElementById("btn-cancel-edit-item");
    if (cancelEditBtn) cancelEditBtn.addEventListener("click", () => { state.editingItemId = null; renderView(); });
    document.getElementById("item-add-form").addEventListener("submit", e => {
      e.preventDefault();
      const f = e.target.elements;
      const now = new Date().toISOString();
      if (state.editingItemId) {
        const target = state.ws.items.find(x => x.id === state.editingItemId);
        if (target) {
          target.code = f.code.value.trim();
          target.name = f.name.value.trim();
          target.category = f.category.value.trim() || "一般";
          target.unitPrice = Math.max(0, Number(f.unitPrice.value) || 0);
          target.spec = f.spec.value.trim();
          target.updatedAt = now;
          state.editingItemId = null;
          renderAll();
          syncItemUpsert(target);
          showToast("ITEM CATALOG", `已更新項目 ${target.code}`, true);
        }
        return;
      }
      const item = {
        id: `item_${Date.now().toString(36)}`,
        code: f.code.value.trim(),
        name: f.name.value.trim(),
        category: f.category.value.trim() || "一般",
        unitPrice: Math.max(0, Number(f.unitPrice.value) || 0),
        spec: f.spec.value.trim(),
        active: true,
        updatedAt: now
      };
      state.ws.items.unshift(item);
      e.target.reset();
      renderAll();
      syncItemUpsert(item);
      showToast("ITEM CATALOG", `已新增項目 ${item.code}（${item.name}）`, true);
    });
    root.querySelectorAll("[data-edit-item]").forEach(btn => {
      btn.addEventListener("click", () => { state.editingItemId = btn.dataset.editItem; renderView(); });
    });
    root.querySelectorAll("[data-toggle-item]").forEach(btn => {
      btn.addEventListener("click", () => {
        const it = state.ws.items.find(x => x.id === btn.dataset.toggleItem);
        if (!it) return;
        it.active = it.active === false;
        it.updatedAt = new Date().toISOString();
        renderAll();
        syncItemUpsert(it);
      });
    });
    root.querySelectorAll("[data-del-item]").forEach(btn => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.delItem;
        const usedBy = state.ws.records.filter(r => (r.itemIds || []).includes(id)).length;
        if (usedBy > 0) {
          showToast("引用保護（建議停用）", `此項目已被 ${usedBy} 筆歷史案件引用，建議按「停用」保留歷史報價追溯。`);
          return;
        }
        state.ws.items = state.ws.items.filter(x => x.id !== id);
        renderAll();
        syncItemDelete(id);
      });
    });
    return;
  } else if (view === "insights") {
    const cfOpts = state.ws.customFields.map(f => `<option value="${escapeHtml(f.id)}" ${f.id === state.ws.ui.chartFieldId ? "selected" : ""}>依「${escapeHtml(f.label)}」</option>`).join("");
    root.innerHTML = `
      <div class="insights-full-grid">
        ${blocks.ganttChart ? `
          <div class="chart-panel" style="grid-column:1/-1">
            <div class="chart-head">
              <h4>01 · 案件甘特圖（Gantt Timeline · 缺日標示「未排定」· 點擊橫條直接編輯）</h4>
              <span style="font:600 11px/1 var(--font-mono);color:var(--muted)">紅虛線 = TODAY · 紅條 = 逾期／停滯</span>
            </div>
            ${renderGanttSvg(recs, state.ws.stages)}
          </div>
        ` : ""}
        ${blocks.multiCharts ? `
          <div class="chart-panel">
            <div class="chart-head">
              <h4>02 · 自訂類別環形圖（Donut Chart）</h4>
              <select id="insights-cf-select">${cfOpts || `<option value="">無自訂類別</option>`}</select>
            </div>
            ${renderDonutChart(recs, state.ws.ui.chartFieldId)}
          </div>
          <div class="chart-panel">
            <div class="chart-head"><h4>03 · 金額 × 勝率 氣泡散佈圖（識別高金額卡關單）</h4></div>
            ${renderBubbleScatterSvg(recs, state.ws.stages)}
          </div>
        ` : ""}
      </div>
    `;
    const cfSel = document.getElementById("insights-cf-select");
    if (cfSel) {
      cfSel.addEventListener("change", e => {
        state.ws.ui.chartFieldId = e.target.value;
        renderView();
        syncSchema();
      });
    }
  } else if (view === "table") {
    const stageMap = Object.fromEntries(state.ws.stages.map(s => [s.id, s.label]));
    root.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead><tr><th>案件名稱</th><th>代理商 / 終端</th><th>階段</th><th>報價版次</th><th>金額</th><th>預計結案</th><th>狀態</th></tr></thead>
          <tbody>
            ${recs.map(r => {
              const due = classifyDueDate(r.dueDate);
              const rot = isDealRotting(r, state.ws.stages);
              return `
                <tr data-open-record="${escapeHtml(r.id)}">
                  <td><strong>${escapeHtml(r.name)}</strong></td>
                  <td>${escapeHtml(r.dealer || r.company || "—")}${r.endUser && r.endUser !== r.dealer ? ` → ${escapeHtml(r.endUser)}` : ""}</td>
                  <td>${escapeHtml(stageMap[r.stage] || r.stage)}</td>
                  <td style="font-family:var(--font-mono)">${escapeHtml(r.quoteVersion || "v1")} (${escapeHtml(QUOTE_STATUS_LABELS[r.quoteStatus] || "草稿")})</td>
                  <td style="font-family:var(--font-mono)">${formatMoney(r.value)}</td>
                  <td><span class="badge ${due.bucket}">${escapeHtml(due.label)}</span></td>
                  <td>${rot.rotting ? `<span class="badge rotting">停滯 ${rot.idleDays}天</span>` : `<span class="badge safe">正常</span>`}</td>
                </tr>
              `;
            }).join("")}
          </tbody>
        </table>
      </div>
    `;
  } else if (view === "faq") {
    const faqs = [
      {
        active: blocks.gasSync,
        tag: "DATA PIPELINE · EXCEL POWER QUERY",
        title: "接上 Google Sheet 後，怎麼用 Excel Power Query 做清洗與月報？",
        body: "我們已將 Records、Items_Catalog、_meta 嚴格分頁隔離並使用不可變 UUID 主鍵。",
        bullets: [
          "在 Excel「資料 → 從 Web」貼入 Google Sheet 匯出 CSV 網址，強制宣告型別（Date / Currency / Text）。",
          "若要算月度業績趨勢，直接以 dueDate 分組或 Unpivot，不要在原始 Google Sheet 裡混寫複雜揮發公式。"
        ]
      },
      {
        active: blocks.ganttChart || blocks.multiCharts,
        tag: "AUTOMATION · N8N WORKFLOW",
        title: "如何用 n8n 串接到期提醒與防重複進線？",
        body: "避免業務忘記追蹤 30 天報價效期或停滯商機（Rotting Deals）。",
        bullets: [
          "排程每日 09:00 讀取 Records 分頁，篩選 quoteValidUntil 剩餘 ≤5 天或停滯超過 14 天的列，自動推播 LINE / Email / Slack。",
          "所有 Webhook 進線務必採 Idempotent Upsert（依 id 判斷），並加上 Error Trigger 寫入 Error_Log 分頁防漏單。"
        ]
      },
      {
        active: blocks.multiCharts,
        tag: "REVENUE OPS · SALES VELOCITY",
        title: "怎麼看懂銷售流速（Sales Velocity）與 Looker Studio 串接？",
        body: "公式：有效商機數 × 平均客單價 × 成交率 ÷ 平均成交天數 = 每日預期產值。",
        bullets: [
          "實務上「清理殭屍單（縮短分母）」與「把報價審核從 7 天壓到 2 天」通常比盲目拉新名單更有效。",
          "串 Looker Studio 時，只連乾淨的 Records 視圖，避免在前端報表寫多層資料混合（Blending）。"
        ]
      },
      {
        active: blocks.itemsCrud || blocks.b2bLogic,
        tag: "ARCHITECTURE · UPGRADE REDLINE",
        title: "什麼時候該從這套輕量 Google Sheet 升級到 Odoo / 鼎新 / 正航 ERP？",
        body: "誠實邊界：Google Sheet 最適合『Excel 撐不住、但還不想花百萬改 ERP』的業務前端。",
        bullets: [
          "繼續用輕量工具：10–30 人以內業務團隊、重點在案件追蹤、雙客戶、報價版本與交接不漏球。",
          "立刻評估升級 ERP（如 Odoo / 鼎新）：出現「多層 BOM 展開、工廠生管 MRP、正式庫存進出帳、或會計傳票與營業稅申報」需求時。"
        ]
      }
    ];
    root.innerHTML = `<div class="faq-grid">${faqs.map(f => `
      <article class="faq-card ${f.active ? "highlighted" : ""}">
        <span class="tag-chip">${escapeHtml(f.tag)}${f.active ? " · 已對應目前拼圖" : ""}</span>
        <h3>${escapeHtml(f.title)}</h3>
        <p>${escapeHtml(f.body)}</p>
        <ul>${f.bullets.map(b => `<li>${escapeHtml(b)}</li>`).join("")}</ul>
      </article>
    `).join("")}</div>`;
    return;
  }

  // Bind card/row/gantt/bubble clicks & Stage Exit Criteria protected moves
  root.querySelectorAll("[data-set-stage]").forEach(btn => {
    btn.addEventListener("click", e => {
      e.stopPropagation();
      const rec = state.ws.records.find(r => r.id === btn.dataset.setStage);
      if (!rec) return;
      rec.stage = btn.dataset.target;
      rec.stageEnteredAt = new Date().toISOString();
      rec.lastActivityAt = rec.stageEnteredAt;
      rec.updatedAt = rec.stageEnteredAt;
      renderAll();
      syncRecordUpsert(rec);
    });
  });

  root.querySelectorAll("[data-move]").forEach(btn => {
    btn.addEventListener("click", e => {
      e.stopPropagation();
      const rec = state.ws.records.find(r => r.id === btn.dataset.move);
      if (!rec) return;
      const progressionStages = state.ws.stages.filter(s => s.id !== "lost");
      const idx = progressionStages.findIndex(s => s.id === rec.stage);
      const nextStage = progressionStages[idx + Number(btn.dataset.dir)];
      if (!nextStage) return;

      const gate = checkStageExitCriteria(rec, nextStage.id);
      if (!gate.ok) {
        showToast("STAGE EXIT CRITERIA 攔截", gate.reasons.join("；"));
        openRecordDrawer(rec.id, nextStage.id);
        return;
      }
      rec.stage = nextStage.id;
      rec.stageEnteredAt = new Date().toISOString();
      rec.lastActivityAt = rec.stageEnteredAt;
      rec.updatedAt = rec.stageEnteredAt;
      renderAll();
      syncRecordUpsert(rec);
    });
  });

  root.querySelectorAll("[data-open-record]").forEach(el => {
    el.addEventListener("click", () => openRecordDrawer(el.dataset.openRecord));
  });

  // Native HTML5 Drag-and-Drop for Kanban cards (enforces Stage Exit Criteria)
  let draggedRecordId = null;
  root.querySelectorAll("[data-drag-id]").forEach(card => {
    card.addEventListener("dragstart", e => {
      draggedRecordId = card.dataset.dragId;
      card.classList.add("dragging");
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", draggedRecordId);
      }
    });
    card.addEventListener("dragend", () => {
      card.classList.remove("dragging");
      draggedRecordId = null;
      root.querySelectorAll(".kanban-col.drag-over").forEach(c => c.classList.remove("drag-over"));
    });
  });

  root.querySelectorAll("[data-stage-drop]").forEach(col => {
    col.addEventListener("dragover", e => {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
      col.classList.add("drag-over");
    });
    col.addEventListener("dragleave", e => {
      if (!col.contains(e.relatedTarget)) col.classList.remove("drag-over");
    });
    col.addEventListener("drop", e => {
      e.preventDefault();
      col.classList.remove("drag-over");
      const recId = draggedRecordId || (e.dataTransfer ? e.dataTransfer.getData("text/plain") : "");
      const targetStageId = col.dataset.stageDrop;
      const rec = state.ws.records.find(r => r.id === recId);
      if (!rec || !targetStageId || rec.stage === targetStageId) return;

      const gate = checkStageExitCriteria(rec, targetStageId);
      if (!gate.ok) {
        showToast("STAGE EXIT CRITERIA 攔截", gate.reasons.join("；"));
        openRecordDrawer(rec.id, targetStageId);
        return;
      }
      const targetStage = state.ws.stages.find(s => s.id === targetStageId);
      const now = new Date().toISOString();
      rec.stage = targetStageId;
      rec.stageEnteredAt = now;
      rec.lastActivityAt = now;
      rec.updatedAt = now;
      renderAll();
      syncRecordUpsert(rec);
      if (targetStage) showToast("階段已更新", `「${rec.name}」已拖拉至「${targetStage.label}」`, true);
    });
  });
}

function renderAll() {
  applyDesignTokens();
  renderPuzzleCanvas();
  renderKpiAndFilters();
  renderView();
}

// --- 5. Case / Deal Drawer ---
function openRecordDrawer(id = null, pendingStageId = null) {
  state.drawerRecordId = id;
  const overlay = document.getElementById("record-drawer-overlay");
  const form = document.getElementById("record-form");
  const rec = id ? state.ws.records.find(r => r.id === id) : null;
  const b2bOn = state.ws.ui.puzzleBlocks.b2bLogic;

  document.querySelectorAll(".b2b-only").forEach(el => el.classList.toggle("hidden", !b2bOn));
  document.getElementById("form-stage-select").innerHTML = state.ws.stages.map(s => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.label)} (${s.probability}%)</option>`).join("");

  document.getElementById("drawer-title").textContent = rec ? "編輯案件與業務歷程" : "新增案件";
  document.getElementById("btn-delete-record").classList.toggle("hidden", !rec);
  document.getElementById("notes-section").classList.toggle("hidden", !rec);

  form.elements.id.value = rec?.id || "";
  form.elements.name.value = rec?.name || "";
  form.elements.company.value = rec?.company || "";
  form.elements.email.value = rec?.email || "";
  form.elements.dealer.value = rec?.dealer || "";
  form.elements.endUser.value = rec?.endUser || "";
  form.elements.stage.value = pendingStageId || rec?.stage || state.ws.stages[0].id;
  form.elements.value.value = rec?.value ?? 0;
  form.elements.startDate.value = rec?.startDate || "";
  form.elements.dueDate.value = rec?.dueDate || "";
  form.elements.owner.value = rec?.owner || "Nio";
  form.elements.tags.value = (rec?.tags || []).join(", ");
  form.elements.lostReason.value = rec?.lostReason || "";
  form.elements.quoteVersion.value = rec?.quoteVersion || "v1";
  form.elements.quoteStatus.value = rec?.quoteStatus || "draft";
  form.elements.quoteValidUntil.value = rec?.quoteValidUntil || "";

  document.getElementById("lost-reason-wrap").classList.toggle("hidden", form.elements.stage.value !== "lost");

  // Linked Item Catalog Picker
  const itemsWrap = document.getElementById("drawer-items-picker");
  if (state.ws.ui.puzzleBlocks.itemsCrud && state.ws.items.length) {
    const selectedIds = new Set(rec?.itemIds || []);
    itemsWrap.classList.remove("hidden");
    itemsWrap.innerHTML = `
      <div class="section-kicker">關聯項目型錄（勾選自動加總參考金額）</div>
      <div style="display:flex;flex-wrap:wrap;gap:6px">
        ${state.ws.items.filter(it => it.active !== false || selectedIds.has(it.id)).map(it => `
          <label class="puzzle-chip ${selectedIds.has(it.id) ? "active" : ""}" style="cursor:pointer">
            <input type="checkbox" data-pick-item="${escapeHtml(it.id)}" data-price="${Number(it.unitPrice) || 0}" ${selectedIds.has(it.id) ? "checked" : ""} style="display:none">
            <span>${escapeHtml(it.code)} · ${escapeHtml(it.name)} (${formatMoney(it.unitPrice)})</span>
          </label>
        `).join("")}
      </div>
    `;
    itemsWrap.querySelectorAll("[data-pick-item]").forEach(cb => {
      cb.addEventListener("change", () => {
        cb.closest("label").classList.toggle("active", cb.checked);
        let sum = 0;
        itemsWrap.querySelectorAll("[data-pick-item]:checked").forEach(x => { sum += Number(x.dataset.price) || 0; });
        if (sum > 0) form.elements.value.value = sum;
      });
    });
  } else {
    itemsWrap.innerHTML = "";
    itemsWrap.classList.add("hidden");
  }

  // Dynamic Custom Fields
  const cfWrap = document.getElementById("drawer-custom-fields-wrap");
  if (state.ws.ui.puzzleBlocks.customFields && state.ws.customFields.length) {
    cfWrap.classList.remove("hidden");
    cfWrap.innerHTML = `
      <div class="section-kicker">自訂類別與欄位（自動對應 Sheet 表頭）</div>
      <div class="form-grid">
        ${state.ws.customFields.map(f => {
          const val = rec?.customValues?.[f.id] ?? "";
          if (f.type === "select") {
            return `<div class="field"><label>${escapeHtml(f.label)}</label><select data-cf-input="${escapeHtml(f.id)}"><option value="">— 請選擇 —</option>${(f.options || []).map(o => `<option value="${escapeHtml(o)}" ${o === val ? "selected" : ""}>${escapeHtml(o)}</option>`).join("")}</select></div>`;
          }
          return `<div class="field"><label>${escapeHtml(f.label)}</label><input type="${f.type === "number" ? "number" : f.type === "date" ? "date" : "text"}" data-cf-input="${escapeHtml(f.id)}" value="${escapeHtml(val)}"></div>`;
        }).join("")}
      </div>
    `;
  } else {
    cfWrap.innerHTML = "";
    cfWrap.classList.add("hidden");
  }

  renderDrawerNotes(rec);
  overlay.classList.remove("hidden");
}

function renderDrawerNotes(rec) {
  const wrap = document.getElementById("drawer-notes");
  if (!rec || !(rec.notes || []).length) {
    wrap.innerHTML = `<div class="empty-state" style="padding:10px">尚無活動紀錄</div>`;
    return;
  }
  wrap.innerHTML = rec.notes.map(n => `
    <div class="note-item"><small>${escapeHtml(String(n?.at || "").slice(0, 16).replace("T", " "))}</small>${escapeHtml(n?.text || "")}</div>
  `).join("");
}

// --- 6. Settings & Custom Fields Modals ---
function renderSettingsDrawer() {
  const { ui } = state.ws;
  document.getElementById("theme-grid").innerHTML = THEMES.map(t => `
    <button class="theme-chip ${ui.theme === t.id ? "active" : ""}" data-theme-id="${t.id}" type="button">
      <span class="theme-dot" style="background:${t.dot}"></span><span>${escapeHtml(t.label)}</span>
    </button>
  `).join("");
  document.getElementById("theme-grid").querySelectorAll("button").forEach(btn => {
    btn.addEventListener("click", () => {
      const t = THEMES.find(x => x.id === btn.dataset.themeId);
      if (!t) return;
      state.ws.ui.theme = t.id; state.ws.ui.accent = t.defaultAccent;
      renderAll(); renderSettingsDrawer(); syncSchema();
    });
  });

  document.getElementById("swatch-row").innerHTML = ACCENT_SWATCHES.map(hex => `
    <button class="swatch ${ui.accent.toLowerCase() === hex ? "active" : ""}" data-accent="${hex}" style="background:${hex}" type="button"></button>
  `).join("");
  document.getElementById("swatch-row").querySelectorAll("button").forEach(btn => {
    btn.addEventListener("click", () => {
      state.ws.ui.accent = btn.dataset.accent;
      renderAll(); renderSettingsDrawer(); syncSchema();
    });
  });

  document.querySelectorAll("#radius-group button").forEach(b => b.classList.toggle("active", b.dataset.radius === ui.radius));
  document.querySelectorAll("#density-group button").forEach(b => b.classList.toggle("active", b.dataset.density === ui.density));
  document.getElementById("gas-endpoint-input").value = getEndpoint();
  const link = document.getElementById("link-open-sheet");
  if (state.ws.sheetUrl) { link.href = state.ws.sheetUrl; link.classList.remove("hidden"); } else { link.classList.add("hidden"); }
}

function renderCustomFieldsModal() {
  const list = document.getElementById("cf-list");
  list.innerHTML = state.ws.customFields.map((f, idx) => `
    <div class="cf-item">
      <div class="cf-item-head">
        <strong>${escapeHtml(f.label)} <small style="color:var(--muted)">(${escapeHtml(f.type)})</small></strong>
        <div style="display:flex;gap:6px;align-items:center">
          <span class="cf-col-tag">Sheet Col ${colLetter(19 + idx)}</span>
          <button class="btn ghost sm" style="color:var(--bad);padding:2px 6px" data-del-cf="${escapeHtml(f.id)}" type="button">✕</button>
        </div>
      </div>
      ${f.type === "select" ? `<div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:6px">${(f.options || []).map(o => `<span class="cat-pill">${escapeHtml(o)}</span>`).join("")}</div>` : ""}
    </div>
  `).join("") || `<div class="empty-state">尚未建立自訂類別</div>`;

  list.querySelectorAll("[data-del-cf]").forEach(btn => {
    btn.addEventListener("click", () => {
      state.ws.customFields = state.ws.customFields.filter(f => f.id !== btn.dataset.delCf);
      renderCustomFieldsModal(); renderAll(); syncSchema();
    });
  });
}

// --- Event Wiring ---
document.getElementById("btn-collapse-puzzle").addEventListener("click", () => {
  state.ws.ui.puzzleCollapsed = !state.ws.ui.puzzleCollapsed;
  renderPuzzleCanvas(); syncSchema();
});
document.querySelectorAll("#view-tabs button").forEach(btn => {
  btn.addEventListener("click", () => { state.ws.ui.view = btn.dataset.view; renderView(); syncSchema(); });
});
document.getElementById("search-input").addEventListener("input", e => { state.search = e.target.value; renderKpiAndFilters(); renderView(); });
document.getElementById("category-filter").addEventListener("change", e => { state.categoryFilter = e.target.value; renderKpiAndFilters(); renderView(); });

document.getElementById("btn-new-record").addEventListener("click", () => openRecordDrawer(null));
document.getElementById("btn-close-drawer").addEventListener("click", () => document.getElementById("record-drawer-overlay").classList.add("hidden"));
document.getElementById("record-drawer-overlay").addEventListener("click", e => { if (e.target.id === "record-drawer-overlay") e.target.classList.add("hidden"); });

document.getElementById("form-stage-select").addEventListener("change", e => {
  document.getElementById("lost-reason-wrap").classList.toggle("hidden", e.target.value !== "lost");
});

document.getElementById("btn-bump-quote").addEventListener("click", () => {
  const f = document.getElementById("record-form").elements;
  const num = parseInt(String(f.quoteVersion.value || "v1").replace(/\D/g, ""), 10) || 1;
  f.quoteVersion.value = `v${num + 1}`;
  f.quoteStatus.value = "draft";
  f.quoteValidUntil.value = relDate(30);
  showToast("報價版本升級", `已建立新版 ${f.quoteVersion.value}（預設效期 30 天），舊版紀錄將保留於活動歷程。`, true);
});

document.getElementById("record-form").addEventListener("submit", e => {
  e.preventDefault();
  const f = e.target.elements;
  const existing = f.id.value ? state.ws.records.find(r => r.id === f.id.value) : null;
  const itemIds = state.ws.ui.puzzleBlocks.itemsCrud
    ? Array.from(document.querySelectorAll("[data-pick-item]:checked")).map(x => x.dataset.pickItem)
    : (existing?.itemIds ? [...existing.itemIds] : []);
  const customValues = state.ws.ui.puzzleBlocks.customFields
    ? {}
    : { ...(existing?.customValues || {}) };
  if (state.ws.ui.puzzleBlocks.customFields) {
    document.querySelectorAll("[data-cf-input]").forEach(el => { if (el.value.trim()) customValues[el.dataset.cfInput] = el.value.trim(); });
  }

  const now = new Date().toISOString();
  const draftRec = {
    id: existing ? existing.id : `rec_${Date.now()}`,
    name: f.name.value.trim(),
    company: f.company.value.trim(),
    dealer: f.dealer.value.trim(),
    endUser: f.endUser.value.trim(),
    email: f.email.value.trim(),
    stage: f.stage.value,
    value: Math.max(0, Number(f.value.value) || 0),
    itemIds,
    startDate: f.startDate.value,
    dueDate: f.dueDate.value,
    owner: f.owner.value.trim(),
    tags: f.tags.value.split(",").map(t => t.trim()).filter(Boolean).slice(0, 8),
    lostReason: f.lostReason.value,
    quoteVersion: f.quoteVersion.value || "v1",
    quoteStatus: f.quoteStatus.value || "draft",
    quoteValidUntil: f.quoteValidUntil.value,
    customValues,
    notes: existing ? existing.notes : [],
    stageEnteredAt: existing && existing.stage === f.stage.value ? (existing.stageEnteredAt || now) : now,
    lastActivityAt: now,
    updatedAt: now
  };

  // Enforce Stage Exit Criteria on save too!
  const gate = checkStageExitCriteria(draftRec, draftRec.stage);
  if (!gate.ok) {
    showToast("STAGE EXIT CRITERIA 未通過", gate.reasons.join("；"));
    return;
  }

  if (existing) Object.assign(existing, draftRec);
  else state.ws.records.unshift(draftRec);
  document.getElementById("record-drawer-overlay").classList.add("hidden");
  renderAll();
  syncRecordUpsert(draftRec);
});

document.getElementById("btn-delete-record").addEventListener("click", () => {
  const id = state.drawerRecordId;
  if (!id) return;
  state.ws.records = state.ws.records.filter(r => r.id !== id);
  document.getElementById("record-drawer-overlay").classList.add("hidden");
  renderAll();
  syncRecordDelete(id);
});

document.getElementById("btn-add-note").addEventListener("click", () => {
  const inp = document.getElementById("new-note-input");
  const type = document.getElementById("new-note-type").value;
  const text = inp.value.trim();
  if (!text || !state.drawerRecordId) return;
  const rec = state.ws.records.find(r => r.id === state.drawerRecordId);
  if (!rec) return;
  const now = new Date().toISOString();
  rec.notes = rec.notes || [];
  rec.notes.unshift({ id: `n_${Date.now()}`, at: now, text: `[${type}] ${text}` });
  rec.lastActivityAt = now;
  rec.updatedAt = now;
  inp.value = "";
  renderDrawerNotes(rec);
  renderAll();
  syncRecordUpsert(rec);
});

// Settings & CF Modals
document.getElementById("btn-open-settings").addEventListener("click", () => { renderSettingsDrawer(); document.getElementById("settings-drawer-overlay").classList.remove("hidden"); });
document.getElementById("btn-close-settings").addEventListener("click", () => document.getElementById("settings-drawer-overlay").classList.add("hidden"));
document.querySelectorAll("#radius-group button").forEach(b => b.addEventListener("click", () => { state.ws.ui.radius = b.dataset.radius; renderAll(); renderSettingsDrawer(); syncSchema(); }));
document.querySelectorAll("#density-group button").forEach(b => b.addEventListener("click", () => { state.ws.ui.density = b.dataset.density; renderAll(); renderSettingsDrawer(); syncSchema(); }));
document.getElementById("btn-save-endpoint").addEventListener("click", () => {
  const url = document.getElementById("gas-endpoint-input").value.trim();
  setEndpoint(url);
  document.getElementById("drive-status-box").textContent = url ? `已儲存 Endpoint：${url}` : "已清除遠端連線，回到 Local 模式。";
});
document.getElementById("btn-create-drive-sheet").addEventListener("click", async () => {
  if (!getEndpoint()) { document.getElementById("drive-status-box").textContent = "請先填寫並儲存 Endpoint URL。"; return; }
  const originWs = state.ws.workspaceId;
  const res = await callRemote({
    action: "create_workspace", title: state.ws.title,
    schema: { title: state.ws.title, stages: state.ws.stages, customFields: state.ws.customFields, ui: state.ws.ui },
    seedRecords: state.ws.records, seedItems: state.ws.items
  });
  if (state.ws.workspaceId !== originWs) return;
  if (res && res.ok && res.workspaceId) {
    state.ws.workspaceId = res.workspaceId; state.ws.sheetUrl = res.sheetUrl || "";
    setWorkspaceUrl(res.workspaceId); saveLocalWorkspace(); renderAll(); renderSettingsDrawer();
    document.getElementById("drive-status-box").textContent = `建立成功！Sheet ID: ${res.workspaceId}`;
  } else {
    document.getElementById("drive-status-box").textContent = `建立失敗：${res?.error || "請檢查 MasterCode.gs 部署"}`;
  }
});
document.getElementById("btn-new-ws").addEventListener("click", () => {
  const id = `local-${Math.random().toString(36).slice(2, 8)}`;
  setWorkspaceUrl(id); state.ws = defaultWorkspace(id); saveLocalWorkspace(); renderAll();
});
document.getElementById("btn-reset-demo").addEventListener("click", () => {
  state.ws = defaultWorkspace(state.ws.workspaceId); saveLocalWorkspace(); renderAll();
});

document.getElementById("btn-open-cf-modal").addEventListener("click", () => { renderCustomFieldsModal(); document.getElementById("cf-modal-overlay").classList.remove("hidden"); });
document.getElementById("btn-close-cf").addEventListener("click", () => document.getElementById("cf-modal-overlay").classList.add("hidden"));
document.getElementById("cf-type-select").addEventListener("change", e => document.getElementById("cf-options-wrap").classList.toggle("hidden", e.target.value !== "select"));
document.getElementById("cf-add-form").addEventListener("submit", e => {
  e.preventDefault();
  const f = e.target.elements;
  const label = f.label.value.trim();
  if (!label || state.ws.customFields.length >= 12) return;
  const type = f.type.value;
  const options = type === "select" ? f.options.value.split(",").map(x => x.trim()).filter(Boolean).slice(0, 15) : [];
  if (type === "select" && !options.length) options.push("選項 A", "選項 B");
  const nf = { id: `cf_${Date.now().toString(36)}`, label, type, options, visibleOnCard: true };
  state.ws.customFields.push(nf);
  if (type === "select") state.ws.ui.chartFieldId = nf.id;
  e.target.reset();
  renderCustomFieldsModal(); renderAll(); syncSchema();
});

document.getElementById("btn-wp-form").addEventListener("click", () => {
  const ep = getEndpoint() || "YOUR_MASTER_GAS_OR_API_CRM_URL";
  document.getElementById("wp-embed-code").textContent = `<form id="wp-crm-lead-form">
  <input name="name" placeholder="姓名／詢價主題" required />
  <input name="company" placeholder="公司名稱" />
  <input name="email" type="email" placeholder="Email" required />
  <button type="submit">送出諮詢</button>
</form>
<script>
document.getElementById("wp-crm-lead-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target.elements;
  const res = await fetch(${safeJsonForScript(ep)}, {
    method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ action: "submit_lead", ws: ${safeJsonForScript(state.ws.workspaceId)}, lead: { name: f.name.value.trim(), company: f.company.value.trim(), email: f.email.value.trim() } })
  });
  const data = await res.json();
  if (!res.ok || !data.ok) return alert("送出失敗");
  alert("已收到諮詢！"); e.target.reset();
});
</script>`;
  document.getElementById("wp-modal-overlay").classList.remove("hidden");
});
document.getElementById("btn-close-wp").addEventListener("click", () => document.getElementById("wp-modal-overlay").classList.add("hidden"));
document.getElementById("wp-sim-form").addEventListener("submit", e => {
  e.preventDefault();
  const f = e.target.elements;
  const now = new Date().toISOString();
  const rec = {
    id: `wp_${Date.now()}`, name: f.name.value.trim(), company: f.company.value.trim(), dealer: "", endUser: f.company.value.trim(),
    email: f.email.value.trim(), stage: state.ws.stages[0].id, value: Math.max(0, Number(f.value.value) || 0),
    itemIds: [], startDate: relDate(0), dueDate: relDate(7), quoteVersion: "v1", quoteStatus: "draft", quoteValidUntil: "",
    lostReason: "", tags: ["WP-Form", "Inbound"], owner: "Inbound", customValues: {},
    notes: [{ id: `n_${Date.now()}`, at: now, text: "[來信回覆] 由 WordPress 模擬表單自動建立。" }],
    stageEnteredAt: now, lastActivityAt: now, updatedAt: now
  };
  state.ws.records.unshift(rec);
  e.target.reset();
  document.getElementById("wp-modal-overlay").classList.add("hidden");
  renderAll(); syncRecordUpsert(rec);
});
document.getElementById("btn-copy-wp-code").addEventListener("click", async e => {
  try { await navigator.clipboard.writeText(document.getElementById("wp-embed-code").textContent); e.target.textContent = "已複製 ✓"; setTimeout(() => { e.target.textContent = "複製 WP 嵌入碼"; }, 1400); } catch {}
});

(async function boot() {
  renderAll();
  const bootWsId = state.ws.workspaceId;
  if (getEndpoint() && !bootWsId.startsWith("local-")) {
    if (hasPendingSync(bootWsId)) { setSyncUI("error", "有未同步的本機變更"); return; }
    const remote = await callRemote({ action: "get_workspace", ws: bootWsId }, "GET");
    if (state.ws.workspaceId !== bootWsId) return;
    if (remote && remote.ok) {
      state.ws = normalizeWorkspace({ ...(remote.schema || {}), records: remote.records, items: remote.items, sheetUrl: remote.sheetUrl }, bootWsId);
      saveLocalWorkspace(); renderAll();
    }
  }
})();
