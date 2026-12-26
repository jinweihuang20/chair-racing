// 椅上拉力賽背景音樂：每條賽道一首，比賽期間循環播放；非比賽畫面（選單、車庫、大廳、等候室、結算等）循環播放選單音樂。
// 與音效共用同一個 AudioContext（由 gameAudio 在第一次點擊／觸控後建立並解鎖），
// 因此 iOS Safari 的解鎖規則與音效相同；分頁隱藏時 gameAudio 會 suspend AudioContext，音樂也會一起暫停。
// 音樂直接接到輸出，不經過音效的壓縮器，音量固定比音效低。
// 音樂檔載入或解碼失敗時只是沒有音樂，不影響遊戲。

const MUSIC_FILES = {
  office: 'audio/music/office.m4a',   // 辦公室：Dizzy Racing
  parking: 'audio/music/parking.m4a', // 地下停車場：Darkness Road [Remake]
  rooftop: 'audio/music/rooftop.m4a', // 頂樓：Hot Roadway
  akina: 'audio/music/akina.m4a',     // 秋名山（正向／反向同一首）：Fever Stadium
  akagi: 'audio/music/akagi.m4a',     // 赤城山（正向／反向同一首）：Blossom Mountain [Remake] (Climax)
  shuto: 'audio/music/parking.m4a',   // 東京首都高 C1：沿用 Darkness Road [Remake]（夜間飆速氛圍）
  warehouse: 'audio/music/office.m4a', // 居家倉儲大賣場：沿用 Dizzy Racing（室內輕快氛圍）
  menu: 'audio/music/menu.m4a',       // 非比賽畫面：Funky Menu Loop
};
const MUSIC_GAIN = 0.32;   // 音樂音量（音效主音量為 1），避免蓋過踩地聲
const FADE_IN = 0.8;       // 淡入秒數
const FADE_OUT = 0.6;      // 淡出秒數
const base = import.meta.env.BASE_URL || './';

