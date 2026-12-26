// 幽靈車核心資料格式、錄製器、驗證與插值查詢（純 JS，前後端共用）
import { TRACKS, Track, isOpenTrack, normalizeDirection } from './track.js';
import { CHAIR_TYPES, RIDERS } from './chairs.js';

export const GHOST_VERSION = 1;
export const GHOST_SAMPLE_MS = 100;           // 10 Hz 取樣
export const GHOST_MAX_DURATION_MS = 360000;  // 最長 6 分鐘
export const GHOST_MAX_FRAMES = 3602;         // t=0 + 3600 @ 10Hz + exact finish
export const GHOST_MAX_BYTES = 250 * 1024;    // JSON 上限 250 KB

// 理論極速（與 server/records.js 一致：36 m/s）
const ABS_MAX_SPEED = 36;
const ALLOWED_CLOSED_LAPS = [1, 2, 3, 5];

// Frame tuple 索引：
// [0] tMs   (integer ms from GO!)
// [1] x     (m, 2 decimals)
// [2] y     (m, 2 decimals)
// [3] z     (m, 2 decimals)
// [4] yaw   (rad, 3 decimals)
// [5] drift (rad, 2 decimals — 視覺側傾／甩尾角)
// [6] leg   (int bitmask: 1=L active, 2=R active, 4=L parity, 8=R parity, 16=brake)
// [7] nitro (0 | 1)
// [8] prog  (m cumulative progress, 2 decimals)
export const F_T = 0;
export const F_X = 1;
export const F_Y = 2;
export const F_Z = 3;
export const F_YAW = 4;
export const F_DRIFT = 5;
export const F_LEG = 6;
export const F_NITRO = 7;
export const F_PROG = 8;

const trackLenCache = new Map();
function getTrackLength(trackId) {
  if (!trackLenCache.has(trackId)) {
    trackLenCache.set(trackId, new Track(TRACKS[trackId], 40).length);
  }
  return trackLenCache.get(trackId);
}

export function ghostCourseKey(trackId, direction) {
  if (!TRACKS[trackId]) return '';
  const dir = normalizeDirection(trackId, direction);
  return isOpenTrack(trackId) ? `${trackId}:${dir}` : trackId;
}

export function parseGhostCourseKey(course) {
  if (typeof course !== 'string' || !course) return null;
  const parts = course.split(':');
  if (parts.length > 2) return null;
  const trackId = parts[0];
  if (!TRACKS[trackId]) return null;
  const open = isOpenTrack(trackId);
  if (open) {
    if (parts.length !== 2 || (parts[1] !== 'forward' && parts[1] !== 'reverse')) return null;
    return { key: `${trackId}:${parts[1]}`, trackId, direction: parts[1], open: true };
  }
  if (parts.length !== 1) return null;
  return { key: trackId, trackId, direction: 'forward', open: false };
}

export function listGhostCourses() {
  const out = [];
  for (const id of Object.keys(TRACKS)) {
    if (isOpenTrack(id)) {
      out.push(`${id}:forward`, `${id}:reverse`);
    } else {
      out.push(id);
    }
  }
  return out;
}

const r2 = (v) => Math.round(v * 100) / 100;
const r3 = (v) => Math.round(v * 1000) / 1000;

function lerpAngle(a, b, t) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

function sanitizeGhostName(raw) {
  if (typeof raw !== 'string') return '';
  // 移除控制字元與多餘空白，最長 16 字元
  const cleaned = raw.replace(/[\u0000-\u001F\u007F]/g, '').trim().replace(/\s+/g, ' ');
  return Array.from(cleaned).slice(0, 16).join('');
}

function encodeFrame(tMs, x, y, z, yaw, drift, leg, nitro, prog) {
  return [
    Math.max(0, Math.round(tMs)),
    r2(x),
    r2(y),
    r2(z),
    r3(yaw),
    r2(drift),
    (leg | 0) & 31,
    nitro ? 1 : 0,
    r2(prog),
  ];
}

function sampleElevation(track, x, z, hintRef) {
  if (!track || !track.hasElevation) return 0;
  const nr = track.nearest(x, z, hintRef ? hintRef.hint : -1);
  if (hintRef) hintRef.hint = nr.index;
  return track.heightAtS(nr.s);
}

