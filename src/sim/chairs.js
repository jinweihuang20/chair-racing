// 椅子種類與改裝選項（模擬層只關心操控參數；外觀由渲染層決定）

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
};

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

export const ACCESSORIES = {
  none: { id: 'none', name: '無' },
  fan: { id: 'fan', name: '小電風扇' },
  cup: { id: 'cup', name: '杯架（附珍奶）' },
  flag: { id: 'flag', name: '小旗子' },
};

export const COLOR_PRESETS = ['#1b1b1d', '#7a1f1f', '#1f3a6e', '#e8e4dc', '#b5651d', '#2f5d3a', '#d9a441', '#c2447a'];

export const DEFAULT_CUSTOM = {
  chairType: 'office',
  wheel: 'standard',
  material: 'leather',
  color: '#1b1b1d',
  accent: '#b08d57',
  accessory: 'fan',
  riderColor: '#3b5b8c',
};

export function sanitizeCustom(c) {
  const out = { ...DEFAULT_CUSTOM, ...(c || {}) };
  if (!CHAIR_TYPES[out.chairType]) out.chairType = DEFAULT_CUSTOM.chairType;
  if (!WHEEL_OPTIONS[out.wheel]) out.wheel = DEFAULT_CUSTOM.wheel;
  if (!MATERIALS[out.material]) out.material = DEFAULT_CUSTOM.material;
  if (!ACCESSORIES[out.accessory]) out.accessory = DEFAULT_CUSTOM.accessory;
  const hex = /^#[0-9a-fA-F]{6}$/;
  if (!hex.test(out.color)) out.color = DEFAULT_CUSTOM.color;
  if (!hex.test(out.accent)) out.accent = DEFAULT_CUSTOM.accent;
  if (!hex.test(out.riderColor)) out.riderColor = DEFAULT_CUSTOM.riderColor;
  return out;
}

// 由改裝計算實際操控參數
export function deriveStats(custom) {
  const c = sanitizeCustom(custom);
  const base = CHAIR_TYPES[c.chairType];
  const w = WHEEL_OPTIONS[c.wheel];
  return {
    ...base,
    maxSpeed: base.maxSpeed * w.speedMul,
    grip: base.grip * w.gripMul,
    driftGrip: base.driftGrip * w.gripMul,
    rollResist: base.rollResist * (w.rollMul || 1),
  };
}
