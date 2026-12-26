import * as THREE from 'three';
import { buildPetModel } from './petModel.js';

// 飛寵平滑跟隨控制器與輕量物件池粒子系統（零額外陰影燈光、零每幀 GC、完整 dispose）

const MAX_PARTICLES = 28;
const _texCache = new Map();
const _vEmit = new THREE.Vector3();
const _vTarget = new THREE.Vector3();

function getTrailTexture(type) {
  if (_texCache.has(type)) return _texCache.get(type);
  const cv = document.createElement('canvas');
  cv.width = 64; cv.height = 64;
  const ctx = cv.getContext('2d');

  if (type === 'airflow') {
    const grad = ctx.createLinearGradient(0, 32, 64, 32);
    grad.addColorStop(0, 'rgba(230,245,255,0)');
    grad.addColorStop(0.5, 'rgba(235,248,255,0.92)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 25, 64, 14);
  } else if (type === 'steam' || type === 'co2') {
    const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
    if (type === 'steam') {
      grad.addColorStop(0, 'rgba(255,252,245,0.92)');
      grad.addColorStop(0.55, 'rgba(244,238,228,0.45)');
      grad.addColorStop(1, 'rgba(240,235,225,0)');
    } else {
      grad.addColorStop(0, 'rgba(255,255,255,0.98)');
      grad.addColorStop(0.6, 'rgba(230,242,255,0.58)');
      grad.addColorStop(1, 'rgba(220,238,255,0)');
    }
    ctx.fillStyle = grad;
    ctx.beginPath(); ctx.arc(32, 32, 30, 0, Math.PI * 2); ctx.fill();
  } else if (type === 'pixel') {
    ctx.fillStyle = 'rgba(130,242,255,0.95)';
    ctx.fillRect(14, 14, 36, 36);
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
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

const TRAIL_PARAMS = {
  airflow: { rate: 16, nitroMul: 2.2, life: 0.42, size: 0.24, grow: 1.5, additive: true, color: 0xe6f4ff, rise: 0.08, drag: 1.4, spread: 0.14 },
  steam:   { rate: 9,  nitroMul: 2.0, life: 0.82, size: 0.20, grow: 2.2, additive: false, color: 0xfff8ee, rise: 0.65, drag: 1.6, spread: 0.18 },
  drone:   { rate: 20, nitroMul: 2.5, life: 0.42, size: 0.16, grow: 0.75, additive: true, color: 0x7ef2ff, rise: 0.05, drag: 1.2, spread: 0.24 },
  co2:     { rate: 15, nitroMul: 2.8, life: 0.56, size: 0.22, grow: 2.7, additive: false, color: 0xf4f9ff, rise: 0.12, drag: 2.2, spread: 0.34 },
  pixel:   { rate: 12, nitroMul: 2.2, life: 0.62, size: 0.12, grow: 0.8, additive: true, color: 0x62ebff, rise: 0.42, drag: 1.8, spread: 0.32 },
  gold:    { rate: 16, nitroMul: 2.4, life: 0.64, size: 0.19, grow: 1.15, additive: true, color: 0xffd766, rise: 0.26, drag: 1.6, spread: 0.30 },
};

function lerpAngle(a, b, t) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

class ParticlePool {
  constructor(scene, trailType) {
    this.scene = scene;
    this.type = trailType;
    this.cfg = TRAIL_PARAMS[trailType] || TRAIL_PARAMS.drone;
    this.tex = getTrailTexture(trailType);
    this.group = new THREE.Group();
    this.group.frustumCulled = false;
    this.scene.add(this.group);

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
        life: 0, maxLife: 0.5,
        vx: 0, vy: 0, vz: 0,
        baseSize: this.cfg.size,
      });
    }
  }

  emit(worldPos, velX, velY, velZ, boost = 1) {
    const p = this.items[this.cursor];
    this.cursor = (this.cursor + 1) % MAX_PARTICLES;
    const c = this.cfg;
    p.life = c.life * (0.85 + Math.random() * 0.35);
    p.maxLife = p.life;
    p.baseSize = c.size * (0.8 + Math.random() * 0.42) * (boost > 1 ? 1.25 : 1);
    p.sp.position.copy(worldPos);
    p.sp.position.x += (Math.random() - 0.5) * 0.06;
    p.sp.position.y += (Math.random() - 0.5) * 0.06;
    p.sp.position.z += (Math.random() - 0.5) * 0.06;
    p.vx = velX + (Math.random() - 0.5) * c.spread * boost;
    p.vy = velY + c.rise + (Math.random() - 0.35) * c.spread * 0.65;
    p.vz = velZ + (Math.random() - 0.5) * c.spread * boost;
    p.sp.visible = true;
    p.sp.scale.set(p.baseSize, p.baseSize, 1);
    p.mat.opacity = 0.85;
  }

  update(dt, emitFn, rateMul = 1, visible = true) {
    this.group.visible = visible;
    if (!visible) return;
    if (emitFn) {
      this.acc += dt * this.cfg.rate * rateMul;
      let count = 0;
      while (this.acc >= 1 && count < 4) {
        this.acc -= 1;
        emitFn(this);
        count++;
      }
      if (this.acc > 4) this.acc = 0;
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
        p.vy += dt * (this.type === 'steam' ? 0.35 : 0.08);
      }
      const sc = p.baseSize * (1 + u * (c.grow - 1));
      p.sp.scale.set(sc * (this.type === 'airflow' ? 2.1 : 1), sc * (this.type === 'airflow' ? 0.52 : 1), 1);
      p.mat.opacity = (1 - u) * (1 - u * 0.35) * (c.additive ? 0.88 : 0.72);
    }
  }

  clear() {
    for (const p of this.items) { p.life = 0; p.sp.visible = false; }
    this.acc = 0;
  }

  dispose() {
    this.scene.remove(this.group);
    for (const p of this.items) p.mat.dispose();
    this.items = [];
  }
}

