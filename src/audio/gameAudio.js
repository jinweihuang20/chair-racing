// 椅上拉力賽遊戲音效：用與預覽相同的 Web Audio 合成程式，在載入時以 OfflineAudioContext 算出 11 段聲音，
// 再依遊戲事件播放。iOS Safari 規定 AudioContext 必須在使用者第一次點擊／觸控後才能啟動，
// 因此在第一次 pointerdown／touchend／keydown 時建立並 resume AudioContext。

import { renderSfx, SFX_NAMES, SFX_SAMPLE_RATE } from './sfxSynth.js';
import { postProcessSfx } from './sfxPost.js';

const SFX_BASE = import.meta.env.BASE_URL || './';
// 使用外部 CC0 實錄／成品音效覆蓋合成聲；載入失敗時自動退回原本的合成音效
const SFX_FILE_OVERRIDES = {
  chair_collision: 'audio/sfx/collision.mp3', // OpenGameArt qubodup (CC0)
  wall_hit: 'audio/sfx/collision.mp3',        // 同來源，撞牆時音高略降做出區別
  finish_fanfare: 'audio/sfx/finish.mp3',     // OpenGameArt MintoDog Best (CC0)
};

const VOL = {
  light_push: 0.22, strong_push: 1.0, // 踩地聲要比背景音樂小
  rolling_loop: 0.25, drift_skid: 0.8,
  chair_collision: 0.9, wall_hit: 0.85,
  countdown_beep: 0.9, go: 1.0,
  lap_chime: 0.9, finish_fanfare: 0.95,
  ui_click: 0.7,
};
const OTHER_GAIN = 0.45;       // 其他選手（AI／其他玩家）的聲音
const OTHER_MAX_DIST = 30;     // 其他選手超過此距離（公尺）就不播
const PUSH_MIN_GAP = 0.07;     // 同一位選手兩次踩地聲的最短間隔（秒）
const HIT_COOLDOWN = 0.12;     // 同一位選手連續碰撞聲的最短間隔（秒）

