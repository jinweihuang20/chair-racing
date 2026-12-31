import { PETS } from './pets.js';
export { PETS };

// 椅子種類、人物與改裝選項（模擬層只關心操控參數；外觀與進度不影響速度或物理公平性）

export const CHAIR_TYPES = {
  office: {
    id: 'office',
    name: '辦公椅',
    desc: '均衡好上手，五爪椅腳轉向靈活，踩地推進穩定。',
    maxSpeed: 24,        // m/s
    accel: 13,           // 推力參考值
    pushMul: 1.0,        // 每次踩地的推力倍率
    rollResist: 0.75,    // 滑行時的滾動阻力（m/s^2）
    brake: 22,
    turnRate: 2.3,       // rad/s
    grip: 7.5,           // 側向抓地
    driftGrip: 1.6,
    mass: 1.0,
    radius: 0.42,
  },
  gaming: {
    id: 'gaming',
    name: '電競椅',
    desc: '極速最高、每一下踩地推力大，但車身重、轉向較遲鈍。',
    maxSpeed: 27.5,
    accel: 14.5,
    pushMul: 1.1,
    rollResist: 0.7,
    brake: 20,
    turnRate: 1.95,
    grip: 6.8,
    driftGrip: 1.5,
    mass: 1.25,
    radius: 0.45,
  },
  folding: {
    id: 'folding',
    name: '摺疊椅',
    desc: '輕巧敏捷、過彎犀利，但極速較低、踩地推力較小，容易被撞飛。',
    maxSpeed: 21.5,
    accel: 12,
    pushMul: 0.93,
    rollResist: 0.85,
    brake: 24,
    turnRate: 2.75,
    grip: 8.5,
    driftGrip: 1.9,
    mass: 0.75,
    radius: 0.38,
  },
  sofa: {
    id: 'sofa',
    name: '單人沙發',
    desc: '厚實穩重、抓地穩，不易被撞偏；但最重，起步與轉向慢。',
    maxSpeed: 23,
    accel: 11.5,
    pushMul: 0.95,
    rollResist: 0.68,
    brake: 21,
    turnRate: 1.75,
    grip: 8.8,
    driftGrip: 2.0,
    mass: 1.5,
    radius: 0.5,
  },
};

// 電競椅同性能外觀款：數值直接由電競椅展開，只有 id、名稱、說明不同，永遠不會和電競椅的性能脫鉤。
// 全部免費開放；排行榜／紀錄目前不分椅子，幽靈車只記錄椅子外觀。
function gamingSkin(id, name, desc) {
  return { ...CHAIR_TYPES.gaming, id, name, desc };
}
Object.assign(CHAIR_TYPES, {
  executive: gamingSkin('executive', '主管皮椅', '高椅背黑色真皮配木質扶手，老闆親自下場飆車。性能同電競椅。'),
  barber: gamingSkin('barber', '理髮椅', '紅白皮面、鍍鉻腳踏與油壓底座，旁邊還有旋轉燈柱。性能同電競椅。'),
  ergonomic: gamingSkin('ergonomic', '人體工學網椅', '大頭枕加透氣網布椅背，工程師的加班神椅。性能同電競椅。'),
  deskchair: gamingSkin('deskchair', '電腦桌附椅', '椅子連著小桌板，螢幕和鍵盤一起上場比賽。性能同電競椅。'),
  massage: gamingSkin('massage', '按摩椅', '又大又厚的按摩椅，扶手有按鈕，比賽中也在微微震動。性能同電競椅。'),
  throne: gamingSkin('throne', '王座椅', '金色雕花骨架配紅絨布，全場最浮誇的一把。性能同電競椅。'),
  skateboard: gamingSkin('skateboard', '技術滑板', '站不起來就直接坐著滑，屁股堅持不下車。性能同電競椅。'),
});

