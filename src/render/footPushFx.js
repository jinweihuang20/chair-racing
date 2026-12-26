import * as THREE from 'three';
import { VISUAL_PUSH, footAnim } from './pushVisual.js';

// 腳蹬地特效（純視覺，不影響模擬）。
// 每一次左／右腳真正踩到地面時（出腳動畫的 plant 時刻），在鞋底落點疊三層小特效：
//   1. 地面衝擊圈／摩擦痕：貼地軟環，0.18 m → 0.62 m 快速張開後淡出，左右腳交替的節奏一眼可見。
//   2. 鞋跟往後揚起的塵霧／水霧：沿行進反方向往後噴，略向外扇開並微微上飄。
//   3. 高速鞋底摩擦火星：速度 > 11 m/s 或氮氣／完美起步時，鞋跟往後迸出細小暖橘火星。
// 顏色依賽道地面材質：木地板／室內水泥＝暖米白、停車場／頂樓＝冷淺灰、山道＝暖土色、首都高夜雨＝冷青白水霧。
// 所有網格、材質與貼圖在建構時一次配置好，之後只從環形池取用，每幀零配置。

const RING_POOL = 28;
const DUST_POOL = 96;
const SPARK_POOL = 48;

const RING_LIFE = 0.38;
const RING_R0 = 0.18;   // 起始半徑
const RING_R1 = 0.62;   // 結束半徑
const SPARK_SPEED = 9.5;

const PALETTES = {
  office:    { dust: 0xf5ecd9, ring: 0xfff8ea, dustOpacity: 0.62, ringOpacity: 0.78, additive: false, wet: false },
  warehouse: { dust: 0xf5ecd9, ring: 0xfff8ea, dustOpacity: 0.62, ringOpacity: 0.78, additive: false, wet: false },
  parking:   { dust: 0xd8e0ea, ring: 0xeef3f8, dustOpacity: 0.68, ringOpacity: 0.82, additive: false, wet: false },
  rooftop:   { dust: 0xd8e0ea, ring: 0xeef3f8, dustOpacity: 0.68, ringOpacity: 0.82, additive: false, wet: false },
  akina:     { dust: 0xdfd0ba, ring: 0xf0e3ce, dustOpacity: 0.70, ringOpacity: 0.82, additive: false, wet: false },
  akagi:     { dust: 0xdfd0ba, ring: 0xf0e3ce, dustOpacity: 0.70, ringOpacity: 0.82, additive: false, wet: false },
  shuto:     { dust: 0xb8e8ff, ring: 0xdff6ff, dustOpacity: 0.78, ringOpacity: 0.95, additive: true,  wet: true },
};
const DEFAULT_PALETTE = PALETTES.parking;

// 鞋底踩地位置（騎士 GLB 模型座標；由形態鍵 stroke 姿勢的鞋底最低點量得）。
// 椅背在前：騎士面向後方、身體側轉，左右腳落點不對稱；椅背在後：正向乘坐，雙腳對稱往前踩。
const FOOT_LOCAL = {
  back: { L: [0.38, 0, 0.53], R: [-0.08, 0, 0.69] },
  fwd: { L: [0.40, 0, 0.30], R: [-0.40, 0, 0.30] },
};

const _v = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3();
const _n = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const Y_AXIS = new THREE.Vector3(0, 1, 0);

function makeCanvas(size) {
  const cv = document.createElement('canvas');
  cv.width = size; cv.height = size;
  return cv;
}

// 軟邊衝擊圈：外圈亮環＋內側淡淡的摩擦痕
function ringTexture() {
  const S = 128;
  const cv = makeCanvas(S);
  const g = cv.getContext('2d');
  const img = g.createImageData(S, S);
  const d = img.data;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const nx = (x + 0.5) / S * 2 - 1, ny = (y + 0.5) / S * 2 - 1;
      const r = Math.hypot(nx, ny);
      // 主環：中心在 r=0.78，寬約 0.16
      const ring = Math.exp(-Math.pow((r - 0.78) / 0.13, 2));
      // 內側摩擦痕：柔和的淡填充
      const inner = r < 0.7 ? 0.22 * (1 - r / 0.7) : 0;
      let a = Math.min(1, ring + inner);
      if (r > 1) a = 0;
      const i = (y * S + x) * 4;
      d[i] = 255; d[i + 1] = 255; d[i + 2] = 255; d[i + 3] = Math.round(a * 255);
    }
  }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// 柔和圓形塵霧
