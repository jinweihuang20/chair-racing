import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { pbrSet, meshFabricTexture, clothTexture } from './assets.js';
import { buildExtraChair } from './extraChairs.js';
import { SKATE_TOP, skateSurface, skateSlope } from './skateboard.js';
import { createRealisticRider } from './riders.js';
import { RIDERS } from '../sim/chairs.js';

// 椅子模型：局部座標 +Z 為前方，Y 向上，原點在地面中央。
// 結構：root > lean（保留，不再傾斜）> [base（椅腳與輪子，永遠貼地）, sway（上半部依椅子類型左右搖）> swivel（椅面，會慣性旋轉）> rider]

// 上半部左右搖的幅度倍率：電競椅椅背高、搖得明顯；辦公椅較硬，只小幅搖；摺疊椅是剛性骨架，不搖。
export const SWAY_FACTOR = {
  gaming: 1.0, office: 0.45, folding: 0, sofa: 0.3,
  // 電競椅同性能外觀款：比電競椅穩，晃動較小；厚重的按摩椅與王座椅更小
  executive: 0.55, barber: 0.55, ergonomic: 0.6, deskchair: 0.5, massage: 0.35, throne: 0.4,
  skateboard: 0.7,
};

const matCache = new Map();
let flagTexShared = null;

let gelTexShared = null;
let plateTexShared = null;

function gelHoneycombTexture() {
  if (gelTexShared) return gelTexShared;
  const cv = document.createElement('canvas');
  cv.width = 256; cv.height = 256;
  const gg = cv.getContext('2d');
  gg.fillStyle = '#1b354d';
  gg.fillRect(0, 0, 256, 256);
  gg.strokeStyle = '#3b6d94';
  gg.lineWidth = 3;
  const r = 14, dx = r * 1.5, dy = r * Math.sqrt(3);
  for (let row = -1; row < 20; row++) {
    for (let col = -1; col < 20; col++) {
      const cx = col * dx;
      const cy = row * dy + (col % 2 ? dy / 2 : 0);
      gg.beginPath();
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2;
        const px = cx + Math.cos(a) * (r - 1.5);
        const py = cy + Math.sin(a) * (r - 1.5);
        if (k === 0) gg.moveTo(px, py); else gg.lineTo(px, py);
      }
      gg.closePath();
      gg.stroke();
    }
  }
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(2, 2);
  t.colorSpace = THREE.SRGBColorSpace;
  gelTexShared = t;
  return t;
}

function racePlateTexture(numText = '07') {
  if (plateTexShared) return plateTexShared;
  const cv = document.createElement('canvas');
  cv.width = 256; cv.height = 176;
  const gg = cv.getContext('2d');
  gg.fillStyle = '#e7e4dc';
  gg.fillRect(0, 0, 256, 176);
  gg.strokeStyle = '#181a1f';
  gg.lineWidth = 10;
  gg.strokeRect(8, 8, 240, 160);
  gg.fillStyle = '#c23a2f';
  gg.fillRect(14, 14, 228, 26);
  gg.fillStyle = '#f8f6f0';
  gg.font = 'bold 16px sans-serif';
  gg.textAlign = 'center';
  gg.fillText('CHAIR GP', 128, 33);
  gg.fillStyle = '#181a1f';
  gg.font = '900 104px sans-serif';
  gg.textAlign = 'center';
  gg.textBaseline = 'middle';
  gg.fillText(numText, 128, 108);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  plateTexShared = t;
  return t;
}

// ---------- 椅背改裝（純裝飾） ----------
// 新外觀款的椅背高度接近電競椅，椅背改裝沿用電競椅的位置
const EXTRA_CHAIR_IDS = new Set(['executive', 'barber', 'ergonomic', 'deskchair', 'massage', 'throne']);
const backAnchorType = (t) => (EXTRA_CHAIR_IDS.has(t) || t === 'skateboard' ? 'gaming' : t);

function buildBackStyle(kind, chairTypeIn, c) {
  const chairType = backAnchorType(chairTypeIn);
  if (!kind || kind === 'standard') return null;
  // 滑板沒有椅背：隱藏頭枕與腰靠；號碼牌改貼在後翹板面上
  if (chairTypeIn === 'skateboard' && kind !== 'number') return null;
  const g = new THREE.Group();
  g.userData.kind = kind;
  const acc = accentMaterial(c.accent || '#b08d57');
  const darkFoam = cached('memFoam', () => new THREE.MeshPhysicalMaterial({ color: 0x26282e, roughness: 0.88, sheen: 0.45, sheenRoughness: 0.8 }));
  const strapMat = cached('eqStrap', () => new THREE.MeshStandardMaterial({ color: 0x151619, roughness: 0.85 }));

  if (kind === 'headrest') {
    if (chairType === 'gaming') {
      // 加厚賽車頸靠枕 + 側耳飾條
      const pillow = mesh(new RoundedBoxGeometry(0.32, 0.17, 0.11, 4, 0.055), darkFoam, 0, 1.29, -0.37);
      pillow.rotation.x = -0.2;
      g.add(pillow);
      for (const s of [-1, 1]) {
        const cap = mesh(new RoundedBoxGeometry(0.035, 0.12, 0.08, 2, 0.015), acc, s * 0.155, 1.29, -0.37);
        cap.rotation.x = -0.2;
        g.add(cap);
      }
    } else if (chairType === 'sofa') {
      // 單人沙發：沙發靠背到肩膀高度，頭枕放在靠背頂端上方，兩側彈性帶往下繞住靠背
      const y = 1.085, z = -0.35;
      const pillow = mesh(new RoundedBoxGeometry(0.3, 0.14, 0.09, 3, 0.04), darkFoam, 0, y, z + 0.02);
      pillow.rotation.x = -0.1;
      g.add(pillow);
      for (const s of [-1, 1]) {
        const band = mesh(new THREE.BoxGeometry(0.022, 0.2, 0.026), strapMat, s * 0.1, y - 0.1, z - 0.02);
        band.rotation.x = -0.1;
        g.add(band);
      }
    } else if (chairType === 'folding') {
      const y = 0.92, z = -0.31;
      const pillow = mesh(new RoundedBoxGeometry(0.26, 0.12, 0.075, 4, 0.035), darkFoam, 0, y, z + 0.03);
      g.add(pillow);
      for (const s of [-1, 1]) {
        const band = mesh(new THREE.BoxGeometry(0.022, 0.024, 0.06), strapMat, s * 0.09, y, z - 0.005);
        g.add(band);
      }
    } else {
      // 辦公椅：立桿 + 曲面記憶棉頭枕
      g.add(mesh(new RoundedBoxGeometry(0.036, 0.18, 0.018, 2, 0.006), shared.blackPlastic(), 0, 1.09, -0.335));
      const pillow = mesh(new RoundedBoxGeometry(0.3, 0.14, 0.075, 4, 0.035), darkFoam, 0, 1.18, -0.285);
      pillow.rotation.x = 0.12;
      g.add(pillow);
      const trim = mesh(new RoundedBoxGeometry(0.26, 0.018, 0.078, 2, 0.008), acc, 0, 1.18, -0.285);
      trim.rotation.x = 0.12;
      g.add(trim);
    }
  } else if (kind === 'lumbar') {
    const pos = chairType === 'gaming'
      ? { y: 0.72, z: -0.25, rx: -0.2, w: 0.34, h: 0.15 }
      : chairType === 'sofa'
        ? { y: 0.66, z: -0.2, rx: -0.1, w: 0.36, h: 0.14 }
      : chairType === 'folding'
        ? { y: 0.66, z: -0.24, rx: -0.08, w: 0.32, h: 0.13 }
        : { y: 0.67, z: -0.21, rx: -0.1, w: 0.36, h: 0.14 };
    const pad = mesh(new RoundedBoxGeometry(pos.w, pos.h, 0.075, 4, 0.035), darkFoam, 0, pos.y, pos.z);
    pad.rotation.x = pos.rx;
    g.add(pad);
    const band = mesh(new RoundedBoxGeometry(pos.w + 0.09, 0.028, 0.09, 2, 0.006), strapMat, 0, pos.y, pos.z - 0.04);
    band.rotation.x = pos.rx;
    g.add(band);
    for (const s of [-1, 1]) {
      const buckle = mesh(new THREE.BoxGeometry(0.028, 0.034, 0.018), shared.brushedAlu(), s * (pos.w * 0.5 + 0.04), pos.y, pos.z - 0.085);
      buckle.rotation.x = pos.rx;
      g.add(buckle);
    }
    const piping = mesh(new RoundedBoxGeometry(pos.w - 0.04, 0.012, 0.078, 2, 0.005), acc, 0, pos.y + 0.032, pos.z + 0.004);
    piping.rotation.x = pos.rx;
    g.add(piping);
  } else if (kind === 'number') {
    const pos = chairType === 'gaming'
      ? { y: 0.96, z: -0.435, rx: -0.2, w: 0.28, h: 0.19 }
      : chairType === 'sofa'
        ? { y: 0.78, z: -0.415, rx: -0.1, w: 0.28, h: 0.19 }
      : chairType === 'folding'
        ? { y: 0.77, z: -0.32, rx: -0.08, w: 0.26, h: 0.17 }
        : { y: 0.84, z: -0.34, rx: -0.1, w: 0.27, h: 0.18 };
    const plate = new THREE.Group();
    plate.position.set(0, pos.y, pos.z);
    plate.rotation.x = pos.rx;
    plate.rotation.y = Math.PI; // 朝向椅背外側（行進方向/追尾鏡頭）
    plate.add(mesh(new RoundedBoxGeometry(pos.w + 0.02, pos.h + 0.02, 0.01, 2, 0.004), shared.brushedAlu(), 0, 0, -0.005));
    const face = new THREE.Mesh(
      new THREE.PlaneGeometry(pos.w, pos.h),
      cached('racePlate', () => new THREE.MeshStandardMaterial({ map: racePlateTexture('07'), roughness: 0.35, metalness: 0.15 }))
    );
    face.position.z = 0.001;
    plate.add(face);
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        const rivet = mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.006, 8), shared.chrome(), sx * (pos.w * 0.44), sy * (pos.h * 0.42), 0.002);
        rivet.rotation.x = Math.PI / 2;
        plate.add(rivet);
      }
    }
    if (chairTypeIn === 'skateboard') {
      // 平貼後翹板面，號碼朝上
      const z = -0.555;
      const mount = new THREE.Group();
      mount.position.set(0, skateSurface(z) + 0.014, z);
      mount.rotation.x = -Math.atan(skateSlope(z));
      plate.position.set(0, 0, 0);
      plate.rotation.set(0, 0, 0);
      const flat = new THREE.Group();
      flat.rotation.x = -Math.PI / 2;
      flat.add(plate);
      mount.add(flat);
      mount.scale.setScalar(0.68);
      g.add(mount);
    } else {
      g.add(plate);
    }
  }
  return g;
}

