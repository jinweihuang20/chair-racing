import * as THREE from 'three';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';

const base = import.meta.env.BASE_URL;
export const assetUrl = (p) => base + p;

const texLoader = new THREE.TextureLoader();
const TEX_EXT = 'webp';
const rgbeLoader = new RGBELoader();
const cache = new Map();
const texPromises = new Map();

// 尚未下載完成的貼圖。TextureLoader.load 會立刻回傳一個還沒有影像的空貼圖（texture.image 要等下載完才會被指定），
// 所以不能靠 texture.image 判斷，而是用載入完成/失敗的回呼來記錄。
// 之前的版本檢查 texture.image，當下它還是 undefined，結果完全沒有等到貼圖：
// 載入畫面提早收起，貼圖還沒下載完就被上傳成黑的，之後也不會重新上傳，場景就破圖、貼圖變黑。
const pendingTex = new Set();
// 每張貼圖（以其共用的 Source 為鍵，複本 clone 也共用同一個 Source）對應的載入完成 Promise
const pendingBySource = new WeakMap();
function trackPending(texture) {
  let resolve;
  const p = new Promise((r) => { resolve = r; });
  pendingTex.add(p);
  if (texture && texture.source) pendingBySource.set(texture.source, p);
  return { promise: p, done: () => {
    if (pendingTex.delete(p)) resolve();
    if (texture && texture.source && pendingBySource.get(texture.source) === p) pendingBySource.delete(texture.source);
  } };
}

const SCENE_TEX_KEYS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap', 'bumpMap', 'displacementMap', 'envMap', 'lightMap', 'specularMap', 'clearcoatMap', 'clearcoatNormalMap', 'clearcoatRoughnessMap', 'sheenColorMap', 'sheenRoughnessMap', 'transmissionMap', 'thicknessMap', 'iridescenceMap'];
function collectSceneTextures(scene, out) {
  const addValue = (v) => {
    if (!v) return;
    if (v.isTexture) out.add(v);
    else if (Array.isArray(v)) for (const x of v) if (x && x.isTexture) out.add(x);
  };
  const addMat = (m) => {
    if (!m) return;
    for (const k of SCENE_TEX_KEYS) addValue(m[k]);
    for (const key in (m.uniforms || {})) addValue(m.uniforms[key] && m.uniforms[key].value);
  };
  scene.traverse((o) => {
    if (o.material) [].concat(o.material).forEach(addMat);
    if (o.customDepthMaterial) addMat(o.customDepthMaterial);
    if (o.customDistanceMaterial) addMat(o.customDistanceMaterial);
  });
  for (const t of [scene.environment, scene.background]) if (t && t.isTexture) out.add(t);
}

// 等待貼圖下載完成。
// 傳入 scene 時，只等待「這個場景實際用到」且尚未完成的貼圖：其他賽道在背景下載的貼圖不會擋住進入所選賽道。
// 沒傳 scene 時維持原本行為，等待所有尚未完成的貼圖。
export async function waitForTextures(scene = null) {
  // 迴圈：等待期間若又有新貼圖開始載入，也一起等
  if (!scene) {
    while (pendingTex.size) await Promise.all([...pendingTex]);
    return;
  }
  for (;;) {
    const textures = new Set();
    collectSceneTextures(scene, textures);
    const waits = new Set();
    for (const t of textures) {
      const p = t.source && pendingBySource.get(t.source);
      if (p) waits.add(p);
    }
    if (!waits.size) return;
    await Promise.all([...waits]);
  }
}

export function loadTex(path, { srgb = false, repeat = 1, clamp = false } = {}) {
  const key = path + srgb + repeat + clamp;
  if (cache.has(key)) return cache.get(key);
  let done = () => { finishedEarly = true; };
  let finishedEarly = false;
  const t = texLoader.load(assetUrl(path), () => done(), undefined, () => done());
  const tracked = trackPending(t);
  done = tracked.done;
  if (finishedEarly) done();
  const promise = tracked.promise;
  t.wrapS = t.wrapT = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  cache.set(key, t);
  texPromises.set(key, promise);
  return t;
}

export function loadCutoutTex(path) {
  return loadTex(path, { srgb: true, repeat: 1, clamp: true });
}

function loadTexReady(path, opts = {}) {
  const key = path + Boolean(opts.srgb) + (opts.repeat ?? 1) + Boolean(opts.clamp);
  loadTex(path, opts);
  return texPromises.get(key) || Promise.resolve();
}

// Polyhaven PBR 材質組（diff / nor_gl / arm）
export function pbrSet(name) {
  return {
    map: loadTex(`tex/${name}_diff_1k.${TEX_EXT}`, { srgb: true }),
    normalMap: loadTex(`tex/${name}_nor_gl_1k.${TEX_EXT}`),
    arm: loadTex(`tex/${name}_arm_1k.${TEX_EXT}`),
  };
}

