import * as THREE from 'three';
import { pbrSet } from './assets.js';

// 山道場景（秋名山、赤城山）：原創程式生成的地形、樹林、湖泊與遠山，不使用任何外部素材。
// 只影響畫面；賽道本身維持平面，與模擬一致。

const texCache = new Map();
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

// 可平鋪的 value noise
function makeNoise(seed) {
  const rnd = seededRandom(seed);
  const N = 64;
  const g = new Float32Array(N * N);
  for (let i = 0; i < g.length; i++) g[i] = rnd();
  const at = (x, y) => g[((y % N) + N) % N * N + (((x % N) + N) % N)];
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
  for (let i = 0; i < oct; i++) { s += noise(x * f, y * f) * amp; norm += amp; amp *= 0.5; f *= 2.03; }
  return s / norm;
}

function canvasTex(w, h, draw, { srgb = true, repeat = true } = {}) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// 林地地表：苔蘚、落葉與泥土
function forestFloorTexture(seed, palette) {
  return cached('floor' + seed, () => canvasTex(512, 512, (g, w, h) => {
    const n1 = makeNoise(seed), n2 = makeNoise(seed + 7), n3 = makeNoise(seed + 19);
    const img = g.createImageData(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const u = x / w * 8, v = y / h * 8;
      const a = fbm(n1, u, v, 5);
      const b = fbm(n2, u * 3.1, v * 3.1, 3);
      const c = fbm(n3, u * 9, v * 9, 2);
      let col = palette.moss;
      const t = Math.min(1, Math.max(0, (a - 0.35) * 2.2));
      col = mix(palette.moss, palette.grass, t);
      const dirt = Math.min(1, Math.max(0, (b - 0.58) * 4));
      col = mix(col, palette.dirt, dirt * 0.8);
      const k = 0.82 + c * 0.36;
      const i = (y * w + x) * 4;
      img.data[i] = col[0] * k; img.data[i + 1] = col[1] * k; img.data[i + 2] = col[2] * k; img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    // 落葉與小石
    const rnd = seededRandom(seed + 3);
    for (let i = 0; i < 2600; i++) {
      const x = rnd() * w, y = rnd() * h;
      g.fillStyle = rnd() < 0.5 ? 'rgba(120,84,42,0.35)' : 'rgba(150,118,60,0.28)';
      g.beginPath(); g.ellipse(x, y, 1.2 + rnd() * 2.2, 0.8 + rnd() * 1.2, rnd() * 3, 0, 7); g.fill();
    }
  }));
}
function mix(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }

// 杉木樹皮：直向溝紋
function barkTexture() {
  return cached('bark', () => canvasTex(128, 256, (g, w, h) => {
    g.fillStyle = '#4a382b'; g.fillRect(0, 0, w, h);
    const rnd = seededRandom(91);
    for (let i = 0; i < 90; i++) {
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

// 針葉簇：透明背景上的放射狀針葉
function needleTexture(tint) {
  return cached('needle' + tint, () => canvasTex(256, 256, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    const rnd = seededRandom(tint === 'dark' ? 5 : 8);
    const base = tint === 'dark' ? [26, 52, 30] : [44, 78, 38];
    for (let b = 0; b < 26; b++) {
      const cx = 30 + rnd() * (w - 60), cy = 30 + rnd() * (h - 60);
      const branches = 9 + Math.floor(rnd() * 6);
      for (let k = 0; k < branches; k++) {
        const a = (k / branches) * Math.PI * 2 + rnd() * 0.4;
        const len = 18 + rnd() * 26;
        const shade = 0.7 + rnd() * 0.6;
        g.strokeStyle = `rgba(${base[0] * shade | 0},${base[1] * shade | 0},${base[2] * shade | 0},0.95)`;
        g.lineWidth = 2.2;
        g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.cos(a) * len, cy + Math.sin(a) * len); g.stroke();
        for (let s = 4; s < len; s += 3.5) {
          const px = cx + Math.cos(a) * s, py = cy + Math.sin(a) * s;
          g.lineWidth = 1.2;
          g.beginPath(); g.moveTo(px, py); g.lineTo(px + Math.cos(a + 1.1) * 5, py + Math.sin(a + 1.1) * 5); g.stroke();
          g.beginPath(); g.moveTo(px, py); g.lineTo(px + Math.cos(a - 1.1) * 5, py + Math.sin(a - 1.1) * 5); g.stroke();
        }
      }
    }
  }, { repeat: false }));
}

// 闊葉樹冠
function broadleafTexture() {
  return cached('broadleaf', () => canvasTex(256, 256, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    const rnd = seededRandom(33);
    for (let i = 0; i < 900; i++) {
      const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * 110;
      const x = w / 2 + Math.cos(a) * r, y = h / 2 + Math.sin(a) * r;
      const shade = 0.55 + rnd() * 0.7 * (1 - r / 160);
      g.fillStyle = `rgba(${(46 * shade) | 0},${(92 * shade) | 0},${(36 * shade) | 0},0.95)`;
      g.beginPath(); g.ellipse(x, y, 4 + rnd() * 5, 2.5 + rnd() * 3, rnd() * 3, 0, 7); g.fill();
    }
  }, { repeat: false }));
}

function smoothstep(a, b, x) { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }

const MOUNTAIN = {
  // 秋名（榛名山）：杉木林、榛名湖與圓錐形的榛名富士、湖畔濕原
  akina: {
    seed: 1201,
    dusk: true,
    floor: { moss: [40, 54, 32], grass: [62, 80, 40], dirt: [84, 66, 44] },
    slopeDir: [0.15, -1],
    slope: 0.10,
    lake: { x: 18, z: -246, r: 24 },
    peak: { x: 30, z: -232, r: 19, h: 50 }, // 榛名富士：湖畔的圓錐形山
    wetland: { x: 18, z: -246, r: 62 },
    meadow: null,
    species: { cedar: 0.84, broad: 0.16, birch: 0, larch: 0 },
    hillTint: [0.20, 0.25, 0.22],
    ground: 'forest_ground_04', groundMeters: 2.4,
    cut: 6.5, drop: 5.5, // 靠山側的切坡高度、谷側的落差
  },
  // 赤城：山頂大沼、湖畔開闊草地、落葉松與白樺混合林
  akagi: {
    seed: 404,
    dusk: false,
    floor: { moss: [52, 76, 36], grass: [86, 112, 52], dirt: [98, 82, 56] },
    slopeDir: [-0.6, -0.8],
    slope: 0.08,
    lake: { x: -18, z: 12, r: 34 },
    peak: null,
    wetland: null,
    meadow: { x: -18, z: 12, r: 64 },
    species: { cedar: 0.22, broad: 0.18, birch: 0.28, larch: 0.32 },
    hillTint: [0.30, 0.40, 0.30],
    ground: 'leafy_grass', groundMeters: 2.2,
    cut: 4.0, drop: 3.5,
    rim: [ // 環繞大沼的外輪山：黑檜山、駒岳、地藏岳方向的山頭
      { x: -20, z: -190, r: 90, h: 62 },
      { x: 120, z: -170, r: 80, h: 52 },
      { x: -170, z: -120, r: 80, h: 50 },
    ],
  },
};

function trackBounds(track) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < track.n; i++) {
    minX = Math.min(minX, track.x[i]); maxX = Math.max(maxX, track.x[i]);
    minZ = Math.min(minZ, track.z[i]); maxZ = Math.max(maxZ, track.z[i]);
  }
  return { minX, maxX, minZ, maxZ, cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2 };
}

// 回傳 1..-1：正值代表 (x,z) 位於最近路段的靠山側（朝坡頂 slopeDir），負值代表谷側。
function makeMountainSide(track, cfg) {
  const dl = Math.hypot(cfg.slopeDir[0], cfg.slopeDir[1]) || 1;
  const sx = cfg.slopeDir[0] / dl, sz = cfg.slopeDir[1] / dl;
  return (x, z, n) => {
    if (n.dist < 1e-3) return 0;
    // 由最近路段指向 (x,z) 的水平方向
    const p = track.pointAtS(n.s);
    const vx = (x - p.x) / n.dist, vz = (z - p.z) / n.dist;
    return vx * sx + vz * sz;
  };
}

// 建立山道環境。回傳地形高度函式，供擺放樹木使用。
export function buildMountain(group, track, { ribbon, shoulder }) {
  const env = track.def.env;
  const cfg = MOUNTAIN[env] || MOUNTAIN.akagi;
  const hw = track.halfWidth;
  const b = trackBounds(track);
  const noise = makeNoise(cfg.seed);
  const noise2 = makeNoise(cfg.seed + 101);
  const lake = cfg.lake;
  const roadEdge = hw + shoulder + 0.8;
  const mountainSide = makeMountainSide(track, cfg);

  // 預先計算每個網格的最近賽道距離太貴，直接查詢
  const heightAt = (x, z) => {
    const n = track.nearest(x, z);
    const d = n.dist;
    const dx = x - b.cx, dz = z - b.cz;
    const dl = Math.hypot(cfg.slopeDir[0], cfg.slopeDir[1]) || 1;
    const along = (dx * cfg.slopeDir[0] + dz * cfg.slopeDir[1]) / dl;
    const hills = (fbm(noise, x * 0.012 + 10, z * 0.012 + 10, 4) - 0.5) * 34 + (fbm(noise2, x * 0.04, z * 0.04, 3) - 0.5) * 4;
    let h = along * cfg.slope + hills;
    // 遠處隆起成山
    const far = smoothstep(40, 220, d);
    h += far * (18 + (fbm(noise2, x * 0.006 + 3, z * 0.006 + 5, 4)) * 40);
    // 靠山側／谷側：以最近的路段判斷這一側朝向坡頂還是坡底
    const side = mountainSide(x, z, n);
    const up = smoothstep(0.08, 0.6, side);
    const down = smoothstep(0.08, 0.6, -side);
    const wob = 0.8 + fbm(noise2, x * 0.06, z * 0.06, 2) * 0.4;
    const cutH = cfg.cut * wob * (0.75 + fbm(noise, x * 0.02, z * 0.02, 2) * 0.5);
    const cut = up * (smoothstep(roadEdge + 0.6, roadEdge + 2.4, d) * cutH * 0.72 + smoothstep(roadEdge + 2.4, roadEdge + 16, d) * cutH * 0.55);
    const dropD = down * (smoothstep(roadEdge + 0.3, roadEdge + 5, d) * cfg.drop * 0.7 + smoothstep(roadEdge + 5, roadEdge + 30, d) * cfg.drop * 0.9);
    const t = smoothstep(roadEdge + 8, roadEdge + 40, d);
    let y = -0.05 + cut - dropD + t * h;
    // 湖盆
    if (lake) {
      const ld = Math.hypot(x - lake.x, z - lake.z);
      const basin = 1 - smoothstep(lake.r * 0.75, lake.r * 1.35, ld);
      if (basin > 0 && d > roadEdge) y = y * (1 - basin) + (-1.6) * basin;
    }
    // 圓錐形山峰（榛名富士）與赤城外輪山
    const cones = [];
    if (cfg.peak) cones.push(cfg.peak);
    if (cfg.rim) cones.push(...cfg.rim);
    for (const peak of cones) {
      const pd = Math.hypot(x - peak.x, z - peak.z);
      if (pd < peak.r * 1.25 && d > roadEdge) {
        const k = Math.max(0, 1 - pd / peak.r);
        const cone = peak.h * Math.pow(k, 1.15) + (fbm(noise2, x * 0.05, z * 0.05, 3) - 0.5) * 3 * k;
        const blend = 1 - smoothstep(peak.r * 0.9, peak.r * 1.25, pd);
        y = Math.max(y, y * (1 - blend) + cone * blend);
      }
    }
    // 路面範圍內的地形一律壓在路面下方，避免山坡或山峰蓋住賽道
    if (d < roadEdge + 0.4) y = Math.min(y, -0.08);
    // 山道有海拔變化時，地形跟著最近路段的路面高度起伏
    if (track.hasElevation) y += track.heightAtS(n.s);
    return y;
  };

  // 地形
  const margin = 260;
  const x0 = b.minX - margin, x1 = b.maxX + margin, z0 = b.minZ - margin, z1 = b.maxZ + margin;
  const step = 2;
  const nx = Math.ceil((x1 - x0) / step), nz = Math.ceil((z1 - z0) / step);
  const geo = new THREE.PlaneGeometry(x1 - x0, z1 - z0, nx, nz);
  geo.rotateX(-Math.PI / 2);
  geo.translate((x0 + x1) / 2, 0, (z0 + z1) / 2);
  const pos = geo.attributes.position;
  const colors = [];
  const cLow = new THREE.Color(cfg.dusk ? 0x8a8478 : 0xb8c0a8);
  const cHigh = new THREE.Color(cfg.dusk ? 0x6e7480 : 0x8f9a8a);
  const tmp = new THREE.Color();
  const wetlandCol = new THREE.Color(0xd8c27a); // 濕原的枯草色
  const meadowCol = new THREE.Color(0xcfe08a);
  const rockCol = new THREE.Color(0x8a8478);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const y = heightAt(x, z);
    pos.setY(i, y);
    const k = smoothstep(10, 90, y);
    tmp.copy(cLow).lerp(cHigh, k);
    if (cfg.wetland) {
      const wd = Math.hypot(x - cfg.wetland.x, z - cfg.wetland.z);
      tmp.lerp(wetlandCol, (1 - smoothstep(cfg.wetland.r * 0.6, cfg.wetland.r, wd)) * 0.75);
    }
    if (cfg.meadow) {
      const md = Math.hypot(x - cfg.meadow.x, z - cfg.meadow.z);
      tmp.lerp(meadowCol, (1 - smoothstep(cfg.meadow.r * 0.65, cfg.meadow.r, md)) * 0.7);
    }
    if (cfg.peak && y > cfg.peak.h * 0.55) tmp.lerp(rockCol, smoothstep(cfg.peak.h * 0.55, cfg.peak.h * 0.9, y) * 0.6);
    colors.push(tmp.r, tmp.g, tmp.b);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  // 地表：Poly Haven CC0 的 PBR 貼圖（與其他賽道相同來源），陡坡混入長苔的岩石
  const gm = cfg.groundMeters;
  const gset = pbrSet(cfg.ground);
  const rset = pbrSet('mossy_rock');
  for (const t of [gset.map, gset.normalMap, gset.arm, rset.map, rset.normalMap, rset.arm]) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
  }
  const rep = [(x1 - x0) / gm, (z1 - z0) / gm];
  gset.map.repeat.set(...rep); gset.normalMap.repeat.set(...rep); gset.arm.repeat.set(...rep);
  const rockRep = gm / 3.2;
  const tmat = new THREE.MeshStandardMaterial({ map: gset.map, normalMap: gset.normalMap, roughnessMap: gset.arm, aoMap: gset.arm, vertexColors: true, roughness: 1 });
  tmat.normalScale.set(1.1, 1.1);
  tmat.onBeforeCompile = (shader) => {
    shader.uniforms.rockMap = { value: rset.map };
    shader.uniforms.rockNor = { value: rset.normalMap };
    shader.uniforms.rockArm = { value: rset.arm };
    shader.uniforms.rockRep = { value: rockRep };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTerrN;')
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nvTerrN = objectNormal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTerrN;\nuniform sampler2D rockMap;\nuniform sampler2D rockNor;\nuniform sampler2D rockArm;\nuniform float rockRep;')
      .replace('#include <map_fragment>', `#include <map_fragment>
      float terrSlope = 1.0 - abs(normalize(vTerrN).y);
      float rockK = smoothstep(0.22, 0.5, terrSlope);
      vec4 rockTex = texture2D(rockMap, vMapUv * rockRep);
      diffuseColor.rgb = mix(diffuseColor.rgb, rockTex.rgb * 0.9, rockK);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
      roughnessFactor = mix(roughnessFactor, texture2D(rockArm, vMapUv * rockRep).g, rockK);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      {
        vec3 rockN = texture2D(rockNor, vMapUv * rockRep).xyz * 2.0 - 1.0;
        normal = normalize(mix(normal, normalize(normal + tbn * vec3(rockN.xy * 1.3, 0.0)), rockK));
      }`);
  };
  const terrain = new THREE.Mesh(geo, tmat);
  terrain.receiveShadow = true;
  group.add(terrain);

  // 湖
  if (lake) {
    const water = new THREE.Mesh(
      new THREE.CircleGeometry(lake.r * 1.25, 64),
      new THREE.MeshStandardMaterial({ color: cfg.dusk ? 0x24384a : 0x1f4d66, roughness: 0.28, metalness: 0.05, envMapIntensity: 0.45 }),
    );
    water.rotation.x = -Math.PI / 2;
    water.position.set(lake.x, -0.45 + (track.hasElevation ? track.heightAtS(track.nearest(lake.x, lake.z).s) : 0), lake.z);
    group.add(water);
  }

  // 柏油路面
  return { heightAt, cfg, bounds: b, roadEdge, lake };
}

