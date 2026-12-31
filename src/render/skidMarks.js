import * as THREE from 'three';

// 甩尾胎痕：漂移中的椅子，每個滾輪在路面留下一條深色痕跡，保留到這場比賽結束（離開或開始新比賽時清除）。
// 全部胎痕放在同一個網格裡，一次繪製。每一小段是獨立的四邊形，所以多台椅子同時漂移時可以交錯追加。
// 容量固定；滿了就把既有胎痕每隔一點抽稀一次，騰出空間繼續記錄，早期胎痕不會被刪掉，只會稍微變粗略。

const MAX_SEGMENTS = 100000;    // 所有胎痕合計的小段上限（每段 4 頂點、2 三角形）
const STEP = 0.22;              // 取樣間距（公尺）
const MAX_GAP = 3.0;            // 單幀位移超過此值視為瞬移，斷開胎痕
const MARK_WIDTH = 0.065;       // 胎痕寬度（公尺），約等於一個滾輪的寬度
const COLOR = 0x141210;
const OPACITY = 0.68;

// 各椅型滾輪在椅子模型座標中的位置（與 chairModel.js 一致）
function wheelLocals(chairType) {
  if (chairType === 'folding') {
    const out = [];
    for (const s of [-1, 1]) for (const z of [0.21 + 0.02, -0.2 - 0.04]) out.push([s * 0.22, z]);
    return out;
  }
  if (chairType === 'skateboard') return [[-0.17, 0.40], [0.17, 0.40], [-0.17, -0.40], [0.17, -0.40]];
  if (chairType === 'sofa') return [[-0.35, 0.27], [0.35, 0.27], [-0.35, -0.31], [0.35, -0.31]];
  const out = [];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + Math.PI / 5;
    out.push([Math.sin(a) * 0.31, Math.cos(a) * 0.31]);
  }
  return out;
}

// 路面本身比高度 0 高一點：辦公室地毯在 0，停車場／頂樓路面在 0.012，山道路面在海拔 +0.014（白邊線 +0.024）
function surfaceOffset(track) {
  if (track.hasElevation) return 0.028;
  if (track.def && track.def.id === 'office') return 0.008;
  return 0.021;
}

function isSkidding(r) {
  const speed = Math.hypot(r.vx, r.vz);
  // AI 沿用舊的漂移判定：按住漂移且速度 > 6
  if (r.isAI) return !!(r.input && r.input.drift) && speed > 6;
  return !!r.driftActive && !!r.driftSide && speed > 1.0;
}

export class SkidMarks {
  constructor(scene) {
    this.scene = scene;
    this.mesh = null;
    this.tracks = [];      // 每個滾輪的一段胎痕：{ pts: [x,y,z,...], n, open }
    this.segCount = 0;
    this.track = null;
    this.lift = 0.02;
    this.stride = 1;
  }

