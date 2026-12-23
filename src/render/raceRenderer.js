import * as THREE from 'three';
import { buildChair, disposeObject } from './chairModel.js';
import { buildEnvironment } from './trackMesh.js';
import { radialShadowTexture } from './assets.js';
import { PUSH } from '../sim/world.js';
import { legPoseFor } from './footPose.js';

const lerp = (a, b, t) => a + (b - a) * t;
function lerpAngle(a, b, t) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

export class RaceRenderer {
  constructor(renderer, scene, camera) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.views = [];
    this.envGroup = null;
    this.camPos = new THREE.Vector3();
    this.camLook = new THREE.Vector3();
    this.camInit = false;
    this.shake = 0;
    this.time = 0;
    this.isMobile = matchMedia('(pointer: coarse)').matches || Math.min(innerWidth, innerHeight) < 500;
    // 已建立過的賽道場景（環境、光源、環境光照/背景設定）依賽道保留。
    // 以前切到別條賽道時會把目前場景整個丟掉，切回來或第一次切過去都要重新建立幾何、重新上傳貼圖與陰影貼圖；
    // 保留後切回已看過的賽道只要把場景放回，第一次切到的賽道也可以在選單閒置時先在背景建好。
    this.envCache = new Map();
    this.envTrackId = null;
  }

  hasEnv(trackId) {
    return (this.envTrackId === trackId && !!this.envGroup) || this.envCache.has(trackId);
  }

  // 把目前的賽道場景從畫面移開但保留（不釋放幾何、貼圖、陰影貼圖）
  parkEnv() {
    if (!this.envGroup || !this.envTrackId) return;
    this.scene.remove(this.envGroup);
    if (this.sun) { this.scene.remove(this.sun); this.scene.remove(this.sun.target); }
    if (this.hemi) this.scene.remove(this.hemi);
    this.envCache.set(this.envTrackId, {
      group: this.envGroup, cfg: this.cfg, sun: this.sun, hemi: this.hemi,
      environment: this.scene.environment, background: this.scene.background,
      backgroundBlurriness: this.scene.backgroundBlurriness, backgroundIntensity: this.scene.backgroundIntensity,
      exposure: this.renderer.toneMappingExposure,
    });
    this.envGroup = null; this.sun = null; this.hemi = null; this.envTrackId = null;
  }

  restoreEnv(trackId) {
    const c = this.envCache.get(trackId);
    if (!c) return false;
    this.envCache.delete(trackId);
    this.scene.add(c.group);
    if (c.sun) { this.scene.add(c.sun); this.scene.add(c.sun.target); }
    if (c.hemi) this.scene.add(c.hemi);
    this.envGroup = c.group; this.cfg = c.cfg; this.sun = c.sun; this.hemi = c.hemi;
    this.scene.environment = c.environment;
    this.scene.background = c.background;
    this.scene.backgroundBlurriness = c.backgroundBlurriness;
    this.scene.backgroundIntensity = c.backgroundIntensity;
    this.renderer.toneMappingExposure = c.exposure;
    this.envTrackId = trackId;
    return true;
  }

  async load(world, { shadows = true, reuseEnv = false } = {}) {
    this.world = world;
    const trackId = world.track.def.id;
    if (reuseEnv && this.envGroup) {
      this.clear({ keepEnv: true });
    } else if (this.envTrackId === trackId && this.envGroup) {
      this.clear({ keepEnv: true });
    } else {
      this.clear();
      if (!this.restoreEnv(trackId)) {
        await this.buildEnv(world, shadows);
        this.envTrackId = trackId;
      }
    }
    this.addRacers(world);
    this.camInit = false;
  }

  async buildEnv(world, shadows) {
    const { group, cfg } = await buildEnvironment(this.scene, world.track, this.renderer);
    this.envGroup = group;
    this.cfg = cfg;

    // 主光源（陰影）
    const sun = new THREE.DirectionalLight(cfg.sun.color, cfg.sun.intensity);
    sun.position.set(...cfg.sun.dir).multiplyScalar(30);
    sun.castShadow = shadows;
    const sc = sun.shadow.camera;
    sc.left = -14; sc.right = 14; sc.top = 14; sc.bottom = -14; sc.near = 1; sc.far = 90;
    const ss = this.isMobile ? 1024 : 2048;
    sun.shadow.mapSize.set(ss, ss);
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.02;
    sun.shadow.radius = 3;
    this.scene.add(sun);
    this.scene.add(sun.target);
    this.sun = sun;
    const hemi = new THREE.HemisphereLight(0xffffff, 0x555555, cfg.hemi);
    this.scene.add(hemi);
    this.hemi = hemi;
  }

  addRacers(world) {
    const blobTex = radialShadowTexture();
    for (const r of world.racers) {
      const model = buildChair(r.custom, { riderVariant: r.index ?? 0 });
      this.scene.add(model);
      const blob = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.5), new THREE.MeshBasicMaterial({ map: blobTex, transparent: true, depthWrite: false, opacity: 0.55 }));
      blob.rotation.x = -Math.PI / 2;
      blob.position.y = 0.015;
      this.scene.add(blob);
      this.views.push({ r, model, blob, prev: null, casterAngle: r.heading });
    }
    this.camInit = false;
  }

  // keepEnv = true：保留目前的場景、光源與陰影貼圖，只清掉椅子（同一條賽道在選單與比賽之間切換時使用）
  clear({ keepEnv = false } = {}) {
    for (const v of this.views) {
      this.scene.remove(v.model); disposeObject(v.model);
      this.scene.remove(v.blob);
      if (v.blob.geometry) v.blob.geometry.dispose();
      if (v.blob.material) v.blob.material.dispose();
    }
    this.views = [];
    if (keepEnv && this.envGroup) return;
    // 換到別條賽道：目前的場景保留起來，之後切回來可以直接用
    if (this.envGroup && this.envTrackId) { this.parkEnv(); return; }
    if (this.envGroup) { this.scene.remove(this.envGroup); disposeObject(this.envGroup); this.envGroup = null; }
    if (this.sun) {
      this.scene.remove(this.sun); this.scene.remove(this.sun.target);
      // 釋放陰影貼圖，否則每次重建場景都會留下一張 2048x2048 的陰影貼圖
      if (this.sun.shadow) this.sun.shadow.dispose();
      this.sun = null;
    }
    if (this.hemi) { this.scene.remove(this.hemi); this.hemi = null; }
  }

  addShake(v) { this.shake = Math.min(0.5, this.shake + v); }

  // 儲存上一步狀態供內插
  snapshot() {
    for (const v of this.views) {
      const r = v.r;
      v.prev = { x: r.x, z: r.z, heading: r.heading };
    }
  }

  update(dt, alpha, mode = 'race') {
    this.time += dt;
    const states = [];
    for (const v of this.views) {
      const r = v.r;
      let x = r.x, z = r.z, h = r.heading;
      if (v.prev && alpha < 1) {
        x = lerp(v.prev.x, r.x, alpha);
        z = lerp(v.prev.z, r.z, alpha);
        h = lerpAngle(v.prev.heading, r.heading, alpha);
      }
      states.push({ x, z, h });
      const m = v.model;
      m.position.set(x, 0, z);
      // 椅背朝前：整個椅子（含騎士）相對行進方向轉 180 度，騎士面向後方
      m.rotation.y = h + Math.PI;
      const ud = m.userData;
      const speed = Math.hypot(r.vx, r.vz);
      // 側傾 + 晃動
      // 模型轉了 180 度，局部座標的左右/前後傾方向也要反號
      // 椅腳與輪子不傾斜，永遠貼在地面上；左右搖只作用在上半部（sway），幅度依椅子類型
      ud.lean.rotation.z = 0;
      ud.lean.rotation.x = 0;
      const swayK = ud.swayFactor ?? 1;
      if (ud.sway) {
        ud.sway.rotation.z = -(r.lean + r.wobble) * swayK;
        // 前後傾也只動上半部，且摺疊椅（剛性）不傾
        ud.sway.rotation.x = -(r.pitch + Math.sin(this.time * 17 + r.index) * 0.004 * Math.min(1, speed / 10)) * (swayK > 0 ? 1 : 0);
      }
      ud.swivel.rotation.y = r.seatSpin;
      if (ud.rider) {
        const upper = ud.rider.userData.upper;
        upper.rotation.z = -(r.lean + r.wobble) * 0.8 * swayK;
        upper.rotation.x = -r.pitch * 1.3 + this.pushLean(r);
        if (ud.rider.userData.setLegPose) ud.rider.userData.setLegPose(this.smoothLegPose(v, r, dt));
        // 姿勢與傾斜都套用後，把沉到地板下的腳抬回地面上
        if (ud.rider.userData.keepFeetAboveFloor) ud.rider.userData.keepFeetAboveFloor();
      }
      // 滾輪：輪子朝向移動方向，並隨速度旋轉
      const moveDir = speed > 0.5 ? Math.atan2(r.vx, r.vz) : h;
      for (const c of ud.casters) {
        let rel = moveDir - (h + Math.PI);
        c.userData.fork.rotation.y = rel;
        c.userData.fork.children.forEach((ch) => { if (ch.geometry && ch.geometry.type === 'CylinderGeometry' && ch.rotation.z !== 0) ch.rotation.x = r.wheelSpin; });
      }
      if (ud.accessory) {
        const a = ud.accessory;
        if (a.userData.spin) a.userData.spin.rotation.z += dt * (6 + speed * 1.5);
        if (a.userData.flag) {
          const pos = a.userData.flag.geometry.attributes.position;
          const b = a.userData.flagBase;
          for (let i = 0; i < pos.count; i++) {
            const bx = b[i * 3];
            const k = (bx + 0.13) / 0.26;
            pos.setZ(i, Math.sin(bx * 18 + this.time * (8 + speed)) * 0.05 * k * (0.4 + speed / 15));
          }
          pos.needsUpdate = true;
        }
      }
      v.blob.position.set(x, 0.016, z);
      v.blob.visible = v.hiddenNear !== true;
    }

    // 相機
    const pv = this.views[0];
    if (!pv) return;
    const ps = states[0];
    const r = pv.r;
    const speed = Math.hypot(r.vx, r.vz);
    if (mode === 'race') {
      // 稍微拉遠、視線放低，讓騎士往前踩到地面的腳完整留在畫面內
      const back = (this.portrait ? 3.3 : 3.3) + speed * 0.02;
      const height = (this.portrait ? 2.25 : 2.05) + speed * 0.006;
      // 相機朝向：跟隨椅子朝向但稍微平滑，漂移時看向速度方向
      const velH = speed > 2 ? Math.atan2(r.vx, r.vz) : ps.h;
      const targetH = lerpAngle(ps.h, velH, 0.35 * (r.driftAmount || 0) + 0.15);
      if (this.camHeading === undefined || !this.camInit) this.camHeading = targetH;
      this.camHeading = lerpAngle(this.camHeading, targetH, 1 - Math.exp(-dt * 5));
      const fx = Math.sin(this.camHeading), fz = Math.cos(this.camHeading);
      const desired = new THREE.Vector3(ps.x - fx * back, height, ps.z - fz * back);
      const look = new THREE.Vector3(ps.x + Math.sin(ps.h) * 7, 0.3, ps.z + Math.cos(ps.h) * 7);
      if (!this.camInit) {
        this.camPos.copy(desired); this.camLook.copy(look); this.camInit = true;
      } else {
        this.camPos.lerp(desired, 1 - Math.exp(-dt * 18));
        this.camLook.lerp(look, 1 - Math.exp(-dt * 12));
      }
      this.camera.position.copy(this.camPos);
      if (this.shake > 0.001) {
        // 撞擊震動用連續的正弦擺動，不用每幀亂數，避免畫面整片亂跳
        this.camera.position.x += Math.sin(this.time * 47) * this.shake * 0.09;
        this.camera.position.y += Math.sin(this.time * 39 + 1.3) * this.shake * 0.07;
        this.shake *= Math.exp(-dt * 6);
      }
      this.camera.lookAt(this.camLook);
      const targetFov = this.baseFov + Math.min(12, speed * 0.45);
      this.camera.fov = lerp(this.camera.fov, targetFov, 1 - Math.exp(-dt * 3));
      this.camera.updateProjectionMatrix();
    }

    // 陰影跟隨玩家
    if (this.sun) {
      const d = this.cfg.sun.dir;
      this.sun.position.set(ps.x + d[0] * 30, d[1] * 30, ps.z + d[2] * 30);
      this.sun.target.position.set(ps.x, 0, ps.z);
    }
  }

  // 腿部姿勢平滑：滑行（coast）姿勢與坐姿的腳高度差約 7 公分，而且滑行時會帶動大腿/髖部。
  // 開始踩地的那一步腳從滑行姿勢直接變回坐姿、踩完結束那一步又直接變回滑行姿勢，
  // 煞車按下/放開也會直接切換，腿和髖部就會一格一格地跳。
  // 這裡讓顯示用的形態鍵權重以短時間常數追上目標，姿勢切換變成快速但不跳動的過渡。
  smoothLegPose(v, r, dt) {
    const target = legPoseFor(r);
    if (!v.legShown || dt <= 0) { v.legShown = { ...target }; return v.legShown; }
    const shown = v.legShown;
    const a = 1 - Math.exp(-dt / 0.06);
    for (const name in target) if (!(name in shown)) shown[name] = 0;
    for (const name in shown) {
      const t = target[name] || 0;
      shown[name] += (t - shown[name]) * a;
      if (Math.abs(t - shown[name]) < 0.002) shown[name] = t;
    }
    return shown;
  }

  // 踩地時上身略微前傾（往騎士面向的方向）
  pushLean(r) {
    let m = 0;
    for (const t of [r.pushL, r.pushR]) {
      if (t >= 0) m = Math.max(m, Math.sin(Math.PI * Math.min(1, t / PUSH.duration)));
    }
    return m * 0.16;
  }

  // 椅背朝前後，跟在後面的對手會面向鏡頭、離鏡頭很近時會擋住畫面：
  // 離鏡頭太近的其他椅子先隱藏（拉遠後再出現）
  hideNearCamera(mode) {
    const cam = this.camera.position;
    this.views.forEach((v, i) => {
      let vis = true;
      if (mode === 'race' && i > 0) {
        const dx = v.model.position.x - cam.x, dz = v.model.position.z - cam.z;
        const d = Math.hypot(dx, dz);
        const wasHidden = v.hiddenNear === true;
        vis = wasHidden ? d > 2.3 : d > 1.9;
        v.hiddenNear = !vis;
      } else v.hiddenNear = false;
      v.model.visible = vis;
      v.blob.visible = vis;
    });
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }
}