/**
 * 幽靈車錄製器（僅用於單機比賽）。
 * 每個固定模擬步呼叫 record(world.time, playerRacer, world.track)，
 * 內部每 100ms 記錄一幀並追蹤踩地奇偶位元，絕不漏掉快速雙腳踩踏。
 */
export class GhostRecorder {
  constructor({ course, laps, name, riderIndex, chairType, backrestFront }) {
    this.course = course;
    this.laps = Number.isInteger(laps) && laps > 0 ? laps : 1;
    this.name = sanitizeGhostName(name) || '玩家';
    const ri = Number(riderIndex);
    this.riderIndex = Number.isInteger(ri) && RIDERS[ri] ? ri : 0;
    this.chairType = CHAIR_TYPES[chairType] ? chairType : 'office';
    this.backrestFront = backrestFront !== false;
    this.reset();
  }

  reset() {
    this.frames = [];
    this.lastTMs = -1;
    this.stopped = false;
    this.elevHint = { hint: -1 };
    this.prevPushL = -1;
    this.prevPushR = -1;
    this.lParity = 0;
    this.rParity = 0;
  }

  _updateLegState(r) {
    const pL = r.pushL ?? -1;
    const pR = r.pushR ?? -1;
    if (pL >= 0 && (this.prevPushL < 0 || pL < this.prevPushL - 1e-6)) {
      this.lParity ^= 1;
    }
    if (pR >= 0 && (this.prevPushR < 0 || pR < this.prevPushR - 1e-6)) {
      this.rParity ^= 1;
    }
    this.prevPushL = pL;
    this.prevPushR = pR;
    const braking = r.input && r.input.brake > 0 ? 1 : 0;
    return (pL >= 0 ? 1 : 0) | (pR >= 0 ? 2 : 0) | (this.lParity ? 4 : 0) | (this.rParity ? 8 : 0) | (braking ? 16 : 0);
  }

  _buildFrame(tMs, r, track, leg) {
    const y = sampleElevation(track, r.x, r.z, this.elevHint);
    const drift = (r.lean || 0) + (r.wobble || 0);
    const nitro = (r.nitroTimer || 0) > 0 ? 1 : 0;
    const prog = typeof r.progress === 'number' && Number.isFinite(r.progress) ? r.progress : 0;
    return encodeFrame(tMs, r.x, y, r.z, r.heading || 0, drift, leg, nitro, prog);
  }

  record(tSec, r, track) {
    if (this.stopped || !r) return;
    const tMs = Math.max(0, Math.round(tSec * 1000));
    if (tMs > GHOST_MAX_DURATION_MS || this.frames.length >= GHOST_MAX_FRAMES - 1) {
      this.stopped = true;
      return;
    }
    const leg = this._updateLegState(r);
    if (this.frames.length === 0) {
      // 強制記錄 t=0 起跑基準幀
      this.frames.push(this._buildFrame(0, r, track, leg));
      this.lastTMs = 0;
      if (tMs >= GHOST_SAMPLE_MS) {
        this.frames.push(this._buildFrame(tMs, r, track, leg));
        this.lastTMs = tMs;
      }
      return;
    }
    if (tMs - this.lastTMs >= GHOST_SAMPLE_MS) {
      this.frames.push(this._buildFrame(tMs, r, track, leg));
      this.lastTMs = tMs;
    }
  }

  finish(finishTimeSec, r, track) {
    if (this.stopped || !r) return null;
    const timeMs = Math.round(finishTimeSec * 1000);
    if (!Number.isFinite(timeMs) || timeMs <= 0 || timeMs > GHOST_MAX_DURATION_MS) return null;
    const leg = this._updateLegState(r);
    const last = this.frames[this.frames.length - 1];
    if (!last || last[F_T] < timeMs) {
      if (this.frames.length >= GHOST_MAX_FRAMES) this.frames.pop();
      this.frames.push(this._buildFrame(timeMs, r, track, leg));
    } else if (last[F_T] === timeMs) {
      this.frames[this.frames.length - 1] = this._buildFrame(timeMs, r, track, leg);
    }
    const ghost = {
      v: GHOST_VERSION,
      course: this.course,
      laps: this.laps,
      timeMs,
      name: this.name,
      riderIndex: this.riderIndex,
      chairType: this.chairType,
      backrestFront: this.backrestFront,
      savedAt: Date.now(),
      frames: this.frames,
    };
    const res = validateGhost(ghost);
    return res.ok ? res.ghost : null;
  }
}