// ---------- 樹木：實體幾何（針葉樹用層疊錐形樹冠，闊葉樹與白樺用團簇樹冠） ----------
function mergeGeos(geos) {
  const pos = [], nor = [], col = [], uv = [];
  for (const { g, color } of geos) {
    const ng = g.index ? g.toNonIndexed() : g;
    const n = ng.attributes.position.count;
    pos.push(...ng.attributes.position.array);
    nor.push(...ng.attributes.normal.array);
    if (ng.attributes.uv) uv.push(...ng.attributes.uv.array); else for (let i = 0; i < n; i++) uv.push(0, 0);
    const c = new THREE.Color(color ?? 0xffffff);
    for (let i = 0; i < n; i++) col.push(c.r, c.g, c.b);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return out;
}

// 針葉樹冠的一層：錐形，底緣做成不規則的下垂枝
function coniferTier(radius, height, y, seed, droop = 0.35) {
  const g = new THREE.ConeGeometry(radius, height, 11, 3, true);
  const p = g.attributes.position;
  const rnd = seededRandom(seed);
  const jitter = [];
  for (let i = 0; i < 12; i++) jitter.push(rnd());
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), yy = p.getY(i), z = p.getZ(i);
    const ang = Math.atan2(z, x);
    const k = Math.floor(((ang + Math.PI) / (Math.PI * 2)) * 11) % 11;
    const rel = (yy + height / 2) / height; // 0 底部 1 頂
    const rr = 1 + (jitter[k] - 0.5) * 0.35 * (1 - rel);
    p.setX(i, x * rr);
    p.setZ(i, z * rr);
    if (rel < 0.05) p.setY(i, yy - jitter[(k + 3) % 11] * droop);
  }
  g.computeVertexNormals();
  g.translate(0, y + height / 2, 0);
  return g;
}

