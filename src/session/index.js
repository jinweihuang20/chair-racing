import { LocalSession } from './LocalSession.js';

// 之後可依參數回傳 NetworkSession
export function createSession(config, opts = {}) {
  if (opts.mode && opts.mode !== 'local') throw new Error('尚未支援的連線模式：' + opts.mode);
  return new LocalSession(config, opts);
}
