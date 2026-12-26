import * as THREE from 'three';

// 東京鐵塔（日本電波塔 / Tokyo Tower）忠實比例程序式 3D 鋼骨模型
// 參考官方 Towerpedia 與日本航空法施行規則第132條の3實測比例：
// - 總高 332.9m（預設縮放至世界高度 148m，y=0 對應地表）
// - 主展望台 Main Deck：150m（0.450 H）雙層外擴白色觀景台
// - 特別展望台 Top Deck：249.6m（0.750 H）白色觀景艙
// - 基座跨距：約 88m（±0.132 H），內部坐落 5 層 FootTown 建築與弧形鋼拱門
// - 塗裝：主展望台以下為國際橘（#ff481a）；主展望台為白色；主展望台以上至塔頂為 7 等分「橘→白→橘→白→橘→白→橘」交錯塗裝
// - 夜間照明：Landmark Light（暖橘色高壓鈉燈由下往上打亮鋼骨與白帶）＋紅色航空障害燈

const ORANGE = '#ff481a';
const ORANGE_LIT = '#ff6a2b';
const WHITE_LIT = '#fff0db';

// 7 等分塗裝範圍：從 f=0.450（Main Deck 頂緣）至 f=1.000（塔頂天線尖端）
// 依日本航空法規定最上部必為黃赤（國際橘），7 等分由下往上依序：橘、白、橘、白、橘、白、橘
function bandIsOrange(f) {
  if (f < 0.450) return true; // Main Deck 以下全為國際橘
  const u = Math.max(0, Math.min(0.9999, (f - 0.450) / (1.0 - 0.450)));
  const idx = Math.floor(u * 7); // 0..6
  return idx % 2 === 0;
}

// 依據正規化高度 f ∈ [0, 1] 回傳四腳外側鋼骨中心半寬（乘上總高 totalH）
function legHalfSpan(f) {
  if (f <= 0.450) {
    // 雙曲線／拋物線外擴弧度：地表 ±0.132 H -> 主展望台底 ±0.044 H
    const t = 1 - f / 0.450;
    return 0.044 + 0.088 * Math.pow(t, 2.08);
  }
  if (f <= 0.750) {
    // 主展望台至特別展望台：緩收錐形 ±0.040 H -> ±0.0195 H
    const t = (f - 0.450) / (0.750 - 0.450);
    return 0.040 - 0.0205 * Math.pow(t, 0.88);
  }
  if (f <= 0.845) {
    // 特別展望台以上鋼骨塔身：±0.018 H -> ±0.0105 H
    const t = (f - 0.750) / (0.845 - 0.750);
    return 0.018 - 0.0075 * t;
  }
  // 天線段細桿
  const t = Math.min(1, (f - 0.845) / (1.0 - 0.845));
  return 0.0075 * (1 - t * 0.78);
}

