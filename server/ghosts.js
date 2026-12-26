// 全站世界紀錄（WR）幽靈車儲存：每條賽道各自存成 server/data/ghosts/<course>.json
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseGhostCourseKey, validateGhost } from '../src/sim/ghost.js';
import { validatePlayerId } from '../src/sim/playerId.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const GHOSTS_DIR = process.env.GHOSTS_DIR || path.join(HERE, 'data', 'ghosts');

function ghostFilePath(canonicalCourse) {
  const safe = canonicalCourse.replace(/[^a-z0-9:]/gi, '').replace(/:/g, '__');
  return path.join(GHOSTS_DIR, `${safe}.json`);
}

function readGhostFile(canonicalCourse) {
  const fp = ghostFilePath(canonicalCourse);
  try {
    if (!fs.existsSync(fp)) return null;
    const raw = JSON.parse(fs.readFileSync(fp, 'utf8'));
    const check = validateGhost(raw, { expectedCourse: canonicalCourse });
    return check.ok ? check.ghost : null;
  } catch {
    return null;
  }
}

function writeGhostFile(ghost) {
  fs.mkdirSync(GHOSTS_DIR, { recursive: true });
  const fp = ghostFilePath(ghost.course);
  const tmp = `${fp}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(ghost));
  fs.renameSync(tmp, fp);
}

export function getWrGhost(courseParam) {
  const parsed = parseGhostCourseKey(courseParam);
  if (!parsed) return { ok: false, status: 400, error: '未知的賽道' };
  const ghost = readGhostFile(parsed.key);
  return { ok: true, status: 200, ghost };
}

export function submitWrGhost(body) {
  const check = validateGhost(body);
  if (!check.ok) return { ok: false, status: 400, error: check.error };
  const ghost = check.ghost;

  // 若帶入的名稱符合玩家 ID 規範則保留；否則擋下空白或異常名稱
  const idCheck = validatePlayerId(ghost.name);
  if (!idCheck.ok) return { ok: false, status: 400, error: idCheck.error };
  ghost.name = idCheck.value;

  const existing = readGhostFile(ghost.course);
  if (existing && existing.timeMs <= ghost.timeMs) {
    return {
      ok: true,
      status: 200,
      saved: false,
      isNewWr: false,
      wrTimeMs: existing.timeMs,
    };
  }

  try {
    writeGhostFile(ghost);
  } catch (e) {
    console.error('[幽靈] 寫入 WR 幽靈檔失敗：', e?.message || e);
    return { ok: false, status: 500, error: '儲存幽靈資料失敗' };
  }

  return {
    ok: true,
    status: 200,
    saved: true,
    isNewWr: true,
    wrTimeMs: ghost.timeMs,
    prevWrTimeMs: existing ? existing.timeMs : null,
  };
}
