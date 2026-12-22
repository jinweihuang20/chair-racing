// 可序列化的輸入格式：每個欄位都是數字，方便之後透過網路傳送。
// steer: -1（左）.. 1（右）；throttle/brake: 0..1；drift: 0 或 1

export function emptyInput() {
  return { steer: 0, throttle: 0, brake: 0, drift: 0 };
}

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function sanitizeInput(inp) {
  if (!inp) return emptyInput();
  return {
    steer: clamp(+inp.steer || 0, -1, 1),
    throttle: clamp(+inp.throttle || 0, 0, 1),
    brake: clamp(+inp.brake || 0, 0, 1),
    drift: inp.drift ? 1 : 0,
  };
}

// 量化成小整數，便於網路封包
export function encodeInput(inp) {
  const s = sanitizeInput(inp);
  return [Math.round(s.steer * 127), Math.round(s.throttle * 255), Math.round(s.brake * 255), s.drift];
}
export function decodeInput(arr) {
  return sanitizeInput({ steer: arr[0] / 127, throttle: arr[1] / 255, brake: arr[2] / 255, drift: arr[3] });
}