export const WHEEL_OPTIONS = {
  standard: { id: 'standard', name: '標準橡膠輪', speedMul: 1.0, gripMul: 1.0, rollMul: 1.0 },
  racing: { id: 'racing', name: '競速滑輪', speedMul: 1.04, gripMul: 0.95, rollMul: 0.7 },
  grip: { id: 'grip', name: '止滑寬胎', speedMul: 0.97, gripMul: 1.12, rollMul: 1.35 },
};

export const MATERIALS = {
  leather: { id: 'leather', name: '皮革' },
  mesh: { id: 'mesh', name: '網布' },
  fabric: { id: 'fabric', name: '布面' },
  plastic: { id: 'plastic', name: '塑膠' },
};

// 四位可選騎士（阿翰／大偉／小琳為 Microsoft Rocketbox，MIT 授權；阿殘沿用阿翰模型並加上自動油門專用護目鏡與頭帶）
export const RIDERS = {
  0: { id: 0, key: 'r0', name: '阿翰', desc: '男・條紋 Polo 衫、卡其短褲與運動鞋' },
  1: { id: 1, key: 'r1', name: '大偉', desc: '男・戶外機能背心、棕色工裝褲與靴子' },
  2: { id: 2, key: 'r2', name: '小琳', desc: '女・休閒上衣、深色短褲與平底鞋' },
  3: {
    id: 3,
    key: 'r3',
    name: '阿殘',
    desc: '自動油門・只需控制方向、煞車與漂移；直線時左右交替推進，左轉踩左腳、右轉踩右腳；極速上限為一般 4 成',
    autoThrottle: true,
    speedMul: 0.4,
  },
};

// 外觀配件（全部純裝飾，不影響速度與操控）
export const ACCESSORIES = {
  none: { id: 'none', name: '無', cost: 0 },
  fan: { id: 'fan', name: '小電風扇', cost: 0 },
  cup: { id: 'cup', name: '杯架（附珍奶）', cost: 0 },
  flag: { id: 'flag', name: '小旗子', cost: 0 },
  coffee: { id: 'coffee', name: '手搖咖啡組', cost: 35, desc: '不鏽鋼保溫隨行杯與側掛杯架' },
  duck: { id: 'duck', name: '黃色橡膠鴨', cost: 45, desc: '亮面橡膠小鴨，陪你衝過終點線' },
  horn: { id: 'horn', name: '復古按壓喇叭', cost: 55, desc: '鍍鉻喇叭管與橡膠氣囊' },
  umbrella: { id: 'umbrella', name: '折疊晴雨傘', cost: 70, desc: '魔鬼氈綁在椅背上的備用折傘' },
  lamp: { id: 'lamp', name: '夾式小檯燈', cost: 85, desc: '金屬關節夾燈，暖光陪你加班夜跑' },
  jet: { id: 'jet', name: '裝飾噴射筒', cost: 150, desc: 'DIY 雙鋼瓶造型噴射筒（純裝飾，不影響速度）' },
};

// 頭盔（純外觀）
export const HELMETS = {
  none: { id: 'none', name: '無頭盔', cost: 0 },
  commuter: { id: 'commuter', name: '通勤安全帽', cost: 0, desc: '霧面通風半罩單車帽，附反光條與下巴帶' },
  hardHat: { id: 'hardHat', name: '工程安全帽', cost: 40, desc: '經典補強肋工程帽，工務魂滿點' },
  openFace: { id: 'openFace', name: '復古半罩帽', cost: 60, desc: '鍍鉻飾邊搭配弧形茶色泡泡鏡' },
  pilot: { id: 'pilot', name: '飛行員皮帽', cost: 90, desc: '車縫皮革帽搭配黃銅護目鏡' },
  fullFace: { id: 'fullFace', name: '全罩競速帽', cost: 120, desc: '空氣力學尾翼、電鍍鏡片與賽車條紋' },
};

// 椅背改裝（純外觀）
export const BACK_STYLES = {
  standard: { id: 'standard', name: '標準椅背', cost: 0 },
  headrest: { id: 'headrest', name: '加裝頭枕', cost: 0, desc: '記憶棉頸靠枕，附彈性固定帶' },
  lumbar: { id: 'lumbar', name: '腰靠升級', cost: 40, desc: '人體工學弧形腰墊與快扣綁帶' },
  number: { id: 'number', name: '賽事號碼牌', cost: 65, desc: '鎖在椅背背面的拉絲金屬號碼牌（對手看得超清楚）' },
};

