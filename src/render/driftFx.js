import * as THREE from 'three';

// 甩尾輪子冒煙＋蓄力火星變色（純視覺，不影響模擬）。
//   1. 輪子煙霧：漂移中從「後外側」滾輪附近持續冒出柔和翻滾的煙團（0.22 m → 0.62 m，約 0.45 秒）。
//   2. 分段蓄力火星：依這次漂移持續時間變色
//        Tier 0（0.0–0.6 秒）：只有白色／淺灰輪胎煙。
//        Tier 1（0.6–1.5 秒）：橘金色火星（#ffb347／#ff6b1a）。
//        Tier 2（> 1.5 秒）：洋紅紫火星（#ff4dff／#a855f7）＋白熱核心（#ffe8ff）。
//   3. 出彎釋放：Tier 1／2 的漂移結束瞬間，往椅後噴出一扇同色火星與 2–3 圈快速氣流環。
// 漂移判定與胎痕（skidMarks.js）一致：玩家看 driftActive && driftSide，AI 看 input.drift && 速度 > 6。
// 所有網格、材質、貼圖在建構時一次配置，之後只從環形池取用，每幀零配置。

const SMOKE_POOL = 140;
const SPARK_POOL = 120;
const RING_POOL = 18;

const TIER1_T = 0.6;
const TIER2_T = 1.5;

const SMOKE_COLORS = [0xe9eaee, 0xdcdde2, 0xf2f2f4];
const TIER_COLORS = [
  null,
  [0xffb347, 0xff6b1a, 0xffd9a0],
  [0xff4dff, 0xa855f7, 0xffe8ff],
];

function makeCanvas(w, h) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  return cv;
}

function puffTexture() {
  const S = 64;
  const cv = makeCanvas(S, S);
  const g = cv.getContext('2d');
  const grad = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  grad.addColorStop(0, 'rgba(255,255,255,0.9)');
  grad.addColorStop(0.4, 'rgba(255,255,255,0.55)');
  grad.addColorStop(0.75, 'rgba(255,255,255,0.16)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, S, S);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function sparkTexture() {
  const W = 32, H = 64;
  const cv = makeCanvas(W, H);
  const g = cv.getContext('2d');
  const img = g.createImageData(W, H);
  const d = img.data;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const nx = (x + 0.5) / W * 2 - 1, ny = (y + 0.5) / H * 2 - 1;
      const across = Math.exp(-Math.pow(nx / 0.26, 2));
      const core = Math.exp(-Math.pow(nx / 0.09, 2)) * 0.6;
      const along = Math.pow(Math.max(0, 1 - Math.abs(ny)), 1.3);
      const a = Math.min(1, (across + core) * along);
      const i = (y * W + x) * 4;
      d[i] = 255; d[i + 1] = 255; d[i + 2] = 255; d[i + 3] = Math.round(a * 255);
    }
  }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function ringTexture() {
  const S = 128;
  const cv = makeCanvas(S, S);
  const g = cv.getContext('2d');
  const img = g.createImageData(S, S);
  const d = img.data;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const nx = (x + 0.5) / S * 2 - 1, ny = (y + 0.5) / S * 2 - 1;
      const r = Math.hypot(nx, ny);
      let a = Math.exp(-Math.pow((r - 0.8) / 0.1, 2));
      if (r > 1) a = 0;
      const i = (y * S + x) * 4;
      d[i] = 255; d[i + 1] = 255; d[i + 2] = 255; d[i + 3] = Math.round(Math.min(1, a) * 255);
    }
  }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function groundY(track, x, z, hint) {
  if (!track || !track.hasElevation) return 0;
  const n = track.nearest(x, z, hint);
  return track.heightAtS(n.s);
}

export function isDrifting(r) {
  const speed = Math.hypot(r.vx || 0, r.vz || 0);
  if (r.isAI) return !!(r.input && r.input.drift) && speed > 6;
  return !!r.driftActive && !!r.driftSide && speed > 1.0;
}

export class DriftFx {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.frustumCulled = false;
    scene.add(this.group);

    this.puffTex = puffTexture();
    this.sparkTex = sparkTexture();
    this.ringTex = ringTexture();
    this.quadGeo = new THREE.PlaneGeometry(1, 1);