// ---------- 座墊改裝（純裝飾，薄型設計避免人物懸浮） ----------
function buildSeatPad(kind, chairTypeIn, c, seatTop) {
  const chairType = backAnchorType(chairTypeIn);
  if (!kind || kind === 'standard') return null;
  const g = new THREE.Group();
  g.userData.kind = kind;
  const skate = chairTypeIn === 'skateboard';
  const w = skate ? 0.33 : chairType === 'folding' ? 0.39 : chairType === 'sofa' ? 0.5 : 0.46;
  const d = skate ? 0.34 : chairType === 'folding' ? 0.37 : chairType === 'sofa' ? 0.42 : 0.44;
  const z = skate ? -0.02 : chairType === 'gaming' ? 0.02 : chairType === 'folding' ? 0.0 : chairType === 'sofa' ? 0.03 : 0.01;
  const acc = accentMaterial(c.accent || '#b08d57');

  if (kind === 'gel') {
    const mat = cached('gelPad', () => new THREE.MeshPhysicalMaterial({
      map: gelHoneycombTexture(),
      roughness: 0.25,
      metalness: 0.0,
      clearcoat: 0.7,
      clearcoatRoughness: 0.18,
    }));
    g.add(mesh(new RoundedBoxGeometry(w, 0.014, d, 3, 0.006), mat, 0, seatTop + 0.006, z));
  } else if (kind === 'memory') {
    const mat = cached('memPad', () => new THREE.MeshPhysicalMaterial({
      color: 0x2c2f36,
      roughness: 0.9,
      sheen: 0.5,
      sheenRoughness: 0.8,
    }));
    g.add(mesh(new RoundedBoxGeometry(w + 0.01, 0.018, d + 0.01, 4, 0.009), mat, 0, seatTop + 0.007, z));
    const rim = pipingLoop(w + 0.012, d + 0.012, 0.006, shared.blackPlastic());
    rim.rotation.x = -Math.PI / 2;
    rim.position.set(0, seatTop + 0.016, z);
    g.add(rim);
  } else if (kind === 'racingTrim') {
    const suede = cached('suedePad', () => new THREE.MeshPhysicalMaterial({
      color: 0x1c1d21,
      roughness: 0.96,
      sheen: 0.8,
      sheenColor: new THREE.Color(0x50545e),
      sheenRoughness: 0.9,
    }));
    g.add(mesh(new RoundedBoxGeometry(w, 0.014, d, 3, 0.006), suede, 0, seatTop + 0.006, z));
    for (const s of [-1, 1]) {
      g.add(mesh(new RoundedBoxGeometry(0.022, 0.016, d - 0.04, 2, 0.006), acc, s * (w * 0.36), seatTop + 0.007, z));
    }
    const st = stitchLoop(w - 0.04, d - 0.04, 0.01, seamMaterial());
    st.rotation.x = -Math.PI / 2;
    st.position.set(0, seatTop + 0.0135, z);
    g.add(st);
  }
  return g;
}

function cached(key, make) {
  if (!matCache.has(key)) matCache.set(key, make());
  return matCache.get(key);
}

export const shared = {
  chrome: () => cached('chrome', () => new THREE.MeshStandardMaterial({ color: 0xd9dde2, metalness: 1.0, roughness: 0.16 })),
  brushedAlu: () => cached('alu', () => new THREE.MeshStandardMaterial({ color: 0xb8bcc2, metalness: 1.0, roughness: 0.34 })),
  blackPlastic: () => cached('blackPlastic', () => new THREE.MeshPhysicalMaterial({ color: 0x151517, metalness: 0.0, roughness: 0.42, clearcoat: 0.35, clearcoatRoughness: 0.3 })),
  darkPlastic: () => cached('darkPlastic', () => new THREE.MeshStandardMaterial({ color: 0x242528, metalness: 0.05, roughness: 0.55 })),
  rubber: () => cached('rubber', () => new THREE.MeshStandardMaterial({ color: 0x121213, metalness: 0.0, roughness: 0.82 })),
  greyRubber: () => cached('greyRubber', () => new THREE.MeshStandardMaterial({ color: 0x3a3b3e, metalness: 0.0, roughness: 0.7 })),
};

