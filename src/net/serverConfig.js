// 多人連線伺服器位址設定（預設指向 https://chair-racing.gwtech.org）
export const DEFAULT_SERVER_URL = 'https://chair-racing.gwtech.org';
const SERVER_OVERRIDE_KEY = 'chair-racing:serverUrl:v1';

export function normalizeServerUrl(raw) {
  if (typeof raw !== 'string') return '';
  let s = raw.trim().replace(/\/+$/, '');
  if (!s) return '';
  if (!/^https?:\/\//i.test(s) && !/^wss?:\/\//i.test(s)) {
    // 本機開發網址預設 http，其餘預設 https
    s = /^(localhost|127\.0\.0\.1|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(s)
      ? `http://${s}`
      : `https://${s}`;
  }
  s = s.replace(/^ws:\/\//i, 'http://').replace(/^wss:\/\//i, 'https://');
  s = s.replace(/\/ws$/i, '');
  return s;
}

export function getServerUrl() {
  try {
    const params = new URLSearchParams(location.search);
    const q = params.get('server');
    if (q) {
      const norm = normalizeServerUrl(q);
      if (norm) return norm;
    }
    const saved = localStorage.getItem(SERVER_OVERRIDE_KEY);
    if (saved) {
      const norm = normalizeServerUrl(saved);
      if (norm) return norm;
    }
  } catch { /* ignore */ }
  return DEFAULT_SERVER_URL;
}

export function setServerUrlOverride(raw) {
  try {
    const norm = normalizeServerUrl(raw);
    if (!norm || norm === DEFAULT_SERVER_URL) {
      localStorage.removeItem(SERVER_OVERRIDE_KEY);
      return DEFAULT_SERVER_URL;
    }
    localStorage.setItem(SERVER_OVERRIDE_KEY, norm);
    return norm;
  } catch {
    return DEFAULT_SERVER_URL;
  }
}

export function toWsUrl(httpUrl) {
  const norm = normalizeServerUrl(httpUrl || getServerUrl());
  return norm.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:') + '/ws';
}

export function toHealthUrl(httpUrl) {
  const norm = normalizeServerUrl(httpUrl || getServerUrl());
  return norm + '/health';
}
