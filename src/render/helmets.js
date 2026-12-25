import * as THREE from 'three';

// 高度擬真的程式化頭盔模型，依三位 Rocketbox 騎士的頭骨量測結果精準貼合。
// 頭盔為 model 的獨立子群組（不含形態鍵），不會影響 keepFeetAboveFloor 對頭部/頭髮的略過條件。
// 座標系（頭盔局部空間）：原點在眉骨/太陽穴高度的頭顱中心，+Z 為臉部朝向，+Y 向上。

// 椅背在後的正向坐姿：頭部面向 +Z，位置依正向模型的頭部範圍量測
const HEAD_ANCHORS_FWD = [
  { pos: [0.0, 1.408, -0.130], yaw: 0, scale: [1.0, 1.0, 1.0] },
  { pos: [0.0, 1.390, -0.124], yaw: 0, scale: [0.985, 0.99, 0.978] },
  { pos: [0.0, 1.309, -0.170], yaw: 0, scale: [0.945, 0.96, 0.944] },
];

const HEAD_ANCHORS = [
  // rider_0 (Male_Adult_01): ymax=1.514, hair_top=1.524, 頭部面朝 +140°
  { pos: [-0.0405, 1.416, -0.0565], yaw: Math.PI * 140 / 180, scale: [1.0, 1.0, 1.0] },
  // rider_1 (Male_Adult_05): ymax=1.497, hair_top=1.513
  { pos: [-0.0339, 1.399, -0.0636], yaw: Math.PI * 140 / 180, scale: [0.985, 0.99, 0.978] },
  // rider_2 (Female_Adult_03): ymax=1.422, hair_top=1.426
  { pos: [-0.0964, 1.324, -0.0675], yaw: Math.PI * 140 / 180, scale: [0.945, 0.96, 0.944] },
];

const _mCache = new Map();
function mc(key, make) {
  if (!_mCache.has(key)) _mCache.set(key, make());
  return _mCache.get(key);
}

const matChrome = () => mc('h-chrome', () => new THREE.MeshStandardMaterial({ color: 0xd9dde2, metalness: 1.0, roughness: 0.16 }));
const matBrass = () => mc('h-brass', () => new THREE.MeshStandardMaterial({ color: 0xb9914c, metalness: 0.95, roughness: 0.28 }));
const matBlackTrim = () => mc('h-trim', () => new THREE.MeshPhysicalMaterial({ color: 0x16171a, roughness: 0.55, metalness: 0.05, clearcoat: 0.2 }));
const matStrap = () => mc('h-strap', () => new THREE.MeshStandardMaterial({ color: 0x1d1f22, roughness: 0.9, side: THREE.DoubleSide }));
const matLeather = () => mc('h-leather', () => new THREE.MeshPhysicalMaterial({ color: 0x3b2416, roughness: 0.62, sheen: 0.3, sheenRoughness: 0.6 }));
const matLeatherDark = () => mc('h-leather-d', () => new THREE.MeshStandardMaterial({ color: 0x24160e, roughness: 0.72 }));
const matReflect = () => mc('h-reflect', () => new THREE.MeshStandardMaterial({ color: 0xdbe2e8, emissive: 0x24282e, roughness: 0.22, metalness: 0.4 }));
const matVisorDark = () => mc('h-visor-d', () => new THREE.MeshPhysicalMaterial({ color: 0x11151b, roughness: 0.06, metalness: 0.25, clearcoat: 1.0, clearcoatRoughness: 0.05, envMapIntensity: 1.6, side: THREE.DoubleSide }));
const matVisorTint = () => mc('h-visor-t', () => new THREE.MeshPhysicalMaterial({ color: 0x2f251b, roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.62, clearcoat: 1.0, clearcoatRoughness: 0.06, side: THREE.DoubleSide }));
const matGoggleGlass = () => mc('h-goggle', () => new THREE.MeshPhysicalMaterial({ color: 0x8da4b8, roughness: 0.08, metalness: 0.35, clearcoat: 1.0, transparent: true, opacity: 0.72 }));

