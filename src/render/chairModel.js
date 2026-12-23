import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { pbrSet, meshFabricTexture, clothTexture } from './assets.js';
import { createRealisticRider } from './riders.js';

// 椅子模型：局部座標 +Z 為前方，Y 向上，原點在地面中央。
// 結構：root > lean（保留，不再傾斜）> [base（椅腳與輪子，永遠貼地）, sway（上半部依椅子類型左右搖）> swivel（椅面，會慣性旋轉）> rider]

// 上半部左右搖的幅度倍率：電競椅椅背高、搖得明顯；辦公椅較硬，只小幅搖；摺疊椅是剛性骨架，不搖。
export const SWAY_FACTOR = { gaming: 1.0, office: 0.45, folding: 0 };

const matCache = new Map();
let flagTexShared = null;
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
  return { base, swivel, seatTop: 0.515, backZ: -0.24, accessoryMount: { fan: [0, 1.06, -0.3], cup: [0.3, 0.7, 0.08], flag: [-0.2, 0.78, -0.3] } };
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
  return { base, swivel, seatTop: 0.52, backZ: -0.25, accessoryMount: { fan: [0, 1.42, -0.42], cup: [0.34, 0.71, 0.1], flag: [-0.2, 1.25, -0.4] } };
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
  return { base, swivel, seatTop: 0.475, backZ: bz - 0.06, accessoryMount: { fan: [0, 0.97, bz - 0.1], cup: [hw + 0.02, 0.62, 0.05], flag: [-0.18, 0.92, bz - 0.1] } };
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
  const real = createRealisticRider(seatTop, variant, c.riderColor || '#3b5b8c');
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
  const handY = type === 'folding' ? seatTop + 0.2 : 0.74;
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
    const knee = [s * 0.13, seatTop - 0.02, 0.36];
    const ankle = [s * 0.12, 0.12, 0.34];
    rider.add(limb(hip, knee, 0.07, M.pants));
    rider.add(limb(knee, ankle, 0.055, M.pants));
    const shoe = mesh(new RoundedBoxGeometry(0.1, 0.07, 0.25, 3, 0.03), M.shoes, s * 0.12, 0.065, 0.41);
    rider.add(shoe);
    rider.add(mesh(new RoundedBoxGeometry(0.105, 0.025, 0.26, 2, 0.01), M.sole, s * 0.12, 0.02, 0.41));
  }
  rider.userData.upper = upper;
  return rider;
}

export function buildChair(custom, { withRider = true, riderVariant } = {}) {
  const c = custom;
  let parts;
  if (c.chairType === 'gaming') parts = buildGaming(c);
  else if (c.chairType === 'folding') parts = buildFolding(c);
  else parts = buildOffice(c);

  const root = new THREE.Group();
  const lean = new THREE.Group();
  root.add(lean);
  lean.add(parts.base);
  // 上半部搖擺：椅腳與輪子留在 lean 下保持貼地；椅面、椅背、騎士放在 sway 下，
  // 以氣壓棒頂端（椅面下方）為支點左右搖，輪子不會跟著轉進地面。
  const sway = new THREE.Group();
  const pivotY = c.chairType === 'folding' ? 0.44 : 0.4;
  sway.position.y = pivotY;
  parts.swivel.position.y = -pivotY;
  sway.add(parts.swivel);
  lean.add(sway);
  let rider = null;
  if (withRider) {
    rider = buildRider(c, parts.seatTop, c.chairType, riderVariant);
    parts.swivel.add(rider);
  }
  let accessory = null;
  if (c.accessory && c.accessory !== 'none') {
    accessory = buildAccessory(c.accessory, c);
    const m = parts.accessoryMount[c.accessory] || parts.accessoryMount.fan;
    accessory.position.set(...m);
    if (c.accessory === 'cup') parts.swivel.add(accessory);
    else parts.swivel.add(accessory);
  }
  root.userData = { lean, sway, swayFactor: SWAY_FACTOR[c.chairType] ?? SWAY_FACTOR.office, base: parts.base, swivel: parts.swivel, rider, accessory, casters: parts.base.userData.casters || [] };
  return root;
}

export function disposeObject(obj) {
  obj.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
  });
}