/**
 * 嚴格驗證幽靈車 JSON，成功回傳 { ok: true, ghost, bytes }，失敗回傳 { ok: false, error }
 */
export function validateGhost(raw, { expectedCourse } = {}) {
  if (!raw || typeof raw !== 'object') return { ok: false, error: '幽靈資料格式錯誤' };
  if (raw.v !== GHOST_VERSION) return { ok: false, error: '不支援的幽靈資料版本' };
  const parsedCourse = parseGhostCourseKey(raw.course);
  if (!parsedCourse) return { ok: false, error: '未知的賽道' };
  if (expectedCourse && parsedCourse.key !== expectedCourse) return { ok: false, error: '賽道鍵不一致' };

  const laps = raw.laps === undefined ? (parsedCourse.open ? 1 : TRACKS[parsedCourse.trackId].laps) : Number(raw.laps);
  if (!Number.isInteger(laps) || (parsedCourse.open ? laps !== 1 : !ALLOWED_CLOSED_LAPS.includes(laps))) {
    return { ok: false, error: '圈數錯誤' };
  }

  const timeMs = Math.round(Number(raw.timeMs));
  if (!Number.isFinite(timeMs) || timeMs <= 0 || timeMs > GHOST_MAX_DURATION_MS) {
    return { ok: false, error: '完賽時間不合理' };
  }
  const len = getTrackLength(parsedCourse.trackId);
  const minMs = ((len * laps) / ABS_MAX_SPEED) * 1000;
  if (timeMs < minMs) return { ok: false, error: '完賽時間快於理論極限' };

  if (!Array.isArray(raw.frames) || raw.frames.length < 2 || raw.frames.length > GHOST_MAX_FRAMES) {
    return { ok: false, error: '幽靈幀數不合理' };
  }

  const cleanFrames = [];
  let prevT = -1;
  for (let i = 0; i < raw.frames.length; i++) {
    const f = raw.frames[i];
    if (!Array.isArray(f) || f.length !== 9) return { ok: false, error: '幽靈幀格式錯誤' };
    for (let j = 0; j < 9; j++) {
      if (typeof f[j] !== 'number' || !Number.isFinite(f[j])) return { ok: false, error: '幽靈幀數值無效' };
    }
    const t = Math.round(f[F_T]);
    if (t < 0 || t > timeMs + 500) return { ok: false, error: '幽靈時間戳超出範圍' };
    if (t < prevT) return { ok: false, error: '幽靈時間戳非單調遞增' };
    prevT = t;
    cleanFrames.push(encodeFrame(t, f[F_X], f[F_Y], f[F_Z], f[F_YAW], f[F_DRIFT], f[F_LEG], f[F_NITRO], f[F_PROG]));
  }

  const ri = Number(raw.riderIndex);
  const riderIndex = Number.isInteger(ri) && RIDERS[ri] ? ri : 0;
  const chairType = typeof raw.chairType === 'string' && CHAIR_TYPES[raw.chairType] ? raw.chairType : 'office';
  const backrestFront = raw.backrestFront !== false;
  const name = sanitizeGhostName(raw.name) || '玩家';
  const savedAt = typeof raw.savedAt === 'number' && Number.isFinite(raw.savedAt) && raw.savedAt > 0
    ? Math.round(raw.savedAt) : Date.now();

  const ghost = {
    v: GHOST_VERSION,
    course: parsedCourse.key,
    laps,
    timeMs,
    name,
    riderIndex,
    chairType,
    backrestFront,
    savedAt,
    frames: cleanFrames,
  };

  const json = JSON.stringify(ghost);
  if (json.length > GHOST_MAX_BYTES) return { ok: false, error: '幽靈資料超過大小上限' };
  return { ok: true, ghost, bytes: json.length };
}

/**
 * 以 O(log N) 在時間軸 tMs 上線性／最短弧內插幽靈車狀態
 */
