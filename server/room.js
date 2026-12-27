import crypto from 'node:crypto';
import { RaceWorld, AI_NAMES, AI_PRESETS } from '../src/sim/world.js';
import { TRACKS, isOpenTrack, normalizeDirection } from '../src/sim/track.js';
import { sanitizeCustom } from '../src/sim/chairs.js';
import { sanitizeInput, emptyInput } from '../src/sim/inputs.js';
import { playerIdKey } from '../src/sim/playerId.js';
import {
  SNAPSHOT_EVERY_TICKS,
  DEFAULT_MAX_PLAYERS,
  MIN_MAX_PLAYERS,
  MAX_MAX_PLAYERS,
  ALLOWED_LAPS,
  ROOM_NAME_MAX,
  RECONNECT_GRACE_MS,
  FINISH_GRACE_SEC,
  CHAT_TEXT_MAX,
  CHAT_HISTORY_MAX,
  CHAT_MIN_INTERVAL_MS,
  CHAT_BURST_MAX,
  CHAT_BURST_WINDOW_MS,
} from './config.js';

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_INPUT_QUEUE = 16;

function decodeInput(raw) {
  if (Array.isArray(raw)) {
    return sanitizeInput({ leftFoot: raw[0], rightFoot: raw[1], brake: raw[2], drift: raw[3], nitro: raw[4], reverse: raw[5], reset: raw[6] });
  }
  return sanitizeInput(raw);
}

function isNewerSeq(seq, prev) {
  return seq > prev || (prev - seq > 10000);
}
// 快速短句／表情（客戶端只送 id，內容由伺服器決定）
export const CHAT_QUICK = {
  cheer: { text: '加油！', emoji: '💪' },
  nice: { text: '好車！', emoji: '🏎️' },
  wait: { text: '等等我', emoji: '✋' },
  gg: { text: '謝謝大家，下次再來！', emoji: '🙏' },
  wave: { text: '揮手', emoji: '👋' },
  like: { text: '比讚', emoji: '👍' },
};

