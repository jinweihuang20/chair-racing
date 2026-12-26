// 幽靈車本機個人最佳（PB）儲存與全站世界紀錄（WR）HTTP API 用戶端
import { validateGhost, GHOST_MAX_BYTES } from '../sim/ghost.js';
import { getServerUrl } from '../net/serverConfig.js';

export const GHOST_PB_PREFIX = 'chair_rally_ghost_pb_v1:';
export const GHOST_MODES = ['both', 'wr', 'pb', 'off'];
export const GHOST_MODE_LABELS = {
  both: '全服＋個人',
  wr: '全服紀錄',
  pb: '個人最佳',
  off: '關閉',
};

export function normalizeGhostMode(raw) {
  return GHOST_MODES.includes(raw) ? raw : 'both';
}

export function nextGhostMode(cur) {
  const i = GHOST_MODES.indexOf(normalizeGhostMode(cur));
  return GHOST_MODES[(i + 1) % GHOST_MODES.length];
}

function pbKey(course) {
  return GHOST_PB_PREFIX + course;
}

export function loadPbGhost(course) {
  if (!course) return null;
  try {
    const raw = localStorage.getItem(pbKey(course));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const res = validateGhost(parsed, { expectedCourse: course });
    return res.ok ? res.ghost : null;
  } catch {
    return null;
  }
}

function listOtherPbKeys(excludeCourse) {
  const entries = [];
  const skip = pbKey(excludeCourse);
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(GHOST_PB_PREFIX) || k === skip) continue;
      let savedAt = 0;
      let size = 0;
      try {
        const raw = localStorage.getItem(k) || '';
        size = raw.length;
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.savedAt === 'number') savedAt = parsed.savedAt;
      } catch { /* corrupt -> evict first */ }
      entries.push({ key: k, savedAt, size });
    }
  } catch { /* ignore */ }
  // 優先汰除損毀或最舊（savedAt 最小），同時間則汰除體積最大者
  entries.sort((a, b) => a.savedAt - b.savedAt || b.size - a.size);
  return entries;
}

/**
 * 儲存本機 PB 幽靈車。遇到 QuotaExceededError 時自動汰除其他賽道最舊的 PB 並重試。
 */
export function savePbGhost(ghost) {
  const check = validateGhost(ghost);
  if (!check.ok) return { ok: false, error: check.error };
  const clean = check.ghost;
  const serialized = JSON.stringify(clean);
  if (serialized.length > GHOST_MAX_BYTES) return { ok: false, error: '超過大小上限' };
  const key = pbKey(clean.course);
  try {
    localStorage.setItem(key, serialized);
    return { ok: true, ghost: clean };
  } catch (err) {
    const isQuota = err && (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED' || err.code === 22 || err.code === 1014);
    if (!isQuota) return { ok: false, error: '儲存失敗' };
    const others = listOtherPbKeys(clean.course);
    for (const o of others) {
      try {
        localStorage.removeItem(o.key);
        localStorage.setItem(key, serialized);
        return { ok: true, ghost: clean, evicted: true };
      } catch {
        // 繼續汰除下一筆最舊紀錄
      }
    }
    return { ok: false, error: '空間不足' };
  }
}

export function clearPbGhost(course) {
  try { localStorage.removeItem(pbKey(course)); } catch { /* ignore */ }
}

function isSameRecord(pb, wr) {
  if (!pb || !wr) return false;
  if (Math.abs((pb.timeMs || 0) - (wr.timeMs || 0)) > 10) return false;
  const a = String(pb.name || '').trim().toLowerCase();
  const b = String(wr.name || '').trim().toLowerCase();
  return !!a && a === b;
}

/**
 * 依設定模式與重複檢查，回傳要渲染與比對的幽靈車清單（最多 2 筆：WR、PB）。
 * 若玩家自己的 PB 與 WR 時間相差 <=10ms 且同名，僅顯示金色 WR（標示 merged: true / WR/PB）。
 */
export function selectActiveGhosts({ pb, wr, mode = 'both' }) {
  const m = normalizeGhostMode(mode);
  if (m === 'off') return [];
  const merged = !!(pb && wr && isSameRecord(pb, wr));
  const out = [];
  if (m === 'both') {
    if (wr) out.push({ kind: 'wr', merged, ghost: wr });
    if (pb && !merged) out.push({ kind: 'pb', merged: false, ghost: pb });
  } else if (m === 'wr') {
    if (wr) out.push({ kind: 'wr', merged, ghost: wr });
  } else if (m === 'pb') {
    if (pb) out.push({ kind: merged ? 'wr' : 'pb', merged, ghost: pb });
  }
  return out;
}

/**
 * 即時秒差參考幽靈：優先 WR，沒有則用 PB。
 */
export function pickDeltaGhost(activeGhosts) {
  if (!activeGhosts || !activeGhosts.length) return null;
  return activeGhosts.find((g) => g.kind === 'wr') || activeGhosts[0];
}

// ---------- 伺服器 WR 幽靈 API（離線時完全靜默降級） ----------
const FETCH_TIMEOUT_MS = 4500;
const POST_TIMEOUT_MS = 8000;

async function fetchJson(path, options, timeoutMs) {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = setTimeout(() => ctrl?.abort(), timeoutMs);
  try {
    const res = await fetch(getServerUrl() + path, { ...options, signal: ctrl?.signal, cache: 'no-store' });
    let body = null;
    try { body = await res.json(); } catch { body = null; }
    return { status: res.status, body };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchWrGhost(course) {
  if (!course) return null;
  try {
    const { status, body } = await fetchJson(
      `/ghost?course=${encodeURIComponent(course)}`,
      { method: 'GET' },
      FETCH_TIMEOUT_MS,
    );
    if (status !== 200 || !body || !body.ok || !body.ghost) return null;
    const v = validateGhost(body.ghost, { expectedCourse: course });
    return v.ok ? v.ghost : null;
  } catch {
    return null;
  }
}

export async function submitWrGhost(ghost) {
  const v = validateGhost(ghost);
  if (!v.ok) return { ok: false, rejected: true, error: v.error };
  try {
    const { status, body } = await fetchJson(
      '/ghost',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(v.ghost),
      },
      POST_TIMEOUT_MS,
    );
    if (status === 404) return { ok: false, unsupported: true };
    if (status === 200 && body && body.ok) return body;
    return {
      ok: false,
      status,
      rejected: status === 400,
      error: body?.error || (status === 429 ? '上傳太頻繁' : '上傳失敗'),
    };
  } catch {
    return { ok: false, offline: true };
  }
}