function coniferCrown(kind) {
  const geos = [];
  const tiers = kind === 'larch' ? 8 : 9;
  const base = kind === 'larch' ? 2.3 : 2.2;
  const top = kind === 'larch' ? 14.5 : 13.5;
  const bottom = kind === 'larch' ? 3.2 : 2.4;
  const dark = kind === 'larch' ? 0x6f8f3e : 0x1f4426;
  const light = kind === 'larch' ? 0x9ab454 : 0x3b6a34;
  for (let t = 0; t < tiers; t++) {
    const f = t / (tiers - 1);
    const y = bottom + f * (top - bottom - 1.6);
    const r = base * (1 - f * 0.82) + 0.25;
    const h = (top - bottom) / tiers * 2.1;
    const c = new THREE.Color(dark).lerp(new THREE.Color(light), f * 0.8 + (t % 2) * 0.1);
    geos.push({ g: coniferTier(r, h, y, 17 + t * 7 + (kind === 'larch' ? 100 : 0)), color: c.getHex() });
  }
  return mergeGeos(geos);
}

// 簡化樹冠（賽車遊戲不需要寫實樹林）：針葉樹用兩層低面數錐形，闊葉樹／白樺用一個低面數團塊
function simpleCrown(kind) {
  if (kind === 'cedar' || kind === 'larch') {
    const dark = kind === 'larch' ? 0x6f8f3e : 0x1f4426;
    const light = kind === 'larch' ? 0x9ab454 : 0x3b6a34;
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
  return mergeGeos([{ g, color: kind === 'birch' ? 0x7ea843 : 0x3f6b2c }]);
}

function blobCrown(kind) {
  const geos = [];
  const rnd = seededRandom(kind === 'birch' ? 71 : 72);
  const blobs = kind === 'birch' ? 5 : 7;
  const cy = kind === 'birch' ? 6.2 : 5.0;
  const spread = kind === 'birch' ? 1.3 : 2.0;
  for (let i = 0; i < blobs; i++) {
    const r = (kind === 'birch' ? 1.3 : 1.9) * (0.75 + rnd() * 0.5);
    const g = new THREE.IcosahedronGeometry(r, 1);
    const p = g.attributes.position;
    for (let k = 0; k < p.count; k++) {
      const f = 0.86 + rnd() * 0.28;
      p.setXYZ(k, p.getX(k) * f, p.getY(k) * f * 0.85, p.getZ(k) * f);
    }
    g.computeVertexNormals();
    const a = (i / blobs) * Math.PI * 2 + rnd();
    const d = i === 0 ? 0 : spread * (0.6 + rnd() * 0.5);
    g.translate(Math.cos(a) * d, cy + (i === 0 ? 0.8 : (rnd() - 0.4) * 1.4), Math.sin(a) * d);
    const base = kind === 'birch' ? new THREE.Color(0x7ea843) : new THREE.Color(0x3f6b2c);
    base.offsetHSL(0, 0, (rnd() - 0.5) * 0.08);
    geos.push({ g, color: base.getHex() });
  }
  return mergeGeos(geos);
}

function trunkGeo(kind) {
  if (kind === 'birch') {
    const g = new THREE.CylinderGeometry(0.09, 0.15, 6.4, 7);
    g.translate(0, 3.2, 0);
    return g;
  }
  const h = kind === 'broad' ? 3.6 : 6.0;
  const g = new THREE.CylinderGeometry(kind === 'broad' ? 0.16 : 0.14, kind === 'broad' ? 0.28 : 0.3, h, 7);
  g.translate(0, h / 2, 0);
  return g;
}

function birchBarkTexture() {
  return cached('birchBark', () => canvasTex(64, 128, (g, w, h) => {
    g.fillStyle = '#e8e6de'; g.fillRect(0, 0, w, h);
    const rnd = seededRandom(12);
    for (let i = 0; i < 40; i++) {
      g.fillStyle = 'rgba(40,36,32,0.75)';
      g.fillRect(rnd() * w, rnd() * h, 4 + rnd() * 12, 1 + rnd() * 2);
    }
  }));
}

export function addForest(group, track, info) {
  const { heightAt, cfg, bounds: b, roadEdge, lake } = info;
  const rnd = seededRandom(cfg.seed + 55);
  const lists = { cedar: [], larch: [], broad: [], birch: [] };
  // 稀疏的路旁樹林：只種在道路兩側 band 範圍內，間距加大，總數控制在數百到一兩千棵
  const area = { x0: b.minX - 60, x1: b.maxX + 60, z0: b.minZ - 60, z1: b.maxZ + 60 };
  const spacing = 13.0;
  const band = 42;
  for (let x = area.x0; x < area.x1; x += spacing) {
    for (let z = area.z0; z < area.z1; z += spacing) {
      const px = x + (rnd() - 0.5) * spacing * 0.9, pz = z + (rnd() - 0.5) * spacing * 0.9;
      const n = track.nearest(px, pz);
      if (n.dist < roadEdge + 2.4 || n.dist > roadEdge + band) continue;
      if (lake && Math.hypot(px - lake.x, pz - lake.z) < lake.r * 1.22) continue;
      let skip = 0.12;
      // 濕原與湖畔草地：樹木稀疏
      if (cfg.wetland) {
        const wd = Math.hypot(px - cfg.wetland.x, pz - cfg.wetland.z);
        skip = Math.max(skip, 1 - smoothstep(cfg.wetland.r * 0.55, cfg.wetland.r * 1.05, wd) * 0.9);
      }
      if (cfg.meadow) {
        const md = Math.hypot(px - cfg.meadow.x, pz - cfg.meadow.z);
        skip = Math.max(skip, 1 - smoothstep(cfg.meadow.r * 0.6, cfg.meadow.r * 1.1, md) * 0.82);
      }
      if (cfg.peak) {
        const pd = Math.hypot(px - cfg.peak.x, pz - cfg.peak.z);
        if (pd < cfg.peak.r * 0.3) continue; // 山頂附近不長樹
      }
      if (lake && n.dist < 40) {
        // 從賽道望向湖的視線走廊不種樹，讓湖與山峰看得到
        const vx = lake.x - px, vz = lake.z - pz;
        const nn = track.nearest(px, pz);
        const q = track.pointAtS(nn.s);
        const wx = lake.x - q.x, wz = lake.z - q.z;
        const wl = Math.hypot(wx, wz) || 1;
        const ahead = ((px - q.x) * wx + (pz - q.z) * wz) / wl;
        const side = Math.abs((px - q.x) * wz - (pz - q.z) * wx) / wl;
        if (ahead > 0 && ahead < wl + (cfg.peak ? 30 : 0) && side < 16) continue;
      }
      if (rnd() < skip) continue;
      const y = heightAt(px, pz);
      const s = 0.8 + rnd() * 0.55;
      const item = { x: px, y: y - 0.15, z: pz, s, rot: rnd() * Math.PI * 2, shade: 0.8 + rnd() * 0.35 };
      const r = rnd();
      const sp = cfg.species;
      let kind = 'cedar';
      if (r < sp.cedar) kind = 'cedar';
      else if (r < sp.cedar + sp.larch) kind = 'larch';
      else if (r < sp.cedar + sp.larch + sp.birch) kind = 'birch';
      else kind = 'broad';
      lists[kind].push(item);
    }
  }

  const bark = new THREE.MeshStandardMaterial({ map: barkTexture(), roughness: 0.95 });
  const birchBark = new THREE.MeshStandardMaterial({ map: birchBarkTexture(), roughness: 0.8 });
  const dummy = new THREE.Object3D();
  const col = new THREE.Color();
  for (const kind of Object.keys(lists)) {
    const items = lists[kind];
    if (!items.length) continue;
    const crownGeo = simpleCrown(kind);
    const crownMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, flatShading: kind !== 'broad' && kind !== 'birch' });
    const trunks = new THREE.InstancedMesh(trunkGeo(kind), kind === 'birch' ? birchBark : bark, items.length);
    const crowns = new THREE.InstancedMesh(crownGeo, crownMat, items.length);
    items.forEach((c, i) => {
      dummy.position.set(c.x, c.y, c.z);
      dummy.rotation.set(0, c.rot, 0);
      dummy.scale.set(c.s, c.s * (0.92 + rnd() * 0.2), c.s);
      dummy.updateMatrix();
      trunks.setMatrixAt(i, dummy.matrix);
      crowns.setMatrixAt(i, dummy.matrix);
      col.setScalar(c.shade);
      crowns.setColorAt(i, col);
    });
    // 觸控裝置不讓樹林投影，減少陰影貼圖的繪製量
    crowns.castShadow = !(typeof matchMedia === 'function' && (matchMedia('(pointer: coarse)').matches || 'ontouchstart' in globalThis));
    trunks.castShadow = false;
    group.add(trunks, crowns);
  }
}

