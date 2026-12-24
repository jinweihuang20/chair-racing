// 每個賽道的最佳紀錄：本機個人紀錄的鍵值／遷移，以及全伺服器紀錄 API
import { TRACKS, isOpenTrack, normalizeDirection } from '../sim/track.js';
import { getServerUrl } from './serverConfig.js';

// 紀錄鍵：繞圈賽道用 trackId；單程山道分正反向 akina:forward / akina:reverse
export function recordKey(trackId, direction) {
  return isOpenTrack(trackId) ? `${trackId}:${normalizeDirection(trackId, direction)}` : trackId;
}

export function courseLabel(trackId, direction) {
  const name = (TRACKS[trackId] || TRACKS.office).name;
  if (!isOpenTrack(trackId)) return name;
  return `${name}・${normalizeDirection(trackId, direction) === 'reverse' ? '反向' : '正向'}`;
}

export const RECORD_COURSES = (() => {
  const out = [];
  for (const id of Object.keys(TRACKS)) {
    if (isOpenTrack(id)) {
      out.push({ key: `${id}:forward`, trackId: id, direction: 'forward', open: true });
      out.push({ key: `${id}:reverse`, trackId: id, direction: 'reverse', open: true });
    } else out.push({ key: id, trackId: id, direction: 'forward', open: false });
  }
  return out;
})();

const posNum = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);

function cleanEntry(v) {
  if (typeof v === 'number') {
    const n = posNum(v);
    return n ? { lap: n, finish: {} } : null;
  }
  if (!v || typeof v !== 'object') return null;
  const out = { lap: posNum(v.lap), finish: {} };
  if (v.finish && typeof v.finish === 'object') {
    for (const [k, t] of Object.entries(v.finish)) {
      const n = posNum(t);
      if (n && /^\d+$/.test(k)) out.finish[k] = n;
    }
  }
  const legacy = posNum(v.legacyLap);
  if (legacy) out.legacyLap = legacy;
  return out;
}

// 舊存檔：save.best[trackId] 是數字（最佳單圈；山道不分方向）。
// 遷移：繞圈賽道改為 { lap }；山道舊數字無法判斷方向，保留在原本的鍵，顯示為「舊紀錄（未分方向）」，不刪除。
export function migrateBestRecords(best) {
  const out = {};
  if (!best || typeof best !== 'object') return out;
  for (const [k, v] of Object.entries(best)) {
    const base = k.split(':')[0];
    if (!TRACKS[base]) continue;
    const e = cleanEntry(v);
    if (!e) continue;
    if (isOpenTrack(base) && !k.includes(':')) {
      const legacy = e.legacyLap || e.lap || Object.values(e.finish)[0] || null;
      if (legacy) out[k] = { lap: null, finish: {}, legacyLap: legacy };
      continue;
    }
    out[k] = e;
  }
  return out;
}

export function localRecord(best, key) {
  const e = best && best[key];
  if (!e || typeof e !== 'object') return { lap: null, finish: {} };
  return e;
}

export function legacyMountainRecord(best, trackId) {
  if (!isOpenTrack(trackId)) return null;
  const e = best && best[trackId];
  return e && typeof e === 'object' ? posNum(e.legacyLap) : null;
}

// ---------- 全伺服器紀錄 API ----------
const TIMEOUT_MS = 8000;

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

export async function fetchRecordsSummary() {
  try {
    const { status, body } = await request('/records');
    if (status === 404) return { ok: false, unsupported: true };
    if (status !== 200 || !body || !body.ok) return { ok: false };
    return { ok: true, courses: body.courses || {} };
  } catch {
    return { ok: false, offline: true };
  }
}

export async function fetchLeaderboard({ trackId, direction, laps, name }) {
  const q = new URLSearchParams({ track: trackId, direction: direction || 'forward' });
  if (laps) q.set('laps', String(laps));
  if (name) q.set('name', name);
  try {
    const { status, body } = await request('/records?' + q.toString());
    if (status === 404 && !(body && body.error === '未知的賽道')) return { ok: false, unsupported: true };
    if (status !== 200 || !body || !body.ok) return { ok: false, error: body?.error };
    return body;
  } catch {
    return { ok: false, offline: true };
  }
}

export async function submitServerRecord(payload) {
  try {
    const { status, body } = await request('/records', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (status === 404) return { ok: false, unsupported: true };
    if (status === 200 && body && body.ok) return body;
    return { ok: false, status, rejected: status === 400, error: body?.error || (status === 429 ? '上傳太頻繁' : '上傳失敗') };
  } catch {
    return { ok: false, offline: true, error: '無法連線伺服器' };
  }
}

// 尚未成功上傳的紀錄（離線或伺服器尚未更新時保留，之後再補傳）
const PENDING_KEY = 'chair-racing:records:pending:v1';
export function loadPendingRecords() {
  try {
    const arr = JSON.parse(localStorage.getItem(PENDING_KEY) || '[]');
    return Array.isArray(arr) ? arr.filter((x) => x && typeof x === 'object') : [];
  } catch { return []; }
}
export function savePendingRecords(list) {
  try { localStorage.setItem(PENDING_KEY, JSON.stringify(list.slice(-30))); } catch { /* ignore */ }
}
