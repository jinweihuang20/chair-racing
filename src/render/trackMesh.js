import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { pbrSet, loadTex as loadTex2, checkerTexture, textTexture, loadHDR, clothTexture } from './assets.js';
import { buildRemadeMountain, getMountainEnvRT } from './mountainEnv.js';
import { buildOfficeEnvironment } from './officeEnv.js';
import { buildShutoEnvironment } from './shutoEnv.js';
import { buildWarehouseEnvironment } from './warehouseEnv.js';

const pmremCache = new Map();

// 程式產生的 canvas 貼圖只建立一次並重複使用。
// 以前每次重建場景（切換賽道、開始比賽、回到選單）都會重新產生一份，舊的 GPU 貼圖又沒有釋放，
// 在手機上累積到記憶體不足時就可能出現貼圖變黑、場景破圖，重建場景也比較慢。
const canvasTexCache = new Map();
function cachedCanvasTexture(key, make) {
  if (!canvasTexCache.has(key)) canvasTexCache.set(key, make());
  return canvasTexCache.get(key);
}

// 由模擬用的 Track 產生賽道與環境。環境只影響畫面，不影響模擬（除了賽道邊界已在模擬中）。

function surfaceMaterial(name, { repeatMeters = 2, color = 0xffffff, roughMul = 1, normalScale = 1, envIntensity = 1 } = {}) {
  const t = pbrSet(name);
  const m = new THREE.MeshStandardMaterial({
    map: t.map, normalMap: t.normalMap, roughnessMap: t.arm, aoMap: t.arm,
    color, roughness: roughMul, metalness: 0.0, envMapIntensity: envIntensity,
  });
  m.normalScale.set(normalScale, normalScale);
  m.userData.repeatMeters = repeatMeters;
  return m;
}

