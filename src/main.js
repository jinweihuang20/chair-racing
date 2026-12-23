import * as THREE from 'three';
import './ui/style.css';
import { TRACKS, Track } from './sim/track.js';
import { RaceWorld } from './sim/world.js';
import { CHAIR_TYPES, WHEEL_OPTIONS, MATERIALS, ACCESSORIES, COLOR_PRESETS, DEFAULT_CUSTOM, sanitizeCustom, deriveStats } from './sim/chairs.js';
import { createSession } from './session/index.js';
import { Controls } from './input/controls.js';
import { RaceRenderer } from './render/raceRenderer.js';
import { buildChair, disposeObject } from './render/chairModel.js';
import { buildEnvironment } from './render/trackMesh.js';
import { preloadRiders } from './render/riders.js';
import { prepareSceneForRender } from './render/prepare.js';
import { prefetchSceneAssets, prefetchOtherTracks, ALL_TRACK_IDS, waitForTextures } from './render/assets.js';

const SAVE_KEY = 'chair-racing:save:v1';

function loadSave() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (raw) {
      const d = JSON.parse(raw);
      return { custom: sanitizeCustom(d.custom), trackId: TRACKS[d.trackId] ? d.trackId : 'office', best: d.best || {} };
    }
  } catch (e) { /* 忽略損毀的存檔 */ }
  return { custom: { ...DEFAULT_CUSTOM }, trackId: 'office', best: {} };
}
function persist() {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (e) { /* 無痕模式等 */ }
}
const save = loadSave();

const app = document.getElementById('app');
app.innerHTML = `
  <div id="loading">載入中…</div>
  <div id="menu" class="screen hidden">
    <div class="brand"><h1>椅子<span>賽車</span></h1><p>坐穩了，椅背朝前，雙腳交替踩地往前衝！踩左腳往左轉、踩右腳往右轉。</p></div>
    <div class="menu-bottom">
      <div class="panel">
        <div class="label">選擇賽道</div>
        <div class="track-select" id="trackSelect"></div>
        <div class="track-desc" id="trackDesc"></div>
      </div>
      <div class="menu-buttons">
        <button class="btn primary" id="btnStart">開始比賽</button>
        <button class="btn" id="btnGarage">椅子與改裝</button>
      </div>
    </div>
  </div>
  <div id="garage" class="screen hidden">
    <div class="panel garage-panel">
      <h2>椅子與改裝</h2>
      <div class="row"><div class="label">椅子</div><div id="chairOpts" class="row" style="margin:0"></div></div>
      <div class="chair-desc" id="chairDesc"></div>
      <div class="stats" id="statsBars"></div>
      <div class="row"><div class="label">輪子</div><div id="wheelOpts" class="row" style="margin:0"></div></div>
      <div class="row"><div class="label">材質</div><div id="matOpts" class="row" style="margin:0"></div></div>
      <div class="row"><div class="label">椅面顏色</div><div id="colorOpts" class="row" style="margin:0"></div><input type="color" id="colorPick" /></div>
      <div class="row"><div class="label">配件</div><div id="accOpts" class="row" style="margin:0"></div></div>
      <div class="row"><div class="label">衣服顏色</div><div id="riderOpts" class="row" style="margin:0"></div></div>
      <div class="garage-actions"><button class="btn" id="btnGarageBack">返回</button><button class="btn primary" id="btnGarageStart">開始比賽</button></div>
    </div>
  </div>
  <div id="hud" class="screen hidden">
    <div class="hud-top">
      <div class="hud-box pos"><span id="posNum">1</span><small id="posTotal">/6</small><div class="label" style="margin:2px 0 0">名次</div></div>
      <div class="hud-box lapinfo">
        <div>圈數 <b id="lapNum">1/3</b></div>
        <div>時間 <b id="timeNum">0:00.000</b></div>
        <div>本圈 <b id="curLap">0:00.000</b></div>
        <div>最佳 <b id="bestLap">--</b></div>
      </div>
    </div>
    <button class="btn pause-btn" id="btnPause">❚❚</button>
    <div class="standings" id="standings"></div>
    <canvas class="minimap" id="minimap" width="280" height="280"></canvas>
    <div class="speedo"><div class="kmh" id="speedNum">0</div><div class="unit">km/h</div></div>
    <div class="center-msg hidden" id="centerMsg"></div>
    <div class="warn-msg hidden" id="wrongWay">逆走！</div>
  </div>
  <div class="push-hint hidden" id="pushHint"></div>
  <div id="touch">
    <div class="tbtn footL" data-touch="leftFoot"><span>左腳</span><small>◀ 左轉</small></div>
    <div class="tbtn footR" data-touch="rightFoot"><span>右腳</span><small>右轉 ▶</small></div>
    <div class="tbtn brake" data-touch="brake">煞車</div>
    <div class="tbtn drift" data-touch="drift">漂移</div>
  </div>
  <div id="pause" class="screen hidden">
    <div class="panel results-panel" style="width:min(360px,100%)">
      <h2>暫停</h2>
      <div class="help" style="margin-bottom:12px">鍵盤：Q/Z 左腳踩地（往左轉）、E/X 右腳踩地（往右轉）。左右交替踩大致直走並加速，重複踩同一隻腳就往那邊轉；按住不放只會踩一次。↓/S 煞車、空白鍵 漂移、Esc 暫停</div>
      <div class="garage-actions" style="flex-direction:column">
        <button class="btn primary" id="btnResume">繼續</button>
        <button class="btn" id="btnRestart">重新開始</button>
        <button class="btn" id="btnQuit">回到主選單</button>
      </div>
    </div>
  </div>
  <div id="results" class="screen hidden">
    <div class="panel results-panel">
      <h2 id="resultsTitle">比賽結果</h2>
      <div class="sub" id="resultsSub"></div>
      <table><thead><tr><th>名次</th><th>選手</th><th>椅子</th><th>總時間</th><th>最佳單圈</th></tr></thead><tbody id="resultsBody"></tbody></table>
      <div class="garage-actions">
        <button class="btn" id="btnResultsMenu">回到主選單</button>
        <button class="btn" id="btnResultsGarage">改裝</button>
        <button class="btn primary" id="btnAgain">再來一場</button>
      </div>
    </div>
  </div>
`;

