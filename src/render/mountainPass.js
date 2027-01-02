import * as THREE from 'three';
import { pbrSet, loadCutoutTex, loadTex } from './assets.js';

// 山道沉浸強化（秋名山、赤城山）：只做視覺，不改模擬與碰撞
// 1. 靠山側：岩壁切坡、護坡水泥格框（菱形格）、間知石擋土牆分段交替，上方覆土與灌木
// 2. 谷側：護欄外陡降的谷坡（岩土裸露）＋濃密林緣（近 3D 樹、遠十字卡片）
// 3. 遠景：既有三層遠山之外，加上山腳聚落與谷地薄霧帶；赤城另加大沼湖面遠景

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

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
function smoothstep(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

function canvasTexture(w, h, draw, repeat = true) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// 護坡水泥格框的底面：格內填土植草、局部裸露混凝土（格梁改由 3D 幾何構成，才有厚度與陰影）
function cribTexture(seed) {
  // 日式法枠：風化灰混凝土梁（約 1.8 m 格），格內植草與苔，低對比
  return canvasTexture(512, 512, (g, w, h) => {
    const rnd = seededRandom(seed);
    g.fillStyle = '#4d5a36';
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 7000; i++) {
      const x = rnd() * w, y = rnd() * h;
      const v = rnd();
      g.fillStyle = v < 0.3 ? 'rgba(52,68,34,0.5)' : v < 0.6 ? 'rgba(78,96,46,0.42)' : v < 0.82 ? 'rgba(96,92,62,0.36)' : 'rgba(120,116,96,0.25)';
      g.beginPath();
      g.ellipse(x, y, 2 + rnd() * 7, 2 + rnd() * 5, rnd() * 3, 0, Math.PI * 2);
      g.fill();
    }
    // 一張貼圖 7.2 m，四格 → 每格 1.8 m；菱形（對角）格框
    const period = 128;
    const beam = (color, width, shift) => {
      g.strokeStyle = color;
      g.lineWidth = width;
      g.lineCap = 'butt';
      for (const dir of [1, -1]) {
        for (let k = -6; k <= 10; k++) {
          const x0 = k * period + shift;
          g.beginPath();
          g.moveTo(x0, 0);
          g.lineTo(x0 + dir * 512, 512);
          g.stroke();
        }
      }
    };
    beam('rgba(28,30,24,0.35)', 20, 4); // 梁邊陰影
    beam('#8b887f', 15, 0); // 風化混凝土
    beam('#9a978e', 6, -2); // 梁頂較亮面
    // 混凝土污漬
    for (let i = 0; i < 900; i++) {
      const x = rnd() * w, y = rnd() * h;
      g.fillStyle = 'rgba(60,58,50,' + (0.05 + rnd() * 0.12).toFixed(2) + ')';
      g.fillRect(x, y, 2 + rnd() * 6, 2 + rnd() * 6);
    }
  });
}

// 岩壁：層理與裂縫
function cliffTexture(seed) {
  return canvasTexture(512, 512, (g, w, h) => {
    const rnd = seededRandom(seed);
    g.fillStyle = '#6b6862';
    g.fillRect(0, 0, w, h);
    // 水平層理
    let y = 0;
    while (y < h) {
      const bh = 18 + rnd() * 46;
      const tone = 84 + Math.floor(rnd() * 46);
      g.fillStyle = 'rgb(' + tone + ',' + (tone - 3) + ',' + (tone - 10) + ')';
      g.fillRect(0, y, w, bh);
      g.fillStyle = 'rgba(30,28,26,0.45)';
      g.fillRect(0, y + bh - 2, w, 2 + rnd() * 2);
      y += bh;
    }
    // 垂直節理
    for (let i = 0; i < 46; i++) {
      const x = rnd() * w;
      const y0 = rnd() * h;
      const len = 30 + rnd() * 120;
      g.strokeStyle = 'rgba(28,26,24,' + (0.25 + rnd() * 0.35).toFixed(2) + ')';
      g.lineWidth = 1 + rnd() * 2.2;
      g.beginPath();
      g.moveTo(x, y0);
      g.lineTo(x + (rnd() - 0.5) * 14, y0 + len);
      g.stroke();
    }
    // 岩塊明暗
    for (let i = 0; i < 160; i++) {
      const x = rnd() * w, yy = rnd() * h;
      g.fillStyle = rnd() < 0.5 ? 'rgba(40,38,34,0.16)' : 'rgba(220,216,205,0.14)';
      g.beginPath();
      g.ellipse(x, yy, 8 + rnd() * 26, 5 + rnd() * 14, rnd(), 0, Math.PI * 2);
      g.fill();
    }
    // 苔與滲水痕
    for (let i = 0; i < 70; i++) {
      const x = rnd() * w;
      g.fillStyle = 'rgba(62,84,42,' + (0.12 + rnd() * 0.25).toFixed(2) + ')';
      g.fillRect(x, rnd() * h * 0.5, 4 + rnd() * 16, 30 + rnd() * 160);
    }
  });
}

// 谷坡裸露岩土
function slopeTexture(seed) {
  return canvasTexture(256, 256, (g, w, h) => {
    const rnd = seededRandom(seed);
    g.fillStyle = '#5b5a3e';
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 1800; i++) {
      const v = rnd();
      g.fillStyle = v < 0.35 ? 'rgba(52,64,34,0.5)' : v < 0.6 ? 'rgba(96,86,60,0.5)' : v < 0.82 ? 'rgba(120,116,104,0.45)' : 'rgba(40,46,30,0.45)';
      g.fillRect(rnd() * w, rnd() * h, 2 + rnd() * 6, 2 + rnd() * 4);
    }
  });
}

function crossedCard(w, h) {
  const p1 = new THREE.PlaneGeometry(w, h);
  p1.translate(0, h * 0.48, 0);
  const p2 = p1.clone();
  p2.rotateY(Math.PI / 2);
  const a = p1.toNonIndexed(), b = p2.toNonIndexed();
  const pos = new Float32Array(a.attributes.position.array.length * 2);
  pos.set(a.attributes.position.array, 0);
  pos.set(b.attributes.position.array, a.attributes.position.array.length);
  const uv = new Float32Array(a.attributes.uv.array.length * 2);
  uv.set(a.attributes.uv.array, 0);
  uv.set(b.attributes.uv.array, a.attributes.uv.array.length);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.computeVertexNormals();
  return geo;
}

