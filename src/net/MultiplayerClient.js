// 椅子賽車 WebSocket 多人連線客戶端（含自動重連、退避重試、網路恢復與前景喚醒偵測）
import { getServerUrl, toWsUrl, toHealthUrl } from './serverConfig.js';

const SESSION_KEY = 'chair-racing:mp-session:v1';
const RECONNECT_BACKOFF_MS = [600, 1200, 2400, 4000, 6000, 8000, 10000];
const MAX_RECONNECT_ATTEMPTS = 10; // 約涵蓋 60s+ 重試視窗，對齊伺服器 60s 保留時間
const RECONNECT_REPLY_TIMEOUT_MS = 5000;
const VISIBILITY_PING_TIMEOUT_MS = 4000;

function withJitter(ms) {
  const factor = 0.85 + Math.random() * 0.3;
  return Math.round(ms * factor);
}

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

    // 自動重連狀態機
    this.autoReconnectEnabled = false;
    this.reconnectSession = null;     // { code, playerId, token }
    this.reconnectState = 'idle';     // idle | reconnecting | failed
    this.reconnectAttempt = 0;
    this.maxReconnectAttempts = MAX_RECONNECT_ATTEMPTS;
    this.reconnectTimer = null;
    this.reconnectInFlight = false;
    this.reconnectError = '';
    this.reconnectFatal = false;
    this.reconnectReplaced = false;
    this.reconnectWaitCleanup = null;
    this.visibilityPingTimer = null;
    this.isStartupResume = false;

    this.bindBrowserEvents();
  }

  bindBrowserEvents() {
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      this._onOnline = () => {
        if (!this.autoReconnectEnabled || !this.reconnectSession) return;
        if (this.intentionalClose || this.reconnectReplaced) return;
        if (this.status === 'connected') return;
        if (this.reconnectState === 'failed' && this.reconnectFatal) return;
        // 網路恢復時立即重試（若先前因斷網超過上限而失敗，重設次數再試）
        this.startAutoReconnect(this.reconnectSession, {
          immediate: true,
          resetAttempts: this.reconnectState === 'failed',
        });
      };
      window.addEventListener('online', this._onOnline);
    }

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      this._onVisibility = () => {
        if (document.visibilityState !== 'visible') return;
        if (this.intentionalClose) return;
        if (!this.autoReconnectEnabled || !this.reconnectSession) return;
        if (this.reconnectReplaced) return;

        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
          // 手機切回前景時 OS 可能已悄悄切斷 TCP，立刻發 ping 並設短逾時偵測假連線
          this.sendPingNow(true);
        } else if (this.status !== 'connected') {
          if (this.reconnectState === 'failed' && this.reconnectFatal) return;
          this.startAutoReconnect(this.reconnectSession, {
            immediate: true,
            resetAttempts: this.reconnectState === 'failed',
          });
        }
      };
      document.addEventListener('visibilitychange', this._onVisibility);
    }
  }

  dispose() {
    this.cancelAutoReconnect({ clearError: true });
    this.clearVisibilityPingWatch();
    if (this._onOnline && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('online', this._onOnline);
      this._onOnline = null;
    }
    if (this._onVisibility && typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', this._onVisibility);
      this._onVisibility = null;
    }
    this.disconnect();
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

  emitReconnectState(extra = {}) {
    this.emit('reconnect_state', {
      state: this.reconnectState,
      attempt: this.reconnectAttempt,
      maxAttempts: this.maxReconnectAttempts,
      message: this.reconnectError,
      fatal: this.reconnectFatal,
      replaced: this.reconnectReplaced,
      session: this.reconnectSession,
      startup: this.isStartupResume,
      ...extra,
    });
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
    this.reconnectSession = { code, playerId, token };
    try {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify({
        code, playerId, token, serverUrl: this.serverUrl, savedAt: Date.now(),
      }));
    } catch { /* ignore */ }
  }

  touchSession() {
    if (!this.roomCode || !this.playerId || !this.token) return;
    this.saveSession(this.roomCode, this.playerId, this.token);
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
          this.clearVisibilityPingWatch();
          if (typeof msg.t === 'number') {
            this.rttMs = Math.max(0, Math.round(performance.now() - msg.t));
            this.emit('ping', this.rttMs);
          }
          return;
        }
        if (msg.type === 'room_joined') {
          this.saveSession(msg.code, msg.playerId, msg.token);
          this.autoReconnectEnabled = true;
          this.reconnectReplaced = false;
          this.reconnectFatal = false;
          this.reconnectError = '';
          this.isStartupResume = false;
          if (this.reconnectState !== 'idle' || this.reconnectTimer || this.reconnectInFlight) {
            this.cancelAutoReconnect({ clearError: true, recovered: true });
          }
        } else if (msg.type === 'race_start' || msg.type === 'race_end' || msg.type === 'returned_to_lobby') {
          this.touchSession();
        } else if (msg.type === 'left_room') {
          this.autoReconnectEnabled = false;
          this.reconnectSession = null;
          this.isStartupResume = false;
          this.cancelAutoReconnect({ clearError: true });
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
        this.clearVisibilityPingWatch();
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
        const intentional = this.intentionalClose;
        this.emit('close', { code: ev.code, reason: ev.reason, intentional });
        this.emit('status', { status: this.status });

        if (intentional) return;
        if (ev.code === 4001) {
          // 已被其他分頁或裝置取代：禁止自動重連避免互踢迴圈
          this.autoReconnectEnabled = false;
          this.reconnectReplaced = true;
          this.reconnectFatal = true;
          this.reconnectError = '此房間連線已由其他視窗或裝置接手';
          this.reconnectState = 'failed';
          this.cancelReconnectTimerOnly();
          this.clearSession();
          this.emitReconnectState();
          return;
        }
        if (this.autoReconnectEnabled && this.reconnectSession) {
          // 已在重連迴圈內則交由該迴圈接續排程，否則立刻啟動自動重連
          if (!this.reconnectInFlight && this.reconnectState !== 'reconnecting') {
            this.startAutoReconnect(this.reconnectSession, { immediate: false, resetAttempts: true });
          }
        }
      };
    });

    return this.connectPromise;
  }

  cancelReconnectTimerOnly() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.reconnectWaitCleanup) {
      const fn = this.reconnectWaitCleanup;
      this.reconnectWaitCleanup = null;
      fn();
    }
    this.reconnectInFlight = false;
  }

  cancelAutoReconnect({ clearError = true, recovered = false } = {}) {
    this.cancelReconnectTimerOnly();
    this.reconnectAttempt = 0;
    if (clearError) {
      const wasActive = this.reconnectState !== 'idle' || recovered;
      this.reconnectState = 'idle';
      this.reconnectError = '';
      this.reconnectFatal = false;
      if (wasActive) {
        this.emitReconnectState({ recovered });
      }
    }
  }

  abandonReconnect() {
    this.autoReconnectEnabled = false;
    this.reconnectSession = null;
    this.reconnectReplaced = false;
    this.isStartupResume = false;
    this.cancelAutoReconnect({ clearError: true });
    this.clearSession();
  }

  startAutoReconnect(session = null, { immediate = false, resetAttempts = false, startup = false } = {}) {
    const target = session || this.reconnectSession || this.getSavedSession();
    if (!target || !target.code || !target.playerId || !target.token) return false;

    this.intentionalClose = false;
    this.autoReconnectEnabled = true;
    this.reconnectSession = { code: target.code, playerId: target.playerId, token: target.token };
    if (startup) this.isStartupResume = true;
    this.reconnectReplaced = false;
    this.reconnectFatal = false;
    this.reconnectError = '';

    if (resetAttempts) this.reconnectAttempt = 0;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.reconnectState = 'reconnecting';

    if (this.reconnectInFlight) {
      this.emitReconnectState();
      return true;
    }

    if (immediate) {
      this.emitReconnectState({ delayMs: 0 });
      this.attemptReconnect();
    } else {
      const nextIdx = Math.min(this.reconnectAttempt, RECONNECT_BACKOFF_MS.length - 1);
      const delayMs = withJitter(RECONNECT_BACKOFF_MS[nextIdx]);
      this.emitReconnectState({ delayMs });
      this.reconnectTimer = setTimeout(() => {
        this.reconnectTimer = null;
        this.attemptReconnect();
      }, delayMs);
    }
    return true;
  }

  scheduleNextReconnect() {
    if (!this.autoReconnectEnabled || !this.reconnectSession || this.intentionalClose) return;
    if (this.reconnectState === 'idle') return;
    if (this.reconnectAttempt >= this.maxReconnectAttempts) {
      this.reconnectState = 'failed';
      this.reconnectFatal = false;
      this.reconnectError = '無法恢復連線（已多次重試失敗），請確認網路後再重試。';
      this.emitReconnectState();
      return;
    }
    const nextIdx = Math.min(this.reconnectAttempt, RECONNECT_BACKOFF_MS.length - 1);
    const delayMs = withJitter(RECONNECT_BACKOFF_MS[nextIdx]);
    this.reconnectState = 'reconnecting';
    this.emitReconnectState({ delayMs });
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.attemptReconnect();
    }, delayMs);
  }

  async attemptReconnect() {
    if (this.reconnectInFlight) return;
    if (!this.autoReconnectEnabled || !this.reconnectSession || this.intentionalClose) return;
    if (this.reconnectAttempt >= this.maxReconnectAttempts) {
      this.scheduleNextReconnect();
      return;
    }

    const target = { ...this.reconnectSession };
    this.reconnectAttempt++;
    this.reconnectInFlight = true;
    this.reconnectState = 'reconnecting';
    this.emitReconnectState({ delayMs: 0 });

    try {
      await this.connect(6500);
    } catch {
      this.reconnectInFlight = false;
      if (this.autoReconnectEnabled && this.reconnectState === 'reconnecting' && !this.intentionalClose) {
        this.scheduleNextReconnect();
      }
      return;
    }

    if (!this.autoReconnectEnabled || this.intentionalClose || this.reconnectState !== 'reconnecting') {
      this.reconnectInFlight = false;
      return;
    }

    // 等待伺服器回覆 room_joined 或 RECONNECT_FAILED，或再次斷線/逾時
    const outcome = await new Promise((resolve) => {
      let done = false;
      const finish = (res) => {
        if (done) return;
        done = true;
        cleanup();
        resolve(res);
      };
      const timer = setTimeout(() => finish({ kind: 'timeout' }), RECONNECT_REPLY_TIMEOUT_MS);
      const offJoined = this.on('room_joined', () => finish({ kind: 'joined' }));
      const offErr = this.on('error', (msg) => {
        if (msg && msg.code === 'RECONNECT_FAILED') {
          finish({ kind: 'fatal', message: msg.message || '找不到原本的房間或席次已失效' });
        }
      });
      const offClose = this.on('close', (ev) => {
        finish({ kind: 'closed', code: ev?.code, intentional: !!ev?.intentional });
      });
      const cleanup = () => {
        clearTimeout(timer);
        offJoined();
        offErr();
        offClose();
        if (this.reconnectWaitCleanup === cleanup) this.reconnectWaitCleanup = null;
      };
      this.reconnectWaitCleanup = cleanup;

      const sent = this.reconnect(target.code, target.playerId, target.token);
      if (!sent) finish({ kind: 'closed', intentional: false });
    });

    this.reconnectInFlight = false;
    if (outcome.kind === 'joined') {
      // room_joined handler 已完成狀態復原與通知
      return;
    }
    if (outcome.kind === 'fatal') {
      // 房間已結束或席次已逾時：停止自動重連、清除 sessionStorage，但保留記憶體中的資訊讓使用者可看原因或手動重試
      this.autoReconnectEnabled = false;
      this.reconnectFatal = true;
      this.reconnectReplaced = false;
      this.reconnectError = outcome.message;
      this.reconnectState = 'failed';
      this.clearSession();
      this.emitReconnectState();
      return;
    }
    if (outcome.kind === 'closed' && (outcome.intentional || outcome.code === 4001)) {
      return;
    }
    // timeout 或暫時關閉：繼續退避重試
    if (this.autoReconnectEnabled && !this.intentionalClose && this.reconnectState === 'reconnecting') {
      this.scheduleNextReconnect();
    }
  }

  disconnect() {
    this.intentionalClose = true;
    this.autoReconnectEnabled = false;
    this.reconnectSession = null;
    this.reconnectReplaced = false;
    this.isStartupResume = false;
    this.cancelAutoReconnect({ clearError: true });
    this.clearVisibilityPingWatch();
    this.stopPing();
    if (this.ws) {
      try { this.ws.close(1000, 'client disconnect'); } catch { /* ignore */ }
      this.ws = null;
    }
    this.connectPromise = null;
    this.status = 'disconnected';
    this.emit('status', { status: this.status });
  }

  clearVisibilityPingWatch() {
    if (this.visibilityPingTimer) {
      clearTimeout(this.visibilityPingTimer);
      this.visibilityPingTimer = null;
    }
  }

  sendPingNow(watchStale = false) {
    this.lastPingSent = performance.now();
    this.send({ type: 'ping', t: this.lastPingSent, rtt: this.rttMs });
    if (watchStale) {
      this.clearVisibilityPingWatch();
      const targetWs = this.ws;
      this.visibilityPingTimer = setTimeout(() => {
        this.visibilityPingTimer = null;
        if (this.ws === targetWs && targetWs && targetWs.readyState === WebSocket.OPEN && !this.intentionalClose) {
          // 切回前景後 4 秒無 pong：視為 OS 已悄悄切斷的假連線，主動關閉以觸發自動重連
          try { targetWs.close(4000, 'stale after background'); } catch { /* ignore */ }
        }
      }, VISIBILITY_PING_TIMEOUT_MS);
    }
  }

  startPing() {
    this.stopPing();
    this.sendPingNow(false);
    this.pingTimer = setInterval(() => this.sendPingNow(false), 3500);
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
    this.autoReconnectEnabled = false;
    this.reconnectSession = null;
    this.reconnectReplaced = false;
    this.isStartupResume = false;
    this.cancelAutoReconnect({ clearError: true });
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
