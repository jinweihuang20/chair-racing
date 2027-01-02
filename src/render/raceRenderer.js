import * as THREE from 'three';
import { buildChair, disposeObject } from './chairModel.js';
import { buildEnvironment } from './trackMesh.js';
import { radialShadowTexture } from './assets.js';
import { newPushVis, updatePushVis, leanAmount } from './pushVisual.js';
import { legPoseFor } from './footPose.js';
import { applyVictoryPose } from './victoryPoses.js';
import { SkidMarks } from './skidMarks.js';
import { NitroFx } from './nitroFx.js';
import { GhostRenderer } from './ghostRenderer.js';
import { PetFleet } from './petFollower.js';
import { FootPushFx } from './footPushFx.js';
import { DriftFx } from './driftFx.js';
import { WallHitFx } from './wallHitFx.js';
import { SlipstreamFx } from './slipstreamFx.js';
import { StartBurstFx } from './startBurstFx.js';

const lerp = (a, b, t) => a + (b - a) * t;
const NITRO_LEAN_ANGLE = 0.28; // 氮氣加速時身體傾斜約 16 度
// 等速移動目標的連續時間指數追蹤：在變動幀長 dt 下保持穩態落後距離恆定（避免 33ms/50ms 幀時相機與椅子前後拉扯）
function smoothFollowVec(cur, prevTarget, target, k, dt) {
  if (dt <= 0) return;
  const kdt = k * dt;
  const e = Math.exp(-kdt);
  const dx = target.x - prevTarget.x, dy = target.y - prevTarget.y, dz = target.z - prevTarget.z;
  if (dx * dx + dy * dy + dz * dz > 25 || kdt < 1e-4) {
    cur.lerp(target, 1 - e);
    return;
  }
  const c = (1 - e) / kdt;
  cur.x = target.x + (cur.x - prevTarget.x) * e - dx * c;
  cur.y = target.y + (cur.y - prevTarget.y) * e - dy * c;
  cur.z = target.z + (cur.z - prevTarget.z) * e - dz * c;
}
const _floorN = new THREE.Vector3();
const _floorPlane = { x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0 };
function lerpAngle(a, b, t) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}
function angleDiff(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}
const _frameRider = new THREE.Vector3();
const _frameTarget = new THREE.Vector3();
const _frameFwd = new THREE.Vector3();
const _frameUp = new THREE.Vector3(0, 1, 0);
// 畫面座標框景保護：若騎士投影的水平位置超出安全範圍，繞垂直軸把視線轉回騎士，避免急彎飄移時滑出左右邊緣。
// 安全範圍內不作用，所以直線與一般過彎維持原本的平滑跟隨。
function frameRiderHorizontally(camera, rider, state, dt, limit = 0.42) {
  camera.updateMatrixWorld(true);
  camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
  _frameRider.copy(rider).project(camera);
  const ax = Math.abs(_frameRider.x);
  let want = 0;
  if (_frameRider.z < 1 && ax > limit) {
    camera.getWorldDirection(_frameFwd);
    const camYaw = Math.atan2(_frameFwd.x, _frameFwd.z);
    const riderYaw = Math.atan2(rider.x - camera.position.x, rider.z - camera.position.z);
    const off = angleDiff(riderYaw, camYaw);
    const targetOff = off * (limit / ax);
    want = off - targetOff;
  }
  const prev = state.yaw || 0;
  const k = Math.abs(want) > Math.abs(prev) ? 16 : 7;
  state.yaw = prev + (want - prev) * (1 - Math.exp(-dt * k));
  if (Math.abs(state.yaw) > 1e-4) {
    camera.rotateOnWorldAxis(_frameUp, state.yaw);
    camera.updateMatrixWorld(true);
  }
}

function makeNameplateSprite(name, { color = '#f0b840', isAI = false, isBotFill = false } = {}) {
  const cv = document.createElement('canvas');
  const w = 320, h = 76;
  cv.width = w; cv.height = h;
  const g = cv.getContext('2d');
  const label = isBotFill ? `[AI] ${name}` : (isAI ? `${name} (AI)` : name);
  g.font = '700 30px "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", system-ui, sans-serif';
  const textW = Math.min(w - 56, g.measureText(label).width);
  const pillW = Math.max(96, textW + 46);
  const pillH = 48;
  const px = (w - pillW) / 2;
  const py = (h - pillH) / 2;

  g.fillStyle = isBotFill ? 'rgba(12, 16, 24, 0.72)' : 'rgba(10, 14, 22, 0.86)';
  g.beginPath();
  g.roundRect(px, py, pillW, pillH, 10);
  g.fill();
  g.strokeStyle = isBotFill ? 'rgba(255,255,255,0.22)' : 'rgba(243,245,248,0.62)';
  g.lineWidth = 2.5;
  g.stroke();

  g.fillStyle = color;
  g.beginPath();
  g.arc(px + 18, py + pillH / 2, 6.5, 0, Math.PI * 2);
  g.fill();

  g.fillStyle = isBotFill ? '#cbd5e1' : '#f8fafc';
  g.textBaseline = 'middle';
  g.textAlign = 'left';
  g.fillText(label, px + 32, py + pillH / 2 + 1, pillW - 44);

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false });
  const sp = new THREE.Sprite(mat);
  sp.scale.set(1.55, 0.37, 1);
  sp.renderOrder = 20;
  sp.userData.tex = tex;
  sp.userData.labelKey = label;
  return sp;
}


let _headlightBeamTex = null;
function headlightBeamTexture() {
  if (_headlightBeamTex) return _headlightBeamTex;
  const c = document.createElement('canvas');
  c.width = 128; c.height = 256;
  const g = c.getContext('2d');
  // PlaneGeometry rotateX(-90°) 後：v=1 (y=0) 靠近車頭 (-Z)，v=0 (y=256) 往前展開 (+Z)
  // 用逐列柔和羽化的雙燈光錐，避免出現生硬白色梯形邊界
  g.clearRect(0, 0, 128, 256);
  const img = g.createImageData(128, 256);
  const d = img.data;
  for (let y = 0; y < 256; y++) {
    const t = y / 255; // 0 = near chair, 1 = far ahead
    // 前緣 0..0.10 柔和淡入，中後段平滑指數衰減
    const fadeIn = Math.min(1, t / 0.10);
    const fadeOut = Math.pow(Math.max(0, 1 - t), 1.65);
    const rowAlpha = fadeIn * fadeIn * fadeOut * 0.36;
    // 光束半寬隨距離展開（以正規化座標 0..1 表示）
    const halfW = 0.08 + t * 0.36;
    const warm = Math.max(0, 1 - t * 1.15);
    const rCol = Math.round(226 + warm * 29);
    const gCol = Math.round(234 + warm * 10);
    const bCol = Math.round(255 - warm * 46);
    for (let x = 0; x < 128; x++) {
      const nx = (x - 63.5) / 64;
      const g2 = Math.exp(-(nx * nx) / (halfW * halfW * 0.42));
      const a = Math.round(Math.max(0, Math.min(1, rowAlpha * g2)) * 255);
      const idx = (y * 128 + x) * 4;
      d[idx] = rCol;
      d[idx + 1] = gCol;
      d[idx + 2] = bCol;
      d[idx + 3] = a;
    }
  }
  g.putImageData(img, 0, 0);
  _headlightBeamTex = new THREE.CanvasTexture(c);
  _headlightBeamTex.colorSpace = THREE.SRGBColorSpace;
  return _headlightBeamTex;
}