function shellMat(color, glossy = true) {
  const key = `h-shell-${glossy ? 'g' : 'm'}-${color}`;
  return mc(key, () => new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(color),
    roughness: glossy ? 0.24 : 0.56,
    metalness: glossy ? 0.1 : 0.02,
    clearcoat: glossy ? 0.9 : 0.15,
    clearcoatRoughness: glossy ? 0.14 : 0.5,
  }));
}

function addShadow(obj) {
  obj.castShadow = true;
  obj.receiveShadow = true;
  return obj;
}

function buildCommuter(color) {
  const g = new THREE.Group();
  const shell = shellMat(color, false);
  // 圓弧低風阻外殼（覆蓋頭頂與頭髮）
  const dome = addShadow(new THREE.Mesh(
    new THREE.SphereGeometry(0.118, 28, 18, 0, Math.PI * 2, 0, Math.PI * 0.56),
    shell
  ));
  dome.scale.set(1.02, 1.08, 1.15);
  dome.position.set(0, 0.004, -0.006);
  g.add(dome);
  // 底部 EPS 內襯環
  const rim = addShadow(new THREE.Mesh(
    new THREE.TorusGeometry(0.116, 0.011, 8, 32),
    matBlackTrim()
  ));
  rim.rotation.x = Math.PI / 2;
  rim.scale.set(1.01, 1.14, 1);
  rim.position.set(0, -0.014, -0.006);
  g.add(rim);
  // 前緣短帽簷
  const brim = addShadow(new THREE.Mesh(
    new THREE.CylinderGeometry(0.118, 0.125, 0.012, 20, 1, true, -Math.PI * 0.3, Math.PI * 0.6),
    matBlackTrim()
  ));
  brim.scale.set(0.95, 1, 1.18);
  brim.position.set(0, -0.008, 0.032);
  brim.rotation.x = 0.25;
  brim.material = matBlackTrim().clone();
  brim.material.side = THREE.DoubleSide;
  g.add(brim);
  // 散熱氣孔條（深色凹槽感）
  for (const s of [-0.048, 0, 0.048]) {
    const vent = new THREE.Mesh(new THREE.CapsuleGeometry(0.009, 0.075, 4, 8), matBlackTrim());
    vent.rotation.x = Math.PI / 2 + 0.1;
    vent.rotation.z = s * -2.2;
    vent.position.set(s, 0.106 - Math.abs(s) * 0.22, -0.005);
    g.add(vent);
  }
  // 後方反光安全條
  const refl = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.014, 0.008), matReflect());
  refl.position.set(0, 0.025, -0.14);
  refl.rotation.x = -0.22;
  g.add(refl);
  // 兩側下巴固定帶
  for (const s of [-1, 1]) {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(s * 0.102, -0.012, -0.02),
      new THREE.Vector3(s * 0.098, -0.085, 0.018),
      new THREE.Vector3(s * 0.052, -0.155, 0.048),
      new THREE.Vector3(0, -0.168, 0.056),
    ]);
    const strap = new THREE.Mesh(new THREE.TubeGeometry(curve, 12, 0.0045, 6, false), matStrap());
    g.add(strap);
  }
  return g;
}

