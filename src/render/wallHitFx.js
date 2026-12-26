import * as THREE from 'three';

// 擦牆火星＋撞牆噴影印紙（純視覺，不影響模擬）。
// 偵測來源（只讀 r 的狀態，不依賴 world.events，連線對手也能正確觸發）：
//   - r.hitWall：模擬在撞牆法向速度 > 1.5 m/s 時寫入該速度，之後以 exp(-6t) 衰減。
//     本幀 hitWall 比上一幀「變大」＝剛發生一次新的撞擊；>= 2.2 視為重撞（與模擬 hardHit 門檻一致）。
//   - 貼牆：|r.trackLateral| 接近護欄內側（halfWidth + 0.9 − radius·0.3）且速度夠快＝輕擦牆，持續往後噴火星。
//   1. 輕擦牆：從椅子靠牆那一側往後噴出金橘色加法火星，受重力落下並在地面彈跳（0.25–0.38 秒）。
//   2. 重撞：一次噴出 6–9 張翻飛的影印紙與便利貼（白色 A4 印字／表格線、黃色與粉紅色便利貼），
//      加上一波亮火星；每位選手有 0.45 秒冷卻避免連發。

const SPARK_POOL = 140;
const PAPER_POOL = 48;
const PAPER_COOLDOWN = 0.45;
const HARD_HIT = 2.2;
const SCRAPE_SPEED = 4.0;

function makeCanvas(w, h) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  return cv;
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

