import * as THREE from 'three';
import './ui/style.css';
import { TRACKS, Track } from './sim/track.js';
import { RaceWorld } from './sim/world.js';
import {
  CHAIR_TYPES, WHEEL_OPTIONS, MATERIALS, RIDERS,
  ACCESSORIES, HELMETS, BACK_STYLES, SEAT_PADS, VICTORY_POSES, TITLES,
  COLOR_PRESETS, ACCENT_PRESETS, SHIRT_PRESETS, PANTS_PRESETS, SHOES_PRESETS, HELMET_PRESETS,
  DEFAULT_CUSTOM, CUSTOM_TO_GROUP, UNLOCK_GROUPS,
  sanitizeCustom, sanitizeProgress, sanitizeEquipped, defaultProgress,
  isUnlocked, unlockItem, calcRaceReward, deriveStats,
} from './sim/chairs.js';
import { createSession } from './session/index.js';
import { Controls } from './input/controls.js';
import { RaceRenderer } from './render/raceRenderer.js';
import { buildChair, disposeObject } from './render/chairModel.js';
import { preloadRiders } from './render/riders.js';
import { prepareSceneForRender } from './render/prepare.js';
import { prefetchSceneAssets, prefetchOtherTracks, ALL_TRACK_IDS, waitForTextures } from './render/assets.js';
import { applyVictoryPose, resetVictoryPose } from './render/victoryPoses.js';

const SAVE_KEY = 'chair-racing:save:v1';

function loadSave() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (raw) {
      const d = JSON.parse(raw);
      const progress = sanitizeProgress(d.progress);
      const custom = sanitizeEquipped(d.custom, progress);
      return {
        version: 2,
        custom,
        trackId: TRACKS[d.trackId] ? d.trackId : 'office',
        best: d.best && typeof d.best === 'object' ? d.best : {},
        progress,
      };
    }
  } catch (e) { /* 忽略損毀的存檔 */ }
  const progress = defaultProgress();
  return { version: 2, custom: sanitizeEquipped(DEFAULT_CUSTOM, progress), trackId: 'office', best: {}, progress };
}
function persist() {
  try {
    save.version = 2;
    localStorage.setItem(SAVE_KEY, JSON.stringify(save));
  } catch (e) { /* 無痕模式等 */ }
}
const save = loadSave();