function buildHardHat(color) {
  const g = new THREE.Group();
  // 工程帽預設偏好經典黃/高光澤 ABS 質感，若玩家換色則即時套用
  const shell = shellMat(color === '#24272c' ? '#e2b72b' : color, true);
  const dome = addShadow(new THREE.Mesh(
    new THREE.SphereGeometry(0.119, 28, 18, 0, Math.PI * 2, 0, Math.PI * 0.54),
    shell
  ));
  dome.scale.set(1.03, 1.12, 1.14);
  dome.position.set(0, 0.004, -0.006);
  g.add(dome);
  // 頂部中央補強脊（工地安全帽經典特徵）
  const ridge = addShadow(new THREE.Mesh(new THREE.CapsuleGeometry(0.016, 0.15, 6, 12), shell));
  ridge.rotation.x = Math.PI / 2;
  ridge.scale.set(0.85, 1.0, 0.72);
  ridge.position.set(0, 0.125, -0.004);
  g.add(ridge);
  for (const s of [-1, 1]) {
    const subRidge = addShadow(new THREE.Mesh(new THREE.CapsuleGeometry(0.008, 0.11, 4, 8), shell));
    subRidge.rotation.x = Math.PI / 2;
    subRidge.rotation.z = s * -0.18;
    subRidge.position.set(s * 0.042, 0.115, -0.008);
    g.add(subRidge);
  }
  // 寬帽簷環圈 + 往前延伸的遮陽前簷
  const ring = addShadow(new THREE.Mesh(new THREE.TorusGeometry(0.126, 0.008, 8, 36), shell));
  ring.rotation.x = Math.PI / 2;
  ring.scale.set(1.04, 1.15, 1);
  ring.position.set(0, -0.002, -0.005);
  g.add(ring);
  const visorShape = new THREE.Shape();
  visorShape.moveTo(-0.098, 0);
  visorShape.quadraticCurveTo(0, 0.088, 0.098, 0);
  visorShape.quadraticCurveTo(0, 0.012, -0.098, 0);
  const bill = addShadow(new THREE.Mesh(
    new THREE.ExtrudeGeometry(visorShape, { depth: 0.008, bevelEnabled: true, bevelSize: 0.002, bevelThickness: 0.002, bevelSegments: 2 }),
    shell
  ));
  bill.rotation.x = Math.PI / 2 + 0.16;
  bill.position.set(0, 0.004, 0.112);
  g.add(bill);
  // 兩側扣槽
  for (const s of [-1, 1]) {
    g.add(addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.022, 0.036), matBlackTrim())).translateX(s * 0.124).translateY(0.016).translateZ(0.0));
  }
  return g;
}

function buildOpenFace(color) {
  const g = new THREE.Group();
  const shell = shellMat(color, true);
  // 包覆到耳側的復古 3/4 半罩帽殼
  const dome = addShadow(new THREE.Mesh(
    new THREE.SphereGeometry(0.122, 32, 20, 0, Math.PI * 2, 0, Math.PI * 0.62),
    shell
  ));
  dome.scale.set(1.05, 1.09, 1.13);
  dome.position.set(0, 0.004, -0.008);
  g.add(dome);
  // 後腦與耳罩包邊
  const earBack = addShadow(new THREE.Mesh(
    new THREE.SphereGeometry(0.123, 24, 14, Math.PI * 0.82, Math.PI * 1.36, Math.PI * 0.48, Math.PI * 0.25),
    shell
  ));
  earBack.scale.set(1.05, 1.07, 1.13);
  earBack.position.set(0, 0.004, -0.008);
  g.add(earBack);
  // 鍍鉻外緣飾條
  const trim = new THREE.Mesh(new THREE.TorusGeometry(0.122, 0.007, 10, 36), matChrome());
  trim.rotation.x = Math.PI / 2 - 0.16;
  trim.scale.set(1.05, 1.13, 1);
  trim.position.set(0, -0.036, -0.012);
  g.add(trim);
  // 復古中央條紋（沿前後中線從額頭延伸到後腦）
  const stripe = new THREE.Mesh(
    new THREE.TorusGeometry(0.124, 0.011, 6, 32, Math.PI * 0.82),
    mc('h-stripe-cream', () => new THREE.MeshStandardMaterial({ color: 0xeee9dd, roughness: 0.32 }))
  );
  stripe.rotation.y = Math.PI / 2;
  stripe.rotation.z = Math.PI * 0.09;
  stripe.scale.set(1.13, 1.09, 0.5);
  stripe.position.set(0, 0.005, -0.008);
  g.add(stripe);
  // 弧形茶色半透明泡泡鏡片
  const visor = new THREE.Mesh(
    new THREE.SphereGeometry(0.126, 28, 16, Math.PI * 0.5 - Math.PI * 0.36, Math.PI * 0.72, Math.PI * 0.36, Math.PI * 0.28),
    matVisorTint()
  );
  visor.scale.set(1.03, 1.06, 1.13);
  visor.position.set(0, -0.012, 0.014);
  g.add(visor);
  // 鏡片兩側圓扣
  for (const s of [-1, 1]) {
    const rivet = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.008, 14), matChrome());
    rivet.rotation.z = Math.PI / 2;
    rivet.position.set(s * 0.128, -0.008, 0.032);
    g.add(rivet);
  }
  return g;
}

