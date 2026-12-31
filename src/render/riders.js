import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { loadTintMask, loadGearMask, applyOutfitTint } from './riderTint.js';
import { buildHelmet, buildAutoGear } from './helmets.js';

// 擬真騎士：Microsoft Rocketbox 人物（MIT 授權，見 public/models/LICENSE-Microsoft-Rocketbox.txt）
// 在 Blender 中擺成坐姿，並為左右腳各自烘焙數個踩地姿勢為形態鍵（morph targets）：
// 上半身另擺成滑行姿勢：軀幹側轉約 75 度、頭部相對軀幹再轉約 65 度（頸部可動範圍內）越過肩膀望向行進方向（椅背方向），
// 左手往後扶椅背側邊、右手扶身體右側的椅面邊緣。腳部形態鍵也是從這個姿勢出發，所以踩地時上半身維持滑行姿勢。
//   L_lift / L_plant / L_stroke / L_end / L_back / L_brake / L_coast（右腳 R_ 同理）
// 遊戲中依模擬的踩地狀態混合形態鍵，讓雙腳真的交替踩地。
// 座標：+Z 前方（騎士面向）、Y 向上、地面為 0。

const base = import.meta.env.BASE_URL;
// seatY：模型中臀部最低點的高度（用來對齊椅面）
const VARIANTS = [
  { file: 'models/rider_0.glb', seatY: 0.456 },
  { file: 'models/rider_1.glb', seatY: 0.45 },
  { file: 'models/rider_2.glb', seatY: 0.50 },
];
export const RIDER_COUNT = VARIANTS.length;
const loaded = [];
const loadedFwd = []; // 椅背在後：正向坐姿與向前踩地的形態鍵
const masks = [];
const gearMasks = [];
let counter = 0;

export async function preloadRiders(onProgress) {
  const loader = new GLTFLoader();
  // 上衣遮罩、褲鞋遮罩與模型同時下載，不再等模型下載完才開始下載遮罩
  const maskPromises = VARIANTS.map((_, i) => loadTintMask(i));
  const gearPromises = VARIANTS.map((_, i) => loadGearMask(i));
  const total = VARIANTS.length;
  let done = 0;
  await Promise.all(VARIANTS.map(async (v, i) => {
    try {
      const gltf = await loader.loadAsync(base + v.file);
      const root = gltf.scene;
      root.traverse((o) => {
        if (!o.isMesh) return;
        o.castShadow = true;
        o.receiveShadow = true;
        const mats = [].concat(o.material);
        for (const m of mats) {
          m.roughness = /head/.test(m.name) ? 0.62 : 0.85;
          m.metalness = 0;
          m.envMapIntensity = 0.8;
          if (/opacity/.test(m.name)) {
            // 頭髮卡片：用 alpha test，避免透明排序問題
            m.transparent = false;
            m.alphaTest = 0.45;
            m.depthWrite = true;
            m.side = THREE.DoubleSide;
            m.roughness = 0.7;
          }
          if (m.normalMap) m.normalScale.set(0.8, 0.8);
        }
      });
      loaded[i] = root;
      try {
        const gf = await loader.loadAsync(base + v.file.replace('.glb', '_fwd.glb'));
        const rf = gf.scene;
        rf.traverse((o) => {
          if (!o.isMesh) return;
          o.castShadow = true;
          o.receiveShadow = true;
          for (const m of [].concat(o.material)) {
            m.roughness = /head/.test(m.name) ? 0.62 : 0.85;
            m.metalness = 0;
            m.envMapIntensity = 0.8;
            if (/opacity/.test(m.name)) {
              m.transparent = false;
              m.alphaTest = 0.45;
              m.depthWrite = true;
              m.side = THREE.DoubleSide;
              m.roughness = 0.7;
            }
            if (m.normalMap) m.normalScale.set(0.8, 0.8);
          }
        });
        loadedFwd[i] = rf;
      } catch (e) {
        console.warn('正向騎士模型載入失敗', v.file, e);
      }
      const [sm, gm] = await Promise.all([maskPromises[i], gearPromises[i]]);
      masks[i] = sm;
      gearMasks[i] = gm;
    } catch (e) {
      console.warn('騎士模型載入失敗', v.file, e);
    } finally {
      done++;
      if (onProgress) onProgress(done, total, i);
    }
  }));
}

