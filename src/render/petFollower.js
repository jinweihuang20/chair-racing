import * as THREE from 'three';
import { buildPetModel } from './petModel.js';

// 飛寵平滑跟隨控制器：連續 3D 絲帶尾流（單一 draw call）＋輕量物件池點綴粒子（零每幀 GC、完整 dispose）

const MAX_PARTICLES = 14;
const RIBBON_SEGMENTS = 22;
const _texCache = new Map();
const _vEmit = new THREE.Vector3();
const _vTarget = new THREE.Vector3();
const _vDir = new THREE.Vector3();
const _vSide = new THREE.Vector3();
const _vUp = new THREE.Vector3(0, 1, 0);

function getTrailTexture(type) {
  if (_texCache.has(type)) return _texCache.get(type);
  const cv = document.createElement('canvas');
  cv.width = 64; cv.height = 64;
  const ctx = cv.getContext('2d');

  if (type === 'airflow') {
    const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 28);
    grad.addColorStop(0, 'rgba(255,255,255,0.95)');
    grad.addColorStop(0.5, 'rgba(220,245,255,0.45)');
    grad.addColorStop(1, 'rgba(220,245,255,0)');
    ctx.fillStyle = grad;
    ctx.beginPath(); ctx.arc(32, 32, 28, 0, Math.PI * 2); ctx.fill();
  } else if (type === 'steam' || type === 'co2') {
    const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
    if (type === 'steam') {
      grad.addColorStop(0, 'rgba(255,252,245,0.9)');
      grad.addColorStop(0.55, 'rgba(244,238,228,0.42)');
      grad.addColorStop(1, 'rgba(240,235,225,0)');
    } else {
      grad.addColorStop(0, 'rgba(255,255,255,0.95)');
      grad.addColorStop(0.6, 'rgba(230,242,255,0.52)');
      grad.addColorStop(1, 'rgba(220,238,255,0)');
    }
    ctx.fillStyle = grad;
    ctx.beginPath(); ctx.arc(32, 32, 30, 0, Math.PI * 2); ctx.fill();
  } else if (type === 'pixel') {
    ctx.fillStyle = 'rgba(130,242,255,0.95)';
    ctx.fillRect(14, 14, 36, 36);
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.fillRect(22, 22, 20, 20);
  } else if (type === 'gold') {
    ctx.translate(32, 32);
    const grad = ctx.createRadialGradient(0, 0, 2, 0, 0, 28);
    grad.addColorStop(0, 'rgba(255,252,225,1)');
    grad.addColorStop(0.4, 'rgba(255,210,85,0.88)');
    grad.addColorStop(1, 'rgba(245,175,35,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const r = i % 2 === 0 ? 28 : 7;
      const a = (i * Math.PI) / 4;
      if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    ctx.closePath();
    ctx.fill();
  } else {
    const grad = ctx.createRadialGradient(32, 32, 1, 32, 32, 26);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.45, 'rgba(92,238,255,0.9)');
    grad.addColorStop(1, 'rgba(72,210,255,0)');
    ctx.fillStyle = grad;
    ctx.beginPath(); ctx.arc(32, 32, 26, 0, Math.PI * 2); ctx.fill();
  }

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  _texCache.set(type, tex);
  return tex;
}

