import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { assetUrl } from './assets.js';

// 共用 CC0 GLB 載入與實例化工具（快取已解析的模型零件，避免切換賽道重複下載）
let sharedLoader = null;
const modelCache = new Map();

function getLoader() {
  if (sharedLoader) return sharedLoader;
  const loader = new GLTFLoader();
  const draco = new DRACOLoader().setDecoderPath(assetUrl('draco/'));
  loader.setDRACOLoader(draco);
  sharedLoader = loader;
  return loader;
}

export async function loadGlbModels(entries) {
  const loader = getLoader();
  const out = {};
  await Promise.all(Object.entries(entries).map(async ([key, relPath]) => {
    if (modelCache.has(relPath)) {
      out[key] = modelCache.get(relPath);
      return;
    }
    try {
      const gltf = await loader.loadAsync(assetUrl(relPath));
      const parts = [];
      gltf.scene.updateMatrixWorld(true);
      const box = new THREE.Box3();
      gltf.scene.traverse((o) => {
        if (!o.isMesh) return;
        const geo = o.geometry.clone().applyMatrix4(o.matrixWorld);
        geo.computeBoundingBox();
        box.union(geo.boundingBox);
        const mats = [].concat(o.material).map((m) => {
          const c = m.clone();
          if (c.transparent || c.alphaTest > 0 || /leaves/i.test(c.name || '')) {
            c.transparent = false;
            c.alphaTest = 0.45;
            c.side = THREE.DoubleSide;
            c.depthWrite = true;
          }
          c.envMapIntensity = 0.9;
          return c;
        });
        parts.push({ geo, mat: Array.isArray(o.material) ? mats : mats[0] });
      });
      if (!parts.length) return;
      // 水平置中、底部對齊 y=0，方便直接貼齊地面或高架路面
      const center = box.getCenter(new THREE.Vector3());
      const offX = -center.x;
      const offY = -box.min.y;
      const offZ = -center.z;
      const shift = new THREE.Matrix4().makeTranslation(offX, offY, offZ);
      for (const p of parts) {
        p.geo.applyMatrix4(shift);
        p.geo.computeBoundingBox();
      }
      const size = box.getSize(new THREE.Vector3());
      const entry = { parts, size };
      modelCache.set(relPath, entry);
      out[key] = entry;
    } catch (e) {
      console.warn('[glbInstancer] 模型載入失敗', relPath, e);
    }
  }));
  return out;
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _euler = new THREE.Euler();

export function xform(x, y, z, ry = 0, sx = 1, sy = sx, sz = sx, rx = 0, rz = 0) {
  _p.set(x, y, z);
  _euler.set(rx, ry, rz, 'YXZ');
  _q.setFromEuler(_euler);
  _s.set(sx, sy, sz);
  return _m.compose(_p, _q, _s).clone();
}

export function addGlbInstances(group, model, matrices, { castShadow = false, receiveShadow = false } = {}) {
  if (!model || !matrices.length) return;
  for (const part of model.parts) {
    const im = new THREE.InstancedMesh(part.geo, part.mat, matrices.length);
    for (let i = 0; i < matrices.length; i++) im.setMatrixAt(i, matrices[i]);
    im.instanceMatrix.needsUpdate = true;
    im.castShadow = castShadow;
    im.receiveShadow = receiveShadow;
    group.add(im);
  }
}
