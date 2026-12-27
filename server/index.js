import http from 'node:http';
import crypto from 'node:crypto';
import { WebSocketServer } from 'ws';
import { FIXED_DT } from '../src/sim/world.js';
import { TRACKS } from '../src/sim/track.js';
import { validatePlayerId, playerIdKey } from '../src/sim/playerId.js';
import { sanitizeCustom } from '../src/sim/chairs.js';
import {
  PORT,
  HOST,
  PROTOCOL_VERSION,
  SERVER_VERSION,
  SERVER_FEATURES,
  TICK_RATE,
  HEARTBEAT_MS,
  HEARTBEAT_TIMEOUT_MS,
  ROOM_IDLE_TTL_MS,
  MAX_ROOMS,
  isOriginAllowed,
} from './config.js';
import { GameRoom, generateRoomCode } from './room.js';
import { loadRecords, submitRecord, recordsSummary, courseLeaderboard } from './records.js';
import { getWrGhost, submitWrGhost } from './ghosts.js';
import { getDailyBoard, submitDailyEntry } from './daily.js';

const rooms = new Map(); // code -> GameRoom
const clients = new Set(); // active ws connections
let nextRoomNumber = 1;
let roomListDirty = false;
let lastRoomListPush = 0;

function corsHeaders(origin) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store',
  };
  if (origin && isOriginAllowed(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Vary'] = 'Origin';
  }
  return headers;
}

function getPublicRoomList() {
  const list = [];
  for (const r of rooms.values()) {
    if (!r.isPublic) continue;
    list.push(r.toSummary());
  }
  // 跑跑卡丁車風格排序：可加入的房間在前、人數較多的在前、其餘依房號
  list.sort((a, b) => {
    if (a.isJoinable !== b.isJoinable) return a.isJoinable ? -1 : 1;
    if (a.phase === 'lobby' && b.phase !== 'lobby') return -1;
    if (a.phase !== 'lobby' && b.phase === 'lobby') return 1;
    if (a.isJoinable && b.isJoinable && b.playerCount !== a.playerCount) return b.playerCount - a.playerCount;
    return a.number - b.number;
  });
  return list;
}

function sendJson(ws, obj) {
  if (ws && ws.readyState === 1) {
    try { ws.send(JSON.stringify(obj)); } catch { /* ignore */ }
  }
}

function sendError(ws, code, message) {
  sendJson(ws, { type: 'error', code, message });
}

function broadcastRoomListToBrowsers() {
  const payload = JSON.stringify({ type: 'room_list', rooms: getPublicRoomList(), serverTime: Date.now() });
  for (const ws of clients) {
    if (ws.readyState === 1 && !ws.roomCode) {
      try { ws.send(payload); } catch { /* ignore */ }
    }
  }
}

function markRoomsChanged() {
  roomListDirty = true;
}

function removeRoom(code) {
  if (rooms.delete(code)) {
    markRoomsChanged();
  }
}

function createNewRoom({ ws, name, custom, trackId, direction, laps, maxPlayers, aiFill, roomName, isPublic }) {
  if (rooms.size >= MAX_ROOMS) {
    return { ok: false, code: 'SERVER_FULL', message: '伺服器房間已滿，請稍後再試' };
  }
  const code = generateRoomCode(rooms);
  const number = nextRoomNumber++;
  const hostId = `p_${crypto.randomBytes(4).toString('hex')}`;
  const hostToken = crypto.randomBytes(16).toString('hex');
  const room = new GameRoom({
    code,
    number,
    name: roomName,
    hostPlayer: { id: hostId, token: hostToken, name, custom: sanitizeCustom(custom), ws },
    trackId: TRACKS[trackId] ? trackId : 'office',
    direction,
    laps,
    maxPlayers,
    aiFill,
    isPublic,
    onChange: markRoomsChanged,
    onEmpty: removeRoom,
  });
  rooms.set(code, room);
  const slot = room.players[0];
  ws.roomCode = code;
  ws.playerId = slot.id;
  markRoomsChanged();
  sendJson(ws, {
    type: 'room_joined',
    code: room.code,
    playerId: slot.id,
    token: slot.token,
    room: room.toPublicState(),
  });
  room.sendChatHistory(slot);
  return { ok: true, room, player: slot };
}

