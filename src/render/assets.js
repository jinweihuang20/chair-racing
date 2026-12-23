import * as THREE from 'three';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';

const base = import.meta.env.BASE_URL;
export const assetUrl = (p) => base + p;

const texLoader = new THREE.TextureLoader();
const rgbeLoader = new RGBELoader();
const cache = new Map();

// 尚未下載完成的貼圖。TextureLoader.load 會立刻回傳空貼圖、之後才填入影像，
// 所以載入畫面要等這些都完成，才不會進入畫面後才陸續出現貼圖。
const pendingTex = new Set();
function trackTex(t, alreadySettled) {
  const img = t.image;
  if (alreadySettled || !img || !img.addEventListener || img.complete) return;
  const p = new Promise((resolve) => {
    const done = () => { pendingTex.delete(p); resolve(); };
    img.addEventListener('load', done, { once: true });
    img.addEventListener('error', done, { once: true });
  });
  pendingTex.add(p);
}
export async function waitForTextures() {
  // 迴圈：等待期間若又有新貼圖開始載入，也一起等
  while (pendingTex.size) await Promise.all([...pendingTex]);
}

export function loadTex(path, { srgb = false, repeat = 1 } = {}) {
  const key = path + srgb + repeat;
  if (cache.has(key)) return cache.get(key);
  let settled = false;
  const t = texLoader.load(assetUrl(path), () => { settled = true; }, undefined, () => { settled = true; });
  trackTex(t, settled);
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
    map: loadTex(`tex/${name}_diff_1k.jpg`, { srgb: true }),
    normalMap: loadTex(`tex/${name}_nor_gl_1k.jpg`),
    arm: loadTex(`tex/${name}_arm_1k.jpg`),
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