const $ = (id) => document.getElementById(id);

// ---------- 手機遊玩時關閉瀏覽器觸控手勢 ----------
// 比賽中（body.playing）：擋掉雙指縮放、雙擊放大、長按選單/放大鏡、選取文字。
// 遊戲按鈕用 pointerdown 觸發，不受影響；選單與改裝畫面不攔截，維持原本操作。
(() => {
  const playing = () => document.body.classList.contains('playing');
  const stop = (e) => { if (playing() && e.cancelable) e.preventDefault(); };
  for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(ev, stop, { passive: false });
  document.addEventListener('touchmove', (e) => { if (playing() && e.touches && e.touches.length > 1 && e.cancelable) e.preventDefault(); }, { passive: false });
  // 雙擊放大交給 touch-action: none 處理；不攔截 touchend，避免影響左右腳快速交替點擊
  document.addEventListener('dblclick', stop, { passive: false });
  document.addEventListener('contextmenu', stop);
  document.addEventListener('selectstart', stop);
})();
const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;

// ---------- 渲染器 ----------
const canvas = document.createElement('canvas');
app.prepend(canvas);
const renderer = new THREE.WebGLRenderer({ canvas, antialias: !isTouch, powerPreference: 'high-performance' });
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, 1, 0.05, 800);
const raceRenderer = new RaceRenderer(renderer, scene, camera);
raceRenderer.baseFov = 62;

function resize() {
  const w = innerWidth, h = innerHeight;
  const maxPR = isTouch ? 1.5 : 2;
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, maxPR));
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.baseAspect = w / h;
  camera.fov = w / h < 1 ? 74 : 62;
  raceRenderer.portrait = w / h < 1;
  raceRenderer.baseFov = camera.fov;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

// ---------- 狀態 ----------
let state = 'loading'; // menu | garage | race | pause | results
let session = null;
let envKey = null;
// 目前場景實際是哪一條賽道（比賽中 envKey 會清成 null，但場景本身仍保留）
let envTrackId = null;
let envPrepared = false;
let showChair = null;
let showAngle = 0;
let paused = false;
let resultsShown = false;
// 準備場景期間為 true：主迴圈不推進比賽、也不另外畫畫面，載入畫面一直蓋著
let preparing = false;
let loadingToken = 0;
function showLoading() { loadingToken++; $('loading').classList.remove('hidden'); }
function hideLoading() { $('loading').classList.add('hidden'); }

