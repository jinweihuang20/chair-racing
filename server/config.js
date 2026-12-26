// 伺服器設定（可用環境變數覆寫）
export const PORT = Number(process.env.PORT || 8787);
export const HOST = process.env.HOST || '0.0.0.0';

const defaultOrigins = [
  'https://jinweihuang20.github.io',
  'https://chair-racing.gwtech.org',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
  'http://127.0.0.1:4173',
  'http://localhost:8787',
  'http://127.0.0.1:8787',
];

export const ALLOWED_ORIGINS = process.env.CORS_ORIGINS
  ? process.env.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean)
  : defaultOrigins;

export function isOriginAllowed(origin) {
  // 非瀏覽器客戶端（測試腳本、curl）不會帶 Origin 標頭
  if (!origin) return true;
  if (ALLOWED_ORIGINS.includes('*')) return true;
  if (ALLOWED_ORIGINS.includes(origin)) return true;
  // 允許 localhost / 127.0.0.1 任意 dev port
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return true;
  return false;
}

export const PROTOCOL_VERSION = 1;
export const SERVER_VERSION = '0.1.4-beta';
// 伺服器能力宣告（新版客戶端用來判斷聊天是否可用；舊版客戶端會忽略）
export const SERVER_FEATURES = ['chat', 'records', 'ghost'];

export const TICK_RATE = 60;
export const SNAPSHOT_EVERY_TICKS = 3; // 20 Hz
export const HEARTBEAT_MS = 10000;
export const HEARTBEAT_TIMEOUT_MS = 32000;
export const RECONNECT_GRACE_MS = 60000;
export const ROOM_IDLE_TTL_MS = 10 * 60 * 1000;
export const MAX_ROOMS = 200;
export const DEFAULT_MAX_PLAYERS = 6;
export const MIN_MAX_PLAYERS = 2;
export const MAX_MAX_PLAYERS = 8;
export const ALLOWED_LAPS = [2, 3, 5];
export const ROOM_NAME_MAX = 18;
export const FINISH_GRACE_SEC = 15;

// 房間聊天
export const CHAT_TEXT_MAX = 80;          // 每則最多字數（以 Unicode 字元計）
export const CHAT_HISTORY_MAX = 50;       // 房間保留最近訊息數（含系統通知）
export const CHAT_MIN_INTERVAL_MS = 700;  // 同一玩家兩則訊息最短間隔
export const CHAT_BURST_MAX = 5;          // 同一玩家在 burst 視窗內最多訊息數
export const CHAT_BURST_WINDOW_MS = 5000;
