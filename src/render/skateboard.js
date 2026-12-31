import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// 技術滑板（街頭板）：雙翹板面、砂紙、板底彩繪、兩組橋與四顆聚氨酯小輪。
// 騎士以臀部直接坐在板面上；板底與騎士一起傾斜，橋和輪子保持貼地。
export const SKATE_TOP = 0.15;
const HALF_L = 0.67;
const HALF_W = 0.185;
const THICK = 0.02;
const KICK_START = 0.43;
const TRUCK_Z = 0.40;
const WHEEL_X = 0.17;
const WHEEL_R = 0.035;

const clamp01 = (v) => Math.max(0, Math.min(1, v));

function halfWidth(z) {
  const a = Math.abs(z);
  const round = 0.18;
  const start = HALF_L - round;
  if (a <= start) return HALF_W - 0.006 * (a / start);
  const t = clamp01((a - start) / round);
  return (HALF_W - 0.006) * Math.sqrt(Math.max(0, 1 - t * t));
}

export function skateSurface(z, x = 0) {
  const a = Math.abs(z);
  const t = clamp01((a - KICK_START) / (HALF_L - KICK_START));
  // 翹板：先平順彎起，尾端接近直線上翹
  const kick = t < 0.3 ? 0.105 * (t * t / 0.51) : 0.105 * ((0.09 + 0.6 * (t - 0.3)) / 0.51);
  const concave = Math.abs(x) > 0.12 ? 0.004 * ((Math.abs(x) - 0.12) / 0.065) ** 2 : 0;
  return SKATE_TOP + kick + concave;
}

export function skateSlope(z) {
  const e = 0.002;
  return (skateSurface(z + e) - skateSurface(z - e)) / (2 * e);
}

function slices() {
  const zs = [];
  const end = HALF_L - 0.18;
  for (let i = 0; i <= 10; i++) {
    const a = -Math.PI / 2 + (i / 10) * Math.PI / 2;
    zs.push(-end + Math.sin(a) * 0.18);
  }
  for (let i = 1; i < 24; i++) zs.push(-end + (2 * end * i) / 24);
  for (let i = 0; i <= 10; i++) {
    const a = (i / 10) * Math.PI / 2;
    zs.push(end + Math.sin(a) * 0.18);
  }
  return [...new Set(zs.map((z) => +z.toFixed(6)))];
}