function upholsteryMaterial(material, color, accent) {
  const key = `uph-${material}-${color}`;
  return cached(key, () => {
    const c = new THREE.Color(color);
    if (material === 'leather') {
      const t = pbrSet('leather_white');
      return new THREE.MeshPhysicalMaterial({
        color: c, map: t.map, normalMap: t.normalMap, normalScale: new THREE.Vector2(0.7, 0.7),
        roughnessMap: t.arm, roughness: 0.55, metalness: 0.0,
        clearcoat: 0.45, clearcoatRoughness: 0.35, sheen: 0.25, sheenRoughness: 0.6, sheenColor: new THREE.Color(0xffffff),
      });
    }
    if (material === 'mesh') {
      const m = meshFabricTexture();
      const mm = m.clone(); mm.repeat.set(6, 6);
      return new THREE.MeshPhysicalMaterial({ color: c, map: mm, roughness: 0.9, metalness: 0.0, sheen: 0.6, sheenRoughness: 0.8 });
    }
    if (material === 'fabric') {
      const m = clothTexture().clone(); m.repeat.set(4, 4);
      return new THREE.MeshStandardMaterial({ color: c, map: m, roughness: 0.95, metalness: 0.0 });
    }
    // plastic
    return new THREE.MeshPhysicalMaterial({ color: c, roughness: 0.38, metalness: 0.0, clearcoat: 0.5, clearcoatRoughness: 0.25 });
  });
}

function accentMaterial(color) {
  return cached('accent-' + color, () => new THREE.MeshPhysicalMaterial({ color: new THREE.Color(color), roughness: 0.45, clearcoat: 0.4 }));
}

function wheelMaterial(wheel) {
  if (wheel === 'racing') return cached('wheelGold', () => new THREE.MeshStandardMaterial({ color: 0xc9a24a, metalness: 0.9, roughness: 0.28 }));
  return shared.rubber();
}

function mesh(geo, mat, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

// 滾輪：雙輪 + 輪叉
function makeCaster(wheel, radius = 0.032) {
  const g = new THREE.Group();
  const fork = new THREE.Group();
  const wm = wheelMaterial(wheel);
  const hub = wheel === 'racing' ? shared.chrome() : shared.darkPlastic();
  const w = radius * (wheel === 'grip' ? 0.55 : 0.38);
  for (const s of [-1, 1]) {
    const tire = mesh(new THREE.CylinderGeometry(radius, radius, w, 20), wm, s * (w * 0.6 + 0.002), 0, 0);
    tire.rotation.z = Math.PI / 2;
    fork.add(tire);
    const h = mesh(new THREE.CylinderGeometry(radius * 0.45, radius * 0.45, w + 0.002, 14), hub, s * (w * 0.6 + 0.002), 0, 0);
    h.rotation.z = Math.PI / 2;
    fork.add(h);
  }
  // 輪胎圓角邊緣（讓輪子看起來像真的橡膠輪）
  for (const s of [-1, 1]) {
    for (const e of [-1, 1]) {
      const edge = mesh(new THREE.TorusGeometry(radius * 0.86, radius * 0.15, 6, 20), wm, s * (w * 0.6 + 0.002) + e * w * 0.5, 0, 0);
      edge.rotation.y = Math.PI / 2;
      fork.add(edge);
    }
  }
  const axle = mesh(new THREE.CylinderGeometry(0.004, 0.004, w * 3.4, 8), shared.chrome());
  axle.rotation.z = Math.PI / 2;
  fork.add(axle);
  for (const s of [-1, 1]) {
    const cap = mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.003, 10), shared.chrome(), s * (w * 1.7 + 0.001), 0, 0);
    cap.rotation.z = Math.PI / 2;
    fork.add(cap);
    // 輪叉側板
    const plate = mesh(new RoundedBoxGeometry(0.003, radius * 1.3, radius * 1.1, 1, 0.001), shared.chrome(), s * (w * 1.25 + 0.004), radius * 0.55, -radius * 0.1);
    fork.add(plate);
  }
  const hood = mesh(new THREE.SphereGeometry(radius * 1.05, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), shared.blackPlastic(), 0, radius * 0.15, 0);
  hood.scale.set(1.1, 0.7, 1.1);
  fork.add(hood);
  const stem = mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.035, 8), shared.chrome(), 0, radius + 0.02, 0);
  fork.add(stem);
  g.add(fork);
  g.userData.fork = fork;
  return g;
}

function fiveStarBase(wheel, color = 'black') {
  const base = new THREE.Group();
  const legMat = color === 'alu' ? shared.brushedAlu() : shared.blackPlastic();
  const hub = mesh(new THREE.CylinderGeometry(0.045, 0.05, 0.07, 20), legMat, 0, 0.075, 0);
  base.add(hub);
  const casters = [];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + Math.PI / 5;
    const len = 0.31;
    const leg = mesh(new RoundedBoxGeometry(0.045, 0.035, len, 2, 0.012), legMat,
      Math.sin(a) * len * 0.5, 0.075, Math.cos(a) * len * 0.5);
    leg.rotation.y = a;
    // 椅腳略微下傾
    leg.rotation.x = 0;
    base.add(leg);
    const c = makeCaster(wheel);
    c.position.set(Math.sin(a) * len, 0, Math.cos(a) * len);
    base.add(c);
    casters.push(c);
  }
  base.userData.casters = casters;
  return base;
}

function gasLift(top = 0.36) {
  const g = new THREE.Group();
  g.add(mesh(new THREE.CylinderGeometry(0.028, 0.03, 0.14, 18), shared.blackPlastic(), 0, 0.15, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.031, 0.031, 0.012, 18), shared.chrome(), 0, 0.215, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.018, 0.018, top - 0.2, 18), shared.chrome(), 0, 0.2 + (top - 0.2) / 2, 0));
  return g;
}

function tube(points, radius, mat, segments = 24) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  return mesh(new THREE.TubeGeometry(curve, segments, radius, 10, false), mat);
}

// ---------- 細節：縫線與飾條 ----------
function seamMaterial() {
  return cached('seam', () => new THREE.MeshStandardMaterial({ color: 0x8d8a86, roughness: 0.9 }));
}
function pipingMaterial() {
  return cached('piping', () => new THREE.MeshPhysicalMaterial({ color: 0x1b1b1d, roughness: 0.38, clearcoat: 0.4 }));
}
// 在矩形面上沿著內縮 inset 的圓角矩形邊緣放一圈細縫線
function stitchLoop(w, h, inset, mat, radius = 0.0016) {
  const hw = w / 2 - inset, hh = h / 2 - inset, r = Math.min(0.03, hw * 0.3, hh * 0.3);
  const pts = [];
  const corners = [[hw - r, hh - r, 0], [-(hw - r), hh - r, Math.PI / 2], [-(hw - r), -(hh - r), Math.PI], [hw - r, -(hh - r), Math.PI * 1.5]];
  for (const [cx, cy, a0] of corners) {
    for (let i = 0; i <= 4; i++) {
      const a = a0 + (i / 4) * Math.PI / 2;
      pts.push(new THREE.Vector3(cx + Math.cos(a) * r, cy + Math.sin(a) * r, 0));
    }
  }
  const curve = new THREE.CatmullRomCurve3(pts, true);
  return mesh(new THREE.TubeGeometry(curve, 64, radius, 4, true), mat);
}
// 滾邊（較粗的飾邊）
function pipingLoop(w, h, inset, mat) {
  return stitchLoop(w, h, inset, mat, 0.0045);
}

