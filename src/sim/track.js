// 賽道幾何：封閉 Catmull-Rom 中心線 + 弧長參數化查詢。純資料/數學，不依賴渲染。

export const TRACKS = {
  office: {
    id: 'office',
    name: '辦公室',
    desc: '木地板開放式辦公室，繞過辦公桌與隔間。',
    laps: 3,
    halfWidth: 4.6,
    env: 'office',
    points: [
      [0, -34], [30, -34], [48, -22], [46, 2], [30, 12], [34, 30], [16, 40],
      [-8, 36], [-22, 24], [-20, 6], [-36, -2], [-46, -16], [-32, -32], [-16, -36],
    ],
  },
  parking: {
    id: 'parking',
    name: '地下停車場',
    desc: '水泥地、日光燈與停車格，長直線後接髮夾彎。',
    laps: 3,
    halfWidth: 5.0,
    env: 'parking',
    points: [
      [-50, -26], [-10, -30], [30, -28], [52, -18], [54, 0], [40, 10], [44, 26],
      [24, 34], [4, 26], [-10, 34], [-30, 30], [-36, 14], [-54, 8], [-58, -10],
    ],
  },
  rooftop: {
    id: 'rooftop',
    name: '頂樓',
    desc: '黃昏的頂樓柏油路，視野開闊、彎道連續。',
    laps: 3,
    halfWidth: 4.4,
    env: 'rooftop',
    points: [
      [0, -30], [26, -32], [44, -20], [38, -4], [48, 12], [34, 28], [12, 24],
      [0, 36], [-20, 32], [-28, 16], [-44, 8], [-40, -12], [-24, -20], [-14, -30],
    ],
  },
};

function cr(p0, p1, p2, p3, t) {
  const t2 = t * t, t3 = t2 * t;
  return 0.5 * (
    2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3
  );
}

export class Track {
  constructor(def, samplesPerSeg = 40) {
    this.def = def;
    this.id = def.id;
    this.halfWidth = def.halfWidth;
    this.laps = def.laps;
    const pts = def.points;
    const n = pts.length;
    const xs = [], zs = [];
    for (let i = 0; i < n; i++) {
      const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
      for (let k = 0; k < samplesPerSeg; k++) {
        const t = k / samplesPerSeg;
        xs.push(cr(p0[0], p1[0], p2[0], p3[0], t));
        zs.push(cr(p0[1], p1[1], p2[1], p3[1], t));
      }
    }
    this.n = xs.length;
    this.x = Float64Array.from(xs);
    this.z = Float64Array.from(zs);
    // 切線、法線、累積弧長
    this.tx = new Float64Array(this.n);
    this.tz = new Float64Array(this.n);
    this.s = new Float64Array(this.n + 1);
    for (let i = 0; i < this.n; i++) {
      const j = (i + 1) % this.n, h = (i - 1 + this.n) % this.n;
      let dx = this.x[j] - this.x[h], dz = this.z[j] - this.z[h];
      const l = Math.hypot(dx, dz) || 1;
      this.tx[i] = dx / l; this.tz[i] = dz / l;
      const seg = Math.hypot(this.x[j] - this.x[i], this.z[j] - this.z[i]);
      this.s[i + 1] = this.s[i] + seg;
    }
    this.length = this.s[this.n];
    // 曲率（給 AI 判斷煞車）
    this.curv = new Float64Array(this.n);
    for (let i = 0; i < this.n; i++) {
      const a = (i - 3 + this.n) % this.n, b = (i + 3) % this.n;
      const angA = Math.atan2(this.tx[a], this.tz[a]);
      const angB = Math.atan2(this.tx[b], this.tz[b]);
      let d = angB - angA;
      while (d > Math.PI) d -= 2 * Math.PI;
      while (d < -Math.PI) d += 2 * Math.PI;
      const ds = 6 * (this.length / this.n);
      this.curv[i] = d / ds;
    }
    this.checkpointCount = 8;
  }

  // 左法線（面向切線方向的左手邊）
  normal(i) {
    return [-this.tz[i], this.tx[i]];
  }

  indexAtS(s) {
    s = ((s % this.length) + this.length) % this.length;
    let lo = 0, hi = this.n;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.s[mid + 1] <= s) lo = mid + 1; else hi = mid;
    }
    return Math.min(lo, this.n - 1);
  }

  // 回傳弧長 s 處的位置與方向
  pointAtS(s, lateral = 0) {
    s = ((s % this.length) + this.length) % this.length;
    const i = this.indexAtS(s);
    const j = (i + 1) % this.n;
    const segLen = this.s[i + 1] - this.s[i] || 1;
    const t = (s - this.s[i]) / segLen;
    const x = this.x[i] + (this.x[j] - this.x[i]) * t;
    const z = this.z[i] + (this.z[j] - this.z[i]) * t;
    let tx = this.tx[i] + (this.tx[j] - this.tx[i]) * t;
    let tz = this.tz[i] + (this.tz[j] - this.tz[i]) * t;
    const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
    const nx = -tz, nz = tx;
    return { x: x + nx * lateral, z: z + nz * lateral, tx, tz, nx, nz, heading: Math.atan2(tx, tz), i };
  }

  // 找最近的中心線點。hint 為上次的索引，可加速。
  nearest(x, z, hint = -1) {
    let best = -1, bestD = Infinity;
    if (hint >= 0) {
      for (let k = -30; k <= 30; k++) {
        const i = (hint + k + this.n) % this.n;
        const d = (this.x[i] - x) ** 2 + (this.z[i] - z) ** 2;
        if (d < bestD) { bestD = d; best = i; }
      }
      // 如果離 hint 太遠（例如重生），改為全域搜尋
      if (bestD > 400) { best = -1; bestD = Infinity; }
    }
    if (best < 0) {
      for (let i = 0; i < this.n; i++) {
        const d = (this.x[i] - x) ** 2 + (this.z[i] - z) ** 2;
        if (d < bestD) { bestD = d; best = i; }
      }
    }
    const i = best;
    // 投影到相鄰線段以取得較精確的 s 與橫向距離
    let bestS = this.s[i], bestLat = 0, bd = Infinity;
    for (const a of [(i - 1 + this.n) % this.n, i]) {
      const b = (a + 1) % this.n;
      const ax = this.x[a], az = this.z[a];
      const ex = this.x[b] - ax, ez = this.z[b] - az;
      const len2 = ex * ex + ez * ez || 1;
      let t = ((x - ax) * ex + (z - az) * ez) / len2;
      t = Math.max(0, Math.min(1, t));
      const px = ax + ex * t, pz = az + ez * t;
      const dx = x - px, dz = z - pz;
      const d = dx * dx + dz * dz;
      if (d < bd) {
        bd = d;
        const el = Math.sqrt(len2);
        const nx = -ez / el, nz = ex / el;
        bestLat = dx * nx + dz * nz;
        bestS = this.s[a] + el * t;
      }
    }
    if (bestS >= this.length) bestS -= this.length;
    return { index: i, s: bestS, lateral: bestLat, dist: Math.sqrt(bd) };
  }
}