// 把展示用椅子擺成選單/改裝畫面第一幀的樣子（與主迴圈相同的擺法）
function poseShowScene() {
  if (!showChair) return;
  const base = showChair.userData.baseHeading || 0;
  const orbit = state === 'garage' ? showAngle : showAngle * 0.6;
  // 椅背朝前：展示的椅子也轉 180 度，讓騎士面向鏡頭、椅背朝賽道前方
  showChair.rotation.y = base + Math.PI;
  const cx = showChair.position.x, cz = showChair.position.z;
  const radius = state === 'garage' ? 2.6 : 4.2;
  // 從椅子前方繞到側邊展示
  const a = base + Math.PI * 0.8 + Math.sin(orbit) * 0.6;
  const portrait = innerWidth / innerHeight < 1;
  const rr = portrait ? radius * 1.35 : radius;
  camera.position.set(cx + Math.sin(a) * rr, state === 'garage' ? 1.25 : 1.9, cz + Math.cos(a) * rr);
  camera.lookAt(cx, state === 'garage' && portrait ? -0.6 : 0.75, cz);
  if (raceRenderer.sun) {
    const d = raceRenderer.cfg.sun.dir;
    raceRenderer.sun.position.set(cx + d[0] * 30, d[1] * 30, cz + d[2] * 30);
    raceRenderer.sun.target.position.set(cx, 0, cz);
  }
  const showRider = showChair.userData.rider;
  if (showRider && showRider.userData.keepFeetAboveFloor) showRider.userData.keepFeetAboveFloor();
}

// 選單/改裝畫面：椅子與場景都放好後，準備完成才收起載入畫面
async function finishShowScreen() {
  const token = loadingToken;
  preparing = true;
  try {
    poseShowScene();
    await prepareSceneForRender(renderer, scene, camera, { skipRender: envPrepared });
    preparedEnvs.add(envTrackId);
    envPrepared = false;
  } catch (e) {
    console.warn('場景準備失敗', e);
  } finally {
    preparing = false;
    if (token === loadingToken) hideLoading();
  }
}
const controls = new Controls($('touch'));

function show(id) {
  for (const s of ['menu', 'garage', 'hud', 'pause', 'results']) $(s).classList.toggle('hidden', s !== id && !(id === 'race' && s === 'hud') && !(id === 'pause' && s === 'hud'));
}

// ---------- 選單 UI ----------
function renderTrackSelect() {
  const box = $('trackSelect');
  box.innerHTML = '';
  for (const t of Object.values(TRACKS)) {
    const b = document.createElement('button');
    b.className = 'track-card' + (t.id === save.trackId ? ' selected' : '');
    const best = save.best[t.id];
    b.innerHTML = `<b>${t.name}</b><small>${t.laps} 圈${best ? '・最佳 ' + fmtTime(best) : ''}</small>`;
    b.onclick = async () => {
      save.trackId = t.id; persist(); renderTrackSelect();
      if (envKey === t.id) return;
      // 立刻蓋上載入畫面，並擋住背景預先建立，整個切換期間獨佔場景
      foregroundWaiting++;
      foregroundTrack = t.id;
      showLoading();
      try {
        await withEnvLock(async () => {
          await ensureEnvironment(t.id);
          await finishShowScreen();
        });
      } finally { foregroundWaiting--; }
    };
    box.appendChild(b);
  }
  $('trackDesc').textContent = TRACKS[save.trackId].desc;
}

function chipGroup(container, options, current, onPick, labelFn = (o) => o.name) {
  container.innerHTML = '';
  for (const o of Object.values(options)) {
    const b = document.createElement('button');
    b.className = 'chip' + (o.id === current ? ' selected' : '');
    b.textContent = labelFn(o);
    b.onclick = () => onPick(o.id);
    container.appendChild(b);
  }
}
function swatches(container, current, onPick) {
  container.innerHTML = '';
  for (const c of COLOR_PRESETS) {
    const b = document.createElement('button');
    b.className = 'swatch' + (c.toLowerCase() === current.toLowerCase() ? ' selected' : '');
    b.style.background = c;
    b.onclick = () => onPick(c);
    container.appendChild(b);
  }
}

function renderGarage() {
  const c = save.custom;
  chipGroup($('chairOpts'), CHAIR_TYPES, c.chairType, (id) => { c.chairType = id; onCustomChanged(); });
  chipGroup($('wheelOpts'), WHEEL_OPTIONS, c.wheel, (id) => { c.wheel = id; onCustomChanged(); });
  chipGroup($('matOpts'), MATERIALS, c.material, (id) => { c.material = id; onCustomChanged(); });
  chipGroup($('accOpts'), ACCESSORIES, c.accessory, (id) => { c.accessory = id; onCustomChanged(); });
  swatches($('colorOpts'), c.color, (col) => { c.color = col; onCustomChanged(); });
  swatches($('riderOpts'), c.riderColor, (col) => { c.riderColor = col; onCustomChanged(); });
  $('colorPick').value = c.color;
  $('chairDesc').textContent = CHAIR_TYPES[c.chairType].desc;
  const st = deriveStats(c);
  const rows = [
    ['極速', (st.maxSpeed - 18) / 12],
    ['踩地推力', (st.pushMul * st.accel - 9) / 8],
    ['操控', (st.turnRate - 1.5) / 1.6],
    ['抓地', (st.grip - 5) / 5],
  ];
  $('statsBars').innerHTML = rows.map(([n, v]) => `<span>${n}</span><div class="bar"><i style="width:${Math.round(Math.max(0.08, Math.min(1, v)) * 100)}%"></i></div>`).join('');
}
$('colorPick').addEventListener('input', (e) => { save.custom.color = e.target.value; onCustomChanged(); });