// ---------- 辦公椅 ----------
function buildOffice(c) {
  const uph = upholsteryMaterial(c.material, c.color);
  const swivel = new THREE.Group();
  const base = fiveStarBase(c.wheel, 'black');
  base.add(gasLift(0.4));

  // 椅面
  const seat = mesh(new RoundedBoxGeometry(0.52, 0.09, 0.5, 4, 0.04), uph, 0, 0.47, 0.01);
  swivel.add(seat);
  {
    const st = stitchLoop(0.52, 0.5, 0.045, seamMaterial());
    st.rotation.x = -Math.PI / 2;
    st.position.set(0, 0.5155, 0.01);
    swivel.add(st);
    // 座墊前沿圓弧收邊
    const lip = mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.46, 12), uph, 0, 0.455, 0.255);
    lip.rotation.z = Math.PI / 2;
    swivel.add(lip);
  }
  const plate = mesh(new RoundedBoxGeometry(0.22, 0.04, 0.26, 2, 0.01), shared.blackPlastic(), 0, 0.415, -0.02);
  swivel.add(plate);
  // 椅背：略後仰，帶弧度
  const back = new THREE.Group();
  back.position.set(0, 0.5, -0.24);
  back.rotation.x = -0.1;
  const isMesh = c.material === 'mesh';
  const backPanel = mesh(new RoundedBoxGeometry(0.47, 0.52, isMesh ? 0.035 : 0.08, 4, isMesh ? 0.015 : 0.035), uph, 0, 0.3, 0);
  back.add(backPanel);
  if (!isMesh) {
    const st = stitchLoop(0.47, 0.52, 0.035, seamMaterial());
    st.position.set(0, 0.3, 0.0405);
    back.add(st);
    // 橫向縫線，模擬皮革分片
    for (const yy of [0.2, 0.4]) {
      const ln = mesh(new THREE.CylinderGeometry(0.0016, 0.0016, 0.4, 5), seamMaterial(), 0, yy, 0.0405);
      ln.rotation.z = Math.PI / 2;
      back.add(ln);
    }
  } else {
    // 網布椅背：外框包邊
    const rim = pipingLoop(0.49, 0.54, 0.004, shared.blackPlastic());
    rim.position.set(0, 0.3, 0.0);
    back.add(rim);
  }
  // 腰靠（辦公椅常見的可調腰墊）
  if (!isMesh) back.add(mesh(new RoundedBoxGeometry(0.34, 0.09, 0.035, 3, 0.016), uph, 0, 0.12, 0.05));
  const frame = mesh(new RoundedBoxGeometry(0.5, 0.55, 0.02, 3, 0.01), shared.blackPlastic(), 0, 0.3, -0.035);
  if (isMesh) back.add(frame);
  else {
    // 椅背外殼
    back.add(mesh(new RoundedBoxGeometry(0.45, 0.5, 0.015, 3, 0.007), shared.darkPlastic(), 0, 0.3, -0.045));
  }
  swivel.add(back);
  // 背桿
  swivel.add(tube([[0, 0.42, -0.1], [0, 0.42, -0.28], [0, 0.58, -0.3]], 0.018, shared.blackPlastic()));
  // 扶手
  for (const s of [-1, 1]) {
    swivel.add(tube([[s * 0.2, 0.43, -0.1], [s * 0.27, 0.5, -0.08], [s * 0.28, 0.66, -0.06], [s * 0.28, 0.68, 0.08]], 0.014, shared.blackPlastic(), 16));
    swivel.add(mesh(new RoundedBoxGeometry(0.07, 0.025, 0.24, 2, 0.011), shared.darkPlastic(), s * 0.28, 0.69, 0.0));
  }
  // 調整桿
  swivel.add(tube([[0.08, 0.41, 0], [0.24, 0.4, 0.02]], 0.006, shared.chrome(), 6));
  return { base, swivel, seatTop: 0.515, backZ: -0.24, accessoryMount: { fan: [0, 1.06, -0.3], cup: [0.3, 0.7, 0.08], flag: [-0.2, 0.78, -0.3], coffee: [0.3, 0.7, 0.08], duck: [-0.28, 0.71, 0.09], horn: [0.28, 0.71, -0.06], umbrella: [0.24, 0.72, -0.3], lamp: [-0.24, 0.85, -0.29], jet: [0, 0.74, -0.32] } };
}

// ---------- 電競椅 ----------
function buildGaming(c) {
  const uph = upholsteryMaterial(c.material === 'mesh' ? 'leather' : c.material, c.color);
  const acc = accentMaterial(c.accent);
  const swivel = new THREE.Group();
  const base = fiveStarBase(c.wheel, 'black');
  base.add(gasLift(0.4));

  swivel.add(mesh(new RoundedBoxGeometry(0.54, 0.1, 0.52, 4, 0.045), uph, 0, 0.47, 0.02));
  {
    const st = stitchLoop(0.46, 0.52, 0.04, seamMaterial());
    st.rotation.x = -Math.PI / 2;
    st.position.set(0, 0.5205, 0.02);
    swivel.add(st);
  }
  // 座椅側翼
  for (const s of [-1, 1]) {
    const b = mesh(new RoundedBoxGeometry(0.08, 0.1, 0.46, 3, 0.035), acc, s * 0.27, 0.52, 0.02);
    b.rotation.z = s * -0.35;
    swivel.add(b);
  }
  swivel.add(mesh(new RoundedBoxGeometry(0.22, 0.04, 0.26, 2, 0.01), shared.blackPlastic(), 0, 0.41, -0.02));

  const back = new THREE.Group();
  back.position.set(0, 0.5, -0.25);
  back.rotation.x = -0.2;
  back.add(mesh(new RoundedBoxGeometry(0.46, 0.86, 0.09, 4, 0.04), uph, 0, 0.45, 0));
  {
    const st = stitchLoop(0.46, 0.86, 0.03, seamMaterial());
    st.position.set(0, 0.45, 0.0455);
    back.add(st);
  }
  // 背部兩側飾條
  for (const s of [-1, 1]) back.add(mesh(new RoundedBoxGeometry(0.06, 0.7, 0.1, 2, 0.025), acc, s * 0.15, 0.4, 0.005));
  // 側翼
  for (const s of [-1, 1]) {
    const w = mesh(new RoundedBoxGeometry(0.09, 0.72, 0.16, 3, 0.04), uph, s * 0.26, 0.4, 0.04);
    w.rotation.y = s * -0.35;
    back.add(w);
  }
  // 頭枕
  back.add(mesh(new RoundedBoxGeometry(0.28, 0.16, 0.11, 4, 0.05), acc, 0, 0.8, 0.05));
  // 腰枕
  back.add(mesh(new RoundedBoxGeometry(0.3, 0.12, 0.08, 3, 0.035), acc, 0, 0.2, 0.06));
  // 背面外殼
  back.add(mesh(new RoundedBoxGeometry(0.44, 0.84, 0.03, 3, 0.012), shared.blackPlastic(), 0, 0.45, -0.055));
  swivel.add(back);

  // 4D 扶手
  for (const s of [-1, 1]) {
    swivel.add(mesh(new RoundedBoxGeometry(0.035, 0.2, 0.05, 2, 0.012), shared.blackPlastic(), s * 0.31, 0.58, -0.02));
    swivel.add(mesh(new RoundedBoxGeometry(0.08, 0.035, 0.27, 2, 0.015), shared.darkPlastic(), s * 0.31, 0.69, 0.0));
  }
  return { base, swivel, seatTop: 0.52, backZ: -0.25, accessoryMount: { fan: [0, 1.42, -0.42], cup: [0.34, 0.71, 0.1], flag: [-0.2, 1.25, -0.4], coffee: [0.34, 0.71, 0.1], duck: [-0.31, 0.72, 0.1], horn: [0.31, 0.72, -0.05], umbrella: [0.27, 0.84, -0.38], lamp: [-0.25, 1.18, -0.38], jet: [0, 0.86, -0.42] } };
}

