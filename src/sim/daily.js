// 每日挑戰（Daily Challenge）：以台灣時間（UTC+8）日期為種子，
// 確定性地選出當天固定的「賽道＋統一借用椅子＋選手」。
// 所有裝置與伺服器使用同一組演算法，保證全服同日條件完全一致。

import { CHAIR_TYPES, RIDERS } from './chairs.js';
import { TRACKS, isOpenTrack, normalizeDirection } from './track.js';

export const DAILY_BONUS_PARTS = 150;
export const TAIPEI_OFFSET_MS = 8 * 3600 * 1000;

export const DAILY_COURSES = [
  'office',
  'parking',
  'rooftop',
  'akina:forward',
  'akina:reverse',
  'akagi:forward',
  'akagi:reverse',
  'shuto',
  'warehouse',
];

// 固定為原本四款椅子：之後新增的外觀款不加入輪替，避免改變每日挑戰的椅子安排（客戶端與伺服器需一致）。
export const DAILY_CHAIRS = ['office', 'gaming', 'folding', 'sofa'];

// 排除自動油門選手（例如阿殘，速度上限只有一般 4 成）
export const DAILY_RIDERS = Object.values(RIDERS)
  .filter((r) => !r.autoThrottle)
  .map((r) => r.id);

const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function getTaipeiDateKey(nowMs = Date.now()) {
  const d = new Date(nowMs + TAIPEI_OFFSET_MS);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function isValidDateKey(raw) {
  if (typeof raw !== 'string') return false;
  const m = DATE_KEY_RE.exec(raw);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const da = Number(m[3]);
  if (y < 2024 || y > 2100 || mo < 1 || mo > 12 || da < 1 || da > 31) return false;
  const dt = new Date(Date.UTC(y, mo - 1, da));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === da;
}

export function formatDateLabel(dateKey) {
  return String(dateKey || '').replace(/-/g, '/');
}

export function parseDailyCourse(courseId) {
  const parts = String(courseId || 'office').split(':');
  const trackId = TRACKS[parts[0]] ? parts[0] : 'office';
  const open = isOpenTrack(trackId);
  const direction = open ? normalizeDirection(trackId, parts[1] || 'forward') : 'forward';
  const def = TRACKS[trackId];
  const courseName = open
    ? `${def.name}・${direction === 'reverse' ? '反向' : '正向'}`
    : def.name;
  return { trackId, direction, open, courseName };
}

// 確定性雜湊（FNV-1a 32-bit 混合後再以 splitmix 展開）
function hashString(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function mix32(x) {
  let z = (x + 0x9e3779b9) >>> 0;
  z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
  z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
  return (z ^ (z >>> 16)) >>> 0;
}

export function getDailyChallenge(nowMs = Date.now()) {
  const dateKey = getTaipeiDateKey(nowMs);
  const seed = hashString(`chair-rally-daily:${dateKey}`);
  const courseId = DAILY_COURSES[mix32(seed) % DAILY_COURSES.length];
  const chairId = DAILY_CHAIRS[mix32(seed ^ 0x5f3759df) % DAILY_CHAIRS.length];
  const riderIndex = DAILY_RIDERS[mix32(seed ^ 0x27d4eb2d) % DAILY_RIDERS.length];

  const { trackId, direction, open, courseName } = parseDailyCourse(courseId);
  const chairName = (CHAIR_TYPES[chairId] || CHAIR_TYPES.office).name;
  const riderName = (RIDERS[riderIndex] || RIDERS[0]).name;
  const dateLabel = formatDateLabel(dateKey);

  return {
    dateKey,
    dateLabel,
    courseId,
    trackId,
    direction,
    open,
    chairId,
    chairName,
    riderIndex,
    riderName,
    courseName,
    title: `${dateLabel} 每日挑戰`,
    bonusParts: DAILY_BONUS_PARTS,
  };
}
