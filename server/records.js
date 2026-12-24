// 全伺服器最佳紀錄（每個賽道 / 山道正反向分開），以 JSON 檔持久化，伺服器重啟不會遺失。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TRACKS, Track, isOpenTrack, normalizeDirection } from '../src/sim/track.js';
import { validatePlayerId, playerIdKey } from '../src/sim/playerId.js';
import { ALLOWED_LAPS } from './config.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const RECORDS_FILE = process.env.RECORDS_FILE || path.join(HERE, 'data', 'records.json');
export const BOARD_MAX = 100;      // 每個榜最多保留筆數（每位玩家只保留自己最好的一筆）
export const LEADERBOARD_LIMIT = 20; // 回傳給客戶端的名次數

// 理論最快速度：最快的椅子 27.5 m/s × 競速滑輪 1.04 × 山道下坡加成 1.18 ≈ 33.8 m/s，取 36 m/s 留餘裕
const ABS_MAX_SPEED = 36;
const MAX_TIME_SEC = 3600;

const trackLengths = new Map();
function trackLength(trackId) {
  if (!trackLengths.has(trackId)) trackLengths.set(trackId, new Track(TRACKS[trackId], 40).length);
  return trackLengths.get(trackId);
}

export function courseKey(trackId, direction) {
  const dir = normalizeDirection(trackId, direction);
  return isOpenTrack(trackId) ? `${trackId}:${dir}` : trackId;
}

export function listCourses() {
  const out = [];
  for (const id of Object.keys(TRACKS)) {
    if (isOpenTrack(id)) {
      out.push({ key: `${id}:forward`, trackId: id, direction: 'forward', open: true });
      out.push({ key: `${id}:reverse`, trackId: id, direction: 'reverse', open: true });
    } else out.push({ key: id, trackId: id, direction: 'forward', open: false });
  }
  return out;
}

function emptyCourse() { return { finish: {}, lap: {} }; }

let data = { version: 1, courses: {} };
let loaded = false;

export function loadRecords() {
  loaded = true;
  try {
    if (fs.existsSync(RECORDS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(RECORDS_FILE, 'utf8'));
      if (parsed && typeof parsed === 'object' && parsed.courses && typeof parsed.courses === 'object') {
        data = { version: 1, courses: parsed.courses };
      }
    }
  } catch (e) {
    // 檔案損毀：保留原檔備份，從空紀錄開始，避免整個伺服器起不來
    try { fs.copyFileSync(RECORDS_FILE, `${RECORDS_FILE}.corrupt-${Date.now()}`); } catch { /* ignore */ }
    console.error('[紀錄] 讀取紀錄檔失敗，已備份並以空紀錄啟動：', e?.message || e);
    data = { version: 1, courses: {} };
  }
  return data;
}

function saveRecords() {
  const dir = path.dirname(RECORDS_FILE);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${RECORDS_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, RECORDS_FILE);
}

function course(key) {
  if (!loaded) loadRecords();
  if (!data.courses[key] || typeof data.courses[key] !== 'object') data.courses[key] = emptyCourse();
  const c = data.courses[key];
  if (!c.finish || typeof c.finish !== 'object') c.finish = {};
  if (!c.lap || typeof c.lap !== 'object') c.lap = {};
  return c;
}

function sortedEntries(board) {
  return Object.entries(board || {})
    .map(([k, v]) => ({ key: k, name: v.name, time: v.time, laps: v.laps, mode: v.mode, chair: v.chair, at: v.at }))
    .filter((e) => typeof e.time === 'number' && Number.isFinite(e.time))
    .sort((a, b) => a.time - b.time || (a.at || 0) - (b.at || 0));
}

function rankOf(board, nameKey) {
  const list = sortedEntries(board);
  const i = list.findIndex((e) => e.key === nameKey);
  return i < 0 ? null : { rank: i + 1, total: list.length, time: list[i].time };
}

function topList(board, limit = LEADERBOARD_LIMIT) {
  return sortedEntries(board).slice(0, limit).map((e, i) => ({
    rank: i + 1, name: e.name, time: e.time, laps: e.laps, mode: e.mode || 'single', chair: e.chair || null, at: e.at || null,
  }));
}

function bestOf(board) {
  const list = sortedEntries(board);
  return list.length ? { name: list[0].name, time: list[0].time, laps: list[0].laps } : null;
}

