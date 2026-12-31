import { buildSkateboard } from './skateboard.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
// 電競椅同性能外觀款的 3D 模型：主管皮椅、理髮椅、人體工學網椅、電腦桌附椅、按摩椅、王座椅。
// 局部座標與其他椅子相同：+Z 前方、Y 向上、原點在地面中央。
// 坐墊高度一律與電競椅相同（seatTop 0.52），騎士坐姿與踩地動作不需另外調整。
// 椅子本身的配色是各款的招牌外觀（固定色）；玩家選的材質用在坐墊／椅背上，選的顏色只做輕微染色，
// 配件、頭盔、椅背／座墊改裝照常套用。

const SEAT_TOP = 0.52;

export function buildExtraChair(type, c, h) {
  switch (type) {
    case 'executive': return buildExecutive(c, h);
    case 'barber': return buildBarber(c, h);
    case 'ergonomic': return buildErgonomic(c, h);
    case 'deskchair': return buildDeskChair(c, h);
    case 'massage': return buildMassage(c, h);
    case 'throne': return buildThrone(c, h);
    case 'skateboard': return buildSkateboard(c, h);
    default: return null;
  }
}

// 玩家顏色的輕微染色：預設黑色時維持招牌色，其他顏色往該色偏移 35%
function tinted(hex, c, h, amount = 0.35) {
  const col = new h.THREE.Color(hex);
  const pick = typeof c.color === 'string' ? c.color.toLowerCase() : '';
  if (pick && pick !== '#1b1b1d') col.lerp(new h.THREE.Color(pick), amount);
  return '#' + col.getHexString();
}

function uph(c, h, hex, fallbackMaterial = 'leather') {
  const m = c.material && c.material !== 'mesh' ? c.material : fallbackMaterial;
  return h.upholsteryMaterial(m, tinted(hex, c, h));
}

function decorMats(h) {
  const { THREE, cached, shared } = h;
  return {
    wood: cached('xcWood', () => new THREE.MeshPhysicalMaterial({ color: 0x6b3f22, roughness: 0.42, clearcoat: 0.45, clearcoatRoughness: 0.3 })),
    darkWood: cached('xcDarkWood', () => new THREE.MeshPhysicalMaterial({ color: 0x3e2414, roughness: 0.5, clearcoat: 0.3 })),
    gold: cached('xcGold', () => new THREE.MeshStandardMaterial({ color: 0xd9ae45, metalness: 1.0, roughness: 0.26 })),
    velvetRed: cached('xcVelvet', () => new THREE.MeshPhysicalMaterial({ color: 0x8e1424, roughness: 0.92, sheen: 1.0, sheenRoughness: 0.55, sheenColor: new THREE.Color(0xff6a78) })),
    leatherBlack: cached('xcBlackLeather', () => new THREE.MeshPhysicalMaterial({ color: 0x17171a, roughness: 0.42, clearcoat: 0.55, clearcoatRoughness: 0.28 })),
    barberRed: cached('xcBarberRed', () => new THREE.MeshPhysicalMaterial({ color: 0xb3202a, roughness: 0.38, clearcoat: 0.6, clearcoatRoughness: 0.25 })),
    barberWhite: cached('xcBarberWhite', () => new THREE.MeshPhysicalMaterial({ color: 0xeeeae2, roughness: 0.36, clearcoat: 0.6, clearcoatRoughness: 0.25 })),
    massageBrown: cached('xcMassage', () => new THREE.MeshPhysicalMaterial({ color: 0x4a2e22, roughness: 0.5, clearcoat: 0.4, clearcoatRoughness: 0.35 })),
    buttonRed: cached('xcBtnRed', () => new THREE.MeshStandardMaterial({ color: 0xd23a32, roughness: 0.4 })),
    buttonBlue: cached('xcBtnBlue', () => new THREE.MeshStandardMaterial({ color: 0x3a78d2, roughness: 0.4 })),
    buttonGreen: cached('xcBtnGreen', () => new THREE.MeshStandardMaterial({ color: 0x3aa35a, roughness: 0.4 })),
    screen: cached('xcScreen', () => new THREE.MeshStandardMaterial({ color: 0x1d3f6e, emissive: 0x2f6fd0, emissiveIntensity: 0.55, roughness: 0.25 })),
    keys: cached('xcKeys', () => new THREE.MeshStandardMaterial({ color: 0x2a2c31, roughness: 0.6 })),
    poleRed: cached('xcPoleRed', () => new THREE.MeshStandardMaterial({ color: 0xd42a2a, roughness: 0.35 })),
    poleBlue: cached('xcPoleBlue', () => new THREE.MeshStandardMaterial({ color: 0x2456c8, roughness: 0.35 })),
    white: cached('xcWhite', () => new THREE.MeshStandardMaterial({ color: 0xf2f0ea, roughness: 0.4 })),
    meshDark: cached('xcMeshDark', () => {
      const t = h.meshFabricTexture().clone();
      t.repeat.set(7, 7);
      return new THREE.MeshPhysicalMaterial({ color: 0x2b2e34, map: t, roughness: 0.92, sheen: 0.5, sheenRoughness: 0.8, side: THREE.DoubleSide });
    }),
    chrome: shared.chrome,
    alu: shared.brushedAlu,
    black: shared.blackPlastic,
    dark: shared.darkPlastic,
  };
}

