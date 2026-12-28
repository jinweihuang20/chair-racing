import * as THREE from 'three';

// 完美起步爆氣波特效（純視覺，不影響模擬）。
// 當選手在起跑觸發完美起步並正式起步衝刺的瞬間：
//   1. 貼地雙層金橘色衝擊波環（對齊路面坡度，AdditiveBlending）：
//        - 內圈亮金環（#ffe680，0.35 m → 2.6 m，0.45 s）
//        - 外圈橘紅波（#ff6a1a，0.45 m → 3.4 m，0.55 s）
//   2. 起步爆煙：本地玩家 12 團（AI 4 團），往車尾外側噴散（0.28 → 0.85 m，0.55 s）。
//   3. 金色火星扇：本地玩家 12 條（AI 4 條），往後噴射並帶重力彈地（0.35 s）。
// 所有網格、材質與貼圖皆於建構時一次配置，之後從環形池取用，每幀零配置。

const RING_POOL = 16;
const SMOKE_POOL = 48;
const SPARK_POOL = 48;

const _up = new THREE.Vector3(0, 1, 0);
const _n = new THREE.Vector3();
const _q = new THREE.Quaternion();

function makeCanvas(w, h) {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  return cv;
}

function ringTexture() {
  const S = 128;
  const cv = makeCanvas(S, S);
  const g = cv.getContext('2d');
  const img = g.createImageData(S, S);
  const d = img.data;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const nx = (x + 0.5) / S * 2 - 1;
      const ny = (y + 0.5) / S * 2 - 1;
      const r = Math.hypot(nx, ny);
      const outer = Math.exp(-Math.pow((r - 0.82) / 0.095, 2));
      const halo = r < 0.82 ? 0.24 * Math.pow(r / 0.82, 2.2) : 0;
      let a = Math.min(1, outer + halo);
      if (r > 1) a = 0;
      const i = (y * S + x) * 4;
      d[i] = 255;
      d[i + 1] = 255;
      d[i + 2] = 255;
      d[i + 3] = Math.round(a * 255);
    }
  }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function puffTexture() {
  const S = 64;
  const cv = makeCanvas(S, S);
  const g = cv.getContext('2d');
  const grad = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  grad.addColorStop(0, 'rgba(255,255,255,0.92)');
  grad.addColorStop(0.42, 'rgba(255,255,255,0.55)');
  grad.addColorStop(0.76, 'rgba(255,255,255,0.16)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, S, S);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function sparkTexture() {
  const W = 32;
  const H = 64;
  const cv = makeCanvas(W, H);
  const g = cv.getContext('2d');
  const img = g.createImageData(W, H);
  const d = img.data;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const nx = (x + 0.5) / W * 2 - 1;
      const ny = (y + 0.5) / H * 2 - 1;
      const across = Math.exp(-Math.pow(nx / 0.25, 2));
      const core = Math.exp(-Math.pow(nx / 0.09, 2)) * 0.65;
      const along = Math.pow(Math.max(0, 1 - Math.abs(ny)), 1.25);
      const a = Math.min(1, (across + core) * along);
      const i = (y * W + x) * 4;
      d[i] = 255;
      d[i + 1] = 255;
      d[i + 2] = 255;
      d[i + 3] = Math.round(a * 255);
    }
  }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function sampleRoadSurface(track, x, z, hint, out) {
  if (!track || !track.hasElevation) {
    out.y = 0;
    out.nx = 0;
    out.ny = 1;
    out.nz = 0;
    return out;
  }
  const n = track.nearest(x, z, hint);
  const s = n.s;
  const y = track.heightAtS(s);
  const g = track.gradeAtS(s);
  const tp = track.pointAtS(s);
  // 路面法線：切線方向斜率為 g，法線垂直於切線向量 (tx, g, tz)
  const invLen = 1 / Math.sqrt(1 + g * g);
  out.y = y;
  out.nx = -tp.tx * g * invLen;
  out.ny = invLen;
  out.nz = -tp.tz * g * invLen;
  return out;
}

