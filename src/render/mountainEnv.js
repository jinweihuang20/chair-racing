import * as THREE from 'three';
import { pbrSet, loadTex, loadCutoutTex } from './assets.js';
import { buildMountainPass } from './mountainPass.js';

// 山道場景（秋名山、赤城山）：參考《Low Sun》的渲染架構重製
// 1. 事先烘培環境光（AO + 山嶺地形遮擋陰影 + 樹冠投射陰影 + 天空/地面間接反射光）存入頂點色，遊玩時零重算
// 2. 分塊地形 + 貼路邊坡（取代單一 93 萬面 2m 網格），每塊獨立 LOD 與視錐／距離剔除
// 3. 道路自適應簡化採樣 + 分塊護欄／邊線／導標／髮夾彎反光箭頭牌
// 4. 維持稀疏路旁樹林（約數百棵），分格 LOD：近處低面數 3D 樹、遠處十字剪影卡片
// 5. 跟隨鏡頭的漸層天空圓頂 + 太陽暈光 + 三層遠山剪影 + 距離霧，並事先產生對應的環境反射貼圖

const texCache = new Map();
const bakedCache = new Map();
const skyEnvCache = new Map();

function cached(key, make) {
  if (!texCache.has(key)) texCache.set(key, make());
  return texCache.get(key);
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

function makeNoise(seed) {
  const rnd = seededRandom(seed);
  const N = 64;
  const g = new Float32Array(N * N);
  for (let i = 0; i < g.length; i++) g[i] = rnd();
  const at = (x, y) => g[(((y % N) + N) % N) * N + (((x % N) + N) % N)];
  const smooth = (t) => t * t * (3 - 2 * t);
  return (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = smooth(x - xi), yf = smooth(y - yi);
    const a = at(xi, yi), b = at(xi + 1, yi), c = at(xi, yi + 1), d = at(xi + 1, yi + 1);
    return (a + (b - a) * xf) * (1 - yf) + (c + (d - c) * xf) * yf;
  };
}

function fbm(noise, x, y, oct = 4) {
  let s = 0, amp = 0.5, f = 1, norm = 0;
  for (let i = 0; i < oct; i++) {
    s += noise(x * f, y * f) * amp;
    norm += amp;
    amp *= 0.5;
    f *= 2.03;
  }
  return s / norm;
}

function mixRgb(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function smoothstep(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function canvasTex(w, h, draw, { srgb = true, repeat = true, anisotropy = 4 } = {}) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  else t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = anisotropy;
  return t;
}

// ---------- 賽道設定 ----------
export const MOUNTAIN_CFG = {
  // 秋名（榛名山）：晴朗白天杉木山道、榛名湖與圓錐形的榛名富士
  akina: {
    seed: 1201,
    dusk: false,
    sunDir: [0.42, 1.0, 0.36],
    floor: { moss: [42, 70, 36], grass: [60, 90, 40], dirt: [84, 70, 50] },
    slopeDir: [0.15, -1],
    slope: 0.10,
    lake: { x: 18, z: -246, r: 24 },
    peak: { x: 30, z: -232, r: 19, h: 50 },
    wetland: { x: 18, z: -246, r: 62 },
    meadow: null,
    species: { cedar: 0.84, broad: 0.16, birch: 0, larch: 0 },
    ground: 'forest_ground_04',
    // 重製：杉木林地表改用實景掃描的林床（落葉、針葉、腐植土），只在進入山道時下載
    groundTex: 'tex/mountain/forest_ground_05',
    groundMeters: 3.0,
    cut: 7.2,
    drop: 6.2,
    // 晴朗白天大氣色調：清澈藍天、淡藍薄霧遠山
    skyZenith: 0x3573c4,
    skyMid: 0x8ab8e4,
    skyHorizon: 0xd9e9f5,
    sunGlow: 0xfffae6,
    fogColor: 0xc6d9ea,
    fogDensity: 0.0015,
    skyFill: [0.58, 0.72, 0.90],
    groundBounce: [0.27, 0.31, 0.21],
    sunBounce: [1.05, 1.00, 0.90],
    ambientBase: 0.44,
    ridgeLayers: [
      { r: 640, base: -18, amp: 145, tint: 0x294536, rim: 0x526f55, fade: 0.12, freq: 2.6 },
      { r: 820, base: -12, amp: 180, tint: 0x395a50, rim: 0x6d8d85, fade: 0.30, freq: 3.0 },
      { r: 1040, base: -5, amp: 225, tint: 0x52748a, rim: 0x91afc2, fade: 0.48, freq: 3.4 },
      { r: 1320, base: 0, amp: 255, tint: 0x7d9cba, rim: 0xbfd3e3, fade: 0.68, freq: 4.3 },
    ],
    waterColor: 0x1f5068,
    roadTint: 0xf2f0ec,
  },
  // 赤城：晴朗白天山頂大沼、開闊草地、落葉松與白樺混合林
  akagi: {
    seed: 404,
    dusk: false,
    sunDir: [0.45, 1.0, 0.3],
    floor: { moss: [44, 82, 36], grass: [66, 106, 44], dirt: [90, 78, 54] },
    slopeDir: [-0.6, -0.8],
    slope: 0.08,
    lake: { x: -18, z: 12, r: 34 },
    peak: null,
    wetland: null,
    meadow: { x: -18, z: 12, r: 64 },
    species: { cedar: 0.22, broad: 0.18, birch: 0.28, larch: 0.32 },
    ground: 'leafy_grass',
    groundMeters: 3.0,
    cut: 4.6,
    drop: 4.2,
    rim: [
      { x: -20, z: -190, r: 90, h: 62 },
      { x: 120, z: -170, r: 80, h: 52 },
      { x: -170, z: -120, r: 80, h: 50 },
    ],
    // 白天高原大氣色調
    skyZenith: 0x3b78c2,
    skyMid: 0x8db8e2,
    skyHorizon: 0xd6e6f2,
    sunGlow: 0xfff8e2,
    fogColor: 0xc2d6e8,
    fogDensity: 0.00155,
    skyFill: [0.58, 0.72, 0.90],
    groundBounce: [0.28, 0.32, 0.22],
    sunBounce: [1.05, 0.99, 0.88],
    ambientBase: 0.42,
    ridgeLayers: [
      { r: 640, base: 0, amp: 145, tint: 0x304c3e, rim: 0x62806c, fade: 0.12, freq: 2.5 },
      { r: 940, base: 22, amp: 200, tint: 0x4a687c, rim: 0x88a6bc, fade: 0.38, freq: 3.2 },
      { r: 1280, base: 50, amp: 260, tint: 0x80a0bc, rim: 0xc8dcee, fade: 0.66, freq: 4.1 },
    ],
    waterColor: 0x1e526e,
    roadTint: 0xf4f2ee,
  },
};

function trackBounds(track) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < track.n; i++) {
    const x = track.x[i], z = track.z[i];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  return { minX, maxX, minZ, maxZ, cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2 };
}

function makeMountainSide(track, cfg) {
  const dl = Math.hypot(cfg.slopeDir[0], cfg.slopeDir[1]) || 1;
  const sx = cfg.slopeDir[0] / dl, sz = cfg.slopeDir[1] / dl;
  return (x, z, n) => {
    if (n.dist < 1e-3) return 0;
    const p = track.pointAtS(n.s);
    return ((x - p.x) * sx + (z - p.z) * sz) / n.dist;
  };
}

// ---------- 自適應道路簡化採樣（不改動模擬資料） ----------
function sampleTrackStations(track) {
  const len = track.length;
  const stations = [];
  const curvAt = (s) => {
    const a = track.pointAtS(clamp(s - 3.5, 0, len));
    const b = track.pointAtS(clamp(s + 3.5, 0, len));
    let dh = b.heading - a.heading;
    while (dh > Math.PI) dh -= Math.PI * 2;
    while (dh < -Math.PI) dh += Math.PI * 2;
    return dh / 7.0;
  };
  let s = 0;
  while (s < len) {
    const p = track.pointAtS(s);
    const y = track.hasElevation ? track.heightAtS(s) : 0;
    const curv = curvAt(s);
    const nx = -p.tz, nz = p.tx;
    stations.push({
      s, x: p.x, z: p.z, y,
      tx: p.tx, tz: p.tz, nx, nz,
      heading: p.heading,
      grade: track.hasElevation ? track.gradeAtS(s) : 0,
      curv,
    });
    const ac = Math.abs(curv);
    const step = ac > 0.045 ? 1.6 : ac > 0.018 ? 2.6 : 5.0;
    s += step;
  }
  const pe = track.pointAtS(len);
  const ye = track.hasElevation ? track.heightAtS(len) : 0;
  stations.push({
    s: len, x: pe.x, z: pe.z, y: ye,
    tx: pe.tx, tz: pe.tz, nx: -pe.tz, nz: pe.tx,
    heading: pe.heading,
    grade: track.hasElevation ? track.gradeAtS(len) : 0,
    curv: curvAt(len),
  });
  return stations;
}

// ---------- 高度場快取 + 烘培環境光（AO + 地形陰影 + 天空/地面間接光） ----------
function makeHeightEvaluator(track, cfg, bounds, roadEdge) {
  const noise = makeNoise(cfg.seed);
  const noise2 = makeNoise(cfg.seed + 101);
  const mountainSide = makeMountainSide(track, cfg);
  const dl = Math.hypot(cfg.slopeDir[0], cfg.slopeDir[1]) || 1;
  const sdx = cfg.slopeDir[0] / dl, sdz = cfg.slopeDir[1] / dl;
  const cones = [];
  if (cfg.peak) cones.push(cfg.peak);
  if (cfg.rim) cones.push(...cfg.rim);
  const lake = cfg.lake;
  const lakeRoadY = lake && track.hasElevation ? track.heightAtS(track.nearest(lake.x, lake.z).s) : 0;

  const evalExact = (x, z) => {
    const n = track.nearest(x, z);
    const d = n.dist;
    const dx = x - bounds.cx, dz = z - bounds.cz;
    const along = dx * sdx + dz * sdz;
    const hills = (fbm(noise, x * 0.011 + 10, z * 0.011 + 10, 4) - 0.5) * 34 + (fbm(noise2, x * 0.036, z * 0.036, 3) - 0.5) * 4.5;
    let h = along * cfg.slope + hills;
    const far = smoothstep(42, 220, d);
    h += far * (18 + fbm(noise2, x * 0.006 + 3, z * 0.006 + 5, 4) * 42);
    const side = mountainSide(x, z, n);
    const up = smoothstep(0.08, 0.6, side);
    const down = smoothstep(0.08, 0.6, -side);
    const wob = 0.8 + fbm(noise2, x * 0.055, z * 0.055, 2) * 0.4;
    const cutH = cfg.cut * wob * (0.75 + fbm(noise, x * 0.02, z * 0.02, 2) * 0.5);
    const cut = up * (smoothstep(roadEdge + 0.6, roadEdge + 2.6, d) * cutH * 0.76 + smoothstep(roadEdge + 2.6, roadEdge + 18, d) * cutH * 0.60);
    const dropD = down * (smoothstep(roadEdge + 0.3, roadEdge + 5.5, d) * cfg.drop * 0.72 + smoothstep(roadEdge + 5.5, roadEdge + 32, d) * cfg.drop * 0.92);
    const t = smoothstep(roadEdge + 10, roadEdge + 44, d);
    let y = -0.05 + cut - dropD + t * h;
    if (lake) {
      const ld = Math.hypot(x - lake.x, z - lake.z);
      const basin = 1 - smoothstep(lake.r * 0.72, lake.r * 1.38, ld);
      if (basin > 0 && d > roadEdge) y = y * (1 - basin) + (-1.8) * basin;
    }
    for (const peak of cones) {
      const pd = Math.hypot(x - peak.x, z - peak.z);
      if (pd < peak.r * 1.25 && d > roadEdge) {
        const k = Math.max(0, 1 - pd / peak.r);
        const cone = peak.h * Math.pow(k, 1.15) + (fbm(noise2, x * 0.05, z * 0.05, 3) - 0.5) * 3 * k;
        const blend = 1 - smoothstep(peak.r * 0.9, peak.r * 1.25, pd);
        y = Math.max(y, y * (1 - blend) + cone * blend);
      }
    }
    if (d < roadEdge + 0.6) y = Math.min(y, -0.15);
    if (track.hasElevation) y += track.heightAtS(n.s);
    return y;
  };

  return { evalExact, mountainSide, lakeRoadY, noise, noise2 };
}

function getOrBakeMountainData(track, cfg, shoulder) {
  const key = `${track.def.id}:${track.direction || 'forward'}`;
  if (bakedCache.has(key)) return bakedCache.get(key);

  const bounds = trackBounds(track);
  const hw = track.halfWidth;
  const roadEdge = hw + shoulder + 0.55;
  const margin = 240;
  const x0 = bounds.minX - margin, x1 = bounds.maxX + margin;
  const z0 = bounds.minZ - margin, z1 = bounds.maxZ + margin;

  const { evalExact, mountainSide, lakeRoadY, noise2 } = makeHeightEvaluator(track, cfg, bounds, roadEdge);

  // 烘培 10m 解析度快取高度場（用於 O(1) AO 與地形陰影射線步進，兼顧切換速度與平滑度）
  const cell = 10;
  const gw = Math.ceil((x1 - x0) / cell) + 1;
  const gh = Math.ceil((z1 - z0) / cell) + 1;
  const gridH = new Float32Array(gw * gh);
  const gridDist = new Float32Array(gw * gh);
  const gridRoadY = new Float32Array(gw * gh);
  for (let gz = 0; gz < gh; gz++) {
    const z = z0 + gz * cell;
    for (let gx = 0; gx < gw; gx++) {
      const x = x0 + gx * cell;
      const n = track.nearest(x, z);
      const idx = gz * gw + gx;
      gridDist[idx] = n.dist;
      gridRoadY[idx] = track.hasElevation ? track.heightAtS(n.s) : 0;
      gridH[idx] = evalExact(x, z);
    }
  }

  const sampleGrid = (arr, x, z) => {
    const fx = clamp((x - x0) / cell, 0, gw - 1.001);
    const fz = clamp((z - z0) / cell, 0, gh - 1.001);
    const ix = Math.floor(fx), iz = Math.floor(fz);
    const tx = fx - ix, tz = fz - iz;
    const i00 = iz * gw + ix;
    const a = arr[i00], b = arr[i00 + 1], c = arr[i00 + gw], d = arr[i00 + gw + 1];
    return (a + (b - a) * tx) * (1 - tz) + (c + (d - c) * tx) * tz;
  };
  const sampleH = (x, z) => sampleGrid(gridH, x, z);
  const sampleDist = (x, z) => sampleGrid(gridDist, x, z);
  const sampleRoadY = (x, z) => sampleGrid(gridRoadY, x, z);

  // 太陽方向單位向量
  const slen = Math.hypot(cfg.sunDir[0], cfg.sunDir[1], cfg.sunDir[2]) || 1;
  const sdx = cfg.sunDir[0] / slen, sdy = cfg.sunDir[1] / slen, sdz = cfg.sunDir[2] / slen;
  const shLen = Math.hypot(sdx, sdz) || 1;
  const shx = sdx / shLen, shz = sdz / shLen;
  const sunSlope = sdy / shLen;

  // 事先計算 8 方向單位向量，供 horizon AO 查詢
  const aoDirs = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    aoDirs.push([Math.cos(a), Math.sin(a)]);
  }

  // 預先烘培某一點的環境光 (AO + 地形陰影 + 天空/地面彈跳光)
  const bakeLighting = (x, y, z, nx = 0, ny = 1, nz = 0) => {
    let occ = 0;
    for (let i = 0; i < 8; i++) {
      const [dx, dz] = aoDirs[i];
      let maxH = 0;
      for (const dist of [10, 26, 56]) {
        const dy = sampleH(x + dx * dist, z + dz * dist) - y;
        if (dy > 0) {
          const ang = dy / Math.hypot(dy, dist);
          if (ang > maxH) maxH = ang;
        }
      }
      occ += maxH;
    }
    const ao = clamp(1.0 - (occ / 8) * 1.15, 0.34, 1.0);

    // 沿太陽方向步進地形高度場，預先烘培山嶺陰影
    let shadow = 1.0;
    for (const dist of [12, 28, 52, 84, 128]) {
      const h = sampleH(x + shx * dist, z + shz * dist);
      const rayY = y + dist * sunSlope + 0.8;
      if (h > rayY) {
        const depth = (h - rayY) / Math.max(4, dist * 0.14);
        const s = 1.0 - clamp(depth, 0, 0.78);
        if (s < shadow) shadow = s;
      }
    }

    const ndotl = clamp(nx * sdx + ny * sdy + nz * sdz, 0, 1);
    const skyK = clamp(ny * 0.5 + 0.5, 0, 1) * ao;
    const bounceK = (1 - clamp(ny, 0, 1)) * 0.65 * ao;
    const directK = (0.28 + 0.72 * ndotl) * shadow;

    const r = cfg.ambientBase * cfg.skyFill[0] * skyK
      + cfg.groundBounce[0] * bounceK
      + cfg.sunBounce[0] * directK * 0.62;
    const g = cfg.ambientBase * cfg.skyFill[1] * skyK
      + cfg.groundBounce[1] * bounceK
      + cfg.sunBounce[1] * directK * 0.62;
    const b = cfg.ambientBase * cfg.skyFill[2] * skyK
      + cfg.groundBounce[2] * bounceK
      + cfg.sunBounce[2] * directK * 0.62;

    return [clamp(r, 0.16, 1.25), clamp(g, 0.16, 1.25), clamp(b, 0.16, 1.25), ao, shadow];
  };

  // 事先產生稀疏路旁樹清單（總數維持數百棵，符合賽車遊戲效能需求）
  const rnd = seededRandom(cfg.seed + 55);
  const trees = [];
  const spacing = 13.0;
  const band = 40;
  const lake = cfg.lake;
  for (let x = bounds.minX - 55; x < bounds.maxX + 55; x += spacing) {
    for (let z = bounds.minZ - 55; z < bounds.maxZ + 55; z += spacing) {
      const px = x + (rnd() - 0.5) * spacing * 0.9;
      const pz = z + (rnd() - 0.5) * spacing * 0.9;
      const n = track.nearest(px, pz);
      if (n.dist < roadEdge + 2.8 || n.dist > roadEdge + band) continue;
      if (lake && Math.hypot(px - lake.x, pz - lake.z) < lake.r * 1.25) continue;
      let skip = 0.12;
      if (cfg.wetland) {
        const wd = Math.hypot(px - cfg.wetland.x, pz - cfg.wetland.z);
        skip = Math.max(skip, 1 - smoothstep(cfg.wetland.r * 0.55, cfg.wetland.r * 1.05, wd) * 0.9);
      }
      if (cfg.meadow) {
        const md = Math.hypot(px - cfg.meadow.x, pz - cfg.meadow.z);
        skip = Math.max(skip, 1 - smoothstep(cfg.meadow.r * 0.6, cfg.meadow.r * 1.1, md) * 0.82);
      }
      if (cfg.peak && Math.hypot(px - cfg.peak.x, pz - cfg.peak.z) < cfg.peak.r * 0.32) continue;
      if (lake && n.dist < 40) {
        const q = track.pointAtS(n.s);
        const wx = lake.x - q.x, wz = lake.z - q.z;
        const wl = Math.hypot(wx, wz) || 1;
        const ahead = ((px - q.x) * wx + (pz - q.z) * wz) / wl;
        const side = Math.abs((px - q.x) * wz - (pz - q.z) * wx) / wl;
        if (ahead > 0 && ahead < wl + (cfg.peak ? 30 : 0) && side < 16) continue;
      }
      if (rnd() < skip) continue;
      const py = sampleH(px, pz);
      const scale = 0.82 + rnd() * 0.52;
      const sy = scale * (0.92 + rnd() * 0.2);
      const r = rnd();
      const sp = cfg.species;
      let kind = 'cedar';
      if (r < sp.cedar) kind = 'cedar';
      else if (r < sp.cedar + sp.larch) kind = 'larch';
      else if (r < sp.cedar + sp.larch + sp.birch) kind = 'birch';
      else kind = 'broad';
      const [, , , ao, shadow] = bakeLighting(px, py + 3.0, pz, 0, 1, 0);
      const shade = clamp((0.55 + 0.45 * ao) * (0.68 + 0.32 * shadow) * (0.86 + rnd() * 0.26), 0.38, 1.15);
      trees.push({ x: px, y: py - 0.25, z: pz, s: scale, sy, rot: rnd() * Math.PI * 2, kind, shade });
    }
  }

  // 建立樹冠陰影空間索引，讓路面在建置階段一次烘培樹影
  const treeCell = 24;
  const treeBuckets = new Map();
  for (const t of trees) {
    const bx = Math.floor(t.x / treeCell), bz = Math.floor(t.z / treeCell);
    const k = `${bx},${bz}`;
    if (!treeBuckets.has(k)) treeBuckets.set(k, []);
    treeBuckets.get(k).push(t);
  }
  const sampleCanopyShadow = (x, y, z) => {
    let dark = 0;
    const tx = x + shx * 8, tz = z + shz * 8;
    const bx0 = Math.floor((Math.min(x, tx) - 10) / treeCell);
    const bx1 = Math.floor((Math.max(x, tx) + 10) / treeCell);
    const bz0 = Math.floor((Math.min(z, tz) - 10) / treeCell);
    const bz1 = Math.floor((Math.max(z, tz) + 10) / treeCell);
    for (let bx = bx0; bx <= bx1; bx++) {
      for (let bz = bz0; bz <= bz1; bz++) {
        const list = treeBuckets.get(`${bx},${bz}`);
        if (!list) continue;
        for (const t of list) {
          const dx = t.x - x, dz = t.z - z;
          const proj = dx * shx + dz * shz;
          if (proj < -1 || proj > 22) continue;
          const perp = Math.abs(dx * shz - dz * shx);
          const rad = 3.2 * t.s;
          if (perp >= rad) continue;
          const rayY = y + proj * sunSlope;
          if (rayY < t.y + 11.5 * t.sy && rayY > t.y - 2) {
            const k = (1 - perp / rad) * (1 - proj / 24);
            if (k > dark) dark = k;
          }
        }
      }
    }
    return 1.0 - dark * 0.42;
  };

  const stations = sampleTrackStations(track);

  const data = {
    bounds, roadEdge, x0, x1, z0, z1, lakeRoadY,
    evalExact, sampleH, sampleDist, sampleRoadY, mountainSide,
    noise2, bakeLighting, sampleCanopyShadow,
    sunDir: [sdx, sdy, sdz],
    trees, stations,
  };
  bakedCache.set(key, data);
  return data;
}

// ---------- 材質與貼圖 ----------
function barkTexture() {
  return cached('bark', () => canvasTex(128, 256, (g, w, h) => {
    g.fillStyle = '#4a382b'; g.fillRect(0, 0, w, h);
    const rnd = seededRandom(91);
    for (let i = 0; i < 80; i++) {
      const x = rnd() * w;
      g.strokeStyle = rnd() < 0.5 ? 'rgba(24,16,12,0.55)' : 'rgba(112,88,66,0.45)';
      g.lineWidth = 1 + rnd() * 3;
      g.beginPath();
      g.moveTo(x, 0);
      for (let y = 0; y <= h; y += 16) g.lineTo(x + Math.sin(y * 0.05 + i) * 2.5, y);
      g.stroke();
    }
  }));
}

