import * as THREE from 'three';
import { pbrSet } from './assets.js';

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
  // 秋名（榛名山）：黃昏杉木山道、榛名湖與圓錐形的榛名富士
  akina: {
    seed: 1201,
    dusk: true,
    sunDir: [-0.85, 0.38, 0.4],
    floor: { moss: [42, 56, 34], grass: [64, 82, 42], dirt: [86, 68, 46] },
    slopeDir: [0.15, -1],
    slope: 0.10,
    lake: { x: 18, z: -246, r: 24 },
    peak: { x: 30, z: -232, r: 19, h: 50 },
    wetland: { x: 18, z: -246, r: 62 },
    meadow: null,
    species: { cedar: 0.84, broad: 0.16, birch: 0, larch: 0 },
    ground: 'forest_ground_04',
    groundMeters: 3.4,
    cut: 7.2,
    drop: 6.2,
    // 黃昏大氣色調
    skyZenith: 0x2c3b68,
    skyMid: 0xc27762,
    skyHorizon: 0xf4bd84,
    sunGlow: 0xffe4b0,
    fogColor: 0xcf9372,
    fogDensity: 0.0019,
    skyFill: [0.40, 0.44, 0.66],
    groundBounce: [0.24, 0.20, 0.16],
    sunBounce: [1.08, 0.78, 0.50],
    ambientBase: 0.34,
    ridgeLayers: [
      { r: 680, base: -28, amp: 135, tint: 0x2e3c3c, rim: 0x7c6258, fade: 0.18, freq: 2.6 },
      { r: 960, base: -10, amp: 195, tint: 0x3b3d54, rim: 0xa87664, fade: 0.42, freq: 3.4 },
      { r: 1260, base: 14, amp: 245, tint: 0x5c5368, rim: 0xdca07c, fade: 0.68, freq: 4.3 },
    ],
    waterColor: 0x23384a,
    roadTint: 0xe6ddd2,
  },
  // 赤城：晴朗白天山頂大沼、開闊草地、落葉松與白樺混合林
  akagi: {
    seed: 404,
    dusk: false,
    sunDir: [0.45, 1.0, 0.3],
    floor: { moss: [52, 78, 36], grass: [88, 114, 54], dirt: [100, 84, 58] },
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
      { r: 680, base: -22, amp: 130, tint: 0x3b5848, rim: 0x6f8c78, fade: 0.20, freq: 2.5 },
      { r: 960, base: -4, amp: 185, tint: 0x526d7f, rim: 0x8ea9bf, fade: 0.46, freq: 3.2 },
      { r: 1260, base: 18, amp: 235, tint: 0x7a99b8, rim: 0xc2d7ea, fade: 0.72, freq: 4.1 },
    ],
    waterColor: 0x1e526e,
    roadTint: 0xffffff,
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

