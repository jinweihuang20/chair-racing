// 每日挑戰本機紀錄與全服榜單 API（離線時自動降級，不阻擋或拋錯）
import { getServerUrl } from '../net/serverConfig.js';
import { DAILY_BONUS_PARTS } from '../sim/daily.js';

const STORAGE_KEY = 'chair-racing:daily:v1';
const TIMEOUT_MS = 8000;
const KEEP_KEYS = 21;

function loadAll() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveAll(map) {
  try {
    const keys = Object.keys(map).sort();
    while (keys.length > KEEP_KEYS) {
      const oldest = keys.shift();
      delete map[oldest];
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch { /* ignore quota / private mode */ }
}

export function getDailyRecord(dateKey) {
  const all = loadAll();
  const entry = all[dateKey];
  if (!entry || typeof entry !== 'object') {
    return { bestTimeMs: null, completed: false, rewardClaimed: false, runs: 0 };
  }
  return {
    bestTimeMs: typeof entry.bestTimeMs === 'number' && Number.isFinite(entry.bestTimeMs) ? entry.bestTimeMs : null,
    completed: !!entry.completed,
    rewardClaimed: !!entry.rewardClaimed,
    runs: Number.isFinite(entry.runs) ? entry.runs : 0,
  };
}

export function recordDailyRun(dateKey, timeMs) {
  const ms = Math.round(Number(timeMs));
  const all = loadAll();
  const prev = getDailyRecord(dateKey);
  const valid = Number.isFinite(ms) && ms > 0;
  const isNewBest = valid && (prev.bestTimeMs === null || ms < prev.bestTimeMs);
  const firstClearToday = valid && !prev.rewardClaimed;
  const next = {
    bestTimeMs: isNewBest ? ms : prev.bestTimeMs,
    completed: prev.completed || valid,
    rewardClaimed: prev.rewardClaimed || firstClearToday,
    runs: prev.runs + (valid ? 1 : 0),
  };
  all[dateKey] = next;
  saveAll(all);
  return {
    ...next,
    isNewBest,
    firstClearToday,
    bonusParts: firstClearToday ? DAILY_BONUS_PARTS : 0,
  };
}

async function request(path, options = {}) {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = setTimeout(() => ctrl?.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(getServerUrl() + path, { ...options, signal: ctrl?.signal, cache: 'no-store' });
    let body = null;
    try { body = await res.json(); } catch { body = null; }
    return { status: res.status, body };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchDailyLeaderboard(dateKey) {
  try {
    const { status, body } = await request(`/daily?date=${encodeURIComponent(dateKey)}`);
    if (status !== 200 || !body || !body.ok) {
      return { ok: false, offline: status === 0, error: body?.error || '無法載入榜單', entries: [] };
    }
    return { ok: true, date: body.date || dateKey, entries: Array.isArray(body.entries) ? body.entries : [] };
  } catch {
    return { ok: false, offline: true, error: '目前離線，僅顯示本機紀錄', entries: [] };
  }
}

export async function submitDailyResult({ date, name, timeMs }) {
  try {
    const { status, body } = await request('/daily', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date, name, timeMs: Math.round(timeMs) }),
    });
    if (status !== 200 || !body || !body.ok) {
      return { ok: false, offline: false, error: body?.error || '上傳失敗' };
    }
    return {
      ok: true,
      saved: !!body.saved,
      improved: !!body.improved,
      rank: body.rank ?? null,
      total: body.total ?? 0,
      entries: Array.isArray(body.entries) ? body.entries : [],
    };
  } catch {
    return { ok: false, offline: true, error: '目前離線，成績已暫存本機' };
  }
}
