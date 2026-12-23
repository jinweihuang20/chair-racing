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

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

export async function prepareSceneForRender(renderer, scene, camera) {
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

    // 實際畫幾幀：第一幀建立各種 GPU 資源，之後的幀讓非同步完成的部分穩定下來
    for (let i = 0; i < 3; i++) {
      renderer.render(scene, camera);
      await nextFrame();
    }
    await waitForTextures();
  } finally {
    for (const o of hidden) o.visible = false;
    for (const o of culled) o.frustumCulled = true;
  }
}