function buildPilot(color) {
  const g = new THREE.Group();
  const leather = color === '#24272c' ? matLeather() : shellMat(color, false);
  // 皮革頭套主體
  const cap = addShadow(new THREE.Mesh(
    new THREE.SphereGeometry(0.118, 28, 18, 0, Math.PI * 2, 0, Math.PI * 0.62),
    leather
  ));
  cap.scale.set(1.02, 1.08, 1.14);
  cap.position.set(0, 0.004, -0.008);
  g.add(cap);
  // 護耳皮革片
  for (const s of [-1, 1]) {
    const flap = addShadow(new THREE.Mesh(new THREE.CapsuleGeometry(0.038, 0.068, 6, 12), leather));
    flap.scale.set(0.35, 1.0, 0.95);
    flap.position.set(s * 0.114, -0.055, -0.006);
    flap.rotation.z = s * -0.14;
    g.add(flap);
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.01, 12), matLeatherDark());
    pad.rotation.z = Math.PI / 2;
    pad.position.set(s * 0.124, -0.05, -0.004);
    g.add(pad);
  }
  // 護目鏡束帶
  const band = new THREE.Mesh(new THREE.TorusGeometry(0.122, 0.011, 8, 36), matLeatherDark());
  band.rotation.x = Math.PI / 2 - 0.18;
  band.scale.set(1.03, 1.14, 1);
  band.position.set(0, 0.038, -0.006);
  g.add(band);
  // 額頭上的復古黃銅雙圓護目鏡
  const goggle = new THREE.Group();
  goggle.position.set(0, 0.058, 0.126);
  goggle.rotation.x = -0.34;
  for (const s of [-1, 1]) {
    const rim = addShadow(new THREE.Mesh(new THREE.TorusGeometry(0.029, 0.006, 10, 22), matBrass()));
    rim.position.set(s * 0.036, 0, 0);
    goggle.add(rim);
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.03, 0.022, 18, 1, true), matLeatherDark());
    cup.rotation.x = Math.PI / 2;
    cup.position.set(s * 0.036, 0, -0.011);
    goggle.add(cup);
    const glass = new THREE.Mesh(new THREE.CircleGeometry(0.027, 20), matGoggleGlass());
    glass.position.set(s * 0.036, 0, 0.002);
    goggle.add(glass);
  }
  const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.009, 0.012), matBrass());
  goggle.add(bridge);
  g.add(goggle);
  return g;
}