// 產生透明背景的高解析 X/K 型鋼骨桁架貼圖，讓夜空直接從鋼骨縫隙透出！
function makeLatticeTexture(isOrange, tierType = 'lower') {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 512, 512);

  // 模擬 Landmark Light 暖橘色上照光澤
  const baseCol = isOrange ? ORANGE : WHITE_LIT;
  const hiCol = isOrange ? ORANGE_LIT : '#fff7eb';
  const strokeMain = isOrange ? 24 : 22;
  const strokeDiag = isOrange ? 15 : 14;
  const strokeFine = 9;

  // 兩側主柱邊條（配合 3D 實體圓柱鋼腳更厚實）
  g.fillStyle = baseCol;
  g.fillRect(0, 0, 34, 512);
  g.fillRect(512 - 34, 0, 34, 512);

  const bays = tierType === 'lower' ? 3 : 4;
  const bh = 512 / bays;

  // 橫向水平鋼樑
  g.strokeStyle = hiCol;
  g.lineWidth = strokeMain;
  g.lineCap = 'square';
  for (let i = 0; i <= bays; i++) {
    const y = i * bh;
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(512, y);
    g.stroke();
  }

  // 主 X 型交叉斜撐
  g.strokeStyle = baseCol;
  g.lineWidth = strokeDiag;
  for (let i = 0; i < bays; i++) {
    const y0 = i * bh;
    const y1 = y0 + bh;
    // 主對角線 X
    g.beginPath();
    g.moveTo(16, y0); g.lineTo(496, y1);
    g.moveTo(496, y0); g.lineTo(16, y1);
    g.stroke();

    // 細部 K 型副斜撐（更像真實東京鐵塔細密鋼桁架）
    g.strokeStyle = hiCol;
    g.lineWidth = strokeFine;
    const ym = (y0 + y1) * 0.5;
    g.beginPath();
    g.moveTo(16, ym); g.lineTo(256, y0);
    g.moveTo(496, ym); g.lineTo(256, y0);
    g.moveTo(16, ym); g.lineTo(256, y1);
    g.moveTo(496, ym); g.lineTo(256, y1);
    g.moveTo(256, y0); g.lineTo(256, y1);
    g.stroke();

    g.strokeStyle = baseCol;
    g.lineWidth = strokeDiag;
  }

  // 下半段弧形拱洞鏤空（只對最底層 lower 啟用：對應 FootTown 上方的經典半圓拱門）
  if (tierType === 'arch') {
    g.globalCompositeOperation = 'destination-out';
    g.beginPath();
    g.arc(256, 512, 168, Math.PI, 0, false);
    g.closePath();
    g.fill();
    g.globalCompositeOperation = 'source-over';
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

// 觀景台全景發光玻璃帷幕貼圖（雙層玻璃窗帶、鋼框立柱、暖白與冷藍室內燈光交錯）
function makeDeckWindowTex(twoTier = true) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const g = c.getContext('2d');
  // 白色外框塗裝（1996 年後大展望台與特別展望台皆為白框）
  g.fillStyle = '#f2e8dc';
  g.fillRect(0, 0, 512, 128);

  const bands = twoTier ? [[18, 38], [72, 38]] : [[26, 76]];
  for (const [by, bh] of bands) {
    // 玻璃深藍底
    const grd = g.createLinearGradient(0, by, 0, by + bh);
    grd.addColorStop(0.0, '#193256');
    grd.addColorStop(0.55, '#fff4cf');
    grd.addColorStop(1.0, '#ffd485');
    g.fillStyle = grd;
    g.fillRect(0, by, 512, bh);

    // 細緻室內亮度變化
    for (let x = 0; x < 512; x += 24) {
      const lit = ((x * 13 + by * 7) % 11) > 2;
      g.fillStyle = lit ? 'rgba(255,244,205,0.62)' : 'rgba(40,92,165,0.35)';
      g.fillRect(x + 3, by + 3, 18, bh - 6);
    }
    // 黑色窗框分隔立柱
    g.fillStyle = '#252c3b';
    for (let x = 0; x < 512; x += 24) {
      g.fillRect(x, by, 4, bh);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

// FootTown 5 層基座建築發光櫥窗貼圖
function makeFootTownTex() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 192;
  const g = c.getContext('2d');
  g.fillStyle = '#332824';
  g.fillRect(0, 0, 512, 192);
  // 5 層樓暖色櫥窗與水平飾帶
  for (let row = 0; row < 5; row++) {
    const y = 16 + row * 34;
    g.fillStyle = row === 4 ? '#f2cf96' : '#584438';
    g.fillRect(0, y - 4, 512, 4);
    for (let x = 8; x < 504; x += 28) {
      const bright = row === 4 || ((x * 7 + row * 19) % 5 !== 0);
      g.fillStyle = bright ? (row === 4 ? '#ffedc2' : (row % 2 === 0 ? '#ffd894' : '#dfeaff')) : '#232836';
      g.fillRect(x, y, 20, 20);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// 柔和暖橘 Landmark Light 光暈精靈貼圖
function makeGlowSpriteTex(inner, mid) {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 128;
  const g = c.getContext('2d');
  const rg = g.createRadialGradient(64, 64, 2, 64, 64, 64);
  rg.addColorStop(0.0, inner);
  rg.addColorStop(0.35, mid);
  rg.addColorStop(1.0, 'rgba(0,0,0,0)');
  g.fillStyle = rg;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// 在相鄰兩個正規化高度 f0..f1 之間建立 4 面微傾梯形開放鋼骨面
function addTrussRing(parent, totalH, f0, f1, mat) {
  const y0 = f0 * totalH;
  const y1 = f1 * totalH;
  const s0 = legHalfSpan(f0) * totalH;
  const s1 = legHalfSpan(f1) * totalH;
  const faces = [
    // [+Z, -Z, +X, -X]
    [[-s0, y0, s0], [s0, y0, s0], [s1, y1, s1], [-s1, y1, s1]],
    [[s0, y0, -s0], [-s0, y0, -s0], [-s1, y1, -s1], [s1, y1, -s1]],
    [[s0, y0, s0], [s0, y0, -s0], [s1, y1, -s1], [s1, y1, s1]],
    [[-s0, y0, -s0], [-s0, y0, s0], [-s1, y1, s1], [-s1, y1, -s1]],
  ];
  const positions = [];
  const uvs = [];
  const indices = [];
  let vi = 0;
  for (const [a, b, c, d] of faces) {
    positions.push(...a, ...b, ...c, ...d);
    uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
    indices.push(vi, vi + 1, vi + 2, vi, vi + 2, vi + 3);
    vi += 4;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, mat);
  parent.add(mesh);
}

// 連接兩點的 3D 結構鋼柱
function addStrut(parent, p0, p1, radius, mat) {
  const dir = new THREE.Vector3().subVectors(p1, p0);
  const len = dir.length();
  if (len < 0.01) return;
  const geo = new THREE.CylinderGeometry(radius, radius * 1.04, len, 6, 1);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.copy(p0).add(p1).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  parent.add(mesh);
}

export function buildTokyoTower(parent, { x = 242, y = -11, z = -126, totalH = 148, rotY = 0.28 } = {}) {
  const tower = new THREE.Group();
  tower.position.set(x, y, z);
  tower.rotation.y = rotY;
  tower.name = 'TokyoTower';

  // 材質：開啟 alphaTest 裁切 + fog:false 讓夜空中鋼骨輪廓銳利清晰不被霧吞噬！
  const latOrangeArch = new THREE.MeshBasicMaterial({
    map: makeLatticeTexture(true, 'arch'),
    alphaTest: 0.35,
    side: THREE.DoubleSide,
    fog: false,
  });
  const latOrangeLow = new THREE.MeshBasicMaterial({
    map: makeLatticeTexture(true, 'lower'),
    alphaTest: 0.35,
    side: THREE.DoubleSide,
    fog: false,
  });
  const latOrangeUp = new THREE.MeshBasicMaterial({
    map: makeLatticeTexture(true, 'upper'),
    alphaTest: 0.35,
    side: THREE.DoubleSide,
    fog: false,
  });
  const latWhiteUp = new THREE.MeshBasicMaterial({
    map: makeLatticeTexture(false, 'upper'),
    alphaTest: 0.35,
    side: THREE.DoubleSide,
    fog: false,
  });

  const solidOrange = new THREE.MeshBasicMaterial({ color: 0xff5a22, fog: false });
  const solidOrangeBright = new THREE.MeshBasicMaterial({ color: 0xff7b38, fog: false });
  const solidWhite = new THREE.MeshBasicMaterial({ color: 0xfff0d9, fog: false });
  const deckFrameWhite = new THREE.MeshBasicMaterial({ color: 0xf4ece0, fog: false });
  const deckUnderGlow = new THREE.MeshBasicMaterial({ color: 0xffd27e, fog: false });

  // 1. 塔底芝公園石台基座 + 5 層 FootTown 建築
  const plinth = new THREE.Mesh(
    new THREE.BoxGeometry(totalH * 0.34, totalH * 0.018, totalH * 0.34),
    new THREE.MeshBasicMaterial({ color: 0x262933, fog: false })
  );
  plinth.position.y = totalH * 0.009;
  tower.add(plinth);

  const ftW = totalH * 0.245;
  const ftH = totalH * 0.092;
  const footTown = new THREE.Mesh(
    new THREE.BoxGeometry(ftW, ftH, ftW),
    new THREE.MeshBasicMaterial({ map: makeFootTownTex(), fog: false })
  );
  footTown.position.y = ftH * 0.5 + totalH * 0.012;
  tower.add(footTown);

  // FootTown 橘色燈帶女兒牆
  const ftTrim = new THREE.Mesh(
    new THREE.BoxGeometry(ftW + 0.8, 1.1, ftW + 0.8),
    solidOrangeBright
  );
  ftTrim.position.y = ftH + totalH * 0.014;
  tower.add(ftTrim);

  // 2. 下半段弧形外擴鋼桁架（0.015 → 0.450 H，國際橘 + 底部拱門鏤空）
  const lowerTiers = [
    [0.015, 0.145, latOrangeArch],
    [0.145, 0.245, latOrangeLow],
    [0.245, 0.345, latOrangeLow],
    [0.345, 0.440, latOrangeLow],
  ];
  for (const [f0, f1, mat] of lowerTiers) {
    addTrussRing(tower, totalH, f0, f1, mat);
  }

  // 3. 四面經典半圓鋼拱門（跨在 FootTown 兩側正上方，讓東京鐵塔辨識度瞬間 100%！）
  for (let side = 0; side < 4; side++) {
    const a = side * (Math.PI / 2);
    const cos = Math.cos(a), sin = Math.sin(a);
    const baseSpan = legHalfSpan(0.085) * totalH;
    const archPts = [];
    for (let k = 0; k <= 12; k++) {
      const t = k / 12;
      const lx = -baseSpan * 0.88 + t * baseSpan * 1.76;
      const archH = Math.sin(t * Math.PI) * totalH * 0.072;
      const yA = totalH * 0.098 + archH;
      const spanAtY = legHalfSpan(yA / totalH) * totalH;
      // 旋轉至四面
      const px = lx * cos + spanAtY * sin;
      const pz = -lx * sin + spanAtY * cos;
      archPts.push(new THREE.Vector3(px, yA, pz));
    }
    const curve = new THREE.CatmullRomCurve3(archPts);
    const archMesh = new THREE.Mesh(new THREE.TubeGeometry(curve, 18, totalH * 0.0085, 6, false), solidOrangeBright);
    tower.add(archMesh);
  }

  // 4. 塔身以上 7 等分橘白交錯開放鋼桁架（0.450 → 0.845 H；Top Deck 249.6m 落在 0.750 H）
  const bandStep = (1.0 - 0.450) / 7;
  const subBreaks = [0.450];
  for (let b = 1; b <= 5; b++) subBreaks.push(0.450 + b * bandStep);
  subBreaks.push(0.845);
  for (let i = 0; i < subBreaks.length - 1; i++) {
    const f0 = subBreaks[i];
    const f1 = subBreaks[i + 1];
    // 避開特別展望台本體重疊的一小段
    if (f0 < 0.740 && f1 > 0.768) {
      const midO = bandIsOrange((f0 + 0.735) * 0.5);
      addTrussRing(tower, totalH, f0, 0.736, midO ? latOrangeUp : latWhiteUp);
      const topO = bandIsOrange((0.768 + f1) * 0.5);
      addTrussRing(tower, totalH, 0.768, f1, topO ? latOrangeUp : latWhiteUp);
    } else {
      const isO = bandIsOrange((f0 + f1) * 0.5);
      addTrussRing(tower, totalH, f0, f1, isO ? latOrangeUp : latWhiteUp);
    }
  }

  // 5. 四角真實 3D 弧形鋼腳骨架（從地表一路向上延伸至 f=0.845，依高度分段著色橘／白）
  const legFSteps = [0.0, 0.08, 0.16, 0.24, 0.32, 0.40, 0.45, 0.529, 0.607, 0.686, 0.764, 0.845];
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  for (let i = 0; i < legFSteps.length - 1; i++) {
    const f0 = legFSteps[i];
    const f1 = legFSteps[i + 1];
    const s0 = legHalfSpan(f0) * totalH;
    const s1 = legHalfSpan(f1) * totalH;
    const mat = bandIsOrange((f0 + f1) * 0.5) ? solidOrange : solidWhite;
    const rad = totalH * (f0 < 0.45 ? 0.0095 - f0 * 0.006 : 0.0056 - (f0 - 0.45) * 0.005);
    for (const [cx, cz] of corners) {
      addStrut(
        tower,
        new THREE.Vector3(cx * s0, f0 * totalH, cz * s0),
        new THREE.Vector3(cx * s1, f1 * totalH, cz * s1),
        Math.max(0.32, rad),
        mat
      );
    }
    // 水平環形鋼樑（每隔一段加上實體環箍，輪廓極立體）
    if (i > 0 && f1 !== 0.45 && f1 !== 0.764) {
      for (let c = 0; c < 4; c++) {
        const [ax, az] = corners[c];
        const [bx, bz] = corners[(c + 1) % 4];
        addStrut(
          tower,
          new THREE.Vector3(ax * s1, f1 * totalH, az * s1),
          new THREE.Vector3(bx * s1, f1 * totalH, bz * s1),
          Math.max(0.24, rad * 0.65),
          mat
        );
      }
    }
  }

  // 6. 主展望台 Main Deck（150m = 0.450 H）：雙層外擴白色觀景台＋斜撐托架＋全景發光窗帶
  {
    const mdY = totalH * 0.450;
    const mdW = totalH * 0.122;
    const mdH = totalH * 0.046;
    const mdTex = makeDeckWindowTex(true);
    const mdSideMat = new THREE.MeshBasicMaterial({ map: mdTex, fog: false });
    const mdMats = [mdSideMat, mdSideMat, deckFrameWhite, deckUnderGlow, mdSideMat, mdSideMat];
    const mainDeck = new THREE.Mesh(new THREE.BoxGeometry(mdW, mdH, mdW), mdMats);
    mainDeck.position.y = mdY;
    tower.add(mainDeck);

    // 上層微內縮屋頂帽檐與觀景護欄
    const mdCap = new THREE.Mesh(new THREE.BoxGeometry(mdW * 0.88, totalH * 0.011, mdW * 0.88), deckFrameWhite);
    mdCap.position.y = mdY + mdH * 0.5 + totalH * 0.005;
    tower.add(mdCap);

    // 展望台底面白色懸挑裙擺
    const mdBase = new THREE.Mesh(new THREE.BoxGeometry(mdW * 0.90, totalH * 0.010, mdW * 0.90), deckUnderGlow);
    mdBase.position.y = mdY - mdH * 0.5 - totalH * 0.004;
    tower.add(mdBase);

    // 四角外擴斜撐托架
    const innerS = legHalfSpan(0.415) * totalH;
    const outerS = mdW * 0.47;
    for (const [cx, cz] of corners) {
      addStrut(
        tower,
        new THREE.Vector3(cx * innerS, totalH * 0.415, cz * innerS),
        new THREE.Vector3(cx * outerS, mdY - mdH * 0.48, cz * outerS),
        totalH * 0.0042,
        solidOrangeBright
      );
    }
  }

  // 7. 特別展望台 Top Deck（249.6m = 0.750 H）：精巧白色玻璃觀景艙
  {
    const tdY = totalH * 0.750;
    const tdW = totalH * 0.058;
    const tdH = totalH * 0.032;
    const tdTex = makeDeckWindowTex(false);
    const tdSideMat = new THREE.MeshBasicMaterial({ map: tdTex, fog: false });
    const tdMats = [tdSideMat, tdSideMat, deckFrameWhite, deckUnderGlow, tdSideMat, tdSideMat];
    const topDeck = new THREE.Mesh(new THREE.BoxGeometry(tdW, tdH, tdW), tdMats);
    topDeck.position.y = tdY;
    tower.add(topDeck);

    const tdCap = new THREE.Mesh(new THREE.BoxGeometry(tdW * 0.84, totalH * 0.009, tdW * 0.84), solidWhite);
    tdCap.position.y = tdY + tdH * 0.5 + totalH * 0.004;
    tower.add(tdCap);
    const tdBase = new THREE.Mesh(new THREE.BoxGeometry(tdW * 0.86, totalH * 0.008, tdW * 0.86), deckUnderGlow);
    tdBase.position.y = tdY - tdH * 0.5 - totalH * 0.003;
    tower.add(tdBase);
  }

  // 8. 廣播天線尖塔（0.845 → 1.000 H）：第 6 白段＋第 7 頂端國際橘段＋橫桿與航空障害紅燈
  {
    const y0 = totalH * 0.845;
    const ySplit = totalH * (0.450 + 6 * bandStep); // 6/7 分界
    const yTop = totalH * 1.0;
    const baseCap = new THREE.Mesh(new THREE.BoxGeometry(totalH * 0.025, totalH * 0.008, totalH * 0.025), solidOrangeBright);
    baseCap.position.y = y0;
    tower.add(baseCap);

    // 白段天線
    const hWhite = ySplit - y0;
    const mastW = new THREE.Mesh(new THREE.CylinderGeometry(totalH * 0.0042, totalH * 0.0080, hWhite, 8), solidWhite);
    mastW.position.y = y0 + hWhite * 0.5;
    tower.add(mastW);

    // 頂端國際橘天線
    const hOrange = yTop - ySplit;
    const mastO = new THREE.Mesh(new THREE.CylinderGeometry(totalH * 0.0018, totalH * 0.0042, hOrange, 8), solidOrangeBright);
    mastO.position.y = ySplit + hOrange * 0.5;
    tower.add(mastO);

    // 天線小橫臂
    for (const fy of [0.875, 0.915, 0.955]) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(totalH * 0.024 * (1.15 - fy), 0.35, 0.35), solidWhite);
      arm.position.y = fy * totalH;
      tower.add(arm);
    }

    // 紅色航空障害燈 + 柔和光暈精靈（頂端、天線中段、特別展望台四角、主展望台四角）
    const redBeaconMat = new THREE.MeshBasicMaterial({ color: 0xff2626, fog: false });
    const redGlowMat = new THREE.SpriteMaterial({
      map: makeGlowSpriteTex('rgba(255,55,45,0.95)', 'rgba(255,30,20,0.35)'),
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    const addBeacon = (bx, by, bz, r = 0.9, gs = 9.0) => {
      const b = new THREE.Mesh(new THREE.SphereGeometry(r, 8, 6), redBeaconMat);
      b.position.set(bx, by, bz);
      tower.add(b);
      const sp = new THREE.Sprite(redGlowMat);
      sp.position.set(bx, by, bz);
      sp.scale.set(gs, gs, 1);
      tower.add(sp);
      return sp;
    };
    const beacons = [];
    beacons.push(addBeacon(0, yTop + 0.5, 0, 1.0, 12.0));
    beacons.push(addBeacon(0, totalH * 0.91, 0, 0.7, 7.5));
    const mdO = totalH * 0.062;
    for (const [cx, cz] of corners) {
      beacons.push(addBeacon(cx * mdO, totalH * 0.482, cz * mdO, 0.45, 4.2));
    }
    tower.userData.beacons = beacons;
  }

  // 9. Landmark Light 暖橘色鈉燈上照光暈層（柔和高雅、不炸白，襯出東京鐵塔夜間靈魂！）
  {
    const warmMat = new THREE.SpriteMaterial({
      map: makeGlowSpriteTex('rgba(255,152,62,0.34)', 'rgba(255,96,28,0.14)'),
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    const glows = [
      [0, totalH * 0.24, 0, totalH * 0.52, totalH * 0.50],
      [0, totalH * 0.46, 0, totalH * 0.40, totalH * 0.24],
      [0, totalH * 0.65, 0, totalH * 0.28, totalH * 0.36],
      [0, totalH * 0.80, 0, totalH * 0.18, totalH * 0.22],
    ];
    for (const [gx, gy, gz, sw, sh] of glows) {
      const sp = new THREE.Sprite(warmMat);
      sp.position.set(gx, gy, gz);
      sp.scale.set(sw, sh, 1);
      tower.add(sp);
    }
  }

  parent.add(tower);
  return tower;
}