export function ridersReady() {
  return loaded.some(Boolean);
}

// 複製模型；形態鍵權重存在 mesh 上，clone 會各自建立，不會互相影響
function cloneModel(src) {
  const root = src.clone(true);
  root.traverse((o) => {
    if (!o.isMesh) return;
    o.material = Array.isArray(o.material) ? o.material.map((m) => m.clone()) : o.material.clone();
  });
  return root;
}

// 建立一位騎士。variant 未指定時輪流使用不同人物。
// outfit 可傳入舊格式（上衣顏色字串）或物件 { shirtColor, pantsColor, shoesColor, helmet, helmetColor }。
export function createRealisticRider(seatTop, variant, outfit, forward = false) {
  const avail = VARIANTS.map((_, i) => i).filter((i) => loaded[i]);
  if (!avail.length) return null;
  const vi = variant === undefined ? avail[counter++ % avail.length] : (loaded[variant] ? variant : avail[Math.abs(variant) % avail.length]);
  const opts = typeof outfit === 'string' ? { shirtColor: outfit } : (outfit || {});
  const useFwd = !!forward && !!loadedFwd[vi];
  const model = cloneModel(useFwd ? loadedFwd[vi] : loaded[vi]);
  model.traverse((o) => {
    if (!o.isMesh) return;
    const tintOne = (m) => (m && /_body$/.test(m.name))
      ? applyOutfitTint(m, masks[vi], gearMasks[vi], {
          shirtColor: opts.shirtColor,
          pantsColor: opts.pantsColor,
          shoesColor: opts.shoesColor,
        })
      : m;
    o.material = Array.isArray(o.material) ? o.material.map(tintOne) : tintOne(o.material);
  });

  // 頭盔掛在 model 底下（不含形態鍵），跟著滑行姿勢與上半部傾斜移動，不會影響頭部/頭髮網格
  let helmet = null;
  if (opts.helmet && opts.helmet !== 'none') {
    helmet = buildHelmet(opts.helmet, opts.helmetColor || '#24272c', vi, useFwd);
    if (helmet) model.add(helmet);
  }
  // 自動油門角色（阿殘）加上專用運動護目鏡與頭帶（戴頭盔時隱藏頭帶，避免穿模）
  if (opts.autoRider) {
    const autoGear = buildAutoGear({ riderVariant: vi, withHeadband: !helmet, forward: useFwd });
    if (autoGear) model.add(autoGear);
  }

  const rider = new THREE.Group();
  const upper = new THREE.Group();
  rider.add(upper);
  // 氮氣傾斜支點：放在臀部／椅面高度，繞此點前後傾時屁股留在椅面上，頭盔與護目鏡掛在 model 底下一起跟著傾
  const nitroPivot = new THREE.Group();
  nitroPivot.position.y = seatTop;
  upper.add(nitroPivot);
  nitroPivot.add(model);
  // 讓臀部坐在椅面上（略微陷入坐墊）
  model.position.y = seatTop - VARIANTS[vi].seatY - 0.012 - seatTop;
  rider.userData.upper = upper;
  rider.userData.nitroPivot = nitroPivot;
  rider.userData.realistic = true;
  rider.userData.model = model;
  rider.userData.variant = vi;
  rider.userData.helmet = helmet;
  rider.userData.forward = useFwd;

  const morphMeshes = [];
  model.traverse((o) => {
    if (o.isMesh && o.morphTargetDictionary && o.morphTargetInfluences) morphMeshes.push(o);
  });
  rider.userData.rigged = morphMeshes.length > 0;
  rider.userData.floorFix = morphMeshes.map(prepareFloorFix).filter(Boolean);
  if (opts.lowSeat) {
    for (const f of rider.userData.floorFix) {
      const n = f.pos.count;
      const mask = new Float32Array(n);
      const sideSign = new Float32Array(n);
      for (let k = 0; k < n; k++) {
        let dl = 0, dr = 0;
        for (let i = 0; i < f.morphs.length; i++) {
          const a = f.morphs[i].array;
          const d = Math.abs(a[k * 3]) + Math.abs(a[k * 3 + 1]) + Math.abs(a[k * 3 + 2]);
          if (f.sideNames[i] === 'L') dl = Math.max(dl, d);
          else if (f.sideNames[i] === 'R') dr = Math.max(dr, d);
        }
        const d = Math.max(dl, dr);
        mask[k] = smoothstep(0.004, 0.07, d);
        sideSign[k] = dl + dr > 1e-6 ? (dl - dr) / (dl + dr) : 0;
      }
      const shin = new Float32Array(n);
      const foot = new Float32Array(n);
      const knees = [[], []];
      const ankles = [[], []];
      const seat = VARIANTS[vi].seatY;
      for (let k = 0; k < n; k++) {
        const y = f.base[k * 3 + 1];
        shin[k] = mask[k] * (1 - smoothstep(seat - 0.16, seat + 0.005, y));
        foot[k] = 1 - smoothstep(0.10, 0.19, y);
        if (mask[k] > 0.6 && y > 0.09 && y < 0.15) ankles[sideSign[k] >= 0 ? 0 : 1].push(k);
        if (mask[k] > 0.6 && y > seat - 0.08 && y < seat + 0.015) {
          knees[sideSign[k] >= 0 ? 0 : 1].push(k);
        }
      }
      f.low = { mask, sideSign, shin, foot, knees, ankles, offset: new Float32Array(n * 3), seatY: VARIANTS[vi].seatY, drop: -(seatTop - VARIANTS[vi].seatY - 0.012), forward: useFwd };
    }
  }
  // weights: { L_lift: 0..1, ... }
  rider.userData.setLegPose = (weights) => {
    for (const o of morphMeshes) {
      const dict = o.morphTargetDictionary;
      for (const name in dict) o.morphTargetInfluences[dict[name]] = 0;
      if (!weights) continue;
      for (const name in weights) {
        const idx = dict[name];
        if (idx !== undefined) o.morphTargetInfluences[idx] = weights[name];
      }
    }
  };
  rider.userData.keepFeetAboveFloor = (floorY = 0, floorPlane = null) => keepFeetAboveFloor(rider, floorY, floorPlane);
  if (opts.lowSeat) rider.userData.keepFeetAboveFloor(0);
  return rider;
}

