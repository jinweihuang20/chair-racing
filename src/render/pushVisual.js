// 出腳動畫的視覺時間（純視覺，不影響模擬）。
// 模擬把同一隻腳再次踩地的間隔縮短到 0.1 秒後，一次踩地在模擬中只有約 0.083 秒。
// 若動畫直接跟著模擬計時器走，出腳會快到看不清楚，連續踩時也會一直從頭重置而抖動。
// 這裡讓每隻腳的動畫用自己的視覺時間播放，長度接近縮短間隔前的約 0.42 秒
// （伸出 0.10、蹬地 0.17、收回 0.15 秒）。
// 動畫還沒播完又踩了同一隻腳時，不從頭重置，只記下一筆「待播」；這次動畫完整播完、
// 腳回到坐姿後，才接著播下一次出腳。左右腳各自獨立。

export const VISUAL_PUSH = {
  reach: 0.10,    // 伸出腳（秒）
  stroke: 0.17,   // 踩地往後蹬（秒）
  recover: 0.15,  // 收回腳（秒）
};
VISUAL_PUSH.duration = VISUAL_PUSH.reach + VISUAL_PUSH.stroke + VISUAL_PUSH.recover;

function newFoot() {
  return { vt: -1, pending: false, prev: -1, inited: false };
}

export function newPushVis() {
  return { L: newFoot(), R: newFoot() };
}

function stepFoot(f, sim, dt) {
  const D = VISUAL_PUSH.duration;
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
    if (f.vt < 0) f.vt = 0;
    else f.pending = true; // 上一次動畫還沒播完：排隊，不重置
  }

  if (f.vt >= 0) {
    f.vt += dt;
    if (f.vt >= D) {
      if (f.pending) {
        // 動畫結尾與開頭都是坐姿，接續下一次不會跳動
        f.vt = Math.min(f.vt - D, D * 0.5);
        f.pending = false;
      } else {
        f.vt = -1;
      }
    }
  }
}

export function updatePushVis(vis, r, dt) {
  const d = Math.max(0, Math.min(dt, 0.1));
  stepFoot(vis.L, r.pushL ?? -1, d);
  stepFoot(vis.R, r.pushR ?? -1, d);
  return vis;
}

// 身體前傾量 0..1：跟隨視覺動畫時間，一個週期內平順起伏一次
export function leanAmount(vt) {
  if (!(vt >= 0)) return 0;
  return Math.sin(Math.PI * Math.min(1, vt / VISUAL_PUSH.duration));
}