export function createGameAudio() {
  const AC = window.AudioContext || window.webkitAudioContext;
  const buffers = {};
  let ctx = null;
  let master = null;
  let unlocked = false;
  let preparing = null;
  let hidden = false;
  let volume = 1;            // 設定「音效音量」0～1（主音量倍率）

  // 循環聲
  let roll = null;   // { src, gain }
  let drift = null;  // { src, gain, active }
  const driftLoop = { start: 0, end: 0 };

  const pushState = new Map(); // id -> { L, R, last }
  const hitLast = new Map();

  function now() { return performance.now() / 1000; }

  // ---------- 準備：離線算出 11 段聲音 ----------
  function prepare() {
    if (preparing) return preparing;
    preparing = (async () => {
      const OC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      if (!OC) return;
      for (const name of SFX_NAMES) {
        try {
          const buf = await renderSfx(name, OC);
          const data = postProcessSfx(name, buf.getChannelData(0), buf.sampleRate);
          // 用一般 AudioBuffer 存放，播放時由 AudioContext 自動重新取樣
          const out = new AudioBuffer({ length: data.length, numberOfChannels: 1, sampleRate: buf.sampleRate || SFX_SAMPLE_RATE });
          out.copyToChannel(data, 0);
          buffers[name] = out;
        } catch (e) {
          console.warn('[audio] 音效產生失敗', name, e);
        }
      }
      if (buffers.drift_skid) findDriftLoop(buffers.drift_skid);
      // 載入外部音效覆蓋（同一檔案只抓與解碼一次）
      const byPath = new Map();
      for (const [name, rel] of Object.entries(SFX_FILE_OVERRIDES)) {
        if (!byPath.has(rel)) byPath.set(rel, []);
        byPath.get(rel).push(name);
      }
      const decodeBuf = (decCtx, arr) => new Promise((resolve, reject) => {
        const r = decCtx.decodeAudioData(arr, resolve, reject);
        if (r && typeof r.then === 'function') r.then(resolve, reject);
      });
      await Promise.all([...byPath.entries()].map(async ([rel, names]) => {
        try {
          const res = await fetch(SFX_BASE + rel);
          if (!res.ok) throw new Error('HTTP ' + res.status);
          const arr = await res.arrayBuffer();
          const decCtx = ctx || new OC(1, 1, SFX_SAMPLE_RATE);
          const decoded = await decodeBuf(decCtx, arr);
          if (decoded) {
            for (const name of names) buffers[name] = decoded;
          }
        } catch (e) {
          console.warn('[audio] 外部音效載入失敗，沿用合成聲', rel, e);
        }
      }));
    })();
    return preparing;
  }

  // 漂移聲約 1 秒：取中段持續的部分作為循環區間，讓漂移期間可以一直持續。
  // 在候選範圍內挑一組「都在往上的零交越、且接縫前後波形最接近」的循環點，減少接縫聲。
  function findDriftLoop(buf) {
    const d = buf.getChannelData(0), sr = buf.sampleRate, dur = buf.duration;
    const zcNear = (t) => {
      const c = Math.floor(t * sr), w = Math.floor(0.03 * sr);
      let best = -1;
      for (let i = Math.max(1, c - w); i < Math.min(d.length - 1, c + w); i++) {
        if (d[i - 1] <= 0 && d[i] > 0 && (best < 0 || Math.abs(i - c) < Math.abs(best - c))) best = i;
      }
      return best < 0 ? c : best;
    };
    const L = 64;
    const corr = (a, b) => {
      let ma = 0, mb = 0;
      for (let k = 0; k < L; k++) { ma += d[a + k]; mb += d[b + k]; }
      ma /= L; mb /= L;
      let sab = 0, saa = 0, sbb = 0;
      for (let k = 0; k < L; k++) { const x = d[a + k] - ma, y = d[b + k] - mb; sab += x * y; saa += x * x; sbb += y * y; }
      return sab / (Math.sqrt(saa * sbb) || 1);
    };
    let best = null;
    for (let ts = 0.10; ts <= 0.25; ts += 0.005) {
      for (let te = Math.min(0.75, dur - 0.3); te <= Math.min(0.88, dur - 0.15); te += 0.005) {
        const a = zcNear(ts), b = zcNear(te);
        if (b - a < 0.2 * sr || a < L || b + L >= d.length) continue;
        const jump = Math.abs(d[b - 1] - d[a]);
        const score = jump - 0.05 * corr(b - L, a - L);
        if (!best || score < best.score) best = { score, a, b };
      }
    }
    driftLoop.start = best ? best.a / sr : 0.15;
    driftLoop.end = best ? best.b / sr : Math.max(0.35, dur - 0.25);
  }

  // ---------- iOS：第一次使用者操作後啟動，並在背景切回時自動恢復 ----------
  let needsRecovery = false;
  let resumeFailedAt = 0;

  function createContext() {
    if (!AC) return false;
    try { ctx = new AC(); } catch (e) { ctx = null; return false; }
    master = ctx.createGain();
    master.gain.value = volume;
    // 多個聲音疊在一起時避免爆音
    let tail = master;
    if (ctx.createDynamicsCompressor) {
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -6; comp.knee.value = 6; comp.ratio.value = 8;
      comp.attack.value = 0.003; comp.release.value = 0.15;
      master.connect(comp); tail = comp;
    }
    tail.connect(ctx.destination);
    ctx.onstatechange = () => {
      if (!ctx) return;
      if (ctx.state === 'running') {
        needsRecovery = false;
        resumeFailedAt = 0;
      } else if (ctx.state === 'interrupted' || ctx.state === 'suspended') {
        needsRecovery = true;
      }
    };
    return true;
  }

  function playSilentKick() {
    if (!ctx) return;
    try {
      const b = ctx.createBuffer(1, 1, ctx.sampleRate);
      const s = ctx.createBufferSource(); s.buffer = b; s.connect(ctx.destination); s.start(0);
    } catch (e) { /* 忽略 */ }
  }

  function tryResume() {
    if (!ctx || hidden) return;
    if (ctx.state === 'running') { needsRecovery = false; return; }
    try {
      const p = ctx.resume();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          if (ctx && ctx.state === 'running') { needsRecovery = false; resumeFailedAt = 0; }
        }).catch(() => {
          resumeFailedAt = performance.now();
        });
      }
    } catch (e) {
      resumeFailedAt = performance.now();
    }
  }

  function unlock() {
    if (!AC) return;
    hidden = document.hidden;
    if (!ctx || ctx.state === 'closed') {
      if (!createContext()) return;
    } else if (ctx.state !== 'running') {
      // iOS Safari 從背景切回後，舊 AudioContext 有時會卡在 interrupted/suspended 且 resume() 無效；
      // 若前一次嘗試已超過 350ms 仍未恢復，在使用者手勢中重建一個新的 AudioContext
      const stuck = needsRecovery && resumeFailedAt > 0 && (performance.now() - resumeFailedAt > 350);
      if (stuck) {
        stopLoops(0);
        try { ctx.close(); } catch (e) { /* 忽略 */ }
        ctx = null; master = null;
        if (!createContext()) return;
      } else {
        if (!resumeFailedAt) resumeFailedAt = performance.now();
        tryResume();
      }
    }
    // iOS 需要在手勢中實際播放一次才會真正解鎖
    playSilentKick();
    unlocked = true;
  }

  const gestureOpts = { capture: true, passive: true };
  const onGesture = () => {
    if (!unlocked || !ctx || ctx.state !== 'running' || needsRecovery) unlock();
  };
  window.addEventListener('touchstart', onGesture, gestureOpts);
  window.addEventListener('touchend', onGesture, gestureOpts);
  window.addEventListener('pointerdown', onGesture, gestureOpts);
  window.addEventListener('mousedown', onGesture, gestureOpts);
  window.addEventListener('click', onGesture, gestureOpts);
  window.addEventListener('keydown', onGesture, gestureOpts);

  const onForeground = () => {
    hidden = document.hidden;
    if (hidden) {
      stopLoops(0.02);
      needsRecovery = true;
      // 注意：iOS Safari 切背景會自動把 AudioContext 轉成 interrupted，
      // 在 visibilitychange 裡主動呼叫 ctx.suspend() 容易觸發 WebKit 死鎖導致回來永遠沒聲音，
      // 因此改由停止循環音效＋暫停背景音樂，交給系統處理背景暫停。
      return;
    }
    if (ctx && unlocked) {
      resumeFailedAt = performance.now();
      tryResume();
      playSilentKick();
    }
  };
  document.addEventListener('visibilitychange', onForeground);
  window.addEventListener('pageshow', onForeground);
  window.addEventListener('focus', onForeground);

  function ready() { return !!(ctx && unlocked && ctx.state === 'running' && !hidden); }

  // ---------- 播放 ----------
  function play(name, gain = 1, rate = 1) {
    const buf = buffers[name];
    if (!buf || !ready() || gain <= 0.001) return null;
    const s = ctx.createBufferSource();
    s.buffer = buf;
    s.playbackRate.value = rate;
    const g = ctx.createGain();
    g.gain.value = gain * (VOL[name] ?? 1);
    s.connect(g); g.connect(master);
    s.start();
    s.onended = () => { try { s.disconnect(); g.disconnect(); } catch (e) {} };
    return s;
  }

  function makeLoop(name) {
    const buf = buffers[name];
    if (!buf || !ctx) return null;
    const src = ctx.createBufferSource();
    src.buffer = buf; src.loop = true;
    const gain = ctx.createGain(); gain.gain.value = 0;
    src.connect(gain); gain.connect(master);
    src.start();
    return { src, gain };
  }

  function setGain(node, v, tc) {
    const t = ctx.currentTime;
    node.gain.cancelScheduledValues(t);
    node.gain.setTargetAtTime(v, t, tc);
  }

  function stopLoops(tc = 0.08) {
    if (!ctx) return;
    if (roll) setGain(roll.gain, 0, tc);
    if (drift) { setGain(drift.gain, 0, tc); drift.active = false; }
  }

  function otherGain(r, me) {
    if (!me || r.id === me.id) return 1;
    const d = Math.hypot(r.x - me.x, r.z - me.z);
    if (d >= OTHER_MAX_DIST) return 0;
    return OTHER_GAIN * (1 - d / OTHER_MAX_DIST);
  }

  // ---------- 對外 ----------
  function uiClick() { play('ui_click', 1); }

  // 選單按鈕：一般 <button>，但排除比賽中的觸控操作鍵（左腳／右腳／煞車／漂移）
  document.addEventListener('click', (e) => {
    const t = e.target;
    if (!t || !t.closest) return;
    const b = t.closest('button, [role="button"], .tbtn, .track-card, .item-card, .opt-card, .card');
    if (!b || b.disabled) return;
    if (b.closest('#touch') || b.classList.contains('tbtn')) return;
    uiClick();
  }, true);

  function resetRace() {
    pushState.clear();
    hitLast.clear();
    stopLoops(0.05);
  }

  function handleEvents(events, world, localId) {
    if (!events || !events.length) return;
    const me = world.racers.find((r) => r.id === localId);
    for (const e of events) {
      switch (e.type) {
        case 'countdown':
          if (e.value >= 1) play('countdown_beep');
          break;
        case 'go':
          play('go');
          break;
        case 'collision': {
          const mine = e.a === localId || e.b === localId;
          let g = 1;
          if (!mine) {
            const ra = world.racers.find((r) => r.id === e.a);
            g = ra ? otherGain(ra, me) : 0;
          }
          const key = 'c' + e.a + '|' + e.b;
          if (now() - (hitLast.get(key) || -1) < HIT_COOLDOWN) break;
          hitLast.set(key, now());
          const k = Math.min(1, Math.max(0.35, (e.impulse || 0) / 6));
          play('chair_collision', g * k);
          break;
        }
        case 'wall': {
          const r = world.racers.find((x) => x.id === e.id);
          const g = e.id === localId ? 1 : (r ? otherGain(r, me) : 0);
          const key = 'w' + e.id;
          if (now() - (hitLast.get(key) || -1) < HIT_COOLDOWN) break;
          hitLast.set(key, now());
          const k = Math.min(1, Math.max(0.35, (e.impulse || 0) / 8));
          play('wall_hit', g * k, 0.88);
          break;
        }
        case 'lap':
          if (e.id === localId && e.lap < world.laps) play('lap_chime');
          break;
        case 'finish':
          if (e.id === localId) play('finish_fanfare');
          break;
        default:
          break;
      }
    }
  }

  // 每幀更新：踩地（由踩地計時器偵測，多人模式伺服器不轉送 push 事件）、滾輪循環、漂移循環
  function update(world, localId, { active = true } = {}) {
    if (!world) { stopLoops(); return; }
    const me = world.racers.find((r) => r.id === localId);
    const t = now();
    const racing = world.phase === 'racing' || world.phase === 'finished';

    for (const r of world.racers) {
      let st = pushState.get(r.id);
      if (!st) { st = { L: r.pushL, R: r.pushR, last: -1 }; pushState.set(r.id, st); continue; }
      for (const f of ['L', 'R']) {
        const prev = st[f], cur = r['push' + f];
        const started = cur >= 0 && (prev < 0 || cur < prev - 1e-4);
        st[f] = cur;
        if (!started || !active || !racing) continue;
        if (t - st.last < PUSH_MIN_GAP) continue;
        st.last = t;
        const g = r.id === localId ? 1 : otherGain(r, me);
        play('light_push', g); // 每次踩地都用同一個聲音（輕踩地）
      }
    }

    if (!ctx || !ready()) return;

    // 滾輪滾動：自己的椅子移動時循環，音量與音高隨速度，停下就停
    if (buffers.rolling_loop && !roll) roll = makeLoop('rolling_loop');
    if (roll) {
      let v = 0, rate = 1;
      if (active && me && world.phase !== 'countdown') {
        const sp = Math.hypot(me.vx || 0, me.vz || 0);
        if (sp > 0.3) {
          const k = Math.min(1, sp / 18);
          v = (0.25 + 0.75 * k) * VOL.rolling_loop;
          rate = 0.85 + 0.35 * k;
        }
      }
      setGain(roll.gain, v, v > 0 ? 0.08 : 0.12);
      roll.src.playbackRate.setTargetAtTime(rate, ctx.currentTime, 0.15);
    }

    // 漂移側滑：自己的椅子處於側滑狀態期間持續播放
    if (buffers.drift_skid && !drift) {
      drift = makeLoop('drift_skid');
      if (drift) { drift.src.loopStart = driftLoop.start; drift.src.loopEnd = driftLoop.end; drift.active = false; }
    }
    if (drift) {
      const on = !!(active && me && world.phase !== 'countdown' && me.driftActive && me.driftSide
        && Math.hypot(me.vx || 0, me.vz || 0) > 1.0);
      if (on && !drift.active) {
        // 重新從頭播放，保留原本的起始音
        try { drift.src.stop(); } catch (e) {}
        drift = makeLoop('drift_skid');
        drift.src.loopStart = driftLoop.start; drift.src.loopEnd = driftLoop.end;
      }
      drift.active = on;
      const sp = me ? Math.hypot(me.vx || 0, me.vz || 0) : 0;
      setGain(drift.gain, on ? VOL.drift_skid * (0.6 + 0.4 * Math.min(1, sp / 15)) : 0, on ? 0.04 : 0.07);
    }
  }

  let prevNitroOn = false;
  let prevPerfect = false;
  let prevExitBoost = false;
  let prevSlip = false;
  function whoosh(kind) {
    if (!ready()) return;
    const dur = kind === 'start' ? 0.38 : 0.55;
    const n = Math.ceil(ctx.sampleRate * dur);
    const buf = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) {
      const u = i / n;
      const env = Math.sin(Math.PI * Math.min(1, u * 1.15)) * (1 - u * 0.35);
      d[i] = (Math.random() * 2 - 1) * env;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.setValueAtTime(kind === 'start' ? 700 : 420, ctx.currentTime);
    f.frequency.exponentialRampToValueAtTime(kind === 'start' ? 1800 : 2400, ctx.currentTime + dur * 0.7);
    f.Q.value = 0.8;
    const g = ctx.createGain();
    g.gain.value = kind === 'start' ? 0.10 : 0.12;
    src.connect(f); f.connect(g); g.connect(master);
    src.start();
    src.onended = () => { try { src.disconnect(); f.disconnect(); g.disconnect(); } catch (e) {} };
  }

  const baseUpdate = update;
  function updateWithBoost(world, localId, opts) {
    baseUpdate(world, localId, opts);
    if (!world) { prevNitroOn = false; prevPerfect = false; prevExitBoost = false; prevSlip = false; return; }
    const me = world.racers.find((r) => r.id === localId);
    const nitroOn = !!(me && (me.nitroTimer || 0) > 0);
    const perfect = !!(me && me.perfectStarted && ((me.perfectStartTimer || 0) > 0 || world.phase === 'countdown'));
    if (nitroOn && !prevNitroOn) whoosh('nitro');
    if (perfect && !prevPerfect) whoosh('start');
    const exitOn = !!(me && (me.exitBoostTimer || 0) > 0);
    if (exitOn && !prevExitBoost) whoosh('start');
    const slipOn = !!(me && me.slipBoost);
    if (slipOn && !prevSlip) whoosh('start');
    prevNitroOn = nitroOn;
    prevPerfect = perfect;
    prevExitBoost = exitOn;
    prevSlip = slipOn;
  }

  prepare();

  // 設定音效音量（0～1），平滑過渡。分頁隱藏時是暫停整個 AudioContext，回來後仍維持使用者設定的音量。
  function setVolume(v) {
    const n = Number(v);
    volume = Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 1;
    if (!master || !ctx) return;
    try {
      const t = ctx.currentTime;
      master.gain.cancelScheduledValues(t);
      if (ctx.state === 'running') master.gain.setTargetAtTime(volume, t, 0.03);
      else master.gain.setValueAtTime(volume, t);
    } catch (e) {
      master.gain.value = volume;
    }
  }

  return { update: updateWithBoost, handleEvents, resetRace, unlock, setVolume, buffers, get context() { return ctx; } };
}