// ---------- 摺疊椅（裝上輪子）----------
function buildFolding(c) {
  const uph = upholsteryMaterial(c.material === 'mesh' ? 'plastic' : c.material, c.color);
  const swivel = new THREE.Group();
  const base = new THREE.Group();
  const frameMat = shared.brushedAlu();
  const casters = [];
  const hw = 0.22, fz = 0.21, bz = -0.2;
  // 腳：前腳與後腳交叉
  for (const s of [-1, 1]) {
    base.add(tube([[s * hw, 0.05, fz + 0.02], [s * hw, 0.44, bz + 0.02]], 0.012, frameMat, 4));
    base.add(tube([[s * hw, 0.05, bz - 0.04], [s * hw, 0.44, fz - 0.02], [s * hw, 0.92, bz - 0.08]], 0.012, frameMat, 8));
    for (const [x, z] of [[s * hw, fz + 0.02], [s * hw, bz - 0.04]]) {
      const cc = makeCaster(c.wheel, 0.03);
      cc.position.set(x, 0, z);
      base.add(cc);
      casters.push(cc);
    }
    // 橫桿
  }
  base.add(tube([[-hw, 0.2, 0.12], [hw, 0.2, 0.12]], 0.008, frameMat, 2));
  base.userData.casters = casters;

  swivel.add(mesh(new RoundedBoxGeometry(0.44, 0.035, 0.42, 3, 0.016), uph, 0, 0.455, 0.0));
  const back = new THREE.Group();
  back.position.set(0, 0.47, bz - 0.06);
  back.rotation.x = -0.08;
  back.add(mesh(new RoundedBoxGeometry(0.43, 0.3, 0.03, 3, 0.014), uph, 0, 0.28, 0));
  swivel.add(back);
  swivel.add(tube([[-hw, 0.92, bz - 0.08], [hw, 0.92, bz - 0.08]], 0.012, frameMat, 2));
  return { base, swivel, seatTop: 0.475, backZ: bz - 0.06, accessoryMount: { fan: [0, 0.97, bz - 0.1], cup: [hw + 0.02, 0.62, 0.05], flag: [-0.18, 0.92, bz - 0.1], coffee: [hw + 0.02, 0.62, 0.05], duck: [-hw, 0.93, bz - 0.08], horn: [hw, 0.93, bz - 0.08], umbrella: [hw + 0.01, 0.68, bz - 0.08], lamp: [-hw + 0.02, 0.92, bz - 0.08], jet: [0, 0.69, bz - 0.08] } };
}

// ---------- 單人沙發（裝上輪子）----------
// 厚坐墊、軟墊靠背、兩側圓潤扶手；底部是矮平台加四個滾輪。
// 坐墊高度與辦公椅接近（seatTop 0.515），騎士的腳才能照常踩地，不會穿進沙發。
function buildSofa(c) {
  const uph = upholsteryMaterial(c.material === 'mesh' ? 'fabric' : c.material, c.color);
  const acc = accentMaterial(c.accent);
  const swivel = new THREE.Group();
  const base = new THREE.Group();
  const casters = [];
  const frameMat = shared.darkPlastic();
  // 底部平台
  base.add(mesh(new RoundedBoxGeometry(0.8, 0.06, 0.68, 2, 0.02), frameMat, 0, 0.1, -0.02));
  for (const [x, z] of [[-0.35, 0.27], [0.35, 0.27], [-0.35, -0.31], [0.35, -0.31]]) {
    const cc = makeCaster(c.wheel, 0.034);
    cc.position.set(x, 0, z);
    base.add(cc);
    casters.push(cc);
  }
  base.userData.casters = casters;

  // 沙發底座（裙邊）
  swivel.add(mesh(new RoundedBoxGeometry(0.84, 0.24, 0.72, 3, 0.035), uph, 0, 0.25, -0.02));
  // 厚坐墊
  swivel.add(mesh(new RoundedBoxGeometry(0.56, 0.16, 0.56, 4, 0.06), uph, 0, 0.435, 0.03));
  {
    const st = stitchLoop(0.56, 0.56, 0.05, seamMaterial());
    st.rotation.x = -Math.PI / 2;
    st.position.set(0, 0.5155, 0.03);
    swivel.add(st);
    // 坐墊前沿圓弧
    const lip = mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.5, 12), uph, 0, 0.44, 0.3);
    lip.rotation.z = Math.PI / 2;
    swivel.add(lip);
  }
  // 兩側扶手：厚實圓角，頂面約 0.70，騎士雙手可放在上面
  for (const s of [-1, 1]) {
    swivel.add(mesh(new RoundedBoxGeometry(0.15, 0.34, 0.72, 3, 0.06), uph, s * 0.345, 0.53, -0.02));
    // 扶手頂端飾條
    const trim = mesh(new RoundedBoxGeometry(0.1, 0.012, 0.5, 2, 0.005), acc, s * 0.345, 0.699, 0.0);
    swivel.add(trim);
  }
  // 軟墊靠背：略後仰
  const back = new THREE.Group();
  back.position.set(0, 0.5, -0.3);
  back.rotation.x = -0.1;
  back.add(mesh(new RoundedBoxGeometry(0.56, 0.52, 0.17, 4, 0.07), uph, 0, 0.27, 0));
  {
    const st = stitchLoop(0.56, 0.52, 0.05, seamMaterial());
    st.position.set(0, 0.27, 0.086);
    back.add(st);
    // 靠背中央的鈕扣壓痕（沙發常見的拉扣）
    for (const [bx, by] of [[-0.13, 0.34], [0.13, 0.34], [-0.13, 0.2], [0.13, 0.2]]) {
      back.add(mesh(new THREE.SphereGeometry(0.014, 8, 6), seamMaterial(), bx, by, 0.084));
    }
  }
  swivel.add(back);
  // 背面外殼布面下緣飾條
  swivel.add(mesh(new RoundedBoxGeometry(0.8, 0.03, 0.02, 2, 0.008), acc, 0, 0.15, -0.375));

  return {
    base, swivel, seatTop: 0.515, backZ: -0.3,
    accessoryMount: {
      fan: [0, 1.05, -0.44],
      cup: [0.345, 0.705, 0.14],
      flag: [-0.2, 0.98, -0.45],
      coffee: [0.345, 0.705, 0.14],
      duck: [-0.345, 0.705, 0.14],
      horn: [0.345, 0.705, -0.12],
      umbrella: [0.25, 0.74, -0.46],
      lamp: [-0.25, 1.0, -0.42],
      jet: [0, 0.72, -0.45],
    },
  };
}