function gamingMounts(over = {}) {
  return {
    fan: [0, 1.42, -0.42], cup: [0.34, 0.71, 0.1], flag: [-0.2, 1.25, -0.4], coffee: [0.34, 0.71, 0.1],
    duck: [-0.31, 0.72, 0.1], horn: [0.31, 0.72, -0.05], umbrella: [0.27, 0.84, -0.38], lamp: [-0.25, 1.18, -0.38],
    jet: [0, 0.86, -0.42],
    ...over,
  };
}

// ---------- 主管皮椅 ----------
function buildExecutive(c, h) {
  const { THREE, mesh, shared, fiveStarBase, gasLift, stitchLoop, seamMaterial } = h;
  const M = decorMats(h);
  const leather = uph(c, h, '#1a1a1d');
  const swivel = new THREE.Group();
  const base = fiveStarBase(c.wheel, 'black');
  base.add(gasLift(0.4));

  swivel.add(mesh(new THREE.BoxGeometry(0.24, 0.04, 0.26), shared.blackPlastic(), 0, 0.41, -0.02));
  swivel.add(mesh(new RoundedBox(THREE, 0.58, 0.12, 0.54, 0.05), leather, 0, 0.465, 0.02));
  const st = stitchLoop(0.5, 0.5, 0.04, seamMaterial());
  st.rotation.x = -Math.PI / 2;
  st.position.set(0, 0.526, 0.02);
  swivel.add(st);

  // 高椅背：厚實皮革，橫向分片縫線，頂端微後仰
  const back = new THREE.Group();
  back.position.set(0, 0.5, -0.25);
  back.rotation.x = -0.16;
  back.add(mesh(new RoundedBox(THREE, 0.56, 0.92, 0.12, 0.05), leather, 0, 0.48, 0));
  for (const yy of [0.3, 0.56]) {
    const ln = mesh(new THREE.CylinderGeometry(0.002, 0.002, 0.46, 5), seamMaterial(), 0, yy, 0.061);
    ln.rotation.z = Math.PI / 2;
    back.add(ln);
  }
  // 直向縫線分出中央軟墊
  for (const s of [-1, 1]) back.add(mesh(new THREE.CylinderGeometry(0.002, 0.002, 0.8, 5), seamMaterial(), s * 0.17, 0.46, 0.061));
  // 背面木質外殼
  back.add(mesh(new RoundedBox(THREE, 0.54, 0.9, 0.025, 0.012), M.darkWood, 0, 0.48, -0.07));
  swivel.add(back);

  // 木質扶手：木扶手面 + 木支柱
  for (const s of [-1, 1]) {
    swivel.add(mesh(new RoundedBox(THREE, 0.075, 0.035, 0.36, 0.014), M.wood, s * 0.325, 0.705, 0.0));
    swivel.add(mesh(new RoundedBox(THREE, 0.04, 0.2, 0.05, 0.012), M.wood, s * 0.325, 0.59, -0.1));
    swivel.add(mesh(new RoundedBox(THREE, 0.04, 0.16, 0.045, 0.012), M.wood, s * 0.325, 0.6, 0.13));
  }
  return {
    base, swivel, seatTop: SEAT_TOP,
    accessoryMount: gamingMounts({ fan: [0, 1.46, -0.4], flag: [-0.2, 1.3, -0.4], cup: [0.325, 0.725, 0.08], coffee: [0.325, 0.725, 0.08], jet: [0, 0.86, -0.42] }),
  };
}