// 追尾鏡頭距離（設定「鏡頭距離」）
export const CHASE_DIST_DEFAULT = 3.3;
export const CHASE_DIST_MIN = 2.6;
export const CHASE_DIST_MAX = 7.0;

export class RaceRenderer {
  setCameraDist(dist) {
    const d = Number(dist);
    this.cameraDist = Number.isFinite(d) ? Math.min(CHASE_DIST_MAX, Math.max(CHASE_DIST_MIN, d)) : CHASE_DIST_DEFAULT;
  }

  // 依鏡頭距離算出追尾鏡頭的後方距離、高度與前視距離；拉遠時鏡頭稍微抬高、看得更前面
  chaseCameraParams(speed = 0) {
    const baseBack = this.cameraDist;
    const distDelta = baseBack - CHASE_DIST_DEFAULT;
    const height = Math.max(1.4, (this.portrait ? 2.25 : 2.05) + distDelta * 0.28 + speed * 0.006);
    const lookAhead = 7 + Math.max(0, distDelta) * 0.6;
    return { back: baseBack + speed * 0.02, height, lookAhead };
  }

  constructor(renderer, scene, camera) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.views = [];
    this.envGroup = null;
    this.camPos = new THREE.Vector3();
    this.camLook = new THREE.Vector3();
    this.camDesiredPrev = new THREE.Vector3();
    this.camLookPrev = new THREE.Vector3();
    this.camInit = false;
    this.camFollowInit = false;
    this.shake = 0;
    this.cameraDist = CHASE_DIST_DEFAULT; // 設定「鏡頭距離」：追尾鏡頭在選手後方的基本距離（公尺）
    this.time = 0;
    this.victoryTime = 0;
    this.isMobile = matchMedia('(pointer: coarse)').matches || Math.min(innerWidth, innerHeight) < 500;
    this.envCache = new Map();
    this.envTrackId = null;
    this.localPlayerId = 'player';
    this.getRenderOffset = null;
    this.updateAtmosphere = null;
    this.cullGroups = null;
    this.envStats = null;
    this.envFog = null;
    this.envCameraFar = 800;
    this.blurActive = 0;
    this.speedFxEl = null;
    this.skidMarks = new SkidMarks(scene);
    this.nitroFx = new NitroFx(scene);
    this.ghostRenderer = new GhostRenderer(scene);
    this.ghostActive = false;
    this.petFleet = new PetFleet(scene);
    this.footPushFx = new FootPushFx(scene);
    this.footContactOut = {};
    this.driftFx = new DriftFx(scene);
    this.wallHitFx = new WallHitFx(scene);
    this.slipstreamFx = new SlipstreamFx(scene);
    this.startBurstFx = new StartBurstFx(scene);
    this.boostFx = 0;
  }

  setRenderer(renderer) {
    this.renderer = renderer;
  }

  ensureSpeedFx() {
    if (this.speedFxEl) return this.speedFxEl;
    if (typeof document === 'undefined') return null;
    const host = this.renderer?.domElement?.parentElement || document.body;
    const el = document.createElement('div');
    el.className = 'speed-fx';
    el.setAttribute('aria-hidden', 'true');
    host.appendChild(el);
    this.speedFxEl = el;
    return el;
  }

  updateAtmosphereAndCull() {
    if (this.updateAtmosphere) this.updateAtmosphere(this.camera.position);
    if (this.cullGroups) {
      const cx = this.camera.position.x, cy = this.camera.position.y, cz = this.camera.position.z;
      for (let i = 0; i < this.cullGroups.length; i++) {
        const cg = this.cullGroups[i];
        const dx = cg.cx - cx, dy = cg.cy - cy, dz = cg.cz - cz;
        cg.obj.visible = (dx * dx + dy * dy + dz * dz) <= (cg.maxDist * cg.maxDist);
      }
    }
  }

  hasEnv(trackId) {
    return (this.envTrackId === trackId && !!this.envGroup) || this.envCache.has(trackId);
  }

  cachedEnvIds() {
    const ids = [...this.envCache.keys()];
    if (this.envTrackId && this.envGroup && !ids.includes(this.envTrackId)) ids.push(this.envTrackId);
    return ids;
  }

  parkEnv() {
    if (!this.envGroup || !this.envTrackId) return;
    this.scene.remove(this.envGroup);
    if (this.sun) {
      this.scene.remove(this.sun);
      this.scene.remove(this.sun.target);
      // 釋放非當前賽道的陰影貼圖顯存，保留賽道幾何與材質；切回時由 WebGLShadowMap 自動重建
      if (this.sun.shadow) {
        if (this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null; }
        if (this.sun.shadow.mapPass) { this.sun.shadow.mapPass.dispose(); this.sun.shadow.mapPass = null; }
      }
    }
    if (this.hemi) this.scene.remove(this.hemi);
    this.envCache.set(this.envTrackId, {
      group: this.envGroup, cfg: this.cfg, sun: this.sun, hemi: this.hemi,
      environment: this.scene.environment, background: this.scene.background,
      backgroundBlurriness: this.scene.backgroundBlurriness, backgroundIntensity: this.scene.backgroundIntensity,
      environmentIntensity: this.scene.environmentIntensity, rim: this.rim,
      fog: this.scene.fog, cameraFar: this.envCameraFar,
      updateAtmosphere: this.updateAtmosphere, cullGroups: this.cullGroups, stats: this.envStats,
      exposure: this.renderer.toneMappingExposure,
    });
    if (this.rim) this.scene.remove(this.rim);
    this.rim = null;
    this.envGroup = null; this.sun = null; this.hemi = null; this.envTrackId = null;
    this.envFog = null;
    this.scene.fog = null;
    this.updateAtmosphere = null; this.cullGroups = null; this.envStats = null; this.envCameraFar = 800;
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
    this.scene.environmentIntensity = c.environmentIntensity ?? 1;
    this.rim = c.rim || null;
    if (this.rim) this.scene.add(this.rim);
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.envFog = c.fog || null;
    this.scene.fog = this.envFog;
    this.envCameraFar = c.cameraFar || 800;
    this.camera.far = this.envCameraFar;
    this.camera.updateProjectionMatrix();
    this.updateAtmosphere = c.updateAtmosphere || null;
    this.cullGroups = c.cullGroups || null;
    this.envStats = c.stats || null;
    this.renderer.toneMappingExposure = c.exposure;
    if (this.renderer && this.renderer.shadowMap) this.renderer.shadowMap.needsUpdate = true;
    this.envTrackId = trackId;
    return true;
  }

  async load(world, { shadows = true, reuseEnv = false, localPlayerId = 'player', getRenderOffset = null } = {}) {
    this.world = world;
    this.localPlayerId = localPlayerId;
    this.getRenderOffset = getRenderOffset;
    this.victoryTime = 0;
    const trackId = this.world.track.open && this.world.track.direction === 'reverse' ? `${this.world.track.def.id}:reverse` : this.world.track.def.id;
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
    // 新的一場比賽：清掉上一場留下的甩尾胎痕
    this.skidMarks.reset(world.track);
    this.nitroFx.clear();
    this.petFleet.ensure(this.views);
    this.footPushFx.setTrack(world.track.def.id);
    this.footPushFx.clear();
    this.driftFx.clear();
    this.wallHitFx.clear();
    this.slipstreamFx.clear();
    this.startBurstFx.clear();
    this.camInit = false;
    this.camFollowInit = false;
  }

  async buildEnv(world, shadows) {
    const res = await buildEnvironment(this.scene, this.world.track, this.renderer);
    const { group, cfg } = res;
    this.envGroup = group;
    this.cfg = cfg;
    this.envFog = res.fog || null;
    this.scene.fog = this.envFog;
    this.envCameraFar = res.cameraFar || 800;
    this.camera.far = this.envCameraFar;
    this.camera.updateProjectionMatrix();
    this.updateAtmosphere = res.updateAtmosphere || null;
    this.cullGroups = res.cullGroups || null;
    this.envStats = res.stats || null;

    const sun = new THREE.DirectionalLight(cfg.sun.color, cfg.sun.intensity);
    sun.position.set(...cfg.sun.dir).multiplyScalar(30);
    sun.castShadow = shadows;
    const sc = sun.shadow.camera;
    sc.left = -14; sc.right = 14; sc.top = 14; sc.bottom = -14; sc.near = 1; sc.far = 90;
    const ss = this.isMobile ? 1024 : 2048;
    sun.shadow.mapSize.set(ss, ss);
    // 陰影範圍已跟著選手移動，維持 ±14m；偏移量避免條紋狀陰影雜訊與陰影脫離物體
    sun.shadow.bias = -0.0003;
    sun.shadow.normalBias = 0.03;
    sun.shadow.radius = cfg.shadowRadius ?? 3;
    this.scene.add(sun);
    this.scene.add(sun.target);
    this.sun = sun;
    const hemi = new THREE.HemisphereLight(cfg.hemiSky ?? 0xffffff, cfg.hemiGround ?? 0x555555, cfg.hemi);
    this.scene.add(hemi);
    this.hemi = hemi;

    // 輪廓光：不投影的平行光，從主光反方向、偏低的位置打來，在角色、椅背與金屬邊緣勾出亮邊。
    // 目標點掛在光源底下，方向固定，不必跟著選手移動。手機不加入這盞光，維持原本的逐像素光照成本。
    if (this.rim) this.scene.remove(this.rim);
    this.rim = null;
    if (cfg.rim && !this.isMobile) {
      const rim = new THREE.DirectionalLight(cfg.rim.color, cfg.rim.intensity);
      const d = cfg.sun.dir;
      rim.position.set(-d[0] * 20, 7, -d[2] * 20);
      rim.target.position.copy(rim.position).negate();
      rim.add(rim.target);
      rim.castShadow = false;
      this.scene.add(rim);
      this.rim = rim;
    }
  }

  addRacers(world) {
    const blobTex = radialShadowTexture();
    let aiCounter = 0;
    for (const r of world.racers) {
      // 每位真人選手都顯示自己選擇的人物；AI 輪流分配三位角色
      const isHuman = !r.isBotFill && !( !world.multiplayer && r.isAI );
      const variant = isHuman ? (r.custom.riderIndex ?? 0) : (aiCounter++ % 3);
      const model = buildChair(r.custom, { riderVariant: variant });
      this.scene.add(model);
      const blob = new THREE.Mesh(
        new THREE.PlaneGeometry(1.5, 1.5),
        new THREE.MeshBasicMaterial({ map: blobTex, transparent: true, depthWrite: false, opacity: 0.68 })
      );
      blob.rotation.x = -Math.PI / 2;
      blob.position.y = 0.015;
      this.scene.add(blob);
      let nameplate = null;
      if (world.multiplayer && r.id !== this.localPlayerId) {
        nameplate = makeNameplateSprite(r.name, { color: r.custom.color, isAI: r.isAI, isBotFill: r.isBotFill });
        this.scene.add(nameplate);
      }
      let nightFx = null;
      if (this.cfg && this.cfg.night) {
        const isLocal = r.id === this.localPlayerId;
        nightFx = { isLocal };
        const headDot = new THREE.Mesh(
          new THREE.SphereGeometry(0.075, 8, 6),
          new THREE.MeshBasicMaterial({ color: 0xfff4d6 })
        );
        this.scene.add(headDot);
        nightFx.headDot = headDot;
        const tailGeo = new THREE.BoxGeometry(0.11, 0.042, 0.036);
        const tailMat = new THREE.MeshBasicMaterial({ color: 0xff2233 });
        const tailL = new THREE.Mesh(tailGeo, tailMat);
        const tailR = new THREE.Mesh(tailGeo, tailMat);
        this.scene.add(tailL, tailR);
        nightFx.tailL = tailL; nightFx.tailR = tailR;
        if (isLocal) {
          const beam = new THREE.Mesh(
            new THREE.PlaneGeometry(8.8, 22),
            new THREE.MeshBasicMaterial({
              map: headlightBeamTexture(),
              transparent: true,
              depthWrite: false,
              blending: THREE.AdditiveBlending,
              side: THREE.DoubleSide,
            })
          );
          beam.rotation.order = 'YXZ';
          this.scene.add(beam);
          nightFx.beam = beam;
          // 輕量無陰影 SpotLight（照亮前方 12-45m 彎道與護欄，不耗陰影貼圖效能）
          const spot = new THREE.SpotLight(0xfff1d6, 30, 54, Math.PI / 4.6, 0.85, 1.3);
          spot.castShadow = false;
          this.scene.add(spot);
          this.scene.add(spot.target);
          nightFx.spot = spot;
        }
      }
      this.views.push({ r, model, blob, nameplate, nightFx, prev: null, casterAngle: r.heading });
    }
    this.camInit = false;
    this.camFollowInit = false;
  }

  localViewIndex() {
    const i = this.views.findIndex((v) => v.r.id === this.localPlayerId);
    return i >= 0 ? i : 0;
  }

  clear({ keepEnv = false } = {}) {
    for (const v of this.views) {
      this.scene.remove(v.model); disposeObject(v.model);
      this.scene.remove(v.blob);
      if (v.blob.geometry) v.blob.geometry.dispose();
      if (v.blob.material) v.blob.material.dispose();
      if (v.nameplate) {
        this.scene.remove(v.nameplate);
        if (v.nameplate.userData.tex) v.nameplate.userData.tex.dispose();
        if (v.nameplate.material) v.nameplate.material.dispose();
      }
      if (v.nightFx) {
        const nf = v.nightFx;
        for (const key of ['headDot', 'tailL', 'tailR', 'beam']) {
          if (nf[key]) {
            this.scene.remove(nf[key]);
            if (nf[key].geometry) nf[key].geometry.dispose();
            if (nf[key].material) nf[key].material.dispose();
          }
        }
        if (nf.spot) {
          this.scene.remove(nf.spot);
          this.scene.remove(nf.spot.target);
        }
      }
    }
    this.views = [];
    this.skidMarks.clear();
    this.nitroFx.clear();
    this.ghostRenderer.clear();
    this.ghostActive = false;
    this.petFleet.clear();
    this.footPushFx.clear();
    this.driftFx.clear();
    this.wallHitFx.clear();
    this.slipstreamFx.clear();
    this.startBurstFx.clear();
    if (keepEnv && this.envGroup) return;
    if (this.envGroup && this.envTrackId) { this.parkEnv(); return; }
    if (this.envGroup) { this.scene.remove(this.envGroup); disposeObject(this.envGroup); this.envGroup = null; }
    if (this.sun) {
      this.scene.remove(this.sun); this.scene.remove(this.sun.target);
      if (this.sun.shadow) this.sun.shadow.dispose();
      this.sun = null;
    }
    if (this.hemi) { this.scene.remove(this.hemi); this.hemi = null; }
    if (this.rim) { this.scene.remove(this.rim); this.rim = null; }
  }

  setGhosts(entries = []) {
    this.ghostRenderer.setGhosts(entries);
    this.ghostActive = !!(entries && entries.length);
  }
  clearGhosts() {
    this.ghostRenderer.clear();
    this.ghostActive = false;
  }
  getGhostPositions() {
    return this.ghostRenderer.lastPositions;
  }
  addShake(v) { this.shake = Math.min(0.5, this.shake + v); }

  snapshot() {
    for (const v of this.views) {
      const r = v.r;
      if (!v.prev) {
        v.prev = {
          x: r.x, z: r.z, heading: r.heading,
          lean: r.lean || 0, pitch: r.pitch || 0, wobble: r.wobble || 0, seatSpin: r.seatSpin || 0, steerVis: r.steerVis || 0,
        };
      } else {
        v.prev.x = r.x; v.prev.z = r.z; v.prev.heading = r.heading;
        v.prev.lean = r.lean || 0; v.prev.pitch = r.pitch || 0;
        v.prev.wobble = r.wobble || 0; v.prev.seatSpin = r.seatSpin || 0; v.prev.steerVis = r.steerVis || 0;
      }
    }
  }

  update(dt, alpha, mode = 'race') {
    this.time += dt;
    if (mode === 'results') this.victoryTime += dt;
    else this.victoryTime = 0;

    const localIdx = this.localViewIndex();
    const states = [];
    this.views.forEach((v, idx) => {
      const r = v.r;
      let x = r.x, z = r.z, h = r.heading;
      if (v.prev && alpha < 1 && mode !== 'results') {
        x = lerp(v.prev.x, r.x, alpha);
        z = lerp(v.prev.z, r.z, alpha);
        h = lerpAngle(v.prev.heading, r.heading, alpha);
      }
      let off = null;
      if (this.getRenderOffset && mode !== 'results') {
        off = this.getRenderOffset(r.id);
        if (off) { x += off.x; z += off.z; h += off.h; }
      }
      states.push({ x, z, h });
      const m = v.model;
      // 山道海拔：椅子與騎士放在路面高度上，並依行進方向的坡度前後傾斜
      const trk = this.world.track;
      let gy = 0, slopePitch = 0;
      if (trk.hasElevation) {
        if (v.elevHint === undefined) v.elevHint = -1;
        const nr = trk.nearest(x, z, v.elevHint);
        v.elevHint = nr.index;
        gy = trk.heightAtS(nr.s);
        const tp = trk.pointAtS(nr.s);
        const along = Math.sin(h) * tp.tx + Math.cos(h) * tp.tz; // 椅背朝前，但行進方向仍是 h
        slopePitch = Math.atan(trk.gradeAtS(nr.s) * along);
      }
      m.position.set(x, gy, z);
      const ud = m.userData;
      // 椅背在前（預設）：整個椅子轉 180 度；椅背在後：椅子與正向騎士直接朝行進方向
      const backFront = ud.backrestFront !== false;
      const baseYaw = backFront ? h + Math.PI : h;
      const speed = Math.hypot(r.vx, r.vz);

      if (v.nameplate) {
        v.nameplate.position.set(x, 1.88 + gy, z);
        const wantKey = r.isBotFill ? `[AI] ${r.name}` : (r.isAI ? `${r.name} (AI)` : r.name);
        if (v.nameplate.userData.labelKey !== wantKey) {
          this.scene.remove(v.nameplate);
          if (v.nameplate.userData.tex) v.nameplate.userData.tex.dispose();
          if (v.nameplate.material) v.nameplate.material.dispose();
          v.nameplate = makeNameplateSprite(r.name, { color: r.custom.color, isAI: r.isAI, isBotFill: r.isBotFill });
          v.nameplate.position.set(x, 1.88 + gy, z);
          this.scene.add(v.nameplate);
        }
        v.nameplate.visible = mode === 'race' && v.hiddenNear !== true;
      }

      if (mode === 'results' && idx === localIdx) {
        // 結算畫面：玩家騎士演出所選的勝利姿勢
        m.rotation.x = 0;
        ud.lean.rotation.set(0, 0, 0);
        applyVictoryPose(m, r.custom.victoryPose || 'nod', this.victoryTime, r.custom.chairType, baseYaw);
      } else {
        // 椅背朝前：整個椅子（含騎士）相對行進方向轉 180 度，騎士面向後方
        m.rotation.order = 'YXZ';
        m.rotation.y = baseYaw;
        // 模型繞 Y 轉了 180 度，前後傾斜的正負號跟著反過來；上坡時椅背（前方）抬高
        m.rotation.x = backFront ? -slopePitch : slopePitch;
        ud.lean.rotation.z = 0;
        ud.lean.rotation.x = 0;
        const swayK = ud.swayFactor ?? 1;
        const interpPrev = v.prev && alpha < 1 && mode !== 'results';
        const lean = (interpPrev ? lerp(v.prev.lean, r.lean, alpha) : r.lean) + (off?.lean || 0);
        const pitch = (interpPrev ? lerp(v.prev.pitch, r.pitch, alpha) : r.pitch) + (off?.pitch || 0);
        const wobble = (interpPrev ? lerp(v.prev.wobble, r.wobble, alpha) : r.wobble) + (off?.wobble || 0);
        const seatSpin = (interpPrev ? lerp(v.prev.seatSpin, r.seatSpin, alpha) : r.seatSpin) + (off?.seatSpin || 0);
        if (ud.sway) {
          ud.sway.rotation.z = -(lean + wobble) * swayK;
          ud.sway.rotation.x = -(pitch + Math.sin(this.time * 17 + r.index) * 0.004 * Math.min(1, speed / 10)) * (swayK > 0 ? 1 : 0);
        }
        ud.swivel.rotation.y = seatSpin;
        if (ud.rider) {
          const upper = ud.rider.userData.upper;
          upper.rotation.z = -(lean + wobble) * 0.8 * swayK;
          upper.rotation.x = -pitch * 1.3 + this.pushLean(v, r, dt);
          if (!backFront) {
            // 正向乘坐：頭部與上身隨轉向／漂移往彎內看
            const sv = (interpPrev && v.prev.steerVis !== undefined ? lerp(v.prev.steerVis, r.steerVis || 0, alpha) : (r.steerVis || 0));
            upper.rotation.y = sv * 0.32;
            const boost = ((r.nitroTimer || 0) <= 0 && (r.perfectStartTimer || 0) > 0.3) ? 0.08 : 0;
            upper.rotation.x += boost;
          } else if (upper.rotation.y !== 0) {
            upper.rotation.y = 0;
          }
          // 氮氣加速傾斜：以臀部為支點。
          // 椅背在後（正向乘坐，模型 +Z 朝行進方向）：後仰，頭往 -Z（行進反方向）倒。
          // 椅背在前（整個椅子轉 180 度，模型 +Z 朝行進反方向）：前傾，頭往 -Z（即行進方向）倒。
          // 兩種模式在模型座標中都是繞 X 軸負角度，差別在椅子本身的 180 度轉向。
          {
            const np = ud.rider.userData.nitroPivot || upper;
            const want = (r.nitroTimer || 0) > 0 ? 1 : 0;
            if (v.nitroLean === undefined) v.nitroLean = 0;
            v.nitroLean += (want - v.nitroLean) * (1 - Math.exp(-Math.max(dt, 0) * (want ? 11 : 5)));
            if (want === 0 && v.nitroLean < 0.002) v.nitroLean = 0;
            np.rotation.x = -NITRO_LEAN_ANGLE * v.nitroLean;
          }
          if (ud.rider.userData.setLegPose) ud.rider.userData.setLegPose(this.smoothLegPose(v, r, dt));
          if (ud.rider.userData.keepFeetAboveFloor) {
            if (slopePitch !== 0) {
              _floorN.set(0, 1, 0).applyQuaternion(m.quaternion).normalize();
              _floorPlane.x = x; _floorPlane.y = gy; _floorPlane.z = z;
              _floorPlane.nx = _floorN.x; _floorPlane.ny = _floorN.y; _floorPlane.nz = _floorN.z;
              ud.rider.userData.keepFeetAboveFloor(gy, _floorPlane);
            } else {
              ud.rider.userData.keepFeetAboveFloor(gy);
            }
          }
        }
      }

      // 滾輪：輪子朝向移動方向，並隨速度旋轉
      const moveDir = speed > 0.5 ? Math.atan2(r.vx, r.vz) : h;
      for (const c of ud.casters) {
        const rel = moveDir - m.rotation.y;
        c.userData.fork.rotation.y = rel;
        c.userData.fork.children.forEach((ch) => {
          if (ch.geometry && ch.geometry.type === 'CylinderGeometry' && ch.rotation.z !== 0) ch.rotation.x = r.wheelSpin;
        });
      }
      if (ud.animate) ud.animate(this.time, ud, r.wheelSpin);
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
        if (a.userData.jetGlow) {
          const pulse = 0.65 + 0.35 * Math.sin(this.time * (6 + speed * 0.5));
          a.userData.jetGlow.emissiveIntensity = 0.9 * pulse + Math.min(0.8, speed * 0.04);
        }
      }
      v.blob.position.set(x, 0.016 + gy, z);
      if (v.nightFx) {
        const nf = v.nightFx;
        const fx = Math.sin(h), fz = Math.cos(h);
        const rx = Math.cos(h), rz = -Math.sin(h);
        nf.headDot.position.set(x + fx * 0.48, gy + 0.56, z + fz * 0.48);
        nf.tailL.position.set(x - fx * 0.36 - rx * 0.20, gy + 0.50, z - fz * 0.36 - rz * 0.20);
        nf.tailR.position.set(x - fx * 0.36 + rx * 0.20, gy + 0.50, z - fz * 0.36 + rz * 0.20);
        nf.tailL.rotation.y = h;
        nf.tailR.rotation.y = h;
        if (nf.beam) {
          const distAhead = 11.8;
          const beamRise = Math.sin(slopePitch) * distAhead;
          nf.beam.position.set(x + fx * distAhead, gy + 0.09 + beamRise, z + fz * distAhead);
          nf.beam.rotation.set(-Math.PI / 2 - slopePitch, h, 0);
        }
        if (nf.spot) {
          const tgtDist = 20;
          const tgtRise = Math.sin(slopePitch) * tgtDist;
          nf.spot.position.set(x + fx * 0.55, gy + 0.85, z + fz * 0.55);
          nf.spot.target.position.set(x + fx * tgtDist, gy + 0.35 + tgtRise, z + fz * tgtDist);
        }
      }
      v.blob.rotation.order = 'YXZ';
      v.blob.rotation.z = -h;
      v.blob.rotation.x = -Math.PI / 2 + slopePitch;
      v.blob.visible = v.hiddenNear !== true;
    });

    // 甩尾胎痕：比賽進行中依各椅漂移狀態記錄；結算畫面只保留既有胎痕
    this.skidMarks.update(this.views, states, mode === 'race' && this.world.phase === 'racing');
    this.nitroFx.update(this.views, this.time);
    this.petFleet.update(dt, mode === 'results' ? this.victoryTime : this.time, this.views, states, mode, localIdx);
    this.updateFootPushFx(dt, mode, localIdx);
    this.updateActionFx(dt, mode, localIdx, states);

    // 幽靈車（純視覺渲染層，零碰撞；倒數時停在起跑線 t=0，比賽開始後依 world.time 同步）
    const pvGhost = this.views[localIdx];
    const psGhost = states[localIdx];
    const showGhost = this.ghostActive && mode === 'race' && this.world && !this.world.multiplayer && (this.world.phase === 'countdown' || this.world.phase === 'racing');
    this.ghostRenderer.update({
      tMs: this.world && this.world.phase === 'racing' ? this.world.time * 1000 : 0,
      dt,
      time: this.time,
      track: this.world ? this.world.track : null,
      playerPos: pvGhost && psGhost ? { x: psGhost.x, z: psGhost.z } : null,
      show: showGhost,
    });

    // 相機
    const pv = this.views[localIdx];
    if (!pv) return;
    const ps = states[localIdx];
    const r = pv.r;
    const speed = Math.hypot(r.vx, r.vz);
    if (mode === 'results') {
      // 結算展示鏡頭：移到騎士正前方偏側邊，讓上半畫面完整呈現人物、頭盔、改裝與勝利姿勢
      const portrait = innerWidth / innerHeight < 1;
      const orbit = ps.h + Math.PI + 0.48 + Math.sin(this.victoryTime * 0.45) * 0.42;
      const dist = portrait ? 3.2 : 2.65;
      const height = portrait ? 1.55 : 1.38;
      const rgy = trkY(this.world.track, ps.x, ps.z);
      const desired = new THREE.Vector3(ps.x + Math.sin(orbit) * dist, height + rgy, ps.z + Math.cos(orbit) * dist);
      // 視線略微往下，把椅子抬到畫面上半部，避開底部的結算卡片
      const lookY = portrait ? 0.18 : 0.42;
      const look = new THREE.Vector3(ps.x, lookY + rgy, ps.z);
      this.camPos.lerp(desired, 1 - Math.exp(-dt * 4.5));
      this.camLook.lerp(look, 1 - Math.exp(-dt * 5.0));
      this.camFollowInit = false;
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.camLook);
      this.camera.fov = lerp(this.camera.fov, 54, 1 - Math.exp(-dt * 3));
      this.camera.updateProjectionMatrix();
    } else if (mode === 'race') {
      const { back, height, lookAhead } = this.chaseCameraParams(speed);
      const velH = speed > 2 ? Math.atan2(r.vx, r.vz) : ps.h;
      const targetH = lerpAngle(ps.h, velH, 0.35 * (r.driftAmount || 0) + 0.15);
      if (this.camHeading === undefined || !this.camInit) this.camHeading = targetH;
      // 髮夾彎／大角度飄移時朝向誤差變大，加快跟隨，讓鏡頭繞著彎跟著轉，而不是落後在外側
      const headErr = Math.abs(angleDiff(targetH, this.camHeading));
      const headCatch = Math.min(1, Math.max(0, (headErr - 0.04) / 0.30));
      const headK = 5 + 16 * headCatch;
      this.camHeading = lerpAngle(this.camHeading, targetH, 1 - Math.exp(-dt * headK));
      const fx = Math.sin(this.camHeading), fz = Math.cos(this.camHeading);
      // 追尾鏡頭跟著路面高度：鏡頭在選手後方的路面上方，視線看向前方路面，上下坡都能看到路
      // 視線沿鏡頭朝向往前看，而不是沿車頭：飄移時車頭會偏離行進方向，沿車頭看會把騎士甩到畫面側邊（直向手機更明顯）
      const camY = trkY(this.world.track, ps.x - fx * back, ps.z - fz * back);
      const lookY2 = trkY(this.world.track, ps.x + fx * lookAhead, ps.z + fz * lookAhead);
      const desired = new THREE.Vector3(ps.x - fx * back, height + camY, ps.z - fz * back);
      const look = new THREE.Vector3(ps.x + fx * lookAhead, 0.3 + lookY2, ps.z + fz * lookAhead);
      if (!this.camInit) {
        this.camPos.copy(desired); this.camLook.copy(look);
        this.camDesiredPrev.copy(desired); this.camLookPrev.copy(look);
        this.camInit = true; this.camFollowInit = true;
      } else if (!this.camFollowInit) {
        this.camPos.lerp(desired, 1 - Math.exp(-dt * 18));
        this.camLook.lerp(look, 1 - Math.exp(-dt * 12));
        this.camDesiredPrev.copy(desired); this.camLookPrev.copy(look);
        this.camFollowInit = true;
      } else {
        smoothFollowVec(this.camPos, this.camDesiredPrev, desired, 18, dt);
        smoothFollowVec(this.camLook, this.camLookPrev, look, 12, dt);
        this.camDesiredPrev.copy(desired); this.camLookPrev.copy(look);
      }
      this.camera.position.copy(this.camPos);
      if (this.shake > 0.001) {
        this.camera.position.x += Math.sin(this.time * 47) * this.shake * 0.09;
        this.camera.position.y += Math.sin(this.time * 39 + 1.3) * this.shake * 0.07;
        this.shake *= Math.exp(-dt * 6);
      }
      this.camera.lookAt(this.camLook);
      // 辦公室：擋住視線的柱子／隔間變半透明；鏡頭貼近柱子時往椅子拉近
      const occ = this.envGroup?.userData?.officeOcclusion;
      if (occ) {
        const res = occ.update(this.camera, { x: ps.x, z: ps.z, y: trkY(this.world.track, ps.x, ps.z) }, Math.max(dt, 1e-3));
        if (res.pull > 0.001) {
          this.camera.position.x = res.x;
          this.camera.position.z = res.z;
          this.camera.lookAt(this.camLook);
        }
      }
      const localBoost = (r.nitroTimer || 0) > 0 ? 7 : 0;
      const localStart = (r.perfectStartTimer || 0) > 0.55 ? 3.5 : 0;
      const targetFov = this.baseFov + Math.min(12, speed * 0.45) + localBoost + localStart;
      this.camera.fov = lerp(this.camera.fov, targetFov, 1 - Math.exp(-dt * 3));
      this.camera.updateProjectionMatrix();
      // 視野更新後再做框景保護，投影結果才與這一幀實際畫面一致
      if (!this.camFrame) this.camFrame = { yaw: 0 };
      const riderY = 0.8 + trkY(this.world.track, ps.x, ps.z);
      frameRiderHorizontally(this.camera, _frameTarget.set(ps.x, riderY, ps.z), this.camFrame, dt, 0.42);
    }

    if (this.sun) {
      const d = this.cfg.sun.dir;
      this.sun.position.set(ps.x + d[0] * 30, d[1] * 30, ps.z + d[2] * 30);
      const sunY = trkY(this.world.track, ps.x, ps.z);
      this.sun.position.y += sunY;
      this.sun.target.position.set(ps.x, sunY, ps.z);
    }

    // 速度感邊緣線條／動態暈影：由 GPU 合成層繪製，完全不切換 3D 繪製管線，避免亮度跳動與掉幀
    const boostWant = mode === 'race' && ((r.nitroTimer || 0) > 0 || (r.perfectStartTimer || 0) > 0.55) ? 1 : 0;
    this.boostFx += (boostWant - this.boostFx) * (1 - Math.exp(-dt * (boostWant ? 8 : 4)));
    if (mode === 'race' && (speed > 9 || this.boostFx > 0.02)) {
      const norm = Math.min(1, Math.max(0, speed - 9) / 24);
      const driftBoost = (r.driftAmount || 0) * 0.16;
      const targetBlur = Math.min(1, norm * norm * 0.85 + driftBoost + this.boostFx * 0.55);
      this.blurActive = lerp(this.blurActive, targetBlur, 1 - Math.exp(-dt * 8));
    } else {
      this.blurActive = lerp(this.blurActive, 0, 1 - Math.exp(-dt * 12));
      if (this.blurActive < 0.01) this.blurActive = 0;
    }
    const fxEl = this.blurActive > 0 ? this.ensureSpeedFx() : this.speedFxEl;
    if (fxEl) {
      fxEl.style.opacity = this.blurActive > 0 ? this.blurActive.toFixed(3) : '0';
      if (this.blurActive > 0) {
        const s = 1 + this.blurActive * 0.04;
        const rot = ((this.time * 18) % 360).toFixed(1);
        fxEl.style.transform = `scale(${s.toFixed(3)}) rotate(${rot}deg)`;
      }
    }

    // 遠景天空與三層遠山跟隨鏡頭，並對超出霧距的山道區塊進行距離剔除
    this.updateAtmosphereAndCull();
  }

  smoothLegPose(v, r, dt) {
    // 出腳動畫用自己的視覺時間（約 0.42 秒），不跟著模擬 0.1 秒的踩地分段
    if (!v.pushVis) v.pushVis = newPushVis();
    if (v.pushVisUpdatedAt !== this.time) {
      updatePushVis(v.pushVis, r, dt);
      v.pushVisUpdatedAt = this.time;
    }
    const target = legPoseFor(r, v.pushVis);
    if (!v.legShown || dt <= 0) { v.legShown = { ...target }; return v.legShown; }
    const shown = v.legShown;
    // 出腳中用較短的平滑時間，避免快速的出腳被抹掉；其餘時候維持 0.06 秒
    const kicking = [v.pushVis.L, v.pushVis.R].some((f) => f.active || f.chaining);
    const fast = kicking && Math.min(v.pushVis.L.scale, v.pushVis.R.scale) < 0.8;
    const a = 1 - Math.exp(-dt / (kicking ? (fast ? 0.018 : 0.035) : 0.06));
    for (const name in target) if (!(name in shown)) shown[name] = 0;
    for (const name in shown) {
      const t = target[name] || 0;
      shown[name] += (t - shown[name]) * a;
      if (Math.abs(t - shown[name]) < 0.002) shown[name] = t;
    }
    return shown;
  }

  pushLean(v, r, dt) {
    if (!v.pushVis) v.pushVis = newPushVis();
    if (v.pushVisUpdatedAt !== this.time) {
      updatePushVis(v.pushVis, r, dt);
      v.pushVisUpdatedAt = this.time;
    }
    return Math.max(leanAmount(v.pushVis.L), leanAmount(v.pushVis.R)) * 0.16;
  }

  // 腳蹬地特效：左右腳真正踩到地面的瞬間，在鞋底落點噴出衝擊圈、往後塵霧與高速火星。
  // 本地選手用完整粒子量，AI／其他玩家用較少的粒子。
  updateFootPushFx(dt, mode, localIdx) {
    const fx = this.footPushFx;
    if (!fx) return;
    const world = this.world;
    const racing = mode === 'race' && world && (world.phase === 'racing' || world.phase === 'countdown');
    const track = world ? world.track : null;
    const out = this.footContactOut;
    for (let i = 0; i < this.views.length; i++) {
      const v = this.views[i];
      const r = v.r;
      if (!v.pushVis) continue; // 腿部動畫尚未初始化（本幀稍早已更新）
      const mask = fx.detect(v, r, racing && !r.finished && !r.eliminated);
      if (!mask) continue;
      const isLocal = i === localIdx;
      if (!isLocal && v.hiddenNear) continue;
      const speed = Math.hypot(r.vx || 0, r.vz || 0);
      const isBoost = (r.nitroTimer || 0) > 0 || (r.perfectStartTimer || 0) > 0;
      if (mask & 1) {
        fx.footContact(v, -1, track, out);
        fx.emit(out, -1, speed, isBoost, isLocal);
      }
      if (mask & 2) {
        fx.footContact(v, 1, track, out);
        fx.emit(out, 1, speed, isBoost, isLocal);
      }
    }
    fx.update(dt, this.camera);
  }

  // 甩尾煙霧／蓄力火星、擦牆火星／撞牆影印紙、尾流氣流線（純視覺，只讀選手狀態）。
  updateActionFx(dt, mode, localIdx, states) {
    const world = this.world;
    const racing = mode === 'race' && !!world && world.phase === 'racing';
    const activeStartPhase = mode === 'race' && !!world && (world.phase === 'countdown' || world.phase === 'racing');
    const track = world ? world.track : null;
    for (let i = 0; i < this.views.length; i++) {
      const v = this.views[i];
      const st = states[i];
      if (!st) continue;
      const isLocal = i === localIdx;
      if (activeStartPhase && !v.r.eliminated) {
        this.startBurstFx.track(v, v.r, st, track, isLocal, racing);
      }
      if (v.r.eliminated && !isLocal) continue;
      // 被鏡頭附近隱藏的對手：暫停發射但保留追蹤狀態，重新出現時不會誤判成出彎釋放
      if (!isLocal && v.hiddenNear && racing) continue;
      this.driftFx.track(v, v.r, st, dt, track, isLocal, racing);
      this.wallHitFx.track(v, v.r, st, dt, track, isLocal, racing);
    }
    this.driftFx.update(dt, this.camera);
    this.wallHitFx.update(dt, this.camera);
    this.startBurstFx.update(dt, this.camera);
    this.slipstreamFx.update(dt, this.views, states, localIdx, track, this.camera, racing);
  }

  // 開場鏡頭：倒數前 5 秒沿起跑格中線由前往後平滑掃視所有選手（不逐一特寫），最後接到本地選手後方追尾鏡頭。
  // progress: 0..1（以實際經過時間計算）
  applyIntroCamera(progress) {
    if (!this.world || !this.views.length) return;
    const p = Math.max(0, Math.min(1, progress));
    const track = this.world.track;
    const items = this.views.map((v) => ({ x: v.model.position.x, z: v.model.position.z, h: v.r.heading, y: v.model.position.y || 0 }));
    const n = items.length;
    const h0 = items[0].h;
    const fx = Math.sin(h0), fz = Math.cos(h0);
    const rx = Math.cos(h0), rz = -Math.sin(h0);
    const portrait = !!this.portrait;
    const smooth = (t) => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };

    // 計算起跑格中心與前後範圍（沿行進方向 +f 投影，frontAlong 在最前排、backAlong 在最後排）
    let cx = 0, cz = 0;
    for (const it of items) { cx += it.x; cz += it.z; }
    cx /= n; cz /= n;
    let frontAlong = -Infinity, backAlong = Infinity;
    for (const it of items) {
      const a = (it.x - cx) * fx + (it.z - cz) * fz;
      if (a > frontAlong) frontAlong = a;
      if (a < backAlong) backAlong = a;
    }
    if (frontAlong - backAlong < 2.5) {
      const mid = (frontAlong + backAlong) * 0.5;
      frontAlong = mid + 1.4;
      backAlong = mid - 1.4;
    }

    const SWEEP_END = 0.8;
    const u = smooth(Math.min(1, p / SWEEP_END));
    // 由前往後連續掃過整條起跑格中線，鏡頭在前方高處面向選手群，讓整排玩家同時入鏡
    const lookAlong = (frontAlong + 0.4) + ((backAlong - 0.4) - (frontAlong + 0.4)) * u;
    const lead = (portrait ? 5.2 : 4.5) - 0.8 * u;
    const camAlong = lookAlong + lead;
    const side = (portrait ? 0.85 : 1.35) * (1 - 0.7 * u);
    const height = (portrait ? 2.65 : 2.25) - 0.2 * u;

    const lx = cx + fx * lookAlong, lz = cz + fz * lookAlong;
    const ly = trkY(track, lx, lz);
    const px = cx + fx * camAlong + rx * side, pz = cz + fz * camAlong + rz * side;
    const py = trkY(track, px, pz);
    const sweepPos = new THREE.Vector3(px, py + height, pz);
    const sweepLook = new THREE.Vector3(lx, ly + 0.8, lz);
    const sweepFov = portrait ? 64 : 56;

    let pos, look, fov;
    if (p < SWEEP_END) {
      pos = sweepPos;
      look = sweepLook;
      fov = sweepFov;
    } else {
      // 最後 1 秒：從掃視終點平順繞到本地選手後方的追尾鏡頭
      const t = smooth((p - SWEEP_END) / (1 - SWEEP_END));
      const li = this.localViewIndex();
      const lp = items[li] || items[0];
      const chase = this.chaseCameraParams(0);
      const back = chase.back;
      const ch = chase.height;
      const camY = trkY(track, lp.x - fx * back, lp.z - fz * back);
      const lookY = trkY(track, lp.x + fx * chase.lookAhead, lp.z + fz * chase.lookAhead);
      const chasePos = new THREE.Vector3(lp.x - fx * back, ch + camY, lp.z - fz * back);
      const chaseLook = new THREE.Vector3(lp.x + fx * chase.lookAhead, 0.3 + lookY, lp.z + fz * chase.lookAhead);
      const mid = sweepPos.clone().lerp(chasePos, 0.5); mid.y += 1.2;
      const a = sweepPos.clone().lerp(mid, t);
      const b = mid.clone().lerp(chasePos, t);
      pos = a.lerp(b, t);
      look = sweepLook.clone().lerp(chaseLook, t);
      const chaseFov = this.baseFov || 62;
      fov = sweepFov + (chaseFov - sweepFov) * t;
    }
    this.camera.position.copy(pos);
    this.camera.lookAt(look);
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
    // 讓後續追尾鏡頭從目前位置平滑接續
    this.camPos.copy(pos);
    this.camLook.copy(look);
    this.camHeading = h0;
    this.camInit = true;
    this.camFollowInit = false;
    if (this.updateAtmosphere) this.updateAtmosphere(this.camera.position);
  }

  hideNearCamera(mode) {
    const cam = this.camera.position;
    const localIdx = this.localViewIndex();
    this.views.forEach((v, i) => {
      let vis = true;
      if (mode === 'race' && i !== localIdx) {
        const dx = v.model.position.x - cam.x, dz = v.model.position.z - cam.z;
        const d = Math.hypot(dx, dz);
        const wasHidden = v.hiddenNear === true;
        vis = wasHidden ? d > 2.3 : d > 1.9;
        v.hiddenNear = !vis;
      } else v.hiddenNear = false;
      // 淘汰生存賽：已淘汰的 AI 選手直接隱藏，避免成為賽道上的幽靈障礙
      if (vis && mode === 'race' && i !== localIdx && v.r && v.r.eliminated) {
        vis = false;
      }
      // 復位懲罰期間：椅子輕微閃爍，提示暫時無法推進
      if (vis && mode === 'race' && v.r && (v.r.resetPenaltyTimer || 0) > 0) {
        vis = Math.floor(v.r.resetPenaltyTimer * 8) % 2 === 0;
      }
      v.model.visible = vis;
      v.blob.visible = vis;
      if (v.nameplate) v.nameplate.visible = mode === 'race' && vis;
    });
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }
}

// 位置 (x,z) 下方的路面高度；沒有海拔資料的賽道為 0
function trkY(track, x, z) {
  if (!track || !track.hasElevation) return 0;
  const n = track.nearest(x, z);
  return track.heightAtS(n.s);
}