// ---------- 踩地時腳不沉入地板 ----------
// 踩地姿勢的鞋底本來就接近地面，加上踩地時上身前傾（繞地面附近的原點旋轉），
// 往前伸出的腳會被轉到地板下；折疊椅椅面較低、部分人物腿較長時更明顯。
// 這裡在每次擺好姿勢後，用 CPU 算出腳部頂點的實際世界高度，若低於地板就把該腳往上提，
// 提的量依該頂點在踩地形態鍵中的位移大小加權（腳掌全額、往大腿逐漸減為 0），腿部看起來仍連續。
// 另外，椅子坐墊比模型原本的坐姿高，整個人物會被往上抬，踩地與煞車姿勢的鞋底因此懸空
// （椅背在後的 plant／end／brake 特別明顯）。所以在踩地階段（plant／stroke／end／brake）
// 若鞋底高於地面，就用同一組加權把該腳往下放到貼齊地面；抬腳、收回與滑行仍維持離地。
const FLOOR_CLEARANCE = 0.006; // 鞋底最低點至少離地這麼高（公尺）
const CONTACT_CLEARANCE = 0.003; // 踩地／煞車時把懸空的鞋底放到離地這麼高，看起來剛好貼地（公尺）
const smoothstep = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

function prepareFloorFix(mesh) {
  const geo = mesh.geometry;
  const dict = mesh.morphTargetDictionary;
  const morphs = geo.morphAttributes.position;
  if (!dict || !morphs || !geo.morphTargetsRelative) return null;
  const n = geo.attributes.position.count;
  const weights = {};
  for (const side of ['L', 'R']) {
    const idx = ['plant', 'stroke', 'end', 'brake'].map((k) => dict[`${side}_${k}`]).filter((i) => i !== undefined);
    if (!idx.length) return null;
    const disp = new Float32Array(n);
    let max = 0;
    for (const i of idx) {
      const m = morphs[i];
      for (let k = 0; k < n; k++) {
        const d = Math.hypot(m.getX(k), m.getY(k), m.getZ(k));
        if (d > disp[k]) disp[k] = d;
      }
    }
    for (let k = 0; k < n; k++) if (disp[k] > max) max = disp[k];
    // 頭部、頭髮等部位的踩地形態鍵全為 0：這些網格不需要修正，也不複製幾何。
    // （若照樣計算，smoothstep 的上下界都是 0 會得到 0/0 = NaN，頂點 Y 變成 NaN，整個頭就消失了）
    if (!(max > 1e-5)) return null;
    const w = new Float32Array(n);
    for (let k = 0; k < n; k++) w[k] = smoothstep(0.3 * max, 0.65 * max, disp[k]);
    weights[side] = w;
  }
  // 複製幾何，避免改到其他共用同一模型的騎士
  // 只複製頂點座標（會被改寫），形態鍵等其他屬性共用原本的資料
  mesh.geometry = geo.clone();
  mesh.geometry.setAttribute('position', geo.attributes.position.clone());
  const pos = mesh.geometry.attributes.position;
  // 每側「應該踩在地上」的姿勢（plant／stroke／end／brake）在形態鍵中的索引，用來算貼地權重
  const contactIdx = {};
  for (const side of ['L', 'R']) contactIdx[side] = ['plant', 'stroke', 'end', 'brake'].map((k) => dict[`${side}_${k}`]).filter((i) => i !== undefined);
  const sideNames = [];
  for (const name in dict) sideNames[dict[name]] = name[0];
  return {
    sideNames,
    mesh, pos, base: Float32Array.from(pos.array), weights, contactIdx,
    morphs: mesh.geometry.morphAttributes.position,
    cur: new Float32Array(pos.count * 3),
    lift: { L: 0, R: 0 },
  };
}