// 白色 A4 影印紙：淡淡的標題、內文線條與右上角小長條圖
function paperTexture() {
  const W = 96, H = 128;
  const cv = makeCanvas(W, H);
  const g = cv.getContext('2d');
  g.fillStyle = '#fbfbf8';
  g.fillRect(0, 0, W, H);
  g.strokeStyle = 'rgba(120,125,135,0.55)';
  g.lineWidth = 2;
  g.strokeRect(1, 1, W - 2, H - 2);
  g.fillStyle = '#3b4250';
  g.fillRect(12, 12, 46, 6);
  g.fillStyle = 'rgba(90,98,112,0.75)';
  for (let i = 0; i < 7; i++) {
    const y = 28 + i * 8;
    const w = i === 6 ? 40 : 72 - ((i * 13) % 18);
    g.fillRect(12, y, w, 3);
  }
  // 小長條圖
  g.fillStyle = '#4f8fd6';
  g.fillRect(14, 104, 8, 12);
  g.fillStyle = '#e07a4a';
  g.fillRect(26, 98, 8, 18);
  g.fillStyle = '#5fb37a';
  g.fillRect(38, 92, 8, 24);
  g.strokeStyle = 'rgba(60,66,78,0.7)';
  g.lineWidth = 1.5;
  g.beginPath(); g.moveTo(12, 117); g.lineTo(52, 117); g.stroke();
  // 表格
  g.strokeStyle = 'rgba(80,88,100,0.6)';
  for (let r = 0; r < 3; r++) g.strokeRect(58, 92 + r * 8, 26, 8);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function stickyTexture(color, line) {
  const S = 64;
  const cv = makeCanvas(S, S);
  const g = cv.getContext('2d');
  g.fillStyle = color;
  g.fillRect(0, 0, S, S);
  g.fillStyle = 'rgba(255,255,255,0.35)';
  g.fillRect(0, 0, S, 8);
  g.strokeStyle = line;
  g.lineWidth = 3;
  g.lineCap = 'round';
  for (let i = 0; i < 3; i++) {
    const y = 22 + i * 12;
    g.beginPath(); g.moveTo(10, y); g.lineTo(i === 2 ? 36 : 52, y + (i - 1)); g.stroke();
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function groundY(track, x, z, hint) {
  if (!track || !track.hasElevation) return 0;
  const n = track.nearest(x, z, hint);
  return track.heightAtS(n.s);
}

const SPARK_COLORS = [0xffe066, 0xff7a1a, 0xfff1b0, 0xffb347];

export class WallHitFx {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.frustumCulled = false;
    scene.add(this.group);

    this.sparkTex = sparkTexture();
    this.paperTex = paperTexture();
    this.yellowTex = stickyTexture('#ffe45c', 'rgba(120,95,20,0.7)');
    this.pinkTex = stickyTexture('#ff9ecb', 'rgba(130,40,80,0.7)');
    this.quadGeo = new THREE.PlaneGeometry(1, 1);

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
        px: 0, py: 0, pz: 0, vx: 0, vy: 0, vz: 0, floorY: 0, len: 0.22,
      });
    }

    this.papers = [];
    this.paperCursor = 0;
    for (let i = 0; i < PAPER_POOL; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: this.paperTex, transparent: true, opacity: 0, side: THREE.DoubleSide,
        depthWrite: true, alphaTest: 0.05,
      });
      const mesh = new THREE.Mesh(this.quadGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 3;
      this.group.add(mesh);
      this.papers.push({
        mesh, mat, life: 0, maxLife: 1.6,
        px: 0, py: 0, pz: 0, vx: 0, vy: 0, vz: 0, floorY: 0,
        rx: 0, ry: 0, rz: 0, sx: 0, sy: 0, sz: 0, phase: 0, freq: 8, settled: false,
      });
    }
  }

  _nextSpark() { const it = this.sparks[this.sparkCursor]; this.sparkCursor = (this.sparkCursor + 1) % SPARK_POOL; return it; }
  _nextPaper() { const it = this.papers[this.paperCursor]; this.paperCursor = (this.paperCursor + 1) % PAPER_POOL; return it; }

  static state(v) {
    if (!v.wallFxState) v.wallFxState = { prevHit: 0, cd: 0, sparkAcc: 0, lx: 0, lz: 0, init: false };
    return v.wallFxState;
  }

  track(v, r, st, dt, track, isLocal, enabled) {
    const s = WallHitFx.state(v);
    s.cd = Math.max(0, s.cd - dt);
    const hit = r.hitWall || 0;
    const jump = Math.hypot(st.x - s.lx, st.z - s.lz) > 4;
    s.lx = st.x; s.lz = st.z;
    if (!s.init || jump) { s.init = true; s.prevHit = hit; return; }

    const h = st.h;
    const fx = Math.sin(h), fz = Math.cos(h);
    const rx = Math.cos(h), rz = -Math.sin(h);
    const speed = Math.hypot(r.vx || 0, r.vz || 0);
    const lat = r.trackLateral || 0;
    // 正 lateral 在賽道法線側：法線 = (−tz, tx) = −right，所以正 lateral 是行進方向的左側。
    const wallSide = lat >= 0 ? -1 : 1; // 以行進方向右手側為正
    const halfWidth = track && track.halfWidth ? track.halfWidth : 4;
    const radius = (r.stats && r.stats.radius) || 0.42;
    const limit = halfWidth + 0.9 - radius * 0.3;
    const nearWall = Math.abs(lat) >= limit - 0.1;
    const hint = (v.elevHint !== undefined && v.elevHint >= 0) ? v.elevHint : -1;
    const k = isLocal ? 1 : 0.6;

    // 接觸點：椅子靠牆側
    const cx = st.x + rx * wallSide * 0.36 - fx * 0.05;
    const cz = st.z + rz * wallSide * 0.36 - fz * 0.05;
    const gy = groundY(track, cx, cz, hint);

    const newHit = hit > s.prevHit + 0.05 && hit > 1.5;
    s.prevHit = hit;

    if (enabled && newHit && hit >= HARD_HIT) {
      if (s.cd <= 0) {
        s.cd = PAPER_COOLDOWN;
        this.paperBurst(cx, gy, cz, fx, fz, rx, rz, wallSide, speed, isLocal);
      }
      const n = isLocal ? 14 : 8;
      for (let i = 0; i < n; i++) this.emitSpark(cx, gy + 0.25, cz, fx, fz, rx, rz, wallSide, speed, k, true);
      s.sparkAcc = 0;
    } else if (enabled && newHit) {
      const n = isLocal ? 8 : 4;
      for (let i = 0; i < n; i++) this.emitSpark(cx, gy + 0.18, cz, fx, fz, rx, rz, wallSide, speed, k, true);
    }

    // 輕擦牆：貼著護欄且有速度時持續噴火星
    if (enabled && nearWall && speed > SCRAPE_SPEED && !r.finished) {
      s.sparkAcc += dt * (isLocal ? 42 : 20) * Math.min(1.4, 0.6 + speed / 16);
      while (s.sparkAcc >= 1) {
        s.sparkAcc -= 1;
        this.emitSpark(cx, gy + 0.14 + Math.random() * 0.12, cz, fx, fz, rx, rz, wallSide, speed, k, false);
      }
    } else {
      s.sparkAcc = Math.min(s.sparkAcc, 0.5);
    }
  }

  emitSpark(x, y, z, fx, fz, rx, rz, wallSide, speed, k, burst) {
    const it = this._nextSpark();
    it.px = x + (Math.random() - 0.5) * 0.06;
    it.py = y;
    it.pz = z + (Math.random() - 0.5) * 0.06;
    const back = 1.5 + Math.random() * 2.2 + Math.min(4, speed * 0.18);
    // 從牆面往賽道內側彈開
    const inward = (burst ? 0.8 : 0.3) + Math.random() * (burst ? 2.2 : 1.0);
    it.vx = -fx * back - rx * wallSide * inward + (Math.random() - 0.5) * 0.5;
    it.vz = -fz * back - rz * wallSide * inward + (Math.random() - 0.5) * 0.5;
    it.vy = (burst ? 1.4 : 0.6) + Math.random() * (burst ? 2.6 : 1.4);
    it.floorY = y - 0.2;
    it.life = 0;
    it.maxLife = 0.25 + Math.random() * 0.13;
    it.len = (burst ? 0.3 : 0.22) * (0.85 + 0.15 * k);
    it.mat.color.setHex(SPARK_COLORS[(Math.random() * SPARK_COLORS.length) | 0]);
    it.baseOpacity = 0.75 + 0.25 * k;
    it.mat.opacity = it.baseOpacity;
    it.mesh.visible = true;
  }

  paperBurst(x, gy, z, fx, fz, rx, rz, wallSide, speed, isLocal) {
    const n = isLocal ? 6 + ((Math.random() * 4) | 0) : 4 + ((Math.random() * 3) | 0);
    for (let i = 0; i < n; i++) {
      const it = this._nextPaper();
      const roll = Math.random();
      const sticky = roll > 0.55;
      const tex = !sticky ? this.paperTex : (roll > 0.78 ? this.pinkTex : this.yellowTex);
      if (it.mat.map !== tex) it.mat.map = tex;
      it.px = x - rx * wallSide * 0.05 + (Math.random() - 0.5) * 0.2;
      it.py = gy + 0.55 + Math.random() * 0.35;
      it.pz = z + (Math.random() - 0.5) * 0.2;
      const back = 0.6 + Math.random() * 1.6 + Math.min(2.5, speed * 0.08);
      const inward = 0.6 + Math.random() * 1.8;
      it.vx = -fx * back - rx * wallSide * inward + (Math.random() - 0.5) * 0.8;
      it.vz = -fz * back - rz * wallSide * inward + (Math.random() - 0.5) * 0.8;
      it.vy = 1.8 + Math.random() * 1.8;
      it.floorY = gy;
      it.life = 0;
      it.maxLife = 1.4 + Math.random() * 0.6;
      it.rx = Math.random() * Math.PI; it.ry = Math.random() * Math.PI; it.rz = Math.random() * Math.PI;
      it.sx = (Math.random() - 0.5) * 12; it.sy = (Math.random() - 0.5) * 10; it.sz = (Math.random() - 0.5) * 12;
      it.phase = Math.random() * Math.PI * 2;
      it.freq = 7 + Math.random() * 5;
      it.settled = false;
      if (sticky) it.mesh.scale.set(0.13, 0.13, 1);
      else it.mesh.scale.set(0.21, 0.29, 1);
      it.mesh.position.set(it.px, it.py, it.pz);
      it.mat.opacity = 1;
      it.mesh.visible = true;
    }
  }

  update(dt, camera) {
    const d = Math.min(0.05, Math.max(0, dt || 0));
    const camQ = camera ? camera.quaternion : null;

    for (let i = 0; i < SPARK_POOL; i++) {
      const it = this.sparks[i];
      if (!it.mesh.visible) continue;
      it.life += d;
      const u = it.life / it.maxLife;
      if (u >= 1) { it.mesh.visible = false; it.mat.opacity = 0; continue; }
      it.vy -= 9.5 * d;
      const damp = Math.exp(-1.2 * d);
      it.vx *= damp; it.vz *= damp;
      it.px += it.vx * d; it.py += it.vy * d; it.pz += it.vz * d;
      if (it.py < it.floorY + 0.015) { it.py = it.floorY + 0.015; if (it.vy < 0) it.vy *= -0.4; }
      const mesh = it.mesh;
      mesh.position.set(it.px, it.py, it.pz);
      if (camQ) mesh.quaternion.copy(camQ);
      const f = 1 - u * 0.4;
      mesh.scale.set(0.05 * f, it.len * f, 1);
      it.mat.opacity = it.baseOpacity * (1 - u * u);
    }

    for (let i = 0; i < PAPER_POOL; i++) {
      const it = this.papers[i];
      if (!it.mesh.visible) continue;
      it.life += d;
      const u = it.life / it.maxLife;
      if (u >= 1) { it.mesh.visible = false; it.mat.opacity = 0; continue; }
      if (!it.settled) {
        // 空氣阻力＋輕重力，像紙一樣慢慢飄落
        const damp = Math.exp(-1.8 * d);
        it.vx *= damp; it.vz *= damp;
        it.vy -= 3.2 * d;
        it.vy *= Math.exp(-1.2 * d);
        const flut = Math.sin(it.phase + it.life * it.freq);
        it.px += (it.vx + flut * 0.35 * Math.cos(it.phase)) * d;
        it.pz += (it.vz + flut * 0.35 * Math.sin(it.phase)) * d;
        it.py += (it.vy + flut * 0.25) * d;
        it.rx += it.sx * d; it.ry += it.sy * d; it.rz += it.sz * d;
        if (it.py <= it.floorY + 0.012) {
          it.py = it.floorY + 0.012;
          it.settled = true;
          it.rx = -Math.PI / 2; it.rz = 0;
        }
      }
      const mesh = it.mesh;
      mesh.position.set(it.px, it.py, it.pz);
      mesh.rotation.set(it.rx, it.ry, it.rz);
      it.mat.opacity = u > 0.75 ? 1 - (u - 0.75) / 0.25 : 1;
    }
  }

  clear() {
    for (let i = 0; i < SPARK_POOL; i++) { this.sparks[i].mesh.visible = false; this.sparks[i].mat.opacity = 0; }
    for (let i = 0; i < PAPER_POOL; i++) { this.papers[i].mesh.visible = false; this.papers[i].mat.opacity = 0; }
  }

  dispose() {
    this.clear();
    if (this.group.parent) this.group.parent.remove(this.group);
    for (const arr of [this.sparks, this.papers]) for (const it of arr) it.mat.dispose();
    this.quadGeo.dispose();
    this.sparkTex.dispose();
    this.paperTex.dispose();
    this.yellowTex.dispose();
    this.pinkTex.dispose();
  }
}
