import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { assetUrl, loadTex, pbrSet } from './assets.js';

// 辦公室賽道：改成在辦公室走道／隔間走道中穿梭的樣子。
// 原則：靠近賽車線的景物（走道牆、隔間板、門、辦公桌、櫃子、盆栽、牆面物件）用 3D 模型；
//       遠處的景物（隔間板上方看到的後方辦公區、窗外景色）用貼片。
// 只影響畫面，不影響模擬：可行駛範圍仍由原本的賽道邊界決定（邊界約在中心線 ±5.5m）。

const CEIL_H = 3.0;          // 輕鋼架天花板高度（參考 Need for Seat：天花板壓得低、格子清楚）
let EDGE = 5.95;            // 走道邊界：依賽道寬度決定（椅子中心最多到 halfWidth + 0.9 - r*0.3，椅身外緣約 halfWidth + 1.25）
const EDGE_GAP = 1.35;      // 邊界比 halfWidth 多出的距離（原本 4.6 → 5.95）
const WALL_T = 0.14;
const CUB_H = 2.3;         // 隔間板高度：高到接近站立視線，兩側形成高聳的米色隔間牆        // 隔間板高度：坐著的人看不到外面，但站姿／鏡頭高度看得到螢幕、櫃子與盆栽頂部
const BAY = 2.4;          // 一個辦公隔間的寬度          // 一個辦公隔間的寬度

function seededRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- 貼圖（程式產生的小貼圖，只建立一次） ----------
const canvasCache = new Map();
function canvasTex(key, w, h, draw, { srgb = true } = {}) {
  if (canvasCache.has(key)) return canvasCache.get(key);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  canvasCache.set(key, t);
  return t;
}

function monitorTexture(variant) {
  return canvasTex('officeMonitor' + variant, 128, 80, (g, w, h) => {
    if (variant === 0) {
      g.fillStyle = '#f4f6f8'; g.fillRect(0, 0, w, h);
      g.fillStyle = '#2f5d8a'; g.fillRect(0, 0, w, 10);
      g.fillStyle = '#e2e6ea'; g.fillRect(0, 10, 26, h - 10);
      const cols = ['#4f81bd', '#c0504d', '#9bbb59', '#8064a2'];
      for (let i = 0; i < 4; i++) { g.fillStyle = cols[i]; g.fillRect(36 + i * 22, 70 - (18 + i * 11), 14, 18 + i * 11); }
    } else if (variant === 1) {
      g.fillStyle = '#1e1e1e'; g.fillRect(0, 0, w, h);
      g.fillStyle = '#252526'; g.fillRect(0, 0, 22, h);
      const cols = ['#9cdcfe', '#ce9178', '#c586c0', '#6a9955', '#dcdcaa', '#569cd6'];
      for (let i = 0; i < 11; i++) {
        let x = 28 + (i % 3) * 8;
        for (let k = 0; k < 3; k++) {
          const ww = 10 + ((i * 7 + k * 13) % 26);
          g.fillStyle = cols[(i + k) % cols.length]; g.fillRect(x, 6 + i * 6.5, ww, 3);
          x += ww + 4;
        }
      }
    } else if (variant === 2) {
      g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h);
      g.fillStyle = '#d0d7de'; g.fillRect(0, 0, w, 9);
      for (let r = 0; r < 9; r++) for (let c = 0; c < 6; c++) {
        g.fillStyle = (r === 0) ? '#c9e3c0' : ((r + c) % 3 === 0 ? '#eef2f5' : '#f8f9fa');
        g.fillRect(3 + c * 21, 13 + r * 7.3, 19, 6);
      }
    } else {
      const grd = g.createLinearGradient(0, 0, w, h);
      grd.addColorStop(0, '#1d3557'); grd.addColorStop(1, '#457b9d');
      g.fillStyle = grd; g.fillRect(0, 0, w, h);
      g.fillStyle = 'rgba(255,255,255,0.85)';
      g.fillRect(30, 18, 68, 44);
      g.fillStyle = '#6c757d';
      for (let i = 0; i < 4; i++) g.fillRect(36, 26 + i * 8, 40 + (i * 9) % 16, 3);
    }
  });
}

// 遠處後方辦公區（貼片）：從隔間板上方看出去的開放辦公區，含窗、天花板燈、隔間與螢幕
function farOfficeTexture(variant) {
  return canvasTex('officeFar' + variant, 512, 128, (g, w, h) => {
    // 牆面
    const wall = g.createLinearGradient(0, 0, 0, h);
    wall.addColorStop(0, '#d9d6cf'); wall.addColorStop(1, '#bdbab3');
    g.fillStyle = wall; g.fillRect(0, 0, w, h);
    // 窗戶（日光）
    for (let x = 8 + variant * 20; x < w; x += 128) {
      const ww = 84, y0 = 14, hh = 62;
      const sky = g.createLinearGradient(0, y0, 0, y0 + hh);
      sky.addColorStop(0, '#cfe3f5'); sky.addColorStop(0.6, '#e9f1f7'); sky.addColorStop(1, '#c8d3d8');
      g.fillStyle = sky; g.fillRect(x, y0, ww, hh);
      g.fillStyle = '#9fb2bf'; g.fillRect(x + ww * 0.55, y0 + 30, 26, hh - 30); // 遠方建築
      g.fillStyle = '#8fa3b0'; g.fillRect(x + 8, y0 + 40, 18, hh - 40);
      g.strokeStyle = '#6d7075'; g.lineWidth = 3; g.strokeRect(x, y0, ww, hh);
      g.beginPath(); g.moveTo(x + ww / 2, y0); g.lineTo(x + ww / 2, y0 + hh); g.stroke();
      // 百葉窗（部分拉下）
      g.fillStyle = 'rgba(235,232,222,0.75)';
      const bl = 10 + ((x / 128) % 3) * 9;
      for (let y = y0 + 2; y < y0 + bl; y += 3) g.fillRect(x + 2, y, ww - 4, 1.6);
    }
    // 天花板邊緣與燈
    g.fillStyle = '#eceae5'; g.fillRect(0, 0, w, 10);
    for (let x = 30; x < w; x += 64) { g.fillStyle = '#fffdf2'; g.fillRect(x, 3, 28, 5); }
    // 後方隔間列
    g.fillStyle = '#8c97a3'; g.fillRect(0, 80, w, 26);
    g.fillStyle = '#6f7a86'; g.fillRect(0, 78, w, 3);
    for (let x = 0; x < w; x += 48) { g.fillStyle = '#76818d'; g.fillRect(x, 80, 2, 26); }
    // 螢幕背面與盆栽
    for (let x = 14 + variant * 9; x < w; x += 48) {
      g.fillStyle = '#1f2226'; g.fillRect(x, 66, 22, 14);
      g.fillStyle = '#3a3f45'; g.fillRect(x + 9, 80, 4, 3);
    }
    for (let x = 40; x < w; x += 150) {
      g.fillStyle = '#3f6b34'; g.beginPath(); g.ellipse(x, 70, 9, 13, 0, 0, Math.PI * 2); g.fill();
    }
    // 地板
    g.fillStyle = '#6d6a66'; g.fillRect(0, 106, w, h - 106);
  });
}