function birchBarkTexture() {
  return cached('birchBark', () => canvasTex(64, 128, (g, w, h) => {
    g.fillStyle = '#e8e6de'; g.fillRect(0, 0, w, h);
    const rnd = seededRandom(12);
    for (let i = 0; i < 36; i++) {
      g.fillStyle = 'rgba(40,36,32,0.75)';
      g.fillRect(rnd() * w, rnd() * h, 4 + rnd() * 12, 1 + rnd() * 2);
    }
  }));
}

function gravelTexture() {
  return cached('mtnGravel', () => canvasTex(256, 256, (g, w, h) => {
    const n = makeNoise(77);
    const img = g.createImageData(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const a = fbm(n, x / w * 10, y / h * 10, 4);
      const b = fbm(n, x / w * 26 + 3, y / h * 26 + 5, 2);
      const col = mixRgb([94, 88, 80], [134, 128, 118], a);
      const k = 0.84 + b * 0.34;
      const i = (y * w + x) * 4;
      img.data[i] = col[0] * k; img.data[i + 1] = col[1] * k; img.data[i + 2] = col[2] * k; img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
  }));
}

// 遠處樹的十字卡片貼圖（低面數 LOD）
function treeCardTexture(kind) {
  return cached(`treeCard:${kind}`, () => canvasTex(128, 192, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.fillStyle = kind === 'birch' ? '#dcd9d0' : '#4a382b';
    g.fillRect(w * 0.45, h * 0.56, w * 0.1, h * 0.42);
    if (kind === 'cedar' || kind === 'larch') {
      const dark = kind === 'larch' ? '#58742e' : '#1b3b22';
      const light = kind === 'larch' ? '#8ea848' : '#35602f';
      const tiers = [
        { y: h * 0.06, by: h * 0.40, rw: w * 0.25, c: light },
        { y: h * 0.22, by: h * 0.60, rw: w * 0.36, c: light },
        { y: h * 0.40, by: h * 0.80, rw: w * 0.46, c: dark },
      ];
      for (const t of tiers) {
        g.fillStyle = t.c;
        g.beginPath();
        g.moveTo(w * 0.5, t.y);
        g.lineTo(w * 0.5 + t.rw, t.by);
        g.lineTo(w * 0.5 - t.rw, t.by);
        g.closePath();
        g.fill();
      }
    } else {
      const c1 = kind === 'birch' ? '#6d9438' : '#2d5321';
      const c2 = kind === 'birch' ? '#92ba52' : '#4c7a35';
      g.fillStyle = c1;
      g.beginPath(); g.ellipse(w * 0.5, h * 0.44, w * 0.40, h * 0.28, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = c2;
      g.beginPath(); g.ellipse(w * 0.48, h * 0.34, w * 0.30, h * 0.22, 0, 0, Math.PI * 2); g.fill();
    }
  }, { repeat: false, anisotropy: 2 }));
}

// 髮夾彎反光黃黑箭頭牌貼圖（256x256 含細微風化與鉚釘邊框）
function chevronTexture() {
  return cached('chevronSignV2', () => canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#eab61e';
    g.fillRect(0, 0, w, h);
    // 細微反光顆粒與雨痕
    const rnd = seededRandom(511);
    for (let i = 0; i < 420; i++) {
      g.fillStyle = rnd() < 0.5 ? 'rgba(255,245,190,0.08)' : 'rgba(90,65,12,0.07)';
      g.fillRect(rnd() * w, rnd() * h, 2 + rnd() * 5, 2 + rnd() * 5);
    }
    for (let i = 0; i < 18; i++) {
      const rx = rnd() * w;
      const grad = g.createLinearGradient(rx, 0, rx, h * 0.45);
      grad.addColorStop(0, 'rgba(48,40,28,0.16)');
      grad.addColorStop(1, 'rgba(48,40,28,0)');
      g.fillStyle = grad;
      g.fillRect(rx, 0, 3 + rnd() * 6, h * 0.45);
    }
    // 內外雙框
    g.strokeStyle = '#181a1d';
    g.lineWidth = 10;
    g.strokeRect(5, 5, w - 10, h - 10);
    // 黑色箭頭
    g.fillStyle = '#15171a';
    g.beginPath();
    g.moveTo(w * 0.22, h * 0.17);
    g.lineTo(w * 0.53, h * 0.17);
    g.lineTo(w * 0.85, h * 0.5);
    g.lineTo(w * 0.53, h * 0.83);
    g.lineTo(w * 0.22, h * 0.83);
    g.lineTo(w * 0.55, h * 0.5);
    g.closePath();
    g.fill();
    // 四角鉚釘
    g.fillStyle = '#4c5056';
    for (const [bx, by] of [[24, 24], [w - 24, 24], [24, h - 24], [w - 24, h - 24]]) {
      g.beginPath(); g.arc(bx, by, 4.5, 0, Math.PI * 2); g.fill();
    }
    // 邊角微污
    const edgeGrad = g.createLinearGradient(0, h * 0.82, 0, h);
    edgeGrad.addColorStop(0, 'rgba(30,26,20,0)');
    edgeGrad.addColorStop(1, 'rgba(30,26,20,0.22)');
    g.fillStyle = edgeGrad;
    g.fillRect(0, h * 0.82, w, h * 0.18);
  }, { repeat: false, anisotropy: 4 }));
}

// 稍微斑駁磨損的標線貼圖（避免純色塑膠線條感）
function roadPaintTexture(baseHex, seed) {
  return cached('paint_' + baseHex, () => canvasTex(128, 256, (g, w, h) => {
    g.fillStyle = baseHex;
    g.fillRect(0, 0, w, h);
    const rnd = seededRandom(seed);
    for (let i = 0; i < 650; i++) {
      g.fillStyle = rnd() < 0.65 ? 'rgba(42,42,40,0.13)' : 'rgba(255,255,255,0.08)';
      g.fillRect(rnd() * w, rnd() * h, 1 + rnd() * 5, 2 + rnd() * 14);
    }
    // 邊緣些微磨淡
    for (const x0 of [0, w - 10]) {
      const gr = g.createLinearGradient(x0, 0, x0 === 0 ? 12 : w - 12, 0);
      gr.addColorStop(0, 'rgba(55,55,52,0.28)');
      gr.addColorStop(1, 'rgba(55,55,52,0)');
      g.fillStyle = gr;
      g.fillRect(x0 === 0 ? 0 : w - 12, 0, 12, h);
    }
  }, { repeat: true, anisotropy: 4 }));
}

// 導標反光片貼圖
function delineatorFaceTexture() {
  return cached('delFace', () => canvasTex(64, 64, (g, w, h) => {
    g.fillStyle = '#202428';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#e86a14';
    g.beginPath(); g.arc(w * 0.5, h * 0.5, w * 0.42, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#ffd29a';
    g.lineWidth = 2.5;
    g.beginPath(); g.arc(w * 0.5, h * 0.5, w * 0.34, 0, Math.PI * 2); g.stroke();
    g.fillStyle = 'rgba(255,244,210,0.35)';
    g.beginPath(); g.arc(w * 0.38, h * 0.36, w * 0.14, 0, Math.PI * 2); g.fill();
  }, { repeat: false, anisotropy: 2 }));
}

// 天空漸層貼圖（附太陽暈光與淡淡雲帶），供天空圓頂與預先烘培 PMREM 共用
function makeSkyCanvas(cfg, w = 512, h = 256) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  const zenith = new THREE.Color(cfg.skyZenith);
  const mid = new THREE.Color(cfg.skyMid);
  const horizon = new THREE.Color(cfg.skyHorizon);
  const fogC = new THREE.Color(cfg.fogColor);
  const sunC = new THREE.Color(cfg.sunGlow);

  const grad = g.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0.0, `#${zenith.getHexString()}`);
  grad.addColorStop(0.30, `#${mid.getHexString()}`);
  grad.addColorStop(0.50, `#${horizon.getHexString()}`);
  grad.addColorStop(0.56, `#${fogC.getHexString()}`);
  grad.addColorStop(1.0, `#${new THREE.Color(cfg.dusk ? 0x262228 : 0x4b5c48).getHexString()}`);
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);

  const rnd = seededRandom(cfg.seed + 777);
  for (let i = 0; i < 42; i++) {
    const cx = rnd() * w;
    const cy = h * (0.20 + rnd() * 0.26);
    const rw = w * (0.04 + rnd() * 0.14);
    const rh = h * (0.008 + rnd() * 0.022);
    const alpha = cfg.dusk ? (0.08 + rnd() * 0.14) : (0.10 + rnd() * 0.18);
    g.fillStyle = cfg.dusk
      ? `rgba(255, 206, 166, ${alpha.toFixed(3)})`
      : `rgba(255, 255, 255, ${alpha.toFixed(3)})`;
    g.beginPath();
    g.ellipse(cx, cy, rw, rh, 0, 0, Math.PI * 2);
    g.fill();
  }

  const sl = Math.hypot(cfg.sunDir[0], cfg.sunDir[1], cfg.sunDir[2]) || 1;
  const sx = cfg.sunDir[0] / sl, sy = cfg.sunDir[1] / sl, sz = cfg.sunDir[2] / sl;
  const u = (Math.atan2(sz, sx) / (Math.PI * 2) + 0.5 + 0.5) % 1;
  const v = 0.5 - Math.asin(clamp(sy, -1, 1)) / Math.PI;
  const px = u * w, py = v * h;
  const halo = g.createRadialGradient(px, py, 2, px, py, w * 0.22);
  halo.addColorStop(0, `rgba(${Math.round(sunC.r * 255)}, ${Math.round(sunC.g * 255)}, ${Math.round(sunC.b * 255)}, 0.95)`);
  halo.addColorStop(0.10, `rgba(${Math.round(sunC.r * 255)}, ${Math.round(sunC.g * 255)}, ${Math.round(sunC.b * 255)}, 0.42)`);
  halo.addColorStop(0.45, `rgba(${Math.round(horizon.r * 255)}, ${Math.round(horizon.g * 255)}, ${Math.round(horizon.b * 255)}, 0.14)`);
  halo.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = halo;
  g.fillRect(0, 0, w, h);

  for (const off of [-w, 0, w]) {
    g.fillStyle = cfg.dusk ? 'rgba(255,244,218,0.92)' : 'rgba(255,253,245,0.95)';
    g.beginPath();
    g.arc(px + off, py, cfg.dusk ? w * 0.016 : w * 0.012, 0, Math.PI * 2);
    g.fill();
  }
  return c;
}

// 預先烘培山道環境反射貼圖（不依賴與山景無關的 HDR）
export function getMountainEnvRT(renderer, env) {
  if (skyEnvCache.has(env)) return skyEnvCache.get(env);
  const cfg = MOUNTAIN_CFG[env] || MOUNTAIN_CFG.akagi;
  const canvas = makeSkyCanvas(cfg, 256, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envRT = pmrem.fromEquirectangular(tex);
  pmrem.dispose();
  tex.dispose();
  skyEnvCache.set(env, envRT);
  return envRT;
}

// 地形材質（WebGLRenderer onBeforeCompile）：世界座標平鋪 + 陡坡三平面長苔岩石（消除垂直拉扯） + 法線微浮雕光照
function createTerrainMaterial(cfg) {
  const gset = cfg.groundTex
    ? {
      map: loadTex(cfg.groundTex + '_diff_1k.webp', { srgb: true }),
      normalMap: loadTex(cfg.groundTex + '_nor_1k.webp'),
      arm: loadTex(cfg.groundTex + '_arm_1k.webp'),
    }
    : pbrSet(cfg.ground);
  const rset = pbrSet('mossy_rock');
  for (const t of [gset.map, gset.normalMap, gset.arm, rset.map, rset.normalMap, rset.arm]) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
  }
  const gScale = 1.0 / cfg.groundMeters;
  const rScale = 1.0 / 3.2;

  const mat = new THREE.MeshStandardMaterial({
    map: gset.map,
    vertexColors: true,
    roughness: 1.0,
    metalness: 0.0,
    envMapIntensity: cfg.dusk ? 0.45 : 0.55,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uRockMap = { value: rset.map };
    shader.uniforms.uGroundNor = { value: gset.normalMap };
    shader.uniforms.uRockNor = { value: rset.normalMap };
    shader.uniforms.uGroundArm = { value: gset.arm };
    shader.uniforms.uRockArm = { value: rset.arm };
    shader.uniforms.uGroundScale = { value: gScale };
    shader.uniforms.uRockScale = { value: rScale };
    shader.uniforms.uForestTint = { value: cfg.seed === 1201 ? 1.0 : 0.0 };
    shader.uniforms.uGroundTint = { value: new THREE.Color(cfg.groundTex ? (cfg.dusk ? 0xb8c4a0 : 0xa9b58c) : (cfg.dusk ? 0xbdd2a6 : 0x9ab486)) };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vTerrainWorldPos;
varying vec3 vTerrainWorldNormal;`
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
  vec4 _tWorldPos = modelMatrix * vec4( transformed, 1.0 );
  vTerrainWorldPos = _tWorldPos.xyz;
  vTerrainWorldNormal = normalize( mat3( modelMatrix ) * objectNormal );`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform sampler2D uRockMap;
uniform sampler2D uGroundNor;
uniform sampler2D uRockNor;
uniform sampler2D uGroundArm;
uniform sampler2D uRockArm;
uniform float uGroundScale;
uniform float uRockScale;
uniform vec3 uGroundTint;
uniform float uForestTint;
varying vec3 vTerrainWorldPos;
varying vec3 vTerrainWorldNormal;`
      )
      .replace(
        '#include <map_fragment>',
        `vec3 _wN = normalize(vTerrainWorldNormal);
  vec3 _triW = abs(_wN);
  _triW = pow(_triW, vec3(3.0));
  _triW /= (_triW.x + _triW.y + _triW.z + 1e-4);

  vec2 _gUv = vTerrainWorldPos.xz * uGroundScale;
  vec2 _gUvSide = (abs(_wN.x) > abs(_wN.z) ? vTerrainWorldPos.zy : vTerrainWorldPos.xy) * uGroundScale * 0.85;
  float _slope = 1.0 - abs(_wN.y);
  float _steepSide = smoothstep(0.18, 0.45, _slope);
  vec3 _groundCol = mix(texture2D(map, _gUv).rgb, texture2D(map, _gUvSide).rgb, _steepSide * 0.85) * uGroundTint;

  // 陡坡長苔岩石採簡易三平面投影，避免垂直山壁拉絲
  vec3 _rx = texture2D(uRockMap, vTerrainWorldPos.zy * uRockScale).rgb;
  vec3 _ry = texture2D(uRockMap, vTerrainWorldPos.xz * uRockScale).rgb;
  vec3 _rz = texture2D(uRockMap, vTerrainWorldPos.xy * uRockScale).rgb;
  vec3 _rockCol = (_rx * _triW.x + _ry * _triW.y + _rz * _triW.z) * 1.12;

  float _rockK = smoothstep(0.18, 0.44, _slope);
  // 近景草地與岩石交界加入低頻碎裂遮罩，視覺更自然
  float _patch = 0.5 + 0.5 * sin(vTerrainWorldPos.x * 0.21 + sin(vTerrainWorldPos.z * 0.17) * 2.0);
  _rockK = clamp(_rockK + (_patch - 0.5) * 0.18 * smoothstep(0.10, 0.35, _slope), 0.0, 1.0);
  vec3 _terrainCol = mix(_groundCol, _rockCol, _rockK) * 1.36;
  float _forestPatch = 0.5 + 0.25 * sin(vTerrainWorldPos.x * 0.083 + sin(vTerrainWorldPos.z * 0.071) * 2.0)
                             + 0.25 * sin(vTerrainWorldPos.z * 0.113 + vTerrainWorldPos.x * 0.037);
  vec3 _moss = _terrainCol * vec3(0.67, 1.02, 0.70) + vec3(0.008, 0.025, 0.004);
  _terrainCol = mix(_terrainCol, _moss, uForestTint * (0.48 + 0.40 * _forestPatch) * (1.0 - _rockK * 0.65));
  diffuseColor.rgb *= _terrainCol;`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
  {
    vec2 _gUvN = vTerrainWorldPos.xz * uGroundScale;
    vec2 _rUvN = (abs(vTerrainWorldNormal.x) > abs(vTerrainWorldNormal.z) ? vTerrainWorldPos.zy : vTerrainWorldPos.xy) * uRockScale;
    float _slopeN = 1.0 - abs(normalize(vTerrainWorldNormal).y);
    float _rockKN = smoothstep(0.18, 0.44, _slopeN);
    vec3 _gn = texture2D(uGroundNor, _gUvN).xyz * 2.0 - 1.0;
    vec3 _rn = texture2D(uRockNor, _rUvN).xyz * 2.0 - 1.0;
    vec3 _pn = mix(_gn, _rn, _rockKN);
    float _nStr = mix(0.42, 0.72, _rockKN);
    normal = normalize(normal + vec3(_pn.x, _pn.y, 0.0) * _nStr);
  }`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `float roughnessFactor = roughness;
  {
    vec2 _gUvR = vTerrainWorldPos.xz * uGroundScale;
    vec2 _rUvR = (abs(vTerrainWorldNormal.x) > abs(vTerrainWorldNormal.z) ? vTerrainWorldPos.zy : vTerrainWorldPos.xy) * uRockScale;
    float _slopeR = 1.0 - abs(normalize(vTerrainWorldNormal).y);
    float _rockKR = smoothstep(0.18, 0.44, _slopeR);
    float _gRough = texture2D(uGroundArm, _gUvR).g;
    float _rRough = texture2D(uRockArm, _rUvR).g;
    roughnessFactor *= clamp(mix(_gRough, _rRough, _rockKR), 0.72, 1.0);
  }`
      );
  };
  mat.customProgramCacheKey = () => `mountainTerrainV2:${cfg.ground}:${cfg.dusk ? 'd' : 'l'}`;
  mat.userData.rockMap = rset.map;
  mat.userData.rockNor = rset.normalMap;
  mat.userData.groundNor = gset.normalMap;
  return mat;
}

// 計算單點地形顏色（生物群系底色 × 預先烘培環境光）
function terrainVertexColor(cfg, data, x, y, z, nx, ny, nz, tmpCol) {
  const [br, bg, bb] = data.bakeLighting(x, y, z, nx, ny, nz);
  const k = smoothstep(4, 85, y);
  let tr = cfg.dusk ? (0.86 - 0.14 * k) : (0.94 - 0.12 * k);
  let tg = cfg.dusk ? (0.84 - 0.10 * k) : (0.98 - 0.08 * k);
  let tb = cfg.dusk ? (0.78 + 0.04 * k) : (0.88 + 0.04 * k);
  if (cfg.wetland) {
    const wd = Math.hypot(x - cfg.wetland.x, z - cfg.wetland.z);
    const wk = (1 - smoothstep(cfg.wetland.r * 0.58, cfg.wetland.r, wd)) * 0.65;
    tr = tr * (1 - wk) + 0.92 * wk;
    tg = tg * (1 - wk) + 0.80 * wk;
    tb = tb * (1 - wk) + 0.48 * wk;
  }
  if (cfg.meadow) {
    const md = Math.hypot(x - cfg.meadow.x, z - cfg.meadow.z);
    const mk = (1 - smoothstep(cfg.meadow.r * 0.6, cfg.meadow.r, md)) * 0.65;
    tr = tr * (1 - mk) + 0.90 * mk;
    tg = tg * (1 - mk) + 1.00 * mk;
    tb = tb * (1 - mk) + 0.58 * mk;
  }
  if (cfg.peak && y > cfg.peak.h * 0.52) {
    const rk = smoothstep(cfg.peak.h * 0.52, cfg.peak.h * 0.92, y) * 0.55;
    tr = tr * (1 - rk) + 0.62 * rk;
    tg = tg * (1 - rk) + 0.59 * rk;
    tb = tb * (1 - rk) + 0.56 * rk;
  }
  tmpCol.setRGB(clamp(tr * br, 0, 1.35), clamp(tg * bg, 0, 1.35), clamp(tb * bb, 0, 1.35));
  return tmpCol;
}

function addStripQuadIndices(idx, a, b, c, d) {
  // a=(i, l0), b=(i, l1), c=(i+1, l0), d=(i+1, l1) 且 nx=-tz, nz=tx：(+s) x (+lat) = +Y
  idx.push(a, b, c, b, d, c);
}


// 精確檢查三角形在 XZ 平面是否覆蓋路面，以及覆蓋處的高度是否高於路面
function makeRoadOverlapChecker(stations, roadEdge) {
  const cellSize = 16;
  const grid = new Map();
  const segs = [];
  for (let i = 0; i < stations.length - 1; i++) {
    const a = stations[i], b = stations[i + 1];
    const dx = b.x - a.x, dz = b.z - a.z;
    const len = Math.hypot(dx, dz) || 1;
    const seg = {
      ax: a.x, ay: a.y, az: a.z,
      bx: b.x, by: b.y, bz: b.z,
      nx: -dz / len, nz: dx / len,
      minX: Math.min(a.x, b.x) - roadEdge - 0.8,
      maxX: Math.max(a.x, b.x) + roadEdge + 0.8,
      minZ: Math.min(a.z, b.z) - roadEdge - 0.8,
      maxZ: Math.max(a.z, b.z) + roadEdge + 0.8,
    };
    const id = segs.length;
    segs.push(seg);
    const gx0 = Math.floor(seg.minX / cellSize), gx1 = Math.floor(seg.maxX / cellSize);
    const gz0 = Math.floor(seg.minZ / cellSize), gz1 = Math.floor(seg.maxZ / cellSize);
    for (let gz = gz0; gz <= gz1; gz++) {
      for (let gx = gx0; gx <= gx1; gx++) {
        const key = (gx + 512) * 1024 + (gz + 512);
        let list = grid.get(key);
        if (!list) { list = []; grid.set(key, list); }
        list.push(id);
      }
    }
  }

  // 回傳 2D 三角形上距離點 (px, pz) 最近的點的重心座標 [u, v, w] 與距離平方
  const closestBaryXZ = (px, pz, ax, az, bx, bz, cx, cz) => {
    const abx = bx - ax, abz = bz - az;
    const acx = cx - ax, acz = cz - az;
    const apx = px - ax, apz = pz - az;
    const d1 = abx * apx + abz * apz;
    const d2 = acx * apx + acz * apz;
    if (d1 <= 0 && d2 <= 0) return [1, 0, 0, apx * apx + apz * apz];
    const bpx = px - bx, bpz = pz - bz;
    const d3 = abx * bpx + abz * bpz;
    const d4 = acx * bpx + acz * bpz;
    if (d3 >= 0 && d4 <= d3) return [0, 1, 0, bpx * bpx + bpz * bpz];
    const vc = d1 * d4 - d3 * d2;
    if (vc <= 0 && d1 >= 0 && d3 <= 0) {
      const v = d1 / (d1 - d3);
      const qx = ax + v * abx, qz = az + v * abz;
      return [1 - v, v, 0, (px - qx) ** 2 + (pz - qz) ** 2];
    }
    const cpx = px - cx, cpz = pz - cz;
    const d5 = abx * cpx + abz * cpz;
    const d6 = acx * cpx + acz * cpz;
    if (d6 >= 0 && d5 <= d6) return [0, 0, 1, cpx * cpx + cpz * cpz];
    const vb = d5 * d2 - d1 * d6;
    if (vb <= 0 && d2 >= 0 && d6 <= 0) {
      const w = d2 / (d2 - d6);
      const qx = ax + w * acx, qz = az + w * acz;
      return [1 - w, 0, w, (px - qx) ** 2 + (pz - qz) ** 2];
    }
    const va = d3 * d6 - d5 * d4;
    if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) {
      const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
      const qx = bx + w * (cx - bx), qz = bz + w * (cz - bz);
      return [0, 1 - w, w, (px - qx) ** 2 + (pz - qz) ** 2];
    }
    const denom = 1 / (va + vb + vc);
    const v = vb * denom;
    const w = vc * denom;
    return [1 - v - w, v, w, 0];
  };

  let stamp = 0;
  const seen = new Int32Array(segs.length);

  return (ax, ay, az, bx, by, bz, cx, cy, cz, margin, yClear) => {
    const minX = Math.min(ax, bx, cx), maxX = Math.max(ax, bx, cx);
    const minZ = Math.min(az, bz, cz), maxZ = Math.max(az, bz, cz);
    const gx0 = Math.floor(minX / cellSize), gx1 = Math.floor(maxX / cellSize);
    const gz0 = Math.floor(minZ / cellSize), gz1 = Math.floor(maxZ / cellSize);
    const m2 = margin * margin;
    const cur = ++stamp;
    for (let gz = gz0; gz <= gz1; gz++) {
      for (let gx = gx0; gx <= gx1; gx++) {
        const list = grid.get((gx + 512) * 1024 + (gz + 512));
        if (!list) continue;
        for (let k = 0; k < list.length; k++) {
          const id = list[k];
          if (seen[id] === cur) continue;
          seen[id] = cur;
          const s = segs[id];
          if (s.maxX < minX || s.minX > maxX || s.maxZ < minZ || s.minZ > maxZ) continue;
          for (let ti = 0; ti <= 4; ti++) {
            const t = ti * 0.25;
            const px = s.ax + (s.bx - s.ax) * t;
            const py = s.ay + (s.by - s.ay) * t;
            const pz = s.az + (s.bz - s.az) * t;
            const yLim = py - yClear;
            // 若任一頂點直接落在路面寬度內且高於路面，直接剔除
            if (ay > yLim && (ax - px) ** 2 + (az - pz) ** 2 <= m2) return true;
            if (by > yLim && (bx - px) ** 2 + (bz - pz) ** 2 <= m2) return true;
            if (cy > yLim && (cx - px) ** 2 + (cz - pz) ** 2 <= m2) return true;
            // 檢查中心線最近點
            const [u, v, w, d2] = closestBaryXZ(px, pz, ax, az, bx, bz, cx, cz);
            if (d2 <= m2) {
              if (u * ay + v * by + w * cy > yLim) return true;
              // 沿路面橫向多取樣幾點，避免斜向山壁三角形只有靠近中線的角落低於路面、外側卻竄出柏油路
              for (let li = -2; li <= 2; li++) {
                if (li === 0) continue;
                const lat = (li * 0.5) * margin;
                const qx = px + s.nx * lat, qz = pz + s.nz * lat;
                const [lu, lv, lw, ld2] = closestBaryXZ(qx, qz, ax, az, bx, bz, cx, cz);
                if (ld2 <= 0.01 && lu * ay + lv * by + lw * cy > yLim) return true;
              }
            }
          }
        }
      }
    }
    return false;
  };
}