// 驗證並正規化上傳內容；回傳 { ok, error } 或正規化後的資料
export function validateSubmission(body) {
  if (!body || typeof body !== 'object') return { ok: false, error: '格式錯誤' };
  const trackId = typeof body.trackId === 'string' ? body.trackId : '';
  if (!TRACKS[trackId]) return { ok: false, error: '未知的賽道' };
  const open = isOpenTrack(trackId);
  let direction = body.direction === undefined ? 'forward' : body.direction;
  if (direction !== 'forward' && direction !== 'reverse') return { ok: false, error: '方向錯誤' };
  if (!open) direction = 'forward';
  const idCheck = validatePlayerId(typeof body.name === 'string' ? body.name : '');
  if (!idCheck.ok) return { ok: false, error: idCheck.error };
  const laps = Number(body.laps);
  if (!Number.isInteger(laps)) return { ok: false, error: '圈數錯誤' };
  if (open ? laps !== 1 : !ALLOWED_LAPS.includes(laps)) return { ok: false, error: '圈數錯誤' };

  const finishTime = Number(body.finishTime);
  if (!Number.isFinite(finishTime) || finishTime <= 0 || finishTime > MAX_TIME_SEC) return { ok: false, error: '完賽時間不合理' };
  const len = trackLength(trackId);
  const minFinish = (len * laps) / ABS_MAX_SPEED;
  if (finishTime < minFinish) return { ok: false, error: '完賽時間快於理論極限' };

  let bestLap = null;
  if (!open && body.bestLap !== undefined && body.bestLap !== null) {
    bestLap = Number(body.bestLap);
    if (!Number.isFinite(bestLap) || bestLap <= 0) return { ok: false, error: '單圈時間不合理' };
    if (bestLap < len / ABS_MAX_SPEED) return { ok: false, error: '單圈時間快於理論極限' };
    if (bestLap > finishTime + 0.01) return { ok: false, error: '單圈時間不可大於完賽時間' };
    if (finishTime < bestLap * laps - 0.05) return { ok: false, error: '完賽時間與單圈時間不一致' };
  }
  const mode = body.mode === 'multi' ? 'multi' : 'single';
  const chair = typeof body.chair === 'string' && /^[a-z]{1,16}$/.test(body.chair) ? body.chair : null;
  return { ok: true, value: { trackId, direction, key: courseKey(trackId, direction), name: idCheck.value, laps, finishTime: Math.round(finishTime * 1000) / 1000, bestLap: bestLap === null ? null : Math.round(bestLap * 1000) / 1000, mode, chair, open } };
}

function upsert(board, nameKey, entry) {
  const prev = board[nameKey];
  if (prev && typeof prev.time === 'number' && prev.time <= entry.time) return { improved: false, previous: prev.time };
  board[nameKey] = entry;
  // 只保留最快的 BOARD_MAX 位玩家
  const list = sortedEntries(board);
  if (list.length > BOARD_MAX) for (const e of list.slice(BOARD_MAX)) delete board[e.key];
  return { improved: true, previous: prev ? prev.time : null };
}

export function submitRecord(body) {
  const v = validateSubmission(body);
  if (!v.ok) return { ok: false, status: 400, error: v.error };
  const s = v.value;
  const c = course(s.key);
  const nameKey = playerIdKey(s.name);
  const now = Date.now();
  const lapKey = String(s.laps);
  const finishBefore = bestOf(c.finish[lapKey]);
  const lapBefore = bestOf(c.lap);

  const fr = upsert((c.finish[lapKey] ||= {}), nameKey, { name: s.name, time: s.finishTime, laps: s.laps, mode: s.mode, chair: s.chair, at: now });
  let lr = null;
  if (s.bestLap !== null) lr = upsert(c.lap, nameKey, { name: s.name, time: s.bestLap, laps: s.laps, mode: s.mode, chair: s.chair, at: now });

  if (fr.improved || (lr && lr.improved)) {
    try { saveRecords(); } catch (e) { console.error('[紀錄] 寫入紀錄檔失敗：', e?.message || e); }
  }
  const finishAfter = bestOf(c.finish[lapKey]);
  const lapAfter = bestOf(c.lap);
  return {
    ok: true,
    status: 200,
    key: s.key,
    finish: {
      improved: fr.improved,
      previous: fr.previous,
      ...(rankOf(c.finish[lapKey], nameKey) || { rank: null, total: sortedEntries(c.finish[lapKey]).length }),
      serverBest: finishAfter,
      newServerBest: !!(fr.improved && finishAfter && finishAfter.time === s.finishTime && (!finishBefore || finishBefore.time > s.finishTime)),
    },
    lap: s.bestLap === null ? null : {
      improved: lr.improved,
      previous: lr.previous,
      ...(rankOf(c.lap, nameKey) || { rank: null, total: sortedEntries(c.lap).length }),
      serverBest: lapAfter,
      newServerBest: !!(lr.improved && lapAfter && lapAfter.time === s.bestLap && (!lapBefore || lapBefore.time > s.bestLap)),
    },
  };
}

// 全部賽道的摘要（給賽道卡片用）
export function recordsSummary() {
  const courses = {};
  for (const c of listCourses()) {
    const st = course(c.key);
    const finish = {};
    for (const [laps, board] of Object.entries(st.finish)) {
      const b = bestOf(board);
      if (b) finish[laps] = b;
    }
    courses[c.key] = { ...c, finish, lap: bestOf(st.lap), players: sortedEntries(st.lap).length };
  }
  return { ok: true, courses, serverTime: Date.now() };
}

// 單一賽道排行榜；name 用來標示該玩家自己的名次
export function courseLeaderboard(trackId, direction, laps, name) {
  if (!TRACKS[trackId]) return { ok: false, status: 404, error: '未知的賽道' };
  const dir = normalizeDirection(trackId, direction);
  const key = courseKey(trackId, dir);
  const open = isOpenTrack(trackId);
  const st = course(key);
  const lapN = open ? 1 : (ALLOWED_LAPS.includes(Number(laps)) ? Number(laps) : TRACKS[trackId].laps);
  const finishBoard = st.finish[String(lapN)] || {};
  const nameKey = name ? playerIdKey(name) : '';
  const finishBoards = {};
  for (const [l, b] of Object.entries(st.finish)) finishBoards[l] = topList(b);
  return {
    ok: true,
    status: 200,
    key, trackId, direction: dir, open, laps: lapN,
    finish: topList(finishBoard),
    finishBoards,
    lap: open ? [] : topList(st.lap),
    me: nameKey ? {
      name,
      finish: rankOf(finishBoard, nameKey),
      lap: open ? null : rankOf(st.lap, nameKey),
    } : null,
  };
}