// 牆上的門牌／指示牌
function plaqueTexture(text, bg = '#2d4a6b') {
  return canvasTex('officePlaque' + text + bg, 128, 48, (g, w, h) => {
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#d9dde2'; g.lineWidth = 3; g.strokeRect(2, 2, w - 4, h - 4);
    g.fillStyle = '#f4f6f8';
    g.font = 'bold 26px "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, w / 2, h / 2 + 1);
  });
}

function whiteboardTexture() {
  return canvasTex('officeWhiteboard', 256, 128, (g, w, h) => {
    g.fillStyle = '#f7f8f6'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#2b5fa8'; g.lineWidth = 3;
    g.strokeRect(20, 20, 60, 36); g.strokeRect(120, 30, 70, 30);
    g.beginPath(); g.moveTo(80, 38); g.lineTo(120, 44); g.stroke();
    g.strokeStyle = '#c0392b'; g.beginPath(); g.moveTo(24, 80); g.lineTo(150, 76); g.lineTo(210, 96); g.stroke();
    g.strokeStyle = '#2e7d32'; g.lineWidth = 2;
    for (let i = 0; i < 4; i++) { g.beginPath(); g.moveTo(30, 92 + i * 8); g.lineTo(80 + i * 12, 92 + i * 8); g.stroke(); }
  });
}

function exitSignTexture() {
  return canvasTex('officeExit', 128, 48, (g, w, h) => {
    g.fillStyle = '#0f8f3c'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#ffffff';
    g.font = 'bold 28px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('EXIT →', w / 2, h / 2 + 1);
  });
}

// ---------- 模型載入 ----------
let draco = null;
async function loadOfficeModels() {
  const loader = new GLTFLoader();
  draco = draco || new DRACOLoader().setDecoderPath(assetUrl('draco/'));
  loader.setDRACOLoader(draco);
  const names = ['metal_office_desk', 'drawer_cabinet', 'modern_wooden_cabinet', 'wooden_display_shelves_01', 'potted_plant_02', 'pachira_aquatica_01', 'wall_clock', 'korean_fire_extinguisher_01', 'WetFloorSign_01', 'CoffeeCart_01', 'modern_arm_chair_01', 'fire_alarm', 'hanging_picture_frame_01'];
  const out = {};
  await Promise.all(names.map(async (n) => {
    try {
      const gltf = await loader.loadAsync(assetUrl(`models/office/${n}.glb`));
      const parts = [];
      gltf.scene.updateMatrixWorld(true);
      gltf.scene.traverse((o) => {
        if (!o.isMesh) return;
        const geo = o.geometry.clone().applyMatrix4(o.matrixWorld);
        const mats = [].concat(o.material).map((m) => {
          const c = m.clone();
          // 植物葉片：用 alpha test，避免透明排序問題
          if (c.transparent || c.alphaTest > 0 || /leaves/.test(c.name)) {
            c.transparent = false; c.alphaTest = 0.45; c.side = THREE.DoubleSide; c.depthWrite = true;
          }
          c.envMapIntensity = 0.8;
          return c;
        });
        parts.push({ geo, mat: Array.isArray(o.material) ? mats : mats[0] });
      });
      const box = new THREE.Box3();
      for (const p of parts) { p.geo.computeBoundingBox(); box.union(p.geo.boundingBox); }
      out[n] = { parts, size: box.getSize(new THREE.Vector3()) };
    } catch (e) {
      console.warn('office model failed', n, e);
    }
  }));
  return out;
}

// ---------- 幾何工具 ----------
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
function mat(x, y, z, ry, sx = 1, sy = 1, sz = 1) {
  _p.set(x, y, z); _q.setFromAxisAngle(_up, ry); _s.set(sx, sy, sz);
  return _m.compose(_p, _q, _s).clone();
}

// 把沿賽道的一段範圍切成小段（回傳 [{s0, s1}]）
function segments(track, step) {
  const L = track.length;
  const n = Math.max(1, Math.round(L / step));
  const out = [];
  for (let i = 0; i < n; i++) out.push({ s0: (i / n) * L, s1: ((i + 1) / n) * L });
  return out;
}

