import * as THREE from 'three';
import { loadTex, pbrSet } from './assets.js';
import { loadGlbModels, xform, addGlbInstances } from './glbInstancer.js';

// 居家倉儲大賣場（IKEA / Costco 風格室內環形賽道）環境
// 原則：WebGL2 效能優先，無後處理、無動態大量點光源。
// - 明亮挑高拋光水泥地 + 地上大型白色導引箭頭 + 黃黑安全邊線
// - 鋼構藍色立柱／橘色橫樑貨架 + 紙箱棧板（InstancedMesh）
// - 展示間 S 彎（地毯色塊、木格柵、簡約沙發桌椅、暖光落地燈）
// - 結帳大廳（紅藍黃分區橫幅、編號結帳櫃台、懸吊走道指示牌）
// - 封閉賣場四周彩鋼牆（高處通風百葉 + 綠色 EXIT 出口牌）

const HALL_W = 244; // x: -122 .. +122
const HALL_D = 174; // z: -87 .. +87
const CEIL_H = 12.5;

function seededRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const texCache = new Map();
function cachedTex(key, w, h, draw, { srgb = true, repeat = false } = {}) {
  if (texCache.has(key)) return texCache.get(key);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) {
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
  }
  t.anisotropy = 8;
  texCache.set(key, t);
  return t;
}

// ---------- 程序式貼圖 ----------

// 拋光水泥大廳地板（含伸縮縫網格與微斑駁質感）
function warehouseFloorTex() {
  return cachedTex('wh_floor', 512, 512, (g, w, h) => {
    const rnd = seededRandom(4242);
    g.fillStyle = '#b9b6ae';
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 3200; i++) {
      const v = 185 + Math.floor(rnd() * 34);
      g.fillStyle = `rgba(${v},${v - 2},${v - 7},0.22)`;
      g.fillRect(rnd() * w, rnd() * h, 4 + rnd() * 14, 4 + rnd() * 14);
    }
    // 伸縮縫格線
    g.strokeStyle = 'rgba(110,108,102,0.42)';
    g.lineWidth = 3;
    for (let k = 0; k <= 512; k += 128) {
      g.beginPath(); g.moveTo(k, 0); g.lineTo(k, h); g.stroke();
      g.beginPath(); g.moveTo(0, k); g.lineTo(w, k); g.stroke();
    }
  }, { repeat: true });
}

// 賽道主表面：深一階拋光水泥 + 醒目白色 IKEA 風格大型地上導引箭頭
function warehouseTrackTex() {
  return cachedTex('wh_track_arrow', 512, 512, (g, w, h) => {
    const rnd = seededRandom(1988);
    // 拋光深暖灰環氧地坪
    g.fillStyle = '#686d74';
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 2600; i++) {
      const v = 96 + Math.floor(rnd() * 24);
      g.fillStyle = `rgba(${v},${v + 1},${v + 3},0.18)`;
      g.fillRect(rnd() * w, rnd() * h, 3 + rnd() * 8, 3 + rnd() * 12);
    }
    // 橫向水泥縫
    g.strokeStyle = 'rgba(70,74,78,0.35)';
    g.lineWidth = 3;
    g.beginPath(); g.moveTo(0, 0); g.lineTo(w, 0); g.stroke();
    g.beginPath(); g.moveTo(0, h / 2); g.lineTo(w, h / 2); g.stroke();

    // 兩側白色內邊線
    g.fillStyle = 'rgba(248,250,252,0.85)';
    g.fillRect(14, 0, 10, h);
    g.fillRect(w - 24, 0, 10, h);

    // 招牌白色大型地上導引箭頭（朝 +v 前進方向，Canvas y=0 為 +v 頂端）
    g.fillStyle = 'rgba(255,255,255,0.92)';
    const cx = w / 2;
    g.beginPath();
    g.moveTo(cx, 62);           // 箭尖
    g.lineTo(cx + 122, 232);    // 右翼
    g.lineTo(cx + 52, 232);     // 右內角
    g.lineTo(cx + 52, 444);     // 右桿底
    g.lineTo(cx - 52, 444);     // 左桿底
    g.lineTo(cx - 52, 232);     // 左內角
    g.lineTo(cx - 122, 232);    // 左翼
    g.closePath();
    g.fill();

    // 箭頭微磨損感（少量淺灰細點）
    for (let i = 0; i < 160; i++) {
      g.fillStyle = 'rgba(139,142,146,0.22)';
      g.fillRect(cx - 120 + rnd() * 240, 62 + rnd() * 380, 3 + rnd() * 6, 3 + rnd() * 6);
    }
  }, { repeat: true });
}

// 黃黑警示條紋邊界線
function safetyStripeTex() {
  return cachedTex('wh_safety_stripe', 64, 128, (g, w, h) => {
    g.fillStyle = '#f4c018';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#1b1d20';
    for (let y = -64; y < h + 64; y += 64) {
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(w, y + 26);
      g.lineTo(w, y + 54);
      g.lineTo(0, y + 28);
      g.closePath();
      g.fill();
    }
  }, { repeat: true });
}

