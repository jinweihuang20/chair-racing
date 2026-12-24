// 多人連線協定自動化驗證腳本（驗證 HTTP、CORS、Origin、遊戲 ID、跑跑卡丁車風房間列表、快速進房、開房/加入、準備、同步比賽、斷線 AI 代駕、重連、房主移交、房間清理）
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import WebSocket from 'ws';

const PORT = 18787;
const BASE = `http://127.0.0.1:${PORT}`;
const WS_URL = `ws://127.0.0.1:${PORT}/ws`;
const dir = path.dirname(fileURLToPath(import.meta.url));

function startServer() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['index.js'], {
      cwd: dir,
      env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const timer = setTimeout(() => reject(new Error('server start timeout')), 5000);
    child.stdout.on('data', (buf) => {
      if (buf.toString().includes('/health')) {
        clearTimeout(timer);
        resolve(child);
      }
    });
    child.stderr.on('data', (buf) => process.stderr.write(buf));
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`server exited ${code}`)); });
  });
}

function connectClient(origin = 'https://jinweihuang20.github.io') {
  return new Promise((resolve, reject) => {
    const headers = origin ? { Origin: origin } : {};
    const ws = new WebSocket(WS_URL, { headers });
    const inbox = [];
    const waiters = [];
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      const idx = waiters.findIndex((w) => w.pred(msg));
      if (idx >= 0) {
        const w = waiters.splice(idx, 1)[0];
        clearTimeout(w.timer);
        w.resolve(msg);
      } else {
        inbox.push(msg);
      }
    });
    const api = {
      ws,
      send(obj) { ws.send(JSON.stringify(obj)); },
      waitFor(pred, label = 'msg', ms = 4000) {
        const foundIdx = inbox.findIndex(pred);
        if (foundIdx >= 0) return Promise.resolve(inbox.splice(foundIdx, 1)[0]);
        return new Promise((res, rej) => {
          const timer = setTimeout(() => rej(new Error(`timeout waiting for ${label}`)), ms);
          waiters.push({ pred, resolve: res, timer });
        });
      },
      clear() { inbox.length = 0; },
      close() { return new Promise((r) => { ws.once('close', r); ws.close(); }); },
    };
    ws.on('open', () => resolve(api));
    ws.on('error', reject);
  });
}

