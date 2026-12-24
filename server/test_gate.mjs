
// 開賽前流程驗證：等待所有玩家載入 → 5 秒開場 → 倒數；含斷線與逾時
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import WebSocket from 'ws';

const PORT = 18799;
const WS_URL = 'ws://127.0.0.1:' + PORT + '/ws';
const dir = path.dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function startServer(env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['index.js'], { cwd: dir, env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    const timer = setTimeout(() => reject(new Error('server start timeout')), 5000);
    child.stdout.on('data', (b) => { if (b.toString().includes('/health')) { clearTimeout(timer); resolve(child); } });
    child.stderr.on('data', (b) => process.stderr.write(b));
  });
}
function client() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(WS_URL, { headers: { Origin: 'https://jinweihuang20.github.io' } });
    const msgs = [];
    ws.on('message', (raw) => msgs.push({ ...JSON.parse(raw.toString()), at: Date.now() }));
    const api = { ws, msgs, send: (o) => ws.send(JSON.stringify(o)), close: () => ws.close() };
    ws.on('open', () => resolve(api));
    ws.on('error', reject);
  });
}
async function waitMsg(c, pred, label, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const m = c.msgs.find(pred);
    if (m) return m;
    await sleep(20);
  }
  throw new Error('timeout ' + label);
}
const lastState = (c) => [...c.msgs].reverse().find((m) => m.type === 'state');

async function setupRoom(n) {
  const cs = [];
  for (let i = 0; i < n; i++) { const c = await client(); await waitMsg(c, (m) => m.type === 'welcome', 'welcome'); cs.push(c); }
  cs[0].send({ type: 'create_room', name: '房主' + Math.floor(Math.random() * 1000), roomName: '測試房', settings: { aiFill: false, maxPlayers: 4 } });
  const j = await waitMsg(cs[0], (m) => m.type === 'room_joined', 'created');
  for (let i = 1; i < n; i++) {
    cs[i].send({ type: 'join_room', code: j.code, name: '玩家' + i + Math.floor(Math.random() * 1000), custom: {} });
    await waitMsg(cs[i], (m) => m.type === 'room_joined', 'joined');
    cs[i].send({ type: 'set_ready', ready: true });
  }
  await sleep(200);
  cs[0].send({ type: 'start_race' });
  const starts = [];
  for (const c of cs) starts.push(await waitMsg(c, (m) => m.type === 'race_start', 'race_start'));
  return { cs, starts };
}

const srv = await startServer();
try {
  // 1. 三人：只有兩人載入完成時不開始；第三人載入後進入 5 秒開場，之後才倒數
  {
    const { cs, starts } = await setupRoom(3);
    assert.equal(starts[0].gate.stage, 'loading');
    cs[0].send({ type: 'race_loaded' });
    cs[1].send({ type: 'race_loaded' });
    await sleep(2500);
    assert.ok(!cs[0].msgs.some((m) => m.type === 'race_gate' && m.gate.stage === 'intro'), 'intro must not start early');
    assert.ok(!cs[0].msgs.some((m) => m.type === 'state' && m.s.ph !== 0), 'no racing');
    const st = lastState(cs[0]);
    if (st) assert.equal(st.s.cd, 3.6, 'countdown frozen while waiting');
    const g = [...cs[0].msgs].reverse().find((m) => m.type === 'race_gate');
    assert.equal(g.gate.loaded, 2); assert.equal(g.gate.total, 3);
    cs[2].send({ type: 'race_loaded' });
    const intro = await waitMsg(cs[0], (m) => m.type === 'race_gate' && m.gate.stage === 'intro', 'intro');
    await sleep(3000);
    const st2 = lastState(cs[0]);
    if (st2) assert.equal(st2.s.cd, 3.6, 'countdown frozen during intro');
    const go = await waitMsg(cs[0], (m) => m.type === 'race_gate' && m.gate.stage === 'go', 'go', 4000);
    const introDur = (go.at - intro.at) / 1000;
    assert.ok(introDur > 4.8 && introDur < 5.3, 'intro ~5s, got ' + introDur);
    await sleep(1200);
    const st3 = lastState(cs[0]);
    assert.ok(st3 && st3.s.cd < 3.6, 'countdown runs after intro');
    console.log('✓ 全員載入完成才進入 5 秒開場，開場結束才開始倒數（開場 ' + introDur.toFixed(2) + ' 秒）');
    cs.forEach((c) => c.close());
    await sleep(300);
  }
  // 2. 等待載入期間未載入的玩家斷線：不再等他
  {
    const { cs } = await setupRoom(3);
    cs[0].send({ type: 'race_loaded' });
    cs[1].send({ type: 'race_loaded' });
    await sleep(500);
    cs[2].close();
    const intro = await waitMsg(cs[0], (m) => m.type === 'race_gate' && m.gate.stage === 'intro', 'intro after disconnect', 3000);
    assert.ok(intro);
    console.log('✓ 等待載入期間有玩家斷線，其餘玩家載入完成即進入開場');
    cs[0].close(); cs[1].close();
    await sleep(300);
  }
  srv.kill();
  // 3. 逾時：有人一直不回報載入完成
  const srv2 = await startServer({ PRERACE_LOAD_TIMEOUT_MS: '3000' });
  try {
    const { cs } = await setupRoom(2);
    cs[0].send({ type: 'race_loaded' });
    const t0 = Date.now();
    const intro = await waitMsg(cs[0], (m) => m.type === 'race_gate' && m.gate.stage === 'intro', 'intro after timeout', 6000);
    assert.equal(intro.gate.timedOut, true);
    console.log('✓ 有玩家一直未回報載入完成時，等待逾時後仍會進入開場（' + ((intro.at - t0) / 1000).toFixed(2) + ' 秒）');
    cs.forEach((c) => c.close());
  } finally { srv2.kill(); }
  console.log('ALL PRE-RACE GATE CHECKS PASSED');
  process.exit(0);
} catch (e) {
  console.error('FAILED', e);
  srv.kill();
  process.exit(1);
}