function surfaceGeo(THREE, { bottom = false, inset = 0, lift = 0, flip = false } = {}) {
  const zs = slices();
  const cols = 6;
  const pos = [], uv = [], idx = [];
  const scaleZ = (HALF_L - inset) / HALF_L;
  for (let i = 0; i < zs.length; i++) {
    const z = zs[i] * scaleZ;
    const hw = Math.max(0, halfWidth(zs[i]) - inset * Math.min(1, halfWidth(zs[i]) / 0.03));
    for (let j = 0; j <= cols; j++) {
      const u = -1 + (2 * j) / cols;
      const x = u * hw;
      const y = skateSurface(z, x) - (bottom ? THICK : 0) + lift;
      pos.push(x, y, z);
      const tx = (x + HALF_W) / (2 * HALF_W);
      const tz = (z + HALF_L) / (2 * HALF_L);
      uv.push(flip ? 1 - tx : tx, 1 - tz);
    }
  }
  for (let i = 0; i < zs.length - 1; i++) {
    for (let j = 0; j < cols; j++) {
      const a = i * (cols + 1) + j;
      const b = a + cols + 1;
      const c = a + 1;
      const d = b + 1;
      if (bottom) idx.push(a, c, b, b, c, d);
      else idx.push(a, b, c, b, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function edgeGeo(THREE) {
  const zs = slices();
  const loop = [];
  for (const z of zs) loop.push([halfWidth(z), z]);
  for (let i = zs.length - 2; i > 0; i--) loop.push([-halfWidth(zs[i]), zs[i]]);
  const pos = [], uv = [];
  // 夾板側邊：上下兩段以頂點顏色表現楓木層
  const layers = [0, 0.25, 0.5, 0.75, 1];
  const colors = [];
  const palette = ['#e8cf9f', '#d65a36', '#f0dcb2', '#2e6f72', '#e8cf9f'];
  for (let i = 0; i < loop.length; i++) {
    const p = loop[i], q = loop[(i + 1) % loop.length];
    for (let l = 0; l < layers.length - 1; l++) {
      const y0 = layers[l] * THICK, y1 = layers[l + 1] * THICK;
      const a = [p[0], skateSurface(p[1], p[0]) - y0, p[1]];
      const b = [q[0], skateSurface(q[1], q[0]) - y0, q[1]];
      const c = [p[0], skateSurface(p[1], p[0]) - y1, p[1]];
      const d = [q[0], skateSurface(q[1], q[0]) - y1, q[1]];
      const tri = [a, b, c, b, d, c];
      // 依外側方向修正面朝向
      const va = new THREE.Vector3(...a);
      const n = new THREE.Vector3(...b).sub(va).cross(new THREE.Vector3(...c).sub(va));
      const outX = (p[0] + q[0]) / 2, outZ = ((p[1] + q[1]) / 2);
      const outward = n.x * outX * 3 + n.z * outZ * (Math.abs(outZ) > 0.45 ? 1 : 0.1);
      if (outward < 0) {
        [tri[1], tri[2]] = [tri[2], tri[1]];
        [tri[4], tri[5]] = [tri[5], tri[4]];
      }
      const col = new THREE.Color(palette[l]);
      for (const v of tri) { pos.push(...v); uv.push(0, 0); colors.push(col.r, col.g, col.b); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.computeVertexNormals();
  return g;
}

function seeded() {
  let s = 1234567;
  return () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
}

function gripTexture(THREE) {
  const cv = document.createElement('canvas');
  cv.width = 256; cv.height = 1024;
  const g = cv.getContext('2d');
  const rnd = seeded();
  g.fillStyle = '#202124';
  g.fillRect(0, 0, cv.width, cv.height);
  for (let i = 0; i < 18000; i++) {
    const v = 25 + Math.floor(rnd() * 65);
    g.fillStyle = 'rgba(' + v + ',' + v + ',' + (v + 3) + ',0.65)';
    g.fillRect(rnd() * cv.width, rnd() * cv.height, 1 + rnd() * 1.6, 1 + rnd() * 1.6);
  }
  // 砂紙上的小貼紙
  g.save();
  g.translate(128, 840);
  g.fillStyle = '#f2c94c';
  g.beginPath(); g.arc(0, 0, 43, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#202124';
  g.font = '900 24px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('FLICK', 0, 1);
  g.restore();
  g.save();
  g.translate(128, 65);
  g.fillStyle = '#eeeeea';
  g.font = '900 25px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('OFFICE', 0, 0);
  g.restore();
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function graphicTexture(THREE) {
  const cv = document.createElement('canvas');
  cv.width = 256; cv.height = 1024;
  const g = cv.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 1024);
  grad.addColorStop(0, '#6c3ce9');
  grad.addColorStop(0.3, '#ed3f8d');
  grad.addColorStop(0.62, '#ff8a32');
  grad.addColorStop(1, '#ffd447');
  g.fillStyle = grad; g.fillRect(0, 0, 256, 1024);

  // 復古夕陽與格線
  g.fillStyle = '#fff1b8';
  g.beginPath(); g.arc(128, 340, 91, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#ed3f8d';
  for (let i = 0; i < 5; i++) g.fillRect(20, 335 + i * 20, 216, 5 + i * 2);
  g.strokeStyle = 'rgba(35,24,75,0.65)'; g.lineWidth = 3;
  for (let i = -4; i <= 4; i++) {
    g.beginPath(); g.moveTo(128 + i * 12, 430); g.lineTo(128 + i * 65, 650); g.stroke();
  }
  for (let i = 0; i < 7; i++) {
    const y = 430 + i * i * 5.5;
    g.beginPath(); g.moveTo(0, y); g.lineTo(256, y); g.stroke();
  }
  // 閃電
  g.fillStyle = '#31e1d0';
  g.strokeStyle = '#211b3c'; g.lineWidth = 8; g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(150, 190); g.lineTo(65, 350); g.lineTo(119, 350);
  g.lineTo(91, 490); g.lineTo(193, 310); g.lineTo(137, 310);
  g.closePath(); g.stroke(); g.fill();

  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = '#211b3c';
  g.font = '900 55px sans-serif';
  g.fillText('KICK', 128, 700, 220);
  g.fillText('FLIP', 128, 762, 220);
  g.font = '900 27px sans-serif';
  g.fillText('坐著也會', 128, 825, 220);

  // 黑白格紋邊
  for (const y of [105, 910]) {
    for (let i = 0; i < 16; i++) for (let j = 0; j < 2; j++) {
      g.fillStyle = (i + j) % 2 ? '#211b3c' : '#fff4dc';
      g.fillRect(i * 16, y + j * 16, 16, 16);
    }
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// 依材質合併靜態零件，減少繪製次數
function mergeStatic(THREE, group, keep) {
  group.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(group.matrixWorld).invert();
  const buckets = new Map();
  const remove = [];
  for (const ch of group.children) {
    if (!ch.isMesh || keep?.has(ch)) continue;
    let g = ch.geometry.clone();
    if (g.index) {
      const ni = g.toNonIndexed();
      g.dispose();
      g = ni;
    }
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, ch.matrixWorld));
    for (const name of Object.keys(g.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'uv' && name !== 'color') g.deleteAttribute(name);
    }
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    g.clearGroups();
    if (!buckets.has(ch.material)) buckets.set(ch.material, []);
    buckets.get(ch.material).push(g);
    remove.push(ch);
  }
  for (const ch of remove) { group.remove(ch); ch.geometry.dispose(); }
  for (const [mat, list] of buckets) {
    const merged = mergeGeometries(list, false);
    for (const g of list) g.dispose();
    const m = new THREE.Mesh(merged, mat);
    m.castShadow = true; m.receiveShadow = true;
    group.add(m);
  }
}

export function buildSkateboard(c, h) {
  const { THREE, mesh, shared, cached } = h;
  const swivel = new THREE.Group();
  const base = new THREE.Group();
  const grip = cached('skateGrip', () => {
    const t = gripTexture(THREE);
    return new THREE.MeshStandardMaterial({ map: t, bumpMap: t, bumpScale: 0.0015, roughness: 0.96 });
  });
  const graphic = cached('skateGraphic', () => new THREE.MeshStandardMaterial({
    map: graphicTexture(THREE), roughness: 0.38,
  }));
  const maple = cached('skateMaple', () => new THREE.MeshStandardMaterial({ color: 0xe5c99b, roughness: 0.55 }));
  const edge = cached('skateEdge', () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 }));
  const wheelColor = c.wheel === 'racing' ? 0x35c8bd : c.wheel === 'grip' ? 0xe9ddbb : 0xffa630;
  const urethane = cached('skateWheel-' + wheelColor, () => new THREE.MeshStandardMaterial({ color: wheelColor, roughness: 0.38 }));
  const bushing = cached('skateBushing', () => new THREE.MeshStandardMaterial({ color: 0xd94436, roughness: 0.7 }));
  const metal = shared.brushedAlu();

  swivel.add(mesh(surfaceGeo(THREE), maple));
  swivel.add(mesh(surfaceGeo(THREE, { inset: 0.008, lift: 0.0012 }), grip));
  swivel.add(mesh(surfaceGeo(THREE, { bottom: true, flip: true }), graphic));
  swivel.add(mesh(edgeGeo(THREE), edge));

  const axisX = (geo) => { geo.rotateZ(Math.PI / 2); return geo; };
  const wheels = [];
  const under = SKATE_TOP - THICK;
  for (const s of [-1, 1]) {
    const tz = s * TRUCK_Z;
    // 輪橋：固定在板底的底板、橡膠墊、橋架、中心螺絲與輪軸
    base.add(mesh(new THREE.BoxGeometry(0.105, 0.009, 0.12), shared.blackPlastic(), 0, under - 0.004, tz));
    base.add(mesh(new THREE.BoxGeometry(0.12, 0.012, 0.13), metal, 0, under - 0.014, tz));
    const hanger = mesh(axisX(new THREE.CylinderGeometry(0.017, 0.017, 0.285, 12)), metal, 0, WHEEL_R, tz);
    base.add(hanger);
    const body = mesh(new THREE.CylinderGeometry(0.037, 0.026, 0.065, 12), metal, 0, 0.066, tz);
    body.scale.x = 2.0;
    base.add(body);
    const king = mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.065, 10), shared.chrome(), 0, 0.077, tz - s * 0.035);
    king.rotation.x = -s * 0.55;
    base.add(king);
    for (const yy of [0.058, 0.088]) {
      base.add(mesh(new THREE.CylinderGeometry(0.018, 0.021, 0.018, 12), bushing, 0, yy, tz - s * 0.036));
    }
    base.add(mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.009, 6), shared.chrome(), 0, 0.043, tz - s * 0.055));

    // 八顆板面螺絲
    for (const bx of [-0.041, 0.041]) for (const bz of [-0.043, 0.043]) {
      swivel.add(mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.005, 10), shared.chrome(), bx, SKATE_TOP + 0.002, tz + bz));
    }

    for (const side of [-1, 1]) {
      const x = side * WHEEL_X;
      const wheel = new THREE.Group();
      wheel.position.set(x, WHEEL_R, tz);
      const width = c.wheel === 'grip' ? 0.052 : 0.044;
      // 圓潤的聚氨酯輪
      const profile = [
        [0.012, -width / 2], [WHEEL_R - 0.008, -width / 2],
        [WHEEL_R - 0.002, -width / 2 + 0.004], [WHEEL_R, -width / 2 + 0.01],
        [WHEEL_R, width / 2 - 0.01], [WHEEL_R - 0.002, width / 2 - 0.004],
        [WHEEL_R - 0.008, width / 2], [0.012, width / 2], [0.012, -width / 2],
      ].map(([r, y]) => new THREE.Vector2(r, y));
      const wg = new THREE.LatheGeometry(profile, 20);
      wg.rotateZ(Math.PI / 2);
      wheel.add(mesh(wg, urethane));
      wheel.add(mesh(axisX(new THREE.CylinderGeometry(0.013, 0.013, width + 0.006, 12)), shared.chrome()));
      wheel.add(mesh(axisX(new THREE.CylinderGeometry(0.007, 0.007, width + 0.012, 6)), shared.darkPlastic()));
      // 輪側深色標記，轉動時看得出來
      for (const k of [0, 1, 2]) {
        const a = k * Math.PI * 2 / 3;
        const mark = mesh(axisX(new THREE.CylinderGeometry(0.0045, 0.0045, 0.003, 8)), shared.darkPlastic(),
          side * (width / 2 + 0.0005), Math.cos(a) * 0.022, Math.sin(a) * 0.022);
        wheel.add(mark);
      }
      mergeStatic(THREE, wheel);
      base.add(wheel);
      wheels.push(wheel);
    }
  }

  const backZ = -0.36;
  const topAt = (z) => skateSurface(z);
  const onBack = (offset = 0, x = 0, z = backZ) => [x, topAt(z) + offset, z];
  const accessoryMount = {
    fan: onBack(0.107),
    cup: onBack(0.06),
    coffee: onBack(0.063),
    duck: onBack(0.02),
    horn: onBack(0.04),
    flag: onBack(0, -0.12, -0.36),
    umbrella: onBack(0.181),
    lamp: onBack(0.028),
    jet: onBack(0.12, 0, -0.36),
  };
  // 直立固定配件的底座，避免杯架底部看起來沒有支撐
  switch (c.accessory) {
    case 'cup':
    case 'coffee':
      swivel.add(mesh(new THREE.CylinderGeometry(0.047, 0.047, 0.012, 18), shared.blackPlastic(), 0, topAt(backZ) + 0.003, backZ));
      break;
    case 'jet':
      // 雙鋼瓶底座：固定架從板面支撐鋼瓶
      swivel.add(mesh(new THREE.BoxGeometry(0.18, 0.065, 0.075), shared.blackPlastic(), 0, topAt(-0.31) + 0.032, -0.31));
      break;
    default: break;
  }

  mergeStatic(THREE, swivel);
  mergeStatic(THREE, base);

  return {
    base, swivel, seatTop: SKATE_TOP, accessoryMount,
    animate: (t, ud = {}, wheelSpin) => {
      // 旋轉時橋與輪子跟著同一塊板子轉
      base.rotation.y = ud.swivel ? ud.swivel.rotation.y : 0;
      if (wheelSpin !== undefined) {
        // 預設模式整個模型轉 180 度，輪子仍要朝行進方向滾動
        const sign = ud.backrestFront === false ? 1 : -1;
        for (const w of wheels) w.rotation.x = sign * (wheelSpin || 0) * 1.6;
      }
    },
    skateWheels: wheels,
  };
}