// 坐在低矮滑板上：大腿往板子兩側張開，小腿伸向地面；鞋子保持原本朝向。
const _p1 = new THREE.Vector3();
const _p2 = new THREE.Vector3();
const _u1 = new THREE.Vector3();
const _u2 = new THREE.Vector3();
const _yAxis = new THREE.Vector3(0, 1, 0);

function deformLowSeat(f) {
  const { cur, low } = f;
  const { mask, offset, drop, shin, foot, knees, ankles, sideSign, seatY } = low;
  const legs = low.legs || (low.legs = [0, 1].map(() => ({
    H: new THREE.Vector3(), K: new THREE.Vector3(), A: new THREE.Vector3(),
    K2: new THREE.Vector3(), A2: new THREE.Vector3(),
    qt: new THREE.Quaternion(), qs: new THREE.Quaternion(), qf: new THREE.Quaternion(),
  })));
  for (let si = 0; si < 2; si++) {
    const sign = si === 0 ? 1 : -1;
    const L = legs[si];
    L.H.set(sign * 0.105, seatY + 0.065, -0.035);
    L.K.set(0, 0, 0);
    L.A.set(0, 0, 0);
    for (const k of knees[si]) { L.K.x += cur[k * 3]; L.K.y += cur[k * 3 + 1]; L.K.z += cur[k * 3 + 2]; }
    for (const k of ankles[si]) { L.A.x += cur[k * 3]; L.A.y += cur[k * 3 + 1]; L.A.z += cur[k * 3 + 2]; }
    L.K.multiplyScalar(1 / (knees[si].length || 1));
    L.A.multiplyScalar(1 / (ankles[si].length || 1));

    // 大腿稍微向外、向上抬起膝蓋，小腿再往下踩到地面
    const kx = L.K.x - L.H.x, ky = L.K.y - L.H.y, kz = L.K.z - L.H.z;
    const ax = L.A.x - L.H.x, az = L.A.z - L.H.z;
    const outer = Math.min(sign * kx, sign * ax);
    const spread = 0.10 + 0.45 * (1 - smoothstep(0.08, 0.27, outer));
    const cyaw = Math.cos(sign * spread), syaw = Math.sin(sign * spread);
    const rx = kx * cyaw + kz * syaw;
    const rz = -kx * syaw + kz * cyaw;
    const thighLen = Math.hypot(kx, ky, kz) || 0.3;
    const rad = Math.hypot(rx, rz) || 1;
    // 膝蓋維持在比臀部稍高的位置
    const wantK = Math.max(ky, 0.10);
    const nkY = Math.min(wantK, thighLen * 0.65);
    const nkR = Math.sqrt(Math.max(0.001, thighLen * thighLen - nkY * nkY));
    _u1.set(kx, ky, kz).normalize();
    _u2.set(rx / rad * nkR, nkY, rz / rad * nkR).normalize();
    L.qt.setFromUnitVectors(_u1, _u2);
    L.K2.copy(L.K).sub(L.H).applyQuaternion(L.qt).add(L.H);

    // 腳踝移回地面高度，保留原本抬腳的高度，並放到板子兩側
    _u1.copy(L.A).sub(L.K);
    // 與大腿使用相同的外張角度，保留踩地時前後移動
    let tx = ax * cyaw + az * syaw + L.H.x;
    const tz = -ax * syaw + az * cyaw + L.H.z;
    if (sign * tx < 0.29) tx = sign * 0.29;
    L.A2.set(tx, L.A.y + drop, tz);

    _u2.copy(L.A2).sub(L.K2).normalize();
    _u1.normalize();
    L.qs.setFromUnitVectors(_u1, _u2);

    // 鞋子依大腿外張方向轉動，鞋底保持水平
    L.qf.setFromAxisAngle(_yAxis, sign * spread);
  }

  for (let k = 0; k < cur.length / 3; k++) {
    const i = k * 3;
    const x = cur[i], y = cur[i + 1], z = cur[i + 2];
    const m = mask[k];
    let nx = x, ny = y, nz = z;
    if (m > 0) {
      const L = legs[sideSign[k] >= 0 ? 0 : 1];
      _p1.set(x, y, z).sub(L.H).applyQuaternion(L.qt).add(L.H);
      nx = x + (_p1.x - x) * m;
      ny = y + (_p1.y - y) * m;
      nz = z + (_p1.z - z) * m;
      const t = shin[k];
      if (t > 0) {
        _p2.set(x, y, z).sub(L.K).applyQuaternion(L.qs).add(L.K2);
        const q = foot[k];
        if (q > 0) {
          _u1.set(x - L.A.x, y - L.A.y, z - L.A.z).applyQuaternion(L.qf).add(L.A2);
          _p2.lerp(_u1, q);
        }
        nx += (_p2.x - nx) * t;
        ny += (_p2.y - ny) * t;
        nz += (_p2.z - nz) * t;
      }
    } else {
      const worldY = y - drop;
      if (worldY < 0.12 && (Math.abs(x) > 0.15 || z < -0.17 || z > 0.16)) ny += 0.12 - worldY;
    }
    offset[i] = nx - x; offset[i + 1] = ny - y; offset[i + 2] = nz - z;
    cur[i] = nx; cur[i + 1] = ny; cur[i + 2] = nz;
  }
}

