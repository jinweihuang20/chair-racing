import * as THREE from 'three';
import { texture, uv, uniform, mix, vec3 } from 'three/tsl';

// 依離線產生的區域遮罩，分別替換騎士的上衣、褲子與鞋子顏色，保留布料皺褶、條紋與鞋帶細節：
//   rider_{i}_mask.png      : R = 上衣區域, G = 上衣亮度細節
//   rider_{i}_gear_mask.png : R = 褲子/短褲區域, G = 鞋子區域, B = 正規化亮度細節
// 使用 Three.js WebGPU / TSL NodeMaterial，確保在 WebGPU 與 WebGL2 後端都能正確著色。

const base = import.meta.env.BASE_URL;
const maskCache = new Map();
const gearCache = new Map();
const loader = new THREE.TextureLoader();

let _emptyMask = null;
function emptyMask() {
  if (!_emptyMask) {
    const data = new Uint8Array([0, 0, 0, 255]);
    const t = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
    t.colorSpace = THREE.NoColorSpace;
    t.needsUpdate = true;
    _emptyMask = t;
  }
  return _emptyMask;
}

export function loadTintMask(index) {
  if (maskCache.has(index)) return maskCache.get(index);
  const p = new Promise((resolve) => {
    loader.load(
      base + `models/rider_${index}_mask.png`,
      (t) => { t.flipY = false; t.colorSpace = THREE.NoColorSpace; resolve(t); },
      undefined,
      () => resolve(null)
    );
  });
  maskCache.set(index, p);
  return p;
}

export function loadGearMask(index) {
  if (gearCache.has(index)) return gearCache.get(index);
  const p = new Promise((resolve) => {
    loader.load(
      base + `models/rider_${index}_gear_mask.png`,
      (t) => { t.flipY = false; t.colorSpace = THREE.NoColorSpace; resolve(t); },
      undefined,
      () => resolve(null)
    );
  });
  gearCache.set(index, p);
  return p;
}

export function applyOutfitTint(material, shirtMask, gearMask, { shirtColor, pantsColor, shoesColor } = {}) {
  const hasShirt = !!(shirtMask && shirtColor);
  const hasPants = !!(gearMask && pantsColor);
  const hasShoes = !!(gearMask && shoesColor);
  if (!hasShirt && !hasPants && !hasShoes) return material;

  const sCol = new THREE.Color(hasShirt ? shirtColor : '#ffffff');
  const pCol = new THREE.Color(hasPants ? pantsColor : '#ffffff');
  const shCol = new THREE.Color(hasShoes ? shoesColor : '#ffffff');
  const tShirt = shirtMask || emptyMask();
  const tGear = gearMask || emptyMask();

  const nm = new THREE.MeshStandardNodeMaterial();
  // 注意：不可直接呼叫 nm.copy(material)！
  // Three.js r170 的 NodeMaterial.copy() 會把 source 上不存在的 *Node 屬性（包含 fragmentNode）
  // 覆寫成 undefined 而非 null，導致渲染時出現 "reading 'isOutputStructNode'" 全黑畫面。
  THREE.MeshStandardMaterial.prototype.copy.call(nm, material);

  const mapUv = uv();
  let colNode = material.map
    ? texture(material.map, mapUv).rgb.mul(uniform(material.color.clone()))
    : vec3(uniform(material.color.clone()));

  if (hasShirt) {
    const mk = texture(tShirt, mapUv);
    const tinted = uniform(sCol).mul(mk.g.mul(1.3).add(0.35));
    colNode = mix(colNode, tinted, mk.r);
  }
  if (hasPants || hasShoes) {
    const gm = texture(tGear, mapUv);
    const detail = gm.b.mul(1.18).add(0.28);
    if (hasPants) colNode = mix(colNode, uniform(pCol).mul(detail), gm.r);
    if (hasShoes) colNode = mix(colNode, uniform(shCol).mul(detail), gm.g);
  }

  nm.colorNode = colNode;
  nm.needsUpdate = true;
  return nm;
}

// 相容舊呼叫介面
export function applyShirtTint(material, mask, color) {
  return applyOutfitTint(material, mask, null, { shirtColor: color });
}