// 低面數杉樹（近景林緣用）：樹幹 + 三層錐形樹冠
function cedarLowPoly() {
  const parts = [];
  const trunk = new THREE.CylinderGeometry(0.16, 0.24, 3.2, 5);
  trunk.translate(0, 1.6, 0);
  parts.push({ g: trunk.toNonIndexed(), c: [0.30, 0.21, 0.14] });
  const tiers = [
    [2.5, 4.2, 2.2],
    [2.0, 4.0, 5.0],
    [1.35, 3.8, 7.6],
  ];
  for (const [r, hh, y] of tiers) {
    const cone = new THREE.ConeGeometry(r, hh, 7);
    cone.translate(0, y + hh * 0.5, 0);
    parts.push({ g: cone.toNonIndexed(), c: [1, 1, 1] });
  }
  let total = 0;
  for (const p of parts) total += p.g.attributes.position.count;
  const pos = new Float32Array(total * 3);
  const col = new Float32Array(total * 3);
  let off = 0;
  for (const p of parts) {
    pos.set(p.g.attributes.position.array, off * 3);
    for (let i = 0; i < p.g.attributes.position.count; i++) {
      col[(off + i) * 3] = p.c[0];
      col[(off + i) * 3 + 1] = p.c[1];
      col[(off + i) * 3 + 2] = p.c[2];
    }
    off += p.g.attributes.position.count;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.computeVertexNormals();
  return geo;
}

class GeoBuf {
  constructor() { this.pos = []; this.uv = []; this.col = []; this.idx = []; }
  get count() { return this.pos.length / 3; }
  vert(x, y, z, u, v, c) {
    this.pos.push(x, y, z);
    this.uv.push(u, v);
    this.col.push(c[0], c[1], c[2]);
    return this.count - 1;
  }
  tri(a, b, c) { this.idx.push(a, b, c); }
  quad(a, b, c, d) { this.idx.push(a, b, c, b, d, c); }
  build() {
    if (!this.idx.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

export function buildMountainPass(group, track, data, cfg, { shoulder, cullGroups, triOverlapsRoad }) {
  const env = track.def.env;
  const envName = env;
  const hw = track.halfWidth;
  const roadEdge = hw + shoulder; // 路肩外緣
  const stations = data.stations;
  const mobile = (typeof matchMedia === 'function') && (matchMedia('(pointer: coarse)').matches || Math.min(innerWidth, innerHeight) < 500);
  const noise = makeNoise(cfg.seed + 4242);
  const noiseB = makeNoise(cfg.seed + 777);
  const rnd = seededRandom(cfg.seed + 31337);
  const roadYAt = (n) => (track.hasElevation ? track.heightAtS(n.s) : 0);

  // 判斷某點是否侵入任一車道（含路肩）範圍：髮夾彎內側或相鄰路段
  const clearOfRoad = (x, z, y, margin) => {
    const n = track.nearest(x, z);
    if (n.dist >= roadEdge + margin) return true;
    // 低於鄰近路面很多的谷坡可以延伸，但高於路面的幾何一律擋在路外
    return y < roadYAt(n) - 2.2 && n.dist > hw * 0.2;
  };

  const mats = {
    cliff: new THREE.MeshStandardMaterial({ map: loadTex('tex/mountain/rock_wall_08_diff_1k.webp', { srgb: true }), normalMap: loadTex('tex/mountain/rock_wall_08_nor_1k.webp'), vertexColors: true, roughness: 0.96, metalness: 0, side: THREE.DoubleSide }),
    crib: new THREE.MeshStandardMaterial({ map: loadTex('tex/mountain/crib_houwaku_1k.webp', { srgb: true }), normalMap: loadTex('tex/mountain/crib_houwaku_nor_512.webp'), normalScale: new THREE.Vector2(0.85, 0.85), vertexColors: true, roughness: 0.98, metalness: 0, envMapIntensity: 0.25, side: THREE.DoubleSide }),
    slope: new THREE.MeshStandardMaterial({ map: envName === 'akina' ? loadTex('tex/mountain/forest_ground_05_diff_1k.webp', { srgb: true }) : slopeTexture(cfg.seed + 3), normalMap: envName === 'akina' ? loadTex('tex/mountain/forest_ground_05_nor_1k.webp') : null, vertexColors: true, roughness: 1, metalness: 0, side: THREE.DoubleSide }),
  };
  if (envName === 'akina') {
    const grassMap = loadTex('tex/leafy_grass_diff_1k.webp', { srgb: true });
    mats.slope.onBeforeCompile = (sh) => {
      sh.uniforms.uSlopeGrass = { value: grassMap };
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>' + String.fromCharCode(10) + 'uniform sampler2D uSlopeGrass;')
        .replace('#include <map_fragment>', '#include <map_fragment>' + String.fromCharCode(10) + [
          'float slopePatch = 0.5 + 0.5 * sin(vMapUv.x * 0.83 + sin(vMapUv.y * 0.61) * 1.8) * sin(vMapUv.y * 0.77 + 0.4);',
          'vec3 slopeGrassTex = texture2D(uSlopeGrass, vMapUv * 1.35).rgb;',
          'float slopeGrassLum = dot(slopeGrassTex, vec3(0.2126, 0.7152, 0.0722));',
          'vec3 slopeGrass = vec3(0.075, 0.125, 0.035) * clamp(0.65 + slopeGrassLum * 2.4, 0.55, 1.65);',
          'diffuseColor.rgb = mix(diffuseColor.rgb, slopeGrass, 0.58 + slopePatch * 0.27);'
        ].join(String.fromCharCode(10)));
    };
    mats.slope.customProgramCacheKey = () => 'akinaSlopeGrassV3';
  }
  const stone = pbrSet('japanese_stone_wall');
  mats.stone = new THREE.MeshStandardMaterial({ map: stone.map, normalMap: stone.normalMap, vertexColors: true, roughness: 0.95, metalness: 0, side: THREE.DoubleSide });
  const conc = pbrSet('concrete_floor_02');
  mats.concrete = new THREE.MeshStandardMaterial({ map: conc.map, vertexColors: true, roughness: 0.95, metalness: 0, side: THREE.DoubleSide });

  // 連續路側材質：岩壁／法枠／石牆／地表四張貼圖，依頂點權重 aW 混合，樣式交界不再有材質斷線
  const contMat = (() => {
    const m = new THREE.MeshStandardMaterial({ map: mats.cliff.map, vertexColors: true, roughness: 0.97, metalness: 0, side: THREE.DoubleSide });
    const slopeMap = mats.slope.map;
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uTexRock = { value: mats.cliff.map };
      sh.uniforms.uTexCrib = { value: mats.crib.map };
      sh.uniforms.uTexStone = { value: mats.stone.map };
      sh.uniforms.uTexGround = { value: slopeMap };
      sh.uniforms.uTexGrass = { value: envName === 'akina' ? loadTex('tex/leafy_grass_diff_1k.webp', { srgb: true }) : slopeMap };
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 aW;\nvarying vec4 vW;\nattribute vec2 aSlopeUv;\nvarying vec2 vSlopeUv;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvW = aW;\nvSlopeUv = aSlopeUv;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec4 vW;\nvarying vec2 vSlopeUv;\nuniform sampler2D uTexRock;\nuniform sampler2D uTexCrib;\nuniform sampler2D uTexStone;\nuniform sampler2D uTexGround;\nuniform sampler2D uTexGrass;')
        .replace('#include <map_fragment>', [
          'vec4 cRock = texture2D(uTexRock, vMapUv * 0.72);',
          'vec4 cCrib = texture2D(uTexCrib, vSlopeUv);',
          'vec4 cStone = texture2D(uTexStone, vMapUv * 0.9);',
          'vec4 cGround = texture2D(uTexGround, vMapUv * 0.8);',
          envName === 'akina' ? 'vec3 gTex = texture2D(uTexGrass, vMapUv * 1.1).rgb; float gLum = dot(gTex, vec3(0.2126, 0.7152, 0.0722)); cGround.rgb = mix(cGround.rgb, vec3(0.075, 0.125, 0.035) * clamp(0.65 + gLum * 2.4, 0.55, 1.65), 0.7);' : '',
          'float wSum = max(1e-4, vW.x + vW.y + vW.z + vW.w);',
          'vec4 contTex = (cRock * vW.x + cCrib * vW.y + cStone * vW.z + cGround * vW.w) / wSum;',
          'diffuseColor *= contTex;',
        ].join('\n'));
    };
    m.customProgramCacheKey = () => 'mountainContinuousRoadsideV1' + envName;
    return m;
  })();

  // ---------- 沿線分段風格 ----------
  // 靠山側：rock 岩壁 / crib 水泥格框 / stone 石牆加上方格框
  const styleAt = (s, mSide) => {
    const n = fbm(noise, s * 0.011, mSide > 0 ? 1.7 : 8.3, 3);
    if (n < 0.50) return 'rock';
    if (n < 0.72) return 'crib';
    return 'stone';
  };

  // 每個 station、每一側，往外找可用的最大橫向距離（避免跨到別段路面）
  const lateralLimit = (st, side, want) => {
    let prev = 0;
    let prevDist = track.nearest(st.x + st.nx * side * roadEdge, st.z + st.nz * side * roadEdge).dist;
    const steps = 8;
    for (let k = 1; k <= steps; k++) {
      const off = (want * k) / steps;
      const x = st.x + st.nx * side * (roadEdge + off);
      const z = st.z + st.nz * side * (roadEdge + off);
      const n = track.nearest(x, z);
      if (n.dist < roadEdge + 0.6 || n.dist < prevDist - 0.2) {
        return Math.max(0, prev - 0.3);
      }
      prev = off;
      prevDist = n.dist;
    }
    return want;
  };

  // 以實際坡面曲線累積貼圖座標；髮夾彎外側的坡面遠長於道路中心線
  const wallArc = { '-1': new Map(), '1': new Map() };
  for (const side of [-1, 1]) {
    let acc = 0, prev = null;
    for (const st of stations) {
      const x = st.x + st.nx * side * (roadEdge + 3.2);
      const z = st.z + st.nz * side * (roadEdge + 3.2);
      if (prev) {
        const dx = x - prev.x, dz = z - prev.z;
        const forward = dx * st.tx + dz * st.tz;
        if (forward > 0) acc += Math.hypot(dx, st.y - prev.y, dz);
      }
      wallArc[side].set(st, acc);
      prev = { x, y: st.y, z };
    }
  }
  const clears = (x, y, z) => {
    const n = track.nearest(x, z);
    return n.dist >= roadEdge + 0.15 || y < roadYAt(n) - 0.45;
  };
  const sampleWeights = [
    [1, 0, 0], [0, 1, 0], [0, 0, 1],
    [0.5, 0.5, 0], [0.5, 0, 0.5], [0, 0.5, 0.5],
    [1 / 3, 1 / 3, 1 / 3], [0.75, 0.25, 0], [0.25, 0.75, 0],
    [0.75, 0, 0.25], [0.25, 0, 0.75], [0, 0.75, 0.25], [0, 0.25, 0.75],
    [0.5, 0.25, 0.25], [0.25, 0.5, 0.25], [0.25, 0.25, 0.5],
  ];
  function filterRoadTriangles(buf) {
    const p = buf.pos, kept = [];
    for (let i = 0; i < buf.idx.length; i += 3) {
      const ids = [buf.idx[i], buf.idx[i + 1], buf.idx[i + 2]];
      let ok = true;
      for (const w of sampleWeights) {
        const x = p[ids[0] * 3] * w[0] + p[ids[1] * 3] * w[1] + p[ids[2] * 3] * w[2];
        const y = p[ids[0] * 3 + 1] * w[0] + p[ids[1] * 3 + 1] * w[1] + p[ids[2] * 3 + 1] * w[2];
        const z = p[ids[0] * 3 + 2] * w[0] + p[ids[1] * 3 + 2] * w[1] + p[ids[2] * 3 + 2] * w[2];
        if (!clears(x, y, z)) { ok = false; break; }
      }
      if (ok && triOverlapsRoad) {
        const a = ids[0] * 3, b = ids[1] * 3, c = ids[2] * 3;
        if (triOverlapsRoad(p[a], p[a + 1], p[a + 2], p[b], p[b + 1], p[b + 2], p[c], p[c + 1], p[c + 2], roadEdge, 0.45)) ok = false;
      }
      if (ok) kept.push(ids[0], ids[1], ids[2]);
    }
    buf.idx = kept;
  }

  // 新增樹木彼此保留間距，避免同一處樹冠重複堆疊
  const treeCells = new Map();
  const crowded = (x, z, spacing) => {
    const cx = Math.floor(x / 8), cz = Math.floor(z / 8);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const list = treeCells.get((cx + i) + ',' + (cz + j));
      if (list) for (const t of list) if (Math.hypot(t.x - x, t.z - z) < spacing) return true;
    }
    return false;
  };
  for (const t of data.trees) {
    const key = Math.floor(t.x / 8) + ',' + Math.floor(t.z / 8);
    if (!treeCells.has(key)) treeCells.set(key, []);
    treeCells.get(key).push(t);
  }

  // ---------- 連續路側剖面 ----------
  // 每一側沿道路以固定的剖面列掃掠成一條連續帶狀網格：
  //   路肩外緣 → 牆腳 → 牆面／切坡 → 牆頂 → 上方邊坡 → 埋入既有地形
  // 岩壁、法枠、石砌擋土牆不再是各自獨立的分段，而是同一剖面上以權重沿路平滑過渡（過渡約 10 m），
  // 山側與谷側之間也以權重過渡；剖面外緣一律接到地形高度，避免頂緣與地形之間出現斷差。
  class ContBuf {
    constructor() { this.pos = []; this.uv = []; this.suv = []; this.col = []; this.w = []; this.idx = []; }
    get count() { return this.pos.length / 3; }
    vert(x, y, z, u, v, su, sv, c, w) {
      this.pos.push(x, y, z); this.uv.push(u, v); this.suv.push(su, sv);
      this.col.push(c[0], c[1], c[2]); this.w.push(w[0], w[1], w[2], w[3]);
      return this.count - 1;
    }
    build() {
      if (!this.idx.length) return null;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
      g.setAttribute('aSlopeUv', new THREE.Float32BufferAttribute(this.suv, 2));
      g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
      g.setAttribute('aW', new THREE.Float32BufferAttribute(this.w, 4));
      g.setIndex(this.idx);
      g.computeVertexNormals();
      g.computeBoundingSphere();
      return g;
    }
  }

  const ROWS = 10;
  const contSide = {};
  {
    const lerp = (a, b, t) => a + (b - a) * t;
    // 沿弧長的盒狀平滑（半徑 m 公尺），資料依 s 遞增
    const smoothArr = (arr, ss, radius, passes = 2) => {
      let cur = arr.slice();
      for (let p = 0; p < passes; p++) {
        const out = new Array(cur.length);
        let lo = 0, hi = 0;
        for (let i = 0; i < cur.length; i++) {
          while (ss[lo] < ss[i] - radius) lo++;
          if (hi < i) hi = i;
          while (hi + 1 < cur.length && ss[hi + 1] <= ss[i] + radius) hi++;
          let sum = 0;
          for (let k = lo; k <= hi; k++) sum += cur[k];
          out[i] = sum / (hi - lo + 1);
        }
        cur = out;
      }
      return cur;
    };
    const ssAll = stations.map((st) => st.s);
    for (const side of [-1, 1]) {
      const N = stations.length;
      const msRaw = [], limRaw = [], styleRaw = [];
      for (const st of stations) {
        const ex = st.x + st.nx * side * (roadEdge + 0.3);
        const ez = st.z + st.nz * side * (roadEdge + 0.3);
        msRaw.push(data.mountainSide(ex, ez, { s: st.s, dist: roadEdge + 0.3 }));
        limRaw.push(lateralLimit(st, side, 24));
        styleRaw.push(styleAt(st.s, side));
      }
      const msS = smoothArr(msRaw, ssAll, 7, 2);
      // 可用寬度：先平滑再限制不超過原值，髮夾彎內側的收窄會漸進發生
      const limS0 = smoothArr(limRaw, ssAll, 5, 2);
      const limS = limS0.map((v, i) => Math.min(v, limRaw[i]));
      const wRock = smoothArr(styleRaw.map((s) => (s === 'rock' ? 1 : 0)), ssAll, 5, 2);
      const wCrib = smoothArr(styleRaw.map((s) => (s === 'crib' ? 1 : 0)), ssAll, 5, 2);
      const wStone = smoothArr(styleRaw.map((s) => (s === 'stone' ? 1 : 0)), ssAll, 5, 2);
      const cols = [];
      for (let i = 0; i < N; i++) {
        const st = stations[i];
        const vary = (k) => fbm(noiseB, st.s * 0.045 + k * 3.7, side * 2.1 + k, 3);
        const mtn = smoothstep(-0.2, 0.2, msS[i]);
        const lim = limS[i];
        const sumW = wRock[i] + wCrib[i] + wStone[i] || 1;
        const sR = wRock[i] / sumW, sC = wCrib[i] / sumW, sS = wStone[i] / sumW;
        const strength = smoothstep(0.12, 0.5, Math.abs(msS[i]));
        const Hr = (8.0 + vary(1) * 6.5) * (0.72 + 0.28 * strength);
        const Hc = (5.4 + vary(2) * 2.2) * (0.8 + 0.2 * strength);
        const Hs = 2.4 + vary(3) * 1.0;
        // 各樣式剖面：[橫向距離(自路肩外緣), 相對路面高度]
        const rock = [
          [0.05, -0.05], [1.0, -0.3], [1.35, -0.4],
          [1.15 + vary(4) * 0.7, Hr * 0.22], [1.55 + vary(5) * 1.1, Hr * 0.46], [1.25 + vary(6) * 0.9, Hr * 0.66],
          [1.9 + vary(7) * 1.3, Hr * 0.86], [3.2 + vary(8) * 1.2, Hr], [7.0, Hr * 1.08 + 0.8], [13.0, Hr * 1.14 + 2.6],
        ];
        const cribTop = 1.3 + Hc * 0.58;
        const crib = [
          [0.05, -0.05], [1.0, -0.25], [1.25, -0.3],
          [1.3, 0.5], [1.3 + Hc * 0.2, 0.5 + Hc * 0.34], [1.3 + Hc * 0.39, 0.5 + Hc * 0.67],
          [cribTop, 0.5 + Hc], [cribTop + 1.2, 0.85 + Hc], [cribTop + 3.4, 1.2 + Hc], [cribTop + 9.0, 1.8 + Hc + 1.6],
        ];
        const stone = [
          [0.05, -0.05], [1.0, -0.25], [1.15, -0.3],
          [1.25, Hs * 0.35], [1.35, Hs * 0.7], [1.5, Hs],
          [1.9, Hs + 0.05], [3.6, Hs + 1.6], [5.8, Hs + 3.2], [11.8, Hs + 4.4],
        ];
        const valley = [
          [0.05, -0.05], [0.35, -0.06], [0.95, -1.15],
          [1.7, null], [3.0, null], [5.0, null],
          [8.0, null], [12.0, null], [17.0, null], [23.0, null],
        ];
        const rows = [];
        let slopeDist = 0;
        let prevO = 0, prevY = 0;
        for (let r = 0; r < ROWS; r++) {
          let o = rock[r][0] * sR + crib[r][0] * sC + stone[r][0] * sS;
          let y;
          y = rock[r][1] * sR + crib[r][1] * sC + stone[r][1] * sS;
          // 外側列接到地形
          const terrAt = (off) => {
            const x = st.x + st.nx * side * (roadEdge + off);
            const z = st.z + st.nz * side * (roadEdge + off);
            return data.sampleH(x, z) - st.y;
          };
          if (r >= 8) {
            const t = terrAt(o);
            // 山側上方邊坡：取剖面高度與地形的較高者再往地形收，最後一列埋入地形
            const want = r === 8 ? Math.max(y, t + 0.3) : t - 0.35;
            const k = r === 8 ? 0.55 : 1;
            y = lerp(y, want, k);
          }
          // 與谷側剖面混合
          let vo = valley[r][0];
          let vy;
          if (r === 0) vy = -0.05;
          else if (r === 1) vy = -0.06;
          else if (r === 2) vy = Math.min(bankDropY(st, vo, st.x + st.nx * side * (roadEdge + vo), st.z + st.nz * side * (roadEdge + vo)) + 0.12, -1.15);
          else vy = bankDropY(st, vo, st.x + st.nx * side * (roadEdge + vo), st.z + st.nz * side * (roadEdge + vo)) + (r >= 8 ? 0.05 : 0.2);
          o = lerp(vo, o, mtn);
          y = lerp(vy, y, mtn);
          // 可用寬度限制：超出時把外側列壓回，保持單調不交叉
          const cap = Math.max(0.3, lim - 0.1);
          if (o > cap) o = cap;
          if (r > 0 && o < prevO) o = prevO;
          const x = st.x + st.nx * side * (roadEdge + o);
          const z = st.z + st.nz * side * (roadEdge + o);
          if (r > 0) slopeDist += Math.hypot(o - prevO, y - prevY);
          prevO = o; prevY = y;
          const sd = slopeDist;
          // 材質權重：牆面列依樣式，外圈為地表；谷側前段為岩土
          let w;
          const faceRow = r >= 2 && r <= 6;
          const topMix = r === 7 ? 0.45 : r >= 8 ? 1 : 0;
          if (r <= 1) {
            w = [0.15 * mtn, 0, 0, 0.85];
          } else {
            const face = [sR, sC, sS, 0];
            const ground = [0, 0, 0, 1];
            const mixT = faceRow ? (r === 6 ? 0.15 : 0) : topMix;
            w = face.map((f, k) => lerp(f, ground[k], mixT));
            if (r === 2) w = w.map((f, k) => lerp(f, k === 3 ? 0.6 : 0.4 * (k === 0 ? 1 : 0), 0.5));
          }
          if (mtn < 1) {
            const vw = r >= 2 && r <= 3 ? [0.8, 0, 0, 0.2] : [0.1, 0, 0, 0.9];
            w = w.map((f, k) => lerp(vw[k], f, mtn));
          }
          const arc = wallArc[side].get(st) ?? st.s;
          rows.push({
            x, y: st.y + y, z, o, ry: y, sd,
            u: arc / 6.0, v: (y + o) / 6.0,
            su: arc / 5.6, sv: (y - 0.5) * Math.hypot(1, 0.58) / 5.6,
            w,
          });
        }
        cols.push(rows);
      }
      // 外圈接到「貼路路堤」實際的高度（與 buildRoadBankChunks 同一公式），而不是 10 m 粗網格的 sampleH，
      // 否則帶狀網格頂緣與路堤之間會出現鋸齒與平台
      for (let i = 0; i < N; i++) {
        const st = stations[i];
        const rows = cols[i];
        const ex = st.x + st.nx * side * (roadEdge + 0.15);
        const ez = st.z + st.nz * side * (roadEdge + 0.15);
        const mSide = data.mountainSide(ex, ez, { s: st.s, dist: roadEdge + 0.15 });
        const up = smoothstep(0.05, 0.55, mSide);
        const down = smoothstep(0.05, 0.55, -mSide);
        const bankY = (o) => {
          const bankOff = Math.max(0, o - 0.15);
          const px = st.x + st.nx * side * (roadEdge + 0.15 + bankOff);
          const pz = st.z + st.nz * side * (roadEdge + 0.15 + bankOff);
          const wob = 0.8 + fbm(data.noise2, px * 0.05, pz * 0.05, 2) * 0.45;
          const cutH = up * cfg.cut * wob * smoothstep(0.4, 9.0, bankOff);
          const dropD = down * (cfg.drop * 1.35 * smoothstep(0.3, 4.0, bankOff) + cfg.drop * 1.25 * smoothstep(4.0, 15.0, bankOff));
          const localH = st.y - 0.04 + cutH - dropD;
          const blend = smoothstep(5.5, 26.0, bankOff);
          let py = localH * (1 - blend) + data.sampleH(px, pz) * blend;
          if (bankOff >= 37.9) py -= 1.2;
          return py;
        };
        const mtn = smoothstep(-0.2, 0.2, msS[i]);
        if (mtn > 0.5) {
          const y7 = rows[7].y;
          const b8 = bankY(rows[8].o) + 0.04;
          const b9 = bankY(rows[9].o) - 0.25;
          // 牆頂之後平順地接到路堤：第 8 列取牆頂延伸與路堤之間，第 9 列埋入路堤
          rows[8].y = lerp(y7, Math.max(b8, y7 - 0.6), 0.6) ;
          rows[8].y = Math.max(rows[8].y, b8);
          rows[9].y = Math.min(b9, rows[8].y - 0.05);
        } else {
          rows[9].y = Math.min(rows[9].y, bankY(rows[9].o) - 0.2);
        }
        // 重新累積坡面距離
        let sd = 0;
        for (let r = 1; r < ROWS; r++) {
          sd += Math.hypot(rows[r].o - rows[r - 1].o, rows[r].y - rows[r - 1].y);
          rows[r].sd = sd;
        }
      }
      // 沿路平滑外圈高度，避免逐站抖動
      for (const r of [8, 9]) {
        const sm = smoothArr(cols.map((c) => c[r].y), ssAll, 4, 1);
        for (let i = 0; i < N; i++) cols[i][r].y = sm[i];
      }
      // 貼圖座標沿用 c5d394a：u 用固定橫距的沿路弧長，v 用高度。
      // 逐列實際弧長與平行曲線弧長都會讓法枠格子被拉成斜紋，實測較差。
      for (const rows of cols) for (let r = 8; r < ROWS; r++) rows[r].v = (rows[r].ry + rows[r].o) / 6.0;
      contSide[side] = cols;
    }
  }

  const contColor = (r, mtnRows) => {
    // 頂點色：牆腳偏暗、上方偏亮，谷側略帶土色
    const shade = [0.62, 0.66, 0.72, 0.8, 0.86, 0.9, 0.92, 0.86, 0.8, 0.76][r];
    return [shade, shade, shade * 0.96];
  };

  function emitContinuousSide(buf, slice, side) {
    const cols = contSide[side];
    const i0 = stations.indexOf(slice[0]);
    for (let k = 0; k < slice.length - 1; k++) {
      const A = cols[i0 + k], B = cols[i0 + k + 1];
      if (!A || !B) continue;
      for (let r = 0; r < ROWS - 1; r++) {
        const a = A[r], b = B[r], c = A[r + 1], d = B[r + 1];
        // 外側列若侵入其他路段路面則略過該格（內側列仍保留，維持連續）
        if (r >= 2 && (!clearOfRoad(c.x, c.z, c.y, 0.3) || !clearOfRoad(d.x, d.z, d.y, 0.3))) continue;
        const ca = contColor(r), cb = contColor(r), cc = contColor(r + 1), cd = contColor(r + 1);
        const ia = buf.vert(a.x, a.y, a.z, a.u, a.v, a.su, a.sv, ca, a.w);
        const ib = buf.vert(b.x, b.y, b.z, b.u, b.v, b.su, b.sv, cb, b.w);
        const ic = buf.vert(c.x, c.y, c.z, c.u, c.v, c.su, c.sv, cc, c.w);
        const id = buf.vert(d.x, d.y, d.z, d.u, d.v, d.su, d.sv, cd, d.w);
        if (side === 1) buf.idx.push(ia, ic, ib, ib, ic, id);
        else buf.idx.push(ia, ib, ic, ib, id, ic);
      }
    }
  }

  const chunkLen = 160;
  let startIdx = 0;
  const forestNear = [];
  const forestFar = [];
  const extraTrees = [];
  const treeRnd = seededRandom(cfg.seed + 5150);
  const pickKind = () => {
    const r = treeRnd(); const sp = cfg.species;
    if (r < sp.cedar) return 'cedar';
    if (r < sp.cedar + sp.larch) return 'larch';
    if (r < sp.cedar + sp.larch + sp.birch) return 'birch';
    return 'broad';
  };
  const pushTree = (x, y, z, s, shade) => {
    const t = { x, y, z, s, sy: s * (0.95 + treeRnd() * 0.3), rot: treeRnd() * Math.PI * 2, kind: pickKind(), shade, passTree: true };
    if (crowded(x, z, mobile ? 6.0 : 4.8)) return;
    extraTrees.push(t);
    const key = Math.floor(x / 8) + ',' + Math.floor(z / 8);
    if (!treeCells.has(key)) treeCells.set(key, []);
    treeCells.get(key).push(t);
  };
  const bushItems = [];
  let cliffTris = 0;

  while (startIdx < stations.length - 1) {
    const sStart = stations[startIdx].s;
    let endIdx = startIdx + 1;
    while (endIdx < stations.length - 1 && stations[endIdx].s - sStart < chunkLen) endIdx++;
    const slice = stations.slice(startIdx, endIdx + 1);
    const bufs = { cliff: new GeoBuf(), crib: new GeoBuf(), stone: new GeoBuf(), slope: new GeoBuf(), concrete: new GeoBuf(), cont: new ContBuf() };

    for (const side of [-1, 1]) {
      // 以側向屬性分段：山側 or 谷側，取樣平滑避免抖動
      const info = slice.map((st) => {
        const ex = st.x + st.nx * side * (roadEdge + 0.3);
        const ez = st.z + st.nz * side * (roadEdge + 0.3);
        const ms = data.mountainSide(ex, ez, { s: st.s, dist: roadEdge + 0.3 });
        return { st, ms };
      });

      // 連續路側：整條以同一組剖面列沿道路掃掠，樣式以權重平滑過渡（見 buildContinuousRoadside）
      emitContinuousSide(bufs.cont, slice, side);
      // 林緣樹：谷側
      placeValleyTrees(info, side);
      placeMountainTopTrees(info, side);
    }

    const chunkGroup = new THREE.Group();
    for (const key of Object.keys(bufs)) {
      filterRoadTriangles(bufs[key]);
      const g = bufs[key].build();
      if (!g) continue;
      const m = new THREE.Mesh(g, key === 'cont' ? contMat : mats[key]);
      m.name = 'mountain-pass-' + key;
      m.receiveShadow = true;
      m.castShadow = false;
      chunkGroup.add(m);
      cliffTris += g.index.count / 3;
    }
    if (chunkGroup.children.length) {
      const mid = slice[Math.floor(slice.length / 2)];
      group.add(chunkGroup);
      cullGroups.push({ obj: chunkGroup, cx: mid.x, cy: mid.y, cz: mid.z, maxDist: 520 });
    }
    startIdx = endIdx;
  }

  // 山側剖面：依風格
  function buildMountainSide(bufs, A, B, side, ms) {
    const style = styleAt((A.st.s + B.st.s) * 0.5, side);
    const strength = smoothstep(0.12, 0.5, ms);
    for (const P of [A, B]) P.lim = lateralLimit(P.st, side, 16);
    if (A.lim < 2.2 || B.lim < 2.2) return; // 髮夾內側空間不足就不放
    const prof = profileFor(style, A, B, side, strength);
    emitStrip(bufs, prof, A, B, side);
  }

  function profileFor(style, A, B, side, strength) {
    // 回傳每一列：[橫向外推距離(自路肩外緣), 相對路面高度, 材質, 顏色]
    // 每一列的 o / y 依 station 各自變化，岩壁才會有凹凸與高低起伏
    const vary = (P, k) => fbm(noiseB, P.st.s * 0.045 + k * 3.7, side * 2.1 + k, 3);
    const rows = [];
    const push = (fn) => rows.push(fn);
    if (style === 'rock') {
      const H = (P) => (8.0 + vary(P, 1) * 6.5) * (0.72 + 0.28 * strength);
      push((P) => ({ o: 1.35, y: -0.4, m: 'cliff', c: [0.42, 0.42, 0.38] }));
      push((P) => ({ o: 1.15 + vary(P, 4) * 0.7, y: H(P) * 0.22, m: 'cliff', c: [0.62, 0.61, 0.56] }));
      push((P) => ({ o: 1.55 + vary(P, 5) * 1.1, y: H(P) * 0.46, m: 'cliff', c: [0.80, 0.78, 0.72] }));
      push((P) => ({ o: 1.25 + vary(P, 6) * 0.9, y: H(P) * 0.66, m: 'cliff', c: [0.70, 0.69, 0.63] }));
      push((P) => ({ o: 1.9 + vary(P, 7) * 1.3, y: H(P) * 0.86, m: 'cliff', c: [0.86, 0.84, 0.76] }));
      push((P) => ({ o: 3.2 + vary(P, 8) * 1.2, y: H(P) * 1.0, m: 'cliff', c: [0.62, 0.66, 0.52] }));
      push((P) => ({ o: 7.0, y: H(P) * 1.08 + 0.8, m: 'slope', c: envName === 'akina' ? [0.72, 0.80, 0.60] : [0.50, 0.60, 0.40] }));
      push((P) => ({ o: 13.0, y: H(P) * 1.14 + 2.6, m: 'slope', c: envName === 'akina' ? [0.68, 0.76, 0.56] : [0.44, 0.54, 0.36] }));
    } else if (style === 'crib') {
      const H = (P) => (5.4 + vary(P, 2) * 2.2) * (0.8 + 0.2 * strength);
      push((P) => ({ o: 1.2, y: -0.3, m: 'concrete', c: [0.62, 0.62, 0.60] }));
      push((P) => ({ o: 1.3, y: 0.5, m: 'concrete', c: [0.86, 0.85, 0.82] }));
      push((P) => ({ o: 1.3 + H(P) * 0.58, y: 0.5 + H(P), m: 'crib', c: [0.94, 0.95, 0.91], cribFace: true }));
      push((P) => ({ o: 1.3 + H(P) * 0.58 + 3.4, y: 1.2 + H(P), m: 'slope', c: envName === 'akina' ? [0.72, 0.80, 0.60] : [0.52, 0.60, 0.40] }));
      push((P) => ({ o: 1.3 + H(P) * 0.58 + 9.0, y: 1.8 + H(P) + 1.6, m: 'slope', c: envName === 'akina' ? [0.68, 0.76, 0.56] : [0.46, 0.55, 0.36] }));
    } else {
      const H = (P) => 2.4 + vary(P, 3) * 1.0;
      push((P) => ({ o: 1.15, y: -0.3, m: 'stone', c: [0.62, 0.62, 0.60] }));
      push((P) => ({ o: 1.5, y: H(P), m: 'stone', c: [0.92, 0.91, 0.88] }));
      push((P) => ({ o: 1.9, y: H(P) + 0.05, m: 'concrete', c: [0.88, 0.87, 0.84] }));
      push((P) => ({ o: 2.2 + 3.6, y: H(P) + 3.2, m: 'crib', c: [0.94, 0.95, 0.91], cribFace: true }));
      push((P) => ({ o: 2.2 + 3.6 + 6.0, y: H(P) + 4.4, m: 'slope', c: envName === 'akina' ? [0.70, 0.78, 0.58] : [0.48, 0.57, 0.38] }));
    }
    return rows;
  }

  function emitStrip(bufs, rows, A, B, side) {
    const cols = [];
    for (let r = 0; r < rows.length; r++) {
      const ids = [];
      for (const P of [A, B]) {
        const st = P.st;
        const rv = rows[r](P);
        // 保留原本貼合山坡的剖面，避免牆面退入既有地形
        const off = Math.min(rv.o, Math.max(1.0, P.lim));
        const ry = rv.y;
        const x = st.x + st.nx * side * (roadEdge + off);
        const z = st.z + st.nz * side * (roadEdge + off);
        const y = st.y + ry;
        const arc = wallArc[side].get(st);
        const u = arc / 6.0;
        const v = (ry + off) / 6.0;
        ids.push({ x, y, z, u, v, m: rv.m, c: rv.c, cribFace: rv.cribFace, off, ry, st });
      }
      cols.push(ids);
    }
    for (let r = 0; r < rows.length - 1; r++) {
      const m = cols[r + 1][0].m;
      const buf = bufs[m];
      const a = cols[r][0], b = cols[r][1], c = cols[r + 1][0], d = cols[r + 1][1];
      if (!clearOfRoad(c.x, c.z, c.y, 0.5) || !clearOfRoad(d.x, d.z, d.y, 0.5)) continue;
      let ua = a.u, va = a.v, ub = b.u, vb = b.v, uc = c.u, vc = c.v, ud = d.u, vd = d.v;
      if (cols[r + 1][0].cribFace) {
        // 格框貼圖：u 沿道路、v 沿坡面距離，格梁才會是直線且比例正確（一張貼圖 6.8 m）
        // 兩側共用沿坡面計算的連續座標；不同護坡樣式交接處也保持連續
        ua = wallArc[side].get(a.st) / 5.6; ub = wallArc[side].get(b.st) / 5.6; uc = ua; ud = ub;
        const slopeScale = Math.hypot(1, 0.58) / 5.6;
        va = (a.ry - 0.5) * slopeScale; vb = (b.ry - 0.5) * slopeScale;
        vc = (c.ry - 0.5) * slopeScale; vd = (d.ry - 0.5) * slopeScale;
      }
      const ia = buf.vert(a.x, a.y, a.z, ua, va, a.c);
      const ib = buf.vert(b.x, b.y, b.z, ub, vb, b.c);
      const ic = buf.vert(c.x, c.y, c.z, uc, vc, c.c);
      const id = buf.vert(d.x, d.y, d.z, ud, vd, d.c);
      buf.quad(ia, ib, ic, id);
    }
  }

  function bankDropY(st, off, x, z) {
    // 與加深後的谷側路堤一致，回傳相對路面的高度
    const d = cfg.drop;
    const bankOff = Math.max(0, off - 0.15);
    const dropD = d * 1.35 * smoothstep(0.3, 4.0, bankOff) + d * 1.25 * smoothstep(4.0, 15.0, bankOff);
    const localH = -0.04 - dropD;
    const blend = smoothstep(5.5, 26.0, bankOff);
    const targetH = data.sampleH(x, z) - st.y;
    let y = localH * (1 - blend) + targetH * blend;
    return y;
  }

  function buildValleySide(bufs, A, B, side, vs) {
    for (const P of [A, B]) P.lim = lateralLimit(P.st, side, 24);
    if (A.lim < 3 || B.lim < 3) return;
    // 護欄外：窄路肩 → 陡直的岩土切面 → 往下延伸的谷坡。貼在既有路堤上方一點點，確保看得到落差
    const rows = [
      { o: 0.35, dy: -0.02, c: [0.60, 0.58, 0.50], lip: true },
      { o: 0.95, dy: -0.55, c: [0.50, 0.47, 0.40] },
      { o: 1.7, dy: -0.2, c: [0.40, 0.38, 0.33] },
      { o: 3.0, dy: 0.1, c: envName === 'akina' ? [0.62, 0.64, 0.52] : [0.36, 0.35, 0.30] },
      { o: 5.0, dy: 0.1, c: envName === 'akina' ? [0.66, 0.70, 0.54] : [0.34, 0.36, 0.29] },
      { o: 8.0, dy: 0.1, c: envName === 'akina' ? [0.64, 0.70, 0.52] : [0.32, 0.36, 0.28] },
      { o: 12.0, dy: 0.1, c: [0.32, 0.38, 0.28] },
      { o: 17.0, dy: 0.05, c: envName === 'akina' ? [0.66, 0.72, 0.54] : [0.34, 0.40, 0.30] },
    ];
    const buf = bufs.slope;
    const rockBuf = bufs.cliff;
    const pts = rows.map((row) => [A, B].map((P) => {
      const st = P.st;
      const off = Math.min(row.o, Math.max(0.4, P.lim));
      const x = st.x + st.nx * side * (roadEdge + off);
      const z = st.z + st.nz * side * (roadEdge + off);
      let y;
      if (row.lip) y = st.y - 0.06;
      else y = st.y + bankDropY(st, off, x, z) + row.dy + 0.12;
      // 前兩列做出陡坎
      if (row.o === 0.95) y = Math.min(y, st.y - 1.15);
      return { x, z, y, u: st.s / 4.5, v: off / 4.5, c: row.c, rock: row.o <= 3.0 };
    }));
    for (let r = 0; r < rows.length - 1; r++) {
      const a = pts[r][0], b = pts[r][1], c = pts[r + 1][0], d = pts[r + 1][1];
      const useRock = r <= 2;
      const tb = useRock ? rockBuf : buf;
      const ia = tb.vert(a.x, a.y, a.z, a.u, a.v, a.c);
      const ib = tb.vert(b.x, b.y, b.z, b.u, b.v, b.c);
      const ic = tb.vert(c.x, c.y, c.z, c.u, c.v, c.c);
      const id = tb.vert(d.x, d.y, d.z, d.u, d.v, d.c);
      tb.quad(ia, ib, ic, id);
    }
  }

  function valleyDropAt(off, ry, x, z) {
    // 對齊加深後的谷側路堤：前段陡降，之後接回地形
    const d = cfg.drop;
    const bank = d * 1.35 * smoothstep(0.3, 4.0, off) + d * 1.25 * smoothstep(4.0, 15.0, off);
    const terr = ry - data.sampleH(x, z);
    const blend = smoothstep(5.5, 26.0, off);
    return Math.max(0.2, bank * (1 - blend) + Math.max(terr, 0) * blend);
  }

  function placeValleyTrees(info, side) {
    const step = mobile ? 2 : 1;
    for (let i = 0; i < info.length - 1; i += step) {
      const { st, ms } = info[i];
      if (ms > -0.12) continue;
      const lim = lateralLimit(st, side, 26);
      if (lim < 7) continue;
      const density = fbm(noise, st.s * 0.008, side * 4.4, 2);
      if (density < (envName === 'akina' ? 0.27 : 0.38)) continue; // 留一些開闊缺口，避免整條重複
      const rows = mobile ? [11.0, 17.0] : [9.5, 13.5, 18.5];
      for (let r = 0; r < rows.length; r++) {
        if (rnd() < 0.18) continue;
        const rowOff = rows[r] + (rnd() - 0.5) * 2.2;
        if (rowOff > lim - 1) continue;
        const grove = 0.5 + 0.5 * Math.sin(st.s * 0.055 + side * 2.3 + Math.sin(st.s * 0.019) * 1.8);
        const jitter = Math.sin(st.s * 1.731 + r * 12.17 + side * 4.1) * 0.5 + 0.5;
        const outward = (0.25 + 2.6 * (1 - grove)) + jitter * 1.8;
        const off = Math.min(lim - 1, rowOff + outward);
        const along = (rnd() - 0.5) * 2.0
          + Math.sin(st.s * 0.055 + side * 2.3 + Math.sin(st.s * 0.019) * 1.8) * 1.7
          + Math.sin(st.s * 2.13 + r * 7.31 + side) * 1.8;
        const x = st.x + st.nx * side * (roadEdge + off) + st.tx * along;
        const z = st.z + st.nz * side * (roadEdge + off) + st.tz * along;
        const n = track.nearest(x, z);
        if (n.dist < roadEdge + 6.5) continue;
        // 樹根落在谷坡下方，樹冠低於路面，護欄外才看得到落差
        const y = st.y + bankDropY(st, off, x, z);
        const s = 0.85 + rnd() * 0.55;
        pushTree(x, y - 0.3, z, s * 0.95, 0.62 + rnd() * 0.28);
      }
    }
  }

  function placeMountainTopTrees(info, side) {
    const step = mobile ? 3 : 2;
    for (let i = 0; i < info.length - 1; i += step) {
      const { st, ms } = info[i];
      if (ms < 0.12) continue;
      const lim = lateralLimit(st, side, 20);
      if (lim < 8) continue;
      if (rnd() < (envName === 'akina' ? 0.15 : 0.35)) continue;
      const originalOff = 9 + rnd() * 6;
      if (originalOff > lim - 1) continue;
      const grove = 0.5 + 0.5 * Math.sin(st.s * 0.062 + side * 1.9);
      const off = Math.min(lim - 1, originalOff + (1 - grove) * 2.4);
      const along = Math.sin(st.s * 0.062 + side * 1.9) * 2.0 + Math.sin(st.s * 1.97 + side * 3.7) * 1.8;
      const x = st.x + st.nx * side * (roadEdge + off) + st.tx * along;
      const z = st.z + st.nz * side * (roadEdge + off) + st.tz * along;
      const n = track.nearest(x, z);
      if (n.dist < roadEdge + 7.5) continue;
      const y = Math.max(data.sampleH(x, z), st.y + 6.5);
      const s = 0.9 + rnd() * 0.5;
      pushTree(x, y - 0.4, z, s, 0.7 + rnd() * 0.3);
      if (!mobile && rnd() < 0.5) {
        const bo = 3.2 + rnd() * 2;
        const bx = st.x + st.nx * side * (roadEdge + bo);
        const bz = st.z + st.nz * side * (roadEdge + bo);
        bushItems.push({ x: bx, y: st.y + 5.5 + rnd() * 2, z: bz, s: 0.8 + rnd() * 0.6, rot: rnd() * 6.28 });
      }
    }
  }

  // ---------- 遠景：山腳聚落 + 谷地霧帶（跟隨鏡頭的方位，固定世界方向） ----------
  const atmo = new THREE.Group();
  const dl = Math.hypot(cfg.slopeDir[0], cfg.slopeDir[1]) || 1;
  const valleyAng = Math.atan2(-cfg.slopeDir[1] / dl, -cfg.slopeDir[0] / dl); // x,z
  // 聚落：小房子方塊合併
  {
    const rr = seededRandom(cfg.seed + 99);
    const pos = [], colr = [], idx = [];
    const R = 560;
    const count = mobile ? 26 : 46;
    const baseAng = valleyAng + (env === 'akagi' ? 0.55 : -0.35);
    for (let i = 0; i < count; i++) {
      const a = baseAng + (rr() - 0.5) * 0.9;
      const rad = R + (rr() - 0.5) * 120;
      const cx = Math.cos(a) * rad, cz = Math.sin(a) * rad;
      const w = 7 + rr() * 9, d = 6 + rr() * 8, h = 4 + rr() * 4;
      const y0 = -20 + rr() * 5;
      const box = new THREE.BoxGeometry(w, h, d);
      box.translate(cx, y0 + h / 2, cz);
      const roof = new THREE.ConeGeometry(Math.max(w, d) * 0.72, 3.2, 4);
      roof.rotateY(Math.PI / 4);
      roof.translate(cx, y0 + h + 1.6, cz);
      for (const [g, c] of [[box, rr() < 0.3 ? [0.62, 0.64, 0.68] : [0.74, 0.74, 0.72]], [roof, [0.32, 0.36, 0.42]]]) {
        const ng = g.toNonIndexed();
        const b = pos.length / 3;
        for (let k = 0; k < ng.attributes.position.count; k++) {
          pos.push(ng.attributes.position.getX(k), ng.attributes.position.getY(k), ng.attributes.position.getZ(k));
          colr.push(c[0], c[1], c[2]);
        }
        for (let k = 0; k < ng.attributes.position.count; k++) idx.push(b + k);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3));
    g.setIndex(idx);
    const fogC = new THREE.Color(cfg.fogColor);
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, color: new THREE.Color(1, 1, 1).lerp(fogC, 0.35), fog: false }));
    m.renderOrder = -12;
    atmo.add(m);
  }
  // 谷地薄霧帶：谷側方向的水平霧片
  {
    const fogC = new THREE.Color(cfg.fogColor);
    const seg = 40;
    const pos = [], colr = [], idx = [];
    for (let i = 0; i <= seg; i++) {
      const a = valleyAng - 1.3 + (i / seg) * 2.6;
      const ca = Math.cos(a), sa = Math.sin(a);
      pos.push(ca * 420, -34, sa * 420, ca * 420, 6, sa * 420);
      colr.push(fogC.r, fogC.g, fogC.b, fogC.r, fogC.g, fogC.b);
    }
    for (let i = 0; i < seg; i++) {
      const k = i * 2;
      idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3));
    const alpha = [];
    for (let i = 0; i <= seg; i++) {
      const edge = Math.sin((i / seg) * Math.PI);
      alpha.push(0.0, 0.55 * edge);
    }
    g.setAttribute('aAlpha', new THREE.Float32BufferAttribute(alpha, 1));
    g.setIndex(idx);
    const m = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide });
    m.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aAlpha;\nvarying float vA;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvA = aAlpha;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vA;').replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= vA;');
    };
    const mesh = new THREE.Mesh(g, m);
    mesh.renderOrder = -11;
    atmo.add(mesh);
  }
  // 赤城：大沼遠景湖面（谷側遠方）
  if (env === 'akagi') {
    const a = valleyAng - 0.15;
    const rad = 470;
    const lake = new THREE.Mesh(
      new THREE.CircleGeometry(1, 40),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0x3d6f8c).lerp(new THREE.Color(cfg.fogColor), 0.25), fog: false }),
    );
    lake.rotation.x = -Math.PI / 2;
    lake.scale.set(190, 110, 1);
    lake.position.set(Math.cos(a) * rad, -16, Math.sin(a) * rad);
    lake.renderOrder = -13;
    atmo.add(lake);
  }
  group.add(atmo);

  // 把貼路路堤壓到連續路側帶之下：帶狀網格覆蓋範圍內的路堤頂點若高於帶面就往下壓，
  // 帶面外緣之外以漸退帶平順接回路堤原本的高度，消除頂緣鋸齒與路堤穿出
  {
    const ssAll = stations.map((st) => st.s);
    const idxOfS = (sv) => {
      let lo = 0, hi = ssAll.length - 1;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (ssAll[m] <= sv) lo = m; else hi = m; }
      return [lo, hi];
    };
    const stripAt = (sv, side, lat) => {
      const cols = contSide[side];
      const [lo, hi] = idxOfS(sv);
      const span = ssAll[hi] - ssAll[lo] || 1;
      const t = clamp((sv - ssAll[lo]) / span, 0, 1);
      const A = cols[lo], B = cols[hi];
      const oAt = (r) => A[r].o + (B[r].o - A[r].o) * t;
      const yAt = (r) => A[r].y + (B[r].y - A[r].y) * t;
      const outer = oAt(ROWS - 1);
      if (lat <= oAt(0)) return { y: yAt(0), outer, inside: lat > -0.2 };
      for (let r = 0; r < ROWS - 1; r++) {
        const o0 = oAt(r), o1 = oAt(r + 1);
        if (lat <= o1 || r === ROWS - 2) {
          const f = o1 > o0 ? clamp((lat - o0) / (o1 - o0), 0, 1) : 0;
          return { y: yAt(r) + (yAt(r + 1) - yAt(r)) * f, outer, inside: lat <= outer };
        }
      }
      return { y: yAt(ROWS - 1), outer, inside: false };
    };
    group.traverse((m) => {
      if (!m.isMesh || m.name !== 'mountain-road-bank') return;
      const pos = m.geometry.attributes.position;
      for (let k = 0; k < pos.count; k++) {
        const x = pos.getX(k), z = pos.getZ(k);
        const n = track.nearest(x, z);
        if (n.dist < roadEdge - 0.05) continue;
        const side = n.lateral >= 0 ? 1 : -1;
        const lat = n.dist - roadEdge;
        const q = stripAt(n.s, side, lat);
        const y = pos.getY(k);
        if (q.inside) {
          if (y > q.y - 0.12) pos.setY(k, q.y - 0.12);
        } else {
          const dOut = lat - q.outer;
          if (dOut < 7 && y > q.y) {
            const f = 1 - smoothstep(0, 7, dOut);
            pos.setY(k, y + (q.y - 0.05 - y) * f);
          }
        }
      }
      pos.needsUpdate = true;
      m.geometry.computeVertexNormals();
    });
  }

  return {
    mobile,
    cliffTris: Math.round(cliffTris),
    extraTrees,
    
    update(camPos) {
      atmo.position.set(camPos.x, camPos.y, camPos.z);
    },
  };
}