// ---------- 理髮椅 ----------
function buildBarber(c, h) {
  const { THREE, mesh, shared, makeCaster } = h;
  const M = decorMats(h);
  const red = c.material === 'leather' || !c.material ? M.barberRed : uph(c, h, '#b3202a');
  const white = M.barberWhite;
  const swivel = new THREE.Group();

  // 圓形鍍鉻底座 + 油壓缸，底下藏四個小滾輪（踩地推進時看起來仍是有輪子的椅子）
  const base = new THREE.Group();
  base.add(mesh(new THREE.CylinderGeometry(0.3, 0.33, 0.05, 28), shared.chrome(), 0, 0.05, 0));
  base.add(mesh(new THREE.CylinderGeometry(0.2, 0.24, 0.05, 24), shared.chrome(), 0, 0.1, 0));
  base.add(mesh(new THREE.CylinderGeometry(0.06, 0.075, 0.2, 20), shared.chrome(), 0, 0.22, 0));
  base.add(mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.1, 18), shared.brushedAlu(), 0, 0.36, 0));
  const casters = [];
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const cc = makeCaster(c.wheel, 0.026);
    cc.position.set(Math.sin(a) * 0.27, 0, Math.cos(a) * 0.27);
    base.add(cc);
    casters.push(cc);
  }
  base.userData.casters = casters;

  swivel.add(mesh(new THREE.BoxGeometry(0.26, 0.05, 0.26), shared.chrome(), 0, 0.415, 0));
  swivel.add(mesh(new RoundedBox(THREE, 0.54, 0.12, 0.5, 0.05), red, 0, 0.465, 0.02));
  // 白色側邊飾條
  for (const s of [-1, 1]) swivel.add(mesh(new RoundedBox(THREE, 0.03, 0.08, 0.46, 0.012), white, s * 0.265, 0.465, 0.02));

  const back = new THREE.Group();
  back.position.set(0, 0.5, -0.24);
  back.rotation.x = -0.18;
  back.add(mesh(new RoundedBox(THREE, 0.5, 0.78, 0.11, 0.05), red, 0, 0.4, 0));
  for (const s of [-1, 1]) back.add(mesh(new RoundedBox(THREE, 0.07, 0.72, 0.115, 0.03), white, s * 0.2, 0.4, 0.002));
  // 頭靠
  back.add(mesh(new RoundedBox(THREE, 0.3, 0.16, 0.1, 0.045), white, 0, 0.86, 0.02));
  back.add(mesh(new RoundedBox(THREE, 0.48, 0.76, 0.02, 0.01), shared.chrome(), 0, 0.4, -0.062));
  swivel.add(back);

  // 鍍鉻扶手
  for (const s of [-1, 1]) {
    swivel.add(mesh(new RoundedBox(THREE, 0.06, 0.04, 0.34, 0.018), shared.chrome(), s * 0.3, 0.7, 0.0));
    swivel.add(mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.2, 10), shared.chrome(), s * 0.3, 0.59, -0.1));
  }

  // 前方鍍鉻腳踏（放在騎士雙腳前方下方，不擋踩地）
  swivel.add(mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.3, 8), shared.chrome(), 0, 0.3, 0.2));
  const rest = mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.34, 8), shared.chrome(), 0, 0.17, 0.5);
  rest.rotation.z = Math.PI / 2;
  swivel.add(rest);
  for (const s of [-1, 1]) swivel.add(h.tube([[s * 0.1, 0.4, 0.22], [s * 0.16, 0.2, 0.48]], 0.011, shared.chrome(), 4));

  // 側邊小型旋轉燈柱
  const pole = new THREE.Group();
  pole.position.set(-0.4, 0, -0.2);
  pole.add(mesh(new THREE.CylinderGeometry(0.035, 0.04, 0.03, 14), shared.chrome(), 0, 0.5, 0));
  pole.add(mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.12, 8), shared.chrome(), 0, 0.46, 0));
  const stripes = new THREE.Group();
  const cyl = mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.3, 18), barberPoleMaterial(h), 0, 0, 0);
  stripes.add(cyl);
  stripes.position.y = 0.67;
  pole.add(stripes);
  pole.add(mesh(new THREE.SphereGeometry(0.04, 14, 10), shared.chrome(), 0, 0.85, 0));
  swivel.add(pole);
  const arm = mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.16, 8), shared.chrome(), -0.33, 0.44, -0.2);
  arm.rotation.z = Math.PI / 2;
  swivel.add(arm);

  return {
    base, swivel, seatTop: SEAT_TOP,
    accessoryMount: gamingMounts({ fan: [0, 1.4, -0.4], flag: [-0.18, 1.2, -0.38], cup: [0.3, 0.725, 0.08], coffee: [0.3, 0.725, 0.08] }),
    animate: (t) => { stripes.rotation.y = t * 3.0; },
  };
}

