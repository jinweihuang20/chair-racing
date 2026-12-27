import * as THREE from 'three';

// 即時 3D 後視鏡：
// 1. 專用的後向透視相機，把後方畫面畫進小型 RenderTarget（每 2 幀更新一次，約 30fps）。
// 2. 主畫面畫完後，用正交貼圖四邊形把 RenderTarget 水平鏡像貼到 DOM 鏡框 #rearviewMirror 的玻璃範圍內。
// 全程 WebGL2，不使用後製處理；關閉設定時完全不執行，零 GPU 成本。

const IS_COARSE_PTR = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
const RT_MAX_W = IS_COARSE_PTR ? 224 : 288;
const RT_MAX_H = IS_COARSE_PTR ? 66 : 84;
const MIRROR_UPDATE_INTERVAL = IS_COARSE_PTR ? 3 : 2;
const MIRROR_MAX_FAR = 135;

const VERT = /* glsl */`
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const FRAG = /* glsl */`
  uniform sampler2D tMirror;
  uniform float uAspect;
  uniform float uRadius;
  varying vec2 vUv;
  void main() {
    // 水平鏡像：只翻轉取樣 UV，不影響場景的背面剔除
    vec4 c = texture2D(tMirror, vec2(1.0 - vUv.x, vUv.y));
    vec2 p = vUv * 2.0 - 1.0;
    // 深色鏡面玻璃：四周輕微暗角
    float edge = smoothstep(0.55, 1.08, max(abs(p.x) * 0.8, abs(p.y)));
    c.rgb *= mix(1.0, 0.58, edge);
    // 上方玻璃反光
    float sheen = smoothstep(0.25, 1.0, vUv.y) * (1.0 - smoothstep(0.1, 0.95, abs(p.x))) * 0.07;
    c.rgb += sheen;
    // 圓角遮罩，配合鏡框圓角
    vec2 q = vec2((vUv.x - 0.5) * uAspect, vUv.y - 0.5);
    vec2 b = vec2(0.5 * uAspect, 0.5) - vec2(uRadius);
    float d = length(max(abs(q) - b, 0.0)) - uRadius;
    float aa = fwidth(d) + 1e-4;
    float mask = 1.0 - smoothstep(-aa, aa, d);
    gl_FragColor = vec4(c.rgb, mask);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export class RearviewMirror {
  constructor(renderer, scene) {
    this.renderer = renderer;
    this.scene = scene;
    this.enabled = true;
    this.frame = 0;
    this.hasImage = false;
    this.rt = null;
    this.camera = new THREE.PerspectiveCamera(46, 3.5, 0.08, 600);
    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quadScene = new THREE.Scene();
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        tMirror: { value: null },
        uAspect: { value: 3.5 },
        uRadius: { value: 0.12 },
      },
      vertexShader: VERT,
      fragmentShader: FRAG,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      toneMapped: true,
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
    this._hidden = [];
    this._lastAspect = 0;
    this._rect = { x: 0, y: 0, w: 0, h: 0 };
    this._glassEl = null;
    this._lastFrameEl = null;
    this._rectValid = false;
    this._measureTick = 0;
    this._onResize = () => { this._rectValid = false; };
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', this._onResize, { passive: true });
      window.addEventListener('orientationchange', this._onResize, { passive: true });
    }
  }

  setEnabled(on) {
    this.enabled = !!on;
    this._rectValid = false;
    if (!this.enabled) this.hasImage = false;
  }

  ensureTarget(aspect) {
    let w = RT_MAX_W;
    let h = Math.round(w / aspect);
    if (h > RT_MAX_H) { h = RT_MAX_H; w = Math.round(h * aspect); }
    w = Math.max(64, w); h = Math.max(24, h);
    if (this.rt && this.rt.width === w && this.rt.height === h) return;
    if (this.rt) this.rt.dispose();
    const rt = new THREE.WebGLRenderTarget(w, h, {
      depthBuffer: true,
      stencilBuffer: false,
      generateMipmaps: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    rt.texture.generateMipmaps = false;
    this.rt = rt;
    this.material.uniforms.tMirror.value = rt.texture;
    this.hasImage = false;
  }

  hideForPass(raceRenderer) {
    const list = this._hidden;
    list.length = 0;
    const hide = (o) => { if (o && o.visible) { o.visible = false; list.push(o); } };
    const idx = raceRenderer.localViewIndex();
    const v = raceRenderer.views[idx];
    if (!v) return;
    hide(v.model);
    hide(v.blob);
    hide(v.nameplate);
    if (v.nightFx) {
      hide(v.nightFx.headDot);
      hide(v.nightFx.tailL);
      hide(v.nightFx.tailR);
    }
    const fleet = raceRenderer.petFleet;
    const pf = fleet && fleet.map ? fleet.map.get(v.r.id) : null;
    if (pf) { hide(pf.group); if (pf.built) hide(pf.built.group); }
    // 後視鏡不需要繪製透明粒子特效，省去大量 overdraw
    if (raceRenderer.footPushFx) hide(raceRenderer.footPushFx.group);
    if (raceRenderer.driftFx) hide(raceRenderer.driftFx.group);
    if (raceRenderer.wallHitFx) hide(raceRenderer.wallHitFx.group);
    if (raceRenderer.slipstreamFx) hide(raceRenderer.slipstreamFx.group);
    if (raceRenderer.startBurstFx) hide(raceRenderer.startBurstFx.group);
    return v;
  }

  restoreAfterPass() {
    for (const o of this._hidden) o.visible = true;
    this._hidden.length = 0;
  }

  placeCamera(v, track, aspect, farHint) {
    const h = v.r.heading || 0;
    const fx = Math.sin(h), fz = Math.cos(h);
    const px = v.model.position.x, py = v.model.position.y || 0, pz = v.model.position.z;
    // 鏡頭放在椅子後方一點、略高於椅背，朝行進方向的反方向往後看
    const back = 0.95;
    const cam = this.camera;
    cam.position.set(px - fx * back, py + 1.62, pz - fz * back);
    const lookDist = 9;
    const lx = px - fx * (back + lookDist);
    const lz = pz - fz * (back + lookDist);
    let ly = py - 0.9; // 稍微往下俯看路面，後方追上來的選手清楚可見
    if (track && track.hasElevation) {
      const n = track.nearest(lx, lz);
      ly = track.heightAtS(n.s) + 0.25;
    }
    cam.up.set(0, 1, 0);
    cam.lookAt(lx, ly, lz);
    if (Math.abs(cam.aspect - aspect) > 1e-3) {
      cam.aspect = aspect;
      cam.updateProjectionMatrix();
    }
    const wantFar = farHint ? Math.min(farHint, MIRROR_MAX_FAR) : MIRROR_MAX_FAR;
    if (Math.abs(cam.far - wantFar) > 1) { cam.far = wantFar; cam.updateProjectionMatrix(); }
  }

  // 回傳鏡框玻璃在畫布上的 CSS 像素矩形（WebGL 座標，原點左下）
  measure(frameEl) {
    if (this._lastFrameEl !== frameEl) {
      this._lastFrameEl = frameEl;
      this._glassEl = frameEl.querySelector('.rv-glass') || frameEl;
      this._rectValid = false;
    }
    this._measureTick++;
    if (this._rectValid && (this._measureTick % 60 !== 0)) {
      return this._rect;
    }
    const canvas = this.renderer.domElement;
    const cr = canvas.getBoundingClientRect();
    const gr = this._glassEl.getBoundingClientRect();
    if (gr.width < 4 || gr.height < 4 || cr.width < 4 || cr.height < 4) {
      this._rectValid = false;
      return null;
    }
    const r = this._rect;
    r.x = gr.left - cr.left;
    r.y = cr.bottom - gr.bottom;
    r.w = gr.width;
    r.h = gr.height;
    this._rectValid = true;
    return r;
  }

  render(frameEl, raceRenderer) {
    if (!this.enabled || !frameEl) return;
    const rect = this.measure(frameEl);
    if (!rect) return;
    const idx = raceRenderer.localViewIndex();
    const v = raceRenderer.views[idx];
    if (!v) return;
    const aspect = rect.w / rect.h;
    this.ensureTarget(aspect);

    const renderer = this.renderer;
    this.frame++;
    if (!this.hasImage || this.frame % MIRROR_UPDATE_INTERVAL === 0) {
      this.placeCamera(v, raceRenderer.world && raceRenderer.world.track, aspect, raceRenderer.camera.far);
      this.hideForPass(raceRenderer);
      const prevTarget = renderer.getRenderTarget();
      const sm = renderer.shadowMap;
      const prevAuto = sm.autoUpdate;
      const prevNeeds = sm.needsUpdate;
      // 主畫面剛更新過陰影，後視鏡這趟沿用即可，省一次陰影繪製
      sm.autoUpdate = false;
      sm.needsUpdate = false;
      try {
        renderer.setRenderTarget(this.rt);
        renderer.render(this.scene, this.camera);
        this.hasImage = true;
      } finally {
        renderer.setRenderTarget(prevTarget);
        sm.autoUpdate = prevAuto;
        sm.needsUpdate = prevNeeds;
        this.restoreAfterPass();
      }
    }
    if (!this.hasImage) return;

    // 合成到主畫布的鏡框位置
    const prevAutoClear = renderer.autoClear;
    const prevScissorTest = renderer.getScissorTest();
    const size = renderer.getSize(_size);
    renderer.autoClear = false;
    try {
      renderer.setViewport(rect.x, rect.y, rect.w, rect.h);
      renderer.setScissor(rect.x, rect.y, rect.w, rect.h);
      renderer.setScissorTest(true);
      renderer.clearDepth();
      this.material.uniforms.uAspect.value = aspect;
      renderer.render(this.quadScene, this.quadCam);
    } finally {
      renderer.setScissorTest(prevScissorTest);
      renderer.setViewport(0, 0, size.x, size.y);
      renderer.setScissor(0, 0, size.x, size.y);
      renderer.autoClear = prevAutoClear;
    }
  }

  dispose() {
    if (this.rt) { this.rt.dispose(); this.rt = null; }
    this.quad.geometry.dispose();
    this.material.dispose();
  }
}

const _size = new THREE.Vector2();