export function createGameMusic(gameAudio) {
  const buffers = new Map();  // trackId -> AudioBuffer（解碼後保留，重賽不必再解碼）
  const loading = new Map();  // trackId -> Promise
  const failedFor = new Map(); // trackId -> 載入失敗的 session（同一場比賽不重試，下一場再試）
  let bus = null;
  let busCtx = null;
  let current = null;     // 正在播放：{ trackId, session, src, gain, startedAt, offset, buffer }
  let pausedAt = null;    // 暫停時保留的位置：{ trackId, session, offset }
  let wanted = null;      // { trackId, session, mode: 'play' | 'pause' }
  let volume = 1;         // 設定「背景音樂音量」0～1；實際匯流排增益為 MUSIC_GAIN * volume

  function decode(ctx, data) {
    return new Promise((resolve, reject) => {
      // 同時支援 Promise 與舊式 callback 寫法
      const r = ctx.decodeAudioData(data, resolve, reject);
      if (r && typeof r.then === 'function') r.then(resolve, reject);
    });
  }

  function load(trackId, session) {
    if (buffers.has(trackId) || loading.has(trackId)) return;
    const ctx = gameAudio.context;
    if (!ctx) return;
    const p = (async () => {
      const res = await fetch(base + MUSIC_FILES[trackId]);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.arrayBuffer();
      const buf = await decode(ctx, data);
      if (!buf) throw new Error('decode failed');
      buffers.set(trackId, buf);
      // 只保留目前這首與正在播放／需要的那首解碼後資料（每首解碼後約 10～50 MB），避免手機記憶體累積。
      // 若這首載入完成時已經換成別首（例如選單音樂載入中就開始比賽），保留需要的那首，丟掉這首過期的資料。
      const keep = new Set([trackId]);
      if (wanted) keep.add(wanted.trackId);
      if (current) keep.add(current.trackId);
      if (wanted && wanted.trackId !== trackId) keep.delete(trackId);
      for (const k of [...buffers.keys()]) if (!keep.has(k)) buffers.delete(k);
    })().catch((e) => {
      console.warn('[music] 背景音樂載入失敗', trackId, e);
      failedFor.set(trackId, session);
    }).finally(() => { loading.delete(trackId); });
    loading.set(trackId, p);
  }

  function ensureBus(ctx) {
    if (bus && busCtx === ctx) return bus;
    bus = ctx.createGain();
    bus.gain.value = MUSIC_GAIN * volume;
    bus.connect(ctx.destination);
    busCtx = ctx;
    return bus;
  }

  // 停止目前播放的音樂；keepOffset 為 true 時記住播放位置供暫停後接續
  function stopCurrent(fade, keepOffset) {
    if (!current) return null;
    const c = current;
    current = null;
    const ctx = busCtx;
    let offset = c.offset;
    try {
      const t = ctx.currentTime;
      if (keepOffset) offset = (c.offset + Math.max(0, t - c.startedAt)) % c.buffer.duration;
      if (fade > 0) {
        c.gain.gain.cancelScheduledValues(t);
        c.gain.gain.setTargetAtTime(0, t, fade / 4);
        c.src.stop(t + fade + 0.1);
      } else {
        c.src.stop();
      }
    } catch (e) { /* 已停止 */ }
    return offset;
  }

  function startCurrent(trackId, session, buffer, offset) {
    const ctx = gameAudio.context;
    const out = ensureBus(ctx);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const gain = ctx.createGain();
    const t = ctx.currentTime;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(1, t + FADE_IN);
    src.connect(gain);
    gain.connect(out);
    const off = ((offset % buffer.duration) + buffer.duration) % buffer.duration;
    src.start(0, off);
    src.onended = () => { try { src.disconnect(); gain.disconnect(); } catch (e) {} };
    current = { trackId, session, src, gain, startedAt: t, offset: off, buffer };
  }

  // 每幀呼叫。mode：'play' 播放、'pause' 暫停（保留位置）、'stop' 停止（下次從頭播放）
  function update(trackId, session, mode) {
    try {
      if (!trackId || !MUSIC_FILES[trackId] || !session || mode === 'stop') wanted = null;
      else wanted = { trackId, session, mode: mode === 'pause' ? 'pause' : 'play' };
      tick();
    } catch (e) {
      console.warn('[music] 背景音樂更新失敗', e);
    }
  }

  function tick() {
    if (!wanted) {
      stopCurrent(FADE_OUT, false);
      pausedAt = null;
      return;
    }
    const { trackId, session, mode } = wanted;
    // 換了比賽或換了賽道：停掉舊的，從頭開始
    if (current && (current.session !== session || current.trackId !== trackId)) stopCurrent(0.25, false);
    if (pausedAt && (pausedAt.session !== session || pausedAt.trackId !== trackId)) pausedAt = null;

    if (mode === 'pause') {
      if (current) {
        const offset = stopCurrent(0.2, true);
        pausedAt = { trackId, session, offset: offset || 0 };
      }
      return;
    }

    // 分頁隱藏時暫停音樂並保留播放位置，切回前景時自然接續
    const ctx = gameAudio.context;
    if (document.hidden || !ctx || ctx.state !== 'running') {
      if (current) {
        const offset = stopCurrent(0.08, true);
        pausedAt = { trackId: current ? current.trackId : trackId, session, offset: offset || 0 };
      }
      return;
    }
    // 若 gameAudio 因 iOS 背景恢復重建了 AudioContext，丟棄舊 Context 的節點並在新 Context 上接續播放
    if (busCtx && busCtx !== ctx) {
      if (current) {
        const offset = stopCurrent(0, true);
        pausedAt = { trackId, session, offset: offset || 0 };
      }
      bus = null;
      busCtx = null;
    }
    if (current) return;

    const buffer = buffers.get(trackId);
    if (!buffer) {
      if (failedFor.get(trackId) === session) return;
      load(trackId, session);
      return;
    }
    const offset = pausedAt && pausedAt.session === session && pausedAt.trackId === trackId ? pausedAt.offset : 0;
    pausedAt = null;
    startCurrent(trackId, session, buffer, offset);
  }

  // 設定背景音樂音量（0～1），平滑過渡；0 時完全靜音。AudioContext 尚未建立時先記住，建立匯流排時套用。
  function setVolume(v) {
    const n = Number(v);
    volume = Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 1;
    if (!bus || !busCtx) return;
    const target = MUSIC_GAIN * volume;
    try {
      const t = busCtx.currentTime;
      bus.gain.cancelScheduledValues(t);
      if (busCtx.state === 'running') bus.gain.setTargetAtTime(target, t, 0.03);
      else bus.gain.setValueAtTime(target, t);
    } catch (e) {
      bus.gain.value = target;
    }
  }

  return { update, setVolume };
}
