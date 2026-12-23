// 椅子賽車 WebSocket 多人連線客戶端
import { getServerUrl, toWsUrl, toHealthUrl } from './serverConfig.js';

const SESSION_KEY = 'chair-racing:mp-session:v1';

export class MultiplayerClient {
  constructor() {
    this.ws = null;
    this.serverUrl = getServerUrl();
    this.status = 'disconnected'; // disconnected | connecting | connected | error
    this.listeners = new Map();
    this.pingTimer = null;
    this.lastPingSent = 0;
    this.rttMs = 0;
    this.roomCode = null;
    this.playerId = null;
    this.token = null;
    this.intentionalClose = false;
    this.connectPromise = null;
  }

  on(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
    return () => this.listeners.get(type)?.delete(fn);
  }

  emit(type, payload) {
    const set = this.listeners.get(type);
    if (!set) return;
    for (const fn of set) {
      try { fn(payload); } catch (e) { console.error('[MP listener]', type, e); }
    }
  }

  setServerUrl(url) {
    this.serverUrl = url;
    if (this.ws) this.disconnect();
  }

  getSavedSession() {
    try {
      const raw = sessionStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      const d = JSON.parse(raw);
      if (!d || !d.code || !d.playerId || !d.token) return null;
      if (d.serverUrl && d.serverUrl !== this.serverUrl) return null;
      if (Date.now() - (d.savedAt || 0) > 10 * 60 * 1000) return null;
      return d;
    } catch { return null; }
  }

  saveSession(code, playerId, token) {
    this.roomCode = code;
    this.playerId = playerId;
    this.token = token;
    try {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify({
        code, playerId, token, serverUrl: this.serverUrl, savedAt: Date.now(),
      }));
    } catch { /* ignore */ }
  }

  clearSession() {
    this.roomCode = null;
    this.playerId = null;
    this.token = null;
    try { sessionStorage.removeItem(SESSION_KEY); } catch { /* ignore */ }
  }

  async checkHealth(timeoutMs = 4500) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(toHealthUrl(this.serverUrl), { signal: ctrl.signal, cache: 'no-store' });
      if (!res.ok) return { ok: false, error: `伺服器回應異常（HTTP ${res.status}）` };
      const data = await res.json();
      return { ok: !!data?.ok, data };
    } catch (e) {
      const isAbort = e && e.name === 'AbortError';
      return {
        ok: false,
        error: isAbort
          ? '連線逾時：伺服器目前無回應'
          : '無法連線到多人伺服器（可能尚未啟動或網路異常）',
      };
    } finally {
      clearTimeout(timer);
    }
  }

  connect(timeoutMs = 6500) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      return Promise.resolve();
    }
    if (this.connectPromise) return this.connectPromise;

    this.intentionalClose = false;
    this.status = 'connecting';
    this.emit('status', { status: this.status });

    this.connectPromise = new Promise((resolve, reject) => {
      let settled = false;
      const wsUrl = toWsUrl(this.serverUrl);
      let ws;
      try {
        ws = new WebSocket(wsUrl);
      } catch (e) {
        this.status = 'error';
        this.connectPromise = null;
        this.emit('status', { status: this.status, error: '伺服器位址格式不正確' });
        reject(new Error('伺服器位址格式不正確'));
        return;
      }
      this.ws = ws;

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        this.connectPromise = null;
        try { ws.close(); } catch { /* ignore */ }
        this.status = 'error';
        const msg = `無法連線至多人伺服器（${this.serverUrl}），請稍後再試或改玩本地遊玩`;
        this.emit('status', { status: this.status, error: msg });
        reject(new Error(msg));
      }, timeoutMs);

      ws.onopen = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.connectPromise = null;
        this.status = 'connected';
        this.emit('status', { status: this.status });
        this.startPing();
        resolve();
      };

      ws.onmessage = (ev) => {
        let msg;
        try { msg = JSON.parse(ev.data); }
        catch { return; }
        if (!msg || typeof msg.type !== 'string') return;

        if (msg.type === 'pong') {
          if (typeof msg.t === 'number') {
            this.rttMs = Math.max(0, Math.round(performance.now() - msg.t));
            this.emit('ping', this.rttMs);
          }
          return;
        }
        if (msg.type === 'room_joined') {
          this.saveSession(msg.code, msg.playerId, msg.token);
        } else if (msg.type === 'left_room') {
          this.clearSession();
        }
        this.emit(msg.type, msg);
        this.emit('message', msg);
      };

      ws.onerror = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          this.connectPromise = null;
          this.status = 'error';
          const msg = `無法連線至多人伺服器（${this.serverUrl}），伺服器可能尚未上線`;
          this.emit('status', { status: this.status, error: msg });
          reject(new Error(msg));
        }
      };

      ws.onclose = (ev) => {
        this.stopPing();
        if (this.ws === ws) this.ws = null;
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          this.connectPromise = null;
          const msg = '連線已關閉，請稍後重試';
          this.status = 'error';
          this.emit('status', { status: this.status, error: msg });
          reject(new Error(msg));
          return;
        }
        this.status = 'disconnected';
        this.emit('close', { code: ev.code, reason: ev.reason, intentional: this.intentionalClose });
        this.emit('status', { status: this.status });
      };
    });

    return this.connectPromise;
  }

  disconnect() {
    this.intentionalClose = true;
    this.stopPing();
    if (this.ws) {
      try { this.ws.close(1000, 'client disconnect'); } catch { /* ignore */ }
      this.ws = null;
    }
    this.connectPromise = null;
    this.status = 'disconnected';
    this.emit('status', { status: this.status });
  }

  startPing() {
    this.stopPing();
    const sendPing = () => {
      this.lastPingSent = performance.now();
      this.send({ type: 'ping', t: this.lastPingSent, rtt: this.rttMs });
    };
    sendPing();
    this.pingTimer = setInterval(sendPing, 3500);
  }

  stopPing() {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  send(obj) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    try {
      this.ws.send(JSON.stringify(obj));
      return true;
    } catch { return false; }
  }

  requestRoomList() { return this.send({ type: 'list_rooms' }); }
  createRoom(opts) { return this.send({ type: 'create_room', ...opts }); }
  joinRoom(code, name, custom) { return this.send({ type: 'join_room', code, name, custom }); }
  quickJoin(opts) { return this.send({ type: 'quick_join', ...opts }); }
  reconnect(code, playerId, token) { return this.send({ type: 'reconnect', code, playerId, token }); }
  leaveRoom() {
    this.clearSession();
    return this.send({ type: 'leave_room' });
  }
  setReady(ready) { return this.send({ type: 'set_ready', ready }); }
  updateProfile(patch) { return this.send({ type: 'update_profile', ...patch }); }
  updateSettings(settings) { return this.send({ type: 'update_settings', settings }); }
  startRace() { return this.send({ type: 'start_race' }); }
  rematch() { return this.send({ type: 'rematch' }); }
  returnLobby() { return this.send({ type: 'return_lobby' }); }
  sendInput(seq, input, inputs = null) {
    const payload = { type: 'input', seq, input };
    if (Array.isArray(inputs) && inputs.length) payload.inputs = inputs;
    return this.send(payload);
  }
}
