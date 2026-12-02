/**
 * WP-CRM Designer — Shared Pure Domain & Security Utilities
 *
 * Zero external dependencies. Safe for both Node.js (ESM) and modern browsers.
 */

const MS_PER_DAY = 86400000;
const ALLOWED_CUSTOM_FIELD_TYPES = new Set(["select", "text", "number", "date"]);
const ALLOWED_QUOTE_STATUSES = new Set(["draft", "pending_approval", "approved", "sent", "expired"]);
const HTML_ESCAPE_MAP = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/**
 * Parses a strict YYYY-MM-DD calendar date string into UTC midnight milliseconds.
 * Returns null for empty, malformed, or impossible dates (e.g. 2026-02-30).
 *
 * @param {unknown} dateStr
 * @returns {number | null}
 */
function parseIsoDateUtcMs(dateStr) {
  if (typeof dateStr !== "string") {
    return null;
  }
  const trimmed = dateStr.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  const utcMs = Date.UTC(year, month - 1, day);
  const check = new Date(utcMs);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }

  return utcMs;
}

/**
 * Resolves a reference "now" date into UTC midnight milliseconds for calendar-day comparison.
 *
 * @param {Date | string | undefined} nowDate
 * @returns {number | null}
 */
function resolveNowUtcMs(nowDate) {
  if (nowDate === undefined || nowDate === null) {
    const now = new Date();
    return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  }

  if (typeof nowDate === "string") {
    const isoDay = parseIsoDateUtcMs(nowDate);
    if (isoDay !== null) {
      return isoDay;
    }
    const parsed = new Date(nowDate);
    if (Number.isNaN(parsed.getTime())) {
      return null;
    }
    return Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate());
  }

  if (nowDate instanceof Date) {
    if (Number.isNaN(nowDate.getTime())) {
      return null;
    }
    return Date.UTC(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate());
  }

  return null;
}

/**
 * Prevents Google Sheets / CSV formula injection by prefixing strings that start
 * with =, +, -, @, \t, or \r with a leading single quote (').
 *
 * @param {unknown} val
 * @returns {string | number | boolean}
 */
export function sanitizeSheetCell(val) {
  if (val === null || val === undefined) {
    return "";
  }
  if (typeof val === "number") {
    return Number.isFinite(val) ? val : "";
  }
  if (typeof val === "boolean") {
    return val;
  }
  const str = String(val);
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

/**
 * Classifies a YYYY-MM-DD due date relative to nowDate.
 * Status buckets:
 * - "empty": missing or invalid date
 * - "overdue": daysDiff < 0
 * - "urgent": 0 <= daysDiff <= 7
 * - "soon": 7 < daysDiff <= 30
 * - "safe": daysDiff > 30
 *
 * @param {unknown} dueDateStr
 * @param {Date | string} [nowDate]
 * @returns {{ status: "empty" | "overdue" | "urgent" | "soon" | "safe", daysDiff: number | null }}
 */
export function classifyDueDate(dueDateStr, nowDate) {
  const dueMs = parseIsoDateUtcMs(dueDateStr);
  const nowMs = resolveNowUtcMs(nowDate);

  if (dueMs === null || nowMs === null) {
    return { status: "empty", daysDiff: null };
  }

  const daysDiff = Math.round((dueMs - nowMs) / MS_PER_DAY);

  if (daysDiff < 0) {
    return { status: "overdue", daysDiff };
  }
  if (daysDiff <= 7) {
    return { status: "urgent", daysDiff };
  }
  if (daysDiff <= 30) {
    return { status: "soon", daysDiff };
  }
  return { status: "safe", daysDiff };
}

function isValidIsoTimestamp(str) {
  if (typeof str !== "string") {
    return false;
  }
  const trimmed = str.trim();
  if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/.test(trimmed)) {
    return false;
  }
  return !Number.isNaN(Date.parse(trimmed));
}

