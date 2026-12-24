// 依模擬中的踩地狀態，算出騎士腿部形態鍵的權重（純視覺，不影響模擬）。
// 動畫時間來自 pushVisual.js 的視覺時間，不再跟著模擬的短分段（約 0.083 秒）。
import { VISUAL_PUSH } from './pushVisual.js';

const smooth = (t) => t * t * (3 - 2 * t);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function add(out, side, pose, w) {
  if (!pose || w <= 0) return;
  const k = side + '_' + pose;
  out[k] = (out[k] || 0) + w;
}

// 在一段姿勢序列中內插：seq = [[時間, 姿勢名或 null(=坐姿)], ...]
function sample(seq, t, out, side) {
  let i = 0;
  while (i < seq.length - 2 && t > seq[i + 1][0]) i++;
  const t0 = seq[i][0], a = seq[i][1], t1 = seq[i + 1][0], b = seq[i + 1][1];
  const k = smooth(clamp((t - t0) / Math.max(1e-6, t1 - t0), 0, 1));
  add(out, side, a, 1 - k);
  add(out, side, b, k);
}

// t：這一腳的視覺動畫時間（秒），< 0 表示沒有出腳
export function footWeights(side, t, speed, brake, out) {
  if (t < 0) {
    if (brake > 0) { add(out, side, 'brake', 1); return; }
    const coast = clamp((speed - 1.5) / 6, 0, 1);
    add(out, side, 'coast', coast);
    return;
  }
  const { reach, stroke, duration } = VISUAL_PUSH;
  const rec = duration - reach - stroke;
  const seq = [
    [0, null],
    [reach * 0.5, 'lift'],
    [reach, 'plant'],
    [reach + stroke * 0.5, 'stroke'],
    [reach + stroke, 'end'],
    [reach + stroke + rec * 0.45, 'back'],
    [duration, null],
  ];
  sample(seq, Math.min(t, duration), out, side);
}

// vis：updatePushVis 更新後的左右腳視覺狀態
export function legPoseFor(r, vis) {
  const speed = Math.hypot(r.vx, r.vz);
  const brake = r.input ? r.input.brake || 0 : 0;
  const out = {};
  footWeights('L', vis ? vis.L.vt : -1, speed, brake, out);
  footWeights('R', vis ? vis.R.vt : -1, speed, brake, out);
  return out;
}