const app = document.getElementById('app');
app.innerHTML = `
  <div id="loading">載入中…</div>
  <div id="menu" class="screen hidden">
    <div class="brand">
      <h1>椅子<span>賽車</span></h1>
      <p>坐穩了，椅背朝前，雙腳交替踩地往前衝！踩左腳往左轉、踩右腳往右轉。</p>
      <div class="player-badge" id="menuBadge"></div>
    </div>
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
      <div class="garage-head">
        <div>
          <h2>椅子與改裝</h2>
          <div class="garage-meta"><span class="title-pill" id="garageTitleBadge"></span><span class="parts-pill" id="garageParts"></span></div>
        </div>
      </div>
      <div class="garage-tabs" id="garageTabs"></div>
      <div class="garage-body" id="garageBody"></div>
      <div class="unlock-bar hidden" id="unlockBar"></div>
      <div class="garage-actions">
        <button class="btn" id="btnGarageBack">返回</button>
        <button class="btn primary" id="btnGarageStart">開始比賽</button>
      </div>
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
      <div class="results-head">
        <div>
          <h2 id="resultsTitle">比賽結果</h2>
          <div class="sub" id="resultsSub"></div>
        </div>
        <div class="reward-badge" id="resultsReward"></div>
      </div>
      <div class="reward-breakdown" id="resultsRewardBreakdown"></div>
      <div class="table-wrap">
        <table><thead><tr><th>名次</th><th>選手</th><th>椅子</th><th>總時間</th><th>最佳單圈</th></tr></thead><tbody id="resultsBody"></tbody></table>
      </div>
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
(() => {
  const playing = () => document.body.classList.contains('playing');
  const stop = (e) => { if (playing() && e.cancelable) e.preventDefault(); };
  for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(ev, stop, { passive: false });
  document.addEventListener('touchmove', (e) => { if (playing() && e.touches && e.touches.length > 1 && e.cancelable) e.preventDefault(); }, { passive: false });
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
  camera.updateProjectionMatrix();
  raceRenderer.portrait = w / h < 1;
}
addEventListener('resize', resize);
resize();

// ---------- 狀態 ----------
let state = 'loading'; // loading | menu | garage | race | pause | results
let session = null;
let envKey = null;
let envTrackId = null;
let envPrepared = false;
let showChair = null;
let showAngle = 0;
let previewPoseTime = 0;
let garageTab = 'rider'; // rider | look | chair | gear | pose
// 點選尚未解鎖的項目時只暫時預覽，不寫入存檔
let previewLock = null; // { customKey, group, id }
let paused = false;
let resultsShown = false;
let preparing = false;
let loadingToken = 0;

function showLoading() { loadingToken++; $('loading').classList.remove('hidden'); }
function hideLoading() { $('loading').classList.add('hidden'); }

function effectiveCustom() {
  if (!previewLock) return save.custom;
  return { ...save.custom, [previewLock.customKey]: previewLock.id };
}

function updateMenuBadge() {
  const t = TITLES[save.custom.title] || TITLES.rookie;
  const r = RIDERS[save.custom.riderIndex] || RIDERS[0];
  $('menuBadge').innerHTML = `<span class="title-pill">${t.name}</span><span>${r.name}</span><span class="parts-pill">零件 ${save.progress.parts}</span>`;
}

function poseShowScene() {
  if (!showChair) return;
  const base = showChair.userData.baseHeading || 0;
  const portrait = innerWidth / innerHeight < 1;
  const isGarage = state === 'garage';
  const orbit = isGarage ? showAngle : showAngle * 0.6;
  const cx = showChair.position.x, cz = showChair.position.z;

  // 依改裝分頁微調鏡頭角度，方便看頭盔/服裝或椅背裝備
  let radius = isGarage ? 2.6 : 4.2;
  let height = isGarage ? 1.25 : 1.9;
  let targetY = isGarage && portrait ? -0.55 : 0.75;
  let angleCenter = Math.PI * 0.8;
  let sweep = 0.6;

  if (isGarage && garageTab === 'look') {
    radius = portrait ? 2.3 : 1.95;
    height = 1.38;
    targetY = portrait ? 0.55 : 1.05;
    angleCenter = Math.PI * 0.86;
    sweep = 0.52;
  } else if (isGarage && garageTab === 'gear') {
    radius = portrait ? 2.7 : 2.35;
    height = 1.22;
    targetY = portrait ? -0.35 : 0.82;
    angleCenter = Math.PI * 0.32;
    sweep = 0.95;
  } else if (isGarage && garageTab === 'pose') {
    radius = portrait ? 2.9 : 2.45;
    height = 1.28;
    targetY = portrait ? -0.45 : 0.78;
    angleCenter = Math.PI * 0.88;
    sweep = 0.45;
  }

  const baseYaw = base + Math.PI;
  if (isGarage && garageTab === 'pose') {
    const ec = effectiveCustom();
    applyVictoryPose(showChair, ec.victoryPose, previewPoseTime, ec.chairType, baseYaw);
  } else {
    showChair.rotation.y = baseYaw;
    resetVictoryPose(showChair);
  }

  const a = base + angleCenter + Math.sin(orbit) * sweep;
  const rr = portrait ? radius * 1.28 : radius;
  camera.position.set(cx + Math.sin(a) * rr, height, cz + Math.cos(a) * rr);
  camera.lookAt(cx, targetY, cz);

  if (raceRenderer.sun) {
    const d = raceRenderer.cfg.sun.dir;
    raceRenderer.sun.position.set(cx + d[0] * 30, d[1] * 30, cz + d[2] * 30);
    raceRenderer.sun.target.position.set(cx, 0, cz);
  }
  const showRider = showChair.userData.rider;
  if (showRider && showRider.userData.keepFeetAboveFloor) showRider.userData.keepFeetAboveFloor();
}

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
  for (const s of ['menu', 'garage', 'hud', 'pause', 'results']) {
    $(s).classList.toggle('hidden', s !== id && !(id === 'race' && s === 'hud') && !(id === 'pause' && s === 'hud'));
  }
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
  updateMenuBadge();
}

// ---------- 改裝 UI ----------
const GARAGE_TABS = [
  { id: 'rider', label: '角色' },
  { id: 'look', label: '外觀' },
  { id: 'chair', label: '椅子' },
  { id: 'gear', label: '裝備' },
  { id: 'pose', label: '姿勢與稱號' },
];

function makeRow(label) {
  const row = document.createElement('div');
  row.className = 'row';
  const lbl = document.createElement('div');
  lbl.className = 'label';
  lbl.textContent = label;
  const wrap = document.createElement('div');
  wrap.className = 'opts';
  row.appendChild(lbl);
  row.appendChild(wrap);
  return { row, wrap };
}

function addChips(container, options, currentId, onPick, { group, labelFn } = {}) {
  for (const o of Object.values(options)) {
    const unlocked = group ? isUnlocked(save.progress, group, o.id) : true;
    const b = document.createElement('button');
    b.className = 'chip' + (o.id === currentId ? ' selected' : '') + (unlocked ? '' : ' locked');
    const name = labelFn ? labelFn(o) : o.name;
    if (unlocked) {
      b.textContent = name;
    } else {
      b.innerHTML = `🔒 ${name}<small class="cost">${o.cost}</small>`;
    }
    b.onclick = () => onPick(o, unlocked);
    container.appendChild(b);
  }
}

function addSwatches(container, presets, current, onPick, { allowOriginal = false } = {}) {
  if (allowOriginal) {
    const orig = document.createElement('button');
    orig.className = 'chip mini' + (current === '' ? ' selected' : '');
    orig.textContent = '原色';
    orig.onclick = () => onPick('');
    container.appendChild(orig);
  }
  for (const col of presets) {
    const b = document.createElement('button');
    b.className = 'swatch' + (current && col.toLowerCase() === current.toLowerCase() ? ' selected' : '');
    b.style.background = col;
    b.onclick = () => onPick(col);
    container.appendChild(b);
  }
}

function pickCosmetic(customKey, item, unlocked) {
  const group = CUSTOM_TO_GROUP[customKey];
  if (unlocked) {
    previewLock = null;
    save.custom[customKey] = item.id;
    onCustomChanged(customKey === 'victoryPose');
  } else {
    previewLock = { customKey, group, id: item.id };
    if (customKey === 'victoryPose') previewPoseTime = 0;
    renderGarage();
    rebuildShowChair();
  }
}

function renderUnlockBar() {
  const bar = $('unlockBar');
  if (!previewLock) {
    bar.classList.add('hidden');
    bar.innerHTML = '';
    return;
  }
  const item = UNLOCK_GROUPS[previewLock.group][previewLock.id];
  const have = save.progress.parts;
  const canBuy = have >= item.cost;
  bar.classList.remove('hidden');
  bar.innerHTML = `
    <div class="unlock-info">
      <b>🔒 ${item.name}</b>
      <span>${item.desc ? item.desc + '・' : ''}需要 ${item.cost} 零件${canBuy ? '' : '（還差 ' + (item.cost - have) + '）'}</span>
    </div>
    <button class="btn small ${canBuy ? 'primary' : ''}" id="btnUnlockNow" ${canBuy ? '' : 'disabled'}>
      ${canBuy ? '解鎖並裝備' : '零件不足'}
    </button>
  `;
  const btn = $('btnUnlockNow');
  if (btn && canBuy) {
    btn.onclick = () => {
      const res = unlockItem(save.progress, previewLock.group, previewLock.id);
      if (res.ok) {
        save.custom[previewLock.customKey] = previewLock.id;
        previewLock = null;
        persist();
        renderGarage();
        rebuildShowChair();
        updateMenuBadge();
      }
    };
  }
}

function renderGarage() {
  const c = effectiveCustom();
  const tInfo = TITLES[save.custom.title] || TITLES.rookie;
  $('garageTitleBadge').textContent = tInfo.name;
  $('garageParts').textContent = `零件 ${save.progress.parts}`;

  // 分頁按鈕
  const tabsEl = $('garageTabs');
  tabsEl.innerHTML = '';
  for (const t of GARAGE_TABS) {
    const b = document.createElement('button');
    b.className = 'tab' + (t.id === garageTab ? ' active' : '');
    b.textContent = t.label;
    b.onclick = () => {
      if (garageTab === t.id) return;
      garageTab = t.id;
      previewLock = null;
      previewPoseTime = 0;
      renderGarage();
      rebuildShowChair();
      poseShowScene();
    };
    tabsEl.appendChild(b);
  }

  const body = $('garageBody');
  body.innerHTML = '';

  if (garageTab === 'rider') {
    const { row, wrap } = makeRow('角色');
    addChips(wrap, RIDERS, c.riderIndex, (o) => {
      save.custom.riderIndex = o.id;
      previewLock = null;
      onCustomChanged();
    });
    body.appendChild(row);
    const desc = document.createElement('div');
    desc.className = 'chair-desc';
    desc.textContent = RIDERS[c.riderIndex].desc;
    body.appendChild(desc);

    const hint = document.createElement('div');
    hint.className = 'help';
    hint.style.marginTop = '8px';
    hint.textContent = '三位角色皆可直接選用，且能力完全相同；AI 對手也會隨機輪流使用不同角色與裝備。';
    body.appendChild(hint);
  } else if (garageTab === 'look') {
    const rH = makeRow('頭盔');
    addChips(rH.wrap, HELMETS, c.helmet, (o, u) => pickCosmetic('helmet', o, u), { group: 'helmets' });
    body.appendChild(rH.row);
    if (HELMETS[c.helmet] && HELMETS[c.helmet].desc) {
      const hd = document.createElement('div');
      hd.className = 'chair-desc';
      hd.textContent = HELMETS[c.helmet].desc;
      body.appendChild(hd);
    }

    const rHC = makeRow('頭盔顏色');
    addSwatches(rHC.wrap, HELMET_PRESETS, c.helmetColor, (col) => { save.custom.helmetColor = col; onCustomChanged(); });
    body.appendChild(rHC.row);

    const rS = makeRow('上衣顏色');
    addSwatches(rS.wrap, SHIRT_PRESETS, c.riderColor, (col) => { save.custom.riderColor = col; onCustomChanged(); });
    body.appendChild(rS.row);

    const rP = makeRow('褲子顏色');
    addSwatches(rP.wrap, PANTS_PRESETS, c.pantsColor, (col) => { save.custom.pantsColor = col; onCustomChanged(); }, { allowOriginal: true });
    body.appendChild(rP.row);

    const rSh = makeRow('鞋子顏色');
    addSwatches(rSh.wrap, SHOES_PRESETS, c.shoesColor, (col) => { save.custom.shoesColor = col; onCustomChanged(); }, { allowOriginal: true });
    body.appendChild(rSh.row);
  } else if (garageTab === 'chair') {
    const rC = makeRow('椅子');
    addChips(rC.wrap, CHAIR_TYPES, c.chairType, (o) => { save.custom.chairType = o.id; onCustomChanged(); });
    body.appendChild(rC.row);

    const desc = document.createElement('div');
    desc.className = 'chair-desc';
    desc.textContent = CHAIR_TYPES[c.chairType].desc;
    body.appendChild(desc);

    const st = deriveStats(c);
    const stats = document.createElement('div');
    stats.className = 'stats';
    const rows = [
      ['極速', (st.maxSpeed - 18) / 12],
      ['踩地推力', (st.pushMul * st.accel - 9) / 8],
      ['操控', (st.turnRate - 1.5) / 1.6],
      ['抓地', (st.grip - 5) / 5],
    ];
    stats.innerHTML = rows.map(([n, v]) => `<span>${n}</span><div class="bar"><i style="width:${Math.round(Math.max(0.08, Math.min(1, v)) * 100)}%"></i></div>`).join('');
    body.appendChild(stats);

    const rW = makeRow('輪子');
    addChips(rW.wrap, WHEEL_OPTIONS, c.wheel, (o) => { save.custom.wheel = o.id; onCustomChanged(); });
    body.appendChild(rW.row);

    const rM = makeRow('材質');
    addChips(rM.wrap, MATERIALS, c.material, (o) => { save.custom.material = o.id; onCustomChanged(); });
    body.appendChild(rM.row);

    const rCol = makeRow('椅面顏色');
    addSwatches(rCol.wrap, COLOR_PRESETS, c.color, (col) => { save.custom.color = col; onCustomChanged(); });
    const cp = document.createElement('input');
    cp.type = 'color';
    cp.value = c.color;
    cp.addEventListener('input', (e) => { save.custom.color = e.target.value; onCustomChanged(); });
    rCol.wrap.appendChild(cp);
    body.appendChild(rCol.row);

    const rAcc = makeRow('飾條顏色');
    addSwatches(rAcc.wrap, ACCENT_PRESETS, c.accent, (col) => { save.custom.accent = col; onCustomChanged(); });
    body.appendChild(rAcc.row);
  } else if (garageTab === 'gear') {
    const rB = makeRow('椅背改裝');
    addChips(rB.wrap, BACK_STYLES, c.backStyle, (o, u) => pickCosmetic('backStyle', o, u), { group: 'backStyles' });
    body.appendChild(rB.row);
    if (BACK_STYLES[c.backStyle] && BACK_STYLES[c.backStyle].desc) {
      const d = document.createElement('div');
      d.className = 'chair-desc';
      d.textContent = BACK_STYLES[c.backStyle].desc;
      body.appendChild(d);
    }

    const rP = makeRow('座墊改裝');
    addChips(rP.wrap, SEAT_PADS, c.seatPad, (o, u) => pickCosmetic('seatPad', o, u), { group: 'seatPads' });
    body.appendChild(rP.row);
    if (SEAT_PADS[c.seatPad] && SEAT_PADS[c.seatPad].desc) {
      const d = document.createElement('div');
      d.className = 'chair-desc';
      d.textContent = SEAT_PADS[c.seatPad].desc;
      body.appendChild(d);
    }

    const rA = makeRow('配件');
    addChips(rA.wrap, ACCESSORIES, c.accessory, (o, u) => pickCosmetic('accessory', o, u), { group: 'accessories' });
    body.appendChild(rA.row);
    if (ACCESSORIES[c.accessory] && ACCESSORIES[c.accessory].desc) {
      const d = document.createElement('div');
      d.className = 'chair-desc';
      d.textContent = ACCESSORIES[c.accessory].desc;
      body.appendChild(d);
    }

    const note = document.createElement('div');
    note.className = 'help';
    note.style.marginTop = '8px';
    note.textContent = '裝備與配件皆為純外觀改裝，不會改變速度或踩地推力。完賽可獲得零件來解鎖。';
    body.appendChild(note);
  } else if (garageTab === 'pose') {
    const rV = makeRow('勝利姿勢');
    addChips(rV.wrap, VICTORY_POSES, c.victoryPose, (o, u) => pickCosmetic('victoryPose', o, u), { group: 'victoryPoses' });
    body.appendChild(rV.row);
    if (VICTORY_POSES[c.victoryPose] && VICTORY_POSES[c.victoryPose].desc) {
      const d = document.createElement('div');
      d.className = 'chair-desc';
      d.textContent = VICTORY_POSES[c.victoryPose].desc + '（目前正即時預覽）';
      body.appendChild(d);
    }

    const rT = makeRow('稱號');
    addChips(rT.wrap, TITLES, c.title, (o, u) => pickCosmetic('title', o, u), { group: 'titles' });
    body.appendChild(rT.row);

    const info = document.createElement('div');
    info.className = 'help';
    info.style.marginTop = '8px';
    info.textContent = `已完賽 ${save.progress.racesFinished} 場・奪冠 ${save.progress.wins} 次。每場完賽依名次獲得 15～60 零件，刷新最佳單圈額外 +15，每條賽道首次完賽額外 +30。`;
    body.appendChild(info);
  }

  renderUnlockBar();
}

function onCustomChanged(resetPose = false) {
  persist();
  if (resetPose) previewPoseTime = 0;
  renderGarage();
  rebuildShowChair();
  updateMenuBadge();
}

function rebuildShowChair() {
  if (showChair) { scene.remove(showChair); disposeObject(showChair); }
  showChair = buildChair(effectiveCustom());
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
let envLock = Promise.resolve();
function withEnvLock(fn) {
  const run = envLock.then(fn, fn);
  envLock = run.catch(() => {});
  return run;
}
let bgTarget = null;
const preparedEnvs = new Set();
let prewarmStarted = false;
let foregroundWaiting = 0;
let foregroundTrack = null;
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
const fgBusy = () => foregroundWaiting > 0;
const later = () => new Promise((r) => setTimeout(r, 0));
const partialEnvs = new Map();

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
  const prevTarget = renderer.getRenderTarget();
  const prevShadowAuto = renderer.shadowMap.autoUpdate;
  renderer.shadowMap.autoUpdate = true;
  renderer.shadowMap.needsUpdate = true;
  renderer.setRenderTarget(bgTarget);
  const saved = [];
  scene.traverse((o) => {
    if (o.isMesh || o.isSprite || o.isLine || o.isPoints) {
      saved.push([o, o.visible, o.frustumCulled]);
      o.visible = true; o.frustumCulled = false;
    }
  });
  renderer.render(scene, camera);
  for (const [o, v, fc] of saved) { o.visible = v; o.frustumCulled = fc; }
  renderer.setRenderTarget(prevTarget);
  renderer.shadowMap.autoUpdate = prevShadowAuto;
  if (fgBusy()) return false;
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
    const handOver = foregroundWaiting > 0 && foregroundTrack === trackId && !!raceRenderer.envGroup && raceRenderer.envTrackId === trackId && state !== 'race';
    if (handOver) {
      envTrackId = trackId;
      if (showChair) showChair.visible = showVisible;
      placeShowChair();
      preparing = false;
    } else {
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
  prefetchOtherTracks(save.trackId).catch(() => {});
  await nextFrame(); await nextFrame();
  const todo = ALL_TRACK_IDS.slice();
  while (todo.length) {
    if (foregroundWaiting > 0 || (state !== 'menu' && state !== 'garage')) { await nextFrame(); continue; }
    const id = todo.shift();
    if (preparedEnvs.has(id)) continue;
    await withEnvLock(() => prewarmTrack(id));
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
}

// ---------- 流程 ----------
async function goMenu() {
  previewLock = null;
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
  rebuildShowChair();
  showChair.visible = true;
  renderTrackSelect();
  show('menu');
  await finishShowScreen();
  $('touch').classList.remove('show');
  $('pushHint').classList.add('hidden');
  document.body.classList.remove('playing');
}
async function goGarage() {
  previewLock = null;
  previewPoseTime = 0;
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
  rebuildShowChair();
  showChair.visible = true;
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
  previewLock = null;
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
  const reuse = envTrackId === save.trackId && !!raceRenderer.envGroup;
  if (!reuse) raceRenderer.clear();
  envKey = null;
  const config = RaceWorld.singlePlayerConfig({ trackId: save.trackId, custom: save.custom, opponents: 5, seed: (Math.random() * 1e9) | 0 });
  session = createSession(config);
  try {
    await raceRenderer.load(session.world, { reuseEnv: reuse });
    envTrackId = save.trackId;
    raceRenderer.update(0, 1, 'race');
    raceRenderer.hideNearCamera('race');
    await prepareSceneForRender(renderer, scene, camera);
  } catch (e) {
    console.warn('場景準備失敗', e);
  }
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
  const isNewBest = !!(p.bestLap && (!best || p.bestLap < best));
  if (isNewBest) save.best[save.trackId] = p.bestLap;

  const isFirstClear = !save.progress.clearedTracks.includes(save.trackId);
  if (isFirstClear) save.progress.clearedTracks.push(save.trackId);
  save.progress.racesFinished += 1;
  if (p.position === 1) save.progress.wins += 1;

  const reward = calcRaceReward({ position: p.position, isNewBest, isFirstTrackClear: isFirstClear });
  save.progress.parts += reward.total;
  persist();
  updateMenuBadge();

  const note = isNewBest ? '・刷新最佳單圈！' : '';
  const poseName = (VICTORY_POSES[save.custom.victoryPose] || VICTORY_POSES.nod).name;
  $('resultsSub').textContent = `${TRACKS[save.trackId].name}・${world.laps} 圈・姿勢：${poseName}${note}`;
  $('resultsReward').textContent = `+${reward.total} 零件`;
  $('resultsRewardBreakdown').textContent = reward.lines.map((l) => `${l.label} +${l.amount}`).join(' ・ ') + ` ｜ 目前零件：${save.progress.parts}`;

  const myTitle = (TITLES[save.custom.title] || TITLES.rookie).name;
  $('resultsBody').innerHTML = world.getStandings().map((r) => {
    const label = r.isAI ? r.name : `${r.name} <span class="title-mini">${myTitle}</span>`;
    return `<tr class="${r.isAI ? '' : 'me'}"><td>${r.position}</td><td>${label}</td><td><span class="dot" style="background:${r.custom.color}"></span>${CHAIR_TYPES[r.custom.chairType].name}</td><td>${r.finished ? fmtTime(r.finishTime) : '比賽中'}</td><td>${r.bestLap ? fmtTime(r.bestLap) : '--'}</td></tr>`;
  }).join('');

  show('results');
  $('pushHint').classList.add('hidden');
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
    if (state === 'garage' && garageTab === 'pose') previewPoseTime += dt;
    poseShowScene();
    const acc = showChair.userData.accessory;
    if (acc && acc.userData.spin) acc.userData.spin.rotation.z += dt * 8;
    if (acc && acc.userData.jetGlow) acc.userData.jetGlow.emissiveIntensity = 0.7 + 0.3 * Math.sin(now * 0.005);
    if (acc && acc.userData.flag) {
      const pos = acc.userData.flag.geometry.attributes.position;
      const b = acc.userData.flagBase;
      for (let i = 0; i < pos.count; i++) {
        const bx = b[i * 3];
        const k = (bx + 0.13) / 0.26;
        pos.setZ(i, Math.sin(bx * 18 + now * 0.008) * 0.03 * k);
      }
      pos.needsUpdate = true;
    }
    renderer.render(scene, camera);
    return;
  }

  if (session && (state === 'race' || state === 'pause' || state === 'results')) {
    const world = session.world;
    if (!paused && state !== 'results') {
      session.submitLocalInput(controls.getInput());
      raceRenderer.snapshot();
      session.update(dt);
      for (const e of session.drainEvents()) {
        if ((e.type === 'collision' && (e.a === 'player' || e.b === 'player')) || (e.type === 'wall' && e.id === 'player')) {
          if (e.impulse > 2) raceRenderer.addShake(Math.min(0.4, e.impulse * 0.04));
        }
      }
    }
    const mode = state === 'results' ? 'results' : 'race';
    raceRenderer.update(dt, session.getAlpha(), mode);
    raceRenderer.hideNearCamera(mode);
    raceRenderer.render();
    if (state !== 'results') updateHUD(world);
    if (world.phase === 'finished' && !resultsShown) showResults(world);
  }
}

// ---------- 啟動 ----------
(async () => {
  prefetchSceneAssets(save.trackId);
  const ridersReadyP = preloadRiders();
  const fontsP = (async () => { try { if (document.fonts && document.fonts.ready) await document.fonts.ready; } catch (e) { /* 忽略 */ } })();
  await Promise.all([ridersReadyP, fontsP]);
  await goMenu();
  requestAnimationFrame(frame);
  window.__chairRacing = {
    get state() { return state; },
    get world() { return session ? session.world : null; },
    get save() { return save; },
    startRace, goMenu, goGarage,
    renderer, scene,
  };
})();