/**
 * Validates a CRM Record against docs/CONTRACT.md §1 and allowed stage IDs.
 *
 * @param {unknown} record
 * @param {string[] | Set<string>} [validStageIds]
 * @returns {{ valid: boolean, errors: string[] }}
 */
export function validateRecord(record, validStageIds) {
  const errors = [];

  if (!record || typeof record !== "object" || Array.isArray(record)) {
    return { valid: false, errors: ["Record must be a plain object"] };
  }

  if (typeof record.id !== "string" || record.id.trim().length === 0) {
    errors.push("id is required");
  }

  if (typeof record.name !== "string" || record.name.trim().length === 0) {
    errors.push("name is required");
  } else if (record.name.trim().length > 120) {
    errors.push("name must be <= 120 characters");
  }

  if (record.company !== undefined && record.company !== null) {
    if (typeof record.company !== "string") {
      errors.push("company must be a string");
    } else if (record.company.trim().length > 120) {
      errors.push("company must be <= 120 characters");
    }
  }

  if (record.email !== undefined && record.email !== null && record.email !== "") {
    if (typeof record.email !== "string") {
      errors.push("email must be a string");
    } else {
      const email = record.email.trim();
      if (email.length > 120) {
        errors.push("email must be <= 120 characters");
      } else if (email.length > 0 && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        errors.push("email format is invalid");
      }
    }
  }

  const stageSet = validStageIds instanceof Set
    ? validStageIds
    : Array.isArray(validStageIds)
      ? new Set(validStageIds)
      : null;

  if (typeof record.stage !== "string" || record.stage.trim().length === 0) {
    errors.push("stage is required");
  } else if (stageSet && stageSet.size > 0 && !stageSet.has(record.stage)) {
    errors.push(`stage "${record.stage}" is not in validStageIds`);
  }

  if (record.value !== undefined && record.value !== null) {
    if (typeof record.value !== "number" || !Number.isFinite(record.value) || record.value < 0) {
      errors.push("value must be a finite number >= 0");
    }
  }

  if (record.dueDate !== undefined && record.dueDate !== null && record.dueDate !== "") {
    if (parseIsoDateUtcMs(record.dueDate) === null) {
      errors.push("dueDate must be a valid YYYY-MM-DD date");
    }
  }

  if (record.startDate !== undefined && record.startDate !== null && record.startDate !== "") {
    if (parseIsoDateUtcMs(record.startDate) === null) {
      errors.push("startDate must be a valid YYYY-MM-DD date");
    }
  }

  if (record.dealer !== undefined && record.dealer !== null) {
    if (typeof record.dealer !== "string") {
      errors.push("dealer must be a string");
    } else if (record.dealer.trim().length > 120) {
      errors.push("dealer must be <= 120 characters");
    }
  }

  if (record.endUser !== undefined && record.endUser !== null) {
    if (typeof record.endUser !== "string") {
      errors.push("endUser must be a string");
    } else if (record.endUser.trim().length > 120) {
      errors.push("endUser must be <= 120 characters");
    }
  }

  if (record.itemIds !== undefined && record.itemIds !== null) {
    if (!Array.isArray(record.itemIds) || record.itemIds.some((id) => typeof id !== "string")) {
      errors.push("itemIds must be an array of strings");
    }
  }

  if (record.quoteVersion !== undefined && record.quoteVersion !== null && typeof record.quoteVersion !== "string") {
    errors.push("quoteVersion must be a string");
  }

  if (record.quoteStatus !== undefined && record.quoteStatus !== null && record.quoteStatus !== "") {
    if (typeof record.quoteStatus !== "string" || !ALLOWED_QUOTE_STATUSES.has(record.quoteStatus)) {
      errors.push("quoteStatus must be one of draft, pending_approval, approved, sent, expired");
    }
  }

  if (record.quoteValidUntil !== undefined && record.quoteValidUntil !== null && record.quoteValidUntil !== "") {
    if (parseIsoDateUtcMs(record.quoteValidUntil) === null) {
      errors.push("quoteValidUntil must be a valid YYYY-MM-DD date");
    }
  }

  if (record.lostReason !== undefined && record.lostReason !== null) {
    if (typeof record.lostReason !== "string") {
      errors.push("lostReason must be a string");
    } else if (record.lostReason.trim().length > 80) {
      errors.push("lostReason must be <= 80 characters");
    }
  }

  if (record.stageEnteredAt !== undefined && record.stageEnteredAt !== null && record.stageEnteredAt !== "") {
    if (!isValidIsoTimestamp(record.stageEnteredAt)) {
      errors.push("stageEnteredAt must be a valid ISO timestamp");
    }
  }

  if (record.lastActivityAt !== undefined && record.lastActivityAt !== null && record.lastActivityAt !== "") {
    if (!isValidIsoTimestamp(record.lastActivityAt)) {
      errors.push("lastActivityAt must be a valid ISO timestamp");
    }
  }

  if (record.tags !== undefined && record.tags !== null) {
    if (!Array.isArray(record.tags) || record.tags.some((t) => typeof t !== "string")) {
      errors.push("tags must be an array of strings");
    }
  }

  if (record.owner !== undefined && record.owner !== null && typeof record.owner !== "string") {
    errors.push("owner must be a string");
  }

  if (record.notes !== undefined && record.notes !== null) {
    const validNotes =
      Array.isArray(record.notes) &&
      record.notes.every(
        (n) =>
          n &&
          typeof n === "object" &&
          !Array.isArray(n) &&
          typeof n.id === "string" &&
          n.id.trim().length > 0 &&
          isValidIsoTimestamp(n.at) &&
          typeof n.text === "string"
      );
    if (!validNotes) {
      errors.push("notes must be an array of { id, at, text } objects");
    }
  }

  if (record.customValues !== undefined && record.customValues !== null) {
    if (typeof record.customValues !== "object" || Array.isArray(record.customValues)) {
      errors.push("customValues must be a plain object");
    } else {
      for (const [key, val] of Object.entries(record.customValues)) {
        if (val === undefined || val === null) {
          continue;
        }
        if (typeof val !== "string" && (typeof val !== "number" || !Number.isFinite(val))) {
          errors.push(`customValues.${key} must be a string or finite number`);
        }
      }
    }
  }

  if (typeof record.updatedAt !== "string" || record.updatedAt.trim().length === 0) {
    errors.push("updatedAt is required");
  } else if (!isValidIsoTimestamp(record.updatedAt)) {
    errors.push("updatedAt must be a valid ISO timestamp");
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

/**
 * Aggregates pipeline counts, deal values, won revenue, and overdue count across stages.
 *
 * @param {Array<Record<string, unknown>>} records
 * @param {Array<{ id: string, label?: string, color?: string }>} stages
 * @param {Date | string} [nowDate]
 * @returns {{
 *   totalCount: number,
 *   totalValue: number,
 *   wonValue: number,
 *   overdueCount: number,
 *   byStage: Record<string, { id: string, label: string, count: number, value: number }>
 * }}
 */
export function computePipelineStats(records, stages, nowDate) {
  const safeRecords = Array.isArray(records) ? records : [];
  const safeStages = Array.isArray(stages) ? stages : [];

  const byStage = {};
  for (const stage of safeStages) {
    if (stage && typeof stage.id === "string" && stage.id.trim()) {
      byStage[stage.id] = {
        id: stage.id,
        label: typeof stage.label === "string" ? stage.label : stage.id,
        count: 0,
        value: 0,
      };
    }
  }

  let totalCount = 0;
  let totalValue = 0;
  let wonValue = 0;
  let overdueCount = 0;

  for (const rec of safeRecords) {
    if (!rec || typeof rec !== "object" || Array.isArray(rec)) {
      continue;
    }

    const numericValue =
      typeof rec.value === "number" && Number.isFinite(rec.value) && rec.value >= 0
        ? rec.value
        : 0;

    totalCount += 1;
    totalValue += numericValue;

    if (rec.stage === "won") {
      wonValue += numericValue;
    }

    if (classifyDueDate(rec.dueDate, nowDate).status === "overdue") {
      overdueCount += 1;
    }

    if (typeof rec.stage === "string" && Object.hasOwn(byStage, rec.stage)) {
      byStage[rec.stage].count += 1;
      byStage[rec.stage].value += numericValue;
    }
  }

  return {
    totalCount,
    totalValue,
    wonValue,
    overdueCount,
    byStage,
  };
}

/**
 * Sanitizes all values inside a record's customValues map against Google Sheets formula injection.
 *
 * @param {unknown} customValues
 * @returns {Record<string, string | number>}
 */
export function sanitizeCustomValues(customValues) {
  if (!customValues || typeof customValues !== "object" || Array.isArray(customValues)) {
    return {};
  }
  const result = {};
  for (const [key, val] of Object.entries(customValues)) {
    if (val === undefined || val === null || val === "") {
      continue;
    }
    if (typeof val === "number") {
      if (Number.isFinite(val)) {
        result[key] = val;
      }
      continue;
    }
    result[key] = sanitizeSheetCell(String(val));
  }
  return result;
}

/**
 * Validates a v2 custom field definition object:
 * { id, label, type, options?, visibleOnCard }
 *
 * @param {unknown} def
 * @returns {{ valid: boolean, errors: string[] }}
 */
export function validateCustomFieldDef(def) {
  const errors = [];

  if (!def || typeof def !== "object" || Array.isArray(def)) {
    return { valid: false, errors: ["Custom field definition must be a plain object"] };
  }

  if (typeof def.id !== "string" || !/^[A-Za-z0-9_]{1,64}$/.test(def.id.trim())) {
    errors.push("id must be 1..64 alphanumeric or underscore characters");
  }

  if (typeof def.label !== "string" || def.label.trim().length === 0) {
    errors.push("label is required");
  } else if (def.label.trim().length > 40) {
    errors.push("label must be <= 40 characters");
  }

  if (typeof def.type !== "string" || !ALLOWED_CUSTOM_FIELD_TYPES.has(def.type)) {
    errors.push("type must be one of select, text, number, date");
  }

  if (def.type === "select" && def.options !== undefined && def.options !== null) {
    if (!Array.isArray(def.options)) {
      errors.push("options must be an array of strings");
    } else if (def.options.length > 15) {
      errors.push("options must have at most 15 items");
    } else if (def.options.some((opt) => typeof opt !== "string" || opt.trim().length === 0)) {
      errors.push("each option must be a non-empty string");
    }
  }

  if (def.visibleOnCard !== undefined && typeof def.visibleOnCard !== "boolean") {
    errors.push("visibleOnCard must be a boolean");
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

/**
 * Computes Pipedrive-style probability-weighted revenue forecast across stages.
 * Stage probability defaults to 50% when omitted.
 *
 * @param {Array<Record<string, unknown>>} records
 * @param {Array<{ id: string, label?: string, probability?: number }>} stages
 * @returns {{
 *   rawTotal: number,
 *   weightedTotal: number,
 *   byStage: Record<string, { id: string, label: string, probability: number, count: number, rawValue: number, weightedValue: number }>
 * }}
 */
export function computeWeightedForecast(records, stages) {
  const safeRecords = Array.isArray(records) ? records : [];
  const safeStages = Array.isArray(stages) ? stages : [];

  const byStage = {};
  for (const stage of safeStages) {
    if (!stage || typeof stage.id !== "string" || !stage.id.trim()) {
      continue;
    }
    const prob =
      typeof stage.probability === "number" &&
      Number.isInteger(stage.probability) &&
      stage.probability >= 0 &&
      stage.probability <= 100
        ? stage.probability
        : 50;

    byStage[stage.id] = {
      id: stage.id,
      label: typeof stage.label === "string" ? stage.label : stage.id,
      probability: prob,
      count: 0,
      rawValue: 0,
      weightedValue: 0,
    };
  }

  let rawTotal = 0;
  let weightedTotal = 0;

  for (const rec of safeRecords) {
    if (!rec || typeof rec !== "object" || Array.isArray(rec)) {
      continue;
    }
    const value =
      typeof rec.value === "number" && Number.isFinite(rec.value) && rec.value >= 0
        ? rec.value
        : 0;
    rawTotal += value;

    if (typeof rec.stage === "string" && Object.hasOwn(byStage, rec.stage)) {
      const bucket = byStage[rec.stage];
      const weighted = Math.round(value * (bucket.probability / 100) * 100) / 100;
      bucket.count += 1;
      bucket.rawValue += value;
      bucket.weightedValue = Math.round((bucket.weightedValue + weighted) * 100) / 100;
      weightedTotal = Math.round((weightedTotal + weighted) * 100) / 100;
    }
  }

  return {
    rawTotal,
    weightedTotal,
    byStage,
  };
}

/**
 * Aggregates deals by a custom field value (counts and total deal value per distinct value).
 *
 * @param {Array<Record<string, unknown>>} records
 * @param {{ id: string, label?: string, type?: string }} field
 * @returns {{
 *   fieldId: string,
 *   label: string,
 *   totalCount: number,
 *   totalValue: number,
 *   filledCount: number,
 *   emptyCount: number,
 *   byValue: Record<string, { key: string, count: number, value: number }>,
 *   groups: Array<{ key: string, count: number, value: number }>
 * }}
 */
export function aggregateByCustomField(records, field) {
  const safeRecords = Array.isArray(records) ? records : [];
  if (!field || typeof field.id !== "string" || !field.id.trim()) {
    return {
      fieldId: "",
      label: "",
      totalCount: 0,
      totalValue: 0,
      filledCount: 0,
      emptyCount: 0,
      byValue: {},
      groups: [],
    };
  }

  const fieldId = field.id.trim();
  const byValue = {};
  let totalCount = 0;
  let totalValue = 0;
  let filledCount = 0;
  let emptyCount = 0;

  for (const rec of safeRecords) {
    if (!rec || typeof rec !== "object" || Array.isArray(rec)) {
      continue;
    }

    const dealValue =
      typeof rec.value === "number" && Number.isFinite(rec.value) && rec.value >= 0
        ? rec.value
        : 0;
    const cfMap =
      rec.customValues && typeof rec.customValues === "object" && !Array.isArray(rec.customValues)
        ? rec.customValues
        : {};
    const rawVal = cfMap[fieldId];
    const hasValue =
      rawVal !== undefined &&
      rawVal !== null &&
      (typeof rawVal === "number" ? Number.isFinite(rawVal) : String(rawVal).trim() !== "");

    const key = hasValue ? String(rawVal).trim() : "(empty)";

    totalCount += 1;
    totalValue += dealValue;
    if (hasValue) {
      filledCount += 1;
    } else {
      emptyCount += 1;
    }

    if (!Object.hasOwn(byValue, key)) {
      byValue[key] = { key, count: 0, value: 0 };
    }
    byValue[key].count += 1;
    byValue[key].value += dealValue;
  }

  const groups = Object.values(byValue).sort((a, b) => {
    if (a.key === "(empty)" && b.key !== "(empty)") return 1;
    if (b.key === "(empty)" && a.key !== "(empty)") return -1;
    if (b.value !== a.value) return b.value - a.value;
    return b.count - a.count;
  });

  return {
    fieldId,
    label: typeof field.label === "string" && field.label.trim() ? field.label.trim() : fieldId,
    totalCount,
    totalValue,
    filledCount,
    emptyCount,
    byValue,
    groups,
  };
}

/**
 * Enforces B2B Stage Exit Criteria before moving a deal to a target stage:
 * - Moving to "proposal" or "negotiation" requires (value > 0 OR itemIds.length > 0) AND non-empty dueDate.
 * - Moving to "lost" requires non-empty lostReason.
 *
 * @param {Record<string, unknown>} record
 * @param {string} targetStageId
 * @returns {{ ok: boolean, reasons: string[] }}
 */
export function checkStageExitCriteria(record, targetStageId) {
  if (!record || typeof record !== "object" || Array.isArray(record)) {
    return { ok: false, reasons: ["Record must be a plain object"] };
  }

  const target = typeof targetStageId === "string" ? targetStageId.trim() : "";
  const reasons = [];

  if (target === "proposal" || target === "negotiation") {
    const numVal = Number(record.value);
    const hasValue = Number.isFinite(numVal) && numVal > 0;
    const hasItems = Array.isArray(record.itemIds) && record.itemIds.length > 0;
    if (!hasValue && !hasItems) {
      reasons.push(`進入「${target}」階段前，需填寫預估金額（> 0）或關聯至少 1 個型錄品項`);
    }

    const hasDueDate =
      typeof record.dueDate === "string" &&
      record.dueDate.trim().length > 0 &&
      parseIsoDateUtcMs(record.dueDate) !== null;
    if (!hasDueDate) {
      reasons.push(`進入「${target}」階段前，必須填妥預計結案日（dueDate）`);
    }
  } else if (target === "lost") {
    const hasLostReason =
      typeof record.lostReason === "string" && record.lostReason.trim().length > 0;
    if (!hasLostReason) {
      reasons.push("標記為流失（lost）前，必須填寫流失原因（lostReason）");
    }
  }

  return {
    ok: reasons.length === 0,
    reasons,
  };
}

/**
 * Evaluates whether an open deal is rotting (stagnant beyond the stage's rottingDays threshold).
 * Uses record.lastActivityAt || record.stageEnteredAt || record.updatedAt.
 * Skips closed stages ("won", "lost").
 *
 * @param {Record<string, unknown>} record
 * @param {Array<{ id: string, rottingDays?: number }>} [stages]
 * @param {Date | string} [nowDate]
 * @returns {{ rotting: boolean, idleDays: number, thresholdDays: number }}
 */
export function isDealRotting(record, stages, nowDate) {
  const safeStages = Array.isArray(stages) ? stages : [];
  if (!record || typeof record !== "object" || Array.isArray(record)) {
    return { rotting: false, idleDays: 0, thresholdDays: 14 };
  }

  const stageId = typeof record.stage === "string" ? record.stage.trim() : "";
  const stageObj = safeStages.find((s) => s && s.id === stageId);
  const thresholdDays =
    stageObj &&
    typeof stageObj.rottingDays === "number" &&
    Number.isFinite(stageObj.rottingDays) &&
    stageObj.rottingDays > 0
      ? stageObj.rottingDays
      : 14;

  if (stageId === "won" || stageId === "lost") {
    return { rotting: false, idleDays: 0, thresholdDays };
  }

  const activityRaw = record.lastActivityAt || record.stageEnteredAt || record.updatedAt;
  if (typeof activityRaw !== "string" || !activityRaw.trim()) {
    return { rotting: false, idleDays: 0, thresholdDays };
  }

  const activityMs = Date.parse(activityRaw.trim());
  if (Number.isNaN(activityMs)) {
    return { rotting: false, idleDays: 0, thresholdDays };
  }

  let nowMs;
  if (nowDate === undefined || nowDate === null) {
    nowMs = Date.now();
  } else if (nowDate instanceof Date) {
    nowMs = nowDate.getTime();
  } else if (typeof nowDate === "string") {
    const isoDay = parseIsoDateUtcMs(nowDate);
    nowMs = isoDay !== null ? isoDay : Date.parse(nowDate);
  } else {
    nowMs = NaN;
  }

  if (Number.isNaN(nowMs)) {
    return { rotting: false, idleDays: 0, thresholdDays };
  }

  const idleDays = Math.max(0, Math.floor((nowMs - activityMs) / MS_PER_DAY));
  return {
    rotting: idleDays > thresholdDays,
    idleDays,
    thresholdDays,
  };
}

/**
 * Computes B2B Sales Velocity metrics:
 * dailyVelocity = (openCount * avgDealSize * (winRatePct / 100)) / avgCycleDays
 *
 * @param {Array<Record<string, unknown>>} records
 * @param {Array<{ id: string }>} [stages]
 * @param {Date | string} [nowDate]
 * @returns {{
 *   openCount: number,
 *   avgDealSize: number,
 *   winRatePct: number,
 *   avgCycleDays: number,
 *   dailyVelocity: number
 * }}
 */
export function computeSalesVelocity(records, stages, nowDate) {
  const safeRecords = Array.isArray(records) ? records : [];
  const openRecords = [];
  const wonRecords = [];
  const lostRecords = [];

  for (const rec of safeRecords) {
    if (!rec || typeof rec !== "object" || Array.isArray(rec)) {
      continue;
    }
    if (rec.stage === "won") {
      wonRecords.push(rec);
    } else if (rec.stage === "lost") {
      lostRecords.push(rec);
    } else {
      openRecords.push(rec);
    }
  }

  const openCount = openRecords.length;
  const closedCount = wonRecords.length + lostRecords.length;
  const winRatePct =
    closedCount > 0 ? Math.round((wonRecords.length / closedCount) * 1000) / 10 : 0;

  const dealPool = wonRecords.length > 0 ? wonRecords : openRecords;
  let dealSum = 0;
  for (const rec of dealPool) {
    const v =
      typeof rec.value === "number" && Number.isFinite(rec.value) && rec.value >= 0
        ? rec.value
        : 0;
    dealSum += v;
  }
  const avgDealSize = dealPool.length > 0 ? Math.round((dealSum / dealPool.length) * 100) / 100 : 0;

  const nowMs =
    nowDate === undefined || nowDate === null
      ? Date.now()
      : nowDate instanceof Date
        ? nowDate.getTime()
        : parseIsoDateUtcMs(nowDate) ?? Date.parse(String(nowDate));

  const cycleDaysList = [];
  for (const rec of wonRecords) {
    const startRaw = rec.startDate || rec.stageEnteredAt;
    const endRaw = rec.lastActivityAt || rec.updatedAt;
    if (typeof startRaw === "string" && typeof endRaw === "string") {
      const startMs = parseIsoDateUtcMs(startRaw) ?? Date.parse(startRaw);
      const endMs = parseIsoDateUtcMs(endRaw) ?? Date.parse(endRaw);
      if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs >= startMs) {
        cycleDaysList.push(Math.max(1, Math.round((endMs - startMs) / MS_PER_DAY)));
      }
    }
  }

  if (cycleDaysList.length === 0 && !Number.isNaN(nowMs)) {
    for (const rec of openRecords) {
      const startRaw = rec.startDate || rec.stageEnteredAt;
      if (typeof startRaw === "string") {
        const startMs = parseIsoDateUtcMs(startRaw) ?? Date.parse(startRaw);
        if (!Number.isNaN(startMs) && nowMs >= startMs) {
          cycleDaysList.push(Math.max(1, Math.round((nowMs - startMs) / MS_PER_DAY)));
        }
      }
    }
  }

  const avgCycleDays =
    cycleDaysList.length > 0
      ? Math.max(
          1,
          Math.round(
            (cycleDaysList.reduce((sum, d) => sum + d, 0) / cycleDaysList.length) * 10
          ) / 10
        )
      : 30;

  const dailyVelocity =
    avgCycleDays > 0
      ? Math.round(((openCount * avgDealSize * (winRatePct / 100)) / avgCycleDays) * 100) / 100
      : 0;

  return {
    openCount,
    avgDealSize,
    winRatePct,
    avgCycleDays,
    dailyVelocity,
  };
}

/**
 * Escapes HTML special characters to prevent XSS when rendering untrusted strings.
 *
 * @param {unknown} str
 * @returns {string}
 */
export function escapeHtml(str) {
  if (str === null || str === undefined) {
    return "";
  }
  return String(str).replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch]);
}