  ensureMesh() {
    if (this.mesh) return;
    const g = new THREE.BufferGeometry();
    const pos = new THREE.BufferAttribute(new Float32Array(MAX_SEGMENTS * 4 * 3), 3);
    pos.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', pos);
    const idx = new Uint32Array(MAX_SEGMENTS * 6);
    for (let i = 0; i < MAX_SEGMENTS; i++) {
      const a = i * 4, o = i * 6;
      idx[o] = a; idx[o + 1] = a + 1; idx[o + 2] = a + 2;
      idx[o + 3] = a + 1; idx[o + 4] = a + 3; idx[o + 5] = a + 2;
    }
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.setDrawRange(0, 0);
    const mat = new THREE.MeshBasicMaterial({
      color: COLOR, transparent: true, opacity: OPACITY, depthWrite: false,
      side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
    });
    const mesh = new THREE.Mesh(g, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 1;
    mesh.name = 'skidMarks';
    this.mesh = mesh;
    this.scene.add(mesh);
  }

  // 新的一場比賽：清掉上一場的胎痕
  reset(track) {
    this.ensureMesh();
    this.track = track;
    this.lift = surfaceOffset(track);
    this.tracks = [];
    this.segCount = 0;
    this.stride = 1;
    this.mesh.geometry.setDrawRange(0, 0);
    this.mesh.visible = true;
  }

  clear() {
    this.tracks = [];
    this.segCount = 0;
    if (this.mesh) this.mesh.geometry.setDrawRange(0, 0);
  }

  groundY(x, z, hintIdx) {
    const t = this.track;
    if (!t || !t.hasElevation) return this.lift;
    const n = t.nearest(x, z, hintIdx >= 0 ? hintIdx : -1);
    return t.heightAtS(n.s) + this.lift;
  }

  /**
   * views：renderer 的 views；states：對應的渲染位置 { x, z, h }（已含內插與多人修正位移）
   * recording：是否記錄新胎痕（比賽進行中）；否則只保留既有胎痕
   */
  update(views, states, recording) {
    if (!this.mesh || !this.track) return;
    views.forEach((v, idx) => {
      const r = v.r;
      const st = states[idx];
      if (!st) return;
      if (!v.skid) v.skid = { locals: wheelLocals(r.custom && r.custom.chairType), wheels: null };
      const sk = v.skid;
      // 直接沿用椅子本幀最新的路面段落索引（v.elevHint），避免山路上下層髮夾彎重疊時全域 2D 搜尋跳到另一層高度
      const hintIdx = (v.elevHint !== undefined && v.elevHint >= 0) ? v.elevHint : (r.trackHint !== undefined ? r.trackHint : -1);
      const on = recording && isSkidding(r);
      if (!on) {
        if (sk.wheels) {
          for (const w of sk.wheels) {
            if (w.tr) {
              // 漂移結束：補上最後位置（同時檢查高度不突變）
              const distEnd = Math.hypot(w.cx - w.lx, w.cz - w.lz);
              if (distEnd > 0.03 && distEnd < MAX_GAP) {
                const wy = this.groundY(w.cx, w.cz, hintIdx);
                if (Math.abs(wy - w.ly) < 0.6) this.addPoint(w, w.cx, wy, w.cz);
              }
              w.tr.open = false;
            }
          }
          sk.wheels = null;
        }
        return;
      }
      const yaw = (r.custom && r.custom.backrestFront === false) ? st.h : st.h + Math.PI;
      const c = Math.cos(yaw), s = Math.sin(yaw);
      if (!sk.wheels) sk.wheels = sk.locals.map(() => ({ tr: null, lx: 0, ly: 0, lz: 0, cx: 0, cz: 0 }));
      sk.locals.forEach(([lx, lz], k) => {
        const wx = st.x + lx * c + lz * s;
        const wz = st.z - lx * s + lz * c;
        const w = sk.wheels[k];
        w.cx = wx; w.cz = wz;
        if (!w.tr) { this.begin(w, wx, this.groundY(wx, wz, hintIdx), wz); return; }
        const d = Math.hypot(wx - w.lx, wz - w.lz);
        if (d > MAX_GAP) {
          w.tr.open = false;
          this.begin(w, wx, this.groundY(wx, wz, hintIdx), wz);
          return;
        }
        if (d >= STEP * this.stride) {
          const wy = this.groundY(wx, wz, hintIdx);
          // 高度突變（例如不同層山道交錯或重生）直接斷開胎痕，避免拉出垂直黑牆
          if (Math.abs(wy - w.ly) > 0.6) {
            w.tr.open = false;
            this.begin(w, wx, wy, wz);
            return;
          }
          this.addPoint(w, wx, wy, wz);
        }
      });
    });
  }

  begin(w, x, y, z) {
    const tr = { pts: [x, y, z], n: 1, open: true };
    this.tracks.push(tr);
    w.tr = tr;
    w.lx = x; w.ly = y; w.lz = z;
  }

  addPoint(w, x, y, z) {
    const tr = w.tr;
    if (this.segCount + 1 > MAX_SEGMENTS) this.decimate();
    if (this.segCount + 1 > MAX_SEGMENTS) return;
    tr.pts.push(x, y, z);
    tr.n += 1;
    this.writeSegment(tr, tr.n - 2, this.segCount);
    this.segCount += 1;
    w.lx = x; w.ly = y; w.lz = z;
    const geo = this.mesh.geometry;
    geo.setDrawRange(0, this.segCount * 6);
    geo.attributes.position.needsUpdate = true;
  }

  // 把胎痕第 i 點到第 i+1 點寫成第 seg 個四邊形；兩端各沿前進方向多延伸一點點，轉彎接縫不會有缺口
  writeSegment(tr, i, seg) {
    const p = tr.pts;
    const ax = p[i * 3], ay = p[i * 3 + 1], az = p[i * 3 + 2];
    const bx = p[i * 3 + 3], by = p[i * 3 + 4], bz = p[i * 3 + 5];
    let dx = bx - ax, dz = bz - az;
    const len = Math.hypot(dx, dz) || 1;
    dx /= len; dz /= len;
    const hw = MARK_WIDTH / 2;
    const ex = dx * hw * 0.5, ez = dz * hw * 0.5;
    const sx = -dz * hw, sz = dx * hw;
    const arr = this.mesh.geometry.attributes.position.array;
    let o = seg * 12;
    arr[o++] = ax - ex + sx; arr[o++] = ay; arr[o++] = az - ez + sz;
    arr[o++] = ax - ex - sx; arr[o++] = ay; arr[o++] = az - ez - sz;
    arr[o++] = bx + ex + sx; arr[o++] = by; arr[o++] = bz + ez + sz;
    arr[o++] = bx + ex - sx; arr[o++] = by; arr[o++] = bz + ez - sz;
  }

  // 容量滿了：每段胎痕每隔一點保留一點（頭尾保留），重建緩衝區；之後取樣間距加倍
  decimate() {
    const kept = [];
    for (const t of this.tracks) {
      if (t.n > 2) {
        const pts = [];
        for (let i = 0; i < t.n; i += 2) pts.push(t.pts[i * 3], t.pts[i * 3 + 1], t.pts[i * 3 + 2]);
        if ((t.n - 1) % 2 !== 0) pts.push(t.pts[(t.n - 1) * 3], t.pts[(t.n - 1) * 3 + 1], t.pts[(t.n - 1) * 3 + 2]);
        t.pts = pts;
        t.n = pts.length / 3;
      }
      if (t.n >= 2 || t.open) kept.push(t);
    }
    this.tracks = kept;
    this.stride *= 2;
    let seg = 0;
    for (const t of this.tracks) {
      for (let i = 0; i < t.n - 1 && seg < MAX_SEGMENTS; i++) this.writeSegment(t, i, seg++);
    }
    this.segCount = seg;
    const geo = this.mesh.geometry;
    geo.setDrawRange(0, seg * 6);
    geo.attributes.position.needsUpdate = true;
  }

  get stats() {
    return { segments: this.segCount, trails: this.tracks.length, stride: this.stride };
  }
}
