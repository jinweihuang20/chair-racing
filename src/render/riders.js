import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { loadTintMask, applyShirtTint } from './riderTint.js';

// 擬真騎士：Microsoft Rocketbox 人物（MIT 授權，見 public/models/LICENSE-Microsoft-Rocketbox.txt）
// 在 Blender 中擺成坐姿，並為左右腳各自烘焙數個踩地姿勢為形態鍵（morph targets）：
// 上半身另擺成滑行姿勢：軀幹側轉約 75 度、頭部相對軀幹再轉約 65 度（頸部可動範圍內）越過肩膀望向行進方向（椅背方向），
// 左手往後扶椅背側邊、右手扶身體右側的椅面邊緣。腳部形態鍵也是從這個姿勢出發，所以踩地時上半身維持滑行姿勢。
//   L_lift / L_plant / L_stroke / L_end / L_back / L_brake / L_coast（右腳 R_ 同理）
// 遊戲中依模擬的踩地狀態混合形態鍵，讓雙腳真的交替踩地。
// 座標：+Z 前方（騎士面向）、Y 向上、地面為 0。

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

// 複製模型；形態鍵權重存在 mesh 上，clone 會各自建立，不會互相影響
function cloneModel(src) {
  const root = src.clone(true);
  root.traverse((o) => {
    if (!o.isMesh) return;
    o.material = Array.isArray(o.material) ? o.material.map((m) => m.clone()) : o.material.clone();
  });
  return root;
}

// 建立一位騎士。variant 未指定時輪流使用不同人物。
export function createRealisticRider(seatTop, variant, shirtColor) {
  const avail = VARIANTS.map((_, i) => i).filter((i) => loaded[i]);
  if (!avail.length) return null;
  const vi = variant === undefined ? avail[counter++ % avail.length] : avail[variant % avail.length];
  const model = cloneModel(loaded[vi]);
  model.traverse((o) => {
    if (!o.isMesh) return;
    if (shirtColor && masks[vi]) {
      for (const m of [].concat(o.material)) {
        if (/_body$/.test(m.name)) applyShirtTint(m, masks[vi], shirtColor);
      }
    }
  });
  const rider = new THREE.Group();
  const upper = new THREE.Group();
  rider.add(upper);
  upper.add(model);
  // 讓臀部坐在椅面上（略微陷入坐墊）
  model.position.y = seatTop - VARIANTS[vi].seatY - 0.012;
  rider.userData.upper = upper;
  rider.userData.realistic = true;
  rider.userData.model = model;

  const morphMeshes = [];
  model.traverse((o) => {
    if (o.isMesh && o.morphTargetDictionary && o.morphTargetInfluences) morphMeshes.push(o);
  });
  rider.userData.rigged = morphMeshes.length > 0;
  // weights: { L_lift: 0..1, ... }
  rider.userData.setLegPose = (weights) => {
    for (const o of morphMeshes) {
      const dict = o.morphTargetDictionary;
      for (const name in dict) o.morphTargetInfluences[dict[name]] = 0;
      if (!weights) continue;
      for (const name in weights) {
        const idx = dict[name];
        if (idx !== undefined) o.morphTargetInfluences[idx] = weights[name];
      }
    }
  };
  return rider;
}