export function loadHDR(name) {
  const key = 'hdr' + name;
  if (cache.has(key)) return cache.get(key);
  const p = new Promise((resolve, reject) => {
    rgbeLoader.load(assetUrl(`hdr/${name}.hdr`), (tex) => {
      tex.mapping = THREE.EquirectangularReflectionMapping;
      resolve(tex);
    }, undefined, reject);
  });
  cache.set(key, p);
  return p;
}

// 程序化網布紋理（電競/辦公網椅）
export function meshFabricTexture() {
  if (cache.has('meshfab')) return cache.get('meshfab');
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#c8c8c8';
  g.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 4) {
    for (let x = 0; x < 256; x += 4) {
      const off = ((y / 4) % 2) * 2;
      g.fillStyle = '#f2f2f2';
      g.fillRect(x + off, y, 2, 1.6);
      g.fillStyle = '#8a8a8a';
      g.fillRect(x + off + 2, y + 1.6, 2, 2.4);
      g.fillStyle = '#5a5a5a';
      g.fillRect(x + off + 0.6, y + 2.2, 1.2, 1.2);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  cache.set('meshfab', t);
  return t;
}

// 程序化布料紋理
export function clothTexture() {
  if (cache.has('cloth')) return cache.get('cloth');
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  const img = g.createImageData(256, 256);
  for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 256; x++) {
      const weave = ((x % 3 === 0) ? 14 : 0) + ((y % 3 === 0) ? 14 : 0);
      const noise = (Math.random() - 0.5) * 22;
      const v = 205 + weave * 0.6 + noise;
      const i = (y * 256 + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  cache.set('cloth', t);
  return t;
}

export function checkerTexture() {
  if (cache.has('checker')) return cache.get('checker');
  const c = document.createElement('canvas');
  c.width = 256; c.height = 64;
  const g = c.getContext('2d');
  const n = 16, m = 4;
  for (let y = 0; y < m; y++) for (let x = 0; x < n; x++) {
    g.fillStyle = (x + y) % 2 ? '#111' : '#eee';
    g.fillRect(x * 16, y * 16, 16, 16);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  cache.set('checker', t);
  return t;
}

export function radialShadowTexture() {
  if (cache.has('blob')) return cache.get('blob');
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(64, 64, 4, 64, 64, 62);
  grd.addColorStop(0, 'rgba(0,0,0,0.75)');
  grd.addColorStop(0.5, 'rgba(0,0,0,0.35)');
  grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  cache.set('blob', t);
  return t;
}

// 用 canvas 產生文字貼圖（招牌、號碼）
export function textTexture(text, { w = 512, h = 128, bg = '#ffffff', fg = '#111111', font = 'bold 72px "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", sans-serif', border = null } = {}) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  if (bg) { g.fillStyle = bg; g.fillRect(0, 0, w, h); }
  if (border) { g.strokeStyle = border; g.lineWidth = 10; g.strokeRect(5, 5, w - 10, h - 10); }
  g.fillStyle = fg;
  g.font = font;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, w / 2, h / 2 + 4);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// 啟動時先開始下載第一次畫面（辦公室賽道與椅子）會用到的 HDR 與貼圖，和騎士模型同時下載，
// 不再等騎士模型全部下載完才開始下載場景。真正建立材質時會從快取拿到同一份。
// 只預先下載第一個畫面需要的檔案，其他賽道的貼圖仍在選到該賽道時才下載，避免搶頻寬。
export const ALL_TRACK_IDS = ['office', 'parking', 'rooftop', 'akina', 'akagi', 'shuto', 'warehouse'];

// 各賽道實際會使用到的 HDR 與 PBR 材質組（山道使用預先烘培的天空環境反射，不需要下載 HDR）
const TRACK_ASSETS = {
  office: { hdr: 'empty_warehouse_01', tex: ['dirty_carpet', 'laminate_floor_02'] },
  parking: { hdr: 'parking_garage', tex: ['concrete_floor_02'], extraTex: ['tex/concrete_garage_diff_1k.webp'] },
  rooftop: { hdr: 'venice_sunset', tex: ['asphalt_track', 'floor_tiles_06'] },
  shuto: {
    hdr: null,
    tex: ['asphalt_track', 'concrete_floor_02'],
    extraTex: ['tex/concrete_wall_003_diff_512.webp', 'tex/guardrail_metal_diff_512.webp'],
    extraTexLinear: ['tex/concrete_wall_003_nor_gl_512.webp', 'tex/concrete_wall_003_arm_512.webp', 'tex/guardrail_metal_nor_gl_512.webp', 'tex/guardrail_metal_arm_512.webp'],
  },
  warehouse: {
    hdr: 'empty_warehouse_01',
    tex: ['concrete_floor_02'],
    extraTexLinear: ['tex/guardrail_metal_nor_gl_512.webp', 'tex/guardrail_metal_arm_512.webp'],
  },
  akina: {
    hdr: null,
    tex: ['asphalt_track', 'forest_ground_04', 'mossy_rock', 'gravel_road', 'japanese_stone_wall', 'japanese_cedar_bark', 'pine_bark', 'concrete_floor_02'],
    extraTex: ['tex/guardrail_metal_diff_512.webp'],
    extraTexLinear: ['tex/guardrail_metal_nor_gl_512.webp', 'tex/guardrail_metal_arm_512.webp'],
    extraCutout: [
      'tex/cedar_branch_512.webp',
      'tex/broad_leaf_512.webp',
      'tex/grass_tuft_512.webp',
      'tex/tree_card_cedar.webp',
      'tex/tree_card_broad.webp',
    ],
  },
  akagi: {
    hdr: null,
    tex: ['asphalt_track', 'leafy_grass', 'mossy_rock', 'gravel_road', 'japanese_stone_wall', 'japanese_cedar_bark', 'pine_bark', 'concrete_floor_02'],
    extraTex: ['tex/guardrail_metal_diff_512.webp', 'tex/birch_bark_diff_512.webp'],
    extraTexLinear: ['tex/guardrail_metal_nor_gl_512.webp', 'tex/guardrail_metal_arm_512.webp', 'tex/birch_bark_nor_gl_512.webp'],
    extraCutout: [
      'tex/cedar_branch_512.webp',
      'tex/larch_branch_512.webp',
      'tex/broad_leaf_512.webp',
      'tex/birch_leaf_512.webp',
      'tex/grass_tuft_512.webp',
      'tex/tree_card_cedar.webp',
      'tex/tree_card_larch.webp',
      'tex/tree_card_broad.webp',
      'tex/tree_card_birch.webp',
    ],
  },
};

export function prefetchSceneAssets(trackId = 'office') {
  const t = TRACK_ASSETS[trackId] || TRACK_ASSETS.office;
  try {
    if (t.hdr) loadHDR(t.hdr).catch(() => {});
    for (const n of t.tex) pbrSet(n);
    for (const p of (t.extraTex || [])) loadTex(p, { srgb: true });
    for (const p of (t.extraTexLinear || [])) loadTex(p);
    for (const p of (t.extraCutout || [])) loadCutoutTex(p);
    pbrSet('leather_white');
  } catch (e) { /* 預先下載失敗不影響正常載入 */ }
}

// 進入遊戲時一次預先載入全部 HDR 與貼圖，並透過回呼回報實際完成的檔案數
export async function preloadAllAssets(onProgress, { concurrency = 6 } = {}) {
  const hdrSet = new Set();
  const texSet = new Set(['leather_white']);
  const extraTexSet = new Set();
  const extraTexLinSet = new Set();
  const extraCutoutSet = new Set();
  for (const id of ALL_TRACK_IDS) {
    const t = TRACK_ASSETS[id];
    if (t.hdr) hdrSet.add(t.hdr);
    for (const n of t.tex) texSet.add(n);
    for (const p of (t.extraTex || [])) extraTexSet.add(p);
    for (const p of (t.extraTexLinear || [])) extraTexLinSet.add(p);
    for (const p of (t.extraCutout || [])) extraCutoutSet.add(p);
  }

  const jobs = [];
  for (const hdr of hdrSet) {
    jobs.push({ label: '下載環境光貼圖…', run: () => loadHDR(hdr).catch(() => null) });
  }
  for (const name of texSet) {
    jobs.push({ label: '下載材質貼圖…', run: () => loadTexReady(`tex/${name}_diff_1k.${TEX_EXT}`, { srgb: true }) });
    jobs.push({ label: '下載材質貼圖…', run: () => loadTexReady(`tex/${name}_nor_gl_1k.${TEX_EXT}`) });
    jobs.push({ label: '下載材質貼圖…', run: () => loadTexReady(`tex/${name}_arm_1k.${TEX_EXT}`) });
  }
  for (const p of extraTexSet) {
    jobs.push({ label: '下載材質貼圖…', run: () => loadTexReady(p, { srgb: true }) });
  }
  for (const p of extraTexLinSet) {
    jobs.push({ label: '下載材質貼圖…', run: () => loadTexReady(p) });
  }
  for (const p of extraCutoutSet) {
    jobs.push({ label: '下載材質貼圖…', run: () => loadTexReady(p, { srgb: true, repeat: 1, clamp: true }) });
  }

  const total = jobs.length;
  let done = 0;
  let nextIdx = 0;
  const worker = async () => {
    while (nextIdx < total) {
      const idx = nextIdx++;
      const job = jobs[idx];
      try { await job.run(); } catch (e) { /* 個別資源失敗不阻擋進入 */ }
      done++;
      if (onProgress) onProgress(done, total, job.label);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, total) }, worker));
}

// 選單出現後背景預載（保留作為相容函式；進入遊戲時已透過 preloadAllAssets 全部下載）
export async function prefetchOtherTracks(currentTrackId) {
  for (const id of ALL_TRACK_IDS) {
    if (id === currentTrackId) continue;
    try { prefetchSceneAssets(id); } catch (e) { /* 忽略 */ }
  }
}