export function sampleGhostAtTime(ghost, tMs) {
  const frames = ghost && ghost.frames;
  if (!frames || frames.length === 0) return null;
  const n = frames.length;
  if (tMs <= frames[0][F_T]) {
    const f = frames[0];
    return {
      tMs: f[F_T], x: f[F_X], y: f[F_Y], z: f[F_Z],
      yaw: f[F_YAW], drift: f[F_DRIFT], leg: f[F_LEG], nitro: f[F_NITRO], prog: f[F_PROG],
      vx: 0, vz: 0, done: false, frameIndex: 0,
    };
  }
  const last = frames[n - 1];
  if (tMs >= last[F_T]) {
    return {
      tMs: last[F_T], x: last[F_X], y: last[F_Y], z: last[F_Z],
      yaw: last[F_YAW], drift: last[F_DRIFT], leg: last[F_LEG], nitro: last[F_NITRO], prog: last[F_PROG],
      vx: 0, vz: 0, done: true, frameIndex: n - 1,
    };
  }
  let lo = 0, hi = n - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid][F_T] <= tMs) lo = mid; else hi = mid;
  }
  const a = frames[lo];
  const b = frames[hi];
  const span = Math.max(1, b[F_T] - a[F_T]);
  const k = (tMs - a[F_T]) / span;
  const dtSec = span / 1000;
  return {
    tMs,
    x: a[F_X] + (b[F_X] - a[F_X]) * k,
    y: a[F_Y] + (b[F_Y] - a[F_Y]) * k,
    z: a[F_Z] + (b[F_Z] - a[F_Z]) * k,
    yaw: lerpAngle(a[F_YAW], b[F_YAW], k),
    drift: lerpAngle(a[F_DRIFT], b[F_DRIFT], k),
    leg: a[F_LEG],
    nitro: a[F_NITRO] || b[F_NITRO] ? (k < 0.5 ? a[F_NITRO] : b[F_NITRO]) : 0,
    prog: a[F_PROG] + (b[F_PROG] - a[F_PROG]) * k,
    vx: (b[F_X] - a[F_X]) / dtSec,
    vz: (b[F_Z] - a[F_Z]) / dtSec,
    done: false,
    frameIndex: lo,
  };
}

// 快取每個幽靈物件的單調遞增最大進度包絡陣列，確保髮夾彎或倒退碰撞也不會讓二分搜尋錯亂
const maxProgCache = new WeakMap();
function getMaxProgArray(ghost) {
  let arr = maxProgCache.get(ghost);
  if (arr) return arr;
  const frames = ghost.frames;
  arr = new Float64Array(frames.length);
  let mx = -Infinity;
  for (let i = 0; i < frames.length; i++) {
    const p = frames[i][F_PROG];
    if (p > mx) mx = p;
    arr[i] = mx;
  }
  maxProgCache.set(ghost, arr);
  return arr;
}

/**
 * 以 O(log N) 查詢幽靈車首度抵達累積進度 prog (m) 的時間（毫秒）。
 */
export function ghostTimeAtProgress(ghost, prog) {
  const frames = ghost && ghost.frames;
  if (!frames || frames.length < 2) return null;
  if (!Number.isFinite(prog) || prog < 0) return null;
  const mp = getMaxProgArray(ghost);
  const n = mp.length;
  if (prog < mp[0] || prog > mp[n - 1]) return null;
  if (prog === mp[0]) return frames[0][F_T];

  let lo = 0, hi = n - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (mp[mid] < prog) lo = mid; else hi = mid;
  }
  const p0 = mp[lo];
  const p1 = mp[hi];
  const span = p1 - p0;
  if (span <= 1e-6) return frames[lo][F_T];
  const k = Math.max(0, Math.min(1, (prog - p0) / span));
  return frames[lo][F_T] + (frames[hi][F_T] - frames[lo][F_T]) * k;
}

/**
 * 計算玩家目前相對於幽靈車的即時秒差（ms）。
 * 負值（<0）代表玩家領先幽靈車，正值（>0）代表落後。
 */
export function computeGhostDelta(ghost, playerTimeMs, playerProg) {
  if (!ghost || !Number.isFinite(playerTimeMs) || !Number.isFinite(playerProg)) return null;
  if (playerProg < 1.0) return null; // 剛通過起跑線前不顯示雜訊
  const gT = ghostTimeAtProgress(ghost, playerProg);
  if (gT === null) return null;
  return playerTimeMs - gT;
}

export function formatGhostTimeShort(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return '--';
  const totalSec = ms / 1000;
  const m = Math.floor(totalSec / 60);
  const s = totalSec - m * 60;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(2)}`;
}

export function formatGhostDelta(deltaMs) {
  const sec = deltaMs / 1000;
  const sign = sec <= 0 ? '-' : '+';
  return `${sign}${Math.abs(sec).toFixed(2)}s`;
}