function leaveCurrentRoom(ws, explicit = true) {
  if (!ws.roomCode) return;
  const room = rooms.get(ws.roomCode);
  const pid = ws.playerId;
  ws.roomCode = null;
  ws.playerId = null;
  if (!room || !pid) return;
  if (explicit) {
    room.removePlayer(pid, 'LEAVE');
  } else {
    room.handleDisconnect(pid, ws);
  }
}

function totalPlayers() {
  let n = 0;
  for (const r of rooms.values()) n += r.connectedCount;
  return n;
}


// ---------- 全伺服器最佳紀錄 HTTP API ----------
const recordPostTimes = new Map(); // ip -> timestamps
const RECORD_POST_LIMIT = 30;       // 每個 IP 每分鐘最多上傳次數
function recordRateLimited(ip) {
  const now = Date.now();
  const arr = (recordPostTimes.get(ip) || []).filter((t) => now - t < 60000);
  if (arr.length >= RECORD_POST_LIMIT) { recordPostTimes.set(ip, arr); return true; }
  arr.push(now);
  recordPostTimes.set(ip, arr);
  if (recordPostTimes.size > 5000) recordPostTimes.clear();
  return false;
}
const ghostPostTimes = new Map(); // ip -> timestamps
const GHOST_POST_LIMIT = 20;        // 每個 IP 每分鐘最多上傳幽靈次數
function ghostRateLimited(ip) {
  const now = Date.now();
  const arr = (ghostPostTimes.get(ip) || []).filter((t) => now - t < 60000);
  if (arr.length >= GHOST_POST_LIMIT) { ghostPostTimes.set(ip, arr); return true; }
  arr.push(now);
  ghostPostTimes.set(ip, arr);
  if (ghostPostTimes.size > 5000) ghostPostTimes.clear();
  return false;
}
const dailyPostTimes = new Map(); // ip -> timestamps
const DAILY_POST_LIMIT = 30;        // 每個 IP 每分鐘最多上傳每日挑戰次數
function dailyRateLimited(ip) {
  const now = Date.now();
  const arr = (dailyPostTimes.get(ip) || []).filter((t) => now - t < 60000);
  if (arr.length >= DAILY_POST_LIMIT) { dailyPostTimes.set(ip, arr); return true; }
  arr.push(now);
  dailyPostTimes.set(ip, arr);
  if (dailyPostTimes.size > 5000) dailyPostTimes.clear();
  return false;
}
function readJsonBody(req, maxBytes = 4096) {
  return new Promise((resolve) => {
    let size = 0;
    let done = false;
    const chunks = [];
    const finish = (val) => { if (!done) { done = true; resolve(val); } };
    req.on('data', (c) => {
      if (done) return;
      size += c.length;
      if (size > maxBytes) { finish(null); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (done) return;
      try { finish(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { finish(null); }
    });
    req.on('error', () => finish(null));
  });
}

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin;
  const headers = corsHeaders(origin);
  if (req.method === 'OPTIONS') {
    res.writeHead(204, headers);
    res.end();
    return;
  }

  let url;
  try { url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`); }
  catch {
    res.writeHead(400, headers);
    res.end(JSON.stringify({ ok: false, error: 'Bad request' }));
    return;
  }

  if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/health')) {
    res.writeHead(200, headers);
    res.end(JSON.stringify({
      ok: true,
      service: 'chair-racing-mp',
      version: SERVER_VERSION,
      protocolVersion: PROTOCOL_VERSION,
      rooms: rooms.size,
      players: totalPlayers(),
      uptimeSec: Math.floor(process.uptime()),
    }));
    return;
  }

  if (req.method === 'GET' && url.pathname === '/rooms') {
    res.writeHead(200, headers);
    res.end(JSON.stringify({ ok: true, rooms: getPublicRoomList(), serverTime: Date.now() }));
    return;
  }

  const m = url.pathname.match(/^\/rooms\/([A-Za-z0-9]{4,8})$/);
  if (req.method === 'GET' && m) {
    const room = rooms.get(m[1].toUpperCase());
    if (!room) {
      res.writeHead(404, headers);
      res.end(JSON.stringify({ ok: false, error: '找不到此房間' }));
      return;
    }
    res.writeHead(200, headers);
    res.end(JSON.stringify({ ok: true, room: room.toSummary() }));
    return;
  }


  if (url.pathname === '/records' && req.method === 'GET') {
    const trackId = url.searchParams.get('track');
    if (trackId) {
      const out = courseLeaderboard(trackId, url.searchParams.get('direction') || 'forward', url.searchParams.get('laps'), url.searchParams.get('name') || '');
      res.writeHead(out.status || 200, headers);
      res.end(JSON.stringify(out));
      return;
    }
    res.writeHead(200, headers);
    res.end(JSON.stringify(recordsSummary()));
    return;
  }

  if (url.pathname === '/records' && req.method === 'POST') {
    const ip = String(req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    if (recordRateLimited(ip)) {
      res.writeHead(429, headers);
      res.end(JSON.stringify({ ok: false, error: '上傳太頻繁，請稍後再試' }));
      return;
    }
    const body = await readJsonBody(req);
    if (!body) {
      res.writeHead(400, headers);
      res.end(JSON.stringify({ ok: false, error: '格式錯誤' }));
      return;
    }
    let out;
    try { out = submitRecord(body); } catch (e) {
      console.error('[紀錄] 處理上傳失敗：', e);
      out = { ok: false, status: 500, error: '伺服器錯誤' };
    }
    res.writeHead(out.status || 200, headers);
    res.end(JSON.stringify(out));
    return;
  }

  if (url.pathname === '/ghost' && req.method === 'GET') {
    const courseParam = url.searchParams.get('course') || '';
    const out = getWrGhost(courseParam);
    res.writeHead(out.status || 200, headers);
    res.end(JSON.stringify(out));
    return;
  }

  if (url.pathname === '/ghost' && req.method === 'POST') {
    const ip = String(req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    if (ghostRateLimited(ip)) {
      res.writeHead(429, headers);
      res.end(JSON.stringify({ ok: false, error: '上傳太頻繁，請稍後再試' }));
      return;
    }
    const body = await readJsonBody(req, 260 * 1024);
    if (!body) {
      res.writeHead(400, headers);
      res.end(JSON.stringify({ ok: false, error: '格式錯誤或檔案過大' }));
      return;
    }
    let out;
    try { out = submitWrGhost(body); } catch (e) {
      console.error('[幽靈] 處理上傳失敗：', e);
      out = { ok: false, status: 500, error: '伺服器錯誤' };
    }
    res.writeHead(out.status || 200, headers);
    res.end(JSON.stringify(out));
    return;
  }

  if (url.pathname === '/daily' && req.method === 'GET') {
    const dateParam = url.searchParams.get('date') || '';
    const out = getDailyBoard(dateParam);
    res.writeHead(out.status || 200, headers);
    res.end(JSON.stringify(out));
    return;
  }

  if (url.pathname === '/daily' && req.method === 'POST') {
    const ip = String(req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    if (dailyRateLimited(ip)) {
      res.writeHead(429, headers);
      res.end(JSON.stringify({ ok: false, error: '上傳太頻繁，請稍後再試' }));
      return;
    }
    const body = await readJsonBody(req);
    if (!body) {
      res.writeHead(400, headers);
      res.end(JSON.stringify({ ok: false, error: '格式錯誤' }));
      return;
    }
    let out;
    try { out = submitDailyEntry(body); } catch (e) {
      console.error('[每日挑戰] 處理上傳失敗：', e);
      out = { ok: false, status: 500, error: '伺服器錯誤' };
    }
    res.writeHead(out.status || 200, headers);
    res.end(JSON.stringify(out));
    return;
  }

  res.writeHead(404, headers);
  res.end(JSON.stringify({ ok: false, error: 'Not found' }));
});

const wss = new WebSocketServer({
  server,
  verifyClient({ origin, req }, done) {
    const path = (req.url || '/').split('?')[0];
    if (path !== '/' && path !== '/ws') {
      return done(false, 404, 'Not found');
    }
    if (!isOriginAllowed(origin)) {
      console.warn(`[WS] 拒絕未授權來源: ${origin}`);
      return done(false, 403, 'Origin not allowed');
    }
    return done(true);
  },
  maxPayload: 32 * 1024,
});

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.lastSeen = Date.now();
  ws.roomCode = null;
  ws.playerId = null;
  ws.msgWindowStart = Date.now();
  ws.msgCount = 0;
  clients.add(ws);

  sendJson(ws, {
    type: 'welcome',
    serverVersion: SERVER_VERSION,
    protocolVersion: PROTOCOL_VERSION,
    features: SERVER_FEATURES,
    serverTime: Date.now(),
  });

  ws.on('pong', () => {
    ws.isAlive = true;
    ws.lastSeen = Date.now();
  });

  ws.on('message', (raw) => {
    const now = Date.now();
    ws.lastSeen = now;
    ws.isAlive = true;

    // 簡易速率限制（每秒最多 180 則訊息，足夠 60Hz 逐步輸入＋突發重傳＋控制訊息）
    if (now - ws.msgWindowStart > 1000) {
      ws.msgWindowStart = now;
      ws.msgCount = 0;
    }
    if (++ws.msgCount > 180) return;

    let msg;
    try { msg = JSON.parse(raw.toString('utf8')); }
    catch { return sendError(ws, 'BAD_JSON', '訊息格式錯誤'); }
    if (!msg || typeof msg.type !== 'string') return;

    switch (msg.type) {
      case 'ping': {
        if (ws.roomCode && ws.playerId) {
          const room = rooms.get(ws.roomCode);
          const slot = room?.players.find((p) => p.id === ws.playerId);
          if (slot && typeof msg.rtt === 'number' && msg.rtt >= 0 && msg.rtt < 10000) {
            slot.pingMs = Math.round(msg.rtt);
          }
        }
        sendJson(ws, { type: 'pong', t: msg.t, serverTime: now });
        break;
      }

      case 'list_rooms': {
        sendJson(ws, { type: 'room_list', rooms: getPublicRoomList(), serverTime: now });
        break;
      }

      case 'create_room': {
        const v = validatePlayerId(msg.name);
        if (!v.ok) return sendError(ws, 'INVALID_NAME', v.error);
        if (ws.roomCode) leaveCurrentRoom(ws, true);
        const res = createNewRoom({
          ws,
          name: v.value,
          custom: msg.custom,
          trackId: msg.trackId,
          direction: msg.direction,
          laps: msg.laps,
          maxPlayers: msg.maxPlayers,
          aiFill: msg.aiFill,
          roomName: msg.roomName,
          isPublic: msg.isPublic,
        });
        if (!res.ok) return sendError(ws, res.code, res.message);
        break;
      }

      case 'join_room': {
        const v = validatePlayerId(msg.name);
        if (!v.ok) return sendError(ws, 'INVALID_NAME', v.error);
        const code = String(msg.code || '').trim().toUpperCase();
        if (!code) return sendError(ws, 'INVALID_CODE', '請輸入房間代碼');
        const room = rooms.get(code);
        if (!room) return sendError(ws, 'ROOM_NOT_FOUND', `找不到房間「${code}」，可能已關閉`);
        if (ws.roomCode === code) return;
        if (ws.roomCode) leaveCurrentRoom(ws, true);
        const res = room.addPlayer({ name: v.value, custom: msg.custom, ws });
        if (!res.ok) return sendError(ws, res.code, res.message);
        ws.roomCode = room.code;
        ws.playerId = res.player.id;
        sendJson(ws, {
          type: 'room_joined',
          code: room.code,
          playerId: res.player.id,
          token: res.player.token,
          room: room.toPublicState(),
        });
        room.sendChatHistory(res.player);
        break;
      }

      case 'quick_join': {
        const v = validatePlayerId(msg.name);
        if (!v.ok) return sendError(ws, 'INVALID_NAME', v.error);
        if (ws.roomCode) leaveCurrentRoom(ws, true);
        const key = playerIdKey(v.value);
        // 優先找公開、等待中、未滿、且不撞 ID 的房間；人數越多越優先
        const candidates = [];
        for (const r of rooms.values()) {
          if (r.isPublic && r.isJoinable && !r.hasNameKey(key)) candidates.push(r);
        }
        candidates.sort((a, b) => {
          if (b.playerCount !== a.playerCount) return b.playerCount - a.playerCount;
          return a.number - b.number;
        });
        if (candidates.length > 0) {
          const target = candidates[0];
          const res = target.addPlayer({ name: v.value, custom: msg.custom, ws });
          if (res.ok) {
            ws.roomCode = target.code;
            ws.playerId = res.player.id;
            sendJson(ws, {
              type: 'room_joined',
              code: target.code,
              playerId: res.player.id,
              token: res.player.token,
              quickJoined: true,
              room: target.toPublicState(),
            });
            target.sendChatHistory(res.player);
            break;
          }
        }
        // 沒有適合的房間時，自動開設新房間
        const created = createNewRoom({
          ws,
          name: v.value,
          custom: msg.custom,
          trackId: msg.trackId,
          direction: msg.direction,
          laps: msg.laps,
          maxPlayers: msg.maxPlayers,
          aiFill: msg.aiFill !== false,
          isPublic: true,
        });
        if (!created.ok) return sendError(ws, created.code, created.message);
        break;
      }

      case 'reconnect': {
        const code = String(msg.code || '').trim().toUpperCase();
        const room = rooms.get(code);
        if (!room) return sendError(ws, 'RECONNECT_FAILED', '找不到原本的房間，可能已經結束');
        const res = room.reconnectPlayer(msg.playerId, msg.token, ws);
        if (!res.ok) return sendError(ws, res.code, res.message);
        ws.roomCode = room.code;
        ws.playerId = res.player.id;
        break;
      }

      case 'leave_room': {
        leaveCurrentRoom(ws, true);
        sendJson(ws, { type: 'left_room' });
        sendJson(ws, { type: 'room_list', rooms: getPublicRoomList(), serverTime: now });
        break;
      }

      case 'set_ready': {
        const room = rooms.get(ws.roomCode);
        if (!room) return;
        room.setReady(ws.playerId, !!msg.ready);
        break;
      }

      case 'update_profile': {
        const room = rooms.get(ws.roomCode);
        if (!room) return;
        const patch = {};
        if (typeof msg.name === 'string') {
          const v = validatePlayerId(msg.name);
          if (!v.ok) return sendError(ws, 'INVALID_NAME', v.error);
          patch.name = v.value;
        }
        if (msg.custom) patch.custom = msg.custom;
        const res = room.updateProfile(ws.playerId, patch);
        if (!res.ok) return sendError(ws, res.code, res.message);
        break;
      }

      case 'update_settings': {
        const room = rooms.get(ws.roomCode);
        if (!room) return;
        const res = room.updateSettings(ws.playerId, msg.settings || msg);
        if (!res.ok) return sendError(ws, res.code, res.message);
        break;
      }

      case 'start_race': {
        const room = rooms.get(ws.roomCode);
        if (!room) return;
        const res = room.startRace(ws.playerId, { allowFromResults: false });
        if (!res.ok) return sendError(ws, res.code, res.message);
        break;
      }

      case 'rematch': {
        const room = rooms.get(ws.roomCode);
        if (!room) return;
        const res = room.startRace(ws.playerId, { allowFromResults: true });
        if (!res.ok) return sendError(ws, res.code, res.message);
        break;
      }

      case 'return_lobby': {
        const room = rooms.get(ws.roomCode);
        if (!room) return;
        const res = room.returnToLobby(ws.playerId);
        if (!res.ok) return sendError(ws, res.code, res.message);
        break;
      }

      case 'chat': {
        const room = rooms.get(ws.roomCode);
        if (!room || !ws.playerId) return sendError(ws, 'NOT_IN_ROOM', '你不在任何房間中');
        const res = room.handleChat(ws.playerId, msg);
        if (!res.ok && res.code !== 'CHAT_EMPTY') sendError(ws, res.code, res.message);
        break;
      }

      case 'race_loaded': {
        // 客戶端回報本場賽道已載入完成（開賽前等待所有玩家載入用）
        const room = rooms.get(ws.roomCode);
        if (!room || !ws.playerId) return;
        room.markLoaded(ws.playerId);
        break;
      }

      case 'input': {
        const room = rooms.get(ws.roomCode);
        if (!room) return;
        room.setInput(ws.playerId, msg.seq, msg.input, msg.inputs);
        break;
      }
    }
  });

  ws.on('close', () => {
    clients.delete(ws);
    if (ws.roomCode) {
      leaveCurrentRoom(ws, false);
    }
  });

  ws.on('error', () => {
    // close handler will clean up
  });
});

// 固定步長模擬迴圈（與 RaceWorld.FIXED_DT = 1/60 對齊）
let lastTickMs = Date.now();
let accumulator = 0;
const simInterval = setInterval(() => {
  const now = Date.now();
  const dt = Math.min(0.25, (now - lastTickMs) / 1000);
  lastTickMs = now;
  accumulator += dt;
  let steps = 0;
  while (accumulator >= FIXED_DT && steps < 6) {
    for (const room of rooms.values()) {
      if (room.phase === 'racing') room.step();
    }
    accumulator -= FIXED_DT;
    steps++;
  }
  if (steps === 6) accumulator = 0;

  if (roomListDirty && now - lastRoomListPush > 250) {
    roomListDirty = false;
    lastRoomListPush = now;
    broadcastRoomListToBrowsers();
  }
}, Math.floor(1000 / TICK_RATE));

// 心跳與閒置清理
const hbInterval = setInterval(() => {
  const now = Date.now();
  for (const ws of clients) {
    if (now - ws.lastSeen > HEARTBEAT_TIMEOUT_MS) {
      ws.terminate();
      continue;
    }
    if (ws.readyState === 1) {
      try { ws.ping(); } catch { /* ignore */ }
    }
  }
  for (const [code, room] of [...rooms.entries()]) {
    room.sweepDisconnected(now);
    if (rooms.has(code) && now - room.lastActivity > ROOM_IDLE_TTL_MS && room.connectedCount === 0) {
      removeRoom(code);
    }
  }
}, HEARTBEAT_MS);

loadRecords();
server.listen(PORT, HOST, () => {
  console.log(`[椅子賽車多人伺服器] v${SERVER_VERSION} 啟動於 http://${HOST}:${PORT} (WebSocket: /ws)`);
  console.log(`[椅子賽車多人伺服器] 健康檢查: http://localhost:${PORT}/health`);
  console.log(`[椅子賽車多人伺服器] 允許來源: ${process.env.CORS_ORIGINS || '預設 (jinweihuang20.github.io, chair-racing.gwtech.org, localhost)'}`);
});

function shutdown() {
  clearInterval(simInterval);
  clearInterval(hbInterval);
  for (const ws of clients) {
    try { ws.close(1001, 'server shutdown'); } catch { /* ignore */ }
  }
  wss.close(() => {
    server.close(() => process.exit(0));
  });
  setTimeout(() => process.exit(0), 2000).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
