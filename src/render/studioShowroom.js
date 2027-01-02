import * as THREE from 'three';

// 極簡攝影棚展示間：大廳、改裝、選賽道、多人大廳與等候室共用的輕量背景。
// 不使用後製（Bloom）與 WebGPU，全部以程序化貼圖、加法混色光環與三點打光做出展示台效果。

const GOLD = 0xf0b840;
const STUDIO_FOG = 0x0a0d15;
const STUDIO_BG = 0x070910;
const PEDESTAL_R = 1.62;      // 單人展示台半徑
const PEDESTAL_H = 0.07;      // 展示台高度（台面在 y = 0）
const LINEUP_MAX_R = 5.6;

function canvasTexture(w, h, draw, { srgb = true } = {}) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// 背景圓頂：上深下略亮的垂直漸層，靠近地平線融入霧色
function domeTexture() {
  return canvasTexture(8, 512, (g, w, h) => {
    const grd = g.createLinearGradient(0, 0, 0, h);
    grd.addColorStop(0.0, '#03050a');
    grd.addColorStop(0.30, '#070a13');
    grd.addColorStop(0.47, '#0e1424');
    grd.addColorStop(0.56, '#161d30');
    grd.addColorStop(0.64, '#0e121c');
    grd.addColorStop(0.78, '#0b0e17');
    grd.addColorStop(1.0, '#0b0e17');
    g.fillStyle = grd;
    g.fillRect(0, 0, w, h);
  });
}

// 騎士背後的暖金輪廓光暈（貼在圓頂內側、永遠在鏡頭對面）
function backlightTexture() {
  return canvasTexture(512, 512, (g, w, h) => {
    const grd = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    grd.addColorStop(0.0, 'rgba(255, 214, 130, 0.62)');
    grd.addColorStop(0.18, 'rgba(240, 184, 64, 0.40)');
    grd.addColorStop(0.42, 'rgba(214, 140, 48, 0.16)');
    grd.addColorStop(0.72, 'rgba(150, 90, 30, 0.04)');
    grd.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, w, h);
  });
}

// 地面：由內而外漸暗，遠處完全融入背景霧色，地平線不留硬邊
function floorTexture() {
  return canvasTexture(1024, 1024, (g, w) => {
    const c = w / 2;
    const grd = g.createRadialGradient(c, c, 0, c, c, c);
    grd.addColorStop(0.0, '#3a3d45');
    grd.addColorStop(0.06, '#34373f');
    grd.addColorStop(0.14, '#24272e');
    grd.addColorStop(0.26, '#161920');
    grd.addColorStop(0.40, '#0e1118');
    grd.addColorStop(0.60, '#0a0d15');
    grd.addColorStop(1.0, '#0a0d15');
    g.fillStyle = grd;
    g.fillRect(0, 0, w, w);
    // 遠處逐漸透明，露出圓頂下半部，讓地面與背景在地平線無縫融合
    g.globalCompositeOperation = 'destination-in';
    const fade = g.createRadialGradient(c, c, 0, c, c, c);
    fade.addColorStop(0.0, 'rgba(0,0,0,1)');
    fade.addColorStop(0.22, 'rgba(0,0,0,1)');
    fade.addColorStop(0.55, 'rgba(0,0,0,0)');
    fade.addColorStop(1.0, 'rgba(0,0,0,0)');
    g.fillStyle = fade;
    g.fillRect(0, 0, w, w);
  });
}