function puffTexture() {
  const S = 64;
  const cv = makeCanvas(S);
  const g = cv.getContext('2d');
  const grad = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  grad.addColorStop(0, 'rgba(255,255,255,0.95)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.62)');
  grad.addColorStop(0.7, 'rgba(255,255,255,0.2)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, S, S);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// 細長火星：沿貼圖 Y 方向拉長的亮芯
function sparkTexture() {
  const W = 32, H = 64;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  const img = g.createImageData(W, H);
  const d = img.data;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const nx = (x + 0.5) / W * 2 - 1, ny = (y + 0.5) / H * 2 - 1;
      const across = Math.exp(-Math.pow(nx / 0.28, 2));
      const along = Math.pow(Math.max(0, 1 - Math.abs(ny)), 1.4);
      const a = across * along;
      const i = (y * W + x) * 4;
      d[i] = 255; d[i + 1] = 255; d[i + 2] = 255; d[i + 3] = Math.round(Math.min(1, a) * 255);
    }
  }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// 位置 (x,z) 下方的路面高度；沒有海拔資料的賽道為 0
function groundY(track, x, z) {
  if (!track || !track.hasElevation) return 0;
  const n = track.nearest(x, z);
  return track.heightAtS(n.s);
}

export class FootPushFx {
  constructor(scene) {
    this.scene = scene;
    this.trackId = 'office';
    this.palette = PALETTES.office;
    this.group = new THREE.Group();
    this.group.frustumCulled = false;
    scene.add(this.group);

    this.ringTex = ringTexture();
    this.puffTex = puffTexture();
    this.sparkTex = sparkTexture();
    this.ringGeo = new THREE.PlaneGeometry(2, 2); // 半徑 1，直接用 scale 當半徑
    this.quadGeo = new THREE.PlaneGeometry(1, 1);

    // 地面衝擊圈
    this.rings = [];
    this.ringCursor = 0;
    for (let i = 0; i < RING_POOL; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: this.ringTex, transparent: true, opacity: 0, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -4, side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(this.ringGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 2;
      this.group.add(mesh);
      this.rings.push({ mesh, mat, life: 0, maxLife: RING_LIFE, peak: 0.5, grow: 1 });
    }

    // 塵霧／水霧：一般混合與加法混合各一組材質池（首都高水霧用加法，在深色濕地上才亮得起來）
    this.dust = [];
    this.dustCursor = 0;
    for (let i = 0; i < DUST_POOL; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: this.puffTex, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(this.quadGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 3;
      this.group.add(mesh);
      this.dust.push({
        mesh, mat, life: 0, maxLife: 0.4, peak: 0.5,
        px: 0, py: 0, pz: 0, vx: 0, vy: 0, vz: 0,
        size0: 0.16, size1: 0.34, roll: 0, floorY: 0, drag: 3.2,
      });
    }

    // 鞋底摩擦火星（加法混合）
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
        mesh, mat, life: 0, maxLife: 0.25,
        px: 0, py: 0, pz: 0, vx: 0, vy: 0, vz: 0, floorY: 0, len: 0.2,
      });
    }
    this.activeRings = 0;
    this.activeDust = 0;
    this.activeSparks = 0;
    this.emitCount = 0;
  }

  setTrack(trackId) {
    const id = String(trackId || 'office').split(':')[0];
    this.trackId = id;
    this.palette = PALETTES[id] || DEFAULT_PALETTE;
  }

  // 偵測某位選手左右腳「踩到地面」的瞬間。
  // 以 pushVisual 的視覺時間為準：出腳開始後經過 reach 秒腳才落地（快速連踩時整段動作會依 scale 加快）。
  // 若新的一次踩踏在落地前就被下一次取代（進入收回銜接），仍補發一次，確保每次有效踩踏都有回饋。
  detect(v, r, enabled) {
    if (!v.pushVis) return;
    if (!v.footFxState) {
      v.footFxState = {
        L: { since: v.pushVis.L.sinceKick, pending: false, planted: false },
        R: { since: v.pushVis.R.sinceKick, pending: false, planted: false },
      };
      return null;
    }
    let mask = 0;
    for (let k = 0; k < 2; k++) {
      const key = k === 0 ? 'L' : 'R';
      const f = v.pushVis[key];
      const st = v.footFxState[key];
      const newKick = f.sinceKick < st.since - 1e-9;
      st.since = f.sinceKick;
      if (newKick) {
        if (st.pending && !st.planted) mask |= (k === 0 ? 1 : 2); // 上一次還沒落地就被取代：補發
        st.pending = true;
        st.planted = false;
      }
      if (st.pending && !st.planted) {
        const anim = footAnim(f);
        const contactT = VISUAL_PUSH.reach * (f.scale || 1);
        if (anim.chain !== undefined) {
          // 收回銜接中：腳還沒伸出，等銜接結束、腳落地時再發
        } else if (anim.idle) {
          st.planted = true;
          mask |= (k === 0 ? 1 : 2);
        } else if (f.vt >= contactT) {
          st.planted = true;
          mask |= (k === 0 ? 1 : 2);
        }
      }
    }
    if (!enabled) return 0;
    return mask;
  }

  // 計算鞋底落點的世界座標與地面姿態。
  // 回傳寫入 out：{ x, y, z, fx, fy, fz, rx, ry, rz, ux, uy, uz }
  footContact(view, side, track, out) {
    const m = view.model;
    const ud = m.userData || {};
    const backFront = ud.backrestFront !== false;
    const key = side < 0 ? 'L' : 'R';
    const loc = (backFront ? FOOT_LOCAL.back : FOOT_LOCAL.fwd)[key];
    const rider = ud.rider;
    const glb = rider && rider.userData ? rider.userData.model : null;
    m.updateWorldMatrix(true, true);
    if (glb) {
      _v.set(loc[0], loc[1], loc[2]);
      glb.localToWorld(_v);
    } else {
      // 沒有擬真騎士模型時的近似：左右 ±0.24 m，沿騎士面向前方
      _v.set(loc[0], 0, loc[2]).applyMatrix4(m.matrixWorld);
    }
    const gy = groundY(track, _v.x, _v.z);
    out.x = _v.x;
    out.z = _v.z;
    out.y = gy + 0.035;

    // 地面姿態：取椅子模型的世界座標軸（已含坡度前後傾斜）
    const e = m.matrixWorld.elements;
    _right.set(e[0], e[1], e[2]).normalize();
    _up.set(e[4], e[5], e[6]).normalize();
    _fwd.set(e[8], e[9], e[10]).normalize();
    // 模型 +Z 是椅子正面；行進方向：椅背在前時為模型 -Z
    if (backFront) _fwd.negate();
    // 行進方向的右手側 = forward × up
    _right.crossVectors(_fwd, _up).normalize();
    out.fx = _fwd.x; out.fy = _fwd.y; out.fz = _fwd.z;
    out.rx = _right.x; out.ry = _right.y; out.rz = _right.z;
    out.ux = _up.x; out.uy = _up.y; out.uz = _up.z;
    return out;
  }

  _nextRing() {
    const it = this.rings[this.ringCursor];
    this.ringCursor = (this.ringCursor + 1) % RING_POOL;
    return it;
  }
  _nextDust() {
    const it = this.dust[this.dustCursor];
    this.dustCursor = (this.dustCursor + 1) % DUST_POOL;
    return it;
  }
  _nextSpark() {
    const it = this.sparks[this.sparkCursor];
    this.sparkCursor = (this.sparkCursor + 1) % SPARK_POOL;
    return it;
  }

  // c：footContact 的結果；side：-1 左腳 / +1 右腳
  emit(c, side, speed, isBoost, isLocal) {
    const pal = this.palette;
    const k = isLocal ? 1 : 0.72;
    this.emitCount++;

    // 1. 地面衝擊圈
    {
      const it = this._nextRing();
      const mesh = it.mesh;
      mesh.position.set(c.x, c.y, c.z);
      _right.set(c.rx, c.ry, c.rz);
      _up.set(c.ux, c.uy, c.uz);
      _fwd.set(c.fx, c.fy, c.fz);
      // PlaneGeometry 在 XY 平面，法線 +Z：把局部 X→right、Y→forward、Z→up
      _m.makeBasis(_right, _fwd, _up);
      mesh.quaternion.setFromRotationMatrix(_m);
      const s = isLocal ? 1 : 0.8;
      mesh.scale.set(RING_R0 * s, RING_R0 * s * 1.25, 1); // 沿行進方向略長，像鞋底擦痕
      mesh.visible = true;
      it.life = 0;
      it.maxLife = RING_LIFE;
      it.grow = s;
      it.peak = pal.ringOpacity * (isLocal ? 1 : 0.7);
      it.mat.color.setHex(pal.ring);
      it.mat.blending = pal.wet ? THREE.AdditiveBlending : THREE.NormalBlending;
      it.mat.opacity = it.peak;
      it.mat.needsUpdate = false;
    }

    // 2. 往後揚起的塵霧／水霧
    const puffs = isLocal ? 6 : 2;
    const spd = Math.max(0, speed || 0);
    const backSpeed = 1.3 + Math.min(2.2, spd * 0.12) + (isBoost ? 0.8 : 0);
    for (let i = 0; i < puffs; i++) {
      const it = this._nextDust();
      const fan = ((i / Math.max(1, puffs - 1)) - 0.5) * 2 * 0.42 + (Math.random() - 0.5) * 0.12 + side * 0.18;
      const ca = Math.cos(fan), sa = Math.sin(fan);
      // 往後 = -forward，扇形角 fan 繞地面法線旋轉；side 讓整體略偏向蹬地腳外側
      const dx = -c.fx * ca + c.rx * sa;
      const dy = -c.fy * ca + c.ry * sa;
      const dz = -c.fz * ca + c.rz * sa;
      const vmag = backSpeed * (0.8 + Math.random() * 0.4);
      it.px = c.x - c.fx * 0.04 + c.rx * side * 0.02;
      it.py = c.y + 0.10;
      it.pz = c.z - c.fz * 0.04 + c.rz * side * 0.02;
      it.vx = dx * vmag;
      it.vy = dy * vmag + 0.35 + Math.random() * 0.35 + (pal.wet ? 0.25 : 0);
      it.vz = dz * vmag;
      it.floorY = c.y;
      it.life = 0;
      it.maxLife = (isLocal ? 0.42 : 0.34) + Math.random() * 0.16;
      it.size0 = (isLocal ? 0.24 : 0.16) * (0.85 + Math.random() * 0.3);
      it.size1 = it.size0 * (pal.wet ? 2.4 : 2.2) * k;
      it.peak = pal.dustOpacity * (isLocal ? 1 : 0.65) * (isBoost ? 1.15 : 1);
      it.roll = Math.random() * Math.PI * 2;
      it.drag = pal.wet ? 2.6 : 3.4;
      it.mat.color.setHex(pal.dust);
      const wantAdd = pal.additive;
      if ((it.mat.blending === THREE.AdditiveBlending) !== wantAdd) {
        it.mat.blending = wantAdd ? THREE.AdditiveBlending : THREE.NormalBlending;
        it.mat.needsUpdate = true;
      }
      it.mat.opacity = it.peak * 0.6;
      it.mesh.position.set(it.px, it.py, it.pz);
      it.mesh.visible = true;
    }

    // 3. 高速鞋底摩擦火星
    if (spd > SPARK_SPEED || isBoost) {
      const n = isLocal ? 5 : 2;
      const boostK = isBoost ? 1.25 : 1;
      for (let i = 0; i < n; i++) {
        const it = this._nextSpark();
        const fan = (Math.random() - 0.5) * 0.6 + side * 0.08;
        const ca = Math.cos(fan), sa = Math.sin(fan);
        const dx = -c.fx * ca + c.rx * sa;
        const dy = -c.fy * ca + c.ry * sa;
        const dz = -c.fz * ca + c.rz * sa;
        const vmag = (3.2 + Math.random() * 2.2 + Math.min(3, spd * 0.12)) * boostK;
        it.px = c.x - c.fx * 0.06;
        it.py = c.y + 0.03;
        it.pz = c.z - c.fz * 0.06;
        it.vx = dx * vmag;
        it.vy = dy * vmag + 0.9 + Math.random() * 0.9;
        it.vz = dz * vmag;
        it.floorY = c.y;
        it.life = 0;
        it.maxLife = 0.22 + Math.random() * 0.12;
        it.len = (isLocal ? 0.38 : 0.22) * (0.85 + Math.random() * 0.45) * boostK;
        it.mat.color.setHex(i % 2 === 0 ? 0xffe066 : 0xff6b1a);
        it.baseOpacity = isLocal ? 1 : 0.75;
        it.mat.opacity = it.baseOpacity;
        it.mesh.position.set(it.px, it.py, it.pz);
        it.mesh.visible = true;
      }
    }
  }

  update(dt, camera) {
    const d = Math.max(0, Math.min(dt, 0.1));
    const camQ = camera ? camera.quaternion : null;

    // 衝擊圈
    let ar = 0;
    for (let i = 0; i < RING_POOL; i++) {
      const it = this.rings[i];
      if (!it.mesh.visible) continue;
      it.life += d;
      const u = it.life / it.maxLife;
      if (u >= 1) { it.mesh.visible = false; it.mat.opacity = 0; continue; }
      const e = 1 - Math.pow(1 - u, 3); // ease-out：一開始快速張開
      const r = (RING_R0 + (RING_R1 - RING_R0) * e) * it.grow;
      it.mesh.scale.set(r, r * 1.25, 1);
      it.mat.opacity = it.peak * (u < 0.15 ? 0.55 + 0.45 * (u / 0.15) : Math.pow(1 - (u - 0.15) / 0.85, 1.3));
      ar++;
    }
    this.activeRings = ar;

    // 塵霧
    let ad = 0;
    for (let i = 0; i < DUST_POOL; i++) {
      const it = this.dust[i];
      if (!it.mesh.visible) continue;
      it.life += d;
      const u = it.life / it.maxLife;
      if (u >= 1) { it.mesh.visible = false; it.mat.opacity = 0; continue; }
      const damp = Math.exp(-it.drag * d);
      it.vx *= damp; it.vz *= damp; it.vy *= Math.exp(-2.2 * d);
      it.px += it.vx * d; it.py += it.vy * d; it.pz += it.vz * d;
      if (it.py < it.floorY + 0.04) it.py = it.floorY + 0.04;
      const mesh = it.mesh;
      mesh.position.set(it.px, it.py, it.pz);
      if (camQ) mesh.quaternion.copy(camQ);
      const s = it.size0 + (it.size1 - it.size0) * (1 - Math.pow(1 - u, 2));
      mesh.scale.set(s, s, 1);
      mesh.rotateZ(it.roll);
      const fadeIn = u < 0.12 ? u / 0.12 : 1;
      it.mat.opacity = it.peak * fadeIn * Math.pow(1 - u, 1.4);
      ad++;
    }
    this.activeDust = ad;

    // 火星
    let asp = 0;
    for (let i = 0; i < SPARK_POOL; i++) {
      const it = this.sparks[i];
      if (!it.mesh.visible) continue;
      it.life += d;
      const u = it.life / it.maxLife;
      if (u >= 1) { it.mesh.visible = false; it.mat.opacity = 0; continue; }
      it.vy -= 9.0 * d;
      const damp = Math.exp(-1.6 * d);
      it.vx *= damp; it.vz *= damp;
      it.px += it.vx * d; it.py += it.vy * d; it.pz += it.vz * d;
      if (it.py < it.floorY + 0.015) { it.py = it.floorY + 0.015; if (it.vy < 0) it.vy *= -0.3; }
      const mesh = it.mesh;
      mesh.position.set(it.px, it.py, it.pz);
      if (camQ) mesh.quaternion.copy(camQ);
      // 讓火星長軸大致沿著速度方向（在畫面上看起來像往後迸出的線條）
      mesh.scale.set(0.065 * (1 - u * 0.45), it.len * (1 - u * 0.45), 1);
      it.mat.opacity = it.baseOpacity * (1 - u);
      asp++;
    }
    this.activeSparks = asp;
  }

  clear() {
    for (let i = 0; i < RING_POOL; i++) { this.rings[i].mesh.visible = false; this.rings[i].mat.opacity = 0; }
    for (let i = 0; i < DUST_POOL; i++) { this.dust[i].mesh.visible = false; this.dust[i].mat.opacity = 0; }
    for (let i = 0; i < SPARK_POOL; i++) { this.sparks[i].mesh.visible = false; this.sparks[i].mat.opacity = 0; }
    this.activeRings = this.activeDust = this.activeSparks = 0;
  }

  dispose() {
    this.clear();
    if (this.group.parent) this.group.parent.remove(this.group);
    for (const arr of [this.rings, this.dust, this.sparks]) for (const it of arr) it.mat.dispose();
    this.ringGeo.dispose();
    this.quadGeo.dispose();
    this.ringTex.dispose();
    this.puffTex.dispose();
    this.sparkTex.dispose();
  }
}