async function run() {
  const srv = await startServer();
  const opened = [];
  try {
    // 1. HTTP /health & CORS
    const hRes = await fetch(`${BASE}/health`, { headers: { Origin: 'https://jinweihuang20.github.io' } });
    assert.equal(hRes.status, 200);
    assert.equal(hRes.headers.get('access-control-allow-origin'), 'https://jinweihuang20.github.io');
    const health = await hRes.json();
    assert.equal(health.ok, true);
    assert.equal(health.service, 'chair-racing-mp');
    console.log('✓ 1. /health 與 CORS (jinweihuang20.github.io) 通過');

    // 2. Origin rejection
    await assert.rejects(() => connectClient('https://evil.example.com'));
    console.log('✓ 2. 非授權 Origin 拒絕通過');

    // 3. Quick join with NO rooms -> auto-creates a room!
    const a = await connectClient(); opened.push(a);
    await a.waitFor((m) => m.type === 'welcome', 'welcome');

    // Invalid Player ID rejection
    a.send({ type: 'create_room', name: 'x', custom: {} });
    const bad1 = await a.waitFor((m) => m.type === 'error', 'short id err');
    assert.equal(bad1.code, 'INVALID_NAME');
    a.send({ type: 'create_room', name: '<b>hack</b>', custom: {} });
    const bad2 = await a.waitFor((m) => m.type === 'error', 'illegal chars err');
    assert.equal(bad2.code, 'INVALID_NAME');
    console.log('✓ 3. 遊戲 ID 驗證（過短/非法字元）通過');

    a.send({ type: 'quick_join', name: '辦公室椅王', custom: { chairType: 'gaming', riderIndex: 1, color: '#ff3333', helmet: 'fullFace' }, trackId: 'parking', aiFill: true });
    const aj = await a.waitFor((m) => m.type === 'room_joined', 'a quick_join create');
    assert.equal(aj.room.hostName, '辦公室椅王');
    assert.equal(aj.room.trackId, 'parking');
    assert.equal(aj.room.number, 1);
    const roomCode = aj.code;
    console.log(`✓ 4. 空大廳快速進房自動開房通過（No.001 #${roomCode}）`);

    // 4. Create a private (unlisted) room and verify room list shows ONLY public room
    const p = await connectClient(); opened.push(p);
    await p.waitFor((m) => m.type === 'welcome');
    p.send({ type: 'create_room', name: '私人房主', roomName: '秘密測試房', isPublic: false, trackId: 'rooftop', maxPlayers: 4 });
    const pj = await p.waitFor((m) => m.type === 'room_joined', 'private create');
    const privateCode = pj.code;

    const b = await connectClient(); opened.push(b);
    await b.waitFor((m) => m.type === 'welcome');
    b.send({ type: 'list_rooms' });
    const list1 = await b.waitFor((m) => m.type === 'room_list', 'room_list');
    assert.equal(list1.rooms.length, 1);
    assert.equal(list1.rooms[0].code, roomCode);
    assert.equal(list1.rooms[0].hostName, '辦公室椅王');
    assert.equal(list1.rooms[0].isJoinable, true);
    console.log('✓ 5. 跑跑卡丁車風房間列表（公開顯示/私人隱藏）通過');

    // 5. Duplicate ID rejection inside same room (case-insensitive check too)
    b.send({ type: 'join_room', code: roomCode, name: '辦公室椅王', custom: {} });
    const dupErr = await b.waitFor((m) => m.type === 'error', 'dup id');
    assert.equal(dupErr.code, 'DUPLICATE_NAME');
    console.log('✓ 6. 同房重複遊戲 ID 拒絕通過');

    // 6. Quick join picks the open public room
    b.send({ type: 'quick_join', name: 'Hunter_01', custom: { chairType: 'folding', riderIndex: 2, helmet: 'duck', accessory: 'duck', color: '#33aa66' } });
    const bj = await b.waitFor((m) => m.type === 'room_joined', 'b quick_join');
    assert.equal(bj.code, roomCode);
    assert.equal(bj.quickJoined, true);
    console.log('✓ 7. 快速進房自動配對至等待中公開房通過');

    // 7. Join private room by code check (player c)
    const c = await connectClient(); opened.push(c);
    await c.waitFor((m) => m.type === 'welcome');
    c.send({ type: 'join_room', code: privateCode, name: '訪客小陳', custom: { chairType: 'office' } });
    const cj = await c.waitFor((m) => m.type === 'room_joined', 'c join private');
    assert.equal(cj.code, privateCode);
    await c.waitFor((m) => m.type === 'room_state');
    // Host leaves private room -> host migration to c!
    p.send({ type: 'leave_room' });
    await p.waitFor((m) => m.type === 'left_room');
    const cMigrated = await c.waitFor((m) => m.type === 'room_state' && m.room.players.some((x) => x.id === cj.playerId && x.isHost), 'host migration');
    assert.equal(cMigrated.room.hostId, cj.playerId);
    console.log('✓ 8. 私人房房號加入與房主離開移交通過');

    // Leave private room -> verify room cleanup
    c.send({ type: 'leave_room' });
    await c.waitFor((m) => m.type === 'left_room');
    const prCheck = await fetch(`${BASE}/rooms/${privateCode}`);
    assert.equal(prCheck.status, 404);
    console.log('✓ 9. 全員離開後房間自動清理通過');

    // 8. Lobby settings + ready check + synchronized start
    a.clear(); b.clear();
    a.send({ type: 'update_settings', settings: { trackId: 'rooftop', laps: 2, maxPlayers: 4, aiFill: true } });
    const rsB = await b.waitFor((m) => m.type === 'room_state' && m.room.trackId === 'rooftop' && m.room.laps === 2, 'settings sync');
    assert.equal(rsB.room.maxPlayers, 4);

    // Host tries starting before B is ready -> blocked
    a.send({ type: 'start_race' });
    const notReadyErr = await a.waitFor((m) => m.type === 'error', 'not ready');
    assert.equal(notReadyErr.code, 'NOT_READY');

    // B readies up -> Host starts!
    b.send({ type: 'set_ready', ready: true });
    await a.waitFor((m) => m.type === 'room_state' && m.room.players.every((x) => x.ready), 'all ready');

    // Third player tries joining while maxPlayers=4 -> OK first, fill up room test? Let's start race directly to verify RACE_IN_PROGRESS too!
    a.send({ type: 'start_race' });
    const [sa, sb] = await Promise.all([
      a.waitFor((m) => m.type === 'race_start', 'a race_start'),
      b.waitFor((m) => m.type === 'race_start', 'b race_start'),
    ]);
    assert.equal(sa.config.racers.length, 4); // 2 humans + 2 AI
    assert.equal(sa.config.racers.find((r) => r.id === aj.playerId).custom.riderIndex, 1);
    assert.equal(sb.config.racers.find((r) => r.id === bj.playerId).custom.riderIndex, 2);
    assert.equal(sa.config.multiplayer, true);
    assert.equal(sa.gate && sa.gate.stage, 'loading'); // 開賽後先等待所有玩家載入
    a.send({ type: 'race_loaded' });
    b.send({ type: 'race_loaded' });
    await a.waitFor((m) => m.type === 'race_gate' && m.gate.stage === 'intro', 'intro', 3000);
    console.log('✓ 10. 大廳設定同步、準備檢查、AI 補位與賽車裝備同步開賽通過');

    // Late joiner rejected during active race
    c.send({ type: 'join_room', code: roomCode, name: '遲到選手', custom: {} });
    const raceErr = await c.waitFor((m) => m.type === 'error', 'race in progress');
    assert.equal(raceErr.code, 'RACE_IN_PROGRESS');
    console.log('✓ 11. 比賽進行中阻擋中途加入通過');

    // 9. Verify room list shows racing status
    const rListDuring = await (await fetch(`${BASE}/rooms`)).json();
    assert.equal(rListDuring.rooms[0].phase, 'racing');
    assert.equal(rListDuring.rooms[0].isJoinable, false);

    // 10. Wait for countdown (3.0s) to finish & drive forward with alternating feet
    const goSnap = await a.waitFor((m) => m.type === 'state' && m.s.ph === 1, 'go racing', 12000);
    const aStart = goSnap.s.rs.find((r) => r[0] === aj.playerId);
    const startX = aStart[1], startZ = aStart[2];
    for (let i = 0; i < 6; i++) {
      a.send({ type: 'input', seq: i + 1, input: { leftFoot: i % 2 === 0 ? 1 : 0, rightFoot: i % 2 === 1 ? 1 : 0, brake: 0, drift: 0 } });
      await new Promise((r) => setTimeout(r, 120));
    }
    const movedSnap = await b.waitFor((m) => m.type === 'state' && m.s.tm > 0.6 && m.ack[aj.playerId] >= 4, 'moved state', 4000);
    const aMoved = movedSnap.s.rs.find((r) => r[0] === aj.playerId);
    const dist = Math.hypot(aMoved[1] - startX, aMoved[2] - startZ);
    assert.ok(dist > 0.5, `expected player A to move, dist=${dist}`);
    console.log(`✓ 12. 雙人即時同步與輸入確認通過（移動距離 ${dist.toFixed(2)}m，ack=${movedSnap.ack[aj.playerId]}）`);

    // 11. Mid-race disconnect -> AI takeover -> reconnect with token
    await b.close();
    const aiTakeover = await a.waitFor((m) => {
      if (m.type !== 'state') return false;
      const br = m.s.rs.find((r) => r[0] === bj.playerId);
      return br && br[40] === 1 && br[41] === 1; // isAI=1, disconnected=1
    }, 'ai takeover', 3000);
    assert.ok(aiTakeover);
    console.log('✓ 13. 比賽中斷線自動由 AI 暫代駕駛通過');

    const b2 = await connectClient(); opened.push(b2);
    await b2.waitFor((m) => m.type === 'welcome');
    b2.send({ type: 'reconnect', code: roomCode, playerId: bj.playerId, token: bj.token });
    const reJoined = await b2.waitFor((m) => m.type === 'room_joined' && m.reconnected === true, 'reconnected');
    const reRace = await b2.waitFor((m) => m.type === 'race_start' && m.resumed === true, 'resumed race');
    assert.equal(reJoined.playerId, bj.playerId);
    assert.equal(reRace.yourId, bj.playerId);
    const resumedSnap = await a.waitFor((m) => {
      if (m.type !== 'state') return false;
      const br = m.s.rs.find((r) => r[0] === bj.playerId);
      return br && br[40] === 0 && br[41] === 0;
    }, 'control restored', 3000);
    assert.ok(resumedSnap);
    console.log('✓ 14. 斷線重連恢復房間、比賽狀態與控制權通過');

    // Clean exit
    for (const cl of opened) {
      if (cl.ws.readyState === WebSocket.OPEN) await cl.close();
    }
    console.log('\nALL 14 MULTIPLAYER PROTOCOL CHECKS PASSED.');
  } finally {
    srv.kill('SIGTERM');
  }
}

run().catch((e) => {
  console.error('TEST FAILED:', e);
  process.exit(1);
});
