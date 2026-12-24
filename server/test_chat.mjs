// 房間聊天協定檢查（本機啟動伺服器，驗證轉發、驗證規則、歷史紀錄與房間隔離）
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import WebSocket from 'ws';

const PORT = 18799;
const WS_URL = 'ws://127.0.0.1:' + PORT + '/ws';
const dir = path.dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function startServer() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['index.js'], { cwd: dir, env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    const timer = setTimeout(() => reject(new Error('server start timeout')), 5000);
    child.stdout.on('data', (b) => { if (b.toString().includes('/health')) { clearTimeout(timer); resolve(child); } });
    child.stderr.on('data', (b) => process.stderr.write(b));
  });
}

function client() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(WS_URL, { headers: { Origin: 'https://jinweihuang20.github.io' } });
    const all = [];
    ws.on('message', (raw) => all.push(JSON.parse(raw.toString())));
    ws.on('open', () => resolve({
      ws, all,
      send: (o) => ws.send(JSON.stringify(o)),
      of: (type) => all.filter((m) => m.type === type),
      async wait(pred, label, ms = 3000) {
        const t0 = Date.now();
        while (Date.now() - t0 < ms) { const m = all.find(pred); if (m) return m; await sleep(25); }
        throw new Error('timeout ' + label);
      },
      close: () => ws.close(),
    }));
    ws.on('error', reject);
  });
}

const srv = await startServer();
try {
  const a = await client();
  const w = await a.wait((m) => m.type === 'welcome', 'welcome');
  assert.ok(Array.isArray(w.features) && w.features.includes('chat'));
  a.send({ type: 'create_room', name: '阿康', isPublic: false });
  const ja = await a.wait((m) => m.type === 'room_joined', 'a joined');
  await a.wait((m) => m.type === 'chat_history', 'a history');
  const b = await client();
  b.send({ type: 'join_room', code: ja.code, name: '阿珀' });
  const jb = await b.wait((m) => m.type === 'room_joined', 'b joined');
  const hb = await b.wait((m) => m.type === 'chat_history', 'b history');
  assert.ok(hb.messages.some((m) => m.kind === 'system' && m.code === 'JOIN'));
  // 另一個房間的旁觀者
  const c = await client();
  c.send({ type: 'create_room', name: '路人', isPublic: false });
  await c.wait((m) => m.type === 'room_joined', 'c joined');
  console.log('✓ welcome 宣告 chat，進房時收到聊天歷史（含系統通知）');

  await sleep(800);
  a.send({ type: 'chat', text: '  大家好 <b>哈囉</b>  ' });
  const m1 = await b.wait((m) => m.type === 'chat_message' && m.message.kind === 'text', 'b recv');
  assert.equal(m1.message.text, '大家好 <b>哈囉</b>');
  assert.equal(m1.message.name, '阿康');
  assert.equal(m1.message.playerId, ja.playerId);
  await a.wait((m) => m.type === 'chat_message' && m.message.kind === 'text', 'a echo');
  console.log('✓ 同房玩家收到訊息，發送者本人也收到，前後空白已去除');

  const before = a.of('chat_message').length;
  a.send({ type: 'chat', text: '太快' });
  const rl = await a.wait((m) => m.type === 'error' && m.code === 'CHAT_RATE_LIMIT', 'rate limit');
  assert.ok(rl);
  await sleep(800);
  a.send({ type: 'chat', text: '     ' });
  a.send({ type: 'chat', text: 123 });
  await sleep(200);
  assert.equal(a.of('chat_message').length, before);
  console.log('✓ 發送頻率限制生效，空白／非字串訊息不會轉發');

  a.send({ type: 'chat', text: '字'.repeat(120) });
  const m2 = await b.wait((m) => m.type === 'chat_message' && m.message.kind === 'text' && m.message.text.startsWith('字字'), 'truncate');
  assert.equal([...m2.message.text].length, 80);
  await sleep(800);
  b.send({ type: 'chat', quick: 'cheer' });
  const q = await a.wait((m) => m.type === 'chat_message' && m.message.kind === 'quick', 'quick');
  assert.equal(q.message.text, '加油！');
  assert.equal(q.message.name, '阿珀');
  await sleep(800);
  b.send({ type: 'chat', quick: 'nope' });
  await b.wait((m) => m.type === 'error' && m.code === 'CHAT_INVALID', 'invalid quick');
  console.log('✓ 超過 80 字截斷、快速短句由伺服器決定內容、未知快速訊息被拒');

  await sleep(1000);
  b.send({ type: 'update_profile', name: '阿妹' });
  await a.wait((m) => m.type === 'chat_message' && m.message.kind === 'system' && m.message.code === 'RENAME', 'rename system');
  console.log('✓ 系統通知（更名）也會進入聊天紀錄');

  // 重新連線取得歷史
  const d = await client();
  d.send({ type: 'reconnect', code: ja.code, playerId: jb.playerId, token: jb.token });
  await d.wait((m) => m.type === 'room_joined' && m.reconnected, 'reconnect');
  const hd = await d.wait((m) => m.type === 'chat_history', 'reconnect history');
  const texts = hd.messages.map((m) => m.text);
  assert.ok(texts.includes('大家好 <b>哈囉</b>') && texts.includes('加油！'));
  assert.ok(hd.messages.length <= 50);
  console.log('✓ 重新連線後可取得房間最近聊天紀錄（' + hd.messages.length + ' 則）');

  await sleep(300);
  assert.equal(c.of('chat_message').filter((m) => m.message.kind !== 'system').length, 0);
  assert.equal(c.of('chat_message').filter((m) => m.message.name === '阿康' || m.message.name === '阿珀' || m.message.name === '阿妹').length, 0);
  const e = await client();
  e.send({ type: 'chat', text: '不在房間' });
  await e.wait((m) => m.type === 'error' && m.code === 'NOT_IN_ROOM', 'not in room');
  console.log('✓ 其他房間收不到聊天，未進房者送聊天會被拒');

  // 比賽中也能聊天
  d.send({ type: 'set_ready', ready: true });
  await sleep(200);
  a.send({ type: 'start_race' });
  await a.wait((m) => m.type === 'race_start', 'race start');
  await sleep(800);
  d.send({ type: 'chat', quick: 'like' });
  await a.wait((m) => m.type === 'chat_message' && m.message.quick === 'like', 'race chat');
  console.log('✓ 比賽進行中可以聊天');
  console.log('ALL CHAT PROTOCOL CHECKS PASSED.');
} catch (err) {
  console.error('FAILED', err);
  process.exitCode = 1;
} finally {
  srv.kill();
}
