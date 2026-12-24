// 預覽音檔的後製（對應 chair-racing-sfx/webaudio/post.py）：
// 1) 去除頭尾靜音（rolling_loop 除外，保留完整 3 秒無縫循環）並做極短淡入／淡出
// 2) 以近似響度正規化到 -18 dB，峰值上限 -1 dBFS
// 讓遊戲內即時算出的聲音與使用者聽過的 11 段預覽一致。

function frames(x, ms, sr) {
  const hop = Math.floor(ms / 1000 * sr);
  const n = Math.ceil(x.length / hop);
  const fr = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    let s = 0, c = 0;
    for (let i = k * hop; i < Math.min(x.length, (k + 1) * hop); i++) { s += x[i] * x[i]; c++; }
    fr[k] = c ? Math.sqrt(s / c) : 0;
  }
  return { hop, fr };
}

function trim(x, sr) {
  const { hop, fr } = frames(x, 2, sr);
  let mx = 0;
  for (const v of fr) if (v > mx) mx = v;
  const thr = mx * Math.pow(10, -60 / 20);
  let first = -1, last = -1;
  for (let i = 0; i < fr.length; i++) if (fr[i] > thr) { if (first < 0) first = i; last = i; }
  if (first < 0) return x.slice();
  const s = Math.max(0, first * hop - Math.floor(0.003 * sr));
  const e = Math.min(x.length, (last + 1) * hop + Math.floor(0.02 * sr));
  const y = x.slice(s, e);
  const fi = Math.floor(0.002 * sr), fo = Math.floor(0.015 * sr);
  for (let i = 0; i < fi && i < y.length; i++) y[i] *= i / (fi - 1);
  for (let i = 0; i < fo && i < y.length; i++) y[y.length - 1 - i] *= i / (fo - 1);
  return y;
}

function loudness(y, sr) {
  const { fr } = frames(y, 20, sr);
  let mx = 0;
  for (const v of fr) if (v > mx) mx = v;
  const thr = mx * Math.pow(10, -30 / 20);
  let s = 0, c = 0;
  for (const v of fr) if (v >= thr) { s += v * v; c++; }
  return 20 * Math.log10(Math.sqrt(s / Math.max(1, c)) + 1e-12);
}

const TARGET_DB = -18.0;
const CEIL = Math.pow(10, -1.0 / 20);

// 回傳後製後的 Float32Array（單聲道）
export function postProcessSfx(name, raw, sr) {
  const y = name === 'rolling_loop' ? Float32Array.from(raw) : trim(raw, sr);
  const L = loudness(y, sr);
  let gain = Math.pow(10, (TARGET_DB - L) / 20);
  let peak = 0;
  for (const v of y) peak = Math.max(peak, Math.abs(v));
  peak *= gain;
  if (peak > CEIL) gain *= CEIL / peak;
  for (let i = 0; i < y.length; i++) y[i] *= gain;
  return y;
}
