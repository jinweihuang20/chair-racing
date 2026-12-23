import * as THREE from 'three';
import { waitForTextures } from './assets.js';

// 載入畫面期間，把場景「真正畫出來」之前需要的準備工作全部做完：
// 1. 等所有貼圖下載/解碼完成
// 2. 先編譯場景中所有材質的著色器（含陰影用的深度材質）。Three.js 平常是在第一次畫到該物件時才編譯，
//    沒有事先編譯的話，進入畫面後物件才出現或會卡頓。
// 3. 先把貼圖上傳到 GPU
// 4. 暫時關閉視錐剔除並實際畫幾幀，讓幾何資料（含形態鍵）、陰影貼圖、透明/折射用的渲染目標都先建立好。
// 這些都在載入畫面蓋住畫面時進行，玩家不會看到。

const TEX_KEYS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap', 'bumpMap', 'displacementMap', 'envMap', 'lightMap', 'specularMap', 'clearcoatMap', 'clearcoatNormalMap', 'clearcoatRoughnessMap', 'sheenColorMap', 'sheenRoughnessMap', 'transmissionMap', 'thicknessMap', 'iridescenceMap'];

function collectTextures(scene, out) {
  const addMat = (m) => {
    if (!m) return;
    for (const k of TEX_KEYS) if (m[k] && m[k].isTexture) out.add(m[k]);
    for (const key in (m.uniforms || {})) { const v = m.uniforms[key] && m.uniforms[key].value; if (v && v.isTexture) out.add(v); }
  };
  scene.traverse((o) => {
    if (o.material) [].concat(o.material).forEach(addMat);
    if (o.customDepthMaterial) addMat(o.customDepthMaterial);
    if (o.customDistanceMaterial) addMat(o.customDistanceMaterial);
  });
  for (const t of [scene.environment, scene.background]) if (t && t.isTexture) out.add(t);
}

export async function prepareSceneForRender(renderer, scene, camera, { offscreen = null, skipRender = false } = {}) {
  await waitForTextures();

  // 暫時顯示所有物件（例如比賽中離鏡頭太近而被隱藏的對手），確保它們的資料也先準備好
  const hidden = [];
  scene.traverse((o) => { if (o.visible === false) { hidden.push(o); o.visible = true; } });
  const culled = [];
  scene.traverse((o) => { if (o.frustumCulled) { culled.push(o); o.frustumCulled = false; } });
  try {
    scene.updateMatrixWorld(true);
    if (renderer.compileAsync) await renderer.compileAsync(scene, camera);
    else renderer.compile(scene, camera);

    const textures = new Set();
    collectTextures(scene, textures);
    for (const t of textures) {
      try { renderer.initTexture(t); } catch (e) { /* 個別貼圖上傳失敗不阻擋進入 */ }
    }

    // 實際畫一幀：建立幾何資料（含形態鍵）、陰影貼圖、透明/折射用的渲染目標。
    // 以前會畫三幀並在每幀後等 requestAnimationFrame，多出來的幀幾乎都是重複工作，
    // 而且等待下一個畫面更新在畫面更新率低或忙碌時可能拖很久，是載入過久的主因之一。
    // offscreen：背景預先建立其他賽道時，畫到離屏目標，避免把別條賽道畫到畫面上
    if (skipRender) {
      // 背景已預先準備過的場景：貼圖、著色器、陰影都已建立，不再重畫準備幀（關閉視錐剔除、顯示隱藏物件的那一幀很貴）
    } else if (offscreen) {
      const prev = renderer.getRenderTarget();
      renderer.setRenderTarget(offscreen);
      try { renderer.render(scene, camera); } finally { renderer.setRenderTarget(prev); }
    } else {
      renderer.render(scene, camera);
    }
    await waitForTextures();
  } finally {
    for (const o of hidden) o.visible = false;
    for (const o of culled) o.frustumCulled = true;
  }
  // 仍正常畫一幀，讓載入畫面收起前畫布上已經是新場景
  if (skipRender && !offscreen) renderer.render(scene, camera);
}
