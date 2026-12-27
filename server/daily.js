// 每日挑戰當日排行榜儲存：持久化至 server/data/daily.json，並自動清除超過 14 天的舊日期。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isValidDateKey, getTaipeiDateKey } from '../src/sim/daily.js';
import { validatePlayerId, playerIdKey } from '../src/sim/playerId.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DAILY_FILE = process.env.DAILY_FILE || path.join(HERE, 'data', 'daily.json');
export const DAILY_STORE_MAX = 20;   // 每日最多保留前 20 名（每位玩家僅留當日最佳）
export const DAILY_RETURN_MAX = 10;  // 回傳給客戶端顯示前 10 名
export const DAILY_KEEP_DAYS = 14;
export const DAILY_MIN_MS = 3000;
export const DAILY_MAX_MS = 600000;

let store = null;

function defaultFile() {
  return process.env.DAILY_FILE || DAILY_FILE;
}

function loadStore(filePath = defaultFile()) {
  try {
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (parsed && typeof parsed === 'object' && parsed.dates && typeof parsed.dates === 'object') {
        return { version: 1, dates: parsed.dates };
      }
    }
  } catch (e) {
    console.error('[每日挑戰] 讀取榜單檔失敗，將以空榜單啟動：', e?.message || e);
  }
  return { version: 1, dates: {} };
}

function ensureStore(filePath = defaultFile()) {
  if (!store || store._file !== filePath) {
    const loaded = loadStore(filePath);
    loaded._file = filePath;
    store = loaded;
  }
  return store;
}

function pruneOldDates(dates, refDateKey = getTaipeiDateKey()) {
  const [y, m, d] = refDateKey.split('-').map(Number);
  const refMs = Date.UTC(y, m - 1, d);
  const maxAgeMs = DAILY_KEEP_DAYS * 24 * 3600 * 1000;
  for (const key of Object.keys(dates)) {
    if (!isValidDateKey(key)) {
      delete dates[key];
      continue;
    }
    const [ky, km, kd] = key.split('-').map(Number);
    const kMs = Date.UTC(ky, km - 1, kd);
    if (refMs - kMs > maxAgeMs) delete dates[key];
  }
}

function saveStore(data, filePath = defaultFile(), refDateKey = getTaipeiDateKey()) {
  pruneOldDates(data.dates, refDateKey);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const payload = { version: 1, dates: data.dates };
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2));
  fs.renameSync(tmp, filePath);
}

function sortAndTrim(list) {
  return (Array.isArray(list) ? list : [])
    .filter((e) => e && typeof e.name === 'string' && typeof e.timeMs === 'number' && Number.isFinite(e.timeMs))
    .sort((a, b) => a.timeMs - b.timeMs || (a.updatedAt || 0) - (b.updatedAt || 0))
    .slice(0, DAILY_STORE_MAX);
}

function publicEntries(list, limit = DAILY_RETURN_MAX) {
  return sortAndTrim(list).slice(0, limit).map((e, i) => ({
    rank: i + 1,
    name: e.name,
    timeMs: e.timeMs,
    updatedAt: e.updatedAt || 0,
  }));
}

export function getDailyBoard(dateParam, { filePath = defaultFile() } = {}) {
  const date = dateParam || getTaipeiDateKey();
  if (!isValidDateKey(date)) {
    return { ok: false, status: 400, error: '無效的日期格式' };
  }
  const data = ensureStore(filePath);
  const raw = data.dates[date] || [];
  return {
    ok: true,
    status: 200,
    date,
    entries: publicEntries(raw, DAILY_RETURN_MAX),
  };
}

export function submitDailyEntry(body, { filePath = defaultFile(), nowMs = Date.now() } = {}) {
  if (!body || typeof body !== 'object') {
    return { ok: false, status: 400, error: '格式錯誤' };
  }
  const date = typeof body.date === 'string' ? body.date.trim() : '';
  if (!isValidDateKey(date)) {
    return { ok: false, status: 400, error: '無效的日期格式' };
  }
  const idCheck = validatePlayerId(body.name);
  if (!idCheck.ok) {
    return { ok: false, status: 400, error: idCheck.error };
  }
  const timeMs = Math.round(Number(body.timeMs));
  if (!Number.isFinite(timeMs) || timeMs <= DAILY_MIN_MS || timeMs >= DAILY_MAX_MS) {
    return { ok: false, status: 400, error: '無效的完賽時間' };
  }

  const name = idCheck.value;
  const key = playerIdKey(name);
  const data = ensureStore(filePath);
  const current = sortAndTrim(data.dates[date]);

  const idx = current.findIndex((e) => playerIdKey(e.name) === key);
  let saved = false;
  let improved = false;

  if (idx >= 0) {
    if (timeMs < current[idx].timeMs) {
      current[idx] = { name, timeMs, updatedAt: nowMs };
      saved = true;
      improved = true;
    }
  } else {
    current.push({ name, timeMs, updatedAt: nowMs });
    saved = true;
    improved = true;
  }

  const next = sortAndTrim(current);
  data.dates[date] = next;

  if (saved) {
    try {
      saveStore(data, filePath, getTaipeiDateKey(nowMs));
    } catch (e) {
      console.error('[每日挑戰] 寫入榜單檔失敗：', e?.message || e);
      return { ok: false, status: 500, error: '儲存每日榜單失敗' };
    }
  }

  const rankIdx = next.findIndex((e) => playerIdKey(e.name) === key);
  return {
    ok: true,
    status: 200,
    date,
    saved,
    improved,
    rank: rankIdx >= 0 ? rankIdx + 1 : null,
    total: next.length,
    entries: publicEntries(next, DAILY_RETURN_MAX),
  };
}

export function resetDailyCacheForTest() {
  store = null;
}