// 天空圓頂：山道不使用 HDR 當背景（避免出現無關的建築），改用原創漸層天空
export function addSkyDome(scene, env) {
  const dusk = env === 'akina';
  const geo = new THREE.SphereGeometry(760, 32, 16);
  const pos = geo.attributes.position;
  const col = [];
  const zenith = new THREE.Color(dusk ? 0x3d4f7a : 0x4f86c6);
  const mid = new THREE.Color(dusk ? 0xd98a62 : 0x9fc0e0);
  const horizon = new THREE.Color(dusk ? 0xf6c58a : 0xdde8f0);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const h = pos.getY(i) / 760;
    if (h >= 0) {
      const t = Math.pow(Math.min(1, h), 0.55);
      c.copy(horizon).lerp(mid, Math.min(1, t * 1.6)).lerp(zenith, Math.max(0, t - 0.35) / 0.65);
    } else c.copy(horizon);
    col.push(c.r, c.g, c.b);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const dome = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, depthWrite: false, fog: false }));
  dome.renderOrder = -10;
  dome.frustumCulled = false;
  scene.add(dome);
  return dome;
}

function mergePlanes(geos) {
  // 小型合併：把多個非索引化面片合成一個 geometry
  const pos = [], nor = [], uv = [];
  for (const g of geos) {
    const ng = g.index ? g.toNonIndexed() : g;
    pos.push(...ng.attributes.position.array);
    nor.push(...ng.attributes.normal.array);
    uv.push(...ng.attributes.uv.array);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return out;
}

// 遠處山稜線：環狀山壁，用頂點色做出樹林與遠霧
export function addDistantRidges(group, track, info) {
  const { cfg, bounds: b } = info;
  const noise = makeNoise(cfg.seed + 300);
  for (const [radius, baseH, amp, fade] of [[420, 20, 70, 0.0], [560, 40, 110, 0.35], [720, 60, 150, 0.6]]) {
    const seg = 220;
    const pos = [], col = [], idx = [];
    const sky = new THREE.Color(cfg.dusk ? 0xd8a080 : 0xc8d6e4);
    const hill = new THREE.Color().setRGB(...cfg.hillTint);
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const h = baseH + fbm(noise, Math.cos(a) * 2.2 + 5 + radius * 0.001, Math.sin(a) * 2.2 + 5, 4) * amp;
      const x = b.cx + Math.cos(a) * radius, z = b.cz + Math.sin(a) * radius;
      pos.push(x, -30, z, x, h, z);
      const c = hill.clone().lerp(sky, fade);
      col.push(c.r * 0.6, c.g * 0.6, c.b * 0.6, c.r, c.g, c.b);
    }
    for (let i = 0; i < seg; i++) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: false }));
    group.add(m);
  }
}

