import * as THREE from 'three';

// 尾流氣流線（Slipstream）。
// 是否在尾流中由模擬決定（world.js 的 slipDraft / slipBoost），這裡只負責顯示，並沿用同樣的距離範圍找前方目標：
//   另一位選手在本地選手前方 2.2–14.0 m（沿行進方向）、橫向偏移 < 1.4 m，且本地速度 > 8.5 m/s。
// 跟車時 draftIntensity 平滑 0 → 1，椅子左右兩側各 3 條白青色半透明氣流線由前往後高速流過，越貼近越明顯。
// 超車風壓：draftIntensity > 0.45 時，若本地選手與目標並排／超越，或橫向拉開，觸發 0.35 秒往兩側外擴的速度線。

const RIBBONS = 6;       // 左右各 3
const SEG = 12;          // 每條氣流線的分段數
const STREAK_POOL = 24;
const BURST_TIME = 0.35;
const MIN_AHEAD = 2.2;
const MAX_AHEAD = 14.0;
const MAX_LAT = 1.4;
const MIN_SPEED = 8.5;

function streakTexture() {
  const W = 16, H = 128;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  const img = g.createImageData(W, H);
  const d = img.data;
  for (let y = 0; y < H; y++) {
    const t = (y + 0.5) / H; // 0..1 沿長度
    // 兩端收尖，中段有流動的亮段
    const taper = Math.pow(Math.sin(Math.PI * t), 0.8);
    const flow = 0.55 + 0.45 * Math.pow(Math.sin(t * Math.PI * 3), 2);
    for (let x = 0; x < W; x++) {
      const nx = (x + 0.5) / W * 2 - 1;
      const across = Math.exp(-Math.pow(nx / 0.45, 2));
      const a = Math.min(1, taper * flow * across);
      const i = (y * W + x) * 4;
      d[i] = 255; d[i + 1] = 255; d[i + 2] = 255; d[i + 3] = Math.round(a * 255);
    }
  }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function burstTexture() {
  const W = 16, H = 64;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  const img = g.createImageData(W, H);
  const d = img.data;
  for (let y = 0; y < H; y++) {
    const ny = (y + 0.5) / H;
    const along = Math.pow(Math.sin(Math.PI * ny), 1.2);
    for (let x = 0; x < W; x++) {
      const nx = (x + 0.5) / W * 2 - 1;
      const across = Math.exp(-Math.pow(nx / 0.35, 2));
      const i = (y * W + x) * 4;
      d[i] = 255; d[i + 1] = 255; d[i + 2] = 255; d[i + 3] = Math.round(Math.min(1, along * across) * 255);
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

export class SlipstreamFx {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.frustumCulled = false;
    scene.add(this.group);

    this.streakTex = streakTexture();
    this.burstTex = burstTexture();

    // 氣流線：每條是一條固定頂點數的帶狀網格，每幀只改寫頂點位置
    this.ribbons = [];
    for (let i = 0; i < RIBBONS; i++) {
      const side = i < RIBBONS / 2 ? -1 : 1;
      const lane = i % (RIBBONS / 2);
      const geo = new THREE.BufferGeometry();
      const pos = new THREE.BufferAttribute(new Float32Array((SEG + 1) * 2 * 3), 3);
      pos.setUsage(THREE.DynamicDrawUsage);
      const uv = new Float32Array((SEG + 1) * 2 * 2);
      const idx = [];
      for (let s = 0; s <= SEG; s++) {
        const t = s / SEG;
        uv[(s * 2) * 2] = 0; uv[(s * 2) * 2 + 1] = t;
        uv[(s * 2 + 1) * 2] = 1; uv[(s * 2 + 1) * 2 + 1] = t;
        if (s < SEG) {
          const a = s * 2, b = s * 2 + 1, c = (s + 1) * 2, e = (s + 1) * 2 + 1;
          idx.push(a, b, c, b, e, c);
        }
      }
      geo.setAttribute('position', pos);
      geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      geo.setIndex(idx);
      const mat = new THREE.MeshBasicMaterial({
        map: this.streakTex, color: lane === 1 ? 0xffffff : 0xbff4ff,
        transparent: true, opacity: 0, depthWrite: false,
        blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 5;
      this.group.add(mesh);
      this.ribbons.push({ mesh, mat, geo, pos, side, lane, phase: lane * 0.37 + (side > 0 ? 0.15 : 0) });
    }

    // 超車風壓：往兩側外擴的短速度線
    this.quadGeo = new THREE.PlaneGeometry(1, 1);
    this.streaks = [];
    this.streakCursor = 0;
    for (let i = 0; i < STREAK_POOL; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: this.burstTex, color: 0xdffaff, transparent: true, opacity: 0, depthWrite: false,
        blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(this.quadGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 5;
      this.group.add(mesh);
      this.streaks.push({
        mesh, mat, life: 0, maxLife: BURST_TIME,
        px: 0, py: 0, pz: 0, vx: 0, vy: 0, vz: 0, len: 1.2,
      });
    }

    this.intensity = 0;
    this.targetIdx = -1;
    this.prevTargetIdx = -1;
    this.prevIntensity = 0;
    this.flow = 0;
    this.burstCd = 0;
    this.lx = 0; this.lz = 0; this.init = false;
  }

  _nextStreak() { const it = this.streaks[this.streakCursor]; this.streakCursor = (this.streakCursor + 1) % STREAK_POOL; return it; }

  // views / states：renderer 的選手與渲染位置；localIdx：本地選手
  update(dt, views, states, localIdx, track, camera, enabled) {
    const d = Math.min(0.05, Math.max(0, dt || 0));
    this.burstCd = Math.max(0, this.burstCd - d);
    const lv = views[localIdx];
    const ls = states[localIdx];
    let want = 0;
    let target = -1;

    if (lv && ls) {
      if (this.init && Math.hypot(ls.x - this.lx, ls.z - this.lz) > 5) this.resetTracking();
      this.lx = ls.x; this.lz = ls.z; this.init = true;
    }

    if (enabled && lv && ls) {
      const r = lv.r;
      const h = ls.h;
      const fx = Math.sin(h), fz = Math.cos(h);
      const rx = Math.cos(h), rz = -Math.sin(h);
      const speed = Math.hypot(r.vx || 0, r.vz || 0);
      // 與模擬的尾流狀態對齊：slipDraft > 0 表示模擬判定目前跟在別人後方
      if ((r.slipDraft || 0) > 0 && !r.finished) {
        want = r.slipDraft;
        // 只為了超車風壓記住前方目標
        let bestAlong = Infinity;
        for (let i = 0; i < views.length; i++) {
          if (i === localIdx) continue;
          const os = states[i];
          if (!os) continue;
          const dx = os.x - ls.x, dz = os.z - ls.z;
          const along = dx * fx + dz * fz;
          if (along < MIN_AHEAD || along > MAX_AHEAD || along >= bestAlong) continue;
          const lat = Math.abs(dx * rx + dz * rz);
          if (lat >= MAX_LAT) continue;
          bestAlong = along;
          target = i;
        }
        // 尾流加速生效後氣流線更明顯
        if (r.slipBoost) want = Math.min(1, want + 0.25);
      }

      // 超車判定：上一幀有鎖定目標且強度足夠，這一幀不再跟在它後面，但它仍在附近且已並排／在後方或橫向拉開
      const prev = this.prevTargetIdx;
      if (prev >= 0 && prev !== target && this.prevIntensity > 0.45 && this.burstCd <= 0 && states[prev]) {
        const os = states[prev];
        const dx = os.x - ls.x, dz = os.z - ls.z;
        const along = dx * fx + dz * fz;
        const lat = Math.abs(dx * rx + dz * rz);
        const dist = Math.hypot(dx, dz);
        if (dist < MAX_AHEAD + 2 && along < MIN_AHEAD + 0.6 && (along < MIN_AHEAD || lat >= MAX_LAT)) {
          this.burst(ls, lv, track, speed);
          this.burstCd = 0.8;
        }
      }
    }

    // 平滑強度
    const rate = want > this.intensity ? 5.0 : 3.2;
    this.intensity += (want - this.intensity) * (1 - Math.exp(-rate * d));
    if (this.intensity < 0.01 && want === 0) this.intensity = 0;
    // 仍鎖定目標時記住它；失去目標的那一幀已在上面判定過超車，之後清掉避免重複觸發
    this.prevTargetIdx = target;
    this.targetIdx = target;

    this.flow = (this.flow + d * 2.2) % 1;
    this.streakTex.offset.y = -this.flow; // 貼圖亮段由前往後流動
    this.layoutRibbons(lv, ls, track, camera);
    this.updateStreaks(d, camera);
  }

  resetTracking() {
    this.intensity = 0;
    this.prevIntensity = 0;
    this.targetIdx = -1;
    this.prevTargetIdx = -1;
  }

  layoutRibbons(lv, ls, track, camera) {
    const inten = this.intensity;
    if (!lv || !ls || inten <= 0.01) {
      for (let i = 0; i < RIBBONS; i++) { this.ribbons[i].mesh.visible = false; this.ribbons[i].mat.opacity = 0; }
      this.prevIntensity = inten;
      return;
    }
    this.prevIntensity = inten;
    const h = ls.h;
    const fx = Math.sin(h), fz = Math.cos(h);
    const rx = Math.cos(h), rz = -Math.sin(h);
    const hint = (lv.elevHint !== undefined && lv.elevHint >= 0) ? lv.elevHint : -1;
    const gy = groundY(track, ls.x, ls.z, hint);
    const camQ = camera ? camera.quaternion : null;
    // 帶狀面朝向鏡頭：寬度方向 = 線方向 × 視線
    let cx = 0, cy = 1, cz = 0;
    if (camera) { cx = camera.position.x; cy = camera.position.y; cz = camera.position.z; }

    for (let i = 0; i < RIBBONS; i++) {
      const rb = this.ribbons[i];
      const side = rb.side;
      const lane = rb.lane;
      const baseLat = 0.5 + lane * 0.17;
      const baseY = 0.32 + lane * 0.26;
      const front = 1.7 + lane * 0.15;
      const back = 2.1 + lane * 0.2;
      const arr = rb.pos.array;
      // 每條線各自沿長度流動的相位，讓線段看起來往後跑
      const scroll = (this.flow * (1.0 + lane * 0.25) + rb.phase) % 1;
      let px0 = 0, py0 = 0, pz0 = 0;
      for (let s = 0; s <= SEG; s++) {
        const t = s / SEG; // 0 前 → 1 後
        const along = front - (front + back) * t;
        // 微彎：中段往外鼓、尾端略往內收
        const bow = Math.sin(Math.PI * t) * 0.16 - t * t * 0.05;
        const lat = side * (baseLat + bow);
        const y = gy + baseY + Math.sin(t * Math.PI * 1.2 + rb.phase * 6) * 0.05;
        const x = ls.x + fx * along + rx * lat;
        const z = ls.z + fz * along + rz * lat;
        // 切線近似為 −forward
        let wx = -fx, wy = 0, wz = -fz;
        // 視線
        let vx = cx - x, vy = cy - y, vz = cz - z;
        // width = tangent × view
        let ax = wy * vz - wz * vy;
        let ay = wz * vx - wx * vz;
        let az = wx * vy - wy * vx;
        const al = Math.hypot(ax, ay, az) || 1;
        ax /= al; ay /= al; az /= al;
        const tt = (t + scroll) % 1;
        const taper = 0.35 + 0.65 * Math.sin(Math.PI * tt);
        const hw = (0.028 + 0.03 * inten) * taper * (lane === 1 ? 1.25 : 1);
        const o = s * 6;
        arr[o] = x - ax * hw; arr[o + 1] = y - ay * hw; arr[o + 2] = z - az * hw;
        arr[o + 3] = x + ax * hw; arr[o + 4] = y + ay * hw; arr[o + 5] = z + az * hw;
        px0 = x; py0 = y; pz0 = z;
      }
      void px0; void py0; void pz0;
      rb.pos.needsUpdate = true;
      rb.mesh.visible = true;
      rb.mat.opacity = Math.min(0.9, inten * (lane === 1 ? 0.85 : 0.65));
    }
  }

  burst(ls, lv, track, speed) {
    const h = ls.h;
    const fx = Math.sin(h), fz = Math.cos(h);
    const rx = Math.cos(h), rz = -Math.sin(h);
    const hint = (lv.elevHint !== undefined && lv.elevHint >= 0) ? lv.elevHint : -1;
    const gy = groundY(track, ls.x, ls.z, hint);
    for (let s = -1; s <= 1; s += 2) {
      for (let i = 0; i < 5; i++) {
        const it = this._nextStreak();
        const along = 1.2 - i * 0.55;
        const lat = s * (0.55 + (i % 3) * 0.12);
        it.px = ls.x + fx * along + rx * lat;
        it.py = gy + 0.3 + (i % 3) * 0.25;
        it.pz = ls.z + fz * along + rz * lat;
        const outward = 2.2 + (i % 2) * 0.8;
        const back = 3.0 + Math.min(4, speed * 0.15);
        it.vx = rx * s * outward - fx * back;
        it.vz = rz * s * outward - fz * back;
        it.vy = 0.1;
        it.life = -i * 0.025;
        it.maxLife = BURST_TIME;
        it.len = 1.1 + (i % 3) * 0.35;
        it.mesh.visible = true;
        it.mat.opacity = 0;
      }
    }
  }

  updateStreaks(d, camera) {
    const camQ = camera ? camera.quaternion : null;
    for (let i = 0; i < STREAK_POOL; i++) {
      const it = this.streaks[i];
      if (!it.mesh.visible) continue;
      it.life += d;
      if (it.life < 0) { it.mat.opacity = 0; continue; }
      const u = it.life / it.maxLife;
      if (u >= 1) { it.mesh.visible = false; it.mat.opacity = 0; continue; }
      it.px += it.vx * d; it.py += it.vy * d; it.pz += it.vz * d;
      const mesh = it.mesh;
      mesh.position.set(it.px, it.py, it.pz);
      if (camQ) mesh.quaternion.copy(camQ);
      mesh.scale.set(0.07, it.len * (1 + u * 0.6), 1);
      const fadeIn = u < 0.15 ? u / 0.15 : 1;
      it.mat.opacity = 0.9 * fadeIn * (1 - u);
    }
  }

  clear() {
    this.resetTracking();
    this.init = false;
    this.burstCd = 0;
    for (let i = 0; i < RIBBONS; i++) { this.ribbons[i].mesh.visible = false; this.ribbons[i].mat.opacity = 0; }
    for (let i = 0; i < STREAK_POOL; i++) { this.streaks[i].mesh.visible = false; this.streaks[i].mat.opacity = 0; }
  }

  dispose() {
    this.clear();
    if (this.group.parent) this.group.parent.remove(this.group);
    for (const rb of this.ribbons) { rb.geo.dispose(); rb.mat.dispose(); }
    for (const it of this.streaks) it.mat.dispose();
    this.quadGeo.dispose();
    this.streakTex.dispose();
    this.burstTex.dispose();
  }
}