function onCustomChanged() {
  persist();
  renderGarage();
  rebuildShowChair();
}

function rebuildShowChair() {
  if (showChair) { scene.remove(showChair); disposeObject(showChair); }
  showChair = buildChair(save.custom);
  scene.add(showChair);
  placeShowChair();
}
let showTrack = null;
function placeShowChair() {
  if (!showChair || !showTrack) return;
  const p = showTrack.pointAtS(showTrack.length - 6, -showTrack.halfWidth * 0.42);
  showChair.position.set(p.x, 0, p.z);
  showChair.userData.baseHeading = p.heading;
}

// ---------- 背景預先建立其他賽道 ----------
// 第一次切換到某條賽道時，除了下載，還要建立場景幾何、產生環境光照貼圖、編譯著色器、上傳貼圖與陰影貼圖，
// 這些在第一次都會花時間。選單出現後，趁閒置在背景把其他賽道的場景先建好並準備好渲染，
// 建好的場景收進 raceRenderer 的快取，使用者切換時直接拿出來用。
// 背景作業期間 preparing = true，主迴圈不會畫畫面，準備時畫到離屏目標，所以畫面不會閃到別條賽道。
let envLock = Promise.resolve();
function withEnvLock(fn) {
  const run = envLock.then(fn, fn);
  envLock = run.catch(() => {});
  return run;
}
let bgTarget = null;
const preparedEnvs = new Set();
let prewarmStarted = false;
// 有使用者操作（切換賽道、開始比賽、回選單等）在排隊或進行中時 > 0，背景預先建立要讓路
let foregroundWaiting = 0;
// 使用者操作要前往的賽道；背景作業若剛好正在建立這條賽道，停下時直接把它留在場景中交給使用者的操作
let foregroundTrack = null;
function foreground(fn) {
  foregroundWaiting++;
  return withEnvLock(fn).finally(() => { foregroundWaiting--; });
}
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

// 使用者的操作（切換賽道、開始比賽、回選單等）進行中或已排隊時為 true。
// 背景預先建立會在每個步驟之間檢查，一旦使用者操作進來，就在目前這一步結束後停下並交還場景，
// 不會讓使用者的操作等到整條賽道都預先建完。已經建好的部分保留在快取中，之後接著準備。
const fgBusy = () => foregroundWaiting > 0;
const later = () => new Promise((r) => setTimeout(r, 0));
// 背景作業中途停下的賽道：已經建立但還沒準備完成渲染
const partialEnvs = new Map();

// 在背景把目前放在場景中的賽道準備到可以直接顯示：等貼圖、編譯著色器、上傳貼圖、離屏畫一幀、畫到畫布一幀。
// 每個步驟之間讓出主執行緒並檢查使用者操作。回傳 true 表示準備完成。
async function bgPrepareTrack(trackId, track) {
  if (fgBusy()) return false;
  if (showChair) showChair.visible = true;
  showTrack = track;
  placeShowChair();
  poseShowScene();
  await waitForTextures();
  if (fgBusy()) return false;
  await later();
  if (fgBusy()) return false;
  await renderer.compileAsync(scene, camera);
  if (fgBusy()) return false;
  await later();
  if (fgBusy()) return false;
  if (!bgTarget) bgTarget = new THREE.WebGLRenderTarget(Math.max(1, canvas.width), Math.max(1, canvas.height), { depthBuffer: true });
  // 離屏畫一幀（暫時關閉視錐剔除、顯示隱藏物件），建立幾何資料、陰影貼圖等，不會畫到畫面上
  {
    const hidden = [], culled = [];
    scene.traverse((o) => { if (o.visible === false) { hidden.push(o); o.visible = true; } });
    scene.traverse((o) => { if (o.frustumCulled) { culled.push(o); o.frustumCulled = false; } });
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(bgTarget);
    try { renderer.render(scene, camera); } finally {
      renderer.setRenderTarget(prev);
      for (const o of hidden) o.visible = false;
      for (const o of culled) o.frustumCulled = true;
    }
  }
  if (fgBusy()) return false;
  await later();
  if (fgBusy()) return false;
  // 畫到渲染目標時用的著色器版本和畫到畫面（含色調映射、輸出色彩空間）不同，
  // 所以再直接畫到畫布一次，讓畫面用的著色器也先完成首次使用。
  // 這次繪製和把原本場景畫回畫布之間不會交還控制權給瀏覽器，使用者不會看到別條賽道閃過。
  renderer.render(scene, camera);
  preparedEnvs.add(trackId);
  partialEnvs.delete(trackId);
  return true;
}