function barberPoleMaterial(h) {
  const { THREE, cached } = h;
  return cached('xcBarberPole', () => {
    const cv = document.createElement('canvas');
    cv.width = 128; cv.height = 64;
    const g = cv.getContext('2d');
    g.fillStyle = '#f4f2ec';
    g.fillRect(0, 0, 128, 64);
    const cols = ['#d42a2a', '#2456c8'];
    for (let i = -2; i < 8; i++) {
      g.fillStyle = cols[((i % 2) + 2) % 2];
      g.beginPath();
      const x = i * 24;
      g.moveTo(x, 64); g.lineTo(x + 12, 64); g.lineTo(x + 12 + 32, 0); g.lineTo(x + 32, 0);
      g.closePath(); g.fill();
    }
    const t = new THREE.CanvasTexture(cv);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    return new THREE.MeshStandardMaterial({ map: t, roughness: 0.3 });
  });
}

// ---------- 人體工學網椅 ----------
function buildErgonomic(c, h) {
  const { THREE, mesh, shared, fiveStarBase, gasLift } = h;
  const M = decorMats(h);
  const seatMat = c.material === 'mesh' || !c.material ? M.meshDark : h.upholsteryMaterial(c.material, tinted('#2b2e34', c, h));
  const frame = shared.blackPlastic();
  const swivel = new THREE.Group();
  const base = fiveStarBase(c.wheel, 'black');
  base.add(gasLift(0.4));

  swivel.add(mesh(new THREE.BoxGeometry(0.24, 0.04, 0.26), frame, 0, 0.41, -0.02));
  swivel.add(mesh(new RoundedBox(THREE, 0.52, 0.08, 0.5, 0.035), frame, 0, 0.45, 0.02));
  swivel.add(mesh(new RoundedBox(THREE, 0.48, 0.035, 0.46, 0.015), seatMat, 0, 0.503, 0.02));

  // 高網布椅背：黑色外框 + 網面，略後仰
  const back = new THREE.Group();
  back.position.set(0, 0.5, -0.25);
  back.rotation.x = -0.14;
  back.add(mesh(new RoundedBox(THREE, 0.48, 0.8, 0.018, 0.008), M.meshDark, 0, 0.42, 0));
  for (const s of [-1, 1]) back.add(mesh(new RoundedBox(THREE, 0.035, 0.84, 0.035, 0.014), frame, s * 0.235, 0.42, 0));
  back.add(mesh(new RoundedBox(THREE, 0.5, 0.035, 0.035, 0.014), frame, 0, 0.83, 0));
  back.add(mesh(new RoundedBox(THREE, 0.5, 0.04, 0.035, 0.014), frame, 0, 0.02, 0));
  // 中央支撐條
  back.add(mesh(new RoundedBox(THREE, 0.04, 0.5, 0.03, 0.01), frame, 0, 0.2, -0.03));
  // 大頭枕：可調支架 + 寬頭枕
  back.add(mesh(new RoundedBox(THREE, 0.05, 0.16, 0.025, 0.008), frame, 0, 0.9, -0.03));
  const hr = mesh(new RoundedBox(THREE, 0.36, 0.17, 0.09, 0.04), frame, 0, 1.02, 0.02);
  hr.rotation.x = 0.15;
  back.add(hr);
  swivel.add(back);
  // 背桿
  swivel.add(h.tube([[0, 0.42, -0.1], [0, 0.42, -0.28], [0, 0.56, -0.3]], 0.018, frame));

  // 可調扶手
  for (const s of [-1, 1]) {
    swivel.add(mesh(new RoundedBox(THREE, 0.035, 0.22, 0.045, 0.012), frame, s * 0.3, 0.58, -0.04));
    swivel.add(mesh(new RoundedBox(THREE, 0.075, 0.03, 0.26, 0.013), shared.darkPlastic(), s * 0.3, 0.7, 0.0));
  }
  return {
    base, swivel, seatTop: SEAT_TOP,
    accessoryMount: gamingMounts({ fan: [0.12, 1.16, -0.36], flag: [-0.2, 1.2, -0.34], lamp: [-0.24, 1.1, -0.34], jet: [0, 0.8, -0.36], umbrella: [0.27, 0.8, -0.34] }),
  };
}