export class PetFollower {
  constructor(scene, petId) {
    this.scene = scene;
    this.petId = petId;
    this.built = buildPetModel(petId);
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
      this.pool = new ParticlePool(scene, this.built.trailType);
    }
  }

  get valid() { return !!this.built; }

  setVisible(vis) {
    if (this.built) this.built.group.visible = vis;
    if (this.pool) this.pool.group.visible = vis;
  }

  updateRace({ dt, t, x, y, z, heading, speed, yawRate, drift, nitro, victory, visible = true }) {
    if (!this.built) return;
    if (!visible) { this.setVisible(false); return; }
    this.built.group.visible = true;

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
        if (distSq > 64) { this.pos.copy(_vTarget); this.yaw = heading; }
        else {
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
    const rateMul = victory ? 0.75 : (nitro ? this.pool.cfg.nitroMul : Math.max(0.45, Math.min(1.5, 0.55 + (speed || 0) / 18)));
    this.pool.update(dt, (pool) => {
      const off = offsets[this.emitIdx % offsets.length];
      this.emitIdx++;
      _vEmit.copy(off);
      g.localToWorld(_vEmit);
      const backSpd = victory ? 0.15 : (nitro ? 3.8 : Math.min(2.6, 0.4 + (speed || 0) * 0.11));
      const bfx = Math.sin(this.yaw), bfz = Math.cos(this.yaw);
      pool.emit(_vEmit, -bfx * backSpd, 0, -bfz * backSpd, nitro ? 1.55 : 1);
    }, rateMul, true);
  }

  updateShowroom({ dt, t, chairObj, camPos = null, isPetTab = false, victory = false }) {
    if (!this.built || !chairObj) return;
    this.built.group.visible = true;

    const baseYaw = chairObj.rotation.y;
    const isFront = chairObj.userData?.backrestFront !== false;
    const cx = chairObj.position.x, cz = chairObj.position.z;
    const cy = chairObj.position.y;

    let tx = cx, tz = cz, faceYaw = baseYaw + (isFront ? Math.PI : 0);
    if (camPos) {
      // 以鏡頭視角為基準，讓飛寵穩定懸停於椅子左上方／開放舞台側，不被椅子或右側改裝欄遮擋
      const dcx = camPos.x - cx, dcz = camPos.z - cz;
      const dl = Math.hypot(dcx, dcz) || 1;
      const toX = dcx / dl, toZ = dcz / dl;
      // right = forward × up = (-toX,0,-toZ) × (0,1,0) = (toZ, 0, -toX)
      const rightX = toZ, rightZ = -toX;
      const side = isPetTab ? -0.86 : -0.88;
      const fwd = isPetTab ? 0.34 : 0.16;
      tx = cx + rightX * side + toX * fwd;
      tz = cz + rightZ * side + toZ * fwd;
      const camYaw = Math.atan2(camPos.x - tx, camPos.z - tz);
      // 飛寵微斜 3/4 朝向鏡頭（看得到正面表情與側面立體輪廓）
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
    this.pool.update(dt, (pool) => {
      const off = offsets[this.emitIdx % offsets.length];
      this.emitIdx++;
      _vEmit.copy(off);
      g.localToWorld(_vEmit);
      const bfx = Math.sin(this.yaw), bfz = Math.cos(this.yaw);
      pool.emit(_vEmit, -bfx * 0.38, 0.04, -bfz * 0.38, 0.85);
    }, isPetTab ? 0.95 : 0.65, true);
  }

  dispose() {
    if (this.built) {
      this.scene.remove(this.built.group);
      this.built.dispose();
      this.built = null;
    }
    if (this.pool) {
      this.pool.dispose();
      this.pool = null;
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