export function sanitizeChatText(raw) {
  if (typeof raw !== 'string') return '';
  const cleaned = raw
    .replace(CONTROL_RE, '')
    .replace(/[\r\n\t\u2028\u2029]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return [...cleaned].slice(0, CHAT_TEXT_MAX).join('');
}

const CONTROL_RE = /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/gu;

export function generateRoomCode(existingCodes) {
  for (let attempt = 0; attempt < 100; attempt++) {
    let code = '';
    for (let i = 0; i < 5; i++) {
      code += CODE_CHARS[crypto.randomInt(CODE_CHARS.length)];
    }
    if (!existingCodes.has(code)) return code;
  }
  return crypto.randomBytes(3).toString('hex').toUpperCase().slice(0, 6);
}

export function sanitizeRoomName(raw, fallback) {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(CONTROL_RE, '').trim().replace(/\s+/g, ' ');
  if (!cleaned) return fallback;
  return [...cleaned].slice(0, ROOM_NAME_MAX).join('');
}

// 開賽前流程：房主開賽後先進入「等待載入」，所有連線中的玩家回報載入完成後，
// 進行 5 秒開場鏡頭掃視（intro），之後才開始正常倒數。
export const PRE_RACE_INTRO_SEC = 5;
export const PRE_RACE_LOAD_TIMEOUT_MS = Number(process.env.PRERACE_LOAD_TIMEOUT_MS) || 60000; // 有人一直沒回報載入完成時，最多等 60 秒就繼續

export class GameRoom {
  constructor({ code, number, name, hostPlayer, trackId = 'office', direction = 'forward', laps, maxPlayers = DEFAULT_MAX_PLAYERS, aiFill = true, isPublic = true, onChange, onEmpty }) {
    this.code = code;
    this.number = number;
    this.trackId = TRACKS[trackId] ? trackId : 'office';
    this.laps = ALLOWED_LAPS.includes(Number(laps)) ? Number(laps) : TRACKS[this.trackId].laps;
    this.direction = normalizeDirection(this.trackId, direction);
    if (isOpenTrack(this.trackId)) this.laps = 1; // 單程賽道固定跑一趟
    this.maxPlayers = Math.max(MIN_MAX_PLAYERS, Math.min(MAX_MAX_PLAYERS, Number(maxPlayers) || DEFAULT_MAX_PLAYERS));
    this.aiFill = aiFill !== false;
    this.isPublic = isPublic !== false;
    this.name = sanitizeRoomName(name, `${hostPlayer.name} 的房間`);
    this.phase = 'lobby'; // lobby | racing | results
    this.players = [];
    this.world = null;
    this.raceConfig = null;
    this.lastActivity = Date.now();
    this.createdAt = Date.now();
    this.tickCounter = 0;
    this.lastStandings = null;
    this.preRace = null; // { stage: 'loading' | 'intro', loaded:Set, waitStart, introStart, timedOut }
    // 房間聊天紀錄（玩家訊息＋系統通知），保留最近 CHAT_HISTORY_MAX 則
    this.chatLog = [];
    this.chatSeq = 0;
    this.onChange = onChange;
    this.onEmpty = onEmpty;

    this.addPlayerInternal(hostPlayer, true);
  }

  get host() {
    return this.players.find((p) => p.isHost) || this.players[0] || null;
  }

  get connectedCount() {
    return this.players.filter((p) => p.connected).length;
  }

  get playerCount() {
    return this.players.length;
  }

  get isFull() {
    return this.players.length >= this.maxPlayers;
  }

  get isJoinable() {
    return this.phase === 'lobby' && !this.isFull;
  }

  hasNameKey(key, excludePlayerId = null) {
    return this.players.some((p) => p.id !== excludePlayerId && p.nameKey === key);
  }

  touch() {
    this.lastActivity = Date.now();
  }

  addPlayerInternal(info, isHost = false) {
    const slot = {
      id: info.id || `p_${crypto.randomBytes(4).toString('hex')}`,
      token: info.token || crypto.randomBytes(16).toString('hex'),
      name: info.name,
      nameKey: playerIdKey(info.name),
      custom: sanitizeCustom(info.custom),
      ready: isHost ? true : false,
      isHost,
      connected: true,
      disconnectedAt: 0,
      ws: info.ws,
      lastInput: emptyInput(),
      inputQueue: [],
      inputSeq: 0, // 最後收到的 seq
      ackedSeq: 0, // 伺服器實際已模擬完成的 seq
      pingMs: 0,
      joinedAt: Date.now(),
      inResults: false, // 多人結算畫面：此玩家是否仍停留在結算畫面（尚未按「回到房間」）
    };
    this.players.push(slot);
    this.touch();
    return slot;
  }

  addPlayer(info) {
    if (this.phase !== 'lobby') return { ok: false, code: 'RACE_IN_PROGRESS', message: '比賽已經開始，請選擇其他房間或等本場結束' };
    if (this.isFull) return { ok: false, code: 'ROOM_FULL', message: '此房間已滿' };
    const key = playerIdKey(info.name);
    if (this.hasNameKey(key)) {
      return { ok: false, code: 'DUPLICATE_NAME', message: `此房間已有相同遊戲 ID「${info.name}」，請更換後再加入` };
    }
    const slot = this.addPlayerInternal(info, false);
    this.broadcastNotice('JOIN', `${slot.name} 加入了房間`, slot.id);
    this.broadcastRoomState();
    this.onChange?.();
    return { ok: true, player: slot };
  }

  reconnectPlayer(playerId, token, ws) {
    const slot = this.players.find((p) => p.id === playerId && p.token === token);
    if (!slot) return { ok: false, code: 'RECONNECT_FAILED', message: '無法恢復連線，房間或身分已失效' };
    if (slot.ws && slot.ws !== ws) {
      try { slot.ws.close(4001, 'replaced'); } catch { /* ignore */ }
    }
    slot.ws = ws;
    slot.connected = true;
    slot.disconnectedAt = 0;
    if (this.preRace && this.preRace.stage === 'loading') this.preRace.loaded.delete(slot.id);
    slot.lastInput = emptyInput();
    slot.inputQueue = [];
    slot.inputSeq = 0;
    slot.ackedSeq = 0;
    this.touch();

    if (this.phase === 'racing' && this.world) {
      const r = this.world.racers.find((x) => x.id === slot.id);
      if (r) {
        r.isAI = false;
        r.disconnected = false;
      }
    }

    this.broadcastNotice('RECONNECT', `${slot.name} 已重新連線`, slot.id);
    this.sendTo(slot, {
      type: 'room_joined',
      code: this.code,
      playerId: slot.id,
      token: slot.token,
      reconnected: true,
      room: this.toPublicState(),
    });
    this.sendChatHistory(slot);
    if (this.phase === 'racing' && this.world && this.raceConfig) {
      this.sendTo(slot, {
        type: 'race_start',
        config: this.raceConfig,
        seed: this.raceConfig.seed,
        yourId: slot.id,
        state: this.world.getNetState(),
        resumed: true,
        gate: this.gateInfo(),
      });
    } else if ((this.phase === 'results' || (this.phase === 'lobby' && slot.inResults)) && this.lastStandings) {
      // 仍在結算畫面的玩家重連：即使其他人已回到大廳（房間 phase 已是 lobby），也送回本場結算
      this.sendTo(slot, {
        type: 'race_end',
        standings: this.lastStandings,
        room: this.toPublicState(),
      });
    }
    this.broadcastRoomState();
    this.onChange?.();
    return { ok: true, player: slot };
  }

  handleDisconnect(playerId, ws) {
    const slot = this.players.find((p) => p.id === playerId);
    if (!slot) return;
    if (slot.ws && slot.ws !== ws) return; // 舊連線已被取代
    slot.ws = null;
    slot.connected = false;
    slot.disconnectedAt = Date.now();
    slot.lastInput = emptyInput();
    slot.inputQueue = [];
    this.touch();

    if (this.phase === 'racing' && this.world) {
      const r = this.world.racers.find((x) => x.id === slot.id);
      if (r) {
        r.isAI = true;
        r.disconnected = true;
      }
      this.broadcastNotice('DISCONNECT', `${slot.name} 暫時離線，由 AI 暫代駕駛`);
      // 等待載入期間有人斷線：不再等他，其餘人都載入完成就繼續
      if (this.preRace && this.preRace.stage === 'loading') {
        this.checkPreRaceLoading();
        if (this.preRace && this.preRace.stage === 'loading') this.broadcastGate();
      }
    } else {
      this.broadcastNotice('DISCONNECT', `${slot.name} 暫時斷線`);
    }

    // 全部斷線且在非比賽中，等寬限時間後再移除（或立即讓位檢查在 sweep 中處理）
    if (this.phase !== 'racing' && this.connectedCount === 0) {
      // 保留寬限時間讓手機重整重連
    }
    this.broadcastRoomState();
    this.onChange?.();
  }

  removePlayer(playerId, reason = 'LEAVE') {
    const idx = this.players.findIndex((p) => p.id === playerId);
    if (idx === -1) return;
    const [removed] = this.players.splice(idx, 1);
    removed.ws = null;
    this.touch();

    if (this.phase === 'racing' && this.world) {
      const r = this.world.racers.find((x) => x.id === removed.id);
      if (r) {
        r.isAI = true;
        r.disconnected = true;
      }
    }

    if (this.players.length === 0) {
      this.world = null;
      this.onEmpty?.(this.code);
      return;
    }

    if (this.phase === 'racing' && this.preRace && this.preRace.stage === 'loading') {
      this.checkPreRaceLoading();
      if (this.preRace && this.preRace.stage === 'loading') this.broadcastGate();
    }

    if (removed.isHost) {
      this.promoteNextHost();
    }

    if (reason === 'LEAVE') {
      this.broadcastNotice('LEAVE', `${removed.name} 離開了房間`);
    }
    this.broadcastRoomState();
    this.onChange?.();
  }

  promoteNextHost() {
    for (const p of this.players) p.isHost = false;
    const candidate = this.players.find((p) => p.connected) || this.players[0];
    if (!candidate) return;
    candidate.isHost = true;
    candidate.ready = true;
    this.broadcastNotice('HOST_CHANGE', `房主已移交給 ${candidate.name}`);
  }

  sweepDisconnected(now) {
    let changed = false;
    // 在大廳/結算時，移除斷線超過寬限期的玩家；比賽中先保留名額給 AI 代駕直到比賽結束
    if (this.phase !== 'racing') {
      const expired = this.players.filter((p) => !p.connected && now - p.disconnectedAt > RECONNECT_GRACE_MS);
      for (const p of expired) {
        this.removePlayer(p.id, 'TIMEOUT');
        changed = true;
      }
    } else if (this.connectedCount === 0) {
      // 比賽中所有人都已斷線且超過寬限期，直接結束並清理房間
      const allExpired = this.players.every((p) => !p.connected && now - p.disconnectedAt > RECONNECT_GRACE_MS);
      if (allExpired) {
        this.players = [];
        this.world = null;
        this.onEmpty?.(this.code);
        return true;
      }
    }
    return changed;
  }

  setReady(playerId, ready) {
    if (this.phase !== 'lobby') return;
    const slot = this.players.find((p) => p.id === playerId);
    if (!slot || slot.isHost) return;
    slot.ready = !!ready;
    this.touch();
    this.broadcastRoomState();
    this.onChange?.();
  }

  updateProfile(playerId, { name, custom }) {
    const slot = this.players.find((p) => p.id === playerId);
    if (!slot) return { ok: false, code: 'NOT_IN_ROOM', message: '不在此房間中' };
    if (this.phase === 'racing') return { ok: false, code: 'RACE_IN_PROGRESS', message: '比賽進行中無法修改資料' };
    let changed = false;
    if (typeof name === 'string') {
      const key = playerIdKey(name);
      if (this.hasNameKey(key, slot.id)) {
        return { ok: false, code: 'DUPLICATE_NAME', message: `此房間已有相同遊戲 ID「${name}」` };
      }
      if (slot.name !== name) {
        const old = slot.name;
        slot.name = name;
        slot.nameKey = key;
        this.broadcastNotice('RENAME', `${old} 更名為 ${name}`);
        changed = true;
      }
    }
    if (custom && typeof custom === 'object') {
      slot.custom = sanitizeCustom(custom);
      changed = true;
    }
    if (changed) {
      this.touch();
      this.broadcastRoomState();
      this.onChange?.();
    }
    return { ok: true };
  }

  updateSettings(playerId, settings) {
    const slot = this.players.find((p) => p.id === playerId);
    if (!slot || !slot.isHost) return { ok: false, code: 'NOT_HOST', message: '只有房主可以變更房間設定' };
    if (this.phase === 'racing') return { ok: false, code: 'RACE_IN_PROGRESS', message: '比賽進行中無法變更設定' };

    if (settings.trackId && TRACKS[settings.trackId]) this.trackId = settings.trackId;
    if (settings.direction !== undefined) this.direction = settings.direction === 'reverse' ? 'reverse' : 'forward';
    this.direction = normalizeDirection(this.trackId, this.direction);
    if (settings.laps !== undefined && ALLOWED_LAPS.includes(Number(settings.laps))) this.laps = Number(settings.laps);
    if (isOpenTrack(this.trackId)) this.laps = 1;
    if (typeof settings.aiFill === 'boolean') this.aiFill = settings.aiFill;
    if (typeof settings.isPublic === 'boolean') this.isPublic = settings.isPublic;
    if (typeof settings.name === 'string') this.name = sanitizeRoomName(settings.name, this.name);
    if (settings.maxPlayers !== undefined) {
      const req = Math.max(MIN_MAX_PLAYERS, Math.min(MAX_MAX_PLAYERS, Number(settings.maxPlayers) || this.maxPlayers));
      this.maxPlayers = Math.max(this.players.length, req);
    }
    this.touch();
    this.broadcastRoomState();
    this.onChange?.();
    return { ok: true };
  }

  startRace(playerId, { allowFromResults = false } = {}) {
    const slot = this.players.find((p) => p.id === playerId);
    if (!slot || !slot.isHost) return { ok: false, code: 'NOT_HOST', message: '只有房主可以開始比賽' };
    if (this.phase === 'racing') return { ok: false, code: 'ALREADY_RACING', message: '比賽正在進行中' };
    if (!allowFromResults && this.phase !== 'lobby') return { ok: false, code: 'INVALID_STATE', message: '目前狀態無法開始比賽' };

    // 清理已經離線逾時的玩家
    const activePlayers = this.players.filter((p) => p.connected);
    if (activePlayers.length === 0) return { ok: false, code: 'EMPTY', message: '沒有連線中的玩家' };
    if (!this.aiFill && activePlayers.length < 2) {
      return { ok: false, code: 'NEED_PLAYERS', message: '未開啟 AI 補位時，至少需要 2 位玩家才能開賽' };
    }
    // 仍停留在結算畫面的玩家不算「未準備」：他們留在房間，開賽時一併進入新比賽
    const notReady = activePlayers.filter((p) => !p.isHost && !p.ready && !p.inResults);
    if (!allowFromResults && notReady.length > 0) {
      return { ok: false, code: 'NOT_READY', message: `還有 ${notReady.length} 位玩家尚未準備` };
    }

    // 移除在大廳中已斷線的人（比賽由在線玩家開賽）
    this.players = activePlayers;
    const racers = this.players.map((p) => ({
      id: p.id,
      name: p.name,
      isAI: false,
      isBotFill: false,
      custom: sanitizeCustom(p.custom),
    }));

    if (this.aiFill) {
      const targetCount = Math.min(8, Math.max(this.maxPlayers, racers.length));
      const aiNeeded = Math.max(0, Math.min(targetCount, 8) - racers.length);
      for (let i = 0; i < aiNeeded; i++) {
        racers.push({
          id: `ai${i}`,
          name: AI_NAMES[i % AI_NAMES.length],
          isAI: true,
          isBotFill: true,
          custom: sanitizeCustom(AI_PRESETS[i % AI_PRESETS.length]),
        });
      }
    }

    const seed = crypto.randomInt(1, 0x7fffffff);
    this.raceConfig = {
      trackId: this.trackId,
      direction: this.direction,
      laps: this.laps,
      seed,
      multiplayer: true,
      finishGrace: FINISH_GRACE_SEC,
      racers,
    };
    this.world = new RaceWorld(this.raceConfig);
    this.phase = 'racing';
    this.preRace = { stage: 'loading', loaded: new Set(), waitStart: Date.now(), introStart: 0, timedOut: false };
    this.tickCounter = 0;
    this.lastStandings = null;
    for (const p of this.players) {
      p.lastInput = emptyInput();
      p.countdownInput = emptyInput();
      p.inputQueue = [];
      p.inputSeq = 0;
      p.ackedSeq = 0;
      p.inResults = false;
    }
    this.touch();

    const initialState = this.world.getNetState();
    for (const p of this.players) {
      this.sendTo(p, {
        type: 'race_start',
        config: this.raceConfig,
        seed,
        yourId: p.id,
        state: initialState,
        gate: this.gateInfo(),
      });
    }
    this.broadcastRoomState();
    this.onChange?.();
    return { ok: true };
  }

  // 結算畫面「回到房間」：只讓送出要求的這位玩家回到房間大廳，其他仍在結算畫面的玩家不受影響。
  // 房主與非房主都可以各自決定；第一位玩家回到房間後，房間對已回來的人就當作大廳運作
  // （準備、房主設定、房主開始比賽），仍在結算畫面的人繼續留在結算畫面，且仍是房間成員。
  returnToLobby(playerId) {
    const slot = this.players.find((p) => p.id === playerId);
    if (!slot) return { ok: false, code: 'NOT_IN_ROOM', message: '不在此房間中' };
    if (this.phase === 'lobby' && !slot.inResults) {
      // 已經在大廳：只把本人帶回大廳畫面
      this.sendTo(slot, { type: 'returned_to_lobby', room: this.toPublicState() });
      return { ok: true };
    }
    if (this.phase !== 'results' && this.phase !== 'lobby') return { ok: false, code: 'INVALID_STATE', message: '比賽尚未結束' };

    slot.inResults = false;
    slot.ready = !!slot.isHost;
    slot.lastInput = emptyInput();
    slot.inputQueue = [];
    slot.inputSeq = 0;
    slot.ackedSeq = 0;
    this.phase = 'lobby';
    if (!this.players.some((p) => p.isHost)) this.promoteNextHost();
    this.touch();
    this.sendTo(slot, { type: 'returned_to_lobby', room: this.toPublicState() });
    this.broadcastRoomState();
    this.onChange?.();
    return { ok: true };
  }

  setInput(playerId, seq, input, batch = null) {
    if (this.phase !== 'racing' || !this.world) return;
    const slot = this.players.find((p) => p.id === playerId);
    if (!slot || !slot.connected) return;
    if (this.world.phase === 'countdown') {
      // 倒數階段不累積輸入佇列，只記下最新按鍵，供完美起步判定左右腳的按下瞬間
      const raw = Array.isArray(batch) && batch.length ? batch[batch.length - 1].i : input;
      slot.countdownInput = decodeInput(raw);
      return;
    }
    if (this.world.phase !== 'racing') {
      return;
    }

    if (Array.isArray(batch) && batch.length > 0) {
      const limit = Math.min(batch.length, MAX_INPUT_QUEUE);
      const slice = batch.length > limit ? batch.slice(batch.length - limit) : batch;
      for (const item of slice) {
        if (!item) continue;
        const s = Number(item.s) | 0;
        if (s <= 0) continue;
        if (!isNewerSeq(s, slot.inputSeq)) continue;
        slot.inputSeq = s;
        slot.inputQueue.push({ seq: s, input: decodeInput(item.i) });
      }
    } else {
      // 向下相容舊客戶端（僅送單筆 { seq, input }）
      const cleanSeq = Number(seq) | 0;
      const cleanInput = decodeInput(input);
      if (cleanSeq > 0 && isNewerSeq(cleanSeq, slot.inputSeq)) {
        slot.inputSeq = cleanSeq;
        slot.inputQueue.push({ seq: cleanSeq, input: cleanInput });
      } else {
        slot.lastInput = cleanInput;
      }
    }

    // 防止輸入佇列無限累積造成延遲上升；丟棄過舊項目時同步推進 ackedSeq
    while (slot.inputQueue.length > MAX_INPUT_QUEUE) {
      const dropped = slot.inputQueue.shift();
      slot.lastInput = dropped.input;
      if (isNewerSeq(dropped.seq, slot.ackedSeq)) slot.ackedSeq = dropped.seq;
    }
    this.touch();
  }

  // ---------- 開賽前：等待所有玩家載入 + 5 秒開場鏡頭 ----------
  gateInfo() {
    if (this.phase !== 'racing' || !this.world) return { stage: 'go' };
    const g = this.preRace;
    if (!g) return { stage: 'go' };
    const connected = this.players.filter((p) => p.connected);
    if (g.stage === 'loading') {
      return {
        stage: 'loading',
        loaded: connected.filter((p) => g.loaded.has(p.id)).length,
        total: connected.length,
        loadedIds: connected.filter((p) => g.loaded.has(p.id)).map((p) => p.id),
      };
    }
    return {
      stage: 'intro',
      elapsed: Math.round(Math.max(0, (Date.now() - g.introStart) / 1000) * 1000) / 1000,
      duration: PRE_RACE_INTRO_SEC,
      timedOut: !!g.timedOut,
    };
  }

  broadcastGate() {
    this.broadcast({ type: 'race_gate', gate: this.gateInfo() });
  }

  markLoaded(playerId) {
    if (this.phase !== 'racing' || !this.preRace) return;
    const slot = this.players.find((p) => p.id === playerId);
    if (!slot) return;
    if (this.preRace.stage !== 'loading') {
      // 已經進入開場之後才載入完：只回覆目前階段，讓該玩家跟上
      this.sendTo(slot, { type: 'race_gate', gate: this.gateInfo() });
      return;
    }
    this.preRace.loaded.add(playerId);
    this.checkPreRaceLoading();
    if (this.preRace && this.preRace.stage === 'loading') this.broadcastGate();
  }

  checkPreRaceLoading(now = Date.now()) {
    const g = this.preRace;
    if (!g || g.stage !== 'loading') return;
    const connected = this.players.filter((p) => p.connected);
    const allLoaded = connected.length > 0 && connected.every((p) => g.loaded.has(p.id));
    const timedOut = now - g.waitStart >= PRE_RACE_LOAD_TIMEOUT_MS;
    if (allLoaded || timedOut) {
      g.stage = 'intro';
      g.introStart = now;
      g.timedOut = timedOut && !allLoaded;
      this.broadcastGate();
    }
  }

  // 回傳 true 表示仍在開賽前流程，本步不推進比賽（倒數不開始）
  advancePreRace(now = Date.now()) {
    const g = this.preRace;
    if (!g) return false;
    if (g.stage === 'loading') {
      this.checkPreRaceLoading(now);
      return true;
    }
    if (g.stage === 'intro') {
      if (now - g.introStart >= PRE_RACE_INTRO_SEC * 1000) {
        this.preRace = null;
        this.broadcast({ type: 'race_gate', gate: { stage: 'go' } });
        return false; // 本步開始正常倒數
      }
      if (this.tickCounter % 12 === 0) this.broadcastGate();
      this.tickCounter++;
      return true;
    }
    return false;
  }

  step() {
    if (this.phase !== 'racing' || !this.world) return;
    if (this.preRace && this.advancePreRace()) return;
    const inputsById = {};
    const racing = this.world.phase === 'racing';
    for (const p of this.players) {
      if (!p.connected) continue;
      if (!racing) {
        p.inputQueue.length = 0;
        p.lastInput = emptyInput();
        inputsById[p.id] = p.countdownInput || emptyInput();
        continue;
      }
      if (p.inputQueue.length > 0) {
        const next = p.inputQueue.shift();
        p.lastInput = next.input;
        if (isNewerSeq(next.seq, p.ackedSeq)) p.ackedSeq = next.seq;
      }
      inputsById[p.id] = p.lastInput;
    }
    const events = this.world.step(inputsById);
    this.tickCounter++;

    if (events.length) {
      this.pendingEvents = (this.pendingEvents || []).concat(
        events.filter((e) => e.type !== 'push').slice(0, 16)
      );
    }

    if (this.world.phase === 'finished') {
      this.finishRace();
      return;
    }

    if (this.tickCounter % SNAPSHOT_EVERY_TICKS === 0) {
      const ack = {};
      for (const p of this.players) ack[p.id] = p.ackedSeq;
      this.broadcast({
        type: 'state',
        s: this.world.getNetState(),
        ev: this.pendingEvents || [],
        ack,
      });
      this.pendingEvents = [];
    }
  }

  finishRace() {
    this.preRace = null;
    this.phase = 'results';
    const standings = this.world.getStandings().map((r) => ({
      id: r.id,
      name: r.name,
      isAI: r.isAI,
      isBotFill: r.isBotFill,
      disconnected: r.disconnected,
      position: r.position,
      finished: r.finished,
      finishTime: r.finishTime,
      bestLap: r.bestLap,
      custom: r.custom,
    }));
    this.lastStandings = standings;
    for (const p of this.players) p.inResults = true;
    // 先送最後一次狀態確保所有客戶端一致進入 finished
    const ack = {};
    for (const p of this.players) ack[p.id] = p.ackedSeq;
    this.broadcast({ type: 'state', s: this.world.getNetState(), ev: [{ type: 'raceEnd' }], ack });
    this.broadcast({ type: 'race_end', standings, room: this.toPublicState() });
    this.world = null;
    this.pendingEvents = [];
    this.touch();
    this.onChange?.();
  }

  // ---------- 房間聊天 ----------
  pushChatEntry(entry) {
    entry.id = ++this.chatSeq;
    entry.ts = Date.now();
    this.chatLog.push(entry);
    if (this.chatLog.length > CHAT_HISTORY_MAX) this.chatLog.splice(0, this.chatLog.length - CHAT_HISTORY_MAX);
    return entry;
  }

  // 系統通知：照舊送 player_notice（舊版客戶端相容），同時寫入聊天紀錄並以 chat_message 廣播給房內所有人
  broadcastNotice(code, text, excludePlayerId = null) {
    this.broadcast({ type: 'player_notice', code, text }, excludePlayerId);
    const entry = this.pushChatEntry({ kind: 'system', code, text });
    this.broadcast({ type: 'chat_message', message: entry });
  }

  sendChatHistory(slot) {
    this.sendTo(slot, { type: 'chat_history', code: this.code, messages: this.chatLog.slice() });
  }

  handleChat(playerId, msg) {
    const slot = this.players.find((p) => p.id === playerId);
    if (!slot) return { ok: false, code: 'NOT_IN_ROOM', message: '你不在任何房間中' };
    let text = '';
    let quick = null;
    if (typeof msg.quick === 'string' && msg.quick) {
      quick = CHAT_QUICK[msg.quick];
      if (!quick) return { ok: false, code: 'CHAT_INVALID', message: '不支援的快速訊息' };
      text = quick.text;
    } else {
      if (typeof msg.text !== 'string') return { ok: false, code: 'CHAT_EMPTY', message: '訊息不可為空白' };
      text = sanitizeChatText(msg.text);
      if (!text) return { ok: false, code: 'CHAT_EMPTY', message: '訊息不可為空白' };
    }
    const now = Date.now();
    if (!slot.chatTimes) slot.chatTimes = [];
    slot.chatTimes = slot.chatTimes.filter((t) => now - t < CHAT_BURST_WINDOW_MS);
    const last = slot.chatTimes[slot.chatTimes.length - 1] || 0;
    if (now - last < CHAT_MIN_INTERVAL_MS || slot.chatTimes.length >= CHAT_BURST_MAX) {
      return { ok: false, code: 'CHAT_RATE_LIMIT', message: '發言太快了，請稍候再送' };
    }
    slot.chatTimes.push(now);
    const entry = this.pushChatEntry({
      kind: quick ? 'quick' : 'text',
      playerId: slot.id,
      name: slot.name,
      text,
      ...(quick ? { quick: msg.quick, emoji: quick.emoji || '' } : {}),
    });
    this.touch();
    // 只轉給同一個房間的玩家（含發送者本人，作為送達確認）
    this.broadcast({ type: 'chat_message', message: entry });
    return { ok: true, entry };
  }

  toSummary() {
    const h = this.host;
    return {
      code: this.code,
      number: this.number,
      name: this.name,
      hostId: h ? h.id : null,
      hostName: h ? h.name : '',
      trackId: this.trackId,
      direction: this.direction,
      laps: this.laps,
      playerCount: this.players.length,
      maxPlayers: this.maxPlayers,
      aiFill: this.aiFill,
      phase: this.phase,
      isFull: this.isFull,
      isJoinable: this.isJoinable,
      isPublic: this.isPublic,
    };
  }

  toPublicState() {
    const h = this.host;
    return {
      ...this.toSummary(),
      players: this.players.map((p) => ({
        id: p.id,
        name: p.name,
        custom: p.custom,
        ready: p.ready,
        isHost: p.isHost,
        connected: p.connected,
        pingMs: p.pingMs,
        inResults: !!p.inResults,
      })),
    };
  }

  sendTo(slot, msg) {
    if (!slot || !slot.ws || slot.ws.readyState !== 1) return;
    try {
      slot.ws.send(JSON.stringify(msg));
    } catch { /* ignore send error */ }
  }

  broadcast(msg, excludePlayerId = null) {
    const payload = JSON.stringify(msg);
    for (const p of this.players) {
      if (excludePlayerId && p.id === excludePlayerId) continue;
      if (p.ws && p.ws.readyState === 1) {
        try { p.ws.send(payload); } catch { /* ignore */ }
      }
    }
  }

  broadcastRoomState() {
    this.broadcast({ type: 'room_state', room: this.toPublicState() });
  }
}