// ---------- 電腦桌附椅 ----------
function buildDeskChair(c, h) {
  const { THREE, mesh, shared, fiveStarBase, gasLift } = h;
  const M = decorMats(h);
  const up = uph(c, h, '#2d4a7a', 'fabric');
  const swivel = new THREE.Group();
  const base = fiveStarBase(c.wheel, 'black');
  base.add(gasLift(0.4));

  swivel.add(mesh(new THREE.BoxGeometry(0.22, 0.04, 0.26), shared.blackPlastic(), 0, 0.41, -0.02));
  swivel.add(mesh(new RoundedBox(THREE, 0.5, 0.09, 0.48, 0.04), up, 0, 0.475, 0.01));

  const back = new THREE.Group();
  back.position.set(0, 0.5, -0.24);
  back.rotation.x = -0.1;
  back.add(mesh(new RoundedBox(THREE, 0.46, 0.5, 0.07, 0.03), up, 0, 0.28, 0));
  back.add(mesh(new RoundedBox(THREE, 0.44, 0.48, 0.015, 0.007), shared.darkPlastic(), 0, 0.28, -0.042));
  swivel.add(back);

  // 左側扶手
  swivel.add(h.tube([[-0.2, 0.43, -0.1], [-0.27, 0.5, -0.08], [-0.28, 0.66, -0.06], [-0.28, 0.68, 0.08]], 0.014, shared.blackPlastic(), 16));
  swivel.add(mesh(new RoundedBox(THREE, 0.07, 0.025, 0.24, 0.011), shared.darkPlastic(), -0.28, 0.69, 0.0));

  // 右側小桌板：支架從椅面下方向右前方伸出
  swivel.add(h.tube([[0.2, 0.42, -0.05], [0.32, 0.44, 0.0], [0.37, 0.66, 0.1]], 0.014, shared.chrome(), 12));
  const desk = new THREE.Group();
  desk.position.set(0.42, 0.69, 0.12);
  desk.rotation.y = -0.25;
  desk.add(mesh(new RoundedBox(THREE, 0.34, 0.02, 0.28, 0.008), M.wood, 0, 0, 0));
  // 鍵盤
  desk.add(mesh(new RoundedBox(THREE, 0.24, 0.012, 0.08, 0.004), M.keys, 0, 0.016, 0.07));
  // 螢幕：支架 + 面板
  desk.add(mesh(new RoundedBox(THREE, 0.05, 0.012, 0.04, 0.004), shared.darkPlastic(), 0, 0.016, -0.09));
  desk.add(mesh(new THREE.BoxGeometry(0.014, 0.07, 0.012), shared.darkPlastic(), 0, 0.05, -0.095));
  desk.add(mesh(new RoundedBox(THREE, 0.26, 0.16, 0.014, 0.005), shared.blackPlastic(), 0, 0.15, -0.09));
  desk.add(mesh(new THREE.PlaneGeometry(0.235, 0.135), M.screen, 0, 0.15, -0.082));
  swivel.add(desk);

  return {
    base, swivel, seatTop: SEAT_TOP,
    accessoryMount: gamingMounts({ fan: [0, 1.06, -0.3], flag: [-0.2, 0.98, -0.3], cup: [-0.3, 0.705, 0.08], coffee: [-0.3, 0.705, 0.08], duck: [-0.28, 0.71, 0.09], horn: [-0.28, 0.71, -0.06], jet: [0, 0.74, -0.32], lamp: [-0.24, 0.95, -0.29], umbrella: [-0.24, 0.72, -0.3] }),
  };
}