export async function buildOfficeEnvironment(scene, group, track, { makeDesk }) {
  const L = track.length;
  const rnd = seededRandom(20261224);
  EDGE = track.halfWidth + EDGE_GAP;
  const M_EDGE = EDGE - 0.2;   // 原本 5.75
  const M_PROP = EDGE - 0.15;  // 原本 5.8

  // ===== 地板：整層辦公室地毯 =====
  const carpetDiff = loadTex('tex/office_carpet_diff_512.webp', { srgb: true });
  const carpetNor = loadTex('tex/office_carpet_nor_gl_512.webp');
  const carpetArm = loadTex('tex/office_carpet_arm_512.webp');
  const carpetMat = new THREE.MeshStandardMaterial({ map: carpetDiff, normalMap: carpetNor, roughnessMap: carpetArm, aoMap: carpetArm, roughness: 1, color: 0xe2dccd });
  carpetMat.normalScale.set(0.6, 0.6);
  {
    const size = 260;
    const g = new THREE.PlaneGeometry(size, size);
    g.rotateX(-Math.PI / 2);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * size / 2.0, uv.getY(i) * size / 2.0);
    const floor = new THREE.Mesh(g, carpetMat);
    floor.receiveShadow = true;
    group.add(floor);
  }

  // ===== 天花板：輕鋼架天花板（程式產生：0.6m 方形米色天花板磚＋深色骨架線，約 2.4m 一個循環） =====
  {
    const diff = canvasTex('officeCeilGrid', 512, 512, (g, w, h) => {
      const n = 4, t = w / n;
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        g.fillStyle = '#e9e3d3'; g.fillRect(i * t, j * t, t, t);
        // 礦纖板細點
        for (let k = 0; k < 260; k++) {
          const x = i * t + ((k * 37.7) % (t - 8)) + 4, y = j * t + ((k * 61.3 + i * 17) % (t - 8)) + 4;
          g.fillStyle = (k % 3) ? 'rgba(150,140,120,0.18)' : 'rgba(255,255,255,0.35)';
          g.fillRect(x, y, 1.6, 1.6);
        }
      }
      g.fillStyle = '#5a5348';
      for (let i = 0; i <= n; i++) { g.fillRect(i * t - 2, 0, 4, h); g.fillRect(0, i * t - 2, w, 4); }
    });
    diff.wrapS = diff.wrapT = THREE.RepeatWrapping;
    const size = 260;
    const g = new THREE.PlaneGeometry(size, size);
    g.rotateX(Math.PI / 2);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * size / 2.4, uv.getY(i) * size / 2.4);
    const ceil = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: diff, roughness: 0.95, color: 0xffffff, emissive: 0x4a463c, emissiveIntensity: 0.45 }));
    ceil.position.y = CEIL_H;
    group.add(ceil);
  }

  // ===== 材質 =====
  const wallDiff = loadTex('tex/office_wall_diff_512.webp', { srgb: true });
  const wallNor = loadTex('tex/office_wall_nor_gl_512.webp');
  const wallMat = new THREE.MeshStandardMaterial({ map: wallDiff, normalMap: wallNor, color: 0xf1efe9, roughness: 0.92 });
  const wallAccentMat = new THREE.MeshStandardMaterial({ map: wallDiff, normalMap: wallNor, color: 0xb9c6cf, roughness: 0.9 });
  const fabricDiff = loadTex('tex/office_cubicle_fabric_diff_512.webp', { srgb: true });
  const fabricNor = loadTex('tex/office_cubicle_fabric_nor_gl_512.webp');
  // 米色布面隔間板：原本的布紋偏藍灰，改用淺色牆面紋理染成米色
  const fabricMats = [
    new THREE.MeshStandardMaterial({ map: wallDiff, normalMap: fabricNor, color: 0xd9c39a, roughness: 0.95 }),
    new THREE.MeshStandardMaterial({ map: wallDiff, normalMap: fabricNor, color: 0xcdb68c, roughness: 0.95 }),
    new THREE.MeshStandardMaterial({ map: wallDiff, normalMap: fabricNor, color: 0xe0cba4, roughness: 0.95 }),
  ];
  const columnMat = new THREE.MeshStandardMaterial({ map: wallDiff, normalMap: wallNor, color: 0xe3dccd, roughness: 0.85 });
  const aluMat = new THREE.MeshStandardMaterial({ color: 0xb8bcc0, metalness: 0.75, roughness: 0.38 });
  const darkTrimMat = new THREE.MeshStandardMaterial({ color: 0x3a3d42, metalness: 0.4, roughness: 0.5 });
  const baseboardMat = new THREE.MeshStandardMaterial({ color: 0x4a4d52, roughness: 0.55 });
  const doorMat = new THREE.MeshStandardMaterial({ map: pbrSet('laminate_floor_02').map, color: 0xb58a5c, roughness: 0.55 });
  const doorFrameMat = new THREE.MeshStandardMaterial({ color: 0x5b5f66, metalness: 0.5, roughness: 0.45 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0xbcd3df, transparent: true, opacity: 0.26, roughness: 0.08, metalness: 0.1, side: THREE.DoubleSide, depthWrite: false, envMapIntensity: 1.4 });
  const lightMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff8ea, emissiveIntensity: 2.4, roughness: 0.4 });
  const lightFrameMat = new THREE.MeshStandardMaterial({ color: 0xd7d8da, roughness: 0.6 });

  // ===== 區段配置：每一側依弧長決定走道型式 =====
  // wall：到頂的隔間牆＋門；cubicle：半高隔間板＋後方辦公桌；glass：玻璃隔間牆
  // 以辦公隔間（cubicle）為主，兩側都貼近賽車線；少數短段落為到頂的會議室牆（有門）或玻璃隔間
  // 整圈都以辦公隔間為主；只保留少數短段到頂的會議室牆
  const zones = {
    '-1': [[0, 118, 'cubicle'], [118, 128, 'wall'], [128, 289.1, 'cubicle']],
    '1': [[0, 196, 'cubicle'], [196, 206, 'wall'], [206, 289.1, 'cubicle']],
  };
  const zoneAt = (side, s) => {
    const z = zones[String(side)];
    for (const [a, b, t] of z) if (s >= a && s < b) return t;
    return 'cubicle';
  };

  // 內側急彎：偏移線會反摺並侵入賽道，這些範圍不放沿線物件
  const valid = (x, z, margin = M_EDGE) => track.nearest(x, z).dist >= margin;
  const segValid = (side, s0, s1, lat, margin = M_EDGE) => {
    for (const s of [s0, (s0 + s1) / 2, s1]) {
      const p = track.pointAtS(s, side * lat);
      if (!valid(p.x, p.z, margin)) return false;
    }
    return true;
  };

  const fadeParts = new Map(); // matl -> [{ geo, m, idx, cast }]
  const occluders = [];        // 每個遮擋物：XZ 平面上的有向矩形
  const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
  const addFadePart = (matl, geo, m, idx, cast = true) => {
    // 統一用單位方塊，尺寸放進實例矩陣，所有方塊共用同一幾何以合併成少量 InstancedMesh
    const prm = geo.parameters;
    m = m.clone().multiply(new THREE.Matrix4().makeScale(prm.width, prm.height, prm.depth));
    geo = UNIT_BOX;
    if (!fadeParts.has(matl)) fadeParts.set(matl, []);
    fadeParts.get(matl).push({ geo, m, idx, cast });
  };

  // 收集器：合併幾何以減少 draw call
  const buckets = new Map();
  const addGeo = (matl, geo, cast = true) => {
    const key = matl.uuid + (cast ? '|c' : '|n');
    if (!buckets.has(key)) buckets.set(key, { matl, cast, list: [] });
    if (geo.index) geo = geo.toNonIndexed();
    for (const name of Object.keys(geo.attributes)) if (!['position', 'normal', 'uv'].includes(name)) geo.deleteAttribute(name);
    buckets.get(key).list.push(geo);
  };
  // 沿線的一段牆／板：在 s0..s1 之間、側向 lat（靠走道那一面），厚度往外
  const stripGeo = (side, s0, s1, lat, thick, y0, y1, { uvScale = 1 } = {}) => {
    const len = s1 - s0;
    const n = Math.max(1, Math.ceil(len / 0.75));
    const pos = [], nor = [], uv = [], idx = [];
    const lIn = side * lat, lOut = side * (lat + thick);
    for (let i = 0; i <= n; i++) {
      const s = s0 + (len * i) / n;
      const a = track.pointAtS(s, lIn), b = track.pointAtS(s, lOut);
      // 內側面、外側面、頂面
      pos.push(a.x, y0, a.z, a.x, y1, a.z);
      pos.push(b.x, y0, b.z, b.x, y1, b.z);
      pos.push(a.x, y1, a.z, b.x, y1, b.z);
      const nx = -a.nx * side, nz = -a.nz * side;
      nor.push(nx, 0, nz, nx, 0, nz, -nx, 0, -nz, -nx, 0, -nz, 0, 1, 0, 0, 1, 0);
      uv.push(s * uvScale, y0 * uvScale, s * uvScale, y1 * uvScale);
      uv.push(s * uvScale, y0 * uvScale, s * uvScale, y1 * uvScale);
      uv.push(s * uvScale, 0, s * uvScale, thick * uvScale);
    }
    for (let i = 0; i < n; i++) {
      const a = i * 6, b = a + 6;
      // 內側面朝走道
      if (side > 0) idx.push(a, a + 1, b, b, a + 1, b + 1);
      else idx.push(a, b, a + 1, b, b + 1, a + 1);
      // 外側面
      if (side > 0) idx.push(a + 2, b + 2, a + 3, b + 2, b + 3, a + 3);
      else idx.push(a + 2, a + 3, b + 2, b + 2, a + 3, b + 3);
      // 頂面
      if (side > 0) idx.push(a + 4, b + 4, a + 5, b + 4, b + 5, a + 5);
      else idx.push(a + 4, a + 5, b + 4, b + 4, a + 5, b + 5);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    return g;
  };

  const models = await loadOfficeModels();
  const instances = new Map(); // name -> { parts, mats: [] }
  const place = (name, x, z, ry, scale = 1, y = 0) => {
    if (!models[name]) return;
    if (!instances.has(name)) instances.set(name, []);
    instances.get(name).push(mat(x, y, z, ry, scale, scale, scale));
  };
  // 物件面向：讓模型的正面朝向走道。模型正面方向於載入後由尺寸判斷，預設 +Z。
  const faceToTrack = (p) => Math.atan2(-p.nx * Math.sign(p.lat), -p.nz * Math.sign(p.lat));

  const stats = { doors: 0, desks: 0, props: 0, lights: 0 };
  const segs = segments(track, 1.0);

  // ===== 兩側走道邊界 =====
  const doorSpots = [];
  for (const side of [-1, 1]) {
    // 合併相鄰且同型式、有效的小段
    let run = null;
    const runs = [];
    for (const sg of segs) {
      const sm = (sg.s0 + sg.s1) / 2;
      const type = zoneAt(side, sm);
      const ok = segValid(side, sg.s0, sg.s1, EDGE);
      if (run && run.type === type && run.ok === ok && Math.abs(run.s1 - sg.s0) < 1e-6) run.s1 = sg.s1;
      else { run = { side, type, ok, s0: sg.s0, s1: sg.s1 }; runs.push(run); }
    }
    for (const r of runs) {
      if (!r.ok) {
        // 內側急彎沒有空間：只放一條低矮的踢腳護緣標示邊界
        addGeo(baseboardMat, stripGeo(side, r.s0, r.s1, EDGE, 0.12, 0, 0.25), false);
        continue;
      }
      const len = r.s1 - r.s0;
      if (r.type === 'wall') {
        // 到頂的牆，留出門洞
        const doors = [];
        for (let s = r.s0 + 3.0; s < r.s1 - 3.0; s += 6.5 + rnd() * 2.5) doors.push(s);
        let cur = r.s0;
        const wm = ((Math.floor(r.s0 / 30) + (side > 0 ? 1 : 0)) % 3 === 0) ? wallAccentMat : wallMat;
        for (const ds of doors) {
          const dw = 1.0;
          if (ds - dw / 2 > cur + 0.3) addGeo(wm, stripGeo(side, cur, ds - dw / 2, EDGE, WALL_T, 0, CEIL_H, { uvScale: 0.5 }));
          // 門楣上方
          addGeo(wm, stripGeo(side, ds - dw / 2, ds + dw / 2, EDGE, WALL_T, 2.15, CEIL_H, { uvScale: 0.5 }));
          doorSpots.push({ side, s: ds, w: dw });
          cur = ds + dw / 2;
        }
        if (r.s1 > cur + 0.05) addGeo(wm, stripGeo(side, cur, r.s1, EDGE, WALL_T, 0, CEIL_H, { uvScale: 0.5 }));
        // 踢腳板
        addGeo(baseboardMat, stripGeo(side, r.s0, r.s1, EDGE - 0.015, WALL_T + 0.03, 0, 0.1), false);
      } else if (r.type === 'cubicle') {
        const fm = fabricMats[Math.floor(r.s0 / 25) % fabricMats.length];
        const H = CUB_H;
        // 走道這一側不放連續隔間板：改由橫向隔板的端面朝向走道，隔間朝走道開放，看得到裡面的桌子與螢幕
        // 隔間後方的背板
        addGeo(fm, stripGeo(side, r.s0, r.s1, EDGE + CUB_D, 0.08, 0.04, H, { uvScale: 1.2 }));
        addGeo(aluMat, stripGeo(side, r.s0, r.s1, EDGE + CUB_D - 0.012, 0.105, H, H + 0.035), false);
      } else if (r.type === 'glass') {
        const fm = fabricMats[0];
        addGeo(fm, stripGeo(side, r.s0, r.s1, EDGE + CUB_D, 0.08, 0.04, CUB_H, { uvScale: 1.2 }));

        // 下半牆 + 上半玻璃 + 框
        addGeo(wallMat, stripGeo(side, r.s0, r.s1, EDGE, WALL_T, 0, 0.95, { uvScale: 0.5 }));
        addGeo(aluMat, stripGeo(side, r.s0, r.s1, EDGE - 0.01, WALL_T + 0.02, 0.95, 1.0), false);
        addGeo(glassMat, stripGeo(side, r.s0, r.s1, EDGE + 0.05, 0.02, 1.0, CEIL_H - 0.08), false);
        addGeo(aluMat, stripGeo(side, r.s0, r.s1, EDGE, WALL_T, CEIL_H - 0.08, CEIL_H), false);
        for (let s = r.s0; s < r.s1 - 0.1; s += 1.5) {
          const p = track.pointAtS(s, side * (EDGE + 0.06));
          const g = new THREE.BoxGeometry(0.06, CEIL_H - 1.08, 0.05);
          g.applyMatrix4(mat(p.x, 1.0 + (CEIL_H - 1.08) / 2, p.z, p.heading));
          addGeo(aluMat, g, false);
        }
        addGeo(baseboardMat, stripGeo(side, r.s0, r.s1, EDGE - 0.015, WALL_T + 0.03, 0, 0.1), false);
      }
      // 區段端點的收邊立柱（走道型式轉換處）
      for (const s of [r.s0, r.s1]) {
        const p = track.pointAtS(s, side * (EDGE + 0.07));
        if (!valid(p.x, p.z)) continue;
        const h = r.type === 'cubicle' ? CUB_H + 0.04 : CEIL_H;
        const g = new THREE.BoxGeometry(0.2, h, 0.2);
        g.applyMatrix4(mat(p.x, h / 2, p.z, p.heading));
        addGeo(r.type === 'cubicle' ? aluMat : wallMat, g);
      }
    }
  }

  // ===== 門 =====
  const plaqueTexts = ['會議室 A', '會議室 B', '茶水間', '影印室', '資料室', '經理室', '倉庫', '洽談室'];
  doorSpots.forEach((d, i) => {
    const { side, s, w } = d;
    const pc = track.pointAtS(s, side * (EDGE + WALL_T / 2));
    if (!valid(pc.x, pc.z)) return;
    const hdg = pc.heading;
    const addBox = (bw, bh, bd, lx, ly, ls, m, cast = true) => {
      // lx：沿賽道方向位移，ls：往牆外方向位移
      const x = pc.x + pc.tx * lx + pc.nx * side * ls;
      const z = pc.z + pc.tz * lx + pc.nz * side * ls;
      const g = new THREE.BoxGeometry(bw, bh, bd);
      g.applyMatrix4(mat(x, ly, z, hdg));
      addGeo(m, g, cast);
    };
    // 門框
    addBox(0.06, 2.15, WALL_T + 0.04, -w / 2 - 0.03, 1.075, 0, doorFrameMat);
    addBox(0.06, 2.15, WALL_T + 0.04, w / 2 + 0.03, 1.075, 0, doorFrameMat);
    addBox(w + 0.12, 0.06, WALL_T + 0.04, 0, 2.15, 0, doorFrameMat);
    // 門扇（稍微往內凹）
    addBox(w, 2.1, 0.045, 0, 1.05, 0.03, doorMat);
    // 門上小窗
    if (i % 2 === 0) {
      const g = new THREE.PlaneGeometry(w * 0.55, 0.7);
      const x = pc.x - pc.nx * side * 0.0, z = pc.z;
      g.applyMatrix4(mat(pc.x - pc.nx * side * (WALL_T / 2 - 0.004), 1.5, pc.z - pc.nz * side * (WALL_T / 2 - 0.004), hdg + (side > 0 ? Math.PI / 2 : -Math.PI / 2)));
      addGeo(new THREE.MeshStandardMaterial({ color: 0x8fa6b5, roughness: 0.15, metalness: 0.2 }), g, false);
    }
    // 門把
    addBox(0.12, 0.025, 0.03, w / 2 - 0.14, 1.02, -0.035, aluMat, false);
    // 門牌
    const txt = plaqueTexts[i % plaqueTexts.length];
    const pg = new THREE.PlaneGeometry(0.36, 0.135);
    const off = WALL_T / 2 + 0.006;
    pg.applyMatrix4(mat(pc.x - pc.nx * side * off + pc.tx * (w / 2 + 0.32), 1.75, pc.z - pc.nz * side * off + pc.tz * (w / 2 + 0.32), hdg + (side > 0 ? Math.PI / 2 : -Math.PI / 2)));
    addGeo(new THREE.MeshStandardMaterial({ map: plaqueTexture(txt), roughness: 0.6 }), pg, false);
    stats.doors++;
  });

  // ===== 遠景貼片：隔間板／玻璃後方的辦公區背景與窗景 =====
  {
    const cards = [[], []];
    for (const side of [-1, 1]) {
      for (const sg of segments(track, 2.0)) {
        const sm = (sg.s0 + sg.s1) / 2;
        const type = zoneAt(side, sm);
        if (type === 'wall') continue;
        const lat = EDGE + CUB_D + 1.6;
        if (!segValid(side, sg.s0, sg.s1, lat, M_PROP)) continue;
        // 貼片面向走道
        const a = track.pointAtS(sg.s0, side * lat), b = track.pointAtS(sg.s1, side * lat);
        const y0 = 1.2, y1 = CEIL_H;
        const g = new THREE.BufferGeometry();
        const pos = [a.x, y0, a.z, b.x, y0, b.z, a.x, y1, a.z, b.x, y1, b.z];
        const u0 = sg.s0 / 16, u1 = sg.s1 / 16;
        const uv = [u0, 0, u1, 0, u0, 1, u1, 1];
        const idx = side > 0 ? [0, 2, 1, 1, 2, 3] : [0, 1, 2, 1, 3, 2];
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        g.setIndex(idx);
        g.computeVertexNormals();
        cards[(Math.floor(sm / 40) + (side > 0 ? 1 : 0)) % 2].push(g);
      }
    }
    cards.forEach((list, v) => {
      if (!list.length) return;
      const t = farOfficeTexture(v);
      t.wrapS = THREE.RepeatWrapping;
      const m = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(list, false), new THREE.MeshStandardMaterial({ map: t, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0.35, roughness: 1, side: THREE.DoubleSide }));
      group.add(m);
    });
  }

  // ===== 天花板燈（沿走道的 LED 平板燈） =====
  {
    const geos = [], frames = [];
    for (let s = 2; s < L; s += 4.0) {
      for (const lat of [-2.4, 2.4]) {
        const p = track.pointAtS(s, lat);
        const g = new THREE.PlaneGeometry(0.56, 1.16);
        g.rotateX(Math.PI / 2);
        g.applyMatrix4(mat(p.x, CEIL_H - 0.012, p.z, p.heading));
        geos.push(g.index ? g.toNonIndexed() : g);
        const f = new THREE.PlaneGeometry(0.6, 1.2);
        f.rotateX(Math.PI / 2);
        f.applyMatrix4(mat(p.x, CEIL_H - 0.008, p.z, p.heading));
        frames.push(f.index ? f.toNonIndexed() : f);
        stats.lights++;
      }
    }
    const lm = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(geos), lightMat);
    group.add(lm);
    const fm = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(frames), lightFrameMat);
    group.add(fm);
  }

  // ===== 合併輸出 =====
  const flush = () => {
    // 合併的額外幾何
    const pushBucket = (m, list, cast = false) => { for (const g of list) addGeo(m, g, cast); };
    pushBucket(new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.4 }), monitorBackGeos);
    pushBucket(new THREE.MeshStandardMaterial({ color: 0x202226, roughness: 0.6 }), deskTopItems);
    pushBucket(new THREE.MeshStandardMaterial({ color: 0xf2f0ea, roughness: 0.9 }), deskTopProps);
    screenGeos.forEach((list, v) => {
      if (!list.length) return;
      const t = monitorTexture(v);
      pushBucket(new THREE.MeshStandardMaterial({ map: t, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0.6, roughness: 0.2 }), list);
    });
    if (chairMeshList.length) pushBucket(new THREE.MeshStandardMaterial({ color: 0x23262b, roughness: 0.7 }), chairMeshList, true);
    // Poly Haven 模型：每種模型的每個材質各一個 InstancedMesh
    for (const [name, mats] of instances) {
      const mdl = models[name];
      for (const part of mdl.parts) {
        const im = new THREE.InstancedMesh(part.geo, part.mat, mats.length);
        mats.forEach((m, i) => im.setMatrixAt(i, m));
        const leafy = [].concat(part.mat).some((m) => /leaves/.test(m.name));
        im.castShadow = !leafy && mats.length < 40;
        im.receiveShadow = true;
        im.instanceMatrix.needsUpdate = true;
        group.add(im);
      }
    }
    for (const b of buckets.values()) {
      if (!b.list.length) continue;
      const merged = BufferGeometryUtils.mergeGeometries(b.list, false);
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, b.matl);
      mesh.castShadow = b.cast; mesh.receiveShadow = true;
      if (b.matl === glassMat) mesh.renderOrder = 5;
      group.add(mesh);
    }
    buckets.clear();
    if (occluders.length) group.userData.officeOcclusion = buildOcclusion();
  };

  // 淡出用材質：一般透明混合（比網點式平滑，不會讓椅子看起來有雜點），不寫深度
  const fadeMaterial = (src) => {
    const m = src.clone();
    m.transparent = true;
    m.depthWrite = false; // 淡出時仍可看到後面的椅子；深度測試保留，遠處物件不會穿透
    m.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float instanceFade;\nvarying float vInstanceFade;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvInstanceFade = instanceFade;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vInstanceFade;')
        .replace('#include <alphamap_fragment>', '#include <alphamap_fragment>\ndiffuseColor.a *= 1.0 - 0.88 * vInstanceFade;');
    };
    m.customProgramCacheKey = () => 'officeOcclusionFade';
    return m;
  };

  const buildOcclusion = () => {
    const attrs = [];
    for (const [matl, parts] of fadeParts) {
      const byGeo = new Map();
      for (const p of parts) {
        const k = p.cast ? 'c' : 'n';
        if (!byGeo.has(k)) byGeo.set(k, []);
        byGeo.get(k).push(p);
      }
      for (const list of byGeo.values()) {
        const geo = list[0].geo.clone(); // 每個 InstancedMesh 各自一份幾何，instanceFade 才不會互相覆蓋
        const attr = new THREE.InstancedBufferAttribute(new Float32Array(list.length), 1);
        geo.setAttribute('instanceFade', attr);
        const im = new THREE.InstancedMesh(geo, fadeMaterial(matl), list.length);
        list.forEach((p, i) => im.setMatrixAt(i, p.m));
        im.instanceMatrix.needsUpdate = true;
        im.castShadow = list[0].cast; im.receiveShadow = true;
        im.frustumCulled = false;
        group.add(im);
        attrs.push({ attr, idx: list.map((p) => p.idx) });
      }
    }
    let pull = 0, lastT = -1;
    const FADE_MIN = 0; // fade 0..1
    // 點到有向矩形（XZ）的距離
    const boxDist = (o, x, z, grow) => {
      const c = Math.cos(o.yaw), sn = Math.sin(o.yaw);
      const dx = x - o.x, dz = z - o.z;
      const lx = dx * c - dz * sn, lz = dx * sn + dz * c;
      const qx = Math.max(Math.abs(lx) - (o.hx + grow), 0), qz = Math.max(Math.abs(lz) - (o.hz + grow), 0);
      return Math.hypot(qx, qz);
    };
    // 線段 (ax,ay,az)-(bx,by,bz) 是否穿過有向矩形柱體（slab 法）
    const segHits = (o, a, b, grow) => {
      const c = Math.cos(o.yaw), sn = Math.sin(o.yaw);
      const toL = (p) => { const dx = p[0] - o.x, dz = p[2] - o.z; return [dx * c - dz * sn, p[1], dx * sn + dz * c]; };
      const la = toL(a), lb = toL(b);
      const mn = [-(o.hx + grow), o.y0, -(o.hz + grow)], mx = [o.hx + grow, o.y1, o.hz + grow];
      let t0 = 0, t1 = 1;
      for (let k = 0; k < 3; k++) {
        const d = lb[k] - la[k];
        if (Math.abs(d) < 1e-9) { if (la[k] < mn[k] || la[k] > mx[k]) return false; continue; }
        let ta = (mn[k] - la[k]) / d, tb = (mx[k] - la[k]) / d;
        if (ta > tb) { const tmp = ta; ta = tb; tb = tmp; }
        t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
        if (t0 > t1) return false;
      }
      return true;
    };
    const insideAny = (x, y, z, grow) => {
      for (const o of occluders) {
        if (o.kind !== 'column') continue; // 只有柱子會把鏡頭往椅子拉近
        if (y > o.y1 + 0.1) continue;
        if (boxDist(o, x, z, grow) <= 0) return true;
      }
      return false;
    };
    return {
      occluders,
      /**
       * 每幀呼叫。cam：相機；chair：玩家椅子位置 {x,z}；返回鏡頭應往椅子方向前移的距離。
       */
      update(cam, chair, dt) {
        const cp = cam.position;
        const dx = chair.x - cp.x, dz = chair.z - cp.z;
        const dist = Math.hypot(dx, dz) || 1;
        const ux = dx / dist, uz = dz / dist;
        // 1) 鏡頭在柱子裡或緊貼柱子：往椅子拉近，直到離開柱子
        const NEAR = 0.3, MIN_BACK = 1.3;
        let want = 0;
        if (insideAny(cp.x, cp.y, cp.z, NEAR)) {
          const maxPull = Math.max(0, dist - MIN_BACK);
          want = maxPull;
          for (let t = 0.05; t <= maxPull; t += 0.05) {
            if (!insideAny(cp.x + ux * t, cp.y, cp.z + uz * t, NEAR + 0.05)) { want = t; break; }
          }
        }
        const k = 1 - Math.exp(-dt * (want > pull ? 14 : 4));
        pull += (want - pull) * k;
        if (Math.abs(want - pull) < 0.003) pull = want;
        const ex = cp.x + ux * pull, ez = cp.z + uz * pull;
        // 2) 擋住視線的柱子／隔間：變半透明
        const fwd = new THREE.Vector3(); cam.getWorldDirection(fwd);
        const gy = chair.y || 0;
        const targets = [[chair.x, gy + 0.55, chair.z], [chair.x, gy + 1.15, chair.z]];
        const rate = 1 - Math.exp(-dt * 9);
        let changed = false;
        for (const o of occluders) {
          let block = false;
          const dCam = boxDist(o, ex, ez, 0);
          // 鏡頭很靠近的遮擋物會佔掉大半畫面：用矩形上離鏡頭最近的點判斷是否在鏡頭前方（矩形中心可能在鏡頭後方）
          if (dCam < 1.6 && cp.y < o.y1 + 0.2) {
            const c = Math.cos(o.yaw), sn = Math.sin(o.yaw);
            const ddx = ex - o.x, ddz = ez - o.z;
            const lx = ddx * c - ddz * sn, lz = ddx * sn + ddz * c;
            const cx = Math.max(-o.hx, Math.min(o.hx, lx)), cz = Math.max(-o.hz, Math.min(o.hz, lz));
            const wx = o.x + cx * c + cz * sn, wz = o.z - cx * sn + cz * c;
            if ((wx - ex) * fwd.x + (wz - ez) * fwd.z > -0.15 || dCam < 0.6) block = true;
          }
          if (!block) {
            for (const tg of targets) {
              if (segHits(o, [ex, cp.y, ez], tg, 0.05)) { block = true; break; }
            }
          }
          const goal = block ? 1 : 0;
          if (Math.abs(goal - o.fade) > 0.002) { o.fade += (goal - o.fade) * rate; changed = true; }
          else if (o.fade !== goal) { o.fade = goal; changed = true; }
        }
        if (changed) {
          for (const a of attrs) {
            for (let i = 0; i < a.idx.length; i++) a.attr.array[i] = occluders[a.idx[i]].fade;
            a.attr.needsUpdate = true;
          }
        }
        return { pull, x: ex, z: ez };
      },
      reset() { pull = 0; for (const o of occluders) o.fade = 0; },
    };
  };


  // ===== 走道兩旁的辦公室傢俱（3D 模型）=====
  // 物件是否整個在賽道外：檢查中心與四角
  const footprintFree = (x, z, hx, hz, ry, margin = M_PROP) => {
    const c = Math.cos(ry), sn = Math.sin(ry);
    for (const [a, b] of [[0, 0], [hx, hz], [hx, -hz], [-hx, hz], [-hx, -hz]]) {
      const wx = x + a * c + b * sn, wz = z - a * sn + b * c;
      if (track.nearest(wx, wz).dist < margin) return false;
    }
    return true;
  };
  // side 側、側向 lat 處放一個模型，模型正面（+Z）朝向走道
  const putModel = (name, side, s, lat, { scale = 1, yaw = 0, hx = 0.5, hz = 0.4, y = 0 } = {}) => {
    const p = track.pointAtS(s, side * lat);
    const ry = Math.atan2(-p.nx * side, -p.nz * side) + yaw;
    if (!footprintFree(p.x, p.z, hx * scale, hz * scale, ry)) return false;
    place(name, p.x, p.z, ry, scale, y);
    stats.props++;
    return true;
  };
  // 自製辦公椅（簡化 3D：椅座、椅背、氣壓棒、五爪腳）
  const chairParts = [];
  {
    const seat = new THREE.CylinderGeometry(0.24, 0.22, 0.07, 14); seat.translate(0, 0.47, 0);
    const back = new THREE.BoxGeometry(0.42, 0.46, 0.06); back.translate(0, 0.78, -0.22);
    const stem = new THREE.CylinderGeometry(0.025, 0.025, 0.4, 8); stem.translate(0, 0.25, 0);
    chairParts.push(seat, back, stem);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const leg = new THREE.BoxGeometry(0.04, 0.03, 0.3);
      leg.translate(0, 0.05, 0.15); leg.rotateY(a);
      chairParts.push(leg);
      const wheel = new THREE.CylinderGeometry(0.025, 0.025, 0.03, 6); wheel.rotateZ(Math.PI / 2); wheel.translate(Math.sin(a) * 0.29, 0.025, Math.cos(a) * 0.29);
      chairParts.push(wheel);
    }
  }
  const chairGeo = BufferGeometryUtils.mergeGeometries(chairParts.map((g) => (g.index ? g.toNonIndexed() : g)), false);
  const chairMats = [];
  const chairMeshList = [];

  // 桌子上的螢幕、鍵盤
  const screenGeos = [[], [], [], []];
  const monitorBackGeos = [];
  const deskTopItems = [];
  const addMonitor = (x, z, ry, variant, lift = 0) => {
    // ry：螢幕正面朝向
    const back = new THREE.BoxGeometry(0.56, 0.34, 0.025); back.translate(0, 1.02 + lift + 0.2, 0);
    back.applyMatrix4(mat(x, 0, z, ry));
    monitorBackGeos.push(back.index ? back.toNonIndexed() : back);
    const scr = new THREE.PlaneGeometry(0.53, 0.31); scr.translate(0, 1.02 + lift + 0.2, 0.014);
    scr.applyMatrix4(mat(x, 0, z, ry));
    screenGeos[variant % 4].push(scr.index ? scr.toNonIndexed() : scr);
    const stand = new THREE.BoxGeometry(0.05, 0.16, 0.04); stand.scale(1, 1 + (lift + 0.2) / 0.16, 1); stand.translate(0, 0.82 + (lift + 0.2) / 2, -0.02);
    stand.applyMatrix4(mat(x, 0, z, ry));
    monitorBackGeos.push(stand.index ? stand.toNonIndexed() : stand);
    const kb = new THREE.BoxGeometry(0.4, 0.015, 0.14); kb.translate(0, 0.762, 0.24);
    kb.applyMatrix4(mat(x, 0, z, ry));
    deskTopItems.push(kb.index ? kb.toNonIndexed() : kb);
  };

  // 以隔間板後方為準的橫向隔板：從沿線隔間板往外延伸，把辦公區切成一間一間的辦公隔間
  const finGeo = (side, s, l0, l1, y0, y1) => {
    const a = track.pointAtS(s, side * l0), b = track.pointAtS(s, side * l1);
    const dx = b.x - a.x, dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    const g = new THREE.BoxGeometry(0.06, y1 - y0, len);
    const ry = Math.atan2(dx, dz);
    g.applyMatrix4(mat((a.x + b.x) / 2, (y0 + y1) / 2, (a.z + b.z) / 2, ry));
    return g;
  };
  const deskTopProps = [];
  let bayIdx = 0;
  for (const side of [-1, 1]) {
    for (let s = BAY * 0.5; s < L; s += BAY) {
      bayIdx++;
      const type = zoneAt(side, s);
      if (!segValid(side, s - BAY * 0.5, s + BAY * 0.5, EDGE)) continue;
      const faceRy = (pp) => Math.atan2(-pp.nx * side, -pp.nz * side);
      if (type === 'cubicle' || type === 'glass') {
        // 橫向隔板：由走道邊往外延伸到背板，端面就在賽車線旁，形成一格一格的辦公隔間
        const sb = s - BAY * 0.5;
        const fm = fabricMats[(Math.floor(sb / (BAY * 2)) + (side > 0 ? 1 : 0)) % fabricMats.length];
        const pa = track.pointAtS(sb, side * EDGE), pb = track.pointAtS(sb, side * (EDGE + CUB_D));
        if (valid(pa.x, pa.z, M_EDGE) && valid(pb.x, pb.z, M_PROP) && segValid(side, sb - 0.1, sb + 0.1, EDGE + CUB_D, M_PROP)) {
          const idx = occluders.length;
          const l0 = EDGE - 0.02, l1 = EDGE + CUB_D + 0.08;
          const pm = track.pointAtS(sb, side * (l0 + l1) / 2);
          occluders.push({ x: pm.x, z: pm.z, yaw: pm.heading, hx: 0.07, hz: (l1 - l0) / 2, y0: 0, y1: CUB_H + 0.035, kind: 'partition', fade: 0 });
          const finPart = (matl, la, lb, y0, y1, cast) => {
            const a = track.pointAtS(sb, side * la), b = track.pointAtS(sb, side * lb);
            const len = Math.hypot(b.x - a.x, b.z - a.z);
            addFadePart(matl, new THREE.BoxGeometry(0.06, y1 - y0, len), mat((a.x + b.x) / 2, (y0 + y1) / 2, (a.z + b.z) / 2, Math.atan2(b.x - a.x, b.z - a.z)), idx, cast);
          };
          finPart(fm, EDGE, EDGE + CUB_D + 0.08, 0.04, CUB_H, true);
          finPart(aluMat, EDGE - 0.01, EDGE + CUB_D + 0.08, CUB_H, CUB_H + 0.035, false);
          // 端面收邊立柱
          const pe = track.pointAtS(sb, side * (EDGE + 0.03));
          addFadePart(aluMat, new THREE.BoxGeometry(0.1, CUB_H + 0.035, 0.045), mat(pe.x, (CUB_H + 0.035) / 2, pe.z, pe.heading + Math.PI / 2), idx, false);
        }
        const k = bayIdx % 5;
        if (k === 3) {
          // 檔案櫃＋盆栽的隔間
          putModel('drawer_cabinet', side, s - 0.45, EDGE + CUB_D - 0.45, { hx: 0.58, hz: 0.26, yaw: Math.PI });
          putModel('potted_plant_02', side, s + 0.6, EDGE + 0.9, { hx: 0.35, hz: 0.35, scale: 1.25 });
          putModel('wooden_display_shelves_01', side, s + 0.1, EDGE + CUB_D - 0.3, { hx: 0.55, hz: 0.2 });
        } else if (k === 4) {
          // 書架隔間
          putModel('modern_wooden_cabinet', side, s, EDGE + CUB_D - 0.36, { hx: 1.0, hz: 0.27 });
          putModel('pachira_aquatica_01', side, s + 0.2, EDGE + 0.75, { hx: 0.45, hz: 0.45 });
        } else {
          // 辦公桌隔間：桌子靠背板，桌面與螢幕面向走道
          const lat = EDGE + CUB_D - 0.75;
          const dp = track.pointAtS(s, side * lat);
          const ry = faceRy(dp);
          if (footprintFree(dp.x, dp.z, 1.0, 0.47, ry)) {
            place('metal_office_desk', dp.x, dp.z, ry);
            stats.desks++;
            for (const off of [-0.34, 0.34]) {
              const mp = track.pointAtS(s + off, side * (lat + 0.22));
              addMonitor(mp.x, mp.z, faceRy(mp), Math.floor(rnd() * 4), 0.0);
            }
            if (rnd() < 0.7) {
              const pp = track.pointAtS(s + 0.72, side * (lat - 0.05));
              const g = new THREE.BoxGeometry(0.22, 0.025, 0.3); g.applyMatrix4(mat(pp.x, 0.765, pp.z, pp.heading + rnd() * 0.5));
              deskTopProps.push(g.index ? g.toNonIndexed() : g);
            }
          }
          // 辦公椅：在桌子與走道之間、背對走道面向桌子
          const cp = track.pointAtS(s + (rnd() - 0.5) * 0.3, side * (lat - 0.8));
          const cry = faceRy(cp) + Math.PI;
          if (footprintFree(cp.x, cp.z, 0.3, 0.3, cry)) {
            const g = chairGeo.clone(); g.applyMatrix4(mat(cp.x, 0, cp.z, cry + (rnd() - 0.5) * 0.5));
            chairMeshList.push(g);
          }
          if (bayIdx % 6 === 1) putModel('potted_plant_02', side, s + 0.9, EDGE + 0.5, { hx: 0.3, hz: 0.3, scale: 1.1 });
        }
      } else if (type === 'wall') {
        const kk = bayIdx % 3;
        if (kk === 0) putModel('pachira_aquatica_01', side, s, EDGE + 0.6, { hx: 0.5, hz: 0.45 });
        else if (kk === 1) putModel('korean_fire_extinguisher_01', side, s, EDGE + 0.32, { hx: 0.2, hz: 0.2 });
      }
    }
  }

  // ===== 可淡出的遮擋物（柱子、隔間橫板）：各自成為 InstancedMesh 的一個實例，擋住鏡頭時可單獨變半透明 =====

  // ===== 支撐柱：方形米色柱子，貼在隔間端面外側，從地板到天花板 =====
  for (const side of [-1, 1]) {
    for (let s = 7; s < L; s += 14.4) {
      const sb = Math.round(s / BAY) * BAY;
      const lat = EDGE + 0.36;
      const p = track.pointAtS(sb, side * lat);
      if (!valid(p.x, p.z, M_PROP) || !segValid(side, sb - 0.4, sb + 0.4, lat, M_PROP)) continue;
      const idx = occluders.length;
      occluders.push({ x: p.x, z: p.z, yaw: p.heading, hx: 0.33, hz: 0.33, y0: 0, y1: CEIL_H, kind: 'column', fade: 0 });
      addFadePart(columnMat, new THREE.BoxGeometry(0.62, CEIL_H, 0.62), mat(p.x, CEIL_H / 2, p.z, p.heading), idx);
      addFadePart(baseboardMat, new THREE.BoxGeometry(0.66, 0.12, 0.66), mat(p.x, 0.06, p.z, p.heading), idx, false);
      stats.props++;
    }
  }

  return { flush, addGeo, place, instances, models, stats, valid, segValid, zoneAt, rnd, faceToTrack, EDGE, CEIL_H, mats: { wallMat, aluMat, darkTrimMat, baseboardMat, doorMat } };
}

const CUB_D = 2.3;         // 隔間深度（橫向隔板由走道邊往外延伸的長度）