async function prewarmTrack(trackId) {
  if (fgBusy()) return;
  if (preparedEnvs.has(trackId)) return;
  if (state !== 'menu' && state !== 'garage') return;
  if (!raceRenderer.envGroup || !envTrackId) return;
  const prevTrack = envTrackId;
  if (prevTrack === trackId) return;
  const showVisible = showChair ? showChair.visible : false;
  const savedTrack = showTrack;
  preparing = true;
  let track = null;
  try {
    raceRenderer.parkEnv();
    if (raceRenderer.restoreEnv(trackId)) {
      // 之前中途停下、已經建立好的場景，直接接著準備
      track = partialEnvs.get(trackId) || new Track(TRACKS[trackId]);
    } else {
      track = new Track(TRACKS[trackId]);
      await raceRenderer.load({ track, racers: [] });
    }
    partialEnvs.set(trackId, track);
    await bgPrepareTrack(trackId, track);
  } catch (e) {
    console.warn('背景預先建立賽道失敗', e);
  } finally {
    // 使用者剛好要切到這條賽道：直接留在場景中交給使用者的操作，不必先放回原本的場景再換回來
    const handOver = foregroundWaiting > 0 && foregroundTrack === trackId && !!raceRenderer.envGroup && raceRenderer.envTrackId === trackId && state !== 'race';
    if (handOver) {
      envTrackId = trackId;
      if (showChair) showChair.visible = showVisible;
      placeShowChair();
      preparing = false;
    } else {
    // 把背景建立的賽道收進快取，放回原本的場景
    if (raceRenderer.envGroup && raceRenderer.envTrackId === trackId) raceRenderer.parkEnv();
    if (!raceRenderer.envGroup) raceRenderer.restoreEnv(prevTrack);
    envTrackId = prevTrack;
    showTrack = savedTrack;
    if (showChair) showChair.visible = showVisible;
    placeShowChair();
    poseShowScene();
    renderer.render(scene, camera);
    preparing = false;
    }
  }
}

async function prewarmOtherTracks() {
  if (prewarmStarted) return;
  prewarmStarted = true;
  // 其他賽道的檔案在背景下載，不必等下載完才開始建立場景（建立時本來就會等自己需要的檔案）
  prefetchOtherTracks(save.trackId).catch(() => {});
  // 讓選單先畫出幾幀再開始
  await nextFrame(); await nextFrame();
  const todo = ALL_TRACK_IDS.slice();
  while (todo.length) {
    // 使用者正在切換賽道、開始比賽或離開選單時，背景作業讓路，等使用者的操作完成再繼續
    if (foregroundWaiting > 0 || (state !== 'menu' && state !== 'garage')) { await nextFrame(); continue; }
    const id = todo.shift();
    if (preparedEnvs.has(id)) continue;
    await withEnvLock(() => prewarmTrack(id));
    // 因使用者操作而中途停下、或暫時無法建立時，排回佇列之後再做；連續失敗太多次就放棄，避免一直重試
    if (!preparedEnvs.has(id)) {
      const n = (prewarmTries.get(id) || 0) + 1;
      prewarmTries.set(id, n);
      if (n < 20) todo.push(id);
    }
    await nextFrame();
  }
}
const prewarmTries = new Map();

async function ensureEnvironment(trackId) {
  if (envKey === trackId) return;
  showLoading();
  // 比賽結束回到選單時，若還是同一條賽道就沿用比賽中的場景，不必重建
  const reuse = envTrackId === trackId && !!raceRenderer.envGroup;
  if (!reuse) raceRenderer.clear();
  if (showChair) { scene.remove(showChair); }
  showTrack = new Track(TRACKS[trackId]);
  const fakeWorld = { track: showTrack, racers: [] };
  await raceRenderer.load(fakeWorld, { reuseEnv: reuse });
  envTrackId = trackId;
  envKey = trackId;
  if (showChair) scene.add(showChair);
  placeShowChair();
  envPrepared = preparedEnvs.has(trackId);
  // 載入畫面由呼叫端在整個畫面（含展示椅子）準備完成後才收起
}

