// 依出腳動畫的視覺狀態，算出騎士腿部形態鍵的權重（純視覺，不影響模擬）。
// 動畫時間來自 pushVisual.js 的視覺時間，不再跟著模擬的短分段（約 0.083 秒）。
import { VISUAL_PUSH, footAnim, rememberOut } from './pushVisual.js';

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

function kickSeq() {
  const { reach, stroke, duration } = VISUAL_PUSH;
  const rec = duration - reach - stroke;
  return [
    [0, null],
    [reach * 0.5, 'lift'],
    [reach, 'plant'],
    [reach + stroke * 0.5, 'stroke'],
    [reach + stroke, 'end'],
    [reach + stroke + rec * 0.45, 'back'],
    [duration, null],
  ];
}

function idleWeights(side, speed, brake, out) {
  if (brake > 0) { add(out, side, 'brake', 1); return; }
  const coast = clamp((speed - 1.5) / 6, 0, 1);
  add(out, side, 'coast', coast);
}

// anim：footAnim() 的結果
export function footWeights(side, anim, speed, brake, out) {
  if (anim.idle) { idleWeights(side, speed, brake, out); return; }
  if (anim.chain !== undefined) {
    // 銜接：從目前姿勢平順收回坐姿（坐姿／滑行姿勢）
    const k = smooth(anim.chain);
    const from = anim.from || {};
    for (const key in from) if (key.startsWith(side + '_')) out[key] = (out[key] || 0) + from[key] * (1 - k);
    const idle = {};
    idleWeights(side, speed, brake, idle);
    for (const key in idle) out[key] = (out[key] || 0) + idle[key] * k;
    return;
  }
  sample(kickSeq(), Math.min(anim.t, VISUAL_PUSH.duration), out, side);
}

// vis：updatePushVis 更新後的左右腳視覺狀態
export function legPoseFor(r, vis) {
  const speed = Math.hypot(r.vx, r.vz);
  const brake = r.input ? (r.input.brake || (r.input.reverse ? 1 : 0)) : 0;
  const out = {};
  if (!vis) {
    idleWeights('L', speed, brake, out);
    idleWeights('R', speed, brake, out);
    return out;
  }
  footWeights('L', footAnim(vis.L), speed, brake, out);
  footWeights('R', footAnim(vis.R), speed, brake, out);
  rememberOut(vis.L, out, 'L');
  rememberOut(vis.R, out, 'R');
  return out;
}
