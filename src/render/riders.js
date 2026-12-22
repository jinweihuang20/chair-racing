import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { loadTintMask, applyShirtTint } from './riderTint.js';

// 擬真騎士：Microsoft Rocketbox 人物（MIT 授權，見 public/models/LICENSE-Microsoft-Rocketbox.txt）
// 已在 Blender 中擺成坐姿並烘成靜態網格。座標：+Z 前方、Y 向上、地面為 0。

const base = import.meta.env.BASE_URL;
// seatY：模型中臀部最低點的高度（用來對齊椅面）
const VARIANTS = [
  { file: 'models/rider_0.glb', seatY: 0.456 },
  { file: 'models/rider_1.glb', seatY: 0.45 },
  { file: 'models/rider_2.glb', seatY: 0.50 },
];
const loaded = [];
const masks = [];
let counter = 0;

export async function preloadRiders() {
  const loader = new GLTFLoader();
  await Promise.all(VARIANTS.map(async (v, i) => {
    try {
      const gltf = await loader.loadAsync(base + v.file);
      const root = gltf.scene;
      root.traverse((o) => {
        if (!o.isMesh) return;
        o.castShadow = true;
        o.receiveShadow = true;
        const mats = [].concat(o.material);
        for (const m of mats) {
          m.roughness = /head/.test(m.name) ? 0.62 : 0.85;
          m.metalness = 0;
          m.envMapIntensity = 0.8;
          if (/opacity/.test(m.name)) {
            // 頭髮卡片：用 alpha test，避免透明排序問題
            m.transparent = false;
            m.alphaTest = 0.45;
            m.depthWrite = true;
            m.side = THREE.DoubleSide;
            m.roughness = 0.7;
          }
          if (m.normalMap) m.normalScale.set(0.8, 0.8);
        }
      });
      loaded[i] = root;
      masks[i] = await loadTintMask(i);
    } catch (e) {
      console.warn('騎士模型載入失敗', v.file, e);
    }
  }));
}

export function ridersReady() {
  return loaded.some(Boolean);
}

// 建立一位騎士。variant 未指定時輪流使用不同人物。
export function createRealisticRider(seatTop, variant, shirtColor) {
  const avail = VARIANTS.map((_, i) => i).filter((i) => loaded[i]);
  if (!avail.length) return null;
  const vi = variant === undefined ? avail[counter++ % avail.length] : avail[variant % avail.length];
  const model = loaded[vi].clone(true);
  if (shirtColor && masks[vi]) {
    model.traverse((o) => {
      if (!o.isMesh) return;
      const mats = [].concat(o.material);
      const out = mats.map((m) => {
        if (!/_body$/.test(m.name)) return m;
        const c = m.clone();
        applyShirtTint(c, masks[vi], shirtColor);
        return c;
      });
      o.material = Array.isArray(o.material) ? out : out[0];
    });
  }
  const rider = new THREE.Group();
  const upper = new THREE.Group();
  rider.add(upper);
  upper.add(model);
  // 讓臀部坐在椅面上（略微陷入坐墊）
  model.position.y = seatTop - VARIANTS[vi].seatY - 0.012;
  rider.userData.upper = upper;
  rider.userData.realistic = true;
  return rider;
}
