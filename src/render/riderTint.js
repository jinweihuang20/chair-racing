import * as THREE from 'three';

// 依貼圖特徵把騎士的「上衣」區域換成玩家選的衣服顏色。
// Rocketbox 貼圖把皮膚、衣服烘在同一張圖上，所以先離線分析產生區域遮罩：
//   R = 上衣區域   G = 亮度細節（保留條紋、皺褶）
// 遮罩由 tools 產生，若不存在則維持原服裝。

const base = import.meta.env.BASE_URL;
const maskCache = new Map();
const loader = new THREE.TextureLoader();

export function loadTintMask(index) {
  if (maskCache.has(index)) return maskCache.get(index);
  const p = new Promise((resolve) => {
    loader.load(base + `models/rider_${index}_mask.png`, (t) => { t.flipY = false; t.colorSpace = THREE.NoColorSpace; resolve(t); }, undefined, () => resolve(null));
  });
  maskCache.set(index, p);
  return p;
}

export function applyShirtTint(material, mask, color) {
  if (!mask) return;
  const col = new THREE.Color(color);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTintMask = { value: mask };
    shader.uniforms.uShirtColor = { value: col };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uTintMask;\nuniform vec3 uShirtColor;')
      .replace('#include <map_fragment>', `#include <map_fragment>
      {
        vec4 mk = texture2D(uTintMask, vMapUv);
        float m = mk.r;
        float lum = mk.g;
        // 以亮度細節調變目標顏色，保留布料紋理
        vec3 tinted = uShirtColor * (0.35 + lum * 1.3);
        diffuseColor.rgb = mix(diffuseColor.rgb, tinted, m);
      }`);
  };
  material.customProgramCacheKey = () => 'shirtTint';
  material.needsUpdate = true;
}