// 座墊改裝（純外觀）
export const SEAT_PADS = {
  standard: { id: 'standard', name: '標準坐墊', cost: 0 },
  gel: { id: 'gel', name: '凝膠透氣墊', cost: 40, desc: '涼感蜂巢凝膠薄墊，透氣防滑' },
  memory: { id: 'memory', name: '記憶棉厚墊', cost: 55, desc: '深灰記憶棉滾邊坐墊，久坐也舒服' },
  racingTrim: { id: 'racingTrim', name: '競速滾邊墊', cost: 80, desc: '麂皮觸感中心墊加上飾條車縫' },
};

// 勝利姿勢（結算畫面與改裝畫面預覽）
export const VICTORY_POSES = {
  nod: { id: 'nod', name: '點頭致意', cost: 0, desc: '冷靜帥氣地左右擺動並點頭致意' },
  spin: { id: 'spin', name: '轉椅慶祝', cost: 0, desc: '雙腳微抬，在椅面上轉一圈慶祝' },
  leanBack: { id: 'leanBack', name: '霸氣後仰', cost: 50, desc: '微後仰搭配節奏性輕晃，一臉輕鬆' },
  bounce: { id: 'bounce', name: '興奮彈跳', cost: 65, desc: '開心上下律動並交替踢腳慶祝' },
  driftShow: { id: 'driftShow', name: '甩尾謝幕', cost: 90, desc: '快速左右切擺展示過彎姿態' },
};

// 稱號（顯示在選單、改裝畫面與賽果表）
export const TITLES = {
  rookie: { id: 'rookie', name: '辦公室新人', cost: 0 },
  intern: { id: 'intern', name: '飆椅實習生', cost: 30 },
  commuter: { id: 'commuter', name: '走廊通勤王', cost: 50 },
  bobaRacer: { id: 'bobaRacer', name: '珍奶飆車手', cost: 75 },
  overtime: { id: 'overtime', name: '加班甩尾王', cost: 100 },
  safetyFirst: { id: 'safetyFirst', name: '安全帽達人', cost: 120 },
  kingOfOffice: { id: 'kingOfOffice', name: '茶水間傳說', cost: 180 },
};

export const COLOR_PRESETS = ['#1b1b1d', '#7a1f1f', '#1f3a6e', '#e8e4dc', '#b5651d', '#2f5d3a', '#d9a441', '#c2447a'];
export const ACCENT_PRESETS = ['#b08d57', '#d94436', '#2c6fb8', '#e8e4dc', '#18181b', '#3ca370', '#e0a83a', '#c2447a'];
export const SHIRT_PRESETS = ['#3b5b8c', '#8e2d2d', '#2d5a3c', '#1f2328', '#d6d1c6', '#c88b2e', '#634378', '#3c6e71'];
export const PANTS_PRESETS = ['#2a2f38', '#4a3d2f', '#5a6068', '#1c1d20', '#7c6a52', '#263a52', '#3a4a37', '#6c584c'];
export const SHOES_PRESETS = ['#1d1d1f', '#e5e2db', '#5a3a24', '#2e3e58', '#8a2c2c', '#4f5459', '#b89464', '#2f4538'];
export const HELMET_PRESETS = ['#24272c', '#e6e4de', '#e2b72b', '#8f2424', '#1d3c6d', '#2e5940', '#c46224', '#5c4b3a'];

export const UNLOCK_GROUPS = {
  accessories: ACCESSORIES,
  helmets: HELMETS,
  backStyles: BACK_STYLES,
  seatPads: SEAT_PADS,
  victoryPoses: VICTORY_POSES,
  titles: TITLES,
  pets: PETS,
};

