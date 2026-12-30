import { validatePlayerId } from '../sim/playerId.js';

// 「玩家」是未取名時的顯示名稱；「未設定」是主選單上的提示文字
const DEFAULT_NAMES = new Set(['玩家', '未設定']);

export function validateChosenPlayerName(raw) {
  const v = validatePlayerId(raw);
  if (v.ok && DEFAULT_NAMES.has(v.value)) {
    return { ok: false, error: '不能使用「' + v.value + '」，請取一個自己的遊戲 ID' };
  }
  return v;
}
