import * as THREE from 'three';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';

const base = import.meta.env.BASE_URL;
export const assetUrl = (p) => base + p;

const texLoader = new THREE.TextureLoader();
const TEX_EXT = 'webp';
const rgbeLoader = new RGBELoader();
const cache = new Map();

// 尚未下載完成的貼圖。TextureLoader.load 會立刻回傳一個還沒有影像的空貼圖（texture.image 要等下載完才會被指定），
// 所以不能靠 texture.image 判斷，而是用載入完成/失敗的回呼來記錄。
// 之前的版本檢查 texture.image，當下它還是 undefined，結果完全沒有等到貼圖：
// 載入畫面提早收起，貼圖還沒下載完就被上傳成黑的，之後也不會重新上傳，場景就破圖、貼圖變黑。
const pendingTex = new Set();
function trackPending() {
  let resolve;
  const p = new Promise((r) => { resolve = r; });
  pendingTex.add(p);
  return () => { if (pendingTex.delete(p)) resolve(); };
}
export async function waitForTextures() {
  // 迴圈：等待期間若又有新貼圖開始載入，也一起等
  while (pendingTex.size) await Promise.all([...pendingTex]);
}

export function loadTex(path, { srgb = false, repeat = 1 } = {}) {
  const key = path + srgb + repeat;
  if (cache.has(key)) return cache.get(key);
  const done = trackPending();
  const t = texLoader.load(assetUrl(path), () => done(), undefined, () => done());
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  cache.set(key, t);
  return t;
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
export function prefetchSceneAssets(trackId = 'office') {
  const perTrack = {
    office: { hdr: 'empty_warehouse_01', tex: ['dirty_carpet', 'laminate_floor_02'] },
    parking: { hdr: 'parking_garage', tex: ['concrete_floor_02'] },
    rooftop: { hdr: 'venice_sunset', tex: ['asphalt_track', 'floor_tiles_06'] },
    akina: { hdr: 'venice_sunset', tex: ['asphalt_track'] },
    akagi: { hdr: 'kloppenheim_06', tex: ['asphalt_track'] },
  };
  const t = perTrack[trackId] || perTrack.office;
  try {
    loadHDR(t.hdr).catch(() => {});
    for (const n of t.tex) pbrSet(n);
    if (trackId === 'parking') loadTex('tex/concrete_garage_diff_1k.webp', { srgb: true });
    pbrSet('leather_white');
  } catch (e) { /* 預先下載失敗不影響正常載入 */ }
}

export const ALL_TRACK_IDS = ['office', 'parking', 'rooftop', 'akina', 'akagi'];

// 選單出現後，在背景下載其他賽道的 HDR 與貼圖，第一次切換到該賽道時就不用再等下載。
// 一次只抓一個檔案，而且用低優先權，避免和使用者當下操作需要的下載搶頻寬。
export async function prefetchOtherTracks(currentTrackId) {
  const urls = [];
  const perTrack = {
    office: { hdr: 'empty_warehouse_01', tex: ['dirty_carpet', 'laminate_floor_02'] },
    parking: { hdr: 'parking_garage', tex: ['concrete_floor_02'] },
    rooftop: { hdr: 'venice_sunset', tex: ['asphalt_track', 'floor_tiles_06'] },
    akina: { hdr: 'venice_sunset', tex: ['asphalt_track'] },
    akagi: { hdr: 'kloppenheim_06', tex: ['asphalt_track'] },
  };
  for (const id of ALL_TRACK_IDS) {
    if (id === currentTrackId) continue;
    const t = perTrack[id];
    urls.push(`hdr/${t.hdr}.hdr`);
    for (const n of t.tex) for (const k of ['diff', 'nor_gl', 'arm']) urls.push(`tex/${n}_${k}_1k.${TEX_EXT}`);
    if (id === 'parking') urls.push(`tex/concrete_garage_diff_1k.${TEX_EXT}`);
  }
  for (const u of urls) {
    try { await fetch(assetUrl(u), { priority: 'low', credentials: 'same-origin' }).then((r) => r.arrayBuffer()); } catch (e) { /* 背景預載失敗不影響正常載入 */ }
  }
  // 下載進瀏覽器快取後，交給原本的載入器解碼並放進貼圖快取，切換時直接使用
  for (const id of ALL_TRACK_IDS) {
    if (id === currentTrackId) continue;
    try { prefetchSceneAssets(id); } catch (e) { /* 忽略 */ }
  }
}