// 地下停車場地面：去色、提亮後的混凝土貼圖，加上伸縮縫格線
function garageConcreteMaterial(opts = {}) {
  const m = surfaceMaterial('concrete_floor_02', opts);
  m.map = loadTex2('tex/concrete_garage_diff_1k.webp', { srgb: true });
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
      #include <map_fragment>
      {
        // uv 已換算成重複次數；每 2 個重複（約 6.4m）一條伸縮縫
        vec2 gj = abs(fract(vMapUv / 2.0 + 0.5) - 0.5) * 2.0;
        float line = 1.0 - smoothstep(0.0, 0.012, min(gj.x, gj.y));
        diffuseColor.rgb *= mix(1.0, 0.62, line);
      }
    `);
  };
  m.customProgramCacheKey = () => 'garageConcrete';
  return m;
}

function setUVRepeat(geo, meters) {
  // 幾何的 uv 以公尺為單位，這裡換算成重複次數
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / meters, uv.getY(i) / meters);
  uv.needsUpdate = true;
}

// 沿賽道的帶狀幾何：lateral0..lateral1，高度 y，uv 以公尺計
function ribbon(track, l0, l1, y, { vScale = 1 } = {}) {
  const n = track.n;
  const pos = [], uv = [], idx = [], nor = [];
  for (let i = 0; i <= (track.open ? n - 1 : n); i++) {
    const k = i % n;
    const nx = -track.tz[k], nz = track.tx[k];
    const ey = track.hasElevation ? track.elev[k] : 0;
    pos.push(track.x[k] + nx * l0, y + ey, track.z[k] + nz * l0);
    pos.push(track.x[k] + nx * l1, y + ey, track.z[k] + nz * l1);
    nor.push(0, 1, 0, 0, 1, 0);
    uv.push(l0, track.s[i] * vScale, l1, track.s[i] * vScale);
  }
  const segs = track.open ? n - 1 : n;
  for (let i = 0; i < segs; i++) {
    const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
    idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  if (track.hasElevation) g.computeVertexNormals();
  return g;
}

// 垂直牆面（護欄）
function wallStrip(track, lateral, y0, y1) {
  const n = track.n;
  const pos = [], uv = [], idx = [], nor = [];
  const sign = Math.sign(lateral);
  for (let i = 0; i <= (track.open ? n - 1 : n); i++) {
    const k = i % n;
    const nx = -track.tz[k], nz = track.tx[k];
    const x = track.x[k] + nx * lateral, z = track.z[k] + nz * lateral;
    const ey = track.hasElevation ? track.elev[k] : 0;
    pos.push(x, y0 + ey, z, x, y1 + ey, z);
    nor.push(-nx * sign, 0, -nz * sign, -nx * sign, 0, -nz * sign);
    uv.push(track.s[i], y0, track.s[i], y1);
  }
  const segs = track.open ? n - 1 : n;
  for (let i = 0; i < segs; i++) {
    const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
    if (sign > 0) idx.push(a, c, b, b, c, d);
    else idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

function groundPlane(size, mat, y = 0) {
  const g = new THREE.PlaneGeometry(size, size);
  g.rotateX(-Math.PI / 2);
  // uv 以公尺
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * size, uv.getY(i) * size);
  setUVRepeat(g, mat.userData.repeatMeters || 2);
  const m = new THREE.Mesh(g, mat);
  m.position.y = y;
  m.receiveShadow = true;
  return m;
}

function seededRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 判斷某點是否離賽道夠遠
function farFromTrack(track, x, z, margin) {
  const n = track.nearest(x, z);
  return n.dist > track.halfWidth + margin;
}

// ---------- 道具 ----------
const shadow = (g) => { g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } }); return g; };

function monitorScreenTexture() {
  return cachedCanvasTexture('monitorScreenTexture', () => make_monitorScreenTexture());
}
function make_monitorScreenTexture() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 144;
  const g = c.getContext('2d');
  const grd = g.createLinearGradient(0, 0, 256, 144);
  grd.addColorStop(0, '#1b3a63'); grd.addColorStop(1, '#2e6096');
  g.fillStyle = grd; g.fillRect(0, 0, 256, 144);
  // 視窗
  g.fillStyle = '#e8ebef'; g.fillRect(28, 20, 170, 104);
  g.fillStyle = '#c9ced6'; g.fillRect(28, 20, 170, 12);
  g.fillStyle = '#e05a4e'; g.beginPath(); g.arc(36, 26, 3, 0, 7); g.fill();
  g.fillStyle = '#e0b04e'; g.beginPath(); g.arc(46, 26, 3, 0, 7); g.fill();
  g.fillStyle = '#5fb85f'; g.beginPath(); g.arc(56, 26, 3, 0, 7); g.fill();
  g.fillStyle = '#9aa3b0';
  for (let i = 0; i < 7; i++) g.fillRect(38, 42 + i * 11, 90 + ((i * 37) % 60), 4);
  g.fillStyle = '#1d2530'; g.fillRect(0, 134, 256, 10);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makeDesk(rnd = Math.random) {
  const g = new THREE.Group();
  const lam = pbrSet('laminate_floor_02');
  const topMat = new THREE.MeshStandardMaterial({ map: lam.map, color: 0xe2d3bd, roughness: 0.38 });
  const top = new THREE.Mesh(new RoundedBoxGeometry(1.6, 0.035, 0.8, 2, 0.012), topMat);
  top.position.y = 0.74;
  g.add(top);
  const legMat = new THREE.MeshStandardMaterial({ color: 0xd9dadd, metalness: 0.85, roughness: 0.32 });
  const panelMat = new THREE.MeshStandardMaterial({ color: 0xe8e6e1, roughness: 0.6 });
  // ㄇ 型金屬腳架
  for (const x of [-0.74, 0.74]) {
    for (const z of [-0.32, 0.32]) {
      const l = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.7, 0.04), legMat);
      l.position.set(x, 0.36, z);
      g.add(l);
    }
    const foot = new THREE.Mesh(new RoundedBoxGeometry(0.05, 0.025, 0.74, 1, 0.008), legMat);
    foot.position.set(x, 0.015, 0);
    g.add(foot);
  }
  // 前擋板
  const modesty = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.3, 0.018), panelMat);
  modesty.position.set(0, 0.55, -0.33);
  g.add(modesty);
  // 螢幕：薄邊框 + 支架 + 底座
  const bezelMat = new THREE.MeshPhysicalMaterial({ color: 0x0d0e10, roughness: 0.35, clearcoat: 0.3 });
  const mon = new THREE.Mesh(new RoundedBoxGeometry(0.62, 0.37, 0.018, 2, 0.006), bezelMat);
  mon.position.set(-0.05, 1.06, -0.2);
  g.add(mon);
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.585, 0.335), new THREE.MeshStandardMaterial({ map: monitorScreenTexture(), emissive: 0xffffff, emissiveMap: monitorScreenTexture(), emissiveIntensity: 0.55, roughness: 0.12 }));
  screen.position.set(-0.05, 1.06, -0.19);
  g.add(screen);
  const neck = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.2, 0.025), legMat);
  neck.position.set(-0.05, 0.86, -0.25);
  g.add(neck);
  const footB = new THREE.Mesh(new RoundedBoxGeometry(0.24, 0.012, 0.16, 1, 0.005), legMat);
  footB.position.set(-0.05, 0.763, -0.22);
  g.add(footB);
  // 鍵盤與滑鼠
  const kbMat = new THREE.MeshStandardMaterial({ color: 0x1e1f22, roughness: 0.55 });
  const kb = new THREE.Mesh(new RoundedBoxGeometry(0.44, 0.018, 0.15, 1, 0.006), kbMat);
  kb.position.set(-0.05, 0.767, 0.12);
  g.add(kb);
  const keys = new THREE.Mesh(new THREE.PlaneGeometry(0.41, 0.125), new THREE.MeshStandardMaterial({ map: keyboardTexture(), roughness: 0.6 }));
  keys.rotation.x = -Math.PI / 2;
  keys.position.set(-0.05, 0.777, 0.12);
  g.add(keys);
  const mouse = new THREE.Mesh(new THREE.SphereGeometry(0.032, 12, 8), new THREE.MeshPhysicalMaterial({ color: 0x222326, roughness: 0.35, clearcoat: 0.4 }));
  mouse.scale.set(0.8, 0.5, 1.35);
  mouse.position.set(0.27, 0.772, 0.13);
  g.add(mouse);
  // 馬克杯 / 文件
  if (rnd() < 0.6) {
    const mug = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.035, 0.095, 16), new THREE.MeshPhysicalMaterial({ color: rnd() < 0.5 ? 0xf1f1ee : 0x2d4d7a, roughness: 0.25, clearcoat: 0.6 }));
    mug.position.set(0.55, 0.805, -0.1);
    g.add(mug);
  }
  if (rnd() < 0.5) {
    const paper = new THREE.Mesh(new THREE.BoxGeometry(0.21, 0.012, 0.3), new THREE.MeshStandardMaterial({ color: 0xf4f3ee, roughness: 0.9 }));
    paper.position.set(-0.6, 0.764, 0.05);
    paper.rotation.y = (rnd() - 0.5) * 0.4;
    g.add(paper);
  }
  // 桌邊夾式隔板（部分桌子）
  if (rnd() < 0.45) {
    const div = new THREE.Mesh(new RoundedBoxGeometry(1.6, 0.42, 0.03, 1, 0.012), new THREE.MeshStandardMaterial({ map: clothTexture(), color: 0x6f7d8c, roughness: 0.95 }));
    div.position.set(0, 0.96, -0.4);
    div.castShadow = true; div.receiveShadow = true;
    g.add(div);
  }
  // 僅由桌面與螢幕等主體投射陰影，避免鍵盤／滑鼠／馬克杯／紙張產生上千次無謂陰影繪製
  top.castShadow = true; top.receiveShadow = true;
  modesty.castShadow = true; modesty.receiveShadow = true;
  mon.castShadow = true;
  return g;
}

function keyboardTexture() {
  return cachedCanvasTexture('keyboardTexture', () => make_keyboardTexture());
}
function make_keyboardTexture() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 80;
  const g = c.getContext('2d');
  g.fillStyle = '#1b1c1f'; g.fillRect(0, 0, 256, 80);
  for (let y = 0; y < 5; y++) for (let x = 0; x < 15; x++) {
    g.fillStyle = '#34363a'; g.fillRect(6 + x * 16.5, 5 + y * 14.5, 13, 11);
    g.fillStyle = '#45474c'; g.fillRect(6 + x * 16.5, 5 + y * 14.5, 13, 2);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function leafTexture() {
  return cachedCanvasTexture('leafTexture', () => make_leafTexture());
}
function make_leafTexture() {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 256;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 128, 256);
  const grd = g.createLinearGradient(0, 256, 0, 0);
  grd.addColorStop(0, '#1f4a1c'); grd.addColorStop(0.5, '#3c7a2e'); grd.addColorStop(1, '#5a9a3c');
  g.fillStyle = grd;
  g.beginPath();
  g.moveTo(64, 252);
  g.bezierCurveTo(10, 190, 4, 80, 64, 4);
  g.bezierCurveTo(124, 80, 118, 190, 64, 252);
  g.fill();
  g.strokeStyle = 'rgba(200,230,150,0.55)'; g.lineWidth = 3;
  g.beginPath(); g.moveTo(64, 250); g.lineTo(64, 10); g.stroke();
  g.lineWidth = 1.5;
  for (let i = 0; i < 9; i++) {
    const y = 40 + i * 22;
    g.beginPath(); g.moveTo(64, y + 14); g.lineTo(22, y - 8); g.stroke();
    g.beginPath(); g.moveTo(64, y + 14); g.lineTo(106, y - 8); g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makePlant() {
  const g = new THREE.Group();
  const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.16, 0.36, 24), new THREE.MeshPhysicalMaterial({ color: 0xd8d2c8, roughness: 0.35, clearcoat: 0.3 }));
  pot.position.y = 0.18;
  g.add(pot);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.215, 0.014, 8, 24), pot.material);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 0.36;
  g.add(rim);
  const soil = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.02, 20), new THREE.MeshStandardMaterial({ color: 0x2c211a, roughness: 1 }));
  soil.position.y = 0.35;
  g.add(soil);
  const leafMat = new THREE.MeshStandardMaterial({ map: leafTexture(), alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.45 });
  const leafGeo = new THREE.PlaneGeometry(0.2, 0.62, 1, 4);
  // 葉片彎曲
  const lp = leafGeo.attributes.position;
  for (let i = 0; i < lp.count; i++) {
    const y = lp.getY(i) + 0.31;
    lp.setZ(i, -Math.pow(y / 0.62, 2) * 0.18);
  }
  leafGeo.computeVertexNormals();
  leafGeo.translate(0, 0.31, 0);
  for (let i = 0; i < 14; i++) {
    const leaf = new THREE.Mesh(leafGeo, leafMat);
    const a = (i / 14) * Math.PI * 2 + (i % 2) * 0.3;
    const tilt = 0.35 + (i % 3) * 0.22;
    leaf.position.set(Math.cos(a) * 0.05, 0.36, Math.sin(a) * 0.05);
    leaf.rotation.set(0, -a + Math.PI / 2, 0);
    leaf.rotateX(tilt);
    leaf.rotateY(Math.PI / 2);
    const s = 0.8 + (i % 4) * 0.1;
    leaf.scale.set(s, s * (0.9 + (i % 2) * 0.25), s);
    g.add(leaf);
  }
  // 僅由花盆投射陰影，避免每片葉子（46×14 片）重複畫進陰影貼圖
  pot.castShadow = true; pot.receiveShadow = true;
  return g;
}

// 汽車側面輪廓（擠出），長軸為 Z
function makeParkedCar(color) {
  const g = new THREE.Group();
  const paint = new THREE.MeshPhysicalMaterial({ color, metalness: 0.55, roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.06 });
  const shape = new THREE.Shape();
  // x = 前後（+x 車頭），y = 高度
  shape.moveTo(-2.2, 0.32);
  shape.lineTo(-2.22, 0.72);
  shape.quadraticCurveTo(-2.2, 0.92, -1.95, 0.95);
  shape.lineTo(-1.55, 0.98);
  shape.quadraticCurveTo(-1.25, 1.38, -0.85, 1.46);
  shape.lineTo(0.45, 1.47);
  shape.quadraticCurveTo(0.95, 1.42, 1.25, 1.0);
  shape.lineTo(1.95, 0.9);
  shape.quadraticCurveTo(2.2, 0.86, 2.22, 0.66);
  shape.lineTo(2.2, 0.32);
  shape.quadraticCurveTo(2.2, 0.24, 2.05, 0.24);
  shape.lineTo(-2.05, 0.24);
  shape.quadraticCurveTo(-2.2, 0.24, -2.2, 0.32);
  const bodyGeo = new THREE.ExtrudeGeometry(shape, { depth: 1.62, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.08, bevelSegments: 3, curveSegments: 8 });
  bodyGeo.translate(0, 0, -0.81);
  bodyGeo.rotateY(-Math.PI / 2); // 讓 shape 的 x 軸對到 z
  const body = new THREE.Mesh(bodyGeo, paint);
  g.add(body);
  // 車窗玻璃（略小於車艙的深色帶）
  const glassMat = new THREE.MeshPhysicalMaterial({ color: 0x0b0f14, metalness: 0.3, roughness: 0.04, clearcoat: 1, envMapIntensity: 1.6 });
  const win = new THREE.Shape();
  win.moveTo(-1.5, 1.0);
  win.quadraticCurveTo(-1.22, 1.34, -0.85, 1.41);
  win.lineTo(0.42, 1.42);
  win.quadraticCurveTo(0.88, 1.37, 1.17, 1.02);
  win.closePath();
  const winGeo = new THREE.ExtrudeGeometry(win, { depth: 1.66, bevelEnabled: false, curveSegments: 8 });
  winGeo.translate(0, 0, -0.83);
  winGeo.rotateY(-Math.PI / 2);
  g.add(new THREE.Mesh(winGeo, glassMat));
  // 輪子 + 輪圈
  const tireGeo = new THREE.CylinderGeometry(0.33, 0.33, 0.22, 24);
  tireGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.2, 0.2, 0.23, 16);
  rimGeo.rotateZ(Math.PI / 2);
  const wm = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.85 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xb9bdc2, metalness: 1, roughness: 0.3 });
  for (const [x, z] of [[-0.84, 1.38], [0.84, 1.38], [-0.84, -1.38], [0.84, -1.38]]) {
    const w = new THREE.Mesh(tireGeo, wm);
    w.position.set(x, 0.33, z);
    g.add(w);
    const r = new THREE.Mesh(rimGeo, rimMat);
    r.position.set(x * 1.01, 0.33, z);
    g.add(r);
  }
  // 頭燈與尾燈
  const lightM = new THREE.MeshPhysicalMaterial({ color: 0xe8eef5, roughness: 0.05, clearcoat: 1, emissive: 0x333330, emissiveIntensity: 0.2 });
  const tailM = new THREE.MeshPhysicalMaterial({ color: 0x8e1212, roughness: 0.1, clearcoat: 1 });
  for (const s of [-1, 1]) {
    const hl = new THREE.Mesh(new RoundedBoxGeometry(0.42, 0.13, 0.05, 1, 0.02), lightM);
    hl.position.set(s * 0.58, 0.74, 2.2);
    g.add(hl);
    const tl = new THREE.Mesh(new RoundedBoxGeometry(0.36, 0.12, 0.05, 1, 0.02), tailM);
    tl.position.set(s * 0.6, 0.8, -2.21);
    g.add(tl);
  }
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.13), new THREE.MeshStandardMaterial({ color: 0xf2f2ee, roughness: 0.5 }));
  plate.position.set(0, 0.5, 2.27);
  g.add(plate);
  const grille = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.16, 0.03), new THREE.MeshStandardMaterial({ color: 0x151618, roughness: 0.5 }));
  grille.position.set(0, 0.52, 2.24);
  g.add(grille);
  for (const s of [-1, 1]) {
    const mirror = new THREE.Mesh(new RoundedBoxGeometry(0.16, 0.09, 0.07, 1, 0.02), paint);
    mirror.position.set(s * 0.95, 1.02, 0.85);
    g.add(mirror);
  }
  // 僅由車體投射陰影，避免輪胎／輪框／車燈／後照鏡產生上千次無謂陰影繪製
  body.castShadow = true; body.receiveShadow = true;
  return g;
}

function makePillar(h = 3.2, w = 0.7) {
  const conc = pbrSet('concrete_floor_02');
  const pgeo = new RoundedBoxGeometry(w, h, w, 2, 0.03);
  // 依實際尺寸縮放 UV（貼圖約 2m 一張），避免貼圖被拉長成木紋狀
  { const uv = pgeo.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (w / 2), uv.getY(i) * (h / 2)); }
  const m = new THREE.Mesh(pgeo, new THREE.MeshStandardMaterial({ map: loadTex2('tex/concrete_garage_diff_1k.webp', { srgb: true }), normalMap: conc.normalMap, color: 0xc2c3c2, roughness: 0.9 }));
  m.position.y = h / 2;
  // 黃黑警示條
  const band = new THREE.Mesh(new THREE.BoxGeometry(w + 0.012, 0.55, w + 0.012), new THREE.MeshStandardMaterial({ map: hazardTexture(), roughness: 0.55 }));
  band.position.y = 0.62;
  const g = new THREE.Group();
  g.add(m, band);
  // 柱腳防撞條
  const guard = new THREE.Mesh(new THREE.BoxGeometry(w + 0.03, 0.12, w + 0.03), new THREE.MeshStandardMaterial({ color: 0x2b2c2e, roughness: 0.7 }));
  guard.position.y = 0.06;
  g.add(guard);
  return shadow(g);
}

function hazardTexture() {
  return cachedCanvasTexture('hazardTexture', () => make_hazardTexture());
}
function make_hazardTexture() {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#e0b81f'; g.fillRect(0, 0, 128, 64);
  g.fillStyle = '#1a1a1a';
  for (let i = -2; i < 6; i++) {
    g.beginPath();
    g.moveTo(i * 32, 64); g.lineTo(i * 32 + 16, 64); g.lineTo(i * 32 + 48, 0); g.lineTo(i * 32 + 32, 0);
    g.closePath(); g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(2, 1);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makeWaterTower() {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0xc3c7ca, metalness: 0.9, roughness: 0.32 });
  const tank = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.3, 2.2, 32), mat);
  tank.position.y = 2.6;
  g.add(tank);
  // 不鏽鋼環箍
  for (const y of [1.75, 2.6, 3.45]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.31, 0.025, 6, 32), mat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = y;
    g.add(ring);
  }
  const top = new THREE.Mesh(new THREE.ConeGeometry(1.4, 0.6, 32), mat);
  top.position.y = 4.0;
  g.add(top);
  const vent = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.25, 12), mat);
  vent.position.y = 4.35;
  g.add(vent);
  const legMat = new THREE.MeshStandardMaterial({ color: 0x7d8288, metalness: 0.8, roughness: 0.45 });
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.09, 1.55, 0.09), legMat);
    leg.position.set(Math.cos(a) * 0.9, 0.78, Math.sin(a) * 0.9);
    g.add(leg);
  }
  // 爬梯
  for (let y = 0.3; y < 3.6; y += 0.3) {
    const rung = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.4, 6), legMat);
    rung.rotation.z = Math.PI / 2;
    rung.position.set(0, y, 1.36);
    g.add(rung);
  }
  for (const x of [-0.2, 0.2]) {
    const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 3.5, 6), legMat);
    rail.position.set(x, 1.85, 1.36);
    g.add(rail);
  }
  tank.castShadow = true; tank.receiveShadow = true;
  return g;
}

function makeACUnit() {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0xc9cccf, metalness: 0.7, roughness: 0.42 });
  const body = new THREE.Mesh(new RoundedBoxGeometry(1.4, 0.9, 1.0, 2, 0.03), bodyMat);
  body.position.y = 0.55;
  g.add(body);
  const grilleMat = new THREE.MeshStandardMaterial({ color: 0x2a2c2f, metalness: 0.5, roughness: 0.6 });
  const fan = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 0.03, 28), grilleMat);
  fan.position.y = 1.01;
  g.add(fan);
  // 風扇護網
  for (let r = 0.1; r <= 0.38; r += 0.07) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.006, 4, 28), new THREE.MeshStandardMaterial({ color: 0x8b8f93, metalness: 0.8, roughness: 0.4 }));
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 1.03;
    g.add(ring);
  }
  // 側面百葉
  for (let y = 0.25; y < 0.9; y += 0.07) {
    const slat = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.015, 0.01), grilleMat);
    slat.position.set(0, y, 0.505);
    g.add(slat);
  }
  for (const [x, z] of [[-0.55, -0.35], [0.55, -0.35], [-0.55, 0.35], [0.55, 0.35]]) {
    const l = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.1, 0.08), bodyMat);
    l.position.set(x, 0.05, z);
    g.add(l);
  }
  return shadow(g);
}

// 起跑布條貼圖：依布條比例產生，文字保持正常比例
function bannerTexture(aspect, label = 'START') {
  return cachedCanvasTexture('banner' + aspect.toFixed(4) + label, () => make_bannerTexture(aspect, label));
}
function make_bannerTexture(aspect, label = 'START') {
  const h = 256, w = Math.round(h * aspect);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.fillStyle = '#111317'; g.fillRect(0, 0, w, h);
  // 兩端黑白格旗
  const cs = h / 4;
  for (const x0 of [0, w - cs * 6]) {
    for (let y = 0; y < 4; y++) for (let x = 0; x < 6; x++) {
      g.fillStyle = (x + y) % 2 ? '#151515' : '#ececec';
      g.fillRect(x0 + x * cs, y * cs, cs, cs);
    }
  }
  g.strokeStyle = '#d9a441'; g.lineWidth = 8;
  g.strokeRect(cs * 6 + 6, 6, w - cs * 12 - 12, h - 12);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  const font = (px) => `bold ${px}px "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", sans-serif`;
  g.font = font(150);
  const t1 = '椅上拉力賽', t2 = label;
  const w1 = g.measureText(t1).width, w2 = g.measureText(t2).width;
  const gap = 70;
  const total = w1 + gap + w2;
  const cx = w / 2;
  g.fillStyle = '#f5f5f5';
  g.fillText(t1, cx - total / 2 + w1 / 2, h / 2 + 6);
  g.fillStyle = '#e8b64c';
  g.fillText(t2, cx + total / 2 - w2 / 2, h / 2 + 6);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// 建築外牆：窗戶貼圖（含少量亮燈窗戶）
function facadeTexture(base, glass, lit, seed) {
  return cachedCanvasTexture(['facade', base, glass, lit, seed].join('|'), () => make_facadeTexture(base, glass, lit, seed));
}
function make_facadeTexture(base, glass, lit, seed) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = base; g.fillRect(0, 0, 256, 256);
  const rnd = seededRandom(seed);
  for (let y = 0; y < 8; y++) {
    // 樓層線
    g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(0, y * 32 + 30, 256, 2);
    for (let x = 0; x < 6; x++) {
      const r = rnd();
      g.fillStyle = r < 0.12 ? lit : glass;
      g.fillRect(x * 42 + 9, y * 32 + 6, 26, 20);
      g.fillStyle = 'rgba(255,255,255,0.12)'; g.fillRect(x * 42 + 9, y * 32 + 6, 26, 3);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function makeBuilding(w, h, d, rnd) {
  const g = new THREE.Group();
  const palettes = [
    ['#8d8a86', '#3d4c5e', '#f1d79a'],
    ['#a39a8c', '#4a5560', '#ffe2a6'],
    ['#6f7680', '#2f3d4d', '#ffd98a'],
    ['#9b7f70', '#3a4654', '#f6dca0'],
    ['#b5b0a6', '#566472', '#fff0c8'],
  ];
  const pal = palettes[Math.floor(rnd() * palettes.length)];
  const tex = facadeTexture(pal[0], pal[1], pal[2], Math.floor(rnd() * 10000));
  const mats = [];
  // BoxGeometry 面順序：+x, -x, +y, -y, +z, -z；每層約 3.2m、每窗格約 3m
  for (let i = 0; i < 6; i++) {
    if (i === 2 || i === 3) { mats.push(new THREE.MeshStandardMaterial({ color: 0x6b6762, roughness: 0.9 })); continue; }
    const fw = (i < 2) ? d : w;
    const rx = Math.max(1, fw / 18), ry = Math.max(1, h / 25.6);
    // 同一張外牆貼圖、同樣的重複次數共用一份複本，避免每次重建場景都新增 GPU 貼圖
    const t = cachedCanvasTexture(`facadeClone|${tex.uuid}|${rx}|${ry}`, () => {
      const c = tex.clone();
      c.needsUpdate = true;
      c.repeat.set(rx, ry);
      return c;
    });
    mats.push(new THREE.MeshStandardMaterial({ map: t, roughness: 0.6, metalness: 0.1 }));
  }
  const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mats);
  body.position.y = h / 2;
  g.add(body);
  // 屋頂女兒牆與水塔 / 機房
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x8a8680, roughness: 0.9 });
  const rim = new THREE.Mesh(new THREE.BoxGeometry(w + 0.4, 0.8, d + 0.4), roofMat);
  rim.position.y = h + 0.3;
  g.add(rim);
  if (rnd() < 0.6) {
    const ph = new THREE.Mesh(new THREE.BoxGeometry(w * 0.3, 3, d * 0.3), roofMat);
    ph.position.set((rnd() - 0.5) * w * 0.4, h + 2, (rnd() - 0.5) * d * 0.4);
    g.add(ph);
  }
  if (rnd() < 0.35) {
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.4, 2.6, 14), new THREE.MeshStandardMaterial({ color: 0xb9bdc0, metalness: 0.8, roughness: 0.4 }));
    tank.position.set((rnd() - 0.5) * w * 0.4, h + 2.2, (rnd() - 0.5) * d * 0.4);
    g.add(tank);
  }
  return g;
}

// 辦公室用的低矮起跑拱門：布條底部約 2.3m，位於 3.1m 天花板下方
function makeLowStartGate(track, atS, label, hs) {
  const g = new THREE.Group();
  const p = track.pointAtS(atS);
  const hw = track.halfWidth + 1.2;
  const metal = new THREE.MeshStandardMaterial({ color: 0x2a2c30, metalness: 0.8, roughness: 0.4 });
  const top = 2.95;
  for (const s of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, top, 0.14), metal);
    post.position.set(p.x + p.nx * s * hw, top / 2, p.z + p.nz * s * hw);
    post.rotation.y = p.heading;
    post.castShadow = true;
    g.add(post);
  }
  const bw = hw * 2 + 0.2, bh = 0.62;
  const by = top - bh / 2;
  const bannerTex = bannerTexture(bw / bh, label);
  const banner = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, 0.08), new THREE.MeshStandardMaterial({ color: 0x111317, roughness: 0.7 }));
  banner.position.set(p.x, by, p.z);
  banner.rotation.y = p.heading;
  g.add(banner);
  const faceMat = new THREE.MeshStandardMaterial({ map: bannerTex, roughness: 0.75 });
  for (const sgn of [-1, 1]) {
    const face = new THREE.Mesh(new THREE.PlaneGeometry(bw, bh), faceMat);
    face.position.set(p.x + p.tx * sgn * 0.045, by, p.z + p.tz * sgn * 0.045);
    face.rotation.y = p.heading + (sgn < 0 ? Math.PI : 0);
    g.add(face);
  }
  return g;
}

// 起跑拱門
function makeStartGate(track, atS = 0, label = 'START', hs = 1) {
  if (hs !== 1) return makeLowStartGate(track, atS, label, hs);
  const g = new THREE.Group();
  const p = track.pointAtS(atS);
  const hw = track.halfWidth + 1.2;
  const metal = new THREE.MeshStandardMaterial({ color: 0x2a2c30, metalness: 0.8, roughness: 0.4 });
  for (const s of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 4.6, 12), metal);
    post.position.set(p.x + p.nx * s * hw, 2.3, p.z + p.nz * s * hw);
    post.castShadow = true;
    g.add(post);
  }
  // 布條尺寸：貼圖長寬比與布條一致，文字才不會被拉伸變形
  const bw = hw * 2 + 0.2, bh = 1.0;
  const bannerTex = bannerTexture(bw / bh, label);
  const banner = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, 0.1), new THREE.MeshStandardMaterial({ color: 0x111317, roughness: 0.7 }));
  banner.position.set(p.x, 3.95, p.z);
  banner.rotation.y = p.heading;
  banner.castShadow = true;
  g.add(banner);
  // 兩面各貼一張文字平面，確保從起跑方向看文字不會左右顛倒
  const faceMat = new THREE.MeshStandardMaterial({ map: bannerTex, roughness: 0.75 });
  for (const sgn of [-1, 1]) {
    const face = new THREE.Mesh(new THREE.PlaneGeometry(bw, bh), faceMat);
    face.position.set(p.x + p.tx * sgn * 0.055, 3.95, p.z + p.tz * sgn * 0.055);
    face.rotation.y = p.heading + (sgn < 0 ? Math.PI : 0);
    g.add(face);
  }
  // 桁架斜撐
  for (const s2 of [-1, 1]) {
    const brace = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.0, 8), metal);
    brace.position.set(p.x + p.nx * s2 * (hw - 0.35), 4.25, p.z + p.nz * s2 * (hw - 0.35));
    brace.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(p.nx * s2, -1, p.nz * s2).normalize());
    g.add(brace);
  }
  // 有海拔的山道：整座拱門跟著路面高度抬高
  if (track.hasElevation) g.position.y = track.heightAtS(atS);
  return g;
}

// 讓平貼路面的標線跟著坡度傾斜
// 起點／終點的方格標線：直接用路面高度建立四個角，貼著坡面
function slopeLineGeometry(track, atS, hw, len = 0.8) {
  const p = track.pointAtS(atS);
  const corners = [];
  for (const [lat, along] of [[hw, -len / 2], [-hw, -len / 2], [hw, len / 2], [-hw, len / 2]]) {
    const ss = track.open ? Math.max(0, Math.min(track.length, atS + along)) : track.wrapS(atS + along);
    const y = 0.02 + track.heightAtS(ss);
    corners.push(p.x + p.nx * lat + p.tx * along, y, p.z + p.nz * lat + p.tz * along);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(corners, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 1, 1], 2));
  g.setIndex([0, 2, 1, 1, 2, 3]);
  g.computeVertexNormals();
  return g;
}

function curbMaterial() {
  return cachedCanvasTexture('curbMaterial', () => make_curbMaterial());
}
function make_curbMaterial() {
  // 紅白相間的路緣：用 canvas
  const c = document.createElement('canvas');
  c.width = 128; c.height = 32;
  const g = c.getContext('2d');
  g.fillStyle = '#c8281e'; g.fillRect(0, 0, 64, 32);
  g.fillStyle = '#eeeeea'; g.fillRect(64, 0, 64, 32);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshStandardMaterial({ map: t, roughness: 0.7 });
}

// 高級感調整：每條賽道各自的環境反射強度（envI）、輪廓光（rim，從主光反方向偏低處打來，勾出角色與椅子邊緣）
// 與室內遠景薄霧（fog）。全部只改光照參數，不新增貼圖或後處理。
export const ENV = {
  office: { hdr: 'empty_warehouse_01', background: true, sun: { color: 0xfff1dc, intensity: 3.3, dir: [0.5, 1, 0.35] }, exposure: 1.02, hemi: 0.18, envI: 1.05, rim: { color: 0xdfe8ff, intensity: 0.6 }, fog: { color: 0xd9d3c6, density: 0.0075 } },
  parking: { hdr: 'parking_garage', background: false, sun: { color: 0xeef2ff, intensity: 3.3, dir: [0.3, 1, 0.2] }, exposure: 0.96, hemi: 1.0, envI: 1.2, rim: { color: 0xcfe0ff, intensity: 0.6 }, fog: { color: 0x8e9296, density: 0.008 } },
  rooftop: { hdr: 'venice_sunset', background: true, sun: { color: 0xffb070, intensity: 3.8, dir: [-0.8, 0.45, 0.5] }, exposure: 1.04, hemi: 0.28, envI: 1.25 },
  // 山道：秋名與赤城皆為晴朗白天
  akina: { hdr: 'kloppenheim_06', background: true, sun: { color: 0xfff4e2, intensity: 3.55, dir: [0.42, 1, 0.36] }, exposure: 1.02, hemi: 0.42, hemiSky: 0xd6e8ff, hemiGround: 0x5a6648, shadowRadius: 1.6, mountain: true, envI: 1.05, rim: { color: 0xcfe0ff, intensity: 0.6 } },
  akagi: { hdr: 'kloppenheim_06', background: true, sun: { color: 0xfff3e0, intensity: 3.35, dir: [0.45, 1, 0.3] }, exposure: 1.0, hemi: 0.38, mountain: true, envI: 1.05, rim: { color: 0xcfe0ff, intensity: 0.6 } },
  // 東京首都高 C1：夜間高架，自訂夜空 PMREM 環境光，冷藍月光＋暖橘路面反彈光
  shuto: { hdr: null, customEnv: true, background: false, night: true, sun: { color: 0xb9d0ff, intensity: 2.45, dir: [0.35, 0.95, 0.25] }, exposure: 1.46, hemi: 1.28, hemiSky: 0x7d95c9, hemiGround: 0x826040, shadowRadius: 2.0, envI: 1.3, rim: { color: 0xffb070, intensity: 0.9 } },
  // 居家倉儲大賣場：明亮工業日光燈
  warehouse: { hdr: 'empty_warehouse_01', background: false, sun: { color: 0xfffcf5, intensity: 2.6, dir: [0.25, 1, 0.2] }, exposure: 1.0, hemi: 0.72, hemiSky: 0xffffff, hemiGround: 0x7a756e, shadowRadius: 2.4, envI: 1.05, rim: { color: 0xe6eeff, intensity: 0.54 } },
};

// 色調映射：Khronos PBR Neutral。比 ACES 更能保留材質原色與飽和度，亮部不會偏白，
// 暗部層次也比較完整；只是渲染器設定，沒有效能成本。
export const PREMIUM_TONE_MAPPING = THREE.NeutralToneMapping;

export async function buildEnvironment(scene, track, renderer) {
  const env = track.def.env;
  const cfg = ENV[env] || ENV.office;
  const group = new THREE.Group();
  scene.add(group);

  // 環境光照：山道改用預先烘培的天空環境反射貼圖（不依賴無關 HDR），其他賽道沿用快取 HDR
  if (cfg.mountain) {
    const envRT = getMountainEnvRT(renderer, env);
    scene.environment = envRT.texture;
    // 明確設定背景色，避免沿用上一條賽道的 HDR 背景貼圖
    scene.background = new THREE.Color(env === 'akina' ? 0xc6d9ea : 0xc2d6e8);
    scene.backgroundBlurriness = 0;
    scene.backgroundIntensity = 1.0;
  } else if (cfg.customEnv) {
    scene.fog = null;
    scene.background = new THREE.Color(0x060b18);
    scene.backgroundBlurriness = 0;
    scene.backgroundIntensity = 1.0;
  } else {
    scene.fog = null;
    const hdr = await loadHDR(cfg.hdr);
    let envRT = pmremCache.get(hdr);
    if (!envRT) {
      const pmrem = new THREE.PMREMGenerator(renderer);
      envRT = pmrem.fromEquirectangular(hdr);
      pmrem.dispose();
      pmremCache.set(hdr, envRT);
    }
    scene.environment = envRT.texture;
    if (cfg.background) {
      scene.background = hdr;
      scene.backgroundBlurriness = env === 'office' ? 0.15 : 0.02;
      scene.backgroundIntensity = env === 'office' ? 0.9 : 1.0;
    } else {
      scene.background = new THREE.Color(0x0c0e12);
    }
  }
  renderer.toneMapping = PREMIUM_TONE_MAPPING;
  renderer.toneMappingExposure = cfg.exposure;
  scene.environmentIntensity = cfg.envI ?? 1.0;

  const hw = track.halfWidth;
  const shoulder = 0.9;
  let mountainMeta = null;

  let officeCtx = null;
  let envMeta = null;
  if (env === 'office') {
    officeCtx = await buildOfficeEnvironment(scene, group, track, { makeDesk });
  } else if (env === 'shuto') {
    envMeta = await buildShutoEnvironment(scene, group, track, renderer);
  } else if (env === 'warehouse') {
    envMeta = await buildWarehouseEnvironment(scene, group, track);
  } else if (false) {
    const floor = surfaceMaterial('dirty_carpet', { repeatMeters: 1.5, color: 0xb9bcc4 });
    group.add(groundPlane(260, floor, 0));
    const road = surfaceMaterial('laminate_floor_02', { repeatMeters: 1.6, color: 0xffffff, roughMul: 0.8, envIntensity: 1.2 });
    const rg = ribbon(track, -hw - shoulder, hw + shoulder, 0.012);
    setUVRepeat(rg, 1.6);
    const rm = new THREE.Mesh(rg, road);
    rm.receiveShadow = true;
    group.add(rm);

    // 玻璃帷幕牆
    const wallH = 4.2, R = 78;
    const glass = new THREE.MeshPhysicalMaterial({ color: 0x9fb4c8, metalness: 0.1, roughness: 0.05, transmission: 0, transparent: true, opacity: 0.28, side: THREE.DoubleSide, envMapIntensity: 1.5 });
    const walls = new THREE.Mesh(new THREE.CylinderGeometry(R, R, wallH, 64, 1, true), glass);
    walls.position.y = wallH / 2;
    group.add(walls);
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x3a3d42, metalness: 0.7, roughness: 0.4 });
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      const f = new THREE.Mesh(new THREE.BoxGeometry(0.12, wallH, 0.18), frameMat);
      f.position.set(Math.cos(a) * R, wallH / 2, Math.sin(a) * R);
      f.rotation.y = -a;
      group.add(f);
    }
    const ceil = new THREE.Mesh(new THREE.CircleGeometry(R, 64), new THREE.MeshStandardMaterial({ color: 0xe9e7e2, roughness: 0.9, side: THREE.DoubleSide }));
    ceil.rotation.x = Math.PI / 2;
    ceil.position.y = wallH;
    group.add(ceil);
    // 天花板燈板
    const lampMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff6e6, emissiveIntensity: 2.2 });
    for (let x = -60; x <= 60; x += 12) for (let z = -60; z <= 60; z += 12) {
      if (x * x + z * z > (R - 4) ** 2) continue;
      const lamp = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.6), lampMat);
      lamp.rotation.x = Math.PI / 2;
      lamp.position.set(x, wallH - 0.02, z);
      group.add(lamp);
    }
    // 辦公桌、盆栽
    const rnd = seededRandom(11);
    const deskProtos = [makeDesk(rnd), makeDesk(rnd), makeDesk(rnd), makeDesk(rnd)];
    let placed = 0;
    for (let tries = 0; tries < 600 && placed < 46; tries++) {
      const x = (rnd() - 0.5) * 140, z = (rnd() - 0.5) * 140;
      if (x * x + z * z > (R - 6) ** 2) continue;
      if (!farFromTrack(track, x, z, 3.4)) continue;
      const d = deskProtos[Math.floor(rnd() * deskProtos.length)].clone();
      d.position.set(x, 0, z);
      d.rotation.y = Math.floor(rnd() * 4) * Math.PI / 2;
      group.add(d);
      placed++;
    }
    const plantProto = makePlant();
    for (let i = 0; i < 40; i++) {
      const a = (i / 40) * Math.PI * 2;
      const x = Math.cos(a) * (R - 3), z = Math.sin(a) * (R - 3);
      const p = plantProto.clone();
      p.position.set(x, 0, z);
      group.add(p);
    }
    // 中央區域
    for (let tries = 0, k = 0; tries < 100 && k < 6; tries++) {
      const x = (rnd() - 0.5) * 30, z = (rnd() - 0.5) * 30;
      if (!farFromTrack(track, x, z, 3)) continue;
      const p = plantProto.clone(); p.position.set(x, 0, z); group.add(p); k++;
    }
  } else if (env === 'parking') {
    const floor = garageConcreteMaterial({ repeatMeters: 3.2, color: 0xa4a8ab, roughMul: 0.78 });
    group.add(groundPlane(240, floor, 0));
    const rg = ribbon(track, -hw - shoulder, hw + shoulder, 0.012);
    setUVRepeat(rg, 3);
    const road = garageConcreteMaterial({ repeatMeters: 3.2, color: 0x94999d, roughMul: 0.48, envIntensity: 1.45 });
    const rm = new THREE.Mesh(rg, road);
    rm.receiveShadow = true;
    group.add(rm);
    // 天花板與樑
    const ceilH = 3.4;
    const ceil = new THREE.Mesh(new THREE.PlaneGeometry(240, 240), new THREE.MeshStandardMaterial({ map: pbrSet('concrete_floor_02').map, color: 0xbdbdb8, roughness: 0.95, side: THREE.DoubleSide, emissive: 0x555550, emissiveIntensity: 0.35 }));
    // 以 UV 控制重複，避免複製尚未載入的貼圖（會產生 "no image data" 警告）
    { const uv = ceil.geometry.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 60, uv.getY(i) * 60); }
    ceil.material.color.set(0xd6d6d2);
    ceil.material.emissive.set(0x8a8a86);
    ceil.material.emissiveIntensity = 0.24;
    ceil.rotation.x = Math.PI / 2;
    ceil.position.y = ceilH;
    group.add(ceil);
    // 外牆
    const wallMat = new THREE.MeshStandardMaterial({ map: pbrSet('concrete_floor_02').map, color: 0xc4c4c0, roughness: 0.95, side: THREE.BackSide, emissive: 0x555552, emissiveIntensity: 0.4 });
    const wall = new THREE.Mesh(new THREE.CylinderGeometry(95, 95, ceilH, 48, 1, true), wallMat);
    wall.position.y = ceilH / 2;
    group.add(wall);
    // 日光燈
    const lampMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xeaf2ff, emissiveIntensity: 6.0 });
    const rnd = seededRandom(5);
    for (let x = -84; x <= 84; x += 10) for (let z = -84; z <= 84; z += 14) {
      if (x * x + z * z > 90 ** 2) continue;
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.06, 0.22), lampMat);
      lamp.position.set(x, ceilH - 0.05, z);
      group.add(lamp);
    }
    // 柱子
    for (let x = -80; x <= 80; x += 12) for (let z = -80; z <= 80; z += 12) {
      if (x * x + z * z > 88 ** 2) continue;
      if (!farFromTrack(track, x, z, 2.2)) continue;
      const p = makePillar(ceilH);
      p.position.set(x, 0, z);
      group.add(p);
    }
    // 停車格線與停放車輛
    const lineMat = new THREE.MeshStandardMaterial({ color: 0xe8e3cf, roughness: 0.8 });
    const colors = [0x8a1c1c, 0x1f2f55, 0xd8d8d8, 0x222325, 0x5b6168, 0x2d4a3a, 0xb8b0a0];
    for (let i = 0; i < 90; i++) {
      const x = (rnd() - 0.5) * 170, z = (rnd() - 0.5) * 170;
      if (x * x + z * z > 86 ** 2) continue;
      if (!farFromTrack(track, x, z, 4.2)) continue;
      const n = track.nearest(x, z);
      const p = track.pointAtS(n.s);
      const rot = p.heading + Math.PI / 2;
      if (rnd() < 0.7) {
        const car = makeParkedCar(colors[Math.floor(rnd() * colors.length)]);
        car.position.set(x, 0, z);
        car.rotation.y = rot;
        group.add(car);
      }
      for (const s of [-1.3, 1.3]) {
        const line = new THREE.Mesh(new THREE.PlaneGeometry(5.0, 0.1), lineMat);
        line.rotation.x = -Math.PI / 2;
        line.rotation.z = -rot;
        line.position.set(x + Math.cos(rot) * s, 0.006, z - Math.sin(rot) * s);
        group.add(line);
      }
    }
  } else if (cfg.mountain) {
    // 山道（秋名山、赤城山）：重製版（預烘培環境光、分塊 LOD、視錐／距離剔除、遠山大氣）
    mountainMeta = buildRemadeMountain(group, track, { shoulder });
    scene.fog = mountainMeta.fog;
    scene.background = new THREE.Color(mountainMeta.cfg.fogColor);
  } else {
    // 頂樓
    const floor = surfaceMaterial('concrete_floor_02', { repeatMeters: 2.5, color: 0xc2beb6 });
    group.add(groundPlane(200, floor, 0));
    const rg = ribbon(track, -hw - shoulder, hw + shoulder, 0.012);
    setUVRepeat(rg, 2.5);
    const road = surfaceMaterial('asphalt_track', { repeatMeters: 2.5, color: 0xffffff, roughMul: 0.82, envIntensity: 1.15 });
    const rm = new THREE.Mesh(rg, road);
    rm.receiveShadow = true;
    group.add(rm);
    // 女兒牆
    const par = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ map: pbrSet('concrete_floor_02').map, color: 0xd8d2c8, roughness: 0.9 }));
    const half = 72;
    for (const [x, z, sx, sz] of [[0, -half, half * 2, 0.4], [0, half, half * 2, 0.4], [-half, 0, 0.4, half * 2], [half, 0, 0.4, half * 2]]) {
      const w = par.clone();
      w.scale.set(sx, 1.1, sz);
      w.position.set(x, 0.55, z);
      w.castShadow = true; w.receiveShadow = true;
      group.add(w);
    }
    const rnd = seededRandom(3);
    const wt = makeWaterTower();
    const ac = makeACUnit();
    for (let tries = 0, k = 0; tries < 300 && k < 22; tries++) {
      const x = (rnd() - 0.5) * 130, z = (rnd() - 0.5) * 130;
      if (Math.abs(x) > half - 4 || Math.abs(z) > half - 4) continue;
      if (!farFromTrack(track, x, z, 3.5)) continue;
      const o = (k % 3 === 0 ? wt : ac).clone();
      o.position.set(x, 0, z);
      o.rotation.y = rnd() * Math.PI;
      group.add(o);
      k++;
    }
    // 遠處城市天際線（簡單量體）
    for (let i = 0; i < 80; i++) {
      const a = rnd() * Math.PI * 2;
      const r = 115 + rnd() * 170;
      const h = 14 + rnd() * 62;
      const b = makeBuilding(10 + rnd() * 18, h, 10 + rnd() * 18, rnd);
      b.position.set(Math.cos(a) * r, -14, Math.sin(a) * r);
      b.rotation.y = rnd() * Math.PI;
      group.add(b);
    }
    // 鄰近的較矮公寓（台灣常見磁磚公寓）
    for (let i = 0; i < 26; i++) {
      const a = rnd() * Math.PI * 2;
      const r = 86 + rnd() * 24;
      const h = 9 + rnd() * 12;
      const b = makeBuilding(9 + rnd() * 8, h, 9 + rnd() * 8, rnd);
      b.position.set(Math.cos(a) * r, -6, Math.sin(a) * r);
      b.rotation.y = a;
      group.add(b);
    }
  }

  // 路緣（紅白）；山道改用自己的路肩、邊線與護欄
  const curb = curbMaterial();
  // 辦公室：邊界改由走道牆／隔間板呈現，不再放紅白路緣與金屬護欄
  for (const s of (cfg.mountain || env === 'office' || env === 'shuto' || env === 'warehouse' ? [] : [-1, 1])) {
    const cg = ribbon(track, s * (hw + shoulder), s * (hw + shoulder + 0.35), 0.02);
    const uv = cg.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i), uv.getY(i) / 1.2);
    const cm = new THREE.Mesh(cg, curb);
    cm.receiveShadow = true;
    group.add(cm);
    // 護欄：金屬防撞護欄
    const railLat = s * (hw + shoulder + 0.45);
    const railMat = new THREE.MeshStandardMaterial({ color: 0xb7bcc2, metalness: 0.9, roughness: 0.38, side: THREE.DoubleSide });
    const wg = wallStrip(track, railLat, 0.32, 0.62);
    const uv2 = wg.attributes.uv;
    for (let i = 0; i < uv2.count; i++) uv2.setXY(i, uv2.getX(i) / 2, uv2.getY(i));
    const wm = new THREE.Mesh(wg, railMat);
    wm.castShadow = true; wm.receiveShadow = true;
    group.add(wm);
    // 護欄立柱
    const postGeo = new THREE.BoxGeometry(0.08, 0.62, 0.08);
    const postMat = new THREE.MeshStandardMaterial({ color: 0x6c7076, metalness: 0.7, roughness: 0.5 });
    const count = Math.floor(track.length / 2.5);
    const posts = new THREE.InstancedMesh(postGeo, postMat, count);
    const d = new THREE.Object3D();
    for (let i = 0; i < count; i++) {
      const p = track.pointAtS((i / count) * track.length, railLat);
      d.position.set(p.x, 0.31, p.z);
      d.rotation.y = p.heading;
      d.updateMatrix();
      posts.setMatrixAt(i, d.matrix);
    }
    posts.castShadow = true;
    group.add(posts);
  }

  // 起跑線
  const sg = ribbon(track, -hw, hw, 0.018);
  // 只保留起跑線附近的一小段：改用平面
  sg.dispose();
  const p0 = track.pointAtS(0);
  const startLine = track.hasElevation
    ? new THREE.Mesh(slopeLineGeometry(track, 0, hw), new THREE.MeshStandardMaterial({ map: checkerTexture(), roughness: 0.7, side: THREE.DoubleSide }))
    : new THREE.Mesh(new THREE.PlaneGeometry(hw * 2, 0.8), new THREE.MeshStandardMaterial({ map: checkerTexture(), roughness: 0.7 }));
  if (!track.hasElevation) {
    startLine.rotation.x = -Math.PI / 2;
    startLine.rotation.z = -p0.heading;
    startLine.position.set(p0.x, 0.02, p0.z);
  }
  startLine.receiveShadow = true;
  group.add(startLine);
  // 辦公室天花板高 3.1m，起跑拱門改低，避免穿過天花板
  group.add(makeStartGate(track, 0, 'START', env === 'office' ? 0 : 1));
  // 單程賽道：終點線與終點拱門放在賽道末端
  if (track.open) {
    const pe = track.pointAtS(track.length);
    const finishLine = track.hasElevation
      ? new THREE.Mesh(slopeLineGeometry(track, track.length, hw), new THREE.MeshStandardMaterial({ map: checkerTexture(), roughness: 0.7, side: THREE.DoubleSide }))
      : new THREE.Mesh(new THREE.PlaneGeometry(hw * 2, 0.8), new THREE.MeshStandardMaterial({ map: checkerTexture(), roughness: 0.7 }));
    if (!track.hasElevation) {
      finishLine.rotation.x = -Math.PI / 2;
      finishLine.rotation.z = -pe.heading;
      finishLine.position.set(pe.x, 0.02, pe.z);
    }
    finishLine.receiveShadow = true;
    group.add(finishLine);
    group.add(makeStartGate(track, track.length, 'FINISH'));
  }

  if (officeCtx) officeCtx.flush();

  // 輪胎痕：賽道上一些深色痕跡（裝飾）
  return {
    group,
    cfg,
    fog: mountainMeta ? mountainMeta.fog : (envMeta && envMeta.fog ? envMeta.fog : (cfg.fog ? new THREE.FogExp2(cfg.fog.color, cfg.fog.density) : null)),
    cameraFar: mountainMeta ? mountainMeta.cameraFar : (envMeta ? envMeta.cameraFar : 800),
    updateAtmosphere: mountainMeta ? mountainMeta.updateAtmosphere : (envMeta ? envMeta.updateAtmosphere : null),
    cullGroups: mountainMeta ? mountainMeta.cullGroups : null,
    stats: mountainMeta ? mountainMeta.stats : null,
  };
}