    this.smoke = [];
    this.smokeCursor = 0;
    for (let i = 0; i < SMOKE_POOL; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: this.puffTex, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(this.quadGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 3;
      this.group.add(mesh);
      this.smoke.push({
        mesh, mat, life: 0, maxLife: 0.45, peak: 0.5,
        px: 0, py: 0, pz: 0, vx: 0, vy: 0, vz: 0, size0: 0.22, size1: 0.62, roll: 0, spin: 0,
      });
    }

    this.sparks = [];
    this.sparkCursor = 0;
    for (let i = 0; i < SPARK_POOL; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: this.sparkTex, transparent: true, opacity: 0, depthWrite: false,
        blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(this.quadGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 4;
      this.group.add(mesh);
      this.sparks.push({
        mesh, mat, life: 0, maxLife: 0.3, baseOpacity: 1,
        px: 0, py: 0, pz: 0, vx: 0, vy: 0, vz: 0, floorY: 0, len: 0.24, wid: 0.05,
      });
    }

    this.rings = [];
    this.ringCursor = 0;
    for (let i = 0; i < RING_POOL; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: this.ringTex, transparent: true, opacity: 0, depthWrite: false,
        blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(this.quadGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 4;
      this.group.add(mesh);
      this.rings.push({
        mesh, mat, life: 0, maxLife: 0.32, peak: 0.8,
        px: 0, py: 0, pz: 0, vx: 0, vy: 0, vz: 0, r0: 0.12, r1: 0.55,
      });
    }
  }

  _nextSmoke() { const it = this.smoke[this.smokeCursor]; this.smokeCursor = (this.smokeCursor + 1) % SMOKE_POOL; return it; }
  _nextSpark() { const it = this.sparks[this.sparkCursor]; this.sparkCursor = (this.sparkCursor + 1) % SPARK_POOL; return it; }
  _nextRing() { const it = this.rings[this.ringCursor]; this.ringCursor = (this.ringCursor + 1) % RING_POOL; return it; }

  // 每位選手的漂移追蹤狀態（掛在 view 上，換場時 view 會重建）
  static state(v) {
    if (!v.driftFxState) {
      v.driftFxState = { active: false, t: 0, tier: 0, smokeAcc: 0, sparkAcc: 0, side: 0, lx: 0, lz: 0, init: false };
    }
    return v.driftFxState;
  }

  // 每幀每位選手呼叫一次。
  // st：渲染位置 { x, z, h }；enabled：比賽進行中才發射
  track(v, r, st, dt, track, isLocal, enabled) {
    const s = DriftFx.state(v);
    const h = st.h;
    const fx = Math.sin(h), fz = Math.cos(h);
    const rx = Math.cos(h), rz = -Math.sin(h);
    const speed = Math.hypot(r.vx || 0, r.vz || 0);
    const on = enabled && isDrifting(r);

    // 瞬移（重生／換場）時重置，避免誤判出彎
    if (s.init && Math.hypot(st.x - s.lx, st.z - s.lz) > 4) { s.active = false; s.t = 0; s.tier = 0; }
    s.lx = st.x; s.lz = st.z; s.init = true;

    // 外側：側滑時車尾甩向彎外，外側＝側滑方向（以行進方向右手側為正）。
    // 玩家：driftSide 1＝左彎、−1＝右彎，左彎時往右側滑（vl > 0），所以外側＝driftSide。
    // AI 沒有 driftSide，改用側向速度 vl 的方向推定。
    let side = r.driftSide || 0;
    if (!side) side = (r.vl || 0) >= 0 ? 1 : -1;
    if (on) s.side = side || s.side || 1;

    const hint = (v.elevHint !== undefined && v.elevHint >= 0) ? v.elevHint : -1;
    const outer = s.side || 1;
    // 後外側滾輪：椅子中心往後約 0.3 m、往外側約 0.27 m
    const wx = st.x - fx * 0.3 + rx * outer * 0.27;
    const wz = st.z - fz * 0.3 + rz * outer * 0.27;
    const gy = groundY(track, wx, wz, hint);

    if (on) {
      if (!s.active) { s.active = true; s.t = 0; s.tier = 0; s.smokeAcc = 0.5; s.sparkAcc = 0; }
      s.t += dt;
      const tier = s.t >= TIER2_T ? 2 : (s.t >= TIER1_T ? 1 : 0);
      s.tier = tier;
      const k = isLocal ? 1 : 0.55;

      // 煙霧
      s.smokeAcc += dt * (isLocal ? 26 : 12) * (0.8 + Math.min(0.5, speed / 30));
      while (s.smokeAcc >= 1) {
        s.smokeAcc -= 1;
        this.emitSmoke(wx, gy + 0.08, wz, fx, fz, rx, rz, outer, speed, k, tier);
      }
      // 火星
      if (tier > 0) {
        s.sparkAcc += dt * (isLocal ? (tier === 2 ? 48 : 34) : (tier === 2 ? 22 : 16));
        while (s.sparkAcc >= 1) {
          s.sparkAcc -= 1;
          this.emitSpark(wx, gy + 0.07, wz, fx, fz, rx, rz, outer, speed, tier, k, false);
        }
      }
    } else if (s.active) {
      s.active = false;
      if (enabled && s.tier >= 1 && !r.finished) this.releaseBurst(wx, gy, wz, fx, fz, rx, rz, outer, s.tier, isLocal);
      s.t = 0;
      s.tier = 0;
    }
  }

  emitSmoke(x, y, z, fx, fz, rx, rz, outer, speed, k, tier) {
    const it = this._nextSmoke();
    it.px = x + (Math.random() - 0.5) * 0.08;
    it.py = y;
    it.pz = z + (Math.random() - 0.5) * 0.08;
    const back = 0.6 + Math.min(1.6, speed * 0.06) + Math.random() * 0.4;
    const out = 0.25 + Math.random() * 0.45;
    it.vx = -fx * back + rx * outer * out + (Math.random() - 0.5) * 0.3;
    it.vz = -fz * back + rz * outer * out + (Math.random() - 0.5) * 0.3;
    it.vy = 0.35 + Math.random() * 0.35;
    it.life = 0;
    it.maxLife = 0.4 + Math.random() * 0.12;
    it.size0 = 0.22 * (0.85 + 0.3 * k);
    it.size1 = 0.62 * (0.8 + 0.2 * k);
    it.peak = (0.5 + tier * 0.05) * k;
    it.roll = Math.random() * Math.PI * 2;
    it.spin = (Math.random() - 0.5) * 2.4;
    it.mat.color.setHex(SMOKE_COLORS[(Math.random() * SMOKE_COLORS.length) | 0]);
    it.mat.opacity = 0;
    it.mesh.visible = true;
  }

  emitSpark(x, y, z, fx, fz, rx, rz, outer, speed, tier, k, burst) {
    const it = this._nextSpark();
    const pal = TIER_COLORS[tier] || TIER_COLORS[1];
    it.px = x; it.py = y + Math.random() * 0.04; it.pz = z;
    const back = (burst ? 2.6 : 1.8) + Math.random() * (burst ? 3.2 : 2.4) + Math.min(2.5, speed * 0.12);
    const out = (burst ? 0.6 : 0.5) + Math.random() * (burst ? 2.6 : 1.4);
    it.vx = -fx * back + rx * outer * out + (Math.random() - 0.5) * 0.6;
    it.vz = -fz * back + rz * outer * out + (Math.random() - 0.5) * 0.6;
    it.vy = 0.8 + Math.random() * (burst ? 2.4 : 1.6);
    it.floorY = y - 0.07;
    it.life = 0;
    it.maxLife = (burst ? 0.32 : 0.24) + Math.random() * 0.12;
    it.len = (tier === 2 ? 0.3 : 0.24) * (burst ? 1.25 : 1) * (0.8 + 0.2 * k);
    it.wid = tier === 2 ? 0.06 : 0.05;
    // 偶爾用白熱核心色，讓高蓄力更亮
    const pick = Math.random();
    it.mat.color.setHex(pick < 0.3 ? pal[2] : (pick < 0.7 ? pal[0] : pal[1]));
    it.baseOpacity = Math.min(1, (tier === 2 ? 1.0 : 0.9) * (0.7 + 0.3 * k));
    it.mat.opacity = it.baseOpacity;
    it.mesh.visible = true;
  }

  releaseBurst(x, gy, z, fx, fz, rx, rz, outer, tier, isLocal) {
    const k = isLocal ? 1 : 0.6;
    const n = isLocal ? 10 : 6;
    for (let i = 0; i < n; i++) this.emitSpark(x, gy + 0.08, z, fx, fz, rx, rz, outer, 6, tier, k, true);
    const rings = isLocal ? 3 : 2;
    const pal = TIER_COLORS[tier] || TIER_COLORS[1];
    for (let i = 0; i < rings; i++) {
      const it = this._nextRing();
      it.px = x - fx * (0.15 + i * 0.28);
      it.py = gy + 0.3 + i * 0.04;
      it.pz = z - fz * (0.15 + i * 0.28);
      it.vx = -fx * 2.2; it.vy = 0.2; it.vz = -fz * 2.2;
      it.life = -i * 0.05; // 依序錯開
      it.maxLife = 0.3;
      it.r0 = 0.12; it.r1 = 0.5 + i * 0.08;
      it.peak = 0.85 * k;
      it.mat.color.setHex(i === 0 ? pal[2] : pal[0]);
      it.mat.opacity = 0;
      it.mesh.visible = true;
      // 面向椅後：環面法線＝行進方向
      it.mesh.rotation.set(0, Math.atan2(fx, fz), 0);
    }
  }

  update(dt, camera) {
    const d = Math.min(0.05, Math.max(0, dt || 0));
    const camQ = camera ? camera.quaternion : null;

    for (let i = 0; i < SMOKE_POOL; i++) {
      const it = this.smoke[i];
      if (!it.mesh.visible) continue;
      it.life += d;
      const u = it.life / it.maxLife;
      if (u >= 1) { it.mesh.visible = false; it.mat.opacity = 0; continue; }
      const damp = Math.exp(-2.2 * d);
      it.vx *= damp; it.vz *= damp;
      it.px += it.vx * d; it.py += it.vy * d; it.pz += it.vz * d;
      const s = it.size0 + (it.size1 - it.size0) * (1 - Math.pow(1 - u, 2));
      const mesh = it.mesh;
      mesh.position.set(it.px, it.py, it.pz);
      if (camQ) mesh.quaternion.copy(camQ);
      mesh.rotateZ(it.roll + it.spin * it.life);
      mesh.scale.set(s, s, 1);
      const fadeIn = u < 0.15 ? u / 0.15 : 1;
      it.mat.opacity = it.peak * fadeIn * Math.pow(1 - u, 1.3);
    }

    for (let i = 0; i < SPARK_POOL; i++) {
      const it = this.sparks[i];
      if (!it.mesh.visible) continue;
      it.life += d;
      const u = it.life / it.maxLife;
      if (u >= 1) { it.mesh.visible = false; it.mat.opacity = 0; continue; }
      it.vy -= 8.5 * d;
      const damp = Math.exp(-1.4 * d);
      it.vx *= damp; it.vz *= damp;
      it.px += it.vx * d; it.py += it.vy * d; it.pz += it.vz * d;
      if (it.py < it.floorY + 0.015) { it.py = it.floorY + 0.015; if (it.vy < 0) it.vy *= -0.35; }
      const mesh = it.mesh;
      mesh.position.set(it.px, it.py, it.pz);
      if (camQ) mesh.quaternion.copy(camQ);
      const f = 1 - u * 0.45;
      mesh.scale.set(it.wid * f, it.len * f, 1);
      it.mat.opacity = it.baseOpacity * (1 - u * u);
    }

    for (let i = 0; i < RING_POOL; i++) {
      const it = this.rings[i];
      if (!it.mesh.visible) continue;
      it.life += d;
      if (it.life < 0) { it.mat.opacity = 0; continue; }
      const u = it.life / it.maxLife;
      if (u >= 1) { it.mesh.visible = false; it.mat.opacity = 0; continue; }
      it.px += it.vx * d; it.py += it.vy * d; it.pz += it.vz * d;
      const rr = it.r0 + (it.r1 - it.r0) * (1 - Math.pow(1 - u, 2));
      it.mesh.position.set(it.px, it.py, it.pz);
      it.mesh.scale.set(rr, rr, 1);
      it.mat.opacity = it.peak * (1 - u);
    }
  }

  clear() {
    for (let i = 0; i < SMOKE_POOL; i++) { this.smoke[i].mesh.visible = false; this.smoke[i].mat.opacity = 0; }
    for (let i = 0; i < SPARK_POOL; i++) { this.sparks[i].mesh.visible = false; this.sparks[i].mat.opacity = 0; }
    for (let i = 0; i < RING_POOL; i++) { this.rings[i].mesh.visible = false; this.rings[i].mat.opacity = 0; }
  }

  dispose() {
    this.clear();
    if (this.group.parent) this.group.parent.remove(this.group);
    for (const arr of [this.smoke, this.sparks, this.rings]) for (const it of arr) it.mat.dispose();
    this.quadGeo.dispose();
    this.puffTex.dispose();
    this.sparkTex.dispose();
    this.ringTex.dispose();
  }
}
