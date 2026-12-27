// 可序列化的輸入格式：每個欄位都是數字，方便之後透過網路傳送。
// leftFoot / rightFoot: 0 或 1（按住）。模擬只在「按下的瞬間」觸發一次踩地，
//   一直按住不會持續加速，必須放開再按（左右腳交替踩最有效率）。
//   方向也由雙腳決定：踩左腳往玩家左邊轉、踩右腳往玩家右邊轉（照玩家直覺，
//   不因騎士面向後方而左右相反）。左右交替、節奏平均就大致直走。
// brake: 0..1（雙腳踩住地面煞車；靜止時慢慢倒退）
// drift: 0 或 1
// nitro: 0 或 1（氮氣；模擬只在按下的瞬間使用一瓶）
// reverse: 0 或 1（倒車：前進中先煞車，停下後沿椅背反方向慢慢倒退；按住期間阿殘不自動推進）
// reset: 0 或 1（手動復位；模擬只在按下的瞬間觸發一次帶懲罰的復位，一直按住不會重複）

export const INPUT_VERSION = 3;

export function emptyInput() {
  return { leftFoot: 0, rightFoot: 0, brake: 0, drift: 0, nitro: 0, reverse: 0, reset: 0 };
}

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function sanitizeInput(inp) {
  if (!inp) return emptyInput();
  // 舊版輸入（throttle、steer 方向鍵）不再支援：方向只由左右腳決定
  return {
    leftFoot: inp.leftFoot ? 1 : 0,
    rightFoot: inp.rightFoot ? 1 : 0,
    brake: clamp(+inp.brake || 0, 0, 1),
    drift: inp.drift ? 1 : 0,
    nitro: inp.nitro ? 1 : 0,
    reverse: inp.reverse ? 1 : 0,
    reset: inp.reset ? 1 : 0,
  };
}

// 量化成小整數，便於網路封包：[flags, brake*255]
// flags bit0 = leftFoot, bit1 = rightFoot, bit2 = drift, bit3 = nitro, bit4 = reverse, bit5 = reset
export function encodeInput(inp) {
  const s = sanitizeInput(inp);
  return [s.leftFoot | (s.rightFoot << 1) | (s.drift << 2) | (s.nitro << 3) | (s.reverse << 4) | (s.reset << 5), Math.round(s.brake * 255)];
}
export function decodeInput(arr) {
  const f = arr[0] | 0;
  return sanitizeInput({ leftFoot: f & 1, rightFoot: (f >> 1) & 1, drift: (f >> 2) & 1, nitro: (f >> 3) & 1, reverse: (f >> 4) & 1, reset: (f >> 5) & 1, brake: arr[1] / 255 });
}
