import { LocalSession } from './LocalSession.js';
import { NetworkSession } from './NetworkSession.js';

export function createSession(config, opts = {}) {
  if (opts.mode === 'network') {
    return new NetworkSession(config, opts);
  }
  if (opts.mode && opts.mode !== 'local') throw new Error('尚未支援的連線模式：' + opts.mode);
  return new LocalSession(config, opts);
}

export { LocalSession, NetworkSession };