export class StartBurstFx {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.frustumCulled = false;
    scene.add(this.group);

    this.ringTex = ringTexture();
    this.puffTex = puffTexture();
    this.sparkTex = sparkTexture();

    this.ringGeo = new THREE.PlaneGeometry(2, 2);
    this.ringGeo.rotateX(-Math.PI / 2);
    this.quadGeo = new THREE.PlaneGeometry(1, 1);

    this.surf = { y: 0, nx: 0, ny: 1, nz: 0 };

    this.rings = [];
    this.ringCursor = 0;
    for (let i = 0; i < RING_POOL; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: this.ringTex,
        color: 0xffe680,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(this.ringGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 4;
      this.group.add(mesh);
      this.rings.push({
        mesh, mat, life: 0, maxLife: 0.45,
        r0: 0.35, r1: 2.6, peak: 0.92,
      });
    }

    this.smoke = [];
    this.smokeCursor = 0;
    for (let i = 0; i < SMOKE_POOL; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: this.puffTex,
        color: 0xf4efe3,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(this.quadGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 3;
      this.group.add(mesh);
      this.smoke.push({
        mesh, mat, life: 0, maxLife: 0.55, peak: 0.62,
        px: 0, py: 0, pz: 0, vx: 0, vy: 0, vz: 0,
        size0: 0.28, size1: 0.85, roll: 0, spin: 0,
      });
    }

    this.sparks = [];
    this.sparkCursor = 0;
    for (let i = 0; i < SPARK_POOL; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: this.sparkTex,
        color: 0xffe066,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(this.quadGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 5;
      this.group.add(mesh);
      this.sparks.push({
        mesh, mat, life: 0, maxLife: 0.35, baseOpacity: 0.95,
        px: 0, py: 0, pz: 0, vx: 0, vy: 0, vz: 0,
        floorY: 0, len: 0.38, wid: 0.065,
      });
    }
  }

  _nextRing() {
    const it = this.rings[this.ringCursor];
    this.ringCursor = (this.ringCursor + 1) % RING_POOL;
    return it;
  }

  _nextSmoke() {
    const it = this.smoke[this.smokeCursor];
    this.smokeCursor = (this.smokeCursor + 1) % SMOKE_POOL;
    return it;
  }

  _nextSpark() {
    const it = this.sparks[this.sparkCursor];
    this.sparkCursor = (this.sparkCursor + 1) % SPARK_POOL;
    return it;
  }

  // 追蹤選手狀態：於完美起步真正起步衝刺的那一幀觸發一次爆氣波。
  track(v, r, st, track, isLocal, racing) {
    if (!r || !st) return;
    const curTimer = Math.max(r.perfectStartTimer || 0, r.exitBoostTimer || 0);
    const prevTimer = v.sbPrevTimer ?? 0;
    v.sbPrevTimer = curTimer;

    if (!racing) {
      // 倒數階段先記住待觸發狀態，等到 GO 進入 racing 的第一幀才引爆
      if (curTimer > 0) v.sbPending = true;
      else v.sbPending = false;
      return;
    }

    const rising = curTimer > 0 && prevTimer <= 0;
    const pendingLaunch = v.sbPending && curTimer > 0;
    if (rising || pendingLaunch) {
      v.sbPending = false;
      this.burst(st.x, st.z, st.h, track, v.elevHint, isLocal);
    }
  }

  burst(x, z, heading, track, hint, isLocal) {
    const surf = sampleRoadSurface(track, x, z, hint, this.surf);
    const gy = surf.y;
    const fx = Math.sin(heading);
    const fz = Math.cos(heading);
    const rx = Math.cos(heading);
    const rz = -Math.sin(heading);

    // 1. 貼地雙層金橘色衝擊波環（對齊坡度法線）
    _n.set(surf.nx, surf.ny, surf.nz);
    _q.setFromUnitVectors(_up, _n);

    const inner = this._nextRing();
    inner.mesh.position.set(x, gy + 0.045, z);
    inner.mesh.quaternion.copy(_q);
    inner.mesh.scale.set(0.35, 1, 0.35);
    inner.mat.color.setHex(0xffe680);
    inner.mat.opacity = 0.95;
    inner.r0 = 0.35;
    inner.r1 = isLocal ? 2.6 : 2.0;
    inner.life = 0;
    inner.maxLife = 0.45;
    inner.peak = isLocal ? 0.95 : 0.7;
    inner.mesh.visible = true;

    const outer = this._nextRing();
    outer.mesh.position.set(x, gy + 0.042, z);
    outer.mesh.quaternion.copy(_q);
    outer.mesh.scale.set(0.45, 1, 0.45);
    outer.mat.color.setHex(0xff6a1a);
    outer.mat.opacity = 0.85;
    outer.r0 = 0.45;
    outer.r1 = isLocal ? 3.4 : 2.6;
    outer.life = -0.04;
    outer.maxLife = 0.55;
    outer.peak = isLocal ? 0.88 : 0.62;
    outer.mesh.visible = true;

    // 2. 起步爆煙：從椅子後方往後外側炸開
    const smokeCount = isLocal ? 12 : 4;
    for (let i = 0; i < smokeCount; i++) {
      const it = this._nextSmoke();
      const spread = (Math.random() - 0.5) * 1.4;
      const side = (i % 2 === 0 ? -1 : 1) * (0.18 + Math.random() * 0.42);
      const back = 2.6 + Math.random() * 3.8;
      const out = side * (3.2 + Math.random() * 2.2) + spread * 0.8;
      it.px = x - fx * (0.35 + Math.random() * 0.25) + rx * side;
      it.py = gy + 0.14 + Math.random() * 0.16;
      it.pz = z - fz * (0.35 + Math.random() * 0.25) + rz * side;
      it.vx = -fx * back + rx * out;
      it.vz = -fz * back + rz * out;
      it.vy = 0.6 + Math.random() * 1.1;
      it.life = 0;
      it.maxLife = 0.5 + Math.random() * 0.12;
      it.size0 = 0.28;
      it.size1 = 0.8 + Math.random() * 0.14;
      it.peak = isLocal ? (0.58 + Math.random() * 0.12) : 0.42;
      it.roll = Math.random() * Math.PI * 2;
      it.spin = (Math.random() - 0.5) * 2.4;
      // 暖金色起步煙，貼近爆氣波色調
      it.mat.color.setHex(i % 3 === 0 ? 0xffe4b3 : 0xf4efe3);
      it.mat.opacity = 0;
      it.mesh.visible = true;
    }

    // 3. 金色火星扇：往後射出並帶重力彈地
    const sparkCount = isLocal ? 12 : 4;
    for (let i = 0; i < sparkCount; i++) {
      const it = this._nextSpark();
      const fan = ((i / Math.max(1, sparkCount - 1)) - 0.5) * 1.35 + (Math.random() - 0.5) * 0.25;
      const back = 5.5 + Math.random() * 4.5;
      const out = Math.sin(fan) * (3.0 + Math.random() * 2.6);
      it.px = x - fx * 0.35 + rx * (fan * 0.32);
      it.py = gy + 0.12 + Math.random() * 0.18;
      it.pz = z - fz * 0.35 + rz * (fan * 0.32);
      it.vx = -fx * back + rx * out;
      it.vz = -fz * back + rz * out;
      it.vy = 1.6 + Math.random() * 2.6;
      it.floorY = gy + 0.02;
      it.life = 0;
      it.maxLife = 0.3 + Math.random() * 0.1;
      it.len = 0.32 + Math.random() * 0.14;
      it.wid = 0.055 + Math.random() * 0.02;
      it.baseOpacity = isLocal ? 0.96 : 0.72;
      it.mat.color.setHex(i % 2 === 0 ? 0xffe066 : 0xff7a1a);
      it.mat.opacity = it.baseOpacity;
      it.mesh.visible = true;
    }
  }

  update(dt, camera) {
    const d = Math.min(0.05, Math.max(0, dt || 0));
    const camQ = camera ? camera.quaternion : null;

    for (let i = 0; i < RING_POOL; i++) {
      const it = this.rings[i];
      if (!it.mesh.visible) continue;
      it.life += d;
      if (it.life < 0) {
        it.mat.opacity = 0;
        continue;
      }
      const u = it.life / it.maxLife;
      if (u >= 1) {
        it.mesh.visible = false;
        it.mat.opacity = 0;
        continue;
      }
      const ease = 1 - Math.pow(1 - u, 2.4);
      const r = it.r0 + (it.r1 - it.r0) * ease;
      it.mesh.scale.set(r, 1, r);
      const fadeIn = u < 0.08 ? u / 0.08 : 1;
      it.mat.opacity = it.peak * fadeIn * Math.pow(1 - u, 1.55);
    }

    for (let i = 0; i < SMOKE_POOL; i++) {
      const it = this.smoke[i];
      if (!it.mesh.visible) continue;
      it.life += d;
      const u = it.life / it.maxLife;
      if (u >= 1) {
        it.mesh.visible = false;
        it.mat.opacity = 0;
        continue;
      }
      const damp = Math.exp(-2.8 * d);
      it.vx *= damp;
      it.vz *= damp;
      it.px += it.vx * d;
      it.py += it.vy * d;
      it.pz += it.vz * d;
      it.vy *= Math.exp(-1.5 * d);
      const s = it.size0 + (it.size1 - it.size0) * (1 - Math.pow(1 - u, 2));
      const mesh = it.mesh;
      mesh.position.set(it.px, it.py, it.pz);
      if (camQ) mesh.quaternion.copy(camQ);
      mesh.rotateZ(it.roll + it.spin * it.life);
      mesh.scale.set(s, s, 1);
      const fadeIn = u < 0.14 ? u / 0.14 : 1;
      it.mat.opacity = it.peak * fadeIn * Math.pow(1 - u, 1.35);
    }

    for (let i = 0; i < SPARK_POOL; i++) {
      const it = this.sparks[i];
      if (!it.mesh.visible) continue;
      it.life += d;
      const u = it.life / it.maxLife;
      if (u >= 1) {
        it.mesh.visible = false;
        it.mat.opacity = 0;
        continue;
      }
      it.vy -= 9.5 * d;
      const damp = Math.exp(-1.3 * d);
      it.vx *= damp;
      it.vz *= damp;
      it.px += it.vx * d;
      it.py += it.vy * d;
      it.pz += it.vz * d;
      if (it.py < it.floorY) {
        it.py = it.floorY;
        if (it.vy < 0) it.vy *= -0.38;
      }
      const mesh = it.mesh;
      mesh.position.set(it.px, it.py, it.pz);
      if (camQ) mesh.quaternion.copy(camQ);
      const f = 1 - u * 0.45;
      mesh.scale.set(it.wid * f, it.len * f, 1);
      it.mat.opacity = it.baseOpacity * (1 - u * u);
    }
  }

  clear() {
    for (let i = 0; i < RING_POOL; i++) { this.rings[i].mesh.visible = false; this.rings[i].mat.opacity = 0; }
    for (let i = 0; i < SMOKE_POOL; i++) { this.smoke[i].mesh.visible = false; this.smoke[i].mat.opacity = 0; }
    for (let i = 0; i < SPARK_POOL; i++) { this.sparks[i].mesh.visible = false; this.sparks[i].mat.opacity = 0; }
  }

  dispose() {
    this.clear();
    if (this.group.parent) this.group.parent.remove(this.group);
    for (const arr of [this.rings, this.smoke, this.sparks]) {
      for (const it of arr) it.mat.dispose();
    }
    this.ringGeo.dispose();
    this.quadGeo.dispose();
    this.ringTex.dispose();
    this.puffTex.dispose();
    this.sparkTex.dispose();
  }
}
