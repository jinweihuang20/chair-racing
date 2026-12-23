// 共用的遊戲 ID 驗證與正規化（客戶端與伺服器共用同一套規則）

export const PLAYER_ID_MIN = 2;
export const PLAYER_ID_MAX = 12;

// 允許：中文（漢字）、注音、平/片假名、英文字母、數字、底線、連字號、點、以及單一空格
const ALLOWED_RE = /^[\p{Script=Han}\p{Script=Bopomofo}\p{Script=Hiragana}\p{Script=Katakana}A-Za-z0-9_. -]+$/u;
const HAS_WORD_CHAR_RE = /[\p{Script=Han}\p{Script=Bopomofo}\p{Script=Hiragana}\p{Script=Katakana}A-Za-z0-9]/u;
const CONTROL_OR_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/u;

export function normalizePlayerId(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(CONTROL_OR_BIDI_RE, '')
    .trim()
    .replace(/\s+/g, ' ');
}

export function playerIdKey(name) {
  return normalizePlayerId(name).toLowerCase();
}

export function validatePlayerId(raw) {
  if (typeof raw !== 'string') {
    return { ok: false, error: '請輸入遊戲 ID' };
  }
  if (CONTROL_OR_BIDI_RE.test(raw)) {
    return { ok: false, error: '遊戲 ID 不可包含控制字元或不可見字元' };
  }
  const value = normalizePlayerId(raw);
  const len = [...value].length;
  if (len === 0) {
    return { ok: false, error: '請先輸入遊戲 ID' };
  }
  if (len < PLAYER_ID_MIN) {
    return { ok: false, error: `遊戲 ID 至少需要 ${PLAYER_ID_MIN} 個字元` };
  }
  if (len > PLAYER_ID_MAX) {
    return { ok: false, error: `遊戲 ID 最多 ${PLAYER_ID_MAX} 個字元` };
  }
  if (!ALLOWED_RE.test(value)) {
    return { ok: false, error: '僅限中文、英文、數字、空白及 _ - .' };
  }
  if (!HAS_WORD_CHAR_RE.test(value)) {
    return { ok: false, error: '遊戲 ID 至少需包含一個中文、英文或數字' };
  }
  return { ok: true, value };
}

const SUGGEST_ADJ = ['暴衝', '甩尾', '神腳', '疾風', '飛毛腿', '黃金', '夜班', '爆肝', '極速', '辦公室'];
const SUGGEST_NOUN = ['椅王', '滑輪', '車神', '阿飛', '小霸王', '總監', '騎士', '選手', '店長', '工程師'];

export function suggestPlayerId() {
  const a = SUGGEST_ADJ[Math.floor(Math.random() * SUGGEST_ADJ.length)];
  const b = SUGGEST_NOUN[Math.floor(Math.random() * SUGGEST_NOUN.length)];
  const n = Math.floor(Math.random() * 90) + 10;
  const candidate = `${a}${b}`;
  return [...candidate].length <= PLAYER_ID_MAX ? candidate : `${b}${n}`;
}