// 倉庫外牆：淺灰波浪鋼板 + IKEA/Costco 藍紅黃色帶 + 高處通風百葉
function warehouseWallTex() {
  return cachedTex('wh_wall', 1024, 256, (g, w, h) => {
    g.fillStyle = '#d4d6d8';
    g.fillRect(0, 0, w, h);
    // 垂直彩鋼板接縫
    for (let x = 0; x < w; x += 16) {
      g.fillStyle = x % 32 === 0 ? 'rgba(0,0,0,0.06)' : 'rgba(255,255,255,0.12)';
      g.fillRect(x, 0, 4, h);
    }
    // 底部防撞深灰牆腳
    g.fillStyle = '#5a6068';
    g.fillRect(0, h * 0.80, w, h * 0.20);
    // 鮮明賣場紅黃藍識別色帶
    g.fillStyle = '#0058a3';
    g.fillRect(0, h * 0.62, w, 14);
    g.fillStyle = '#ffda1a';
    g.fillRect(0, h * 0.68, w, 8);
    g.fillStyle = '#e31837';
    g.fillRect(0, h * 0.72, w, 6);
    // 高處通風百葉窗
    for (let x = 80; x < w; x += 256) {
      g.fillStyle = '#707780';
      g.fillRect(x, 26, 92, 42);
      g.fillStyle = '#40454c';
      for (let ly = 32; ly < 64; ly += 8) g.fillRect(x + 6, ly, 80, 4);
    }
  }, { repeat: true });
}

// 懸吊走道指示牌貼圖
function aisleSignTex(key, code, title, bg = '#0058a3', fg = '#ffda1a') {
  return cachedTex(`wh_sign_${key}`, 512, 160, (g, w, h) => {
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    g.strokeStyle = '#ffffff';
    g.lineWidth = 8;
    g.strokeRect(8, 8, w - 16, h - 16);

    g.fillStyle = fg;
    g.beginPath();
    g.roundRect(24, 28, 128, 104, 10);
    g.fill();
    g.fillStyle = bg === '#e31837' ? '#b01228' : '#0b2f55';
    g.font = 'bold 54px "Noto Sans TC", sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(code, 88, 82);

    g.fillStyle = '#ffffff';
    g.textAlign = 'left';
    g.font = 'bold 46px "Noto Sans TC", sans-serif';
    g.fillText(title, 174, 82, w - 198);
  });
}

// 紙箱貼圖（含膠帶與條碼標籤）
function cartonTex() {
  return cachedTex('wh_carton', 128, 128, (g, w, h) => {
    g.fillStyle = '#c59d6c';
    g.fillRect(0, 0, w, h);
    // 封箱膠帶
    g.fillStyle = '#a87f4f';
    g.fillRect(0, h * 0.44, w, 12);
    g.fillRect(w * 0.45, 0, 12, h);
    // 白色物流條碼貼紙
    g.fillStyle = '#f4f2ec';
    g.fillRect(14, 16, 36, 26);
    g.fillStyle = '#222';
    for (let x = 18; x < 46; x += 4) g.fillRect(x, 22, 2, 14);
  });
}

// 出口指示牌
function exitSignTex() {
  return cachedTex('wh_exit', 128, 64, (g, w, h) => {
    g.fillStyle = '#128a45';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = '#eafff0';
    g.lineWidth = 4;
    g.strokeRect(4, 4, w - 8, h - 8);
    g.fillStyle = '#ffffff';
    g.font = 'bold 28px "Noto Sans TC", sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('EXIT 出口', w / 2, h / 2 + 1);
  });
}

// 結帳櫃台編號牌
function laneNumTex(num) {
  return cachedTex(`wh_lane_${num}`, 128, 128, (g, w, h) => {
    g.fillStyle = num % 2 === 0 ? '#0058a3' : '#e31837';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = '#ffda1a';
    g.lineWidth = 8;
    g.strokeRect(6, 6, w - 12, h - 12);
    g.fillStyle = '#ffffff';
    g.font = 'bold 74px "Noto Sans TC", sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(String(num), w / 2, h / 2 + 3);
  });
}

// ---------- 沿賽道幾何 ----------