// ---------- 1. 分塊外圍地形（LOD 0: 16m, LOD 1: 32m） ----------
function buildTerrainChunks(group, data, cfg, tmat, cullGroups, track, triOverlapsRoad) {
  const { x0, x1, z0, z1, sampleH, sampleDist, roadEdge } = data;
  const chunkSize = 160;
  const tmpCol = new THREE.Color();
  let totalTris = 0;

  const roadYAt = (n) => (track.hasElevation ? track.heightAtS(n.s) : 0);

  const makeGridGeo = (cx0, cz0, cx1, cz1, step) => {
    const nx = Math.max(1, Math.round((cx1 - cx0) / step));
    const nz = Math.max(1, Math.round((cz1 - cz0) / step));
    const cols = nx + 1, rows = nz + 1;
    const pos = new Float32Array(cols * rows * 3);
    const nor = new Float32Array(cols * rows * 3);
    const col = new Float32Array(cols * rows * 3);
    const vDist = new Float32Array(cols * rows);
    const idx = [];

    for (let j = 0; j < rows; j++) {
      const z = cz0 + (j / nz) * (cz1 - cz0);
      for (let i = 0; i < cols; i++) {
        const x = cx0 + (i / nx) * (cx1 - cx0);
        let y = sampleH(x, z);
        let d = sampleDist(x, z);
        if (d < roadEdge + 34) {
          const n = track.nearest(x, z);
          d = n.dist;
          if (d < roadEdge + 22) {
            const sink = (1 - smoothstep(roadEdge + 4, roadEdge + 22, d)) * 4.2;
            const ry = roadYAt(n);
            y = Math.min(y - sink, ry - 1.25 - sink * 0.65);
          }
        }
        const k = j * cols + i;
        vDist[k] = d;
        pos[k * 3] = x; pos[k * 3 + 1] = y; pos[k * 3 + 2] = z;
      }
    }
    const pushTri = (a, b, c) => {
      if (vDist[a] < roadEdge - 0.6 && vDist[b] < roadEdge - 0.6 && vDist[c] < roadEdge - 0.6) return;
      const ax = pos[a * 3], ay = pos[a * 3 + 1], az = pos[a * 3 + 2];
      const bx = pos[b * 3], by = pos[b * 3 + 1], bz = pos[b * 3 + 2];
      const cx = pos[c * 3], cy = pos[c * 3 + 1], cz = pos[c * 3 + 2];
      // 以路面線段空間網格精確判斷三角形是否蓋到路面，確保 LOD0 與 LOD1 粗網格都不會遮蔽柏油路
      if (triOverlapsRoad(ax, ay, az, bx, by, bz, cx, cy, cz, roadEdge + 0.55, 0.14)) return;
      idx.push(a, b, c);
    };
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        const a = j * cols + i;
        const b = a + 1;
        const c = a + cols;
        const d = c + 1;
        pushTri(a, c, b);
        pushTri(b, c, d);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();

    const nArr = geo.attributes.normal.array;
    for (let k = 0; k < cols * rows; k++) {
      const px = pos[k * 3], py = pos[k * 3 + 1], pz = pos[k * 3 + 2];
      terrainVertexColor(cfg, data, px, py, pz, nArr[k * 3], nArr[k * 3 + 1], nArr[k * 3 + 2], tmpCol);
      col[k * 3] = tmpCol.r; col[k * 3 + 1] = tmpCol.g; col[k * 3 + 2] = tmpCol.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.computeBoundingSphere();
    return geo;
  };

  for (let cz = z0; cz < z1; cz += chunkSize) {
    const cz1 = Math.min(z1, cz + chunkSize);
    for (let cx = x0; cx < x1; cx += chunkSize) {
      const cx1 = Math.min(x1, cx + chunkSize);
      const midX = (cx + cx1) * 0.5, midZ = (cz + cz1) * 0.5;
      if (sampleDist(midX, midZ) > 360) continue;

      const geoHi = makeGridGeo(cx, cz, cx1, cz1, 16);
      const geoLo = makeGridGeo(cx, cz, cx1, cz1, 32);
      if (geoHi.index.count === 0 && geoLo.index.count === 0) {
        geoHi.dispose(); geoLo.dispose();
        continue;
      }
      totalTris += geoHi.index.count / 3;

      // 將每個地形分塊的 LOD 原點移到該塊中心，避免 Three.js 錯量鏡頭到世界原點的距離而整山一起切換成粗網格
      const bs = (geoHi.index.count > 0 ? geoHi : geoLo).boundingSphere;
      const lx = bs.center.x, ly = bs.center.y, lz = bs.center.z;
      const radius = Math.max(bs.radius, geoLo.boundingSphere ? geoLo.boundingSphere.radius : 0);
      geoHi.translate(-lx, -ly, -lz);
      geoLo.translate(-lx, -ly, -lz);
      geoHi.computeBoundingSphere();
      geoLo.computeBoundingSphere();

      const lod = new THREE.LOD();
      lod.position.set(lx, ly, lz);
      const mHi = new THREE.Mesh(geoHi, tmat);
      const mLo = new THREE.Mesh(geoLo, tmat);
      mHi.receiveShadow = false;
      mLo.receiveShadow = false;
      mHi.castShadow = false;
      mLo.castShadow = false;
      lod.addLevel(mHi, 0);
      lod.addLevel(mLo, 230);
      group.add(lod);

      cullGroups.push({
        obj: lod,
        cx: lx,
        cy: ly,
        cz: lz,
        maxDist: 660 + radius,
      });
    }
  }
  return totalTris;
}

// ---------- 2. 貼路高精細山壁與谷坡（分塊視錐剔除） ----------
function buildRoadBankChunks(group, data, cfg, tmat, shoulder, hw, cullGroups, track, triOverlapsRoad) {
  const { stations, sampleH, mountainSide, noise2 } = data;
  const roadEdge = hw + shoulder;
  const chunkLen = 220;
  const offsets = [0, 2.0, 6.2, 13.5, 25.0, 38.0];
  const cols = offsets.length;
  const tmpCol = new THREE.Color();
  const roadYAt = (n) => (track.hasElevation ? track.heightAtS(n.s) : 0);
  let totalTris = 0;

  let startIdx = 0;
  while (startIdx < stations.length - 1) {
    const sStart = stations[startIdx].s;
    let endIdx = startIdx + 1;
    while (endIdx < stations.length - 1 && stations[endIdx].s - sStart < chunkLen) endIdx++;
    const slice = stations.slice(startIdx, endIdx + 1);
    const m = slice.length;

    for (const side of [-1, 1]) {
      const pos = [];
      const col = [];
      const idx = [];
      const blocked = new Uint8Array(m * cols);
      for (let i = 0; i < m; i++) {
        const st = slice[i];
        const edgeX = st.x + st.nx * side * (roadEdge + 0.15);
        const edgeZ = st.z + st.nz * side * (roadEdge + 0.15);
        const mSide = mountainSide(edgeX, edgeZ, { s: st.s, dist: roadEdge + 0.15 });
        const up = smoothstep(0.05, 0.55, mSide);
        const down = smoothstep(0.05, 0.55, -mSide);
        const wob = 0.8 + fbm(noise2, edgeX * 0.05, edgeZ * 0.05, 2) * 0.45;
        let stopped = false;
        let prevOff = 0;
        let prevDist = track.nearest(edgeX, edgeZ).dist;
        for (let j = 0; j < cols; j++) {
          let off = offsets[j];
          let px = st.x + st.nx * side * (roadEdge + 0.15 + off);
          let pz = st.z + st.nz * side * (roadEdge + 0.15 + off);
          let py;
          if (j === 0) {
            py = st.y - 0.04;
            if (prevDist < roadEdge - 0.15) {
              py = Math.min(py, roadYAt(track.nearest(edgeX, edgeZ)) - 0.25);
              blocked[i * cols] = 1;
            }
          } else {
            let n = track.nearest(px, pz);
            // 沿法線向外延伸時，若進入髮夾彎內側或逼近另一段道路，立刻停在分界線前，避免草坡跨過路面
            if (stopped || n.dist < roadEdge + 0.45 || n.dist < prevDist - 0.15) {
              if (!stopped) {
                let lo = prevOff, hi = off;
                for (let it = 0; it < 5; it++) {
                  const mid = (lo + hi) * 0.5;
                  const mx = st.x + st.nx * side * (roadEdge + 0.15 + mid);
                  const mz = st.z + st.nz * side * (roadEdge + 0.15 + mid);
                  const mn = track.nearest(mx, mz);
                  if (mn.dist >= roadEdge + 0.45 && mn.dist >= prevDist - 0.15) lo = mid;
                  else hi = mid;
                }
                off = lo;
                px = st.x + st.nx * side * (roadEdge + 0.15 + off);
                pz = st.z + st.nz * side * (roadEdge + 0.15 + off);
                n = track.nearest(px, pz);
                stopped = true;
              } else {
                off = prevOff;
                px = st.x + st.nx * side * (roadEdge + 0.15 + off);
                pz = st.z + st.nz * side * (roadEdge + 0.15 + off);
                n = track.nearest(px, pz);
              }
              blocked[i * cols + j] = 1;
            }
            const targetH = sampleH(px, pz);
            const cutH = up * cfg.cut * wob * smoothstep(0.4, 9.0, off);
            // 谷側改成護欄外就陡降的深谷坡，讓谷側有明顯落差（僅視覺）
            const dropD = down * (cfg.drop * 1.35 * smoothstep(0.3, 4.0, off) + cfg.drop * 1.25 * smoothstep(4.0, 15.0, off));
            const localH = st.y - 0.04 + cutH - dropD;
            const blend = smoothstep(5.5, 26.0, off);
            py = localH * (1 - blend) + targetH * blend;
            if (j === cols - 1) py -= 1.2;
            if (n.dist < roadEdge + 2.2) {
              const nry = roadYAt(n);
              const k = 1 - smoothstep(roadEdge + 0.2, roadEdge + 2.2, n.dist);
              py = Math.min(py, nry - 0.18 - k * 0.45);
            }
            prevOff = off;
            prevDist = n.dist;
          }
          pos.push(px, py, pz);
        }
      }
      const pushBankTri = (a, b, c) => {
        // 避免任何跨過路面或位於路面之上的草坡三角形
        if (blocked[a] && blocked[b] && blocked[c]) return;
        const ax = pos[a * 3], ay = pos[a * 3 + 1], az = pos[a * 3 + 2];
        const bx = pos[b * 3], by = pos[b * 3 + 1], bz = pos[b * 3 + 2];
        const cx = pos[c * 3], cy = pos[c * 3 + 1], cz = pos[c * 3 + 2];
        const isEdgeOnly = (a % cols === 0) || (b % cols === 0) || (c % cols === 0);
        const margin = isEdgeOnly ? roadEdge - 0.08 : roadEdge + 0.25;
        if (triOverlapsRoad(ax, ay, az, bx, by, bz, cx, cy, cz, margin, 0.06)) return;
        idx.push(a, b, c);
      };
      for (let i = 0; i < m - 1; i++) {
        for (let j = 0; j < cols - 1; j++) {
          const a = i * cols + j;
          const b = a + 1;
          const c = a + cols;
          const d = c + 1;
          if (side === 1) {
            pushBankTri(a, b, c);
            pushBankTri(b, d, c);
          } else {
            pushBankTri(b, a, d);
            pushBankTri(a, c, d);
          }
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      const nArr = geo.attributes.normal.array;
      const pArr = geo.attributes.position.array;
      for (let k = 0; k < pArr.length / 3; k++) {
        terrainVertexColor(cfg, data, pArr[k * 3], pArr[k * 3 + 1], pArr[k * 3 + 2], nArr[k * 3], nArr[k * 3 + 1], nArr[k * 3 + 2], tmpCol);
        col.push(tmpCol.r, tmpCol.g, tmpCol.b);
      }
      geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      geo.computeBoundingSphere();
      totalTris += geo.index.count / 3;

      const mesh = new THREE.Mesh(geo, tmat);
      mesh.name = 'mountain-road-bank';
      mesh.receiveShadow = true;
      mesh.castShadow = false;
      group.add(mesh);

      const bs = geo.boundingSphere;
      cullGroups.push({ obj: mesh, cx: bs.center.x, cy: bs.center.y, cz: bs.center.z, maxDist: 580 + bs.radius });
    }
    startIdx = endIdx;
  }
  return totalTris;
}

// ---------- 3. 分塊柏油路面（含預先烘培樹影／山壁陰影／車轍） ----------
function buildMountainRoadChunks(group, data, cfg, hw, shoulder, cullGroups) {
  const { stations, bakeLighting, sampleCanopyShadow } = data;
  const aset = {
    map: loadTex('tex/mountain/asphalt_02_diff_1k.webp', { srgb: true }),
    normalMap: loadTex('tex/mountain/asphalt_02_nor_1k.webp'),
    arm: loadTex('tex/mountain/asphalt_02_arm_1k.webp'),
  };
  for (const t of [aset.map, aset.normalMap, aset.arm]) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
  }
  // 黃昏斜光下若 roughness 太低會出現大塊刺眼反光與死黑側，壓高粗糙度與降低環境光反射，呈現自然消光柏油質感
  const roadColor = cfg.dusk
    ? new THREE.Color(0xcfd8e2).multiplyScalar(1.35)
    : new THREE.Color(cfg.roadTint).multiplyScalar(0.95);
  const roadMat = new THREE.MeshStandardMaterial({
    map: aset.map,
    normalMap: aset.normalMap,
    roughnessMap: aset.arm,
    color: roadColor,
    vertexColors: true,
    roughness: 1.0,
    metalness: 0.0,
    side: THREE.DoubleSide,
    envMapIntensity: cfg.dusk ? 0.12 : 0.18,
  });
  roadMat.normalScale.set(0.42, 0.42);
  roadMat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vRoadSurface;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoadSurface = uv;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vRoadSurface;')
      .replace('#include <map_fragment>', `#include <map_fragment>
  float roadMacro = sin(vRoadSurface.y * 0.173 + sin(vRoadSurface.x * 0.71) * 1.3) * sin(vRoadSurface.y * 0.061 + vRoadSurface.x * 0.43 + 1.7);
  float roadPatch = sin(vRoadSurface.y * 0.047 + 0.8) * sin(vRoadSurface.y * 0.029 + vRoadSurface.x * 0.91);
  diffuseColor.rgb *= 1.0 + roadMacro * 0.10 + roadPatch * 0.06;`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
  roughnessFactor = clamp(roughnessFactor + roadMacro * 0.035 - max(roadPatch, 0.0) * 0.045, 0.72, 1.0);`);
  };
  roadMat.customProgramCacheKey = () => 'mountainDarkAsphaltV3';

  const lats = [-hw - shoulder, -hw, -hw * 0.45, 0, hw * 0.45, hw, hw + shoulder];
  const cols = lats.length;
  const uvScale = 1 / 3.5;
  const chunkLen = 220;
  let totalTris = 0;

  let startIdx = 0;
  while (startIdx < stations.length - 1) {
    const sStart = stations[startIdx].s;
    let endIdx = startIdx + 1;
    while (endIdx < stations.length - 1 && stations[endIdx].s - sStart < chunkLen) endIdx++;
    const slice = stations.slice(startIdx, endIdx + 1);
    const m = slice.length;

    const pos = [], uv = [], col = [], idx = [];
    for (let i = 0; i < m; i++) {
      const st = slice[i];
      for (let j = 0; j < cols; j++) {
        const lat = lats[j];
        const px = st.x + st.nx * lat;
        const pz = st.z + st.nz * lat;
        const py = st.y + 0.014;
        pos.push(px, py, pz);
        uv.push(lat * uvScale, st.s * uvScale);

        const [br, bg, bb] = bakeLighting(px, py + 0.25, pz, 0, 1, 0);
        const canopy = sampleCanopyShadow(px, py + 0.25, pz);
        const absL = Math.abs(lat);
        // 輪跡磨光區稍微深一點，路肩與邊緣略帶灰塵深色
        const tireWear = (absL > hw * 0.26 && absL < hw * 0.68) ? 0.87 : 1.0;
        const shoulderDark = absL >= hw ? 0.84 : 1.0;
        const mult = canopy * tireWear * shoulderDark * (cfg.dusk ? 1.72 : 1.38);
        const minL = cfg.dusk ? 1.02 : 0.58;
        // 黃昏路面以中性偏冷灰補償暖黃斜光，保留柏油顆粒感與清晰路緣對比
        const r = clamp(br * mult * (cfg.dusk ? 0.88 : 1.0), minL, 1.35);
        const g = clamp(bg * mult * (cfg.dusk ? 0.98 : 1.0), minL, 1.35);
        const b = clamp(bb * mult * (cfg.dusk ? 1.16 : 1.0), minL, 1.35);
        col.push(r, g, b);
      }
    }
    for (let i = 0; i < m - 1; i++) {
      for (let j = 0; j < cols - 1; j++) {
        const a = i * cols + j;
        addStripQuadIndices(idx, a, a + 1, a + cols, a + cols + 1);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    totalTris += geo.index.count / 3;

    const mesh = new THREE.Mesh(geo, roadMat);
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    group.add(mesh);

    const bs = geo.boundingSphere;
    cullGroups.push({ obj: mesh, cx: bs.center.x, cy: bs.center.y, cz: bs.center.z, maxDist: 560 + bs.radius });
    startIdx = endIdx;
  }
  return totalTris;
}

// ---------- 4. 稀疏路旁樹林：真實 CC0 樹皮／枝葉貼圖 + 分格 LOD（樹量完全不變） ----------
function makeBoughCard(w, h, droop, tiltX, yaw, ox, oy, oz, shadeBase, shadeTip) {
  // 2x2 細分拱形枝葉片：中央略拱、尖端自然下垂，近看具有立體層次
  const g = new THREE.PlaneGeometry(w, h, 2, 2);
  const p = g.attributes.position;
  const col = [];
  const tmp = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const lx = p.getX(i);
    const ly = p.getY(i);
    const v = (ly + h * 0.5) / h; // 0 = 靠樹幹根部, 1 = 枝葉外緣
    const uEdge = Math.abs(lx) / (w * 0.5);
    const curveZ = -droop * v * v - 0.14 * uEdge * uEdge * w * 0.35;
    p.setZ(i, curveZ);
    const sh = shadeBase + (shadeTip - shadeBase) * v;
    tmp.setScalar(sh);
    col.push(tmp.r, tmp.g, tmp.b);
  }
  g.translate(0, h * 0.45, 0);
  g.rotateX(tiltX);
  g.rotateY(yaw);
  g.translate(ox, oy, oz);
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

function mergeTexturedGeos(geos) {
  let totalVerts = 0;
  const nonIdx = geos.map((g) => (g.index ? g.toNonIndexed() : g));
  for (const g of nonIdx) totalVerts += g.attributes.position.count;
  const pos = new Float32Array(totalVerts * 3);
  const nor = new Float32Array(totalVerts * 3);
  const uv = new Float32Array(totalVerts * 2);
  const col = new Float32Array(totalVerts * 3);
  let off = 0;
  for (const g of nonIdx) {
    const cnt = g.attributes.position.count;
    pos.set(g.attributes.position.array, off * 3);
    nor.set(g.attributes.normal.array, off * 3);
    uv.set(g.attributes.uv.array, off * 2);
    if (g.attributes.color) {
      col.set(g.attributes.color.array, off * 3);
    } else {
      col.fill(1, off * 3, (off + cnt) * 3);
    }
    off += cnt;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return out;
}


// ---------- 程序化山道樹木：共用實例內的三種樹形，不增加繪製次數 ----------
const forestTime = { value: 0 };

function forestHash(t, salt = 0) {
  const v = Math.sin(t.x * 12.9898 + t.z * 78.233 + salt * 37.719) * 43758.5453;
  return v - Math.floor(v);
}

function forestPose(dummy, t, cx, cy, cz) {
  const a = forestHash(t, 1), b = forestHash(t, 2), c = forestHash(t, 3);
  const angle = a * Math.PI * 2;
  const young = c < 0.13;
  const lean = 0.012 + b * 0.043;
  dummy.position.set(t.x - cx, t.y - cy, t.z - cz);
  dummy.rotation.set(Math.cos(angle) * lean, t.rot + (c - 0.5) * 1.4, Math.sin(angle) * lean);
  const width = young ? 0.80 + a * 0.10 : 0.91 + a * 0.09;
  const height = young ? 0.78 + b * 0.12 : 0.91 + b * 0.19;
  dummy.scale.set(t.s * width, t.sy * height, t.s * width);
  dummy.updateMatrix();
}

function forestColor(col, t) {
  const h = forestHash(t, 4);
  const v = 0.88 + forestHash(t, 5) * 0.18;
  const shade = t.shade * v;
  col.setRGB(
    shade * (0.83 + h * 0.28),
    shade * (0.97 + h * 0.04),
    shade * (1.02 - h * 0.27),
  );
  return col;
}

function forestLeaf(ctx, x, y, angle, length, width, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.ellipse(x, y, length, width, angle, 0, Math.PI * 2);
  ctx.fill();
}

function forestTexture(kind, far = false) {
  const key = 'forest-shape-v2-' + kind + '-' + (far ? 'far' : 'near');
  return cached(key, () => {
    const conifer = kind === 'cedar' || kind === 'larch';
    const seed = ({ cedar: 311, larch: 421, broad: 521, birch: 631 })[kind];
    const rnd = seededRandom(seed + (far ? 71 : 0));
    const palette = {
      cedar: [[27, 48, 30], [39, 65, 35], [52, 80, 39], [67, 94, 45], [84, 109, 53]],
      larch: [[35, 51, 28], [51, 69, 31], [66, 84, 36], [83, 99, 42], [103, 115, 51]],
      broad: [[29, 47, 26], [41, 63, 29], [54, 78, 33], [70, 93, 39], [89, 109, 47]],
      birch: [[43, 59, 28], [57, 76, 32], [73, 92, 37], [91, 108, 44], [111, 124, 54]],
    }[kind];
    const color = (level) => {
      const p = palette[clamp(Math.floor(level + (rnd() - 0.5) * 1.5), 0, 4)];
      const n = 0.91 + rnd() * 0.17;
      return 'rgb(' + Math.round(p[0] * n) + ',' + Math.round(p[1] * n) + ',' + Math.round(p[2] * n) + ')';
    };

    // 沿枝條繪製大小不一的針葉束，保留枝束間的透光縫隙
    const drawBranch = (ctx, x0, y0, x1, y1, width, light = 2) => {
      const dx = x1 - x0, dy = y1 - y0;
      const len = Math.hypot(dx, dy) || 1;
      const ux = dx / len, uy = dy / len;
      const px = -uy, py = ux;
      ctx.strokeStyle = '#302d20';
      ctx.lineWidth = Math.max(1, width * 0.035);
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();

      const steps = far ? 7 : 12;
      for (let i = 0; i < steps; i++) {
        const f = 0.08 + 0.88 * i / (steps - 1);
        const envelope = Math.pow(Math.sin(Math.PI * clamp(0.12 + f * 0.88, 0, 1)), 0.72);
        for (const side of [-1, 1]) {
          const reach = width * 0.5 * envelope * (0.68 + rnd() * 0.48);
          const sx = x0 + dx * f, sy = y0 + dy * f;
          const ex = sx + px * side * reach + ux * reach * 0.67;
          const ey = sy + py * side * reach + uy * reach * 0.67;
          const twigAngle = Math.atan2(ey - sy, ex - sx);
          const count = far ? 4 : 6;
          for (let j = 0; j < count; j++) {
            const q = (j + 0.25) / count;
            const x = sx + (ex - sx) * q, y = sy + (ey - sy) * q;
            const size = Math.max(1.2, width * (far ? 0.105 : 0.074) * (1.0 - q * 0.43));
            const c = color(light - 1.0 + f * 1.5 + q * 1.2);
            forestLeaf(ctx, x, y, twigAngle + side * 0.42, size * 1.65, size * 0.72, c);
            forestLeaf(ctx, x + ux * size * 0.5, y + uy * size * 0.5, twigAngle - side * 0.65, size * 1.4, size * 0.66, c);
          }
        }
      }
      for (let i = 0; i < (far ? 8 : 14); i++) {
        const f = 0.1 + 0.9 * i / (far ? 7 : 13);
        const size = width * (far ? 0.12 : 0.085) * (1 - f * 0.55);
        forestLeaf(ctx, x0 + dx * f, y0 + dy * f, Math.atan2(dy, dx), size * 1.8, size, color(light + f));
      }
    };

    const drawCluster = (ctx, cx, cy, rx, ry, light = 2, count = 150) => {
      const lobes = 7;
      const phase = rnd() * Math.PI * 2;
      for (let layer = 0; layer < 3; layer++) {
        const n = Math.round(count * [0.32, 0.38, 0.30][layer]);
        for (let i = 0; i < n; i++) {
          const a = rnd() * Math.PI * 2;
          const edge = 0.80 + 0.12 * Math.sin(a * 3 + phase) + 0.08 * Math.sin(a * lobes - phase);
          const r = Math.sqrt(rnd()) * edge * (layer === 2 ? 0.88 : 1);
          const x = cx + Math.cos(a) * rx * r;
          const y = cy + Math.sin(a) * ry * r - (layer === 2 ? ry * 0.10 : 0);
          const top = 0.5 - Math.sin(a) * r * 0.5;
          const size = Math.min(rx, ry) * (far ? 0.15 : 0.095) * (0.65 + rnd() * 0.7);
          const c = layer === 0 ? color(light - 1.7 + top * 0.8)
            : layer === 1 ? color(light - 0.6 + top * 1.2 + r * 0.5)
            : color(light + 0.1 + top * 1.6 + r * 0.5);
          forestLeaf(ctx, x, y, rnd() * Math.PI, size * 1.45, size * 0.72, c);
        }
      }
    };

    if (!far) {
      return canvasTex(256, 256, (ctx, w, h) => {
        ctx.clearRect(0, 0, w, h);
        if (conifer) drawBranch(ctx, 128, 250, 128 + (rnd() - 0.5) * 8, 9, kind === 'larch' ? 218 : 232, 2);
        else {
          ctx.strokeStyle = '#393324'; ctx.lineWidth = 4;
          ctx.beginPath(); ctx.moveTo(128, 238); ctx.lineTo(126, 116);
          ctx.lineTo(67, 76); ctx.moveTo(126, 137); ctx.lineTo(190, 91); ctx.stroke();
          const parts = [
            [65, 151, 53, 49], [181, 151, 57, 50], [126, 174, 64, 48],
            [65, 91, 49, 52], [184, 84, 51, 52], [124, 116, 65, 62],
            [119, 57, 51, 42],
          ];
          for (const [x, y, rx, ry] of parts) drawCluster(ctx, x, y, rx, ry, 1.5 + (1 - y / 256) * 1.5, 115);
        }
      }, { repeat: false });
    }

    // 遠景三款輪廓放在同一張圖集，維持每個樹種一次繪製
    return canvasTex(768, 512, (ctx) => {
      ctx.clearRect(0, 0, 768, 512);
      for (let variant = 0; variant < 3; variant++) {
        ctx.save();
        ctx.beginPath(); ctx.rect(variant * 256 + 3, 2, 250, 508); ctx.clip();
        ctx.translate(variant * 256, 0);
        ctx.fillStyle = kind === 'birch' ? '#77766a' : '#352d22';
        ctx.beginPath(); ctx.moveTo(122, 512); ctx.lineTo(126, 65); ctx.lineTo(130, 65); ctx.lineTo(134, 512); ctx.closePath(); ctx.fill();
        if (conifer) {
          const tiers = 12;
          const bottom = variant === 1 ? 420 : variant === 2 ? 465 : 447;
          for (let t = 0; t < tiers; t++) {
            const f = t / (tiers - 1);
            const y = bottom - f * (bottom - 61);
            let profile = Math.pow(1 - f, variant === 1 ? 0.72 : 0.95);
            if (variant === 2) profile = Math.min(1, profile * 1.12) * (0.88 + 0.12 * Math.sin(f * 8));
            for (const side of [-1, 1]) {
              const reach = (15 + 91 * profile) * (side < 0 ? (variant === 2 ? 0.87 : 1) : 1) * (0.72 + rnd() * 0.38);
              const startY = y - 20 - (1 - f) * 13 + (rnd() - 0.5) * 13;
              const endX = 128 + side * Math.min(reach, 108);
              const endY = y + 14 + profile * (kind === 'larch' ? 9 : 23);
              drawBranch(ctx, 128, startY, endX, endY, 30 + profile * 37, 1.0 + f * 1.7 + side * 0.15);
            }
            drawBranch(ctx, 128 + (rnd() - 0.5) * 8, y + 17, 128 + (rnd() - 0.5) * 16, y - 43, 35 + 30 * profile, 1.3 + f * 1.5);
          }
          drawBranch(ctx, 128, 86, 127 + (variant - 1) * 5, 10 + variant * 3, 30, 2.5);
        } else {
          const cy = kind === 'birch' ? 222 : 235;
          const clusters = [
            [-66, 48, 48, 48], [59, 42, 51, 52], [0, 56, 65, 52],
            [-76, -12, 43, 58], [72, -20, 46, 59], [-28, -8, 61, 61],
            [28, 5, 59, 55], [-40, -78, 48, 56], [36, -91, 49, 58],
            [-3, -139, 43, 48], [5, 112, 49, 35],
          ];
          for (let i = 0; i < clusters.length; i++) {
            let [x, y, rx, ry] = clusters[i];
            if (variant === 1) { x *= 0.79; y *= 1.10; }
            if (variant === 2) { x = x * 1.02 + (y < -40 ? 12 : -5); y *= 0.91; }
            if (kind === 'birch') x *= 0.85;
            ctx.strokeStyle = '#3b3425'; ctx.lineWidth = 4;
            ctx.beginPath(); ctx.moveTo(128, 397); ctx.lineTo(128 + x, cy + y); ctx.stroke();
            drawCluster(ctx, 128 + x + (rnd() - 0.5) * 10, cy + y + (rnd() - 0.5) * 10, rx, ry, 1.5 - y / 180, 125);
          }
        }
        ctx.restore();
      }
    }, { repeat: false });
  });
}

function makeForestBranch(o) {
  const {
    w, len, oy = 0, ox = 0, oz = 0, yaw = 0,
    down = 0.25, droop = 0.7, roll = 0,
    sx = 2, sy = 1, base = 0.35, tip = 0.95,
  } = o;
  const g = new THREE.PlaneGeometry(1, 1, sx, sy);
  const p = g.attributes.position, uv = g.attributes.uv;
  const col = [];
  const dx = Math.sin(yaw), dz = Math.cos(yaw);
  const ax = Math.cos(yaw), az = -Math.sin(yaw);
  for (let i = 0; i < p.count; i++) {
    const u = uv.getX(i) * 2 - 1;
    const v = uv.getY(i);
    const radial = Math.cos(down) * len * v;
    const lateral = u * w * 0.5;
    const side = lateral * Math.cos(roll);
    const edgeDrop = Math.abs(u) * w * 0.13 * Math.sin(v * Math.PI * 0.85);
    const y = oy - Math.sin(down) * len * v - droop * v * v
      + lateral * Math.sin(roll) - edgeDrop;
    p.setXYZ(i, ox + dx * radial + ax * side, y, oz + dz * radial + az * side);
    const sh = base + (tip - base) * Math.pow(v, 0.8);
    col.push(sh * (0.91 + 0.13 * v), sh, sh * (1.02 - 0.12 * v));
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

function buildForestCrownVariant(kind, variant) {
  const rnd = seededRandom(({ cedar: 17, larch: 29, birch: 43, broad: 61 })[kind] + variant * 101);
  const parts = [];
  const conifer = kind === 'cedar' || kind === 'larch';
  if (conifer) {
    const tiers = 10;
    const start = variant === 1 ? 2.15 : variant === 2 ? 2.65 : 2.30;
    const end = variant === 1 ? 9.05 : variant === 2 ? 8.25 : 8.65;
    const phase = variant * 2.3 + 0.4;
    for (let t = 0; t < tiers; t++) {
      const f = t / (tiers - 1);
      const count = t < 5 ? 8 : t < 8 ? 6 : 5;
      const y = start + (end - start) * f;
      let profile = Math.pow(1 - f, variant === 1 ? 0.70 : variant === 2 ? 1.05 : 0.88);
      if (t === 0) profile *= 0.83;
      if (variant === 2) profile *= 0.92 + 0.14 * Math.sin(f * Math.PI);
      const tierLength = 0.83 + rnd() * 0.29;
      for (let c = 0; c < count; c++) {
        const yaw = c / count * Math.PI * 2 + t * 2.399 + variant + (rnd() - 0.5) * 0.48;
        const asym = 1 + 0.15 * Math.sin(yaw + phase + f * 2.1);
        const widthSpecies = variant === 1 ? 0.79 : variant === 2 ? 1.02 : 0.94;
        const len = (0.90 + 3.75 * profile) * tierLength * asym * widthSpecies * (0.84 + rnd() * 0.28)
          * (kind === 'larch' ? 0.96 : 1);
        const w = (1.35 + 2.15 * profile) * (variant === 1 ? 0.90 : 1.0) * (kind === 'larch' ? 0.92 : 1.03);
        const down = (kind === 'larch' ? 0.02 : 0.06) + (1 - f) * 0.20 - f * 0.48
          + (variant === 1 ? -0.12 : 0) + (rnd() - 0.5) * 0.20;
        const roll = (c % 2 === 0 ? 1 : -1) * (0.30 + rnd() * 0.48);
        parts.push(makeForestBranch({
          w, len, oy: y + (rnd() - 0.5) * 0.48, yaw, down,
          ox: Math.sin(f * 3 + phase) * f * 0.18,
          oz: Math.cos(f * 2 + phase) * f * 0.12,
          droop: (kind === 'larch' ? 0.30 : 0.45) * (0.35 + profile * 0.65),
          roll, sx: 1, sy: t < 8 ? 2 : 1,
          base: 0.36 + f * 0.22,
          tip: (0.91 + f * 0.30) * (0.91 + rnd() * 0.16),
        }));
      }
    }
    // 中央較窄、向上的枝束，填補層間空隙但不形成粗直的葉柱
    for (let i = 0; i < 6; i++) {
      const f = i / 5;
      parts.push(makeForestBranch({
        w: 2.25 - f * 1.15, len: i === 5 ? 2.0 : 2.65,
        oy: start + 0.5 + f * (end - start - 0.15),
        yaw: i * 2.15 + variant,
        down: -1.35, droop: 0, roll: i % 2 ? 0.7 : -0.7,
        sx: 1, sy: 1, base: 0.36 + f * 0.2, tip: 0.72 + f * 0.3,
      }));
    }
  } else {
    const cy = kind === 'birch' ? 6.5 : 5.3;
    const clusters = [
      [0.0, 0.00, 0.0, 1.12],
      [1.85, -0.65, 0.45, 0.94],
      [-1.75, -0.40, 0.65, 0.98],
      [0.35, -0.35, -1.85, 0.98],
      [-0.85, 0.10, -1.35, 0.86],
      [0.75, 1.25, 0.65, 0.91],
      [-0.65, 1.65, -0.25, 0.83],
    ];
    for (let i = 0; i < clusters.length; i++) {
      let [x, y, z, s] = clusters[i];
      x += (rnd() - 0.5) * 0.55;
      y += (rnd() - 0.5) * 0.48;
      z += (rnd() - 0.5) * 0.55;
      if (variant === 1) { x *= 0.76; z *= 0.80; y = y * 1.30 + 0.25; }
      if (variant === 2) { x = x * 1.12 + y * 0.22; z *= 0.96; y *= 0.86; }
      if (kind === 'birch') { x *= 0.78; z *= 0.78; y *= 1.15; }
      const angle = rnd() * Math.PI * 2;
      const size = (kind === 'birch' ? 2.85 : 3.45) * s * (0.91 + rnd() * 0.17);
      for (let c = 0; c < 3; c++) {
        const g = new THREE.PlaneGeometry(size, size * (0.82 + rnd() * 0.15), 1, 1);
        const p = g.attributes.position, col = [];
        const outer = clamp(0.65 + Math.hypot(x, z) * 0.10 + y * 0.12, 0.48, 1.12);
        for (let v = 0; v < p.count; v++) {
          const top = p.getY(v) > 0 ? 1 : 0;
          const sh = (i === 0 ? 0.48 : 0.34) + outer * 0.30 + top * 0.28;
          col.push(sh * (0.92 + top * 0.10), sh, sh * (1.02 - top * 0.10));
        }
        g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
        if (c === 2) {
          g.rotateX(-Math.PI * 0.38 + (rnd() - 0.5) * 0.25);
          g.rotateY(angle + 0.6);
        } else {
          g.rotateX((rnd() - 0.5) * 0.55);
          g.rotateY(angle + c * Math.PI * 0.5 + (rnd() - 0.5) * 0.3);
        }
        g.rotateZ((rnd() - 0.5) * 0.30);
        g.translate(x, cy + y + (c === 2 ? 0.28 : 0), z);
        parts.push(g);
      }
    }
  }

  const merged = mergeTexturedGeos(parts);
  // 控制所有變形的半徑，維持原本道路與樹冠的間距
  const maxRadius = { cedar: 4.65, larch: 4.55, broad: 4.35, birch: 3.55 }[kind];
  const p = merged.attributes.position, n = merged.attributes.normal;
  let radius = 0;
  for (let i = 0; i < p.count; i++) radius = Math.max(radius, Math.hypot(p.getX(i), p.getZ(i)));
  const fit = radius > maxRadius ? maxRadius / radius : 1;
  const normal = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    p.setX(i, p.getX(i) * fit);
    p.setZ(i, p.getZ(i) * fit);
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    normal.set(x / 3.4, conifer ? 0.72 + clamp((y - 5) * 0.035, -0.2, 0.25) : (y - (kind === 'birch' ? 6.5 : 5.3)) / 3.0 + 0.55, z / 3.4).normalize();
    n.setXYZ(i, normal.x, normal.y, normal.z);
  }
  for (const part of parts) part.dispose();
  return merged;
}

function realisticCrownGeo(kind) {
  const variants = [0, 1, 2].map((v) => buildForestCrownVariant(kind, v));
  const main = variants[0];
  main.setAttribute('forestPosA', variants[1].attributes.position);
  main.setAttribute('forestPosB', variants[2].attributes.position);
  main.computeBoundingSphere();
  for (const v of variants) {
    const p = v.attributes.position;
    const point = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      point.fromBufferAttribute(p, i);
      main.boundingSphere.radius = Math.max(main.boundingSphere.radius, point.distanceTo(main.boundingSphere.center));
    }
  }
  main.boundingBox = new THREE.Box3();
  for (const v of variants) {
    v.computeBoundingBox();
    main.boundingBox.union(v.boundingBox);
  }
  return main;
}

function applyForestMaterial(mat, mode = 'near') {
  const variants = mode === 'near';
  const far = mode === 'far';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.forestTime = forestTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' +
        'uniform float forestTime;\nvarying vec4 vForestInfo;\n' +
        (variants ? 'attribute vec3 forestPosA;\nattribute vec3 forestPosB;\n' : ''))
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + 
        'vForestInfo = vec4(0.0, 0.0, position.y, 0.0);\n' +
        '#ifdef USE_INSTANCING\n' +
        '{\n' +
        ' vec3 fi = instanceMatrix[3].xyz;\n' +
        ' float fh = fract(sin(dot(fi.xz, vec2(12.9898, 78.233))) * 43758.5453);\n' +
        (variants ?
          ' if (fh >= 0.6666667) transformed = forestPosB;\n else if (fh >= 0.3333333) transformed = forestPosA;\n' : '') +
        ' vec4 fw = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);\n' +
        ' float fd = distance(fw.xyz, cameraPosition);\n' +
        ' float fHeight = clamp(transformed.y / ' + (mode === 'shrub' ? '1.6' : '11.0') + ', 0.0, 1.25);\n' +
        ' float fPhase = fw.x * 0.075 + fw.z * 0.061;\n' +
        ' float fWave = sin(forestTime * 1.15 + fPhase) + 0.30 * sin(forestTime * 2.05 + fPhase * 1.7 + transformed.y * 0.35);\n' +
        ' float fSway = ' + (mode === 'shrub' ? '0.025' : '0.065') + ' * fHeight * fHeight;\n' +
        ' vec3 fWind = vec3(0.85, 0.0, 0.53) * fWave * fSway;\n' +
        ' vec3 fLocalWind = vec3(dot(instanceMatrix[0].xyz, fWind) / max(dot(instanceMatrix[0].xyz, instanceMatrix[0].xyz), 0.0001),\n' +
        '   0.0, dot(instanceMatrix[2].xyz, fWind) / max(dot(instanceMatrix[2].xyz, instanceMatrix[2].xyz), 0.0001));\n' +
        ' transformed += fLocalWind;\n' +
        ' vForestInfo = vec4(fh, smoothstep(65.0, 320.0, fd), transformed.y, transformed.x);\n' +
        '}\n#endif\n');

    let frag = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec4 vForestInfo;');
    if (far) {
      frag = frag.replace('#include <map_fragment>',
        '#ifdef USE_MAP\n' +
        ' float farIndex = min(2.0, floor(vForestInfo.x * 3.0));\n' +
        ' vec2 farUv = vMapUv;\n' +
        ' vec4 farSample = texture2D(map, vec2((farIndex + clamp(farUv.x, 0.015, 0.985)) / 3.0, farUv.y));\n' +
        ' diffuseColor *= farSample;\n' +
        '#endif\n' +
        ' float farH = clamp(vForestInfo.z / 10.0, 0.0, 1.0);\n' +
        ' diffuseColor.rgb *= mix(0.70, 1.04, farH);\n');
    }
    if (variants || mode === 'shrub') {
      frag = frag.replace('#include <normal_fragment_begin>',
        THREE.ShaderChunk.normal_fragment_begin.replace('normal *= faceDirection;', 'normal = normalize(vNormal);'));
    }
    frag = frag.replace('#include <opaque_fragment>',
      '{\n' +
      ' float fLum = dot(outgoingLight, vec3(0.2126, 0.7152, 0.0722));\n' +
      ' outgoingLight = mix(outgoingLight, vec3(fLum), 0.30 * vForestInfo.y);\n' +
      '}\n#include <opaque_fragment>');
    shader.fragmentShader = frag;
  };
  mat.customProgramCacheKey = () => 'mountain-forest-v2-' + mode;
  return mat;
}


function trunkGeo(kind) {
  if (kind === 'birch') {
    const g = new THREE.CylinderGeometry(0.07, 0.17, 6.2, 6);
    g.translate(0, 3.1, 0);
    return g;
  }
  if (kind === 'broad') {
    const g = new THREE.CylinderGeometry(0.12, 0.32, 4.4, 6);
    g.translate(0, 2.2, 0);
    return g;
  }
  const g = new THREE.CylinderGeometry(0.05, 0.30, 7.2, 6);
  g.translate(0, 3.6, 0);
  return g;
}

function makeForestLOD(cx, cy, cz, nearGroup, farGroup, maxR, nearDist) {
  const lod = new THREE.LOD();
  lod.position.set(cx, cy, cz);
  lod.addLevel(nearGroup, 0);
  lod.addLevel(farGroup, nearDist + Math.min(maxR, 150) * 0.72);
  return lod;
}

function crossedCardGeo(kind) {
  const w = kind === 'cedar' || kind === 'larch' ? 6.8 : 7.4;
  const h = kind === 'broad' ? 10.2 : 13.8;
  const p1 = new THREE.PlaneGeometry(w, h);
  p1.translate(0, h * 0.48, 0);
  const p2 = p1.clone();
  p2.rotateY(Math.PI / 2);
  const ng1 = p1.toNonIndexed(), ng2 = p2.toNonIndexed();
  const pos = new Float32Array(ng1.attributes.position.array.length + ng2.attributes.position.array.length);
  pos.set(ng1.attributes.position.array, 0);
  pos.set(ng2.attributes.position.array, ng1.attributes.position.array.length);
  const uv = new Float32Array(ng1.attributes.uv.array.length + ng2.attributes.uv.array.length);
  uv.set(ng1.attributes.uv.array, 0);
  uv.set(ng2.attributes.uv.array, ng1.attributes.uv.array.length);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.computeVertexNormals();
  return geo;
}

function buildForestLODs(group, data, cullGroups, cfg, track = null) {
  const cedarBark = pbrSet('japanese_cedar_bark');
  const pineBark = pbrSet('pine_bark');
  const birchDiff = loadTex('tex/birch_bark_diff_512.webp', { srgb: true });
  const birchNor = loadTex('tex/birch_bark_nor_gl_512.webp');

  const cedarBarkMat = new THREE.MeshStandardMaterial({
    map: cedarBark.map, normalMap: cedarBark.normalMap, roughnessMap: cedarBark.arm, roughness: 0.96,
  });
  const broadBarkMat = new THREE.MeshStandardMaterial({
    map: pineBark.map, normalMap: pineBark.normalMap, roughnessMap: pineBark.arm, roughness: 0.96,
  });
  const birchBarkMat = new THREE.MeshStandardMaterial({
    map: birchDiff, normalMap: birchNor, roughness: 0.88,
  });
  cedarBarkMat.color.setRGB(0.58, 0.53, 0.47);
  broadBarkMat.color.setRGB(0.55, 0.51, 0.44);
  birchBarkMat.color.setRGB(0.76, 0.75, 0.70);

  const kinds = ['cedar', 'larch', 'broad', 'birch'];
  const trunkGeos = Object.fromEntries(kinds.map((k) => [k, trunkGeo(k)]));
  const crownGeos = Object.fromEntries(kinds.map((k) => [k, realisticCrownGeo(k)]));
  const cardGeos = Object.fromEntries(kinds.map((k) => [k, crossedCardGeo(k)]));

  const crownTex = Object.fromEntries(kinds.map((k) => [k, forestTexture(k, false)]));
  const cardTex = Object.fromEntries(kinds.map((k) => [k, forestTexture(k, true)]));

  const crownMats = Object.fromEntries(kinds.map((k) => [
    k, new THREE.MeshStandardMaterial({
      map: crownTex[k],
      vertexColors: true,
      alphaTest: 0.42,
      side: THREE.DoubleSide,
      roughness: 0.92,
      metalness: 0.0,
      envMapIntensity: cfg.dusk ? 0.35 : 0.45,
      color: cfg.dusk ? 0xded6cc : 0xf4f8ee,
    }),
  ]));
  const cardMats = Object.fromEntries(kinds.map((k) => [
    k, new THREE.MeshBasicMaterial({
      map: cardTex[k],
      alphaTest: 0.42,
      side: THREE.DoubleSide,
      color: cfg.dusk ? 0xc8b4a4 : 0xeef2ea,
    }),
  ]));

  for (const k of kinds) {
    applyForestMaterial(crownMats[k], 'near');
    applyForestMaterial(cardMats[k], 'far');
  }

  // 打散路旁樹的分布；只往遠離道路的方向微調，之後仍執行原有淨空檢查
  if (track) {
    for (const t of data.trees) {
      if (t.passTree) continue;
      const a = forestHash(t, 11), b = forestHash(t, 12);
      const patch = data.noise2(t.x * 0.035 + 19.1, t.z * 0.035 + 8.7);
      const n = track.nearest(t.x, t.z);
      const q = track.pointAtS(n.s);
      let dx = t.x - q.x, dz = t.z - q.z;
      const d = Math.hypot(dx, dz);
      if (d < 1e-4) continue;
      dx /= d; dz /= d;
      const outward = 0.4 + a * 2.8 + (1 - patch) * 2.2;
      const along = (b - 0.5) * 5.0;
      const x = t.x + dx * outward + q.tx * along;
      const z = t.z + dz * outward + q.tz * along;
      const nn = track.nearest(x, z);
      if (nn.dist < n.dist - 0.05) continue;
      if (cfg.lake && Math.hypot(x - cfg.lake.x, z - cfg.lake.z) < cfg.lake.r * 1.25) continue;
      const dh = data.sampleH(x, z) - data.sampleH(t.x, t.z);
      if (Math.abs(dh) > 2.5) continue;
      t.x = x; t.z = z; t.y += dh;
    }
  }

  // 以樹冠與遠景卡片的實際半徑檢查，避免枝葉伸入路面、路肩或追尾鏡頭
  if (track) {
    const radii = {};
    for (const k of kinds) {
      let radius = 0;
      for (const geo of [trunkGeos[k], crownGeos[k], cardGeos[k]]) {
        const p = geo.attributes.position;
        for (let i = 0; i < p.count; i++) radius = Math.max(radius, Math.hypot(p.getX(i), p.getZ(i)));
      }
      // 保留隨機傾斜與微風所需的少量空間
      radii[k] = radius + 0.30;
    }
    const edge = data.roadEdge - 0.55;
    const kept = [];
    for (const t of data.trees) {
      const originalX = t.x, originalZ = t.z;
      const needed = edge + radii[t.kind] * t.s + 0.25;
      let ok = false;
      for (let attempt = 0; attempt < 6; attempt++) {
        const n = track.nearest(t.x, t.z);
        if (n.dist >= needed) { ok = true; break; }
        const q = track.pointAtS(n.s);
        let dx = t.x - q.x, dz = t.z - q.z;
        const d = Math.hypot(dx, dz);
        if (d < 1e-4) break;
        dx /= d; dz /= d;
        const move = needed - n.dist + 0.2;
        t.x += dx * move; t.z += dz * move;
        if (Math.hypot(t.x - originalX, t.z - originalZ) > 10) break;
      }
      if (t.x !== originalX || t.z !== originalZ) {
        if (!ok) continue;
        // 已存在的樹被移動時調整高度；新增樹保留其與原地面的相對關係
        t.y += data.sampleH(t.x, t.z) - data.sampleH(originalX, originalZ);
      }
      if (ok) kept.push(t);
    }
    data.trees.length = 0;
    for (const t of kept) data.trees.push(t);
  }

  const cellSize = 140;
  const cells = new Map();
  for (const t of data.trees) {
    const cx = Math.floor(t.x / cellSize), cz = Math.floor(t.z / cellSize);
    const key = `${cx},${cz}`;
    if (!cells.has(key)) cells.set(key, { list: [], sumX: 0, sumY: 0, sumZ: 0 });
    const c = cells.get(key);
    c.list.push(t);
    c.sumX += t.x; c.sumY += t.y; c.sumZ += t.z;
  }

  const dummy = new THREE.Object3D();
  const col = new THREE.Color();
  for (const cell of cells.values()) {
    const n = cell.list.length;
    const cx = cell.sumX / n, cy = cell.sumY / n, cz = cell.sumZ / n;
    let maxR = 20;
    const byKind = { cedar: [], larch: [], broad: [], birch: [] };
    for (const t of cell.list) {
      byKind[t.kind].push(t);
      const d = Math.hypot(t.x - cx, t.z - cz) + 12;
      if (d > maxR) maxR = d;
    }

    const nearGroup = new THREE.Group();
    const farGroup = new THREE.Group();
    for (const k of kinds) {
      const items = byKind[k];
      if (!items.length) continue;
      const bMat = k === 'birch' ? birchBarkMat : (k === 'broad' ? broadBarkMat : cedarBarkMat);
      const trunks = new THREE.InstancedMesh(trunkGeos[k], bMat, items.length);
      const crowns = new THREE.InstancedMesh(crownGeos[k], crownMats[k], items.length);
      const cards = new THREE.InstancedMesh(cardGeos[k], cardMats[k], items.length);
      items.forEach((t, i) => {
        forestPose(dummy, t, cx, cy, cz);
        trunks.setMatrixAt(i, dummy.matrix);
        crowns.setMatrixAt(i, dummy.matrix);
        cards.setMatrixAt(i, dummy.matrix);
        forestColor(col, t);
        crowns.setColorAt(i, col);
        cards.setColorAt(i, col);
      });
      trunks.instanceMatrix.needsUpdate = true;
      crowns.instanceMatrix.needsUpdate = true;
      cards.instanceMatrix.needsUpdate = true;
      if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
      if (cards.instanceColor) cards.instanceColor.needsUpdate = true;
      trunks.computeBoundingSphere();
      crowns.computeBoundingSphere();
      cards.computeBoundingSphere();
      trunks.castShadow = false;
      crowns.castShadow = false;
      cards.castShadow = false;
      nearGroup.add(trunks, crowns);
      farGroup.add(cards);
    }

    const mobileForest = (typeof matchMedia === 'function') && (matchMedia('(pointer: coarse)').matches || Math.min(innerWidth, innerHeight) < 500);
    const lod = makeForestLOD(cx, cy, cz, nearGroup, farGroup, maxR, mobileForest ? 75 : 100);
    group.add(lod);

    cullGroups.push({ obj: lod, cx, cy, cz, maxDist: 560 + maxR });
  }
  return data.trees.length;
}

// 產生 3 款低面數玄武岩／青苔巨石幾何（約 160 面，搭配 Poly Haven mossy_rock PBR 貼圖）
function makeBoulderGeo(seed) {
  const g = new THREE.IcosahedronGeometry(1, 2);
  const p = g.attributes.position;
  const n = makeNoise(seed);
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const d = 0.72 + fbm(n, x * 1.45 + 3.1, z * 1.45 + y * 1.15, 3) * 0.52;
    x *= d * 1.12;
    y *= d * (y < 0 ? 0.52 : 0.74); // 底部略平方便嵌入邊坡
    z *= d * 0.96;
    p.setXYZ(i, x, y, z);
  }
  g.computeVertexNormals();
  return g;
}

// 路旁草叢（兩張略微彎曲的交錯卡片）
function makeGrassTuftGeo() {
  const parts = [];
  for (let i = 0; i < 2; i++) {
    const p = new THREE.PlaneGeometry(0.95, 0.72, 1, 2);
    const pos = p.attributes.position;
    for (let v = 0; v < pos.count; v++) {
      const ty = (pos.getY(v) + 0.36) / 0.72;
      pos.setZ(v, ty * ty * (i === 0 ? 0.14 : -0.14));
    }
    p.translate(0, 0.31, 0);
    p.rotateY(i * Math.PI * 0.5 + 0.35);
    p.computeVertexNormals();
    parts.push(p);
  }
  return mergeTexturedGeos(parts);
}

// 路旁低矮灌木（3 張交錯葉簇卡）
function makeShrubGeo() {
  const parts = [];
  for (let i = 0; i < 3; i++) {
    const p = new THREE.PlaneGeometry(1.55, 1.15, 1, 1);
    const col = [];
    const tmp = new THREE.Color();
    for (let v = 0; v < 4; v++) {
      tmp.setScalar(p.attributes.position.getY(v) > 0 ? 1.0 : 0.68);
      col.push(tmp.r, tmp.g, tmp.b);
    }
    p.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    p.translate(0, 0.45, 0);
    p.rotateX((i === 2 ? 0.32 : -0.22));
    p.rotateY((i / 3) * Math.PI);
    p.computeVertexNormals();
    parts.push(p);
  }
  return mergeTexturedGeos(parts);
}

// ---------- 5. 分塊路旁設施（標線、排水溝、碎石路肩、波形護欄、石砌擋土牆、導標、反光箭頭牌、凸面鏡、苔石、草叢） ----------
function buildRoadsideChunks(group, data, cfg, hw, shoulder, cullGroups, track = null) {
  const { stations, mountainSide, sampleH } = data;
  const roadEdge = hw + shoulder;
  const chunkLen = 220;

  const whitePaint = roadPaintTexture('#f5f3ea', 101);
  const yellowPaint = roadPaintTexture('#f2bd20', 202);
  const paintOpts = { roughness: 0.72, metalness: 0.0, side: THREE.DoubleSide, polygonOffset: false };
  const lineMat = new THREE.MeshStandardMaterial({ ...paintOpts, map: whitePaint, emissive: 0x292927 });
  const dashMat = new THREE.MeshStandardMaterial({ ...paintOpts, map: yellowPaint, emissive: 0x382400 });

  // Poly Haven CC0 碎石路肩 PBR
  const grSet = pbrSet('gravel_road');
  grSet.map.wrapS = grSet.map.wrapT = THREE.RepeatWrapping;
  const gravelMat = new THREE.MeshStandardMaterial({
    map: grSet.map,
    normalMap: grSet.normalMap,
    roughnessMap: grSet.arm,
    color: cfg.dusk ? 0xc2b6aa : 0xd2ccc2,
    roughness: 1.0,
    metalness: 0.0,
    envMapIntensity: 0.3,
  });
  gravelMat.normalScale.set(1.0, 1.0);

  // Poly Haven CC0 混凝土排水側溝 PBR
  const cSet = pbrSet('concrete_floor_02');
  const gutterMat = new THREE.MeshStandardMaterial({
    map: cSet.map,
    normalMap: cSet.normalMap,
    roughnessMap: cSet.arm,
    color: cfg.dusk ? 0xaba29a : 0xbcb8b0,
    roughness: 0.96,
    metalness: 0.0,
    envMapIntensity: 0.25,
  });
  gutterMat.normalScale.set(0.85, 0.85);

  // Poly Haven CC0 日本石砌擋土牆 PBR（間知石擁壁）
  const swSet = pbrSet('japanese_stone_wall');
  const stoneWallMat = new THREE.MeshStandardMaterial({
    map: swSet.map,
    normalMap: swSet.normalMap,
    roughnessMap: swSet.arm,
    color: cfg.dusk ? 0xbeb4a8 : 0xd0cec6,
    roughness: 0.96,
    metalness: 0.0,
    envMapIntensity: 0.32,
  });
  stoneWallMat.normalScale.set(1.2, 1.2);

  // Poly Haven CC0 metal_plate_02 衍生波形護欄鋼材 PBR
  const gDiff = loadTex('tex/guardrail_metal_diff_512.webp', { srgb: true });
  const gNor = loadTex('tex/guardrail_metal_nor_gl_512.webp');
  const gArm = loadTex('tex/guardrail_metal_arm_512.webp');
  const railMat = new THREE.MeshStandardMaterial({
    map: gDiff,
    normalMap: gNor,
    roughnessMap: gArm,
    color: cfg.dusk ? 0xe0d6cc : 0xeef0ee,
    metalness: 0.26,
    roughness: 0.54,
    side: THREE.DoubleSide,
    envMapIntensity: cfg.dusk ? 0.55 : 0.65,
  });
  const postMat = new THREE.MeshStandardMaterial({
    map: gDiff,
    color: cfg.dusk ? 0xbfb8b0 : 0xcbd0d2,
    metalness: 0.42,
    roughness: 0.58,
  });
  const signBackMat = new THREE.MeshStandardMaterial({ color: 0x3b4046, metalness: 0.55, roughness: 0.55 });
  const delBodyMat = new THREE.MeshStandardMaterial({ color: 0xeaeae2, roughness: 0.56 });
  const delReflMat = new THREE.MeshStandardMaterial({ map: delineatorFaceTexture(), emissive: 0x4c1f03, emissiveIntensity: 0.45, roughness: 0.28, metalness: 0.1 });
  const chevTex = chevronTexture();
  const chevMat = new THREE.MeshStandardMaterial({ map: chevTex, emissiveMap: chevTex, emissive: 0xffffff, emissiveIntensity: 0.34, roughness: 0.42, metalness: 0.05, side: THREE.DoubleSide });
  const mirrorRimMat = new THREE.MeshStandardMaterial({ color: 0xd95a14, roughness: 0.42, metalness: 0.12 });
  const mirrorGlassMat = new THREE.MeshStandardMaterial({ color: 0xd8e4ee, metalness: 0.92, roughness: 0.08, envMapIntensity: 1.35 });

  // 苔石 / 草叢 / 灌木材質
  const rockSet = pbrSet('mossy_rock');
  const boulderMat = new THREE.MeshStandardMaterial({
    map: rockSet.map,
    normalMap: rockSet.normalMap,
    roughnessMap: rockSet.arm,
    color: cfg.dusk ? 0xc2b8aa : 0xd4d8cc,
    roughness: 0.98,
    metalness: 0.0,
    envMapIntensity: 0.32,
  });
  boulderMat.normalScale.set(1.2, 1.2);
  const boulderGeos = [makeBoulderGeo(11), makeBoulderGeo(27), makeBoulderGeo(53)];

  const grassMat = new THREE.MeshStandardMaterial({
    map: loadCutoutTex('tex/grass_tuft_512.webp'),
    alphaTest: 0.40,
    side: THREE.DoubleSide,
    roughness: 0.92,
    metalness: 0.0,
    color: cfg.dusk ? 0xc6b89e : 0xe4ead8,
    envMapIntensity: 0.28,
  });
  const grassGeo = makeGrassTuftGeo();

  const shrubMat = new THREE.MeshStandardMaterial({
    map: loadCutoutTex(cfg.species.birch > 0 ? 'tex/birch_leaf_512.webp' : 'tex/mountain/broad_foliage_512.webp'),
    vertexColors: true,
    alphaTest: 0.42,
    side: THREE.DoubleSide,
    roughness: 0.92,
    metalness: 0.0,
    color: cfg.dusk ? 0xbbb2a0 : 0xd8e2cc,
    envMapIntensity: 0.30,
  });
  const shrubGeo = makeShrubGeo();

  const postGeo = new THREE.CylinderGeometry(0.052, 0.056, 0.88, 6);
  const blockGeo = new THREE.BoxGeometry(0.11, 0.22, 0.08);
  const dashGeo = new THREE.PlaneGeometry(0.16, 3.4);
  dashGeo.rotateX(-Math.PI / 2);
  const delGeo = new THREE.CylinderGeometry(0.036, 0.042, 0.86, 6);
  const delHeadGeo = new THREE.CylinderGeometry(0.075, 0.075, 0.045, 12);
  delHeadGeo.rotateX(Math.PI / 2);
  const delFaceGeo = new THREE.CircleGeometry(0.064, 12);
  const chevGeo = new THREE.PlaneGeometry(0.86, 0.86);
  const chevBackGeo = new THREE.BoxGeometry(0.90, 0.90, 0.045);
  const chevPostGeo = new THREE.CylinderGeometry(0.038, 0.042, 1.56, 6);
  const mirrorPostGeo = new THREE.CylinderGeometry(0.048, 0.054, 3.05, 8);
  const mirrorRimGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.10, 16);
  mirrorRimGeo.rotateX(Math.PI / 2);
  const mirrorLensGeo = new THREE.SphereGeometry(0.31, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.36);
  mirrorLensGeo.rotateX(Math.PI / 2);

  const dummy = new THREE.Object3D();
  const trackLen = stations[stations.length - 1].s;
  const edgePaths = { '-1': mountainEdgePaintPath(stations, -1, hw - 0.10), '1': mountainEdgePaintPath(stations, 1, hw - 0.10) };
  const stationIndex = new Map(stations.map((st, i) => [st, i]));

  // 標線取實際道路分站插值的高度，彎道上細分，避免與路面穿插
  const roadAt = (sv) => {
    let lo = 0, hi = stations.length - 1;
    sv = clamp(sv, stations[0].s, trackLen);
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (stations[mid].s <= sv) lo = mid; else hi = mid;
    }
    const a = stations[lo], b = stations[hi];
    const t = clamp((sv - a.s) / ((b.s - a.s) || 1), 0, 1);
    let nx = a.nx + (b.nx - a.nx) * t, nz = a.nz + (b.nz - a.nz) * t;
    const nl = Math.hypot(nx, nz) || 1;
    nx /= nl; nz /= nl;
    return {
      s: sv, x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t,
      nx, nz, curv: a.curv + (b.curv - a.curv) * t, lo, hi, t,
    };
  };
  const buildPaint = (runs, mat, name) => {
    const pos = [], uv = [], idx = [];
    for (const run of runs) {
      const base = pos.length / 3;
      for (let i = 0; i < run.length; i++) {
        const q = run[i];
        pos.push(q.x - q.nx * q.w, q.y + 0.040, q.z - q.nz * q.w,
                 q.x + q.nx * q.w, q.y + 0.040, q.z + q.nz * q.w);
        uv.push(0, q.s * 0.45, 1, q.s * 0.45);
      }
      for (let i = 0; i < run.length - 1; i++) {
        const a = base + i * 2;
        addStripQuadIndices(idx, a, a + 1, a + 2, a + 3);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, mat);
    m.name = name;
    m.receiveShadow = true;
    m.renderOrder = 2;
    return m;
  };

  // 髮夾彎（含前後引道）畫實心黃色中心線，直路維持等距虛線
  const solidCenter = new Uint8Array(stations.length);
  for (let i = 0; i < stations.length; i++) {
    if (Math.abs(stations[i].curv) < 0.035) continue;
    for (let j = i; j >= 0 && stations[i].s - stations[j].s <= 8; j--) solidCenter[j] = 1;
    for (let j = i + 1; j < stations.length && stations[j].s - stations[i].s <= 8; j++) solidCenter[j] = 1;
  }
  const isSolid = (sv) => solidCenter[roadAt(sv).lo] === 1;

  const makeChunkStrip = (slice, l0, l1, yOff, mat, uTile = 1.0, vScale = 0.5) => {
    const pos = [], uv = [], idx = [];
    for (let i = 0; i < slice.length; i++) {
      const st = slice[i];
      pos.push(
        st.x + st.nx * l0, st.y + yOff, st.z + st.nz * l0,
        st.x + st.nx * l1, st.y + yOff, st.z + st.nz * l1,
      );
      uv.push(0, st.s * vScale, uTile, st.s * vScale);
    }
    for (let i = 0; i < slice.length - 1; i++) {
      const a = i * 2;
      addStripQuadIndices(idx, a, a + 1, a + 2, a + 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, mat);
    m.receiveShadow = true;
    m.castShadow = false;
    return m;
  };

  // 真實 3D 波形鋼板護欄（W-beam 斷面：朝路面側呈現波浪凹槽與上下折邊）
  const makeWBeamRail = (slice, lat, centerY, sideSign) => {
    // profile: [朝向路外的偏移, 相對中心高度, v]
    const dir = -sideSign; // 指向路面中心
    const prof = [
      [0.00, -0.160, 0.96],
      [0.042, -0.105, 0.76],
      [0.00, 0.000, 0.50],
      [0.042, 0.105, 0.24],
      [0.00, 0.160, 0.04],
    ];
    const pCnt = prof.length;
    const pos = [], uv = [], idx = [];
    for (let i = 0; i < slice.length; i++) {
      const st = slice[i];
      for (let k = 0; k < pCnt; k++) {
        const [off, oy, v] = prof[k];
        const l = lat + dir * off;
        pos.push(st.x + st.nx * l, st.y + centerY + oy, st.z + st.nz * l);
        uv.push(st.s * 0.28, v);
      }
    }
    for (let i = 0; i < slice.length - 1; i++) {
      for (let k = 0; k < pCnt - 1; k++) {
        const a = i * pCnt + k;
        const b = a + 1;
        const c = a + pCnt;
        const d = c + 1;
        if (sideSign > 0) idx.push(a, b, c, b, d, c);
        else idx.push(a, c, b, b, c, d);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, railMat);
    m.receiveShadow = true;
    m.castShadow = false;
    return m;
  };

  // 日本山道常見石砌擋土牆（間知石擁壁），僅建在陡峭山壁側
  const makeStoneRetainingWalls = (slice, sideSign) => {
    const objs = [];
    const baseLat = sideSign * (roadEdge + 1.05);
    let seg = [];
    const flush = () => {
      if (seg.length < 2) { seg = []; return; }
      const hWallMax = 2.45;
      const batter = 0.54 * sideSign; // 牆頂略向山坡後傾
      const heights = seg.map((st, i) => {
        const edgeFade = Math.min(1, i / 1.5, (seg.length - 1 - i) / 1.5);
        const hx = st.x + st.nx * (baseLat + batter + 0.5 * sideSign);
        const hz = st.z + st.nz * (baseLat + batter + 0.5 * sideSign);
        const bankH = Math.max(0, sampleH(hx, hz) - st.y);
        return Math.min(hWallMax, bankH * 0.88 + 0.45) * Math.max(0.25, edgeFade);
      });
      const pos = [], uv = [], idx = [];
      for (let i = 0; i < seg.length; i++) {
        const st = seg[i];
        const hwI = heights[i];
        const bx = st.x + st.nx * baseLat, bz = st.z + st.nz * baseLat;
        const tx = st.x + st.nx * (baseLat + batter), tz = st.z + st.nz * (baseLat + batter);
        pos.push(bx, st.y - 0.20, bz, tx, st.y + hwI, tz);
        uv.push(st.s * 0.34, 0, st.s * 0.34, hwI * 0.36);
      }
      for (let i = 0; i < seg.length - 1; i++) {
        const a = i * 2;
        if (sideSign > 0) idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        else idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx);
      g.computeVertexNormals();
      g.computeBoundingSphere();
      const m = new THREE.Mesh(g, stoneWallMat);
      m.receiveShadow = true;
      objs.push(m);
      // 頂部混凝土壓頂帽樑
      const cPos = [], cUv = [], cIdx = [];
      for (let i = 0; i < seg.length; i++) {
        const st = seg[i];
        const lx = st.x + st.nx * (baseLat + batter - 0.10 * sideSign);
        const lz = st.z + st.nz * (baseLat + batter - 0.10 * sideSign);
        const rx = st.x + st.nx * (baseLat + batter + 0.52 * sideSign);
        const rz = st.z + st.nz * (baseLat + batter + 0.52 * sideSign);
        cPos.push(lx, st.y + heights[i] + 0.02, lz, rx, st.y + heights[i] + 0.02, rz);
        cUv.push(0, st.s * 0.35, 0.35, st.s * 0.35);
      }
      for (let i = 0; i < seg.length - 1; i++) {
        const a = i * 2;
        addStripQuadIndices(cIdx, a, a + 1, a + 2, a + 3);
      }
      const cg = new THREE.BufferGeometry();
      cg.setAttribute('position', new THREE.Float32BufferAttribute(cPos, 3));
      cg.setAttribute('uv', new THREE.Float32BufferAttribute(cUv, 2));
      cg.setIndex(cIdx);
      cg.computeVertexNormals();
      cg.computeBoundingSphere();
      const cm = new THREE.Mesh(cg, gutterMat);
      cm.receiveShadow = true;
      objs.push(cm);
      seg = [];
    };

    for (let i = 0; i < slice.length; i++) {
      const st = slice[i];
      const ex = st.x + st.nx * sideSign * (roadEdge + 0.25);
      const ez = st.z + st.nz * sideSign * (roadEdge + 0.25);
      const ms = mountainSide(ex, ez, { s: st.s, dist: roadEdge + 0.25 });
      const hxW = st.x + st.nx * (baseLat + 0.8 * sideSign);
      const hzW = st.z + st.nz * (baseLat + 0.8 * sideSign);
      if (ms > 0.48 && sampleH(hxW, hzW) > st.y + 1.15) seg.push(st);
      else flush();
    }
    flush();
    return objs;
  };

  let startIdx = 0;
  let lastDashS = -10, lastPostS = -10, lastDelS = -10, lastChevS = -20, lastMirrorS = -40;
  let lastRockS = -10, lastGrassS = -5, lastShrubS = -12;
  const rnd = seededRandom(cfg.seed + 909);

  while (startIdx < stations.length - 1) {
    const sStart = stations[startIdx].s;
    let endIdx = startIdx + 1;
    while (endIdx < stations.length - 1 && stations[endIdx].s - sStart < chunkLen) endIdx++;
    const slice = stations.slice(startIdx, endIdx + 1);

    const cg = new THREE.Group();
    const nearDetailGroup = new THREE.Group();
    const midDetailGroup = new THREE.Group();

    const postItems = [];
    const dashItems = [];
    const delItems = [];
    const chevItems = [];
    const mirrorItems = [];
    const boulderItems = [[], [], []];
    const grassItems = [];
    const shrubItems = [];

    for (const s of [-1, 1]) {
      // 白色邊線：髮夾彎內側沿去折返的平滑路緣連續繪製
      const ep = edgePaths[s];
      const edgeRun = slice.map((st) => ({ ...ep[stationIndex.get(st)], w: 0.085 }));
      cg.add(buildPaint([edgeRun], lineMat, 'mountain-edge-line'));
      // 混凝土排水側溝蓋板
      const gl0 = s * (hw + 0.04), gl1 = s * (hw + 0.38);
      cg.add(makeChunkStrip(slice, Math.min(gl0, gl1), Math.max(gl0, gl1), 0.017, gutterMat, 0.25, 0.45));
      // 真實碎石路肩
      const l0 = s * (hw + 0.38), l1 = s * (hw + shoulder + 0.85);
      cg.add(makeChunkStrip(slice, Math.min(l0, l1), Math.max(l0, l1), 0.012, gravelMat, 0.55, 0.55));
      // 波形鋼板護欄（離路面稍近一點，搭配立柱與墊塊）
      const lat = s * (hw + shoulder + 0.52);
      // 護欄改由 buildContinuousGuardrails 沿整條路緣連續建立
      // 山壁側石砌擋土牆
      // 舊的分段石砌擋土牆已併入 mountainPass 的連續路側帶，不再另外生成（避免分段端點與斷差）
    }

    for (let i = 0; i < slice.length; i++) {
      const st = slice[i];
      if (st.s - lastDashS >= 8.0 && st.s < trackLen - 4) {
        dashItems.push(st);
        lastDashS = st.s;
      }
      if (false && st.s - lastPostS >= 3.8) {
        for (const s of [-1, 1]) postItems.push({ st, lat: s * (hw + shoulder + 0.56), s });
        lastPostS = st.s;
      }
      if (st.s - lastDelS >= 16.0) {
        for (const s of [-1, 1]) delItems.push({ st, lat: s * (hw + shoulder + 0.34), s });
        lastDelS = st.s;
      }
      if (Math.abs(st.curv) > 0.046 && st.s - lastChevS >= 14.0) {
        const outsideSide = st.curv > 0 ? -1 : 1;
        chevItems.push({ st, lat: outsideSide * (hw + shoulder + 0.96), dirSign: st.curv > 0 ? 1 : -1 });
        lastChevS = st.s;
      }
      if (Math.abs(st.curv) > 0.068 && st.s - lastMirrorS >= 52.0) {
        const outsideSide = st.curv > 0 ? -1 : 1;
        mirrorItems.push({ st, lat: outsideSide * (hw + shoulder + 1.05) });
        lastMirrorS = st.s;
      }
      // 稀疏苔石（山坡側與護欄外緣）
      if (st.s - lastRockS >= 16.0) {
        const side = rnd() < 0.5 ? -1 : 1;
        const off = roadEdge + 1.4 + rnd() * 3.8;
        const rx = st.x + st.nx * side * off;
        const rz = st.z + st.nz * side * off;
        const ry = sampleH(rx, rz);
        if (Math.abs(ry - st.y) < 4.2) {
          const idxB = Math.floor(rnd() * 3);
          const bs = 0.48 + rnd() * 0.82;
          const bsy = 0.42 + rnd() * 0.50;
          boulderItems[idxB].push({ x: rx, y: ry - bs * 0.34, z: rz, s: bs, sy: bsy, rot: rnd() * Math.PI * 2 });
        }
        lastRockS = st.s + rnd() * 6;
      }
      // 近景路肩草叢（僅距離 115m 內顯示，極省效能）
      if (st.s - lastGrassS >= 3.2) {
        for (const s of [-1, 1]) {
          if (rnd() < 0.32) continue;
          const off = roadEdge + 0.35 + rnd() * 1.4;
          const gx = st.x + st.nx * s * off;
          const gz = st.z + st.nz * s * off;
          const gy = st.y + (off - roadEdge) * 0.05 - 0.02;
          grassItems.push({ x: gx, y: gy, z: gz, s: 0.82 + rnd() * 0.72, rot: rnd() * Math.PI * 2 });
        }
        lastGrassS = st.s;
      }
      // 稀疏路旁低矮灌木
      if (st.s - lastShrubS >= 14.0) {
        const side = rnd() < 0.5 ? -1 : 1;
        const off = roadEdge + 1.6 + rnd() * 2.8;
        const bx = st.x + st.nx * side * off;
        const bz = st.z + st.nz * side * off;
        const by = sampleH(bx, bz);
        if (Math.abs(by - st.y) < 3.6) {
          shrubItems.push({ x: bx, y: by - 0.08, z: bz, s: 0.72 + rnd() * 0.62, rot: rnd() * Math.PI * 2 });
        }
        lastShrubS = st.s + rnd() * 4;
      }
    }

    // 髮夾彎內側的路旁物件可能落在另一段道路上：整條道路都必須檢查
    if (track) {
      const outside = (x, z, radius) => track.nearest(x, z).dist >= roadEdge + radius;
      const cleanProps = (list, radius) => {
        const kept = [];
        for (const item of list) {
          if (outside(item.x, item.z, radius(item))) { kept.push(item); continue; }
          const ox = item.x, oz = item.z;
          let saved = false;
          for (let k = 0; k < 6; k++) {
            const n = track.nearest(item.x, item.z);
            const q = track.pointAtS(n.s);
            let dx = item.x - q.x, dz = item.z - q.z;
            const d = Math.hypot(dx, dz);
            if (d < 1e-4) { dx = -q.tz; dz = q.tx; } else { dx /= d; dz /= d; }
            const move = Math.max(0.2, roadEdge + radius(item) - n.dist + 0.15);
            item.x += dx * move; item.z += dz * move;
            if (Math.hypot(item.x - ox, item.z - oz) > 8) break;
            if (outside(item.x, item.z, radius(item))) { saved = true; break; }
          }
          if (saved) { item.y += sampleH(item.x, item.z) - sampleH(ox, oz); kept.push(item); }
        }
        list.length = 0;
        list.push(...kept);
      };
      const cleanSigns = (list) => {
        const kept = [];
        for (const item of list) {
          const st = item.st, side = Math.sign(item.lat) || 1;
          for (let k = 0; k <= 4; k++) {
            const x = st.x + st.nx * item.lat, z = st.z + st.nz * item.lat;
            if (outside(x, z, 0.65)) { kept.push(item); break; }
            item.lat += side * 0.7;
          }
        }
        list.length = 0;
        list.push(...kept);
      };
      for (const list of boulderItems) cleanProps(list, (b) => 1.6 * b.s + 0.1);
      cleanProps(grassItems, (b) => 0.75 * b.s + 0.1);
      cleanProps(shrubItems, (b) => 1.05 * b.s + 0.1);
      cleanSigns(chevItems);
      cleanSigns(mirrorItems);
      for (const [list, radius] of [[delItems, 0.06]]) {
        const kept = list.filter(({ st, lat }) => outside(st.x + st.nx * lat, st.z + st.nz * lat, radius));
        list.length = 0;
        list.push(...kept);
      }
    }

    {
      const a0 = slice[0].s, b0 = slice[slice.length - 1].s;
      const runs = [];
      let run = [];
      const flushCenter = () => { if (run.length > 1) runs.push(run); run = []; };
      // 固定 7 m 週期；在分段及實線／虛線交界加密取樣
      const cuts = new Set([a0, b0]);
      for (let sv = Math.ceil(a0); sv < b0; sv += 1) cuts.add(sv);
      for (let cyc = Math.floor((a0 - 3.6) / 7); cyc * 7 <= b0 + 3.6; cyc++) {
        for (const v of [cyc * 7, cyc * 7 + 3.6]) if (v > a0 && v < b0) cuts.add(v);
      }
      for (const st of slice) cuts.add(st.s);
      const sorted = [...cuts].sort((a, b) => a - b);
      let prevPainted = false;
      for (let i = 0; i < sorted.length - 1; i++) {
        const a = sorted[i], b = sorted[i + 1];
        if (b - a < 1e-5) continue;
        const mid = (a + b) * 0.5;
        const painted = isSolid(mid) || (mid % 7) < 3.6;
        if (painted) {
          if (!prevPainted || !run.length) { const q = roadAt(a); run.push({ ...q, w: 0.09 }); }
          const q = roadAt(b); run.push({ ...q, w: 0.09 });
        } else flushCenter();
        prevPainted = painted;
      }
      flushCenter();
      if (runs.length) cg.add(buildPaint(runs, dashMat, 'mountain-center-line'));
    }
    if (postItems.length) {
      const posts = new THREE.InstancedMesh(postGeo, postMat, postItems.length);
      const blocks = new THREE.InstancedMesh(blockGeo, signBackMat, postItems.length);
      postItems.forEach(({ st, lat, s }, i) => {
        const px = st.x + st.nx * lat, pz = st.z + st.nz * lat;
        dummy.position.set(px, st.y + 0.42, pz);
        dummy.rotation.set(0, st.heading, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        posts.setMatrixAt(i, dummy.matrix);
        // 護欄偏移墊塊
        dummy.position.set(st.x + st.nx * (lat - s * 0.06), st.y + 0.58, st.z + st.nz * (lat - s * 0.06));
        dummy.updateMatrix();
        blocks.setMatrixAt(i, dummy.matrix);
      });
      posts.computeBoundingSphere();
      blocks.computeBoundingSphere();
      cg.add(posts, blocks);
    }
    if (delItems.length) {
      const dMesh = new THREE.InstancedMesh(delGeo, delBodyMat, delItems.length);
      const hMesh = new THREE.InstancedMesh(delHeadGeo, signBackMat, delItems.length);
      const rMesh = new THREE.InstancedMesh(delFaceGeo, delReflMat, delItems.length);
      delItems.forEach(({ st, lat }, i) => {
        const px = st.x + st.nx * lat, pz = st.z + st.nz * lat;
        dummy.position.set(px, st.y + 0.43, pz);
        dummy.rotation.set(0, st.heading + Math.PI, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        dMesh.setMatrixAt(i, dummy.matrix);
        dummy.position.set(px, st.y + 0.80, pz);
        dummy.updateMatrix();
        hMesh.setMatrixAt(i, dummy.matrix);
        dummy.position.set(px - st.tx * 0.026, st.y + 0.80, pz - st.tz * 0.026);
        dummy.updateMatrix();
        rMesh.setMatrixAt(i, dummy.matrix);
      });
      dMesh.computeBoundingSphere();
      hMesh.computeBoundingSphere();
      rMesh.computeBoundingSphere();
      cg.add(dMesh, hMesh, rMesh);
    }
    if (chevItems.length) {
      const cPosts = new THREE.InstancedMesh(chevPostGeo, postMat, chevItems.length);
      const cBacks = new THREE.InstancedMesh(chevBackGeo, signBackMat, chevItems.length);
      const cSigns = new THREE.InstancedMesh(chevGeo, chevMat, chevItems.length);
      chevItems.forEach(({ st, lat, dirSign }, i) => {
        const px = st.x + st.nx * lat, pz = st.z + st.nz * lat;
        dummy.position.set(px, st.y + 0.78, pz);
        dummy.rotation.set(0, st.heading + Math.PI, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        cPosts.setMatrixAt(i, dummy.matrix);
        dummy.position.set(px, st.y + 1.42, pz);
        dummy.updateMatrix();
        cBacks.setMatrixAt(i, dummy.matrix);
        dummy.position.set(px - st.tx * 0.036, st.y + 1.42, pz - st.tz * 0.036);
        dummy.scale.set(dirSign, 1, 1);
        dummy.updateMatrix();
        cSigns.setMatrixAt(i, dummy.matrix);
      });
      cPosts.computeBoundingSphere();
      cBacks.computeBoundingSphere();
      cSigns.computeBoundingSphere();
      cg.add(cPosts, cBacks, cSigns);
    }
    if (mirrorItems.length) {
      const mPosts = new THREE.InstancedMesh(mirrorPostGeo, postMat, mirrorItems.length);
      const mRims = new THREE.InstancedMesh(mirrorRimGeo, mirrorRimMat, mirrorItems.length);
      const mLens = new THREE.InstancedMesh(mirrorLensGeo, mirrorGlassMat, mirrorItems.length);
      mirrorItems.forEach(({ st, lat }, i) => {
        const px = st.x + st.nx * lat, pz = st.z + st.nz * lat;
        dummy.position.set(px, st.y + 1.52, pz);
        dummy.rotation.set(0, st.heading + Math.PI, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        mPosts.setMatrixAt(i, dummy.matrix);
        dummy.position.set(px - st.tx * 0.04, st.y + 2.86, pz - st.tz * 0.04);
        dummy.updateMatrix();
        mRims.setMatrixAt(i, dummy.matrix);
        dummy.position.set(px - st.tx * 0.06, st.y + 2.86, pz - st.tz * 0.06);
        dummy.scale.set(1, 1, 0.35);
        dummy.updateMatrix();
        mLens.setMatrixAt(i, dummy.matrix);
      });
      mPosts.computeBoundingSphere();
      mRims.computeBoundingSphere();
      mLens.computeBoundingSphere();
      cg.add(mPosts, mRims, mLens);
    }
    for (let bi = 0; bi < 3; bi++) {
      const list = boulderItems[bi];
      if (!list.length) continue;
      const bm = new THREE.InstancedMesh(boulderGeos[bi], boulderMat, list.length);
      list.forEach((b, i) => {
        dummy.position.set(b.x, b.y, b.z);
        dummy.rotation.set(0, b.rot, 0);
        dummy.scale.set(b.s, b.sy, b.s);
        dummy.updateMatrix();
        bm.setMatrixAt(i, dummy.matrix);
      });
      bm.computeBoundingSphere();
      midDetailGroup.add(bm);
    }
    if (shrubItems.length) {
      const sm = new THREE.InstancedMesh(shrubGeo, shrubMat, shrubItems.length);
      shrubItems.forEach((b, i) => {
        dummy.position.set(b.x, b.y, b.z);
        dummy.rotation.set(0, b.rot, 0);
        dummy.scale.set(b.s, b.s * 0.88, b.s);
        dummy.updateMatrix();
        sm.setMatrixAt(i, dummy.matrix);
      });
      sm.computeBoundingSphere();
      midDetailGroup.add(sm);
    }
    if (grassItems.length) {
      const gm = new THREE.InstancedMesh(grassGeo, grassMat, grassItems.length);
      grassItems.forEach((g, i) => {
        dummy.position.set(g.x, g.y, g.z);
        dummy.rotation.set(0, g.rot, 0);
        dummy.scale.set(g.s, g.s, g.s);
        dummy.updateMatrix();
        gm.setMatrixAt(i, dummy.matrix);
      });
      gm.computeBoundingSphere();
      nearDetailGroup.add(gm);
    }

    if (track) {
      // 剪掉髮夾彎內側跨越另一段道路或路肩的護欄與舊擋土牆
      const raised = new Set([stoneWallMat, gutterMat]);
      const weights = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [0.5, 0.5, 0], [0.5, 0, 0.5], [0, 0.5, 0.5], [1 / 3, 1 / 3, 1 / 3]];
      for (const obj of cg.children) {
        if (!obj.isMesh || obj.isInstancedMesh || !raised.has(obj.material) || !obj.geometry.index) continue;
        const g = obj.geometry, pos = g.attributes.position, ix = g.index;
        const kept = [];
        const cache = new Map();
        for (let i = 0; i < ix.count; i += 3) {
          const ids = [ix.getX(i), ix.getX(i + 1), ix.getX(i + 2)];
          let ok = true;
          for (let w = 0; w < weights.length; w++) {
            const [u, v, t] = weights[w];
            let info = w < 3 ? cache.get(ids[w]) : null;
            if (!info) {
              const x = pos.getX(ids[0]) * u + pos.getX(ids[1]) * v + pos.getX(ids[2]) * t;
              const y = pos.getY(ids[0]) * u + pos.getY(ids[1]) * v + pos.getY(ids[2]) * t;
              const z = pos.getZ(ids[0]) * u + pos.getZ(ids[1]) * v + pos.getZ(ids[2]) * t;
              const n = track.nearest(x, z);
              const ry = track.hasElevation ? track.heightAtS(n.s) : 0;
              info = n.dist >= roadEdge - 0.02 || y <= ry + 0.12;
              if (w < 3) cache.set(ids[w], info);
            }
            if (!info) { ok = false; break; }
          }
          if (ok) kept.push(ids[0], ids[1], ids[2]);
        }
        if (kept.length !== ix.count) g.setIndex(kept);
      }
    }

    const mid = slice[Math.floor(slice.length / 2)];
    let maxR = 20;
    for (const st of slice) {
      const d = Math.hypot(st.x - mid.x, st.y - mid.y, st.z - mid.z);
      if (d > maxR) maxR = d;
    }
    group.add(cg);
    cullGroups.push({ obj: cg, cx: mid.x, cy: mid.y, cz: mid.z, maxDist: 560 + maxR });
    if (midDetailGroup.children.length) {
      group.add(midDetailGroup);
      cullGroups.push({ obj: midDetailGroup, cx: mid.x, cy: mid.y, cz: mid.z, maxDist: 200 + maxR });
    }
    if (nearDetailGroup.children.length) {
      group.add(nearDetailGroup);
      cullGroups.push({ obj: nearDetailGroup, cx: mid.x, cy: mid.y, cz: mid.z, maxDist: 125 + maxR });
    }
    startIdx = endIdx;
  }
}

// ---------- 6. 跟隨鏡頭的天空圓頂與三層遠山剪影 ----------
function buildAtmosphere(group, env, cfg) {
  const atmoGroup = new THREE.Group();
  const skyCanvas = makeSkyCanvas(cfg, 512, 256);
  const skyTex = new THREE.CanvasTexture(skyCanvas);
  skyTex.colorSpace = THREE.SRGBColorSpace;

  const domeGeo = new THREE.SphereGeometry(1650, 32, 18);
  const domeMat = new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, depthWrite: false, fog: false });
  const dome = new THREE.Mesh(domeGeo, domeMat);
  dome.renderOrder = -20;
  dome.frustumCulled = false;
  atmoGroup.add(dome);

  const noise = makeNoise(cfg.seed + 300);
  const fogC = new THREE.Color(cfg.fogColor);
  const sunLen = Math.hypot(cfg.sunDir[0], cfg.sunDir[2]) || 1;
  const sunX = cfg.sunDir[0] / sunLen, sunZ = cfg.sunDir[2] / sunLen;

  cfg.ridgeLayers.forEach((layer, li) => {
    const seg = 320;
    const pos = [], col = [], idx = [];
    const baseTint = new THREE.Color(layer.tint).lerp(fogC, layer.fade);
    const rimTint = new THREE.Color(layer.rim).lerp(fogC, layer.fade * 0.65);
    const valleyTint = baseTint.clone().lerp(fogC, 0.35).multiplyScalar(0.72);
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const n1 = fbm(noise, ca * layer.freq + 5 + li * 3.1, sa * layer.freq + 5 + li * 1.7, 4);
      const n2 = Math.pow(fbm(noise, ca * layer.freq * 2.1 + 11, sa * layer.freq * 2.1 + 9, 3), 1.4);
      const h = layer.base + (n1 * 0.72 + n2 * 0.45) * layer.amp;
      const sunFace = Math.max(0, ca * sunX + sa * sunZ);
      const ridgeLight = fbm(noise, ca * layer.freq * 3.2 + 21 + li * 2.3, sa * layer.freq * 3.2 + 13, 3);
      const topC = baseTint.clone().lerp(rimTint, clamp(sunFace * 0.35 + ridgeLight * 0.55, 0, 0.85));
      const jitter = li === 0 && i < seg ? (Math.sin(i * 12.9898 + cfg.seed) * 43758.5453 % 1) * 3.0 : 0;
      const baseY = -35;
      const rows = [
        [-280, 0.95], [baseY, 0.88],
        [baseY + (h - baseY) * 0.28, 0.62],
        [baseY + (h - baseY) * 0.62, 0.25],
        [baseY + (h - baseY) * 0.86, 0.08],
        [h + Math.abs(jitter), 0.0],
      ];
      for (const [yy, haze] of rows) {
        pos.push(ca * layer.r, yy, sa * layer.r);
        const c = topC.clone().multiplyScalar(0.90 + ridgeLight * 0.16).lerp(fogC, haze);
        col.push(c.r, c.g, c.b);
      }
    }
    for (let i = 0; i < seg; i++) {
      for (let j = 0; j < 5; j++) {
        const a = i * 6 + j, b = a + 6;
        idx.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    const ridgeMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: false });
    if (li === 0) {
      // 最近一層遠山：加入林冠起伏的細碎輪廓與深淺，遠看像覆滿森林的山坡，而不是平滑色塊
      ridgeMat.onBeforeCompile = (sh) => {
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vRidgePos;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRidgePos = position;');
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', `#include <common>
varying vec3 vRidgePos;
float _rh(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float _rn(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(_rh(i), _rh(i + vec2(1.0, 0.0)), f.x), mix(_rh(i + vec2(0.0, 1.0)), _rh(i + vec2(1.0, 1.0)), f.x), f.y);
}`)
          .replace('#include <color_fragment>', `#include <color_fragment>
{
  float ang = atan(vRidgePos.z, vRidgePos.x);
  float canopy = _rn(vec2(ang * 900.0, vRidgePos.y * 0.09)) * 0.55 + _rn(vec2(ang * 260.0, vRidgePos.y * 0.03)) * 0.45;
  float band = _rn(vec2(ang * 40.0, vRidgePos.y * 0.012));
  diffuseColor.rgb *= 0.80 + canopy * 0.30 + (band - 0.5) * 0.16;
}`);
      };
      ridgeMat.customProgramCacheKey = () => 'mountainRidgeForest';
    }
    const m = new THREE.Mesh(g, ridgeMat);
    m.renderOrder = -15 + li;
    m.frustumCulled = false;
    atmoGroup.add(m);
  });

  group.add(atmoGroup);

  const updateAtmosphere = (camPos) => {
    atmoGroup.position.set(camPos.x, camPos.y - 25, camPos.z);
  };
  return updateAtmosphere;
}


// ---------- 4b. 茂密林緣：道路兩側山坡與谷坡補上成片杉木林（實體樹冠，依距離排序；手機較疏） ----------
function buildForestEdgeFill(group, data, cullGroups, cfg, track) {
  const mobile = (typeof matchMedia === 'function') && (matchMedia('(pointer: coarse)').matches || Math.min(innerWidth, innerHeight) < 500);
  const { x0, x1, z0, z1, sampleH, sampleDist, sampleRoadY, roadEdge, trees } = data;
  const rnd = seededRandom(cfg.seed + 8080);
  const spacing = cfg.seed === 1201 ? (mobile ? 7.2 : 5.2) : (mobile ? 8.2 : 6.0);
  const hash = new Map();
  const key = (x, z) => Math.floor(x / 8) + ',' + Math.floor(z / 8);
  const add = (t) => { const k = key(t.x, t.z); if (!hash.has(k)) hash.set(k, []); hash.get(k).push(t); };
  for (const t of trees) add(t);
  const near = (x, z, d) => {
    const cx = Math.floor(x / 8), cz = Math.floor(z / 8);
    for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) {
      const l = hash.get((cx + i) + ',' + (cz + j));
      if (l) for (const t of l) if (Math.hypot(t.x - x, t.z - z) < d) return true;
    }
    return false;
  };
  const fill = [];
  const lake = cfg.lake;
  for (let x = x0; x < x1; x += spacing) {
    for (let z = z0; z < z1; z += spacing) {
      const jitterX = rnd() - 0.5, jitterZ = rnd() - 0.5;
      const px = x + jitterX * spacing * 1.35 + Math.sin(z * 0.045 + x * 0.018) * spacing * 0.32;
      const pz = z + jitterZ * spacing * 1.35 + Math.cos(x * 0.041 - z * 0.021) * spacing * 0.32;
      const d = sampleDist(px, pz);
      if (d < roadEdge + 10 || d > roadEdge + (mobile ? 85 : 125)) continue;
      if (lake && Math.hypot(px - lake.x, pz - lake.z) < lake.r * 1.3) continue;
      let py = sampleH(px, pz);
      // 護坡上方改種在牆頂後側，避免樹幹插進牆面
      const roadY = sampleRoadY(px, pz);
      if (py > roadY + 1.5 && d < roadEdge + 14.5) continue;
      const clump = fbm(data.noise2, px * 0.018 + 7, pz * 0.018 + 3, 3);
      if (clump < (cfg.seed === 1201 ? 0.22 : 0.34)) continue;
      if (near(px, pz, spacing * (clump > 0.46 ? 0.64 : 0.80))) continue;
      const sc = 0.95 + rnd() * 0.6;
      const r = rnd(); const sp = cfg.species;
      let kind = 'cedar';
      if (r < sp.cedar) kind = 'cedar';
      else if (r < sp.cedar + sp.larch) kind = 'larch';
      else if (r < sp.cedar + sp.larch + sp.birch) kind = 'birch';
      else kind = 'broad';
      const shade = clamp(0.58 + rnd() * 0.30, 0.48, 0.92);
      if (py > roadY + 1.5 && d < roadEdge + 22) py = Math.max(py, roadY + 7.0);
      const t = { x: px, y: py - 0.4, z: pz, s: sc, sy: sc * (1.0 + rnd() * 0.3), rot: rnd() * Math.PI * 2, kind, shade };
      fill.push(t);
      add(t);
    }
  }
  const kinds = ['cedar', 'larch', 'broad', 'birch'];
  const crownTex = Object.fromEntries(kinds.map((k) => [k, forestTexture(k, false)]));
  const cardTex = Object.fromEntries(kinds.map((k) => [k, forestTexture(k, true)]));
  const geos = Object.fromEntries(kinds.map((k) => [k, realisticCrownGeo(k)]));
  const farGeos = Object.fromEntries(kinds.map((k) => [k, crossedCardGeo(k)]));
  const mats = Object.fromEntries(kinds.map((k) => [k, new THREE.MeshStandardMaterial({
    map: crownTex[k], vertexColors: true, alphaTest: 0.42, side: THREE.DoubleSide, roughness: 0.95, metalness: 0,
    color: cfg.dusk ? 0x9a9086 : 0xa4ae96,
  })]));
  const farMats = Object.fromEntries(kinds.map((k) => [k, new THREE.MeshBasicMaterial({
    map: cardTex[k], alphaTest: 0.42, side: THREE.DoubleSide,
    color: cfg.dusk ? 0x9a9086 : 0xc4cfb9,
  })]));
  const trunkGeoShared = new THREE.CylinderGeometry(0.08, 0.28, 5.5, 5, 1, true);
  trunkGeoShared.translate(0, 2.75, 0);
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x3c3227, roughness: 1 });
  for (const k of kinds) {
    applyForestMaterial(mats[k], 'near');
    applyForestMaterial(farMats[k], 'far');
  }
  const cell = 160;
  const cells = new Map();
  const cellOf = (t) => {
    const k = Math.floor(t.x / cell) + ',' + Math.floor(t.z / cell);
    if (!cells.has(k)) cells.set(k, { trees: [], shrubs: [] });
    return cells.get(k);
  };
  for (const t of fill) cellOf(t).trees.push(t);

  // 林緣下層灌木：藏住樹木根部與地形接縫，全部留在護欄外側
  const shrubStep = mobile ? 5.0 : 3.0;
  let nextShrub = 0;
  for (const st of data.stations) {
    if (st.s < nextShrub) continue;
    const shrubPatch = data.noise2(st.s * 0.045 + 13.7, cfg.seed * 0.01);
    nextShrub = st.s + shrubStep * (0.55 + rnd() * 0.5 + clamp((0.5 - shrubPatch) * 1.2, -0.25, 0.55));
    for (const side of [-1, 1]) {
      const sidePatch = data.noise2(st.s * 0.06 + side * 17.3, cfg.seed * 0.02 + 4.2);
      if (rnd() < (sidePatch < 0.38 ? 0.36 : sidePatch > 0.56 ? 0.06 : 0.16)) continue;
      const sc = 1.1 + rnd() * 1.25;
      let off = 4.0 + rnd() * 5.5;
      const spread = (rnd() - 0.5) * shrubStep * 1.25;
      let x = st.x + st.nx * side * (roadEdge + off) + st.tx * spread;
      let z = st.z + st.nz * side * (roadEdge + off) + st.tz * spread;
      const ms = data.mountainSide(x, z, { s: st.s, dist: roadEdge + off });
      let y = sampleH(x, z);
      if (ms > 0.12) {
        off = 12.0 + rnd() * 3.0;
        x = st.x + st.nx * side * (roadEdge + off);
        z = st.z + st.nz * side * (roadEdge + off);
        y = Math.max(sampleH(x, z), st.y + 7.5 + rnd() * 1.5);
      } else if (ms < -0.12) {
        const bank = cfg.drop * 1.35 * smoothstep(0.4, 4.0, off) + cfg.drop * 1.25 * smoothstep(4.0, 15.0, off);
        const blend = smoothstep(5.5, 26.0, off);
        y = (st.y - 0.04 - bank) * (1 - blend) + y * blend;
      }
      const n = track.nearest(x, z);
      if (n.dist < roadEdge + 1.6 + sc * 0.9) continue;
      if (lake && Math.hypot(x - lake.x, z - lake.z) < lake.r * 1.3) continue;
      cellOf({ x, z }).shrubs.push({
        x, y: y - 0.2, z, s: sc * (ms > 0.12 ? 1.3 : 1), sy: sc * (0.9 + rnd() * 0.5),
        rot: rnd() * Math.PI * 2, shade: 0.62 + rnd() * 0.32,
      });
    }
  }

  const shrubGeo = (() => {
    const parts = [];
    for (let i = 0; i < 4; i++) {
      const g = new THREE.PlaneGeometry(1.8, 1.25, 2, 1);
      const pos = g.attributes.position, col = [];
      for (let v = 0; v < pos.count; v++) {
        const x = pos.getX(v), y = pos.getY(v);
        pos.setZ(v, (0.8 - Math.abs(x)) * 0.35);
        const sh = y > 0 ? 0.95 : 0.52;
        col.push(sh, sh, sh);
      }
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      g.translate(0, 0.52, 0);
      if (i === 3) { g.rotateX(-Math.PI * 0.36); g.translate(0, 0.55, 0); }
      else g.rotateY(i * Math.PI / 3);
      g.computeVertexNormals();
      const nor = g.attributes.normal;
      for (let v = 0; v < nor.count; v++) nor.setXYZ(v, pos.getX(v) * 0.35, 0.90, pos.getZ(v) * 0.35);
      parts.push(g);
    }
    return mergeTexturedGeos(parts);
  })();
  const shrubMat = new THREE.MeshStandardMaterial({
    map: crownTex.broad, vertexColors: true, alphaTest: 0.4, side: THREE.DoubleSide,
    roughness: 0.96, color: cfg.dusk ? 0xa89e90 : 0xb0bba0, envMapIntensity: 0.25,
  });

  applyForestMaterial(shrubMat, 'shrub');
  const dummy = new THREE.Object3D(), col = new THREE.Color();
  const inst = (geo, mat, items, center, name, tint = true) => {
    const im = new THREE.InstancedMesh(geo, mat, items.length);
    items.forEach((t, i) => {
      if (name === 'forest-edge-understory') {
        const patch = data.noise2(t.x * 0.055 + 3.3, t.z * 0.055 + 11.8);
        const width = 0.70 + clamp(patch, 0, 1) * 0.16 + forestHash(t, 7) * 0.12;
        const height = 0.68 + clamp(patch, 0, 1) * 0.55 + forestHash(t, 8) * 0.18;
        dummy.position.set(t.x - center[0], t.y - center[1], t.z - center[2]);
        dummy.rotation.set((forestHash(t, 9) - 0.5) * 0.16, t.rot, (forestHash(t, 10) - 0.5) * 0.16);
        dummy.scale.set(t.s * width, t.sy * height, t.s * width);
        dummy.updateMatrix();
      } else {
        forestPose(dummy, t, center[0], center[1], center[2]);
      }
      im.setMatrixAt(i, dummy.matrix);
      if (tint) {
        forestColor(col, t);
        im.setColorAt(i, col);
      } else {
        const bark = 0.70 + forestHash(t, 9) * 0.22;
        col.setRGB(bark, bark * 0.96, bark * 0.90);
        im.setColorAt(i, col);
      }
    });
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.computeBoundingSphere();
    im.name = name;
    im.castShadow = false;
    return im;
  };
  for (const entry of cells.values()) {
    const list = entry.trees.concat(entry.shrubs);
    let cx = 0, cy = 0, cz = 0;
    for (const t of list) { cx += t.x; cy += t.y; cz += t.z; }
    cx /= list.length; cy /= list.length; cz /= list.length;
    let maxR = 20;
    for (const t of list) maxR = Math.max(maxR, Math.hypot(t.x - cx, t.z - cz) + 12);
    const center = [cx, cy, cz];
    if (entry.trees.length) {
      const nearGroup = new THREE.Group(), farGroup = new THREE.Group();
      for (const k of kinds) {
        const items = entry.trees.filter((t) => t.kind === k);
        if (!items.length) continue;
        nearGroup.add(inst(geos[k], mats[k], items, center, 'forest-edge-fill'));
        farGroup.add(inst(farGeos[k], farMats[k], items, center, 'forest-edge-far'));
      }
      nearGroup.add(inst(trunkGeoShared, trunkMat, entry.trees, center, 'forest-edge-trunks', false));
      const lod = makeForestLOD(cx, cy, cz, nearGroup, farGroup, maxR, mobile ? 70 : 90);
      group.add(lod);
      cullGroups.push({ obj: lod, cx, cy, cz, maxDist: 520 + maxR });
    }
    if (entry.shrubs.length) {
      const sm = inst(shrubGeo, shrubMat, entry.shrubs, center, 'forest-edge-understory');
      sm.position.set(cx, cy, cz);
      group.add(sm);
      cullGroups.push({ obj: sm, cx, cy, cz, maxDist: (mobile ? 85 : 135) + maxR });
    }
  }
  return fill.length;
}

// ---------- 主入口：建置整條重製山道 ----------
export function buildRemadeMountain(group, track, { shoulder }) {
  const env = track.def.env;
  const cfg = MOUNTAIN_CFG[env] || MOUNTAIN_CFG.akagi;
  const hw = track.halfWidth;
  const cullGroups = [];

  const data = getOrBakeMountainData(track, cfg, shoulder);
  const tmat = createTerrainMaterial(cfg);

  const triOverlapsRoad = makeRoadOverlapChecker(data.stations, data.roadEdge);
  const terrainTris = buildTerrainChunks(group, data, cfg, tmat, cullGroups, track, triOverlapsRoad);
  const bankTris = buildRoadBankChunks(group, data, cfg, tmat, shoulder, hw, cullGroups, track, triOverlapsRoad);
  const roadTris = buildMountainRoadChunks(group, data, cfg, hw, shoulder, cullGroups);
  buildRoadsideChunks(group, data, cfg, hw, shoulder, cullGroups, track);
  buildGuardrailEndCaps(group, data, cfg, hw, shoulder);
  buildContinuousGuardrails(group, data, cfg, hw, shoulder, cullGroups, track);
  // 快取的地形資料會被重複使用，每次建置都從原始樹林開始，避免樹木累積
  if (!data.baseTrees) data.baseTrees = data.trees.map((t) => ({ ...t }));
  data.trees.length = 0;
  for (const t of data.baseTrees) data.trees.push({ ...t });
  const passMeta = buildMountainPass(group, track, data, cfg, { shoulder, cullGroups, triOverlapsRoad });
  for (const t of passMeta.extraTrees) data.trees.push(t);
  const treeCount = buildForestLODs(group, data, cullGroups, cfg, track);
  const fillCount = buildForestEdgeFill(group, data, cullGroups, cfg, track);
  group.userData.treeCount = treeCount;

  // 湖泊（秋名：榛名湖；赤城：大沼）
  if (cfg.lake) {
    const lake = cfg.lake;
    const seg = 48;
    const wGeo = new THREE.CircleGeometry(lake.r * 1.25, seg);
    const wPos = wGeo.attributes.position;
    const wCol = [];
    const deep = new THREE.Color(cfg.waterColor);
    const edge = new THREE.Color(cfg.dusk ? 0x3b4d5a : 0x396e84);
    const tmp = new THREE.Color();
    for (let i = 0; i < wPos.count; i++) {
      const d = Math.hypot(wPos.getX(i), wPos.getY(i)) / (lake.r * 1.25);
      tmp.copy(deep).lerp(edge, smoothstep(0.65, 1.0, d) * 0.55);
      wCol.push(tmp.r, tmp.g, tmp.b);
    }
    wGeo.setAttribute('color', new THREE.Float32BufferAttribute(wCol, 3));
    const water = new THREE.Mesh(
      wGeo,
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.18,
        metalness: 0.18,
        envMapIntensity: 0.9,
      }),
    );
    water.rotation.x = -Math.PI / 2;
    water.position.set(lake.x, -0.45 + data.lakeRoadY, lake.z);
    group.add(water);
  }

  const updateAtmosphereBase = buildAtmosphere(group, env, cfg);
  const updateAtmosphere = (camPos) => {
    forestTime.value = performance.now() * 0.001;
    updateAtmosphereBase(camPos);
    passMeta.update(camPos);
  };
  const fog = new THREE.FogExp2(cfg.fogColor, cfg.fogDensity * (env === 'akagi' ? 1.12 : 1.18));

  return {
    cfg,
    fog,
    cameraFar: 2400,
    updateAtmosphere,
    cullGroups,
    stats: {
      terrainTris: Math.round(terrainTris),
      bankTris: Math.round(bankTris),
      roadTris: Math.round(roadTris),
      treeCount,
      fillCount,
      stations: data.stations.length,
      pass: { cliffTris: passMeta.cliffTris, extraTrees: passMeta.extraTrees.length, mobile: passMeta.mobile },
      cullChunks: cullGroups.length,
    },
  };
}

// ---------- 5b. 護欄端頭：單程山道起點與終點的護欄末端向下彎的圓弧收尾 ----------
function buildGuardrailEndCaps(group, data, cfg, hw, shoulder) {
  const stations = data.stations;
  const gDiff = loadTex('tex/guardrail_metal_diff_512.webp', { srgb: true });
  const railMat = new THREE.MeshStandardMaterial({
    map: gDiff,
    color: cfg.dusk ? 0xe0d6cc : 0xeef0ee,
    metalness: 0.26, roughness: 0.54, side: THREE.DoubleSide,
    envMapIntensity: cfg.dusk ? 0.55 : 0.65,
  });
  const prof = [
    [0.00, -0.160],
    [0.042, -0.105],
    [0.00, 0.000],
    [0.042, 0.105],
    [0.00, 0.160],
  ];
  const pCnt = prof.length;
  for (const st of [stations[0], stations[stations.length - 1]]) {
    const endSign = st === stations[0] ? -1 : 1;
    for (const side of [-1, 1]) {
      const lat = side * (hw + shoulder + 0.52) - side * 0.06;
      const dir = -side;
      const bx = st.x + st.nx * lat, bz = st.z + st.nz * lat;
      const pos = [], idx = [];
      const segs = 6, R = 0.5;
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 0.5;
        const along = Math.sin(a) * R * endSign;
        const drop = (1 - Math.cos(a)) * R;
        for (let k = 0; k < pCnt; k++) {
          const [off, oy] = prof[k];
          const l = lat + dir * off;
          pos.push(st.x + st.nx * l + st.tx * along, st.y + 0.58 + oy - drop, st.z + st.nz * l + st.tz * along);
        }
      }
      for (let i = 0; i < segs; i++) {
        for (let k = 0; k < pCnt - 1; k++) {
          const a = i * pCnt + k, b = a + 1, c = a + pCnt, d = c + 1;
          if (side > 0) idx.push(a, b, c, b, d, c);
          else idx.push(a, c, b, b, c, d);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, railMat);
      m.name = 'guardrail-end';
      group.add(m);
    }
  }
}

// ---------- 5c. 連續護欄：沿路緣外偏路徑重建，髮夾彎內側折返處以去迴圈方式保持連續 ----------
// 緊密髮夾彎：以道路（含路肩）聯集的邊界重建護欄。
// 寬處維持標準偏移；兩段道路靠近時，護欄沿兩者之間的中線深入彎內，且不進入路肩。
function repairHairpinGuardrails(track, pts, side, roadEdge) {
  const base = roadEdge + 0.46;
  const narrow = roadEdge + 0.14;
  const len = track.length;
  const bad = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    let flag = false;
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      const x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t;
      const y = a.y + (b.y - a.y) * t;
      const n = track.nearest(x, z);
      if (track.hasElevation && Math.abs(track.heightAtS(n.s) - y) > 3) continue;
      if (n.dist < roadEdge + 0.08 || n.dist > base + 0.7) { flag = true; break; }
    }
    // 去迴圈後跳過的內側仍可能需要更深入彎角
    if (b.s - a.s > 7 && Math.hypot(b.x - a.x, b.z - a.z) > 0.8) flag = true;
    if (flag) bad.push([i, i + 1]);
  }
  if (!bad.length) return pts;

  const samples = [];
  const count = Math.ceil(len / 0.5);
  for (let i = 0; i <= count; i++) {
    const s = len * i / count;
    const p = track.pointAtS(s);
    const v = { s, x: p.x, z: p.z, y: track.hasElevation ? track.heightAtS(s) : 0, nx: -p.tz, nz: p.tx };
    samples.push(v);
  }
  function nearestLocal(x, z, y) {
    const n = track.nearest(x, z);
    const c = track.pointAtS(n.s);
    const dx = x - c.x, dz = z - c.z;
    const dist = Math.hypot(dx, dz);
    const sideValue = dx * c.nx + dz * c.nz;
    return {
      dist, s: n.s, y: track.hasElevation ? track.heightAtS(n.s) : 0,
      side: sideValue >= 0 ? 1 : -1,
      nx: c.nx, nz: c.nz,
      gx: dist > 1e-8 ? dx / dist : 0,
      gz: dist > 1e-8 ? dz / dist : 0,
    };
  }

  const ranges = [];
  for (const [i, j] of bad) {
    let lo = i, hi = j;
    const s0 = pts[i].s - 7, s1 = pts[j].s + 7;
    while (lo > 0 && pts[lo].s > s0) lo--;
    while (hi < pts.length - 1 && pts[hi].s < s1) hi++;
    const prev = ranges[ranges.length - 1];
    if (prev && (lo <= prev[1] || pts[lo].s - pts[prev[1]].s < 12)) prev[1] = Math.max(prev[1], hi);
    else ranges.push([lo, hi]);
  }

  function contourFor(A, B) {
    const local = samples.filter((p) => p.s >= A.s - 18 && p.s <= B.s + 18);
    let minX = Math.min(A.x, B.x), maxX = Math.max(A.x, B.x);
    let minZ = Math.min(A.z, B.z), maxZ = Math.max(A.z, B.z);
    for (const p of local) {
      if (p.s >= A.s && p.s <= B.s) {
        minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
        minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
      }
    }
    // 樣本範圍包含修補段兩側路緣；邊界外不延伸太遠
    const pad = base + 2;
    minX -= pad; maxX += pad; minZ -= pad; maxZ += pad;
    const step = Math.max(0.3, Math.sqrt((maxX - minX) * (maxZ - minZ) / 70000));
    const nx = Math.ceil((maxX - minX) / step) + 1;
    const nz = Math.ceil((maxZ - minZ) / step) + 1;
    const field = new Float64Array(nx * nz).fill(100);
    const ys = new Float64Array(nx * nz);

    // 以修復段附近的道路為主，另外加入同高度且靠近的道路
    const segments = [];
    let low = Infinity, high = -Infinity;
    for (const p of local) { low = Math.min(low, p.y); high = Math.max(high, p.y); }
    for (let i = 0; i < samples.length - 1; i++) {
      const a = samples[i], b = samples[i + 1];
      if (Math.max(a.x, b.x) < minX - 8 || Math.min(a.x, b.x) > maxX + 8 ||
          Math.max(a.z, b.z) < minZ - 8 || Math.min(a.z, b.z) > maxZ + 8) continue;
      if ((a.s < A.s - 120 || a.s > B.s + 120) && (a.y < low - 3 || a.y > high + 3)) continue;
      segments.push(i);
    }
    const ref = local.filter((p, i) => i % 4 === 0);

    // 以粗網格估算各處參考海拔，避免把上下交錯的另一段道路合併進來
    const coarse = 6;
    const cnx = Math.ceil((nx - 1) / coarse) + 1, cnz = Math.ceil((nz - 1) / coarse) + 1;
    const cy = new Float64Array(cnx * cnz);
    for (let j = 0; j < cnz; j++) for (let i = 0; i < cnx; i++) {
      const x = minX + i * coarse * step, z = minZ + j * coarse * step;
      let bd = Infinity, by = A.y;
      for (const p of ref) {
        const dd = (p.x - x) ** 2 + (p.z - z) ** 2;
        if (dd < bd) { bd = dd; by = p.y; }
      }
      cy[j * cnx + i] = by;
    }
    const refY = new Float64Array(nx * nz);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      refY[j * nx + i] = cy[Math.min(cnz - 1, Math.round(j / coarse)) * cnx + Math.min(cnx - 1, Math.round(i / coarse))];
    }

    for (let q = 0; q < segments.length; q += 2) {
      const a = samples[segments[q]];
      const next = segments[q + 1];
      const b = samples[(next === segments[q] + 1 ? next : segments[q]) + 1];
      const rad = 7.5;
      const i0 = Math.max(0, Math.floor((Math.min(a.x, b.x) - rad - minX) / step));
      const i1 = Math.min(nx - 1, Math.ceil((Math.max(a.x, b.x) + rad - minX) / step));
      const j0 = Math.max(0, Math.floor((Math.min(a.z, b.z) - rad - minZ) / step));
      const j1 = Math.min(nz - 1, Math.ceil((Math.max(a.z, b.z) + rad - minZ) / step));
      const dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz || 1;
      for (let j = j0; j <= j1; j++) {
        const z = minZ + j * step;
        for (let i = i0; i <= i1; i++) {
          const x = minX + i * step;
          const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / l2));
          const ex = x - a.x - dx * t, ez = z - a.z - dz * t;
          const dd = ex * ex + ez * ez;
          const id = j * nx + i;
          if (dd >= field[id] * field[id]) continue;
          const yy = a.y + (b.y - a.y) * t;
          if (Math.abs(yy - refY[id]) > 3.5) continue;
          field[id] = Math.sqrt(dd);
          ys[id] = yy;
        }
      }
    }

    const verts = new Map(), links = new Map();
    const cross = (a, b, id) => {
      if (!verts.has(id)) {
        const t = (narrow - field[a]) / (field[b] - field[a]);
        const ax = minX + (a % nx) * step, az = minZ + Math.floor(a / nx) * step;
        const bx = minX + (b % nx) * step, bz = minZ + Math.floor(b / nx) * step;
        verts.set(id, { x: ax + (bx - ax) * t, z: az + (bz - az) * t, y: ys[a] + (ys[b] - ys[a]) * t });
      }
      return id;
    };
    const connect = (a, b) => {
      if (!links.has(a)) links.set(a, []);
      if (!links.has(b)) links.set(b, []);
      links.get(a).push(b); links.get(b).push(a);
    };
    for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const v = [j * nx + i, j * nx + i + 1, (j + 1) * nx + i + 1, (j + 1) * nx + i];
      const ids = [(j * nx + i) * 2, (j * nx + i + 1) * 2 + 1, ((j + 1) * nx + i) * 2, (j * nx + i) * 2 + 1];
      const c = [];
      for (let k = 0; k < 4; k++) {
        const a = v[k], b = v[(k + 1) % 4];
        if ((field[a] < narrow) !== (field[b] < narrow)) c.push(cross(a, b, ids[k]));
      }
      if (c.length === 2) connect(c[0], c[1]);
      else if (c.length === 4) {
        const center = (field[v[0]] + field[v[1]] + field[v[2]] + field[v[3]]) / 4;
        if ((center < narrow) === (field[v[0]] < narrow)) { connect(c[0], c[3]); connect(c[1], c[2]); }
        else { connect(c[0], c[1]); connect(c[2], c[3]); }
      }
    }
    const lines = [], used = new Set();
    const starts = [...links.keys()].sort((a, b) => links.get(a).length - links.get(b).length);
    for (const st of starts) {
      if (used.has(st)) continue;
      const line = [];
      let cur = st, prev = null;
      while (cur !== undefined && !used.has(cur)) {
        used.add(cur);
        line.push(verts.get(cur));
        const nxv = links.get(cur).find((v) => v !== prev && !used.has(v));
        prev = cur; cur = nxv;
      }
      if (line.length > 1) lines.push(line);
    }

    let result = null, bestScore = Infinity;
    for (const line of lines) {
      let ia = -1, ib = -1, da = Infinity, db = Infinity;
      for (let i = 0; i < line.length; i++) {
        const p = line[i];
        const a = Math.hypot(p.x - A.x, p.z - A.z) + Math.abs(p.y - A.y) * 2;
        const b = Math.hypot(p.x - B.x, p.z - B.z) + Math.abs(p.y - B.y) * 2;
        if (a < da) { da = a; ia = i; }
        if (b < db) { db = b; ib = i; }
      }
      if (ia < 0 || ib < 0 || da > 3 || db > 3) continue;
      const path = ia <= ib ? line.slice(ia, ib + 1) : line.slice(ib, ia + 1).reverse();
      let wrong = 0;
      for (let i = 0; i < path.length; i += 3) {
        const p = path[i], n = nearestLocal(p.x, p.z, p.y);
        if (n.side !== side) wrong++;
        if (n.s < A.s - 4 || n.s > B.s + 4) wrong += 2;
      }
      const score = wrong * 10 + da + db + path.length * 0.01;
      if (score < bestScore) { bestScore = score; result = path; }
    }
    return result;
  }

  const output = [];
  let cursor = 0;
  for (const [lo, hi] of ranges) {
    const A = pts[lo], B = pts[hi];
    const contour = contourFor(A, B);
    if (!contour || contour.length < 2) continue;

    // 等距重取樣
    const dense = [{ ...contour[0] }];
    let carry = 0;
    for (let i = 1; i < contour.length; i++) {
      const a = contour[i - 1], b = contour[i];
      const d = Math.hypot(b.x - a.x, b.z - a.z);
      let t = 0.65 - carry;
      while (t <= d) {
        const u = d > 0 ? t / d : 0;
        dense.push({ x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, z: a.z + (b.z - a.z) * u });
        t += 0.65;
      }
      carry = d - (t - 0.65);
    }
    dense.push({ ...contour[contour.length - 1] });

    // 由最小安全邊界向外移：空間足夠時到標準位置；狹窄分隔帶內移向中線，保留圓滑轉折。
    const info = dense.map((p) => {
      const n = nearestLocal(p.x, p.z, p.y);
      let gx = n.gx, gz = n.gz;
      // 以對稱差分取得較穩定的外向方向
      const e = 0.15;
      const sx = nearestLocal(p.x + e, p.z, p.y).dist - nearestLocal(p.x - e, p.z, p.y).dist;
      const sz = nearestLocal(p.x, p.z + e, p.y).dist - nearestLocal(p.x, p.z - e, p.y).dist;
      const sl = Math.hypot(sx, sz);
      if (sl > 1e-5) { gx = sx / sl; gz = sz / sl; }
      let prev = n.dist, maxMove = 0;
      let moveToBase = -1;
      for (let m = 0.04; m <= 1.5; m += 0.04) {
        const q = nearestLocal(p.x + gx * m, p.z + gz * m, p.y);
        if (q.dist < prev - 1e-4) break;
        prev = q.dist; maxMove = m;
        if (q.dist >= base) { moveToBase = m; break; }
      }
      const move = moveToBase >= 0 ? moveToBase : maxMove;
      return { gx, gz, move };
    });
    let moves = info.map((v) => v.move);
    // 權重平滑，避免寬窄交界突然改變
    for (let pass = 0; pass < 3; pass++) {
      const old = moves;
      moves = old.map((m, i) => {
        let sum = 0, w = 0;
        for (let k = -3; k <= 3; k++) {
          const j = Math.max(0, Math.min(old.length - 1, i + k));
          const ww = 4 - Math.abs(k);
          sum += old[j] * ww; w += ww;
        }
        return sum / w;
      });
    }
    let shaped = dense.map((p, i) => ({
      x: p.x + info[i].gx * moves[i],
      z: p.z + info[i].gz * moves[i],
      y: p.y,
    }));
    shaped = [{ x: A.x, y: A.y, z: A.z }, ...shaped, { x: B.x, y: B.y, z: B.z }];

    for (let pass = 0; pass < 4; pass++) {
      const old = shaped;
      shaped = old.map((p, i) => {
        if (i === 0 || i === old.length - 1) return p;
        const x = p.x * 0.5 + (old[i - 1].x + old[i + 1].x) * 0.25;
        const z = p.z * 0.5 + (old[i - 1].z + old[i + 1].z) * 0.25;
        return { x, y: p.y * 0.5 + (old[i - 1].y + old[i + 1].y) * 0.25, z };
      });
    }
    // 確保平滑後仍在路肩之外
    for (let i = 1; i < shaped.length - 1; i++) {
      const p = shaped[i];
      for (let k = 0; k < 4; k++) {
        const n = nearestLocal(p.x, p.z, p.y);
        if (n.dist >= roadEdge + 0.12) break;
        const push = roadEdge + 0.12 - n.dist;
        p.x += n.gx * push; p.z += n.gz * push;
      }
    }

    // 簡化近似直線段，保留彎角細節
    const keep = new Uint8Array(shaped.length);
    keep[0] = keep[shaped.length - 1] = 1;
    const stack = [[0, shaped.length - 1]];
    while (stack.length) {
      const [a, b] = stack.pop();
      const p = shaped[a], q = shaped[b];
      const dx = q.x - p.x, dz = q.z - p.z, l2 = dx * dx + dz * dz;
      let max = 0, at = -1;
      for (let i = a + 1; i < b; i++) {
        const r = shaped[i];
        const t = l2 > 1e-10 ? Math.max(0, Math.min(1, ((r.x - p.x) * dx + (r.z - p.z) * dz) / l2)) : 0;
        const err = Math.hypot(r.x - p.x - dx * t, r.z - p.z - dz * t) + Math.abs(r.y - p.y - (q.y - p.y) * t);
        if (err > max) { max = err; at = i; }
      }
      if (at >= 0 && (max > 0.035 || l2 > 16)) {
        keep[at] = 1; stack.push([a, at], [at, b]);
      }
    }

    for (let i = cursor; i <= lo; i++) output.push(pts[i]);
    let total = 0;
    const arcs = [0];
    for (let i = 1; i < shaped.length; i++) {
      total += Math.hypot(shaped[i].x - shaped[i - 1].x, shaped[i].z - shaped[i - 1].z);
      arcs.push(total);
    }
    let prevS = A.s;
    for (let i = 1; i < shaped.length - 1; i++) {
      if (!keep[i]) continue;
      const p = shaped[i];
      const n = nearestLocal(p.x, p.z, p.y);
      const stS = Math.max(prevS, Math.min(B.s, A.s + (B.s - A.s) * (arcs[i] / (total || 1))));
      prevS = stS;
      const c = track.pointAtS(stS);
      const nx = n.dist < 8 ? n.nx : c.nx;
      const nz = n.dist < 8 ? n.nz : c.nz;
      output.push({
        s: stS, y: n.dist < 8 ? n.y : p.y,
        cx: c.x, cz: c.z, nx, nz, tx: c.tx, tz: c.tz,
        x: p.x, z: p.z,
        repaired: true,
      });
    }
    cursor = hi;
  }
  for (let i = cursor; i < pts.length; i++) output.push(pts[i]);
  return output;
}

function guardrailPath(track, stations, side, roadEdge) {
  const base = roadEdge + 0.46;
  let pts = stations.map((st) => ({
    s: st.s, y: st.y,
    cx: st.x, cz: st.z, nx: st.nx, nz: st.nz, tx: st.tx, tz: st.tz,
    x: st.x + st.nx * side * base,
    z: st.z + st.nz * side * base,
  }));
  // 內側偏移在半徑小於偏移量的髮夾彎會折返打結：移除造成倒退的點，讓護欄跨過折返處仍連續
  for (let iter = 0; iter < 60; iter++) {
    let changed = false;
    for (let i = 1; i < pts.length - 1; i++) {
      const a = pts[i - 1], b = pts[i], c = pts[i + 1];
      const d1 = (b.x - a.x) * b.tx + (b.z - a.z) * b.tz;
      const d2 = (c.x - b.x) * b.tx + (c.z - b.z) * b.tz;
      if (d1 < 0.02 || d2 < 0.02) { pts.splice(i, 1); removedGuard(b); changed = true; i--; }
    }
    if (!changed) break;
  }
  for (let pass = 0; pass < 3; pass++) {
    const xs = pts.map((q) => q.x), zs = pts.map((q) => q.z);
    for (let i = 1; i < pts.length - 1; i++) {
      pts[i].x = xs[i] * 0.5 + (xs[i - 1] + xs[i + 1]) * 0.25;
      pts[i].z = zs[i] * 0.5 + (zs[i - 1] + zs[i + 1]) * 0.25;
    }
  }
  // 平滑若把護欄拉進路肩，沿自身法線推回路緣外
  for (const q of pts) {
    let lat = ((q.x - q.cx) * q.nx + (q.z - q.cz) * q.nz) * side;
    const minLat = roadEdge + 0.12;
    if (lat < minLat) {
      q.x += q.nx * side * (minLat - lat);
      q.z += q.nz * side * (minLat - lat);
    }
  }
  pts = repairHairpinGuardrails(track, pts, side, roadEdge);

  // 路徑切線與累積弧長
  let arc = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    let dx = b.x - a.x, dz = b.z - a.z;
    const l = Math.hypot(dx, dz) || 1;
    pts[i].px = dx / l; pts[i].pz = dz / l;
    // 法線：由切線轉 90 度，方向取靠近原道路法線
    let nnx = -pts[i].pz, nnz = pts[i].px;
    if (nnx * pts[i].nx + nnz * pts[i].nz < 0) { nnx = -nnx; nnz = -nnz; }
    pts[i].nnx = nnx; pts[i].nnz = nnz;
    if (i > 0) arc += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
    pts[i].arc = arc;
  }
  return pts;
}
// 白色邊線路徑：移除髮夾彎內側的折返，再把保留點之間的站點插值回同一條連續線上
function mountainEdgePaintPath(stations, side, distance) {
  const raw = stations.map((st, i) => ({
    i, x: st.x + st.nx * side * distance, y: st.y, z: st.z + st.nz * side * distance,
    tx: st.tx, tz: st.tz,
  }));
  const pts = raw.slice();
  for (let iter = 0; iter < 40; iter++) {
    let changed = false;
    for (let i = 1; i < pts.length - 1; i++) {
      const a = pts[i - 1], b = pts[i], c = pts[i + 1];
      const d1 = (b.x - a.x) * b.tx + (b.z - a.z) * b.tz;
      const d2 = (c.x - b.x) * b.tx + (c.z - b.z) * b.tz;
      if (d1 < 0.02 || d2 < 0.02) {
        pts.splice(i, 1); changed = true; i--;
      }
    }
    if (!changed) break;
  }
  const out = new Array(stations.length);
  const changed = new Uint8Array(stations.length);
  for (let k = 0; k < pts.length - 1; k++) {
    const a = pts[k], b = pts[k + 1];
    for (let i = a.i; i <= b.i; i++) {
      const t = (stations[i].s - stations[a.i].s) / ((stations[b.i].s - stations[a.i].s) || 1);
      out[i] = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t };
      if (b.i - a.i > 1) changed[i] = 1;
    }
  }
  return stations.map((st, i) => {
    const q = out[i] || raw[i];
    let nx = st.nx, nz = st.nz;
    if (changed[i]) {
      const a = out[Math.max(0, i - 1)] || q, b = out[Math.min(stations.length - 1, i + 1)] || q;
      let dx = b.x - a.x, dz = b.z - a.z;
      const l = Math.hypot(dx, dz);
      if (l > 1e-5) {
        dx /= l; dz /= l;
        nx = -dz; nz = dx;
      }
    }
    return { x: q.x, y: q.y, z: q.z, nx, nz, s: st.s };
  });
}

function removedGuard() {}

function buildContinuousGuardrails(group, data, cfg, hw, shoulder, cullGroups, track) {
  const stations = data.stations;
  const roadEdge = hw + shoulder;
  const gDiff = loadTex('tex/guardrail_metal_diff_512.webp', { srgb: true });
  const gNor = loadTex('tex/guardrail_metal_nor_gl_512.webp');
  const gArm = loadTex('tex/guardrail_metal_arm_512.webp');
  const railMat = new THREE.MeshStandardMaterial({
    map: gDiff, normalMap: gNor, roughnessMap: gArm,
    color: cfg.dusk ? 0xe0d6cc : 0xeef0ee,
    metalness: 0.26, roughness: 0.54, side: THREE.DoubleSide,
    envMapIntensity: cfg.dusk ? 0.55 : 0.65,
  });
  const postMat = new THREE.MeshStandardMaterial({
    map: gDiff,
    color: cfg.dusk ? 0xbfb8b0 : 0xcbd0d2,
    metalness: 0.42, roughness: 0.58,
  });
  const blockMat = new THREE.MeshStandardMaterial({ color: 0x3b4046, metalness: 0.55, roughness: 0.55 });
  const postGeo = new THREE.CylinderGeometry(0.052, 0.056, 0.88, 6);
  const blockGeo = new THREE.BoxGeometry(0.11, 0.22, 0.08);
  const prof = [
    [0.00, -0.160, 0.96],
    [0.042, -0.105, 0.76],
    [0.00, 0.000, 0.50],
    [0.042, 0.105, 0.24],
    [0.00, 0.160, 0.04],
  ];
  const pCnt = prof.length;
  const dummy = new THREE.Object3D();
  const stats = { removedLoops: 0, minLat: 99, inside: 0 };

  for (const side of [-1, 1]) {
    const pts = guardrailPath(track, stations, side, roadEdge);
    for (const q of pts) {
      const lat = q.repaired
        ? track.nearest(q.x, q.z).dist
        : ((q.x - q.cx) * q.nx + (q.z - q.cz) * q.nz) * side;
      stats.minLat = Math.min(stats.minLat, lat);
      if (lat < roadEdge - 0.02) stats.inside++;
    }
    const chunkLen = 220;
    let i0 = 0;
    while (i0 < pts.length - 1) {
      let i1 = i0 + 1;
      while (i1 < pts.length - 1 && pts[i1].arc - pts[i0].arc < chunkLen) i1++;
      const pos = [], uv = [], idx = [];
      for (let i = i0; i <= i1; i++) {
        const q = pts[i];
        for (let k = 0; k < pCnt; k++) {
          const [off, oy, v] = prof[k];
          // 斷面向路面內側凸出
          const l = -side * off;
          pos.push(q.x + q.nnx * l, q.y + 0.58 + oy, q.z + q.nnz * l);
          uv.push(q.arc * 0.28, v);
        }
      }
      const n = i1 - i0;
      for (let i = 0; i < n; i++) {
        for (let k = 0; k < pCnt - 1; k++) {
          const a = i * pCnt + k, b = a + 1, c = a + pCnt, d = c + 1;
          if (side > 0) idx.push(a, b, c, b, d, c);
          else idx.push(a, c, b, b, c, d);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx);
      g.computeVertexNormals();
      g.computeBoundingSphere();
      const m = new THREE.Mesh(g, railMat);
      m.name = 'guardrail-continuous';
      m.receiveShadow = true;
      group.add(m);
      const bs = g.boundingSphere;
      cullGroups.push({ obj: m, cx: bs.center.x, cy: bs.center.y, cz: bs.center.z, maxDist: 560 + bs.radius });

      // 立柱：沿護欄弧長每 3.8 m
      const posts = [];
      let nextArc = Math.ceil(pts[i0].arc / 3.8) * 3.8;
      for (let i = i0; i <= i1; i++) {
        if (pts[i].arc + 1e-6 >= nextArc) { posts.push(pts[i]); nextArc += 3.8; }
      }
      if (posts.length) {
        const pm = new THREE.InstancedMesh(postGeo, postMat, posts.length);
        const bm = new THREE.InstancedMesh(blockGeo, blockMat, posts.length);
        posts.forEach((q, j) => {
          const back = side * 0.1;
          dummy.position.set(q.x + q.nnx * back, q.y + 0.42, q.z + q.nnz * back);
          dummy.rotation.set(0, Math.atan2(q.px, q.pz), 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          pm.setMatrixAt(j, dummy.matrix);
          dummy.position.set(q.x + q.nnx * side * 0.04, q.y + 0.58, q.z + q.nnz * side * 0.04);
          dummy.updateMatrix();
          bm.setMatrixAt(j, dummy.matrix);
        });
        pm.computeBoundingSphere();
        bm.computeBoundingSphere();
        pm.name = 'guardrail-posts';
        group.add(pm, bm);
        cullGroups.push({ obj: pm, cx: bs.center.x, cy: bs.center.y, cz: bs.center.z, maxDist: 560 + bs.radius });
        cullGroups.push({ obj: bm, cx: bs.center.x, cy: bs.center.y, cz: bs.center.z, maxDist: 300 + bs.radius });
      }
      i0 = i1;
    }
  }
  group.userData.guardrailStats = stats;
}