function buildFullFace(color) {
  const g = new THREE.Group();
  const shell = shellMat(color, true);
  // 全罩流線帽殼
  const dome = addShadow(new THREE.Mesh(
    new THREE.SphereGeometry(0.126, 32, 22),
    shell
  ));
  dome.scale.set(1.04, 1.12, 1.18);
  dome.position.set(0, -0.008, -0.008);
  g.add(dome);
  // 下巴護罩前推，打造賽車盔輪廓
  const chin = addShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.072, 0.078, 22, 1, false, -Math.PI * 0.45, Math.PI * 0.9), shell));
  chin.scale.set(1.18, 1.0, 1.25);
  chin.position.set(0, -0.082, 0.074);
  chin.rotation.x = 0.2;
  g.add(chin);
  // 深色電鍍弧形鏡片
  const visor = new THREE.Mesh(
    new THREE.SphereGeometry(0.130, 32, 18, Math.PI * 0.5 - Math.PI * 0.41, Math.PI * 0.82, Math.PI * 0.34, Math.PI * 0.26),
    matVisorDark()
  );
  visor.scale.set(1.04, 1.08, 1.18);
  visor.position.set(0, -0.008, 0.004);
  g.add(visor);
  // 底部膠條
  const baseTrim = new THREE.Mesh(new THREE.TorusGeometry(0.106, 0.011, 8, 30), matBlackTrim());
  baseTrim.rotation.x = Math.PI / 2;
  baseTrim.scale.set(1.08, 1.22, 1);
  baseTrim.position.set(0, -0.122, 0.004);
  g.add(baseTrim);
  // 空氣力學後尾翼
  const spoiler = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.135, 0.022, 0.07), shell));
  spoiler.position.set(0, 0.048, -0.138);
  spoiler.rotation.x = -0.35;
  g.add(spoiler);
  const spTip = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.142, 0.009, 0.025), matBlackTrim()));
  spTip.position.set(0, 0.06, -0.172);
  g.add(spTip);
  // 進氣口飾件
  const topVent = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.016, 0.045), matBlackTrim()));
  topVent.position.set(0, 0.126, 0.048);
  topVent.rotation.x = 0.28;
  g.add(topVent);
  const chinVent = addShadow(new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.018, 0.018), matBlackTrim()));
  chinVent.position.set(0, -0.095, 0.155);
  chinVent.rotation.x = 0.15;
  g.add(chinVent);
  // 賽車雙條紋（沿前後中線，避開鏡片正面）
  for (const s of [-0.016, 0.016]) {
    const line = new THREE.Mesh(
      new THREE.TorusGeometry(0.127, 0.0055, 6, 32, Math.PI * 0.72),
      mc('h-f1-stripe', () => new THREE.MeshStandardMaterial({ color: 0xe6e0d2, roughness: 0.25 }))
    );
    line.rotation.y = Math.PI / 2;
    line.rotation.z = Math.PI * 0.06;
    line.scale.set(1.18, 1.12, 0.5);
    line.position.set(s, -0.008, -0.008);
    g.add(line);
  }
  // 兩側鏡片轉軸
  for (const s of [-1, 1]) {
    const pivot = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.01, 14), matBlackTrim());
    pivot.rotation.z = Math.PI / 2;
    pivot.position.set(s * 0.128, -0.008, 0.022);
    g.add(pivot);
  }
  return g;
}

export function buildHelmet(kind, color = '#24272c', riderVariant = 0, forward = false) {
  if (!kind || kind === 'none') return null;
  let inner = null;
  if (kind === 'commuter') inner = buildCommuter(color);
  else if (kind === 'hardHat') inner = buildHardHat(color);
  else if (kind === 'openFace') inner = buildOpenFace(color);
  else if (kind === 'pilot') inner = buildPilot(color);
  else if (kind === 'fullFace') inner = buildFullFace(color);
  if (!inner) return null;

  const anchors = forward ? HEAD_ANCHORS_FWD : HEAD_ANCHORS;
  const anchor = anchors[riderVariant] || anchors[0];
  const wrap = new THREE.Group();
  wrap.name = `helmet_${kind}`;
  wrap.position.set(...anchor.pos);
  wrap.rotation.y = anchor.yaw;
  wrap.scale.set(...anchor.scale);
  wrap.add(inner);
  return wrap;
}