// custom 欄位對應的解鎖群組
export const CUSTOM_TO_GROUP = {
  accessory: 'accessories',
  helmet: 'helmets',
  backStyle: 'backStyles',
  seatPad: 'seatPads',
  victoryPose: 'victoryPoses',
  title: 'titles',
  pet: 'pets',
};

export const DEFAULT_CUSTOM = {
  chairType: 'office',
  wheel: 'standard',
  material: 'leather',
  color: '#1b1b1d',
  accent: '#b08d57',
  accessory: 'fan',
  backStyle: 'standard',
  seatPad: 'standard',
  riderIndex: 0,
  riderColor: '#3b5b8c',
  pantsColor: '',
  shoesColor: '',
  helmet: 'none',
  helmetColor: '#24272c',
  victoryPose: 'nod',
  title: 'rookie',
  pet: 'none',
  // 椅背方向：true＝椅背在前（目前模式，預設）；false＝椅背在後（正向乘坐）
  backrestFront: true,
};

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

export function sanitizeCustom(c) {
  const out = { ...DEFAULT_CUSTOM, ...(c || {}) };
  if (!CHAIR_TYPES[out.chairType]) out.chairType = DEFAULT_CUSTOM.chairType;
  if (!WHEEL_OPTIONS[out.wheel]) out.wheel = DEFAULT_CUSTOM.wheel;
  if (!MATERIALS[out.material]) out.material = DEFAULT_CUSTOM.material;
  if (!ACCESSORIES[out.accessory]) out.accessory = DEFAULT_CUSTOM.accessory;
  if (!HELMETS[out.helmet]) out.helmet = DEFAULT_CUSTOM.helmet;
  if (!BACK_STYLES[out.backStyle]) out.backStyle = DEFAULT_CUSTOM.backStyle;
  if (!SEAT_PADS[out.seatPad]) out.seatPad = DEFAULT_CUSTOM.seatPad;
  if (!VICTORY_POSES[out.victoryPose]) out.victoryPose = DEFAULT_CUSTOM.victoryPose;
  if (!TITLES[out.title]) out.title = DEFAULT_CUSTOM.title;
  if (!PETS[out.pet]) out.pet = DEFAULT_CUSTOM.pet;
  const ri = Number(out.riderIndex);
  out.riderIndex = Number.isInteger(ri) && RIDERS[ri] ? ri : DEFAULT_CUSTOM.riderIndex;
  if (!HEX_RE.test(out.color)) out.color = DEFAULT_CUSTOM.color;
  if (!HEX_RE.test(out.accent)) out.accent = DEFAULT_CUSTOM.accent;
  if (!HEX_RE.test(out.riderColor)) out.riderColor = DEFAULT_CUSTOM.riderColor;
  if (out.pantsColor !== '' && !HEX_RE.test(out.pantsColor)) out.pantsColor = '';
  if (out.shoesColor !== '' && !HEX_RE.test(out.shoesColor)) out.shoesColor = '';
  if (!HEX_RE.test(out.helmetColor)) out.helmetColor = DEFAULT_CUSTOM.helmetColor;
  // 只有明確選「椅背在後」才關閉；舊存檔或舊客戶端沒有這個欄位時維持椅背在前
  out.backrestFront = !(out.backrestFront === false || out.backrestFront === 0 || out.backrestFront === 'false' || out.backrestFront === 'back');
  return out;
}

export function starterUnlocked() {
  const out = {};
  for (const [gk, map] of Object.entries(UNLOCK_GROUPS)) {
    out[gk] = Object.values(map).filter((item) => !item.cost).map((item) => item.id);
  }
  return out;
}

export function defaultProgress() {
  return {
    parts: 0,
    unlocked: starterUnlocked(),
    racesFinished: 0,
    podiums: 0,
    wins: 0,
    nitroUses: 0,
    timeTrialsFinished: 0,
    clearedTracks: [],
  };
}