// 展示台頂面：霧面緞質深色拉絲金屬 + 細同心圓
function pedestalTopTexture() {
  return canvasTexture(1024, 1024, (g, w) => {
    const c = w / 2;
    const grd = g.createRadialGradient(c, c, 0, c, c, c);
    grd.addColorStop(0.0, '#2a2f3a');
    grd.addColorStop(0.45, '#22262f');
    grd.addColorStop(0.82, '#1a1d25');
    grd.addColorStop(1.0, '#14161c');
    g.fillStyle = grd;
    g.fillRect(0, 0, w, w);
    // 拉絲：從中心向外的細放射紋
    for (let i = 0; i < 2600; i++) {
      const a = Math.random() * Math.PI * 2;
      const r0 = Math.random() * c;
      const r1 = r0 + 20 + Math.random() * 90;
      const light = Math.random() > 0.5;
      g.strokeStyle = light ? 'rgba(255,255,255,0.028)' : 'rgba(0,0,0,0.05)';
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(c + Math.cos(a) * r0, c + Math.sin(a) * r0);
      g.lineTo(c + Math.cos(a) * r1, c + Math.sin(a) * r1);
      g.stroke();
    }
    // 細同心圓
    for (let r = 18; r < c - 6; r += 11) {
      g.strokeStyle = (Math.round(r / 11) % 4 === 0) ? 'rgba(255,255,255,0.055)' : 'rgba(0,0,0,0.10)';
      g.lineWidth = 1.2;
      g.beginPath();
      g.arc(c, c, r, 0, Math.PI * 2);
      g.stroke();
    }
  }, { srgb: true });
}

// 地面柔光暈：中央暖色光池，向外淡出
function floorHaloTexture() {
  return canvasTexture(512, 512, (g, w) => {
    const c = w / 2;
    const grd = g.createRadialGradient(c, c, 0, c, c, c);
    grd.addColorStop(0.0, 'rgba(255, 206, 120, 0.30)');
    grd.addColorStop(0.22, 'rgba(240, 184, 64, 0.16)');
    grd.addColorStop(0.5, 'rgba(120, 140, 190, 0.06)');
    grd.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, w, w);
  });
}