// ---------- 流程 ----------
async function goMenu() {
  foregroundWaiting++;
  foregroundTrack = save.trackId;
  showLoading();
  try { await withEnvLock(goMenuLocked); } finally { foregroundWaiting--; }
  prewarmOtherTracks();
}
async function goMenuLocked() {
  preparing = true;
  state = 'menu';
  endRace();
  await ensureEnvironment(save.trackId);
  if (!showChair) rebuildShowChair(); else { showChair.visible = true; placeShowChair(); }
  renderTrackSelect();
  show('menu');
  await finishShowScreen();
  $('touch').classList.remove('show');
  $('pushHint').classList.add('hidden');
  document.body.classList.remove('playing');
}
async function goGarage() {
  foregroundWaiting++;
  foregroundTrack = save.trackId;
  showLoading();
  try { await withEnvLock(goGarageLocked); } finally { foregroundWaiting--; }
}
async function goGarageLocked() {
  preparing = true;
  state = 'garage';
  endRace();
  await ensureEnvironment(save.trackId);
  if (!showChair) rebuildShowChair(); else showChair.visible = true;
  renderGarage();
  show('garage');
  await finishShowScreen();
}

function endRace() {
  if (session) {
    session.dispose();
    session = null;
  }
  paused = false;
}

async function startRace() {
  foregroundWaiting++;
  foregroundTrack = save.trackId;
  showLoading();
  try { await withEnvLock(startRaceLocked); } finally { foregroundWaiting--; }
}
async function startRaceLocked() {
  preparing = true;
  state = 'race';
  resultsShown = false;
  paused = false;
  endRace();
  show('race');
  if (showChair) showChair.visible = false;
  // 選單已經載好同一條賽道的場景時直接沿用，只換上參賽的椅子，開始比賽不必重建整個場景
  const reuse = envTrackId === save.trackId && !!raceRenderer.envGroup;
  if (!reuse) raceRenderer.clear();
  envKey = null;
  const config = RaceWorld.singlePlayerConfig({ trackId: save.trackId, custom: save.custom, opponents: 5, seed: (Math.random() * 1e9) | 0 });
  session = createSession(config);
  try {
    await raceRenderer.load(session.world, { reuseEnv: reuse });
    envTrackId = save.trackId;
    // 先把椅子、騎士擺到起跑位置並設定追尾鏡頭，再準備渲染
    raceRenderer.update(0, 1, 'race');
    raceRenderer.hideNearCamera('race');
    await prepareSceneForRender(renderer, scene, camera);
  } catch (e) {
    console.warn('場景準備失敗', e);
  }
  // 場景全部準備好之後才開始倒數、收起載入畫面
  session.start();
  preparing = false;
  hideLoading();
  $('touch').classList.toggle('show', isTouch);
  document.body.classList.add('playing');
  $('centerMsg').classList.add('hidden');
  lastMsg = '';
}

$('btnStart').onclick = startRace;
$('btnGarage').onclick = goGarage;
$('btnGarageBack').onclick = goMenu;
$('btnGarageStart').onclick = startRace;
$('btnPause').onclick = () => togglePause();
$('btnResume').onclick = () => togglePause(false);
$('btnRestart').onclick = startRace;
$('btnQuit').onclick = goMenu;
$('btnAgain').onclick = startRace;
$('btnResultsMenu').onclick = goMenu;
$('btnResultsGarage').onclick = goGarage;

function togglePause(force) {
  if (state !== 'race' && state !== 'pause') return;
  paused = force === undefined ? !paused : force;
  state = paused ? 'pause' : 'race';
  $('pause').classList.toggle('hidden', !paused);
  $('touch').classList.toggle('show', isTouch && !paused);
}
controls.onAnyKey = (code) => {
  if (code === 'Escape' || code === 'KeyP') togglePause();
  if (code === 'Enter' && state === 'results') startRace();
};