// 阿殘（自動油門角色）專用外觀識別：沿用 rider_0 頭骨定位加上運動風青藍護目鏡，
// 未戴頭盔時額外加上青／橘雙色運動頭帶與小「AUTO」標章（不含形態鍵，不影響踩地貼地修正）。
export function buildAutoGear({ riderVariant = 0, withHeadband = true, forward = false } = {}) {
  const anchors = forward ? HEAD_ANCHORS_FWD : HEAD_ANCHORS;
  const anchor = anchors[riderVariant] || anchors[0];
  const wrap = new THREE.Group();
  wrap.name = 'auto_rider_gear';
  wrap.position.set(...anchor.pos);
  wrap.rotation.y = anchor.yaw;
  wrap.scale.set(...anchor.scale);

  const matFrame = mc('ag-frame', () => new THREE.MeshStandardMaterial({ color: 0x161c22, roughness: 0.4, metalness: 0.25 }));
  const matLens = mc('ag-lens', () => new THREE.MeshPhysicalMaterial({
    color: 0x123f4f,
    emissive: 0x0a5d6e,
    emissiveIntensity: 0.35,
    roughness: 0.08,
    metalness: 0.65,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
  }));
  const matTeal = mc('ag-teal', () => new THREE.MeshStandardMaterial({ color: 0x1fb6a6, roughness: 0.65, metalness: 0.05 }));
  const matAmber = mc('ag-amber', () => new THREE.MeshStandardMaterial({ color: 0xf09c2b, roughness: 0.4, metalness: 0.15 }));

  // 包覆式運動護目鏡（對齊 eye band y≈-0.024, front z≈0.132, temple |x|≈0.082）
  const visor = new THREE.Group();
  const lensGeo = new THREE.CylinderGeometry(0.098, 0.095, 0.036, 20, 1, true, -0.78, 1.56);
  const lens = new THREE.Mesh(lensGeo, matLens.clone());
  lens.material.side = THREE.DoubleSide;
  lens.scale.set(0.92, 1.0, 1.08);
  lens.position.set(0, -0.026, 0.032);
  visor.add(lens);

  const browGeo = new THREE.TorusGeometry(0.098, 0.0055, 8, 22, 1.62);
  const brow = new THREE.Mesh(browGeo, matFrame);
  brow.rotation.x = Math.PI / 2;
  brow.rotation.z = Math.PI / 2 - 0.81;
  brow.scale.set(0.92, 1.08, 1.0);
  brow.position.set(0, -0.008, 0.032);
  visor.add(brow);

  const accentGeo = new THREE.TorusGeometry(0.099, 0.003, 6, 20, 1.48);
  const accent = new THREE.Mesh(accentGeo, matTeal);
  accent.rotation.x = Math.PI / 2;
  accent.rotation.z = Math.PI / 2 - 0.74;
  accent.scale.set(0.92, 1.08, 1.0);
  accent.position.set(0, -0.044, 0.032);
  visor.add(accent);

  for (const side of [-1, 1]) {
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.007, 0.009, 0.095), matFrame);
    arm.position.set(side * 0.082, -0.018, 0.045);
    arm.rotation.y = side * -0.06;
    visor.add(arm);
    const tip = new THREE.Mesh(new THREE.BoxGeometry(0.0085, 0.011, 0.022), matAmber);
    tip.position.set(side * 0.084, -0.018, 0.005);
    visor.add(tip);
  }
  wrap.add(visor);

  // 未戴頭盔時加上青／橘運動頭帶，讓角色在主選單／車庫／賽道上更容易辨識
  if (withHeadband) {
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.099, 0.012, 10, 28), matTeal);
    band.rotation.x = Math.PI / 2;
    band.scale.set(0.95, 1.09, 1.0);
    band.position.set(0, 0.028, 0.004);
    wrap.add(band);

    const stripe = new THREE.Mesh(new THREE.TorusGeometry(0.104, 0.0045, 6, 28, Math.PI * 0.9), matAmber);
    stripe.rotation.x = Math.PI / 2;
    stripe.rotation.z = Math.PI / 2 - Math.PI * 0.45;
    stripe.scale.set(0.95, 1.09, 1.0);
    stripe.position.set(0, 0.031, 0.004);
    wrap.add(stripe);

    const badge = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.016, 0.008), matFrame);
    badge.position.set(0, 0.029, 0.116);
    wrap.add(badge);
    const led = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.006, 0.004), matAmber);
    led.position.set(0, 0.029, 0.120);
    wrap.add(led);
  }

  return wrap;
}