// ---------- 配件 ----------
function buildAccessory(kind, c) {
  const g = new THREE.Group();
  g.userData.kind = kind;
  if (kind === 'fan') {
    const stand = mesh(new THREE.CylinderGeometry(0.008, 0.012, 0.1, 10), shared.darkPlastic(), 0, -0.05, 0);
    g.add(stand);
    g.add(mesh(new THREE.CylinderGeometry(0.035, 0.04, 0.015, 16), shared.darkPlastic(), 0, -0.1, 0));
    const motor = mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.05, 14), new THREE.MeshStandardMaterial({ color: 0xe8e8ea, roughness: 0.4 }), 0, 0.02, -0.02);
    motor.rotation.x = Math.PI / 2;
    g.add(motor);
    const blades = new THREE.Group();
    const bm = new THREE.MeshPhysicalMaterial({ color: 0x9fd3e8, roughness: 0.2, transparent: true, opacity: 0.85, side: THREE.DoubleSide });
    for (let i = 0; i < 3; i++) {
      const b = mesh(new THREE.SphereGeometry(0.05, 12, 8), bm);
      b.scale.set(0.45, 1, 0.08);
      const holder = new THREE.Group();
      holder.rotation.z = (i / 3) * Math.PI * 2;
      b.position.y = 0.045;
      b.rotation.y = 0.5;
      holder.add(b);
      blades.add(holder);
    }
    blades.position.set(0, 0.02, 0.012);
    g.add(blades);
    const cage = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.004, 6, 32), shared.chrome());
    cage.position.set(0, 0.02, 0.012);
    g.add(cage);
    for (let i = 0; i < 6; i++) {
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.0015, 0.0015, 0.2, 4), shared.chrome());
      bar.position.set(0, 0.02, 0.014);
      bar.rotation.z = (i / 6) * Math.PI;
      g.add(bar);
    }
    g.add(mesh(new THREE.SphereGeometry(0.014, 10, 8), shared.chrome(), 0, 0.02, 0.018));
    g.userData.spin = blades;
  } else if (kind === 'cup') {
    const holder = mesh(new THREE.CylinderGeometry(0.048, 0.042, 0.08, 20, 1, true), shared.blackPlastic(), 0, -0.02, 0);
    holder.material = holder.material.clone(); holder.material.side = THREE.DoubleSide;
    g.add(holder);
    // 珍奶杯
    const cupMat = new THREE.MeshPhysicalMaterial({ color: 0xf4efe4, roughness: 0.15, transmission: 0.6, thickness: 0.01, transparent: true, opacity: 0.75 });
    const cup = mesh(new THREE.CylinderGeometry(0.04, 0.03, 0.13, 20), cupMat, 0, 0.03, 0);
    g.add(cup);
    const tea = mesh(new THREE.CylinderGeometry(0.037, 0.029, 0.09, 20), new THREE.MeshPhysicalMaterial({ color: 0xb98a55, roughness: 0.3 }), 0, 0.02, 0);
    g.add(tea);
    const pearls = new THREE.InstancedMesh(new THREE.SphereGeometry(0.006, 8, 6), new THREE.MeshStandardMaterial({ color: 0x1a0f0a, roughness: 0.35 }), 14);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < 14; i++) {
      const a = Math.random() * Math.PI * 2, rr = Math.random() * 0.022;
      dummy.position.set(Math.cos(a) * rr, -0.018 + Math.random() * 0.012, Math.sin(a) * rr);
      dummy.updateMatrix();
      pearls.setMatrixAt(i, dummy.matrix);
    }
    g.add(pearls);
    const lid = mesh(new THREE.CylinderGeometry(0.043, 0.043, 0.008, 20), new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.2, transparent: true, opacity: 0.6 }), 0, 0.098, 0);
    g.add(lid);
    const straw = mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.12, 10), new THREE.MeshPhysicalMaterial({ color: 0xd63b6a, roughness: 0.3 }), 0.008, 0.14, 0);
    straw.rotation.z = -0.15;
    g.add(straw);
  } else if (kind === 'flag') {
    const pole = mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.6, 8), shared.chrome(), 0, 0.3, 0);
    g.add(pole);
    if (!flagTexShared) flagTexShared = (() => {
      const cv = document.createElement('canvas'); cv.width = 128; cv.height = 80;
      const gg = cv.getContext('2d');
      for (let y = 0; y < 4; y++) for (let x = 0; x < 6; x++) { gg.fillStyle = (x + y) % 2 ? '#111' : '#fff'; gg.fillRect(x * 22, y * 20, 22, 20); }
      const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
    })();
    const flagTex = flagTexShared;
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.26, 0.16, 10, 4), new THREE.MeshStandardMaterial({ map: flagTex, side: THREE.DoubleSide, roughness: 0.8 }));
    flag.position.set(0.13, 0.5, 0);
    flag.castShadow = true;
    g.add(flag);
    g.userData.flag = flag;
    g.userData.flagBase = flag.geometry.attributes.position.array.slice();
  } else if (kind === 'coffee') {
    // 手搖咖啡組：不鏽鋼隨行保溫杯 + 矽膠防燙套 + 側掛架
    const holder = mesh(new THREE.CylinderGeometry(0.044, 0.039, 0.085, 20, 1, true), shared.blackPlastic(), 0, -0.02, 0);
    holder.material = holder.material.clone(); holder.material.side = THREE.DoubleSide;
    g.add(holder);
    g.add(mesh(new THREE.CylinderGeometry(0.035, 0.029, 0.145, 22), shared.brushedAlu(), 0, 0.036, 0));
    g.add(mesh(new THREE.CylinderGeometry(0.036, 0.033, 0.062, 22), cached('coffeeGrip', () => new THREE.MeshStandardMaterial({ color: 0x2c2018, roughness: 0.85 })), 0, 0.03, 0));
    g.add(mesh(new THREE.CylinderGeometry(0.037, 0.036, 0.022, 22), shared.blackPlastic(), 0, 0.114, 0));
    g.add(mesh(new THREE.BoxGeometry(0.018, 0.01, 0.022), shared.blackPlastic(), 0, 0.128, 0.018));
  } else if (kind === 'duck') {
    // 亮面黃色橡膠小鴨（附固定夾具）
    g.add(mesh(new THREE.CylinderGeometry(0.028, 0.03, 0.02, 16), shared.blackPlastic(), 0, -0.01, 0));
    const duckMat = cached('duckYellow', () => new THREE.MeshPhysicalMaterial({ color: 0xf4c41f, roughness: 0.28, clearcoat: 0.65, clearcoatRoughness: 0.2 }));
    const beakMat = cached('duckBeak', () => new THREE.MeshPhysicalMaterial({ color: 0xe3621d, roughness: 0.35, clearcoat: 0.4 }));
    const body = mesh(new THREE.SphereGeometry(0.044, 18, 14), duckMat, 0, 0.028, 0);
    body.scale.set(0.92, 0.78, 1.15);
    g.add(body);
    const tail = mesh(new THREE.ConeGeometry(0.022, 0.042, 12), duckMat, 0, 0.046, -0.048);
    tail.rotation.x = -0.75;
    g.add(tail);
    const head = mesh(new THREE.SphereGeometry(0.032, 18, 14), duckMat, 0, 0.072, 0.024);
    g.add(head);
    const beak = mesh(new THREE.SphereGeometry(0.018, 12, 10), beakMat, 0, 0.068, 0.056);
    beak.scale.set(1.0, 0.45, 1.1);
    g.add(beak);
    for (const s of [-1, 1]) {
      g.add(mesh(new THREE.SphereGeometry(0.0045, 8, 8), shared.blackPlastic(), s * 0.016, 0.082, 0.049));
      const wing = mesh(new THREE.SphereGeometry(0.024, 12, 10), duckMat, s * 0.036, 0.032, -0.005);
      wing.scale.set(0.4, 0.7, 1.1);
      g.add(wing);
    }
  } else if (kind === 'horn') {
    // 復古鍍鉻按壓喇叭
    const bracket = mesh(new THREE.BoxGeometry(0.018, 0.045, 0.022), shared.blackPlastic(), 0, -0.018, 0);
    g.add(bracket);
    const hornTube = mesh(new THREE.CylinderGeometry(0.038, 0.01, 0.14, 20), shared.chrome(), 0, 0.025, 0.04);
    hornTube.rotation.x = Math.PI / 2 - 0.12;
    g.add(hornTube);
    const rim = mesh(new THREE.TorusGeometry(0.038, 0.004, 8, 24), shared.chrome(), 0, 0.033, 0.11);
    g.add(rim);
    const bulb = mesh(new THREE.SphereGeometry(0.028, 16, 12), shared.rubber(), 0, 0.016, -0.042);
    bulb.scale.set(0.95, 0.95, 1.25);
    g.add(bulb);
    const collar = mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.012, 14), shared.chrome(), 0, 0.02, -0.018);
    collar.rotation.x = Math.PI / 2;
    g.add(collar);
  } else if (kind === 'umbrella') {
    // 折疊晴雨傘（魔鬼氈綁在椅背側面）
    const umb = new THREE.Group();
    umb.rotation.z = 0.22;
    umb.add(mesh(new THREE.CylinderGeometry(0.026, 0.024, 0.34, 16), cached('umbNavy', () => new THREE.MeshStandardMaterial({ color: 0x1e2c44, roughness: 0.78 })), 0, 0.02, 0));
    umb.add(mesh(new THREE.CylinderGeometry(0.027, 0.027, 0.024, 16), shared.blackPlastic(), 0, 0.08, 0));
    umb.add(mesh(new THREE.CylinderGeometry(0.027, 0.027, 0.024, 16), shared.blackPlastic(), 0, -0.05, 0));
    umb.add(mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.06, 8), shared.chrome(), 0, 0.21, 0));
    umb.add(mesh(new THREE.CylinderGeometry(0.014, 0.013, 0.07, 14), cached('woodHandle', () => new THREE.MeshStandardMaterial({ color: 0x5c3c24, roughness: 0.55 })), 0, 0.26, 0));
    umb.add(mesh(new THREE.SphereGeometry(0.014, 12, 10), shared.blackPlastic(), 0, -0.155, 0));
    g.add(umb);
  } else if (kind === 'lamp') {
    // 夾式金屬小檯燈（暖色 LED 燈泡）
    g.add(mesh(new RoundedBoxGeometry(0.045, 0.036, 0.06, 2, 0.008), shared.blackPlastic(), 0, -0.01, 0));
    g.add(tube([[0, 0.005, 0], [0, 0.14, -0.05], [0, 0.24, 0.05], [0, 0.21, 0.11]], 0.006, shared.brushedAlu(), 16));
    g.add(mesh(new THREE.SphereGeometry(0.012, 10, 8), shared.blackPlastic(), 0, 0.14, -0.05));
    const shade = new THREE.Mesh(
      new THREE.ConeGeometry(0.055, 0.072, 20, 1, true),
      shared.blackPlastic().clone()
    );
    shade.material.side = THREE.DoubleSide;
    shade.position.set(0, 0.185, 0.125);
    shade.rotation.x = 0.55;
    shade.castShadow = true;
    g.add(shade);
    const bulbMat = new THREE.MeshStandardMaterial({ color: 0xfff0c8, emissive: 0xffd27d, emissiveIntensity: 1.5, roughness: 0.2 });
    g.add(mesh(new THREE.SphereGeometry(0.02, 12, 10), bulbMat, 0, 0.175, 0.128));
  } else if (kind === 'jet') {
    // DIY 雙鋼瓶裝飾噴射筒（純外觀，不影響速度與推進）
    const tankMat = cached('jetTank', () => new THREE.MeshStandardMaterial({ color: 0xbac0c7, metalness: 0.92, roughness: 0.28 }));
    const valveRed = cached('jetValve', () => new THREE.MeshPhysicalMaterial({ color: 0xb52b22, roughness: 0.32, clearcoat: 0.5 }));
    const glowMat = new THREE.MeshStandardMaterial({ color: 0x7fd8ff, emissive: 0x38b6ff, emissiveIntensity: 0.85, roughness: 0.2 });
    // 固定背架
    g.add(mesh(new RoundedBoxGeometry(0.28, 0.036, 0.022, 2, 0.006), shared.blackPlastic(), 0, 0.08, 0.01));
    g.add(mesh(new RoundedBoxGeometry(0.28, 0.036, 0.022, 2, 0.006), shared.blackPlastic(), 0, -0.07, 0.01));
    for (const s of [-1, 1]) {
      const tx = s * 0.085;
      // 主鋼瓶
      g.add(mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.27, 22), tankMat, tx, 0.01, -0.055));
      g.add(mesh(new THREE.SphereGeometry(0.052, 20, 12), tankMat, tx, 0.145, -0.055));
      // 束帶
      g.add(mesh(new THREE.TorusGeometry(0.054, 0.005, 8, 24), shared.chrome(), tx, 0.08, -0.055).rotateX(Math.PI / 2));
      g.add(mesh(new THREE.TorusGeometry(0.054, 0.005, 8, 24), shared.chrome(), tx, -0.07, -0.055).rotateX(Math.PI / 2));
      // 閥門紅環
      g.add(mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.032, 16), valveRed, tx, 0.198, -0.055));
      // 裝飾噴嘴
      g.add(mesh(new THREE.CylinderGeometry(0.036, 0.054, 0.068, 20), shared.darkPlastic(), tx, -0.155, -0.055));
      const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.031, 0.031, 0.012, 18), glowMat);
      ring.position.set(tx, -0.186, -0.055);
      g.add(ring);
    }
    // 中央簡易壓力錶 + 編織軟管
    g.add(mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.014, 16), shared.chrome(), 0, 0.16, -0.045).rotateX(Math.PI / 2));
    g.add(mesh(new THREE.CircleGeometry(0.016, 14), cached('gaugeFace', () => new THREE.MeshStandardMaterial({ color: 0xf4f0e4, roughness: 0.4 })), 0, 0.16, -0.053).rotateY(Math.PI));
    g.add(tube([[-0.085, 0.21, -0.055], [0, 0.24, -0.055], [0.085, 0.21, -0.055]], 0.006, shared.rubber(), 12));
    g.userData.jetGlow = glowMat;
  }
  return g;
}