// ---------- HUD ----------
function fmtTime(t) {
  if (!t && t !== 0) return '--';
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(3).padStart(6, '0')}`;
}

let lastMsg = '';
let hintHtml = '';
function updatePushHint(world, p) {
  const el = $('pushHint');
  const racing = state === 'race' && !p.finished && (world.phase === 'countdown' || world.time < 7);
  el.classList.toggle('hidden', !racing);
  if (!racing) return;
  const txt = isTouch ? '「左腳」往左、「右腳」往右；左右交替點就直走前進' : 'Q 左腳往左、E 右腳往右；左右交替按就直走前進';
  const html = txt + '<span class="feet"><i class="' + (p.pushL >= 0 ? 'on' : '') + '"></i><i class="' + (p.pushR >= 0 ? 'on' : '') + '"></i></span>';
  if (html !== hintHtml) { hintHtml = html; el.innerHTML = html; }
}
function setCenter(msg) {
  if (msg === lastMsg) return;
  lastMsg = msg;
  const el = $('centerMsg');
  if (!msg) el.classList.add('hidden');
  else { el.textContent = msg; el.classList.remove('hidden'); }
}

function updateHUD(world) {
  const p = world.racers[0];
  $('posNum').textContent = p.position;
  $('posTotal').textContent = '/' + world.racers.length;
  const lapShown = Math.max(1, Math.min(world.laps, p.lap + 1));
  $('lapNum').textContent = `${p.finished ? world.laps : lapShown}/${world.laps}`;
  $('timeNum').textContent = fmtTime(p.finished ? p.finishTime : world.time);
  $('curLap').textContent = fmtTime(world.phase === 'countdown' ? 0 : (p.finished ? p.lastLap : world.time - p.lapStartTime));
  $('bestLap').textContent = p.bestLap ? fmtTime(p.bestLap) : '--';
  $('speedNum').textContent = Math.round(Math.hypot(p.vx, p.vz) * 3.6);
  $('wrongWay').classList.toggle('hidden', !p.wrongWay);
  updatePushHint(world, p);

  if (world.phase === 'countdown') {
    const n = Math.ceil(world.countdown - 0.6);
    setCenter(String(Math.max(1, n)));
  } else if (world.time < 1.0 && world.phase === 'racing') setCenter('出發！');
  else if (p.finished) setCenter('完賽！');
  else setCenter('');

  const st = $('standings');
  st.innerHTML = world.getStandings().map((r) => `<div class="${r.isAI ? '' : 'me'}">${r.position}. <span class="dot" style="background:${r.custom.color}"></span>${r.name}</div>`).join('');
  drawMinimap(world);
}

function drawMinimap(world) {
  const c = $('minimap');
  const g = c.getContext('2d');
  const W = c.width;
  g.clearRect(0, 0, W, W);
  const t = world.track;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < t.n; i++) { minX = Math.min(minX, t.x[i]); maxX = Math.max(maxX, t.x[i]); minZ = Math.min(minZ, t.z[i]); maxZ = Math.max(maxZ, t.z[i]); }
  const pad = 24;
  const sc = Math.min((W - pad * 2) / (maxX - minX), (W - pad * 2) / (maxZ - minZ));
  const ox = (W - (maxX - minX) * sc) / 2, oz = (W - (maxZ - minZ) * sc) / 2;
  const X = (x) => ox + (x - minX) * sc, Z = (z) => oz + (z - minZ) * sc;
  g.fillStyle = 'rgba(10,12,16,0.45)';
  g.beginPath(); g.roundRect(0, 0, W, W, 20); g.fill();
  g.strokeStyle = 'rgba(255,255,255,0.75)';
  g.lineWidth = 7;
  g.beginPath();
  for (let i = 0; i <= t.n; i += 3) { const k = i % t.n; if (i === 0) g.moveTo(X(t.x[k]), Z(t.z[k])); else g.lineTo(X(t.x[k]), Z(t.z[k])); }
  g.closePath(); g.stroke();
  const p0 = t.pointAtS(0);
  g.strokeStyle = '#e0b050'; g.lineWidth = 4;
  g.beginPath(); g.moveTo(X(p0.x + p0.nx * t.halfWidth), Z(p0.z + p0.nz * t.halfWidth)); g.lineTo(X(p0.x - p0.nx * t.halfWidth), Z(p0.z - p0.nz * t.halfWidth)); g.stroke();
  for (const r of [...world.racers].reverse()) {
    g.fillStyle = r.isAI ? r.custom.color : '#ffd36b';
    g.beginPath(); g.arc(X(r.x), Z(r.z), r.isAI ? 6 : 9, 0, Math.PI * 2); g.fill();
    g.strokeStyle = r.isAI ? '#fff' : '#000'; g.lineWidth = 2; g.stroke();
  }
}

function showResults(world) {
  resultsShown = true;
  state = 'results';
  const p = world.racers[0];
  const names = ['冠軍！', '第 2 名', '第 3 名', '第 4 名', '第 5 名', '第 6 名'];
  $('resultsTitle').textContent = p.position === 1 ? '🏆 冠軍！' : `比賽結束・${names[p.position - 1]}`;
  const best = save.best[save.trackId];
  let note = '';
  if (p.bestLap && (!best || p.bestLap < best)) { save.best[save.trackId] = p.bestLap; persist(); note = '・刷新最佳單圈！'; }
  $('resultsSub').textContent = `${TRACKS[save.trackId].name}・${world.laps} 圈${note}`;
  $('resultsBody').innerHTML = world.getStandings().map((r) => `<tr class="${r.isAI ? '' : 'me'}"><td>${r.position}</td><td>${r.name}</td><td><span class="dot" style="background:${r.custom.color}"></span>${CHAIR_TYPES[r.custom.chairType].name}</td><td>${r.finished ? fmtTime(r.finishTime) : '比賽中'}</td><td>${r.bestLap ? fmtTime(r.bestLap) : '--'}</td></tr>`).join('');
  show('results');
  $('hud').classList.remove('hidden');
  $('touch').classList.remove('show');
  document.body.classList.remove('playing');
}

// ---------- 主迴圈 ----------
let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (preparing) return;

  if ((state === 'menu' || state === 'garage') && showChair) {
    showAngle += dt * 0.45;
    const base = showChair.userData.baseHeading || 0;
    const orbit = state === 'garage' ? showAngle : showAngle * 0.6;
    // 椅背朝前：展示的椅子也轉 180 度，讓騎士面向鏡頭、椅背朝賽道前方
    showChair.rotation.y = base + Math.PI;
    const cx = showChair.position.x, cz = showChair.position.z;
    const radius = state === 'garage' ? 2.6 : 4.2;
    // 從椅子前方繞到側邊展示
    const a = base + Math.PI * 0.8 + Math.sin(orbit) * 0.6;
    const portrait = innerWidth / innerHeight < 1;
    const rr = portrait ? radius * 1.35 : radius;
    camera.position.set(cx + Math.sin(a) * rr, state === 'garage' ? 1.25 : 1.9, cz + Math.cos(a) * rr);
    camera.lookAt(cx, state === 'garage' && portrait ? -0.6 : 0.75, cz);
    // 讓椅子位於畫面偏一側（選單時）
    if (raceRenderer.sun) {
      const d = raceRenderer.cfg.sun.dir;
      raceRenderer.sun.position.set(cx + d[0] * 30, d[1] * 30, cz + d[2] * 30);
      raceRenderer.sun.target.position.set(cx, 0, cz);
    }
    const acc = showChair.userData.accessory;
    if (acc && acc.userData.spin) acc.userData.spin.rotation.z += dt * 8;
    const showRider = showChair.userData.rider;
    if (showRider && showRider.userData.keepFeetAboveFloor) showRider.userData.keepFeetAboveFloor();
    renderer.render(scene, camera);
    return;
  }

  if (session && (state === 'race' || state === 'pause' || state === 'results')) {
    const world = session.world;
    if (!paused) {
      session.submitLocalInput(controls.getInput());
      raceRenderer.snapshot();
      session.update(dt);
      for (const e of session.drainEvents()) {
        if ((e.type === 'collision' && (e.a === 'player' || e.b === 'player')) || (e.type === 'wall' && e.id === 'player')) {
          if (e.impulse > 2) raceRenderer.addShake(Math.min(0.4, e.impulse * 0.04));
        }
      }
    }
    raceRenderer.update(dt, session.getAlpha(), 'race');
    raceRenderer.hideNearCamera('race');
    raceRenderer.render();
    updateHUD(world);
    if (world.phase === 'finished' && !resultsShown) showResults(world);
  }
}

// ---------- 啟動 ----------
(async () => {
  // 騎士模型、場景貼圖同時開始下載，不再一個接一個等
  prefetchSceneAssets(save.trackId);
  const ridersReadyP = preloadRiders();
  // 招牌等文字貼圖用 canvas 產生，等網頁字型載入完再建立，避免之後字型才換上
  const fontsP = (async () => { try { if (document.fonts && document.fonts.ready) await document.fonts.ready; } catch (e) { /* 忽略 */ } })();
  await Promise.all([ridersReadyP, fontsP]);
  await goMenu();
  requestAnimationFrame(frame);
  // 供自動化測試/截圖使用
  window.__chairRacing = {
    get state() { return state; },
    get world() { return session ? session.world : null; },
    startRace, goMenu, goGarage,
    renderer, scene,
  };
})();