let _ribbonTex = null;
function getRibbonTexture() {
  if (_ribbonTex) return _ribbonTex;
  const W = 64, H = 32;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  // 橫向（U：頭→尾）平滑淡出；縱向（V：邊緣→中心→邊緣）中心高亮柔和收邊
  const img = ctx.createImageData(W, H);
  const d = img.data;
  for (let y = 0; y < H; y++) {
    const v = (y + 0.5) / H * 2 - 1; // -1..1
    const across = Math.pow(Math.max(0, 1 - v * v), 1.6);
    for (let x = 0; x < W; x++) {
      const u = (x + 0.5) / W; // 0=頭 1=尾
      const headSoft = Math.min(1, u / 0.08);
      const tailFade = Math.pow(Math.max(0, 1 - u), 1.55);
      const a = across * headSoft * tailFade;
      const core = Math.pow(Math.max(0, 1 - Math.abs(v)), 2.2) * (1 - u * 0.6);
      const i = (y * W + x) * 4;
      d[i] = Math.round(255 * Math.min(1, 0.85 + core * 0.15));
      d[i + 1] = Math.round(255 * Math.min(1, 0.88 + core * 0.12));
      d[i + 2] = 255;
      d[i + 3] = Math.round(Math.min(1, a) * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  _ribbonTex = new THREE.CanvasTexture(cv);
  _ribbonTex.colorSpace = THREE.SRGBColorSpace;
  _ribbonTex.wrapS = THREE.ClampToEdgeWrapping;
  _ribbonTex.wrapT = THREE.ClampToEdgeWrapping;
  return _ribbonTex;
}

const TRAIL_PARAMS = {
  airflow: {
    rate: 6, nitroMul: 2.0, life: 0.28, size: 0.13, grow: 1.25, additive: true, color: 0xe6f4ff, rise: 0.04, drag: 1.8, spread: 0.10,
    ribbon: { width: 0.11, life: 0.34, colorHead: 0xffffff, colorTail: 0x7dd3fc, opacity: 0.72, additive: true, rise: 0.02, expand: 0.35 },
  },
  steam: {
    rate: 7, nitroMul: 1.8, life: 0.56, size: 0.18, grow: 1.9, additive: false, color: 0xfff8ee, rise: 0.55, drag: 1.9, spread: 0.15,
    ribbon: { width: 0.13, life: 0.42, colorHead: 0xfffaf0, colorTail: 0xe7d9c4, opacity: 0.46, additive: false, rise: 0.38, expand: 1.4 },
  },
  drone: {
    rate: 9, nitroMul: 2.2, life: 0.30, size: 0.12, grow: 0.7, additive: true, color: 0x7ef2ff, rise: 0.03, drag: 1.5, spread: 0.18,
    ribbon: { width: 0.095, life: 0.32, colorHead: 0xe0fbff, colorTail: 0x22d3ee, opacity: 0.78, additive: true, rise: 0.01, expand: 0.25 },
  },
  co2: {
    rate: 10, nitroMul: 2.3, life: 0.42, size: 0.19, grow: 2.2, additive: false, color: 0xf4f9ff, rise: 0.10, drag: 2.4, spread: 0.26,
    ribbon: { width: 0.14, life: 0.36, colorHead: 0xffffff, colorTail: 0xbfdbfe, opacity: 0.54, additive: false, rise: 0.08, expand: 1.65 },
  },
  pixel: {
    rate: 9, nitroMul: 2.0, life: 0.44, size: 0.10, grow: 0.75, additive: true, color: 0x62ebff, rise: 0.28, drag: 2.0, spread: 0.24,
    ribbon: { width: 0.085, life: 0.30, colorHead: 0xa5f3fc, colorTail: 0x38bdf8, opacity: 0.72, additive: true, rise: 0.05, expand: 0.2 },
  },
  gold: {
    rate: 10, nitroMul: 2.2, life: 0.46, size: 0.16, grow: 1.05, additive: true, color: 0xffd766, rise: 0.18, drag: 1.8, spread: 0.22,
    ribbon: { width: 0.115, life: 0.36, colorHead: 0xfff7cc, colorTail: 0xf59e0b, opacity: 0.80, additive: true, rise: 0.05, expand: 0.3 },
  },
};

function lerpAngle(a, b, t) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

// 連續 3D 絲帶尾流：單一 BufferGeometry + 單一 Draw Call，隨移動速度自動拉長、過彎自然貼合軌跡
class RibbonTrail {
  constructor(parentGroup, trailType) {
    this.parent = parentGroup;
    const base = TRAIL_PARAMS[trailType] || TRAIL_PARAMS.drone;
    this.cfg = base.ribbon;
    this.n = RIBBON_SEGMENTS;
    this.pts = [];
    for (let i = 0; i < this.n; i++) {
      this.pts.push({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 99, width: this.cfg.width });
    }
    this.count = 0;
    this.sampleAcc = 0;
    this.headColor = new THREE.Color(this.cfg.colorHead);
    this.tailColor = new THREE.Color(this.cfg.colorTail);

    const verts = this.n * 2;
    this.posArr = new Float32Array(verts * 3);
    this.colArr = new Float32Array(verts * 3);
    const uvArr = new Float32Array(verts * 2);
    const idx = [];
    for (let i = 0; i < this.n; i++) {
      const u = i / (this.n - 1);
      uvArr[i * 4] = u;     uvArr[i * 4 + 1] = 0;
      uvArr[i * 4 + 2] = u; uvArr[i * 4 + 3] = 1;
      if (i < this.n - 1) {
        const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
        idx.push(a, b, c, b, d, c);
      }
    }
    this.geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.posArr, 3);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.colAttr = new THREE.BufferAttribute(this.colArr, 3);
    this.colAttr.setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('position', this.posAttr);
    this.geo.setAttribute('color', this.colAttr);
    this.geo.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
    this.geo.setIndex(idx);

    this.mat = new THREE.MeshBasicMaterial({
      map: getRibbonTexture(),
      vertexColors: true,
      transparent: true,
      opacity: this.cfg.opacity,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: this.cfg.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    this.mesh.visible = false;
    this.parent.add(this.mesh);
  }

  clear() {
    this.count = 0;
    this.sampleAcc = 0;
    this.mesh.visible = false;
  }

  update(dt, headPos, driftVx, driftVy, driftVz, nitro = false, visible = true) {
    if (!visible) {
      this.mesh.visible = false;
      return;
    }
    const c = this.cfg;
    const widthNow = c.width * (nitro ? 1.55 : 1);
    const maxLife = c.life * (nitro ? 1.25 : 1);

    if (this.count === 0) {
      const p0 = this.pts[0];
      p0.x = headPos.x; p0.y = headPos.y; p0.z = headPos.z;
      p0.vx = driftVx; p0.vy = driftVy; p0.vz = driftVz;
      p0.age = 0; p0.width = widthNow;
      this.count = 1;
      this.mesh.visible = false;
      return;
    }

    // 推進所有舊點（微小尾流漂移與上飄）
    const drag = Math.exp(-dt * 2.2);
    for (let i = 1; i < this.count; i++) {
      const p = this.pts[i];
      p.age += dt;
      p.x += p.vx * dt;
      p.y += (p.vy + c.rise) * dt;
      p.z += p.vz * dt;
      p.vx *= drag;
      p.vy *= drag;
      p.vz *= drag;
    }

    // 點 0 永遠緊貼飛寵尾部
    const h0 = this.pts[0];
    const movedSq = (headPos.x - h0.x) ** 2 + (headPos.y - h0.y) ** 2 + (headPos.z - h0.z) ** 2;
    if (movedSq > 36) {
      this.clear();
      return;
    }

    this.sampleAcc += dt;
    const sampleStep = maxLife / (this.n - 1);
    if (this.sampleAcc >= sampleStep || movedSq > 0.09) {
      this.sampleAcc = 0;
      const newCount = Math.min(this.n, this.count + 1);
      for (let i = newCount - 1; i >= 1; i--) {
        const dst = this.pts[i], src = this.pts[i - 1];
        dst.x = src.x; dst.y = src.y; dst.z = src.z;
        dst.vx = src.vx; dst.vy = src.vy; dst.vz = src.vz;
        dst.age = src.age; dst.width = src.width;
      }
      this.count = newCount;
    }

    h0.x = headPos.x; h0.y = headPos.y; h0.z = headPos.z;
    h0.vx = driftVx; h0.vy = driftVy; h0.vz = driftVz;
    h0.age = 0; h0.width = widthNow;

    if (this.count < 2) {
      this.mesh.visible = false;
      return;
    }

    const pos = this.posArr;
    const col = this.colArr;
    const hr = this.headColor.r, hg = this.headColor.g, hb = this.headColor.b;
    const tr = this.tailColor.r, tg = this.tailColor.g, tb = this.tailColor.b;
    const boostBright = nitro ? 1.2 : 1.0;

    for (let i = 0; i < this.n; i++) {
      const idxP = Math.min(i, this.count - 1);
      const p = this.pts[idxP];
      const prev = this.pts[Math.max(0, idxP - 1)];
      const next = this.pts[Math.min(this.count - 1, idxP + 1)];
      _vDir.set(next.x - prev.x, next.y - prev.y, next.z - prev.z);
      if (_vDir.lengthSq() < 1e-8) _vDir.set(0, 0, 1);
      else _vDir.normalize();

      // 橫向展開軸（平行地面且垂直切線，過彎時呈立體絲帶感）
      _vSide.crossVectors(_vDir, _vUp);
      if (_vSide.lengthSq() < 1e-6) _vSide.set(1, 0, 0);
      else _vSide.normalize();

      const u = i / (this.n - 1);
      const ageK = Math.max(0, 1 - p.age / maxLife);
      const shape = c.expand >= 1
        ? (0.65 + u * (c.expand - 0.65)) * Math.pow(ageK, 0.35)
        : Math.max(0.08, (1 - u * (1 - c.expand)) * ageK);
      const halfW = p.width * shape * 0.5;

      const vi = i * 6;
      pos[vi]     = p.x - _vSide.x * halfW;
      pos[vi + 1] = p.y - _vSide.y * halfW;
      pos[vi + 2] = p.z - _vSide.z * halfW;
      pos[vi + 3] = p.x + _vSide.x * halfW;
      pos[vi + 4] = p.y + _vSide.y * halfW;
      pos[vi + 5] = p.z + _vSide.z * halfW;

      const fade = ageK * boostBright;
      const r = (hr + (tr - hr) * u) * fade;
      const g = (hg + (tg - hg) * u) * fade;
      const b = (hb + (tb - hb) * u) * fade;
      col[vi] = r;     col[vi + 1] = g; col[vi + 2] = b;
      col[vi + 3] = r; col[vi + 4] = g; col[vi + 5] = b;
    }

    this.posAttr.needsUpdate = true;
    this.colAttr.needsUpdate = true;
    this.mat.opacity = Math.min(0.95, c.opacity * (nitro ? 1.25 : 1));
    this.mesh.visible = true;
  }

  dispose() {
    this.parent.remove(this.mesh);
    this.geo.dispose();
    this.mat.dispose();
  }
}

class ParticlePool {
  constructor(parentGroup, trailType) {
    this.parent = parentGroup;
    this.type = trailType;
    this.cfg = TRAIL_PARAMS[trailType] || TRAIL_PARAMS.drone;
    this.tex = getTrailTexture(trailType);
    this.group = new THREE.Group();
    this.group.frustumCulled = false;
    this.parent.add(this.group);

    this.items = [];
    this.cursor = 0;
    this.acc = 0;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const mat = new THREE.SpriteMaterial({
        map: this.tex,
        color: this.cfg.color,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: this.cfg.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      });
      const sp = new THREE.Sprite(mat);
      sp.visible = false;
      sp.frustumCulled = false;
      this.group.add(sp);
      this.items.push({
        sp, mat,
        life: 0, maxLife: 0.4,
        vx: 0, vy: 0, vz: 0,
        baseSize: this.cfg.size,
        spin: 0,
      });
    }
  }

  emit(worldPos, velX, velY, velZ, boost = 1) {
    const p = this.items[this.cursor];
    this.cursor = (this.cursor + 1) % MAX_PARTICLES;
    const c = this.cfg;
    p.life = c.life * (0.85 + Math.random() * 0.3);
    p.maxLife = p.life;
    p.baseSize = c.size * (0.82 + Math.random() * 0.36) * (boost > 1 ? 1.2 : 1);
    p.sp.position.copy(worldPos);
    p.sp.position.x += (Math.random() - 0.5) * 0.05;
    p.sp.position.y += (Math.random() - 0.5) * 0.05;
    p.sp.position.z += (Math.random() - 0.5) * 0.05;
    p.vx = velX + (Math.random() - 0.5) * c.spread * boost;
    p.vy = velY + c.rise + (Math.random() - 0.35) * c.spread * 0.55;
    p.vz = velZ + (Math.random() - 0.5) * c.spread * boost;
    p.spin = (this.type === 'gold' || this.type === 'pixel') ? (Math.random() - 0.5) * 5.0 : 0;
    p.mat.rotation = Math.random() * Math.PI * 2;
    p.sp.visible = true;
    p.sp.scale.set(p.baseSize, p.baseSize, 1);
    p.mat.opacity = 0.8;
  }

  update(dt, emitFn, rateMul = 1, visible = true) {
    this.group.visible = visible;
    if (!visible) return;
    if (emitFn) {
      this.acc += dt * this.cfg.rate * rateMul;
      let count = 0;
      while (this.acc >= 1 && count < 3) {
        this.acc -= 1;
        emitFn(this);
        count++;
      }
      if (this.acc > 3) this.acc = 0;
    }
    const c = this.cfg;
    const drag = Math.exp(-dt * c.drag);
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.items[i];
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.life = 0;
        p.sp.visible = false;
        continue;
      }
      const u = 1 - p.life / p.maxLife;
      p.sp.position.x += p.vx * dt;
      p.sp.position.y += p.vy * dt;
      p.sp.position.z += p.vz * dt;
      p.vx *= drag;
      p.vz *= drag;
      if (this.type === 'steam' || this.type === 'co2') {
        p.vy += dt * (this.type === 'steam' ? 0.32 : 0.08);
      }
      if (p.spin) p.mat.rotation += p.spin * dt;
      const sc = p.baseSize * (1 + u * (c.grow - 1));
      p.sp.scale.set(sc, sc, 1);
      p.mat.opacity = (1 - u) * (1 - u * 0.4) * (c.additive ? 0.82 : 0.65);
    }
  }

  clear() {
    for (const p of this.items) { p.life = 0; p.sp.visible = false; }
    this.acc = 0;
  }

  dispose() {
    this.parent.remove(this.group);
    for (const p of this.items) p.mat.dispose();
    this.items = [];
  }
}

export class PetFollower {
  constructor(scene, petId) {
    this.scene = scene;
    this.petId = petId;
    this.built = buildPetModel(petId);
    this.group = null;
    this.ribbon = null;
    this.pool = null;
    this.init = false;
    this.pos = new THREE.Vector3();
    this.yaw = 0;
    this.bank = 0;
    this.pitch = 0;
    this.nitroSpin = 0;
    this.prevNitro = false;
    this.emitIdx = 0;
    if (this.built) {
      this.scene.add(this.built.group);
      this.group = new THREE.Group();
      this.group.frustumCulled = false;
      this.scene.add(this.group);
      this.ribbon = new RibbonTrail(this.group, this.built.trailType);
      this.pool = new ParticlePool(this.group, this.built.trailType);
    }
  }

  get valid() { return !!this.built; }

  setVisible(vis) {
    if (this.built) this.built.group.visible = vis;
    if (this.group) this.group.visible = vis;
  }

  updateRace({ dt, t, x, y, z, heading, speed, yawRate, drift, nitro, victory, visible = true }) {
    if (!this.built) return;
    if (!visible) { this.setVisible(false); return; }
    this.built.group.visible = true;
    this.group.visible = true;

    const fx = Math.sin(heading), fz = Math.cos(heading);
    const rx = -Math.cos(heading), rz = Math.sin(heading);

    if (nitro && !this.prevNitro) this.nitroSpin = Math.PI * 2;
    this.prevNitro = !!nitro;
    if (this.nitroSpin > 0.01) this.nitroSpin = Math.max(0, this.nitroSpin - dt * 11.5);

    if (victory) {
      const ang = heading + t * 1.1 + 0.55;
      const rad = 0.92;
      _vTarget.set(x + Math.sin(ang) * rad, y + 1.48 + Math.sin(t * 2.5) * 0.09, z + Math.cos(ang) * rad);
      const faceYaw = ang + Math.PI * 0.5;
      if (!this.init) { this.pos.copy(_vTarget); this.yaw = faceYaw; this.init = true; }
      else {
        this.pos.lerp(_vTarget, 1 - Math.exp(-dt * 5.2));
        this.yaw = lerpAngle(this.yaw, faceYaw, 1 - Math.exp(-dt * 6));
      }
      this.bank += (0.14 - this.bank) * (1 - Math.exp(-dt * 5));
      this.pitch += (0 - this.pitch) * (1 - Math.exp(-dt * 5));
    } else {
      const surge = nitro ? 0.58 : 0;
      _vTarget.set(
        x + rx * 0.58 - fx * (0.28 - surge),
        y + 1.58 + Math.sin(t * 2.6) * 0.055 + (nitro ? 0.06 : 0),
        z + rz * 0.58 - fz * (0.28 - surge)
      );
      if (!this.init) {
        this.pos.copy(_vTarget);
        this.yaw = heading;
        this.init = true;
      } else {
        const distSq = this.pos.distanceToSquared(_vTarget);
        if (distSq > 64) {
          this.pos.copy(_vTarget);
          this.yaw = heading;
          if (this.ribbon) this.ribbon.clear();
          if (this.pool) this.pool.clear();
        } else {
          const k = nitro ? 11.5 : 7.8;
          this.pos.lerp(_vTarget, 1 - Math.exp(-dt * k));
          this.yaw = lerpAngle(this.yaw, heading, 1 - Math.exp(-dt * 9));
        }
      }
      const wantBank = Math.max(-0.55, Math.min(0.55, (yawRate || 0) * 0.24 + (drift || 0) * 0.15));
      const wantPitch = Math.max(-0.22, Math.min(0.28, (speed || 0) * 0.006 + (nitro ? 0.14 : 0)));
      this.bank += (wantBank - this.bank) * (1 - Math.exp(-dt * 8));
      this.pitch += (wantPitch - this.pitch) * (1 - Math.exp(-dt * 7));
    }

    const g = this.built.group;
    g.position.copy(this.pos);
    g.rotation.order = 'YXZ';
    g.rotation.y = this.yaw;
    g.rotation.x = this.pitch;
    g.rotation.z = this.bank + this.nitroSpin;
    g.updateMatrixWorld(true);

    this.built.update(dt, t, { speed, drift, nitro, victory });

    const offsets = this.built.emitOffsets;
    const bfx = Math.sin(this.yaw), bfz = Math.cos(this.yaw);

    // 連續絲帶尾流：取第一個發射點作為主尾流起點
    _vEmit.copy(offsets[0]);
    g.localToWorld(_vEmit);
    const ribbonBack = victory ? 0.55 : (nitro ? 1.8 : Math.max(0.5, Math.min(1.4, 0.45 + (speed || 0) * 0.05)));
    this.ribbon.update(dt, _vEmit, -bfx * ribbonBack, 0, -bfz * ribbonBack, !!nitro, true);

    // 輕量點綴粒子（星芒／像素／蒸氣／乾冰）
    const rateMul = victory ? 0.7 : (nitro ? this.pool.cfg.nitroMul : Math.max(0.45, Math.min(1.4, 0.5 + (speed || 0) / 18)));
    this.pool.update(dt, (pool) => {
      const off = offsets[this.emitIdx % offsets.length];
      this.emitIdx++;
      _vEmit.copy(off);
      g.localToWorld(_vEmit);
      const backSpd = victory ? 0.18 : (nitro ? 2.8 : Math.min(2.0, 0.35 + (speed || 0) * 0.08));
      pool.emit(_vEmit, -bfx * backSpd, 0, -bfz * backSpd, nitro ? 1.45 : 1);
    }, rateMul, true);
  }

  updateShowroom({ dt, t, chairObj, camPos = null, isPetTab = false, victory = false }) {
    if (!this.built || !chairObj) return;
    this.built.group.visible = true;
    this.group.visible = true;

    const baseYaw = chairObj.rotation.y;
    const isFront = chairObj.userData?.backrestFront !== false;
    const cx = chairObj.position.x, cz = chairObj.position.z;
    const cy = chairObj.position.y;

    let tx = cx, tz = cz, faceYaw = baseYaw + (isFront ? Math.PI : 0);
    if (camPos) {
      const dcx = camPos.x - cx, dcz = camPos.z - cz;
      const dl = Math.hypot(dcx, dcz) || 1;
      const toX = dcx / dl, toZ = dcz / dl;
      const rightX = toZ, rightZ = -toX;
      const side = isPetTab ? -0.86 : -0.88;
      const fwd = isPetTab ? 0.34 : 0.16;
      tx = cx + rightX * side + toX * fwd;
      tz = cz + rightZ * side + toZ * fwd;
      const camYaw = Math.atan2(camPos.x - tx, camPos.z - tz);
      faceYaw = camYaw + (isPetTab ? 0.42 : 0.34) + Math.sin(t * 0.78) * 0.18;
    } else {
      const angle = baseYaw + (isFront ? Math.PI - 0.65 : 0.65) + Math.sin(t * 0.65) * 0.25;
      tx = cx + Math.sin(angle) * 0.92;
      tz = cz + Math.cos(angle) * 0.92;
      faceYaw = baseYaw + (isFront ? Math.PI - 0.22 : 0.22) + Math.sin(t * 0.85) * 0.2;
    }
    const targetY = cy + (isPetTab ? 1.24 : 1.48) + Math.sin(t * 2.2) * 0.055;
    _vTarget.set(tx, targetY, tz);

    if (!this.init) {
      this.pos.copy(_vTarget);
      this.yaw = faceYaw;
      this.init = true;
    } else {
      this.pos.lerp(_vTarget, 1 - Math.exp(-dt * 8));
      this.yaw = lerpAngle(this.yaw, faceYaw, 1 - Math.exp(-dt * 6));
    }

    const g = this.built.group;
    g.position.copy(this.pos);
    g.rotation.order = 'YXZ';
    g.rotation.y = this.yaw;
    g.rotation.x = Math.sin(t * 1.4) * 0.05;
    g.rotation.z = Math.sin(t * 1.8) * 0.06;
    g.updateMatrixWorld(true);

    this.built.update(dt, t, { speed: isPetTab ? 9 : 4, drift: 0, nitro: false, victory });

    const offsets = this.built.emitOffsets;
    const bfx = Math.sin(this.yaw), bfz = Math.cos(this.yaw);
    _vEmit.copy(offsets[0]);
    g.localToWorld(_vEmit);
    this.ribbon.update(dt, _vEmit, -bfx * 0.85, 0.04, -bfz * 0.85, false, true);

    this.pool.update(dt, (pool) => {
      const off = offsets[this.emitIdx % offsets.length];
      this.emitIdx++;
      _vEmit.copy(off);
      g.localToWorld(_vEmit);
      pool.emit(_vEmit, -bfx * 0.35, 0.04, -bfz * 0.35, 0.85);
    }, isPetTab ? 0.9 : 0.6, true);
  }

  dispose() {
    if (this.built) {
      this.scene.remove(this.built.group);
      this.built.dispose();
      this.built = null;
    }
    if (this.ribbon) {
      this.ribbon.dispose();
      this.ribbon = null;
    }
    if (this.pool) {
      this.pool.dispose();
      this.pool = null;
    }
    if (this.group) {
      this.scene.remove(this.group);
      this.group = null;
    }
    this.init = false;
  }
}

export class PetFleet {
  constructor(scene) {
    this.scene = scene;
    this.map = new Map();
  }

  ensure(views) {
    const alive = new Set();
    for (const v of views) {
      const pid = v.r?.custom?.pet;
      if (!pid || pid === 'none') continue;
      alive.add(v.r.id);
      const existing = this.map.get(v.r.id);
      if (existing && existing.petId === pid) continue;
      if (existing) existing.dispose();
      const pf = new PetFollower(this.scene, pid);
      if (pf.valid) this.map.set(v.r.id, pf);
    }
    for (const [id, pf] of this.map) {
      if (!alive.has(id)) { pf.dispose(); this.map.delete(id); }
    }
  }

  update(dt, t, views, states, mode, localIdx) {
    for (let i = 0; i < views.length; i++) {
      const v = views[i];
      const pf = this.map.get(v.r.id);
      if (!pf) continue;
      const st = states[i];
      const r = v.r;
      const speed = Math.hypot(r.vx || 0, r.vz || 0);
      const isVictory = mode === 'results' && i === localIdx;
      const vis = v.hiddenNear !== true && (mode !== 'results' || i === localIdx);
      pf.updateRace({
        dt, t,
        x: st.x, y: v.model.position.y || 0, z: st.z,
        heading: st.h,
        speed,
        yawRate: r.yawRate || 0,
        drift: r.driftAmount || 0,
        nitro: (r.nitroTimer || 0) > 0,
        victory: isVictory,
        visible: vis,
      });
    }
  }

  clear() {
    for (const pf of this.map.values()) pf.dispose();
    this.map.clear();
  }
}

export class ShowroomPet {
  constructor(scene) {
    this.scene = scene;
    this.petId = 'none';
    this.follower = null;
  }

  setPet(petId) {
    const next = petId || 'none';
    if (next === this.petId) return;
    if (this.follower) { this.follower.dispose(); this.follower = null; }
    this.petId = next;
    if (next !== 'none') {
      const pf = new PetFollower(this.scene, next);
      if (pf.valid) this.follower = pf;
    }
  }

  update(dt, t, chairObj, { camPos = null, isPetTab = false, victory = false, visible = true } = {}) {
    if (!this.follower) return;
    if (!visible) { this.follower.setVisible(false); return; }
    this.follower.updateShowroom({ dt, t, chairObj, camPos, isPetTab, victory });
  }

  setVisible(vis) {
    if (this.follower) this.follower.setVisible(vis);
  }

  dispose() {
    if (this.follower) { this.follower.dispose(); this.follower = null; }
    this.petId = 'none';
  }
}