export function sanitizeProgress(raw) {
  const base = starterUnlocked();
  const src = raw && typeof raw === 'object' ? raw : {};
  const parts = Math.max(0, Math.floor(Number(src.parts) || 0));
  const unlocked = {};
  for (const [gk, map] of Object.entries(UNLOCK_GROUPS)) {
    const set = new Set(base[gk]);
    const list = src.unlocked && Array.isArray(src.unlocked[gk]) ? src.unlocked[gk] : [];
    for (const id of list) {
      if (map[id]) set.add(id);
    }
    unlocked[gk] = Array.from(set);
  }
  const racesFinished = Math.max(0, Math.floor(Number(src.racesFinished) || 0));
  const podiums = Math.max(0, Math.floor(Number(src.podiums) || 0));
  const wins = Math.max(0, Math.floor(Number(src.wins) || 0));
  const nitroUses = Math.max(0, Math.floor(Number(src.nitroUses) || 0));
  const timeTrialsFinished = Math.max(0, Math.floor(Number(src.timeTrialsFinished) || 0));
  const clearedTracks = Array.isArray(src.clearedTracks) ? [...new Set(src.clearedTracks.filter((x) => typeof x === 'string'))] : [];
  return { parts, unlocked, racesFinished, podiums, wins, nitroUses, timeTrialsFinished, clearedTracks };
}

export function isUnlocked(progress, group, id) {
  const map = UNLOCK_GROUPS[group];
  if (!map || !map[id]) return false;
  if (!map[id].cost) return true;
  const list = progress && progress.unlocked && progress.unlocked[group];
  return Array.isArray(list) && list.includes(id);
}

export function unlockItem(progress, group, id) {
  const map = UNLOCK_GROUPS[group];
  const item = map && map[id];
  if (!item) return { ok: false, reason: 'invalid' };
  if (isUnlocked(progress, group, id)) return { ok: true, already: true };
  if ((progress.parts || 0) < item.cost) return { ok: false, reason: 'insufficient', need: item.cost - (progress.parts || 0) };
  progress.parts -= item.cost;
  if (!progress.unlocked[group]) progress.unlocked[group] = [];
  if (!progress.unlocked[group].includes(id)) progress.unlocked[group].push(id);
  return { ok: true, spent: item.cost };
}

// 確保已裝備的外觀項目都是已解鎖的（防止損毀或手改存檔）
export function sanitizeEquipped(custom, progress) {
  const out = sanitizeCustom(custom);
  for (const [ck, gk] of Object.entries(CUSTOM_TO_GROUP)) {
    if (!isUnlocked(progress, gk, out[ck])) out[ck] = DEFAULT_CUSTOM[ck];
  }
  return out;
}

// 完賽獎勵計算（單位：零件）
const PLACE_REWARDS = [60, 45, 35, 25, 20, 15];
export function calcRaceReward({ position, isNewBest = false, isFirstTrackClear = false }) {
  const idx = Math.max(0, Math.min(PLACE_REWARDS.length - 1, (position || 6) - 1));
  const base = PLACE_REWARDS[idx];
  const lines = [{ label: `第 ${position} 名`, amount: base }];
  let total = base;
  if (isNewBest) {
    lines.push({ label: '刷新最佳單圈', amount: 15 });
    total += 15;
  }
  if (isFirstTrackClear) {
    lines.push({ label: '首次完賽獎勵', amount: 30 });
    total += 30;
  }
  return { total, lines };
}

// 由改裝計算實際操控參數（椅子種類與輪子影響操控；特定角色特性如自動油門與極速倍率也在此套用）
export function deriveStats(custom) {
  const c = sanitizeCustom(custom);
  const base = CHAIR_TYPES[c.chairType];
  const w = WHEEL_OPTIONS[c.wheel];
  const rider = RIDERS[c.riderIndex] || RIDERS[0];
  const speedMul = rider.speedMul ?? 1;
  return {
    ...base,
    maxSpeed: base.maxSpeed * w.speedMul * speedMul,
    grip: base.grip * w.gripMul,
    driftGrip: base.driftGrip * w.gripMul,
    rollResist: base.rollResist * (w.rollMul || 1),
    autoThrottle: !!rider.autoThrottle,
    speedMul,
  };
}