const _v = new THREE.Vector3();
const _up = new THREE.Vector3();

function keepFeetAboveFloor(rider, floorY = 0, floorPlane = null) {
  const fixes = rider.userData.floorFix;
  if (!fixes || !fixes.length) return;
  rider.updateWorldMatrix(true, true);
  for (const f of fixes) {
    const { mesh, pos, base, weights, morphs, cur, contactIdx } = f;
    const infl = mesh.morphTargetInfluences;
    const n = pos.count;
    // 目前姿勢（形態鍵混合後）的局部座標
    for (let k = 0; k < n * 3; k++) cur[k] = base[k];
    for (let i = 0; i < morphs.length; i++) {
      const w = infl[i];
      if (!w) continue;
      const m = morphs[i].array;
      for (let k = 0; k < n * 3; k++) cur[k] += w * m[k];
    }
    if (f.low) deformLowSeat(f);
    // 模型局部 +Y 在世界座標的方向，用來把「世界高度差」換算成局部上下移動量
    const mw = mesh.matrixWorld;
    _up.set(0, 1, 0).transformDirection(mw);
    // 以騎士所在位置的路面高度／法線為準（山道有高低起伏，不能假設地板永遠在 y=0）
    const upDot = floorPlane
      ? Math.max(0.5, _up.x * floorPlane.nx + _up.y * floorPlane.ny + _up.z * floorPlane.nz)
      : Math.max(0.5, _up.y);
    const lift = { L: 0, R: 0 };
    for (const side of ['L', 'R']) {
      const w = weights[side];
      // 這一側目前有多少比例處於踩地／煞車姿勢（lift、back、coast 與坐姿不算）
      let contact = 0;
      for (const i of contactIdx[side]) contact += infl[i];
      contact = Math.min(1, contact);
      // 先找出沉入地板最多的量（沿用原本的防穿地），同時記錄鞋底／小腿最低點的離地高度
      let need = 0;
      let minClear = Infinity;
      for (let k = 0; k < n; k++) {
        const wk = w[k];
        if (wk < 0.05) continue;
        _v.set(cur[k * 3], cur[k * 3 + 1], cur[k * 3 + 2]).applyMatrix4(mw);
        const clearance = floorPlane
          ? (_v.x - floorPlane.x) * floorPlane.nx + (_v.y - floorPlane.y) * floorPlane.ny + (_v.z - floorPlane.z) * floorPlane.nz
          : (_v.y - floorY);
        if (clearance < FLOOR_CLEARANCE) {
          // 每個腳部頂點需要的上移量 = 不足的離地高度 /（權重 × 局部 +Y 沿路面法線的分量）
          need = Math.max(need, (FLOOR_CLEARANCE - clearance) / (Math.max(wk, 0.5) * upDot));
        }
        if (wk >= 0.9 && clearance < minClear) minClear = clearance;
      }
      if (need > 0) {
        lift[side] = need;
      } else if (contact > 0 && minClear > CONTACT_CLEARANCE && minClear < Infinity) {
        // 踩地／煞車時鞋底懸空：把這一側往下放到鞋底貼齊地面，下放量依貼地權重漸變，動作銜接不會跳動
        lift[side] = -((minClear - CONTACT_CLEARANCE) / upDot) * contact;
      }
    }
    f.lift = lift;
    const wL = weights.L, wR = weights.R;
    if (f.low) {
      // GPU 會再加上形態鍵，因此這裡存回「原始座標 + 低坐姿修正量」
      const out = f.low.offset;
      for (let k = 0; k < n; k++) {
        const dy = lift.L * wL[k] + lift.R * wR[k];
        pos.array[k * 3] = base[k * 3] + out[k * 3];
        pos.array[k * 3 + 1] = base[k * 3 + 1] + out[k * 3 + 1] + dy;
        pos.array[k * 3 + 2] = base[k * 3 + 2] + out[k * 3 + 2];
      }
      pos.needsUpdate = true;
      continue;
    }
    for (let k = 0; k < n; k++) {
      const dy = lift.L * wL[k] + lift.R * wR[k];
      pos.array[k * 3 + 1] = base[k * 3 + 1] + dy;
    }
    pos.needsUpdate = true;
  }
}
