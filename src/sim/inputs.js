// 可序列化的輸入格式：每個欄位都是數字，方便之後透過網路傳送。
// steer: -1（左）.. 1（右）
// leftFoot / rightFoot: 0 或 1（按住）。模擬只在「按下的瞬間」觸發一次踩地，
//   一直按住不會持續加速，必須放開再按（左右腳交替踩最有效率）。
// brake: 0..1（雙腳踩住地面煞車；靜止時慢慢倒退）
// drift: 0 或 1

export const INPUT_VERSION = 2;

export function emptyInput() {
  return { steer: 0, leftFoot: 0, rightFoot: 0, brake: 0, drift: 0 };
}

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function sanitizeInput(inp) {
  if (!inp) return emptyInput();
  // 舊版輸入（throttle）不再支援：沒有腳的輸入就不會前進
  return {
    steer: clamp(+inp.steer || 0, -1, 1),
    leftFoot: inp.leftFoot ? 1 : 0,
    rightFoot: inp.rightFoot ? 1 : 0,
    brake: clamp(+inp.brake || 0, 0, 1),
    drift: inp.drift ? 1 : 0,
  };
}

// 量化成小整數，便於網路封包：[steer*127, flags, brake*255]
// flags bit0 = leftFoot, bit1 = rightFoot, bit2 = drift
export function encodeInput(inp) {
  const s = sanitizeInput(inp);
  return [Math.round(s.steer * 127), s.leftFoot | (s.rightFoot << 1) | (s.drift << 2), Math.round(s.brake * 255)];
}
export function decodeInput(arr) {
  const f = arr[1] | 0;
  return sanitizeInput({ steer: arr[0] / 127, leftFoot: f & 1, rightFoot: (f >> 1) & 1, drift: (f >> 2) & 1, brake: arr[2] / 255 });
}
