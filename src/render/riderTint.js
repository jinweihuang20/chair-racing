import * as THREE from 'three';

// 依離線產生的區域遮罩，分別替換騎士的上衣、褲子與鞋子顏色，保留布料皺褶、條紋與鞋帶細節：
//   rider_{i}_mask.webp      : R = 上衣區域, G = 上衣亮度細節
//   rider_{i}_gear_mask.webp : R = 褲子/短褲區域, G = 鞋子區域, B = 正規化亮度細節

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
      base + `models/rider_${index}_mask.webp`,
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
      base + `models/rider_${index}_gear_mask.webp`,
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

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTintMask = { value: tShirt };
    shader.uniforms.uShirtColor = { value: sCol };
    shader.uniforms.uShirtOn = { value: hasShirt ? 1.0 : 0.0 };
    shader.uniforms.uGearMask = { value: tGear };
    shader.uniforms.uPantsColor = { value: pCol };
    shader.uniforms.uPantsOn = { value: hasPants ? 1.0 : 0.0 };
    shader.uniforms.uShoesColor = { value: shCol };
    shader.uniforms.uShoesOn = { value: hasShoes ? 1.0 : 0.0 };
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform sampler2D uTintMask;
uniform vec3 uShirtColor;
uniform float uShirtOn;
uniform sampler2D uGearMask;
uniform vec3 uPantsColor;
uniform float uPantsOn;
uniform vec3 uShoesColor;
uniform float uShoesOn;`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
      {
        if (uShirtOn > 0.5) {
          vec4 mk = texture2D(uTintMask, vMapUv);
          vec3 tinted = uShirtColor * (0.35 + mk.g * 1.3);
          diffuseColor.rgb = mix(diffuseColor.rgb, tinted, mk.r);
        }
        if (uPantsOn > 0.5 || uShoesOn > 0.5) {
          vec4 gm = texture2D(uGearMask, vMapUv);
          float detail = 0.28 + gm.b * 1.18;
          if (uPantsOn > 0.5) {
            diffuseColor.rgb = mix(diffuseColor.rgb, uPantsColor * detail, gm.r);
          }
          if (uShoesOn > 0.5) {
            diffuseColor.rgb = mix(diffuseColor.rgb, uShoesColor * detail, gm.g);
          }
        }
      }`
      );
  };
  material.customProgramCacheKey = () => 'outfitTint';
  material.needsUpdate = true;
  return material;
}

// 相容舊呼叫介面
export function applyShirtTint(material, mask, color) {
  return applyOutfitTint(material, mask, null, { shirtColor: color });
}