// ---------- 騎士 ----------
function riderMaterials(shirt) {
  return {
    skin: cached('skin', () => new THREE.MeshPhysicalMaterial({ color: 0xd9a684, roughness: 0.55, sheen: 0.3, sheenColor: new THREE.Color(0xffc9a8) })),
    shirt: cached('shirt-' + shirt, () => { const m = clothTexture(); return new THREE.MeshStandardMaterial({ color: new THREE.Color(shirt), map: m, roughness: 0.9 }); }),
    pants: cached('pants', () => { const m = clothTexture(); return new THREE.MeshStandardMaterial({ color: 0x2a3140, map: m, roughness: 0.92 }); }),
    shoes: cached('shoes', () => new THREE.MeshStandardMaterial({ color: 0xe9e9ea, roughness: 0.6 })),
    sole: cached('sole', () => new THREE.MeshStandardMaterial({ color: 0x2b2b2b, roughness: 0.8 })),
    hair: cached('hair', () => new THREE.MeshStandardMaterial({ color: 0x1c1512, roughness: 0.75 })),
  };
}

function capsule(r, len, mat) {
  return mesh(new THREE.CapsuleGeometry(r, len, 6, 14), mat);
}

// 以兩點之間放置膠囊（肢體）
function limb(a, b, r, mat) {
  const va = new THREE.Vector3(...a), vb = new THREE.Vector3(...b);
  const len = va.distanceTo(vb);
  const m = capsule(r, Math.max(0.001, len - r * 0.6), mat);
  m.position.copy(va).add(vb).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vb.clone().sub(va).normalize());
  return m;
}

