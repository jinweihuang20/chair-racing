import { waitForTextures } from './assets.js';

// 載入畫面期間，把場景「真正畫出來」之前需要的準備工作全部做完：
// 1. 等所有貼圖下載/解碼完成
// 2. 先編譯場景中所有材質的著色器／管線（WebGPU Pipeline / WebGL Shader）。
// 3. 若後端支援 initTexture，預先將貼圖上傳到 GPU。
// 4. 暫時關閉視錐剔除並實際畫一幀，讓幾何資料、陰影貼圖與渲染目標先建立好。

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
    // Three.js r170 的 WebGPURenderer.compileAsync 內部誤少傳 doublePassList 參數給 _renderTransparents，
    // 只要場景有透明物件就會拋出 "reading 'isShadowNodeMaterial'" 並中斷整個準備流程。
    // WebGPURenderer 由下方實際 render() 一次建立並快取所需管線；只有舊版 WebGLRenderer 才呼叫 compile。
    if (!renderer.isWebGPURenderer) {
      if (typeof renderer.compileAsync === 'function') await renderer.compileAsync(scene, camera);
      else if (typeof renderer.compile === 'function') renderer.compile(scene, camera);
    }

    if (typeof renderer.initTexture === 'function') {
      const textures = new Set();
      collectTextures(scene, textures);
      for (const t of textures) {
        try { renderer.initTexture(t); } catch (e) { /* 個別貼圖上傳失敗不阻擋進入 */ }
      }
    }

    if (skipRender) {
      // 背景已預先準備過的場景：管線、貼圖、陰影都已建立，不再重畫準備幀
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
  if (skipRender && !offscreen) renderer.render(scene, camera);
}