// 髮夾彎反光黃黑箭頭牌貼圖
function chevronTexture() {
  return cached('chevronSign', () => canvasTex(128, 128, (g, w, h) => {
    g.fillStyle = '#f2c024';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = '#1b1d20';
    g.lineWidth = 6;
    g.strokeRect(3, 3, w - 6, h - 6);
    g.fillStyle = '#16181c';
    g.beginPath();
    g.moveTo(w * 0.22, h * 0.16);
    g.lineTo(w * 0.52, h * 0.16);
    g.lineTo(w * 0.84, h * 0.5);
    g.lineTo(w * 0.52, h * 0.84);
    g.lineTo(w * 0.22, h * 0.84);
    g.lineTo(w * 0.54, h * 0.5);
    g.closePath();
    g.fill();
  }, { repeat: false, anisotropy: 4 }));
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

// 地形材質（WebGLRenderer onBeforeCompile）：世界座標平鋪 + 陡坡混入長苔岩石 + 預先烘培頂點環境光
function createTerrainMaterial(cfg) {
  const gset = pbrSet(cfg.ground);
  const rset = pbrSet('mossy_rock');
  for (const t of [gset.map, gset.normalMap, gset.arm, rset.map, rset.normalMap, rset.arm]) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
  }
  const gScale = 1.0 / cfg.groundMeters;
  const rScale = 1.0 / 3.8;

  const mat = new THREE.MeshStandardMaterial({
    map: gset.map,
    vertexColors: true,
    roughness: 1.0,
    metalness: 0.0,
    envMapIntensity: cfg.dusk ? 0.52 : 0.65,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uRockMap = { value: rset.map };
    shader.uniforms.uGroundArm = { value: gset.arm };
    shader.uniforms.uRockArm = { value: rset.arm };
    shader.uniforms.uGroundScale = { value: gScale };
    shader.uniforms.uRockScale = { value: rScale };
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
uniform sampler2D uGroundArm;
uniform sampler2D uRockArm;
uniform float uGroundScale;
uniform float uRockScale;
varying vec3 vTerrainWorldPos;
varying vec3 vTerrainWorldNormal;`
      )
      .replace(
        '#include <map_fragment>',
        `vec2 _gUv = vTerrainWorldPos.xz * uGroundScale;
  vec2 _rUv = vTerrainWorldPos.xz * uRockScale;
  float _slope = 1.0 - abs(vTerrainWorldNormal.y);
  float _rockK = smoothstep(0.20, 0.46, _slope);
  vec3 _groundCol = texture2D(map, _gUv).rgb;
  vec3 _rockCol = texture2D(uRockMap, _rUv).rgb * 1.08;
  diffuseColor.rgb *= mix(_groundCol, _rockCol, _rockK) * 1.25;`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `float roughnessFactor = roughness;
  {
    vec2 _gUvR = vTerrainWorldPos.xz * uGroundScale;
    vec2 _rUvR = vTerrainWorldPos.xz * uRockScale;
    float _slopeR = 1.0 - abs(vTerrainWorldNormal.y);
    float _rockKR = smoothstep(0.20, 0.46, _slopeR);
    float _gRough = texture2D(uGroundArm, _gUvR).g;
    float _rRough = texture2D(uRockArm, _rUvR).g;
    roughnessFactor *= clamp(mix(_gRough, _rRough, _rockKR) * 0.95, 0.55, 1.0);
  }`
      );
  };
  mat.customProgramCacheKey = () => `mountainTerrain:${cfg.ground}`;
  mat.userData.rockMap = rset.map;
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
            const dropD = down * cfg.drop * smoothstep(0.4, 14.0, off);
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
  const aset = pbrSet('asphalt_track');
  for (const t of [aset.map, aset.normalMap, aset.arm]) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
  }
  // asphalt_track 貼圖本身偏暗，線性空間乘上頂點色與黃昏斜光容易變成全黑，適度提亮維持柏油質感與對比
  const roadColor = new THREE.Color(cfg.roadTint).multiplyScalar(cfg.dusk ? 3.2 : 2.1);
  const roadMat = new THREE.MeshStandardMaterial({
    map: aset.map,
    normalMap: aset.normalMap,
    roughnessMap: aset.arm,
    color: roadColor,
    vertexColors: true,
    roughness: 0.86,
    metalness: 0.0,
    side: THREE.DoubleSide,
    envMapIntensity: cfg.dusk ? 1.0 : 0.95,
  });
  roadMat.normalScale.set(0.85, 0.85);

  const lats = [-hw - shoulder, -hw, -hw * 0.45, 0, hw * 0.45, hw, hw + shoulder];
  const cols = lats.length;
  const uvScale = 1 / 2.6;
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
        const tireWear = (absL > hw * 0.28 && absL < hw * 0.68) ? 0.88 : 1.0;
        const shoulderDark = absL >= hw ? 0.82 : 1.0;
        const mult = canopy * tireWear * shoulderDark * (cfg.dusk ? 1.55 : 1.32);
        const minL = cfg.dusk ? 0.56 : 0.50;
        col.push(clamp(br * mult, minL, 1.35), clamp(bg * mult, minL, 1.35), clamp(bb * mult, minL, 1.35));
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

// ---------- 4. 稀疏路旁樹林：分格 + LOD（近：簡化 3D、遠：十字剪影卡片） ----------
function mergeGeos(geos) {
  const pos = [], nor = [], col = [];
  const tmp = new THREE.Color();
  for (const { g, color } of geos) {
    const ng = g.index ? g.toNonIndexed() : g;
    const p = ng.attributes.position.array;
    const n = ng.attributes.normal.array;
    tmp.setHex(color);
    for (let i = 0; i < p.length; i += 3) {
      pos.push(p[i], p[i + 1], p[i + 2]);
      nor.push(n[i], n[i + 1], n[i + 2]);
      col.push(tmp.r, tmp.g, tmp.b);
    }
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return out;
}

function simpleCrown(kind) {
  if (kind === 'cedar' || kind === 'larch') {
    const dark = kind === 'larch' ? 0x628034 : 0x1e4324;
    const light = kind === 'larch' ? 0x94b04e : 0x366530;
    const geos = [];
    for (let t = 0; t < 2; t++) {
      const r = t === 0 ? 2.3 : 1.5;
      const h = t === 0 ? 7.0 : 6.0;
      const y = t === 0 ? 2.4 : 7.2;
      const g = new THREE.ConeGeometry(r, h, 6, 1, true);
      g.translate(0, y + h / 2, 0);
      geos.push({ g, color: t === 0 ? dark : light });
    }
    return mergeGeos(geos);
  }
  const r = kind === 'birch' ? 2.0 : 2.8;
  const g = new THREE.IcosahedronGeometry(r, 0);
  g.scale(1, kind === 'birch' ? 1.35 : 0.95, 1);
  g.translate(0, kind === 'birch' ? 6.4 : 5.2, 0);
  return mergeGeos([{ g, color: kind === 'birch' ? 0x7ca640 : 0x3a6729 }]);
}

function trunkGeo(kind) {
  if (kind === 'birch') {
    const g = new THREE.CylinderGeometry(0.09, 0.15, 6.4, 5);
    g.translate(0, 3.2, 0);
    return g;
  }
  const h = kind === 'broad' ? 3.6 : 6.0;
  const g = new THREE.CylinderGeometry(kind === 'broad' ? 0.16 : 0.14, kind === 'broad' ? 0.28 : 0.30, h, 5);
  g.translate(0, h / 2, 0);
  return g;
}

function crossedCardGeo(kind) {
  const w = kind === 'cedar' || kind === 'larch' ? 5.2 : 6.0;
  const h = kind === 'broad' ? 9.5 : 13.0;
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

function buildForestLODs(group, data, cullGroups) {
  const barkMat = new THREE.MeshStandardMaterial({ map: barkTexture(), roughness: 0.95 });
  const birchBarkMat = new THREE.MeshStandardMaterial({ map: birchBarkTexture(), roughness: 0.85 });
  const kinds = ['cedar', 'larch', 'broad', 'birch'];
  const trunkGeos = Object.fromEntries(kinds.map((k) => [k, trunkGeo(k)]));
  const crownGeos = Object.fromEntries(kinds.map((k) => [k, simpleCrown(k)]));
  const cardGeos = Object.fromEntries(kinds.map((k) => [k, crossedCardGeo(k)]));
  const crownMats = Object.fromEntries(kinds.map((k) => [
    k, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, flatShading: k !== 'broad' && k !== 'birch' }),
  ]));
  const cardMats = Object.fromEntries(kinds.map((k) => [
    k, new THREE.MeshBasicMaterial({ map: treeCardTexture(k), alphaTest: 0.42, side: THREE.DoubleSide }),
  ]));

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
      const trunks = new THREE.InstancedMesh(trunkGeos[k], k === 'birch' ? birchBarkMat : barkMat, items.length);
      const crowns = new THREE.InstancedMesh(crownGeos[k], crownMats[k], items.length);
      const cards = new THREE.InstancedMesh(cardGeos[k], cardMats[k], items.length);
      items.forEach((t, i) => {
        dummy.position.set(t.x - cx, t.y - cy, t.z - cz);
        dummy.rotation.set(0, t.rot, 0);
        dummy.scale.set(t.s, t.sy, t.s);
        dummy.updateMatrix();
        trunks.setMatrixAt(i, dummy.matrix);
        crowns.setMatrixAt(i, dummy.matrix);
        cards.setMatrixAt(i, dummy.matrix);
        col.setScalar(t.shade);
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

    const lod = new THREE.LOD();
    lod.position.set(cx, cy, cz);
    lod.addLevel(nearGroup, 0);
    lod.addLevel(farGroup, 165);
    group.add(lod);

    cullGroups.push({ obj: lod, cx, cy, cz, maxDist: 560 + maxR });
  }
  return data.trees.length;
}

// ---------- 5. 分塊路旁設施（邊線、中線、碎石路肩、護欄、導標、髮夾彎箭頭牌） ----------
function buildRoadsideChunks(group, data, cfg, hw, shoulder, cullGroups) {
  const { stations } = data;
  const chunkLen = 220;
  const lineMat = new THREE.MeshStandardMaterial({ color: 0xe6e4da, roughness: 0.78 });
  const dashMat = new THREE.MeshStandardMaterial({ color: 0xdca836, roughness: 0.78 });
  const gravelMat = new THREE.MeshStandardMaterial({ map: gravelTexture(), roughness: 1.0 });
  const railMat = new THREE.MeshStandardMaterial({ color: 0xe6e8e6, metalness: 0.35, roughness: 0.44 });
  const postMat = new THREE.MeshStandardMaterial({ color: 0xd4d6d4, metalness: 0.3, roughness: 0.52 });
  const delBodyMat = new THREE.MeshStandardMaterial({ color: 0xf2f2ec, roughness: 0.52 });
  const delReflMat = new THREE.MeshStandardMaterial({ color: 0xe8741c, emissive: 0x6e2a04, roughness: 0.32 });
  const chevMat = new THREE.MeshBasicMaterial({ map: chevronTexture(), side: THREE.DoubleSide });

  const postGeo = new THREE.CylinderGeometry(0.045, 0.045, 0.86, 5);
  const dashGeo = new THREE.PlaneGeometry(0.15, 3.6);
  dashGeo.rotateX(-Math.PI / 2);
  const delGeo = new THREE.BoxGeometry(0.09, 0.8, 0.09);
  const reflGeo = new THREE.BoxGeometry(0.10, 0.14, 0.10);
  const chevGeo = new THREE.PlaneGeometry(0.85, 0.85);
  const chevPostGeo = new THREE.BoxGeometry(0.07, 1.45, 0.07);

  const dummy = new THREE.Object3D();
  const trackLen = stations[stations.length - 1].s;

  const makeChunkStrip = (slice, l0, l1, yOff, mat) => {
    const pos = [], uv = [], idx = [];
    for (let i = 0; i < slice.length; i++) {
      const st = slice[i];
      pos.push(
        st.x + st.nx * l0, st.y + yOff, st.z + st.nz * l0,
        st.x + st.nx * l1, st.y + yOff, st.z + st.nz * l1,
      );
      uv.push(0, st.s * 0.5, 1, st.s * 0.5);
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

  const makeChunkRail = (slice, lat, railY) => {
    const pos = [], idx = [];
    const h = 0.048;
    const ring = [[-h, -h], [h, -h], [h, h], [-h, h]];
    for (let i = 0; i < slice.length; i++) {
      const st = slice[i];
      for (const [ox, oy] of ring) {
        pos.push(st.x + st.nx * (lat + ox), st.y + railY + oy, st.z + st.nz * (lat + ox));
      }
    }
    for (let i = 0; i < slice.length - 1; i++) {
      for (let e = 0; e < 4; e++) {
        const a = i * 4 + e, b2 = i * 4 + (e + 1) % 4, c = a + 4, d = b2 + 4;
        idx.push(a, c, b2, b2, c, d);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, railMat);
    m.castShadow = false;
    return m;
  };

  let startIdx = 0;
  let lastDashS = -10, lastPostS = -10, lastDelS = -10, lastChevS = -20;
  while (startIdx < stations.length - 1) {
    const sStart = stations[startIdx].s;
    let endIdx = startIdx + 1;
    while (endIdx < stations.length - 1 && stations[endIdx].s - sStart < chunkLen) endIdx++;
    const slice = stations.slice(startIdx, endIdx + 1);

    const cg = new THREE.Group();
    const postItems = [];
    const dashItems = [];
    const delItems = [];
    const chevItems = [];

    for (const s of [-1, 1]) {
      cg.add(makeChunkStrip(slice, s * (hw - 0.05) - 0.075, s * (hw - 0.05) + 0.075, 0.022, lineMat));
      const l0 = s * (hw + shoulder), l1 = s * (hw + shoulder + 0.55);
      cg.add(makeChunkStrip(slice, Math.min(l0, l1), Math.max(l0, l1), 0.011, gravelMat));
      const lat = s * (hw + shoulder + 0.5);
      cg.add(makeChunkRail(slice, lat, 0.42));
      cg.add(makeChunkRail(slice, lat, 0.74));
    }

    for (let i = 0; i < slice.length; i++) {
      const st = slice[i];
      if (st.s - lastDashS >= 8.0 && st.s < trackLen - 4) {
        dashItems.push(st);
        lastDashS = st.s;
      }
      if (st.s - lastPostS >= 3.6) {
        for (const s of [-1, 1]) postItems.push({ st, lat: s * (hw + shoulder + 0.5) });
        lastPostS = st.s;
      }
      if (st.s - lastDelS >= 14.0) {
        for (const s of [-1, 1]) delItems.push({ st, lat: s * (hw + shoulder + 0.28) });
        lastDelS = st.s;
      }
      if (Math.abs(st.curv) > 0.048 && st.s - lastChevS >= 14.0) {
        const outsideSide = st.curv > 0 ? -1 : 1;
        chevItems.push({ st, lat: outsideSide * (hw + shoulder + 0.92), dirSign: st.curv > 0 ? 1 : -1 });
        lastChevS = st.s;
      }
    }

    if (dashItems.length) {
      const dashes = new THREE.InstancedMesh(dashGeo, dashMat, dashItems.length);
      dashItems.forEach((st, i) => {
        dummy.position.set(st.x, st.y + 0.022, st.z);
        dummy.rotation.set(0, st.heading, 0);
        if (Math.abs(st.grade) > 0.001) dummy.rotateX(Math.atan(st.grade));
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        dashes.setMatrixAt(i, dummy.matrix);
      });
      dashes.computeBoundingSphere();
      cg.add(dashes);
    }
    if (postItems.length) {
      const posts = new THREE.InstancedMesh(postGeo, postMat, postItems.length);
      postItems.forEach(({ st, lat }, i) => {
        dummy.position.set(st.x + st.nx * lat, st.y + 0.4, st.z + st.nz * lat);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        posts.setMatrixAt(i, dummy.matrix);
      });
      posts.computeBoundingSphere();
      posts.castShadow = false;
      cg.add(posts);
    }
    if (delItems.length) {
      const dMesh = new THREE.InstancedMesh(delGeo, delBodyMat, delItems.length);
      const rMesh = new THREE.InstancedMesh(reflGeo, delReflMat, delItems.length);
      delItems.forEach(({ st, lat }, i) => {
        const px = st.x + st.nx * lat, pz = st.z + st.nz * lat;
        dummy.position.set(px, st.y + 0.4, pz);
        dummy.rotation.set(0, st.heading, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        dMesh.setMatrixAt(i, dummy.matrix);
        dummy.position.y = st.y + 0.66;
        dummy.updateMatrix();
        rMesh.setMatrixAt(i, dummy.matrix);
      });
      dMesh.computeBoundingSphere();
      rMesh.computeBoundingSphere();
      cg.add(dMesh, rMesh);
    }
    if (chevItems.length) {
      const cPosts = new THREE.InstancedMesh(chevPostGeo, postMat, chevItems.length);
      const cSigns = new THREE.InstancedMesh(chevGeo, chevMat, chevItems.length);
      chevItems.forEach(({ st, lat, dirSign }, i) => {
        const px = st.x + st.nx * lat, pz = st.z + st.nz * lat;
        dummy.position.set(px, st.y + 0.72, pz);
        dummy.rotation.set(0, st.heading + Math.PI, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        cPosts.setMatrixAt(i, dummy.matrix);
        dummy.position.set(px, st.y + 1.38, pz);
        dummy.scale.set(dirSign, 1, 1);
        dummy.updateMatrix();
        cSigns.setMatrixAt(i, dummy.matrix);
      });
      cPosts.computeBoundingSphere();
      cSigns.computeBoundingSphere();
      cg.add(cPosts, cSigns);
    }

    const mid = slice[Math.floor(slice.length / 2)];
    let maxR = 20;
    for (const st of slice) {
      const d = Math.hypot(st.x - mid.x, st.y - mid.y, st.z - mid.z);
      if (d > maxR) maxR = d;
    }
    group.add(cg);
    cullGroups.push({ obj: cg, cx: mid.x, cy: mid.y, cz: mid.z, maxDist: 560 + maxR });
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
    const seg = 160;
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
      pos.push(ca * layer.r, -280, sa * layer.r, ca * layer.r, h, sa * layer.r);
      const sunFace = Math.max(0, ca * sunX + sa * sunZ);
      const topC = baseTint.clone().lerp(rimTint, sunFace * 0.55);
      col.push(valleyTint.r, valleyTint.g, valleyTint.b, topC.r, topC.g, topC.b);
    }
    for (let i = 0; i < seg; i++) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: false }));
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
  buildRoadsideChunks(group, data, cfg, hw, shoulder, cullGroups);
  const treeCount = buildForestLODs(group, data, cullGroups);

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

  const updateAtmosphere = buildAtmosphere(group, env, cfg);
  const fog = new THREE.FogExp2(cfg.fogColor, cfg.fogDensity);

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
      stations: data.stations.length,
      cullChunks: cullGroups.length,
    },
  };
}