// ---------- 按摩椅 ----------
function buildMassage(c, h) {
  const { THREE, mesh, shared, makeCaster } = h;
  const M = decorMats(h);
  const leather = c.material === 'leather' || !c.material ? M.massageBrown : uph(c, h, '#4a2e22');
  const swivel = new THREE.Group();
  // 厚底座平台 + 四個滾輪
  const base = new THREE.Group();
  base.add(mesh(new RoundedBox(THREE, 0.7, 0.12, 0.72, 0.04), shared.darkPlastic(), 0, 0.1, -0.02));
  base.add(mesh(new RoundedBox(THREE, 0.6, 0.1, 0.3, 0.04), leather, 0, 0.2, 0.2));
  const casters = [];
  for (const [x, z] of [[-0.31, 0.28], [0.31, 0.28], [-0.31, -0.32], [0.31, -0.32]]) {
    const cc = makeCaster(c.wheel, 0.03);
    cc.position.set(x, 0, z);
    base.add(cc);
    casters.push(cc);
  }
  base.userData.casters = casters;

  swivel.add(mesh(new RoundedBox(THREE, 0.56, 0.14, 0.54, 0.06), leather, 0, 0.45, 0.02));
  // 厚實兩側扶手，右扶手上有按鈕面板
  for (const s of [-1, 1]) {
    swivel.add(mesh(new RoundedBox(THREE, 0.16, 0.36, 0.66, 0.06), leather, s * 0.35, 0.52, -0.02));
    swivel.add(mesh(new RoundedBox(THREE, 0.17, 0.04, 0.6, 0.018), shared.darkPlastic(), s * 0.35, 0.705, -0.02));
  }
  const panel = mesh(new RoundedBox(THREE, 0.1, 0.012, 0.2, 0.005), shared.blackPlastic(), 0.35, 0.73, 0.06);
  swivel.add(panel);
  const btns = [M.buttonRed, M.buttonBlue, M.buttonGreen, M.white];
  btns.forEach((bm, i) => {
    swivel.add(mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.01, 10), bm, 0.35 + (i % 2 ? 0.024 : -0.024), 0.738, 0.02 + Math.floor(i / 2) * 0.06));
  });

  // 高厚靠背 + 頭枕 + 兩側肩部包覆
  const back = new THREE.Group();
  back.position.set(0, 0.5, -0.27);
  back.rotation.x = -0.2;
  back.add(mesh(new RoundedBox(THREE, 0.58, 0.9, 0.2, 0.08), leather, 0, 0.46, 0));
  back.add(mesh(new RoundedBox(THREE, 0.34, 0.18, 0.14, 0.06), leather, 0, 0.86, 0.08));
  for (const s of [-1, 1]) {
    const w = mesh(new RoundedBox(THREE, 0.12, 0.34, 0.22, 0.05), leather, s * 0.27, 0.62, 0.08);
    w.rotation.y = s * -0.3;
    back.add(w);
  }
  back.add(mesh(new RoundedBox(THREE, 0.6, 0.92, 0.03, 0.014), shared.darkPlastic(), 0, 0.46, -0.11));
  swivel.add(back);

  return {
    base, swivel, seatTop: SEAT_TOP,
    accessoryMount: gamingMounts({ fan: [0, 1.46, -0.5], flag: [-0.2, 1.3, -0.5], cup: [-0.35, 0.73, 0.1], coffee: [-0.35, 0.73, 0.1], duck: [-0.35, 0.73, 0.12], horn: [-0.35, 0.73, -0.08], jet: [0, 0.86, -0.5], umbrella: [0.2, 0.9, -0.48], lamp: [-0.22, 1.2, -0.48] }),
    // 按摩震動：純視覺，上半部極小幅度抖動
    animate: (t, parts) => {
      parts.swivel.position.x = Math.sin(t * 55) * 0.0025;
      parts.swivel.position.z = Math.sin(t * 47) * 0.002;
    },
  };
}