// 金色光環外的柔光（徑向環狀漸層）
function ringGlowTexture() {
  return canvasTexture(512, 512, (g, w) => {
    const c = w / 2;
    const grd = g.createRadialGradient(c, c, 0, c, c, c);
    grd.addColorStop(0.0, 'rgba(240,184,64,0)');
    grd.addColorStop(0.70, 'rgba(240,184,64,0)');
    grd.addColorStop(0.80, 'rgba(240,184,64,0.10)');
    grd.addColorStop(0.845, 'rgba(255,214,120,0.55)');
    grd.addColorStop(0.87, 'rgba(240,184,64,0.22)');
    grd.addColorStop(0.95, 'rgba(240,184,64,0.04)');
    grd.addColorStop(1.0, 'rgba(240,184,64,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, w, w);
  });
}

// 椅子底部的柔和接觸陰影
function contactTexture() {
  return canvasTexture(256, 256, (g, w) => {
    const c = w / 2;
    const grd = g.createRadialGradient(c, c, 0, c, c, c);
    grd.addColorStop(0.0, 'rgba(0,0,0,0.62)');
    grd.addColorStop(0.45, 'rgba(0,0,0,0.34)');
    grd.addColorStop(0.8, 'rgba(0,0,0,0.08)');
    grd.addColorStop(1.0, 'rgba(0,0,0,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, w, w);
  });
}

// 頂部聚光燈的光錐：上亮下淡
function coneTexture() {
  return canvasTexture(4, 128, (g, w, h) => {
    const grd = g.createLinearGradient(0, 0, 0, h);
    grd.addColorStop(0, 'rgba(255, 226, 170, 0.0)');
    grd.addColorStop(0.35, 'rgba(255, 226, 170, 0.35)');
    grd.addColorStop(1, 'rgba(255, 214, 140, 1.0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, w, h);
  });
}

export class StudioShowroom {
  constructor(scene, renderer, camera) {
    this.scene = scene;
    this.renderer = renderer;
    this.camera = camera;
    this.active = false;
    this.group = new THREE.Group();
    this.group.name = 'studioShowroom';
    this.isMobile = matchMedia('(pointer: coarse)').matches || Math.min(innerWidth, innerHeight) < 500;
    this.stageRadius = PEDESTAL_R;
    this.build();
  }

  build() {
    const g = this.group;

    // ---- 背景圓頂 ----
    this.dome = new THREE.Mesh(
      new THREE.SphereGeometry(90, 40, 24),
      new THREE.MeshBasicMaterial({ map: domeTexture(), side: THREE.BackSide, fog: false, depthWrite: false }),
    );
    this.dome.renderOrder = -10;
    this.dome.frustumCulled = false;
    g.add(this.dome);

    // 背後暖金光暈：跟著鏡頭方位轉到騎士背後
    this.backlight = new THREE.Mesh(
      new THREE.PlaneGeometry(30, 15),
      new THREE.MeshBasicMaterial({ map: backlightTexture(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }),
    );
    this.backlight.renderOrder = -9;
    g.add(this.backlight);

    // ---- 地面 ----
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(80, 72),
      new THREE.MeshBasicMaterial({ map: floorTexture(), transparent: true, depthWrite: false }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -PEDESTAL_H;
    floor.receiveShadow = true;
    g.add(floor);
    this.floor = floor;

    // 地面光池
    this.halo = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ map: floorHaloTexture(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    this.halo.rotation.x = -Math.PI / 2;
    this.halo.position.y = -PEDESTAL_H + 0.004;
    g.add(this.halo);

    // ---- 展示台（可依人數縮放）----
    this.stage = new THREE.Group();
    g.add(this.stage);

    const sideMat = new THREE.MeshStandardMaterial({ color: 0x1b1e26, roughness: 0.32, metalness: 0.85 });
    this.pedestal = new THREE.Mesh(new THREE.CylinderGeometry(PEDESTAL_R, PEDESTAL_R + 0.015, PEDESTAL_H, 128, 1, false), sideMat);
    this.pedestal.position.y = -PEDESTAL_H / 2;
    this.pedestal.receiveShadow = true;
    this.pedestal.castShadow = false;
    this.stage.add(this.pedestal);

    const top = new THREE.Mesh(
      new THREE.CircleGeometry(PEDESTAL_R - 0.012, 128),
      new THREE.MeshStandardMaterial({ map: pedestalTopTexture(), roughness: 0.48, metalness: 0.62 }),
    );
    top.rotation.x = -Math.PI / 2;
    top.position.y = 0.0005;
    top.receiveShadow = true;
    this.stage.add(top);

    // 斜角金屬邊：台面外緣一圈亮金屬
    const bevel = new THREE.Mesh(
      new THREE.TorusGeometry(PEDESTAL_R - 0.006, 0.012, 10, 160),
      new THREE.MeshStandardMaterial({ color: 0x9aa3b2, roughness: 0.22, metalness: 1.0 }),
    );
    bevel.rotation.x = Math.PI / 2;
    bevel.position.y = -0.004;
    this.stage.add(bevel);

    // 側面底部的金屬飾條
    const trim = new THREE.Mesh(
      new THREE.TorusGeometry(PEDESTAL_R + 0.012, 0.007, 8, 160),
      new THREE.MeshStandardMaterial({ color: 0x6b7382, roughness: 0.28, metalness: 1.0 }),
    );
    trim.rotation.x = Math.PI / 2;
    trim.position.y = -PEDESTAL_H + 0.008;
    this.stage.add(trim);

    // 內圈金色細環
    const inner = new THREE.Mesh(
      new THREE.RingGeometry(PEDESTAL_R * 0.70, PEDESTAL_R * 0.70 + 0.012, 160),
      new THREE.MeshBasicMaterial({ color: GOLD, transparent: true, opacity: 0.55, depthWrite: false }),
    );
    inner.rotation.x = -Math.PI / 2;
    inner.position.y = 0.0015;
    this.stage.add(inner);
    const inner2 = new THREE.Mesh(
      new THREE.RingGeometry(PEDESTAL_R * 0.40, PEDESTAL_R * 0.40 + 0.006, 128),
      new THREE.MeshBasicMaterial({ color: GOLD, transparent: true, opacity: 0.22, depthWrite: false }),
    );
    inner2.rotation.x = -Math.PI / 2;
    inner2.position.y = 0.0015;
    this.stage.add(inner2);

    // 外圈品牌金發光環（不受光、加法混色，免後製也有霓虹感）
    this.glowRing = new THREE.Mesh(
      new THREE.TorusGeometry(PEDESTAL_R + 0.075, 0.016, 10, 192),
      new THREE.MeshBasicMaterial({ color: 0xffd27a, toneMapped: false }),
    );
    this.glowRing.rotation.x = Math.PI / 2;
    this.glowRing.position.y = -PEDESTAL_H + 0.02;
    this.stage.add(this.glowRing);

    this.ringGlow = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ map: ringGlowTexture(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    this.ringGlow.rotation.x = -Math.PI / 2;
    this.ringGlow.position.y = -PEDESTAL_H + 0.006;
    this.stage.add(this.ringGlow);

    // 椅子底下的接觸陰影
    this.contact = new THREE.Mesh(
      new THREE.PlaneGeometry(1.25, 1.25),
      new THREE.MeshBasicMaterial({ map: contactTexture(), transparent: true, depthWrite: false, opacity: 0.85 }),
    );
    this.contact.rotation.x = -Math.PI / 2;
    this.contact.position.y = 0.0025;
    this.contact.renderOrder = 1;
    g.add(this.contact);

    // 頂部聚光燈的淡光錐
    this.cone = new THREE.Mesh(
      new THREE.CylinderGeometry(0.55, 2.05, 6.2, 48, 1, true),
      new THREE.MeshBasicMaterial({
        map: coneTexture(), transparent: true, opacity: 0.055, blending: THREE.AdditiveBlending,
        depthWrite: false, side: THREE.DoubleSide, fog: false,
      }),
    );
    this.cone.position.y = 3.1;
    this.cone.renderOrder = 5;
    this.cone.visible = false;
    g.add(this.cone);

    // ---- 三點攝影棚打光 ----
    // 主光：暖中性、前上方 3/4，投射柔和陰影
    const key = new THREE.DirectionalLight(0xfff1de, 3.15);
    key.castShadow = true;
    const ss = this.isMobile ? 1024 : 2048;
    key.shadow.mapSize.set(ss, ss);
    const sc = key.shadow.camera;
    sc.left = -4; sc.right = 4; sc.top = 4; sc.bottom = -4; sc.near = 0.5; sc.far = 30;
    key.shadow.bias = -0.0003;
    key.shadow.normalBias = 0.015;
    key.shadow.radius = 4;
    g.add(key);
    g.add(key.target);
    this.key = key;

    // 補光：冷灰藍半球光，增加暗部層次
    this.hemi = new THREE.HemisphereLight(0x8fa6d6, 0x14161d, 0.38);
    g.add(this.hemi);
    this.fill = new THREE.DirectionalLight(0x9fb6e6, 0.55);
    g.add(this.fill);
    g.add(this.fill.target);

    // 輪廓光：背後暖金強光，勾出肩膀、頭盔、椅背與滾輪邊緣
    this.rim = new THREE.SpotLight(0xffc46a, 54, 24, Math.PI / 5.2, 0.55, 1.4);
    g.add(this.rim);
    g.add(this.rim.target);
    // 第二輪廓光用聚光燈並只照椅子本體圖層，避免在地面上打出一大片矩形亮斑
    this.rim2 = new THREE.SpotLight(0xffd9a0, 15, 16, Math.PI / 9, 0.7, 1.2);
    g.add(this.rim2);
    g.add(this.rim2.target);

    this.fog = new THREE.Fog(STUDIO_FOG, 6, 34);
    this.setStageRadius(PEDESTAL_R);
  }

  // 展示台半徑：單人用預設大小；等候室多人排隊時放大到容納整排
  setStageRadius(r) {
    const R = Math.min(LINEUP_MAX_R, Math.max(PEDESTAL_R, r));
    if (Math.abs(R - this.stageRadius) < 1e-3 && this.halo.scale.x !== 1) return;
    this.stageRadius = R;
    const s = R / PEDESTAL_R;
    this.stage.scale.set(s, 1, s);
    this.halo.scale.set(R * 7.5, R * 7.5, 1);
    this.ringGlow.scale.set((PEDESTAL_R + 0.075) * 2 / 0.845, (PEDESTAL_R + 0.075) * 2 / 0.845, 1);
    this.cone.scale.set(Math.max(1, s * 0.8), 1, Math.max(1, s * 0.8));
    const ext = Math.max(4, R * 1.6);
    const sc = this.key.shadow.camera;
    sc.left = -ext; sc.right = ext; sc.top = ext; sc.bottom = -ext;
    sc.updateProjectionMatrix();
  }

  setContact(x, z, size = 1.25, visible = true) {
    this.contact.visible = visible;
    this.contact.position.x = x;
    this.contact.position.z = z;
    this.contact.scale.set(size / 1.25, size / 1.25, 1);
  }

  enter() {
    const rr = this.rendererRef;
    // 先收起目前賽道（保留在快取，回到比賽或之後可直接取回）
    if (this.scene.fog && this.scene.fog !== this.fog) { /* 由呼叫端 park */ }
    if (!this.group.parent) this.scene.add(this.group);
    this.scene.background = new THREE.Color(STUDIO_BG);
    this.scene.environment = this.studioEnv || null;
    this.scene.fog = this.fog;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.scene.environmentIntensity = 1.28;
    this.camera.far = 300;
    this.camera.near = 0.05;
    this.camera.fov = 62;
    this.camera.updateProjectionMatrix();
    if (this.renderer.shadowMap) this.renderer.shadowMap.needsUpdate = true;
    this.active = true;
  }

  leave() {
    if (this.group.parent) this.scene.remove(this.group);
    if (this.scene.fog === this.fog) this.scene.fog = null;
    this.active = false;
  }

  // 每幀：讓主光、輪廓光與背後光暈跟著鏡頭方位，旋轉預覽時打光關係保持一致
  update(focusX = 0, focusZ = 0) {
    if (!this.active) return;
    const cam = this.camera;
    const dx = cam.position.x - focusX, dz = cam.position.z - focusZ;
    const a = Math.atan2(dx, dz); // 鏡頭所在方位
    const fx = Math.sin(a), fz = Math.cos(a); // 指向鏡頭
    // 主光：鏡頭方向偏左（或右）約 40°、高處
    const ka = a - 0.72;
    this.key.position.set(focusX + Math.sin(ka) * 5.2, 6.4, focusZ + Math.cos(ka) * 5.2);
    this.key.target.position.set(focusX, 0.3, focusZ);
    // 補光：鏡頭另一側
    const fa = a + 1.25;
    this.fill.position.set(focusX + Math.sin(fa) * 6, 2.6, focusZ + Math.cos(fa) * 6);
    this.fill.target.position.set(focusX, 0.8, focusZ);
    // 輪廓光：騎士背後偏一側、略高
    const ra = a + Math.PI - 0.55;
    this.rim.position.set(focusX + Math.sin(ra) * 4.2, 3.6, focusZ + Math.cos(ra) * 4.2);
    this.rim.target.position.set(focusX, 0.9, focusZ);
    const rb = a + Math.PI + 0.75;
    this.rim2.position.set(focusX + Math.sin(rb) * 5, 2.2, focusZ + Math.cos(rb) * 5);
    this.rim2.target.position.set(focusX, 0.8, focusZ);
    // 背後光暈：圓頂內側、鏡頭對面
    const bd = 40;
    this.backlight.position.set(focusX - fx * bd, 6.4, focusZ - fz * bd);
    this.backlight.lookAt(cam.position.x, 6.4, cam.position.z);
  }
}