function buildRider(c, seatTop, type, variant) {
  const real = createRealisticRider(seatTop, variant, {
    shirtColor: c.riderColor || '#3b5b8c',
    pantsColor: c.pantsColor || '',
    shoesColor: c.shoesColor || '',
    helmet: c.helmet || 'none',
    helmetColor: c.helmetColor || '#24272c',
    autoRider: !!RIDERS[variant]?.autoThrottle,
    lowSeat: type === 'skateboard',
  }, c.backrestFront === false);
  if (real) return real;
  const M = riderMaterials(c.riderColor || '#3b5b8c');
  const rider = new THREE.Group();
  const upper = new THREE.Group(); // 上半身，可前後傾
  rider.add(upper);
  const hipY = seatTop + 0.1;
  // 骨盆
  const pelvis = capsule(0.13, 0.12, M.pants);
  pelvis.rotation.z = Math.PI / 2;
  pelvis.scale.set(1, 1, 0.85);
  pelvis.position.set(0, hipY, -0.02);
  upper.add(pelvis);
  // 軀幹
  const torso = capsule(0.15, 0.26, M.shirt);
  torso.scale.set(1.08, 1, 0.78);
  torso.position.set(0, hipY + 0.27, -0.03);
  torso.rotation.x = 0.06;
  upper.add(torso);
  // 肩膀
  const sh = capsule(0.075, 0.3, M.shirt);
  sh.rotation.z = Math.PI / 2;
  sh.position.set(0, hipY + 0.42, -0.03);
  upper.add(sh);
  // 脖子與頭
  upper.add(mesh(new THREE.CylinderGeometry(0.045, 0.05, 0.08, 12), M.skin, 0, hipY + 0.5, -0.02));
  const head = mesh(new THREE.SphereGeometry(0.105, 24, 18), M.skin, 0, hipY + 0.61, -0.01);
  head.scale.set(0.92, 1.12, 1.0);
  upper.add(head);
  const hair = mesh(new THREE.SphereGeometry(0.11, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.55), M.hair, 0, hipY + 0.625, -0.015);
  hair.scale.set(0.94, 1.1, 1.02);
  upper.add(hair);
  // 耳朵
  for (const s of [-1, 1]) upper.add(mesh(new THREE.SphereGeometry(0.025, 10, 8), M.skin, s * 0.098, hipY + 0.6, -0.01));
  // 手臂：往前握住想像中的方向盤/扶手
  const armY = hipY + 0.41;
  const handZ = type === 'folding' ? 0.2 : 0.22;
  const handY = type === 'folding' || type === 'skateboard' ? seatTop + 0.2 : 0.74;
  const handX = type === 'folding' ? 0.2 : 0.27;
  for (const s of [-1, 1]) {
    const shoulder = [s * 0.21, armY, -0.03];
    const elbow = [s * (handX + 0.05), armY - 0.2, 0.06];
    const hand = [s * handX * 0.8, handY, handZ + 0.1];
    upper.add(limb(shoulder, elbow, 0.048, M.shirt));
    upper.add(limb(elbow, hand, 0.04, M.skin));
    const h = mesh(new THREE.SphereGeometry(0.045, 12, 10), M.skin, ...hand);
    h.scale.set(0.9, 0.8, 1.2);
    upper.add(h);
  }
  // 腿
  for (const s of [-1, 1]) {
    const hip = [s * 0.1, hipY - 0.02, 0.02];
    const skate = type === 'skateboard';
    const fx = skate ? s * 0.30 : s * 0.12;
    const knee = skate ? [s * 0.28, seatTop + 0.20, 0.30] : [s * 0.13, seatTop - 0.02, 0.36];
    const ankle = [fx, 0.12, skate ? 0.42 : 0.34];
    rider.add(limb(hip, knee, 0.07, M.pants));
    rider.add(limb(knee, ankle, 0.055, M.pants));
    const shoe = mesh(new RoundedBoxGeometry(0.1, 0.07, 0.25, 3, 0.03), M.shoes, fx, 0.065, ankle[2] + 0.07);
    rider.add(shoe);
    rider.add(mesh(new RoundedBoxGeometry(0.105, 0.025, 0.26, 2, 0.01), M.sole, fx, 0.02, ankle[2] + 0.07));
  }
  rider.userData.upper = upper;
  return rider;
}

// 滑板配件都固定在騎士身後的板面上
function adaptSkateAccessory(accessory, c) {
  if (c.accessory === 'jet') {
    // 雙鋼瓶縮小後立在騎士身後，噴嘴朝下固定於板面支架
    accessory.scale.setScalar(0.62);
    accessory.position.set(0, skateSurface(-0.32) + 0.192 * 0.62, -0.275);
  } else if (c.accessory === 'umbrella') {
    // 折傘橫放在後板
    const umb = accessory.children[0];
    umb.rotation.set(0, 0, Math.PI / 2);
    umb.scale.setScalar(0.62);
    accessory.position.set(0, skateSurface(-0.36) + 0.020, -0.36);
  } else if (c.accessory === 'horn') {
    accessory.rotation.y = Math.PI;
  }
}

export function buildChair(custom, { withRider = true, riderVariant } = {}) {
  const c = custom;
  let parts;
  if (c.chairType === 'gaming') parts = buildGaming(c);
  else if (c.chairType === 'folding') parts = buildFolding(c);
  else if (c.chairType === 'sofa') parts = buildSofa(c);
  else parts = buildExtraChair(c.chairType, c, { THREE, mesh, shared, cached, fiveStarBase, gasLift, makeCaster, tube, stitchLoop, seamMaterial, upholsteryMaterial, meshFabricTexture }) || buildOffice(c);

  const root = new THREE.Group();
  const lean = new THREE.Group();
  root.add(lean);
  lean.add(parts.base);
  // 上半部搖擺：椅腳與輪子留在 lean 下保持貼地；椅面、椅背、騎士放在 sway 下，
  // 以氣壓棒頂端（椅面下方）為支點左右搖，輪子不會跟著轉進地面。
  const sway = new THREE.Group();
  const pivotY = c.chairType === 'skateboard' ? 0.07 : c.chairType === 'folding' ? 0.44 : 0.4;
  sway.position.y = pivotY;
  parts.swivel.position.y = -pivotY;
  sway.add(parts.swivel);
  lean.add(sway);
  const seatPad = buildSeatPad(c.seatPad, c.chairType, c, parts.seatTop);
  if (seatPad) parts.swivel.add(seatPad);
  const backStyle = buildBackStyle(c.backStyle, c.chairType, c);
  if (backStyle) parts.swivel.add(backStyle);
  let rider = null;
  if (withRider) {
    const rv = riderVariant !== undefined ? riderVariant : (c.riderIndex ?? 0);
    rider = buildRider(c, parts.seatTop, c.chairType, rv);
    parts.swivel.add(rider);
  }
  let accessory = null;
  if (c.accessory && c.accessory !== 'none') {
    accessory = buildAccessory(c.accessory, c);
    const m = parts.accessoryMount[c.accessory] || parts.accessoryMount.fan;
    accessory.position.set(...m);
    if (c.chairType === 'skateboard') adaptSkateAccessory(accessory, c);
    parts.swivel.add(accessory);
  }
  root.userData = { animate: parts.animate || null, lean, sway, swayFactor: SWAY_FACTOR[c.chairType] ?? SWAY_FACTOR.office, base: parts.base, swivel: parts.swivel, rider, accessory, seatPad, backStyle, casters: parts.base.userData.casters || [], backrestFront: c.backrestFront !== false };
  if (parts.skateWheels) {
    root.userData.groundParts = parts.skateWheels;
    root.userData.nitroMount = { y: SKATE_TOP, tailLift: 0.095, z: -0.675, x: 0.075 };
  }
  return root;
}

export function disposeObject(obj) {
  obj.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
  });
}