// ---------- 王座椅 ----------
function buildThrone(c, h) {
  const { THREE, mesh, shared, makeCaster } = h;
  const M = decorMats(h);
  const velvet = c.material === 'fabric' || !c.material || c.material === 'leather' ? M.velvetRed : uph(c, h, '#8e1424', 'fabric');
  const gold = M.gold;
  const swivel = new THREE.Group();
  const base = new THREE.Group();
  base.add(mesh(new RoundedBox(THREE, 0.66, 0.08, 0.66, 0.03), gold, 0, 0.08, -0.02));
  base.add(mesh(new RoundedBox(THREE, 0.56, 0.12, 0.56, 0.03), M.darkWood, 0, 0.17, -0.02));
  const casters = [];
  for (const [x, z] of [[-0.28, 0.27], [0.28, 0.27], [-0.28, -0.31], [0.28, -0.31]]) {
    const cc = makeCaster(c.wheel, 0.03);
    cc.position.set(x, 0, z);
    base.add(cc);
    casters.push(cc);
  }
  base.userData.casters = casters;

  swivel.add(mesh(new RoundedBox(THREE, 0.56, 0.12, 0.52, 0.05), velvet, 0, 0.46, 0.02));
  swivel.add(mesh(new RoundedBox(THREE, 0.6, 0.03, 0.56, 0.012), gold, 0, 0.4, 0.02));

  const back = new THREE.Group();
  back.position.set(0, 0.5, -0.25);
  back.rotation.x = -0.1;
  back.add(mesh(new RoundedBox(THREE, 0.52, 0.92, 0.1, 0.045), velvet, 0, 0.48, 0));
  // 金色雕花外框
  for (const s of [-1, 1]) back.add(mesh(new RoundedBox(THREE, 0.05, 1.0, 0.13, 0.02), gold, s * 0.275, 0.5, 0));
  back.add(mesh(new RoundedBox(THREE, 0.6, 0.06, 0.13, 0.02), gold, 0, 0.97, 0));
  // 頂端皇冠飾：中央尖頂 + 兩側圓球
  const tip = mesh(new THREE.ConeGeometry(0.07, 0.16, 4), gold, 0, 1.08, 0);
  tip.rotation.y = Math.PI / 4;
  back.add(tip);
  for (const s of [-1, 1]) {
    back.add(mesh(new THREE.SphereGeometry(0.045, 12, 10), gold, s * 0.275, 1.04, 0));
    back.add(mesh(new THREE.SphereGeometry(0.03, 10, 8), M.barberRed, s * 0.14, 1.02, 0.0));
  }
  // 絨布拉扣
  for (const [bx, by] of [[-0.12, 0.62], [0.12, 0.62], [-0.12, 0.4], [0.12, 0.4], [0, 0.51]]) {
    back.add(mesh(new THREE.SphereGeometry(0.016, 8, 6), gold, bx, by, 0.052));
  }
  swivel.add(back);

  // 金色扶手：前端渦卷
  for (const s of [-1, 1]) {
    swivel.add(mesh(new RoundedBox(THREE, 0.06, 0.045, 0.42, 0.018), gold, s * 0.32, 0.71, -0.02));
    swivel.add(mesh(new THREE.TorusGeometry(0.035, 0.014, 8, 16), gold, s * 0.32, 0.68, 0.2));
    swivel.add(mesh(new RoundedBox(THREE, 0.045, 0.24, 0.045, 0.015), gold, s * 0.32, 0.57, -0.18));
  }
  return {
    base, swivel, seatTop: SEAT_TOP,
    accessoryMount: gamingMounts({ fan: [0, 1.2, -0.4], flag: [-0.18, 1.18, -0.38], cup: [0.32, 0.735, 0.06], coffee: [0.32, 0.735, 0.06], duck: [-0.32, 0.735, 0.06], horn: [0.32, 0.735, -0.08], jet: [0, 0.86, -0.4], lamp: [-0.24, 1.1, -0.38], umbrella: [0.26, 0.86, -0.38] }),
  };
}

function RoundedBox(THREE, w, hgt, d, r) {
  return new RoundedBoxGeometry(w, hgt, d, 2, Math.min(r, w / 2, hgt / 2, d / 2));
}