// 山道護欄、白色邊線、反光導標
export function addMountainRoadside(group, track, shoulder) {
  const hw = track.halfWidth;
  const n = track.n;
  const strip = (l0, l1, y, mat) => {
    const pos = [], uv = [], idx = [];
    for (let i = 0; i <= (track.open ? n - 1 : n); i++) {
      const k = i % n;
      const nx = -track.tz[k], nz = track.tx[k];
      const ey = track.hasElevation ? track.elev[k] : 0;
      pos.push(track.x[k] + nx * l0, y + ey, track.z[k] + nz * l0, track.x[k] + nx * l1, y + ey, track.z[k] + nz * l1);
      uv.push(0, track.s[i], 1, track.s[i]);
    }
    for (let i = 0; i < n; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, mat);
    m.receiveShadow = true;
    group.add(m);
  };
  const lineMat = new THREE.MeshStandardMaterial({ color: 0xe6e4da, roughness: 0.75 });
  for (const s of [-1, 1]) strip(s * (hw - 0.05) - 0.075, s * (hw - 0.05) + 0.075, 0.017, lineMat);

  // 中央虛線（黃色，日本山道常見的中央線）
  {
    const dashMat = new THREE.MeshStandardMaterial({ color: 0xd9a93a, roughness: 0.75 });
    const count = Math.floor(track.length / 8);
    const geo = new THREE.PlaneGeometry(0.15, 4.0);
    geo.rotateX(-Math.PI / 2);
    const dashes = new THREE.InstancedMesh(geo, dashMat, count);
    const d = new THREE.Object3D();
    for (let i = 0; i < count; i++) {
      const p = track.pointAtS(i * 8 + 2);
      d.position.set(p.x, 0.017 + track.heightAtS(i * 8 + 2), p.z);
      d.rotation.set(0, p.heading, 0);
      if (track.hasElevation) d.rotateX(Math.atan(track.gradeAtS(i * 8 + 2)));
      d.updateMatrix();
      dashes.setMatrixAt(i, d.matrix);
    }
    group.add(dashes);
  }

  // 路肩碎石
  const gravel = forestFloorTexture(77, { moss: [110, 104, 94], grass: [128, 122, 110], dirt: [96, 90, 80] });
  gravel.repeat.set(1, 1);
  const gravelMat = new THREE.MeshStandardMaterial({ map: gravel, roughness: 1 });
  for (const s of [-1, 1]) {
    const l0 = s * (hw + shoulder), l1 = s * (hw + shoulder + 0.55);
    strip(Math.min(l0, l1), Math.max(l0, l1), 0.008, gravelMat);
  }

  // 白色鋼管護欄（山道常見的雙橫桿護欄）
  const railMat = new THREE.MeshStandardMaterial({ color: 0xe4e6e4, metalness: 0.35, roughness: 0.45 });
  const postMat = new THREE.MeshStandardMaterial({ color: 0xd8dad8, metalness: 0.3, roughness: 0.5 });
  for (const s of [-1, 1]) {
    const lat = s * (hw + shoulder + 0.5);
    for (const y of [0.42, 0.74]) {
      const pos = [], idx = [];
      const h = 0.045;
      // 方形管：用四面
      const ring = [[-h, -h], [h, -h], [h, h], [-h, h]];
      for (let i = 0; i <= (track.open ? n - 1 : n); i++) {
        const k = i % n;
        const nx = -track.tz[k], nz = track.tx[k];
        const ey = track.hasElevation ? track.elev[k] : 0;
        for (const [ox, oy] of ring) pos.push(track.x[k] + nx * (lat + ox), y + oy + ey, track.z[k] + nz * (lat + ox));
      }
      for (let i = 0; i < n; i++) {
        for (let e = 0; e < 4; e++) {
          const a = i * 4 + e, b2 = i * 4 + (e + 1) % 4, c = a + 4, d = b2 + 4;
          idx.push(a, c, b2, b2, c, d);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, railMat);
      m.castShadow = true;
      group.add(m);
    }
    const count = Math.floor(track.length / 2.2);
    const posts = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.045, 0.045, 0.86, 8), postMat, count);
    const d = new THREE.Object3D();
    for (let i = 0; i < count; i++) {
      const p = track.pointAtS((i / count) * track.length, lat);
      d.position.set(p.x, 0.4 + track.heightAtS((i / count) * track.length), p.z);
      d.rotation.set(0, 0, 0);
      d.updateMatrix();
      posts.setMatrixAt(i, d.matrix);
    }
    posts.castShadow = true;
    group.add(posts);

    // 導標：白色柱身 + 橙色反光
    const del = Math.floor(track.length / 12);
    const dGeo = new THREE.BoxGeometry(0.09, 0.8, 0.09);
    const dMesh = new THREE.InstancedMesh(dGeo, new THREE.MeshStandardMaterial({ color: 0xf0f0ea, roughness: 0.5 }), del);
    const rGeo = new THREE.BoxGeometry(0.095, 0.12, 0.095);
    const rMesh = new THREE.InstancedMesh(rGeo, new THREE.MeshStandardMaterial({ color: 0xe0701a, emissive: 0x5a2404, roughness: 0.35 }), del);
    for (let i = 0; i < del; i++) {
      const p = track.pointAtS((i / del) * track.length + 5, s * (hw + shoulder + 0.25));
      const dey = track.heightAtS((i / del) * track.length + 5);
      d.position.set(p.x, 0.4 + dey, p.z); d.rotation.set(0, p.heading, 0); d.updateMatrix();
      dMesh.setMatrixAt(i, d.matrix);
      d.position.y = 0.66 + dey; d.updateMatrix();
      rMesh.setMatrixAt(i, d.matrix);
    }
    group.add(dMesh, rMesh);
  }
}