function flatRibbon(track, l0, l1, y, { uvW = 1, uvH = 1, flipWinding = false } = {}) {
  const n = track.n;
  const pos = [], uv = [], idx = [], nor = [];
  for (let i = 0; i <= n; i++) {
    const k = i % n;
    const nx = -track.tz[k], nz = track.tx[k];
    pos.push(track.x[k] + nx * l0, y, track.z[k] + nz * l0);
    pos.push(track.x[k] + nx * l1, y, track.z[k] + nz * l1);
    nor.push(0, 1, 0, 0, 1, 0);
    // uv y 隨著弧長前進增加（讓箭頭朝前進方向）
    uv.push(0, track.s[i] / uvH, uvW, track.s[i] / uvH);
  }
  for (let i = 0; i < n; i++) {
    const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
    if (flipWinding) idx.push(a, c, b, b, c, d);
    else idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

// ---------- 建立環境 ----------

export async function buildWarehouseEnvironment(scene, group, track) {
  const hw = track.halfWidth; // 4.8
  const shoulder = 0.9;
  const laneHW = hw + shoulder; // 5.7
  const stripeW = 0.36;
  const bollardLat = laneHW + stripeW + 0.24; // 6.3
  const len = track.length;

  // 載入近景真實 CC0 3D 模型（重用既有辦公室模型 + 新增賣場／倉儲模型）
  const modelsPromise = loadGlbModels({
    sofa: 'models/warehouse/sofa_02.glb',
    coffeeTable: 'models/warehouse/modern_coffee_table_01.glb',
    woodCrate: 'models/warehouse/wooden_crate_01.glb',
    plasticCrate: 'models/warehouse/plastic_crate_02.glb',
    shelf: 'models/warehouse/steel_frame_shelves_01.glb',
    barrel: 'models/warehouse/Barrel_01.glb',
    handTruck: 'models/warehouse/hand_truck.glb',
    armchair: 'models/office/modern_arm_chair_01.glb',
    plant: 'models/office/potted_plant_02.glb',
    wetSign: 'models/office/WetFloorSign_01.glb',
    extinguisher: 'models/office/korean_fire_extinguisher_01.glb',
  });

  // 1. 拋光水泥大廳地板
  const floorGeo = new THREE.PlaneGeometry(HALL_W, HALL_D);
  floorGeo.rotateX(-Math.PI / 2);
  {
    const uv = floorGeo.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (HALL_W / 14), uv.getY(i) * (HALL_D / 14));
  }
  const concPbr = pbrSet('concrete_floor_02');
  const floorMat = new THREE.MeshStandardMaterial({
    map: warehouseFloorTex(),
    normalMap: concPbr.normalMap,
    roughness: 0.78,
    metalness: 0.04,
    envMapIntensity: 0.52,
  });
  floorMat.normalScale.set(0.22, 0.22);
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.receiveShadow = true;
  group.add(floor);

  // 2. 賽道表面（含招牌白色 IKEA 導引箭頭）
  const trackMat = new THREE.MeshStandardMaterial({
    map: warehouseTrackTex(),
    roughness: 0.62,
    metalness: 0.05,
    envMapIntensity: 0.48,
  });
  const trackMesh = new THREE.Mesh(flatRibbon(track, -laneHW, laneHW, 0.012, { uvW: 1, uvH: 18.5 }), trackMat);
  trackMesh.receiveShadow = true;
  group.add(trackMesh);

  // 黃黑安全警示邊界線（取代紅白路緣與高護欄，保有賣場開闊視野）
  const stripeMat = new THREE.MeshStandardMaterial({ map: safetyStripeTex(), roughness: 0.65 });
  for (const sgn of [-1, 1]) {
    const sg = flatRibbon(track, sgn * laneHW, sgn * (laneHW + stripeW), 0.018, { uvW: 1, uvH: 1.5, flipWinding: sgn < 0 });
    const sm = new THREE.Mesh(sg, stripeMat);
    sm.receiveShadow = true;
    group.add(sm);
  }

  // 3. 低矮黃色防撞護柱（InstancedMesh，清楚標示賽道界線又不擋視線）
  {
    const step = 7.5;
    const count = Math.floor(len / step);
    const bolGeo = new THREE.CylinderGeometry(0.11, 0.13, 0.62, 8);
    const capGeo = new THREE.CylinderGeometry(0.12, 0.12, 0.12, 8);
    const bolMat = new THREE.MeshStandardMaterial({ color: 0xf4c21c, roughness: 0.45, metalness: 0.15 });
    const capMat = new THREE.MeshStandardMaterial({ color: 0x202226, roughness: 0.6 });
    const bols = new THREE.InstancedMesh(bolGeo, bolMat, count * 2);
    const caps = new THREE.InstancedMesh(capGeo, capMat, count * 2);
    const d = new THREE.Object3D();
    let idx = 0;
    for (let i = 0; i < count; i++) {
      const s = i * (len / count);
      for (const sgn of [-1, 1]) {
        const p = track.pointAtS(s, sgn * bollardLat);
        d.position.set(p.x, 0.31, p.z);
        d.rotation.set(0, 0, 0);
        d.scale.set(1, 1, 1);
        d.updateMatrix();
        bols.setMatrixAt(idx, d.matrix);
        d.position.set(p.x, 0.56, p.z);
        d.updateMatrix();
        caps.setMatrixAt(idx, d.matrix);
        idx++;
      }
    }
    group.add(bols, caps);
  }

  // 4. 封閉大賣場天花板、鋼構桁架與明亮日光燈帶
  {
    const ceil = new THREE.Mesh(
      new THREE.PlaneGeometry(HALL_W, HALL_D),
      new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.9, side: THREE.DoubleSide })
    );
    ceil.rotation.x = Math.PI / 2;
    ceil.position.y = CEIL_H;
    group.add(ceil);

    // 鋼構橫樑桁架（InstancedMesh）
    const trussGeo = new THREE.BoxGeometry(0.45, 0.72, HALL_D);
    const trussMat = new THREE.MeshStandardMaterial({
      color: 0x5c626b,
      metalness: 0.38,
      roughness: 0.66,
      envMapIntensity: 0.5,
    });
    const txPositions = [];
    for (let x = -110; x <= 110; x += 22) txPositions.push(x);
    const trusses = new THREE.InstancedMesh(trussGeo, trussMat, txPositions.length);
    const d = new THREE.Object3D();
    txPositions.forEach((x, i) => {
      d.position.set(x, CEIL_H - 0.55, 0);
      d.rotation.set(0, 0, 0);
      d.scale.set(1, 1, 1);
      d.updateMatrix();
      trusses.setMatrixAt(i, d.matrix);
    });
    group.add(trusses);

    // 日光燈長條（InstancedMesh 純自發光）
    const lampPts = [];
    for (let x = -104; x <= 104; x += 26) {
      for (let z = -72; z <= 72; z += 18) lampPts.push([x, z]);
    }
    const lampGeo = new THREE.BoxGeometry(9.0, 0.14, 0.65);
    const lampMat = new THREE.MeshBasicMaterial({ color: 0xf7fbff });
    const lamps = new THREE.InstancedMesh(lampGeo, lampMat, lampPts.length);
    lampPts.forEach(([x, z], i) => {
      d.position.set(x, CEIL_H - 0.95, z);
      d.rotation.set(0, 0, 0);
      d.updateMatrix();
      lamps.setMatrixAt(i, d.matrix);
    });
    group.add(lamps);
  }

  // 5. 四面賣場彩鋼外牆 + 綠色 EXIT 出口燈
  {
    const wallMat = new THREE.MeshStandardMaterial({ map: warehouseWallTex(), roughness: 0.78, side: THREE.DoubleSide });
    const walls = [
      { w: HALL_W, x: 0, z: -HALL_D / 2, ry: 0 },
      { w: HALL_W, x: 0, z: HALL_D / 2, ry: Math.PI },
      { w: HALL_D, x: -HALL_W / 2, z: 0, ry: Math.PI / 2 },
      { w: HALL_D, x: HALL_W / 2, z: 0, ry: -Math.PI / 2 },
    ];
    const exitMat = new THREE.MeshBasicMaterial({ map: exitSignTex() });
    for (const wl of walls) {
      const geo = new THREE.PlaneGeometry(wl.w, CEIL_H);
      const uv = geo.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (wl.w / 38), uv.getY(i));
      const m = new THREE.Mesh(geo, wallMat);
      m.position.set(wl.x, CEIL_H / 2, wl.z);
      m.rotation.y = wl.ry;
      group.add(m);

      // 每面牆放置兩盞綠色 EXIT 標示
      for (const offset of [-wl.w * 0.25, wl.w * 0.25]) {
        const ex = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.3), exitMat);
        const dirX = Math.cos(wl.ry), dirZ = -Math.sin(wl.ry);
        const inX = Math.sin(wl.ry), inZ = Math.cos(wl.ry);
        ex.position.set(wl.x + dirX * offset + inX * 0.15, 4.4, wl.z + dirZ * offset + inZ * 0.15);
        ex.rotation.y = wl.ry;
        group.add(ex);
      }
    }
  }

  // 6. 高聳藍色鋼構／橘色橫樑棧板貨架與堆疊紙箱（InstancedMesh）
  {
    const rnd = seededRandom(8899);
    const rackPlacements = [];
    // 在大廳網格排列貨架排，嚴格避開賽道中心線（dist >= hw + 4.4m）與結帳區
    const tryAddRack = (x, z, rot) => {
      if (Math.abs(x) > HALL_W / 2 - 7 || Math.abs(z) > HALL_D / 2 - 7) return;
      // 檢查整個貨架長邊中點與兩端都離賽道安全
      const dx = Math.cos(rot) * 4.5, dz = -Math.sin(rot) * 4.5;
      for (const k of [-1, 0, 1]) {
        const nr = track.nearest(x + dx * k, z + dz * k);
        if (nr.dist < hw + 4.4) return;
      }
      // 避開中央展示間 S 彎區域 (x in [-32, 32], z in [8, 46])
      if (x > -34 && x < 34 && z > 8 && z < 46) return;
      rackPlacements.push({ x, z, rot });
    };

    // 東西側高架貨架走道（平行 Z 軸）
    for (let x = -112; x <= 112; x += 14) {
      for (let z = -34; z <= 64; z += 13) {
        tryAddRack(x, z, Math.PI / 2);
      }
    }
    // 北側結帳後方與南側長通道
    for (let x = -72; x <= 72; x += 14) {
      tryAddRack(x, -76, 0);
      tryAddRack(x, 76, 0);
    }

    const R = rackPlacements.length;
    if (R > 0) {
      const rackLen = 9.0, rackDepth = 2.2, rackH = 7.4;
      const postGeo = new THREE.BoxGeometry(0.18, rackH, 0.18);
      const beamGeo = new THREE.BoxGeometry(rackLen, 0.22, 0.14);
      const deckGeo = new THREE.BoxGeometry(rackLen - 0.1, 0.1, rackDepth - 0.1);
      const boxGeo = new THREE.BoxGeometry(1, 1, 1);

      const blueMat = new THREE.MeshStandardMaterial({ color: 0x16529c, roughness: 0.48, metalness: 0.45 });
      const orangeMat = new THREE.MeshStandardMaterial({ color: 0xe6651c, roughness: 0.48, metalness: 0.35 });
      const palletMat = new THREE.MeshStandardMaterial({ color: 0x9b7c54, roughness: 0.85 });
      const boxMat = new THREE.MeshStandardMaterial({ map: cartonTex(), roughness: 0.82 });

      const posts = new THREE.InstancedMesh(postGeo, blueMat, R * 4);
      const beams = new THREE.InstancedMesh(beamGeo, orangeMat, R * 6);
      const decks = new THREE.InstancedMesh(deckGeo, palletMat, R * 3);
      const boxes = new THREE.InstancedMesh(boxGeo, boxMat, R * 9);

      const d = new THREE.Object3D();
      const q = new THREE.Quaternion();
      const yAxis = new THREE.Vector3(0, 1, 0);
      const vLocal = new THREE.Vector3();
      let pi = 0, bi = 0, di = 0, ci = 0;

      for (const rk of rackPlacements) {
        q.setFromAxisAngle(yAxis, rk.rot);
        const put = (mesh, idx, lx, ly, lz, sx = 1, sy = 1, sz = 1) => {
          vLocal.set(lx, ly, lz).applyQuaternion(q);
          d.position.set(rk.x + vLocal.x, ly, rk.z + vLocal.z);
          d.quaternion.copy(q);
          d.scale.set(sx, sy, sz);
          d.updateMatrix();
          mesh.setMatrixAt(idx, d.matrix);
        };
        for (const sx of [-rackLen / 2, rackLen / 2]) {
          for (const sz of [-rackDepth / 2, rackDepth / 2]) {
            put(posts, pi++, sx, rackH / 2, sz);
          }
        }
        const shelves = [0.25, 2.55, 4.9];
        for (const sy of shelves) {
          put(decks, di++, 0, sy, 0);
          put(beams, bi++, 0, sy - 0.08, -rackDepth / 2);
          put(beams, bi++, 0, sy - 0.08, rackDepth / 2);
          // 每層放 3 組紙箱棧板
          for (const bx of [-2.8, 0, 2.8]) {
            const bw = 1.6 + rnd() * 0.7;
            const bh = 1.1 + rnd() * 0.85;
            const bd = 1.4 + rnd() * 0.4;
            put(boxes, ci++, bx, sy + 0.05 + bh / 2, (rnd() - 0.5) * 0.25, bw, bh, bd);
          }
        }
      }
      group.add(posts, beams, decks, boxes);
    }
  }

  // 7. 結帳大廳（起跑直線區）：編號結帳櫃台與紅藍黃分區橫幅
  {
    const counterBaseMat = new THREE.MeshStandardMaterial({ color: 0x2f343c, roughness: 0.65 });
    const beltMat = new THREE.MeshStandardMaterial({ color: 0x16181c, roughness: 0.8 });
    const zoneColors = [0x0058a3, 0xffda1a, 0xe31837];
    // 在起跑直線北側排列 6 座結帳櫃台（避開賽道）
    for (let i = 0; i < 6; i++) {
      const cx = -30 + i * 13;
      const cz = -66.0;
      if (track.nearest(cx, cz).dist < hw + 3.8) continue;
      const g = new THREE.Group();
      g.position.set(cx, 0, cz);
      const body = new THREE.Mesh(new THREE.BoxGeometry(5.2, 1.0, 1.6), counterBaseMat);
      body.position.y = 0.5;
      g.add(body);
      const top = new THREE.Mesh(new THREE.BoxGeometry(5.0, 0.08, 1.4), beltMat);
      top.position.y = 1.04;
      g.add(top);
      // 編號立燈柱
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.2, 6), counterBaseMat);
      pole.position.set(-2.0, 2.1, 0);
      g.add(pole);
      const boxSign = new THREE.Mesh(
        new THREE.BoxGeometry(0.85, 0.85, 0.85),
        new THREE.MeshBasicMaterial({ map: laneNumTex(i + 1) })
      );
      boxSign.position.set(-2.0, 3.2, 0);
      g.add(boxSign);
      group.add(g);
    }

    // 結帳區上方紅藍黃懸吊彩色橫幅
    for (let i = 0; i < 3; i++) {
      const bx = -22 + i * 14;
      const banner = new THREE.Mesh(
        new THREE.BoxGeometry(0.18, 1.45, 13.6),
        new THREE.MeshBasicMaterial({ color: zoneColors[i] })
      );
      banner.position.set(bx, 9.1, -56);
      group.add(banner);
      for (const sz of [-5.2, 5.2]) {
        const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, CEIL_H - 9.1, 5), counterBaseMat);
        rod.position.set(bx, 9.1 + (CEIL_H - 9.1) / 2, -56 + sz);
        group.add(rod);
      }
    }
  }

  const showroomPlacements = [];
  // 8. 樣品展示間區（中央 S 彎兩側）：色彩地毯、木格柵隔板、簡約家具量體與暖燈
  {
    const rugDefs = [
      { x: -10, z: 38, w: 12, d: 8, col: 0x2c5b8c },
      { x: 32, z: 14, w: 11, d: 7, col: 0xc95238 },
      { x: -20, z: 10, w: 10, d: 7, col: 0x4d7354 },
      { x: 10, z: 10, w: 11, d: 6.5, col: 0xd9b144 },
    ];
    const woodMat = new THREE.MeshStandardMaterial({ color: 0xba8d58, roughness: 0.72 });
    const shadeMat = new THREE.MeshBasicMaterial({ color: 0xffebb8 });
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x2c2e32, roughness: 0.5 });

    for (const r of rugDefs) {
      let rugSafe = true;
      for (const sx of [-r.w / 2, 0, r.w / 2]) for (const sz of [-r.d / 2, 0, r.d / 2]) {
        if (track.nearest(r.x + sx, r.z + sz).dist < bollardLat + 0.6) rugSafe = false;
      }
      if (!rugSafe) continue;
      const rug = new THREE.Mesh(
        new THREE.PlaneGeometry(r.w, r.d),
        new THREE.MeshStandardMaterial({ color: r.col, roughness: 0.92 })
      );
      rug.rotation.x = -Math.PI / 2;
      rug.position.set(r.x, 0.015, r.z);
      group.add(rug);

      // 展示隔板牆
      const part = new THREE.Mesh(new THREE.BoxGeometry(r.w * 0.72, 2.8, 0.2), woodMat);
      part.position.set(r.x, 1.4, r.z + r.d * 0.35);
      group.add(part);
      // 展示牆色塊背板（增加樣品間層次）
      const panel = new THREE.Mesh(new THREE.BoxGeometry(r.w * 0.56, 2.2, 0.24), new THREE.MeshStandardMaterial({ color: r.col, roughness: 0.85 }));
      panel.position.set(r.x, 1.45, r.z + r.d * 0.35);
      group.add(panel);

      // 真實 CC0 展示家具在後方統一以 InstancedMesh 放置（保留地毯、展示背板與暖燈）
      showroomPlacements.push(r);

      // 暖光立燈
      const lp = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 2.1, 6), poleMat);
      lp.position.set(r.x + 2.8, 1.05, r.z + 1.2);
      group.add(lp);
      const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.42, 0.5, 10), shadeMat);
      shade.position.set(r.x + 2.8, 2.2, r.z + 1.2);
      group.add(shade);
    }
  }

  // 9. 懸吊走道編號牌（高掛在 y=6.8m，遠高於鏡頭，轉彎前超有賣場感）
  {
    const signs = [
      { u: 0.08, key: 'chk', code: 'OUT', title: '結帳大廳', bg: '#0058a3', fg: '#ffda1a' },
      { u: 0.26, key: 'a1', code: 'A1', title: '倉儲取貨區', bg: '#e31837', fg: '#ffda1a' },
      { u: 0.48, key: 'b2', code: 'B2', title: '客廳展示間', bg: '#0058a3', fg: '#ffda1a' },
      { u: 0.64, key: 'c3', code: 'C3', title: '餐廳與燈飾', bg: '#0058a3', fg: '#ffda1a' },
      { u: 0.80, key: 'd4', code: 'D4', title: '底端迴轉取貨區', bg: '#e6651c', fg: '#fff6d6' },
    ];
    const cableMat = new THREE.MeshStandardMaterial({ color: 0x3b3f45, roughness: 0.6 });
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x1e2228, roughness: 0.5 });
    for (const sg of signs) {
      const s = sg.u * len;
      const p = track.pointAtS(s);
      const g = new THREE.Group();
      g.position.set(p.x, 6.8, p.z);
      g.rotation.y = p.heading;

      const body = new THREE.Mesh(new THREE.BoxGeometry(7.8, 2.25, 0.16), frameMat);
      g.add(body);
      const tex = aisleSignTex(sg.key, sg.code, sg.title, sg.bg, sg.fg);
      const sm = new THREE.MeshBasicMaterial({ map: tex });
      const f1 = new THREE.Mesh(new THREE.PlaneGeometry(7.56, 2.08), sm);
      f1.position.z = -0.09; f1.rotation.y = Math.PI;
      const f2 = new THREE.Mesh(new THREE.PlaneGeometry(7.56, 2.08), sm);
      f2.position.z = 0.09;
      g.add(f1, f2);

      for (const sx of [-3.1, 3.1]) {
        const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, CEIL_H - 6.8, 4), cableMat);
        cable.position.set(sx, (CEIL_H - 6.8) / 2 + 0.9, 0);
        g.add(cable);
      }
      group.add(g);
    }
  }


  // 10. 近景真實 CC0 3D 道具實例化放置（展示間家具、木箱／塑膠物流箱、工業油桶、手推車、警示立牌、滅火器）
  const models = await modelsPromise;
  {
    const rnd = seededRandom(5150);
    // 10a. 展示間真實家具（沙發、茶几、單人扶手椅、盆栽、鋼架層架）
    const sofaM = [], tblM = [], armM = [], plantM = [], shelfM = [];
    for (const r of showroomPlacements) {
      const f = 1.45; // 放大到與賽道／大廳比例舒服協調的展示尺寸
      if (models.sofa) {
        const s = (2.75 / Math.max(0.5, models.sofa.size.x)) * (f * 0.85);
        sofaM.push(xform(r.x - 1.3, 0.02, r.z + 0.6, Math.PI, s));
      }
      if (models.coffeeTable) {
        const s = (1.35 / Math.max(0.3, models.coffeeTable.size.x)) * (f * 0.85);
        tblM.push(xform(r.x - 1.2, 0.02, r.z - 1.0, 0, s));
      }
      if (models.armchair) {
        const s = (0.95 / Math.max(0.3, models.armchair.size.x)) * (f * 0.85);
        armM.push(xform(r.x + 1.9, 0.02, r.z - 0.1, -Math.PI * 0.65, s));
      }
      if (models.plant) {
        const s = (1.45 / Math.max(0.3, models.plant.size.y)) * (f * 0.8);
        plantM.push(xform(r.x - r.w * 0.36, 0.02, r.z + r.d * 0.22, rnd() * Math.PI * 2, s));
        plantM.push(xform(r.x + r.w * 0.36, 0.02, r.z - r.d * 0.18, rnd() * Math.PI * 2, s * 0.92));
      }
      if (models.shelf) {
        const s = (2.3 / Math.max(0.5, models.shelf.size.y));
        shelfM.push(xform(r.x + r.w * 0.28, 0.02, r.z + r.d * 0.25, Math.PI, s));
      }
    }
    addGlbInstances(group, models.sofa, sofaM, { receiveShadow: true });
    addGlbInstances(group, models.coffeeTable, tblM, { receiveShadow: true });
    addGlbInstances(group, models.armchair, armM, { receiveShadow: true });
    addGlbInstances(group, models.plant, plantM);
    addGlbInstances(group, models.shelf, shelfM);

    // 10b. 沿賽道兩側安全外緣（嚴格距護柱 >= 1.2m）擺放真實物流道具
    const woodCrateM = [], plasticCrateM = [], barrelM = [], handTruckM = [], wetSignM = [], extM = [];
    const safeProp = (x, z, extra = 1.3) => {
      if (Math.abs(x) > HALL_W / 2 - 4 || Math.abs(z) > HALL_D / 2 - 4) return false;
      return track.nearest(x, z).dist >= bollardLat + extra;
    };

    // 結帳區與起跑直線兩側顯眼近景：手推車、堆疊木箱、塑膠物流箱、黃色小心地滑牌
    for (const [sFrac, side] of [
      [0.025, 1], [0.055, -1], [0.09, 1], [0.14, 1], [0.18, -1],
      [0.24, 1], [0.30, -1], [0.38, 1], [0.46, 1], [0.56, -1],
      [0.64, 1], [0.72, -1], [0.79, 1], [0.86, -1], [0.92, 1], [0.96, -1],
    ]) {
      const s = sFrac * len;
      const p = track.pointAtS(s, side * (bollardLat + 1.9 + rnd() * 1.1));
      if (!safeProp(p.x, p.z, 1.3)) continue;
      const rot = p.heading + (rnd() - 0.5) * 0.6;
      const roll = Math.floor(sFrac * 100) % 4;
      if (roll === 0 && models.woodCrate) {
        const sc = 1.45 / Math.max(0.3, models.woodCrate.size.y);
        woodCrateM.push(xform(p.x, 0, p.z, rot, sc));
        woodCrateM.push(xform(p.x + p.tx * 1.5, 0, p.z + p.tz * 1.5, rot + 0.15, sc * 0.92));
        woodCrateM.push(xform(p.x + p.tx * 0.4, 1.43, p.z + p.tz * 0.4, rot - 0.2, sc * 0.85));
      } else if (roll === 1 && models.plasticCrate) {
        const sc = 0.72 / Math.max(0.2, models.plasticCrate.size.y);
        plasticCrateM.push(xform(p.x, 0, p.z, rot, sc));
        plasticCrateM.push(xform(p.x, 0.71, p.z, rot + 0.18, sc));
        plasticCrateM.push(xform(p.x + p.tx * 1.25, 0, p.z + p.tz * 1.25, rot - 0.1, sc));
      } else if (roll === 2 && models.barrel) {
        const sc = 1.12 / Math.max(0.3, models.barrel.size.y);
        barrelM.push(xform(p.x, 0, p.z, rot, sc));
        barrelM.push(xform(p.x + p.tx * 0.92, 0, p.z + p.tz * 0.92, rot + 1.1, sc));
        barrelM.push(xform(p.x + p.tx * 0.46 + p.nx * side * 0.85, 0, p.z + p.tz * 0.46 + p.nz * side * 0.85, rot + 2.0, sc));
      } else if (models.handTruck) {
        const sc = 1.45 / Math.max(0.3, models.handTruck.size.y);
        handTruckM.push(xform(p.x, 0, p.z, rot + Math.PI * 0.5, sc));
      }
    }

    // 明確在起跑視角與彎道旁多擺幾組顯眼道具（確保進場第一眼就看到真實 CC0 模型）
    for (const [s, side, kind] of [
      [16, 1, 'handTruck'], [24, 1, 'woodCrate'], [34, 1, 'barrel'], [44, -1, 'plasticCrate'],
      [20, 1, 'wetSign'], [290, 1, 'wetSign'], [360, -1, 'wetSign'], [470, 1, 'wetSign'],
      [10, 1, 'extinguisher'], [155, -1, 'extinguisher'], [320, 1, 'extinguisher'], [430, -1, 'extinguisher'],
    ]) {
      const p = track.pointAtS(s, side * (bollardLat + (kind === 'wetSign' || kind === 'extinguisher' ? 1.15 : 2.1)));
      if (!safeProp(p.x, p.z, kind === 'wetSign' || kind === 'extinguisher' ? 0.85 : 1.4)) continue;
      if (kind === 'handTruck' && models.handTruck) {
        const sc = 1.55 / Math.max(0.3, models.handTruck.size.y);
        handTruckM.push(xform(p.x, 0, p.z, p.heading - Math.PI * 0.35, sc));
      } else if (kind === 'woodCrate' && models.woodCrate) {
        const sc = 1.5 / Math.max(0.3, models.woodCrate.size.y);
        woodCrateM.push(xform(p.x, 0, p.z, p.heading + 0.12, sc));
        woodCrateM.push(xform(p.x + p.tx * 1.4, 0, p.z + p.tz * 1.4, p.heading - 0.1, sc));
        woodCrateM.push(xform(p.x + p.tx * 0.25, 1.48, p.z + p.tz * 0.25, p.heading + 0.35, sc * 0.9));
      } else if (kind === 'barrel' && models.barrel) {
        const sc = 1.15 / Math.max(0.3, models.barrel.size.y);
        barrelM.push(xform(p.x, 0, p.z, p.heading, sc));
        barrelM.push(xform(p.x + p.tx * 0.95, 0, p.z + p.tz * 0.95, p.heading + 1.2, sc));
      } else if (kind === 'plasticCrate' && models.plasticCrate) {
        const sc = 0.78 / Math.max(0.2, models.plasticCrate.size.y);
        plasticCrateM.push(xform(p.x, 0, p.z, p.heading + 0.2, sc));
        plasticCrateM.push(xform(p.x, 0.77, p.z, p.heading - 0.15, sc));
      } else if (kind === 'wetSign' && models.wetSign) {
        const sc = 0.95 / Math.max(0.2, models.wetSign.size.y);
        wetSignM.push(xform(p.x, 0, p.z, p.heading + (side > 0 ? -0.5 : 0.5), sc));
      } else if (kind === 'extinguisher' && models.extinguisher) {
        const sc = 0.9 / Math.max(0.2, models.extinguisher.size.y);
        extM.push(xform(p.x, 0, p.z, p.heading, sc));
      }
    }

    addGlbInstances(group, models.woodCrate, woodCrateM, { receiveShadow: true });
    addGlbInstances(group, models.plasticCrate, plasticCrateM, { receiveShadow: true });
    addGlbInstances(group, models.barrel, barrelM, { receiveShadow: true });
    addGlbInstances(group, models.handTruck, handTruckM);
    addGlbInstances(group, models.wetSign, wetSignM);
    addGlbInstances(group, models.extinguisher, extM);
  }

  return {
    fog: new THREE.FogExp2(0xd2d4d2, 0.0018),
    cameraFar: 420,
  };
}
