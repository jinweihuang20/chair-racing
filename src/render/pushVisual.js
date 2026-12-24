// 出腳動畫的視覺時間（純視覺，不影響模擬）。
// 模擬把同一隻腳再次踩地的間隔縮短到 0.1 秒後，一次踩地在模擬中只有約 0.083 秒。
// 若動畫直接跟著模擬計時器走，出腳會快到看不清楚，連續踩時也會一直從頭重置而抖動。
//
// 每一次有效踩踏都「立刻」開始一次出腳，不排隊、不延後：
// - 單次或間隔較久的踩踏：播放接近原本的 0.42 秒（伸出 0.10、蹬地 0.17、收回 0.15 秒）。
// - 同一隻腳很快再踩時，依兩次踩踏的間隔把這次動作加快，讓它在下一次踩踏前完成大部分的伸出與收回。
// - 新的一次踩踏若發生在上一次動作還沒結束時，從目前的腿部姿勢平順接到新的出腳：
//   先用一小段時間把腳收回坐姿（這也是上一次的「收回」），再立刻伸出、踩地、收回。
//   不會瞬間跳回坐姿，所以不會抖。
// 左右腳各自獨立。

export const VISUAL_PUSH = {
  reach: 0.10,    // 伸出腳（秒）
  stroke: 0.17,   // 踩地往後蹬（秒）
  recover: 0.15,  // 收回腳（秒）
};
VISUAL_PUSH.duration = VISUAL_PUSH.reach + VISUAL_PUSH.stroke + VISUAL_PUSH.recover;
VISUAL_PUSH.minPlay = 0.10;      // 連續快踩時，一次伸出＋收回最短約 0.10 秒
VISUAL_PUSH.chain = 0.03;        // 從目前姿勢收回坐姿的時間（秒）
VISUAL_PUSH.intervalReset = 1.0; // 距上次踩踏超過這麼久，就當作單次踩踏

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (t) => t * t * (3 - 2 * t);

function newFoot() {
  return {
    active: false, vt: 0, scale: 1,
    chaining: false, chainT: 0, chainFrom: null, chainLean0: 0,
    prev: -1, inited: false, sinceKick: 99,
    lastOut: null, leanRest: 0,
  };
}

export function newPushVis() {
  return { L: newFoot(), R: newFoot() };
}

function stepFoot(f, sim, dt) {
  f.sinceKick += dt;
  // 偵測新的一次踩地：閒置(-1)變成進行中，或計時器倒退（網路內插跨入新的一次踩地）
  let started = false;
  if (!f.inited) {
    f.inited = true;
    started = sim >= 0;
  } else if (sim >= 0 && (f.prev < 0 || sim < f.prev - 1e-6)) {
    started = true;
  }
  f.prev = sim;

  if (started) {
    const interval = f.sinceKick;
    f.sinceKick = 0;
    const busy = f.active || f.chaining;
    // 這次可用的時間：下一次最早會在 interval 後出現，所以用上一次的間隔估計
    let play = interval >= VISUAL_PUSH.intervalReset ? VISUAL_PUSH.duration : interval;
    if (busy) play -= VISUAL_PUSH.chain; // 先收回，剩下的時間用來出腳
    play = clamp(play, VISUAL_PUSH.minPlay, VISUAL_PUSH.duration);
    f.scale = play / VISUAL_PUSH.duration;
    if (busy && f.lastOut) {
      f.chaining = true;
      f.chainT = 0;
      f.chainFrom = { ...f.lastOut };
      f.chainLean0 = leanAmount(f);
      f.active = false;
    } else {
      f.chaining = false;
      f.active = true;
      f.vt = 0;
    }
  }

  if (f.chaining) {
    f.chainT += dt;
    if (f.chainT >= VISUAL_PUSH.chain) {
      f.chaining = false;
      f.active = true;
      f.vt = f.chainT - VISUAL_PUSH.chain; // 收回完成後立刻從坐姿開始伸出
    }
  } else if (f.active) {
    f.vt += dt;
    if (f.vt >= VISUAL_PUSH.duration * f.scale) f.active = false;
  }
  stepLean(f, dt);
}

export function updatePushVis(vis, r, dt) {
  const d = Math.max(0, Math.min(dt, 0.1));
  stepFoot(vis.L, r.pushL ?? -1, d);
  stepFoot(vis.R, r.pushR ?? -1, d);
  return vis;
}

// 給 footPose 用的描述：
//   { idle: true }       沒有出腳
//   { t }                播放中，t 為換算回標準 0.42 秒時間軸的時間
//   { chain: k, from }   收回銜接中，k 為 0..1 進度，from 為起點的姿勢權重
export function footAnim(f) {
  if (f.chaining) return { chain: clamp(f.chainT / VISUAL_PUSH.chain, 0, 1), from: f.chainFrom || {} };
  if (f.active) return { t: f.vt / f.scale };
  return { idle: true };
}

export function rememberOut(f, weights, side) {
  const o = {};
  for (const k in weights) if (k.startsWith(side + '_')) o[k] = weights[k];
  f.lastOut = o;
}

// 身體前傾量 0..1：每一次踩踏立刻起伏一次。
export function leanAmount(f) {
  if (f.chaining) {
    const k = smooth(clamp(f.chainT / VISUAL_PUSH.chain, 0, 1));
    return f.chainLean0 * (1 - k);
  }
  if (f.active) return Math.sin(Math.PI * clamp(f.vt / (VISUAL_PUSH.duration * f.scale), 0, 1));
  return f.leanRest;
}

function stepLean(f, dt) {
  if (f.active || f.chaining) { f.leanRest = leanAmount(f); return; }
  f.leanRest += (0 - f.leanRest) * (1 - Math.exp(-dt / 0.05));
  if (f.leanRest < 0.002) f.leanRest = 0;
}
