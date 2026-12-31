// 椅子賽車 UI 專用 SVG 圖示與賽道縮圖產生器

const svg = (inner, viewBox = '0 0 24 24', cls = '') =>
  `<svg viewBox="${viewBox}" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${cls ? ` class="${cls}"` : ''}>${inner}</svg>`;

export const ICONS = {
  lock: svg('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'),
  unlock: svg('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.6-1.7"/>'),
  check: svg('<path d="M5 12.5l4.5 4.5L19 7.5" stroke-width="2.4"/>'),
  play: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6.5 4.5v15l13-7.5z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4.5" width="4.2" height="15" rx="1"/><rect x="13.8" y="4.5" width="4.2" height="15" rx="1"/></svg>',
  back: svg('<path d="M15 5l-7 7 7 7"/>'),
  close: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
  restart: svg('<path d="M4 12a8 8 0 1 0 2.3-5.6L4 9"/><path d="M4 4v5h5"/>'),
  home: svg('<path d="M3 10.5L12 3l9 7.5"/><path d="M5 9.5V20h14V9.5"/>'),
  flag: svg('<path d="M5 3v18"/><path d="M5 4h11l-2.2 4L16 12H5"/>'),
  alert: svg('<path d="M12 4l9 16H3z"/><path d="M12 10v4.5M12 17.5h.01"/>'),
  trophy: svg('<path d="M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3"/><path d="M12 14v4M8 21h8M9 18h6"/>'),
  parts: svg('<circle cx="12" cy="12" r="3.2"/><path d="M12 2.8v2.4M12 18.8v2.4M4.9 4.9l1.7 1.7M17.4 17.4l1.7 1.7M2.8 12h2.4M18.8 12h2.4M4.9 19.1l1.7-1.7M17.4 6.6l1.7-1.7"/>'),
  // 分頁圖示
  rider: svg('<circle cx="12" cy="7.5" r="3.8"/><path d="M4.5 20.5c1.1-4.2 4-6.3 7.5-6.3s6.4 2.1 7.5 6.3"/>'),
  helmet: svg('<path d="M4 13a8 8 0 0 1 16 0v3.5a1.5 1.5 0 0 1-1.5 1.5H15l-1.5-2.5H6.5A2.5 2.5 0 0 1 4 13z"/><path d="M11 11.5h8.7"/><path d="M6.5 18l1.2 2"/>'),
  ghost: svg('<path d="M12 3.5a6.5 6.5 0 0 0-6.5 6.5v9l2.6-2 2.6 2 2.6-2 2.6 2 2.6-2V10A6.5 6.5 0 0 0 12 3.5z"/><circle cx="9.5" cy="10.2" r="1" fill="currentColor" stroke="none"/><circle cx="14.5" cy="10.2" r="1" fill="currentColor" stroke="none"/>'),
  chair: svg('<path d="M8 3.5h8v8H8z"/><path d="M6.5 11.5h11a1.5 1.5 0 0 1 0 3H6.5a1.5 1.5 0 0 1 0-3z"/><path d="M12 14.5v5"/><path d="M7 20.5h10M8.5 19.5l-1.5 1.5M15.5 19.5l1.5 1.5"/>'),
  // 設定（齒輪）
  settings: svg('<circle cx="12" cy="12" r="3.1"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1.08-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1.08 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>'),
  gear: svg('<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L4 17l3 3 5.3-5.3a4 4 0 0 0 5.4-5.4l-2.3 2.3-2-2z"/>'),
  pose: svg('<path d="M12 3l2.4 5.4L20 9.1l-4.2 3.9 1.1 5.7L12 15.8l-4.9 2.9 1.1-5.7L4 9.1l5.6-.7z"/>'),
  camera: svg('<path d="M3 8a2 2 0 0 1 2-2h3l1.5-2h5L16 6h3a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><circle cx="12" cy="12.5" r="3.4"/>'),
  rotate: svg('<path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M20 4v5h-5"/>'),
  arrowL: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M15.5 5l-8 7 8 7z"/></svg>',
  arrowR: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8.5 5l8 7-8 7z"/></svg>',
  brake: svg('<circle cx="12" cy="12" r="7.5"/><path d="M12 8.5v7M8.5 12h7" stroke-width="0"/><rect x="9" y="9" width="6" height="6" rx="1" fill="currentColor" stroke="none"/>'),
  drift: svg('<path d="M4 16c4 0 4-8 8-8s4 8 8 8"/><path d="M17 13l3 3-3 3"/>'),
  calendar: svg('<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M8 3v4M16 3v4M3.5 9.5h17"/><path d="M8.5 14h2M13.5 14h2M8.5 17h2"/>'),
  elim: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M13.5 2L5 13h6l-1.5 9L19 10.5h-6L13.5 2z"/></svg>',
  // 椅型剪影
  chairOffice: svg('<rect x="8.5" y="4" width="7" height="7" rx="1.8"/><path d="M6.5 12.5h11"/><path d="M12 12.5v5.5"/><path d="M7.5 19.5h9"/><circle cx="8" cy="20.5" r="1"/><circle cx="16" cy="20.5" r="1"/>'),
  chairGaming: svg('<path d="M9 3h6l1.2 9.5H7.8z"/><path d="M6.5 12.5h11"/><path d="M6.5 9.5v3M17.5 9.5v3"/><path d="M12 12.5v5.5"/><path d="M7 19.5h10"/><circle cx="7.5" cy="20.5" r="1"/><circle cx="16.5" cy="20.5" r="1"/>'),
  chairFolding: svg('<path d="M7 4h10v5H7z"/><path d="M6.5 12.5h11"/><path d="M8 9l2 11M16 9l-2 11"/><path d="M8 15h8"/>'),
  chairSofa: svg('<rect x="6.5" y="3.5" width="11" height="8" rx="2"/><rect x="2.5" y="8" width="4" height="6.5" rx="1.5"/><rect x="17.5" y="8" width="4" height="6.5" rx="1.5"/><path d="M6.5 11.5h11v3h-11z"/><path d="M4 14.5h16v3.5H4z"/><circle cx="6.5" cy="20" r="1.2"/><circle cx="17.5" cy="20" r="1.2"/>'),
  // 品牌標誌
  emblem: '<svg viewBox="0 0 36 36" fill="none" aria-hidden="true"><path d="M6 28L13 8h10l-3 11h8l-4 9H6z" fill="currentColor" opacity="0.95"/><path d="M12 24h9l1.2-3H13.1z" fill="#0b0d10"/><circle cx="12" cy="30.5" r="2.2" fill="currentColor"/><circle cx="22.5" cy="30.5" r="2.2" fill="currentColor"/></svg>',
  wheel: svg('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2.8"/><path d="M12 4v5M12 15v5M4 12h5M15 12h5"/>'),
  users: svg('<circle cx="9" cy="8" r="3.4"/><path d="M2.5 20c.8-3.8 3.2-5.8 6.5-5.8s5.7 2 6.5 5.8"/><circle cx="17.2" cy="8.8" r="2.6"/><path d="M16.5 14.6c2.5.3 4.3 2 5 5.4"/>'),
  crown: svg('<path d="M3.5 18L5 7l4.5 4.2L12 5l2.5 6.2L19 7l1.5 11H3.5z"/>'),
  copy: svg('<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M5.5 15.5h-1a1.5 1.5 0 0 1-1.5-1.5V5.5A1.5 1.5 0 0 1 4.5 4H13a1.5 1.5 0 0 1 1.5 1.5v1"/>'),
  link: svg('<path d="M10 13.5a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.5 1.5"/><path d="M14 10.5a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.5-1.5"/>'),
  wifi: svg('<path d="M2.5 9.5a14 14 0 0 1 19 0"/><path d="M6 13a9 9 0 0 1 12 0"/><path d="M9.5 16.5a4 4 0 0 1 5 0"/><circle cx="12" cy="19.5" r="1" fill="currentColor" stroke="none"/>'),
  edit: svg('<path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3z"/><path d="M13.5 6.5l4 4"/>'),
  bot: svg('<rect x="5" y="8" width="14" height="11" rx="3"/><path d="M12 4v4M9 13h.01M15 13h.01M9.5 16h5"/>'),
  logout: svg('<path d="M10 4H5.5A1.5 1.5 0 0 0 4 5.5v13A1.5 1.5 0 0 0 5.5 20H10"/><path d="M15 8l4 4-4 4M9 12h10"/>'),
  pet: svg('<path d="M12 3l1.7 4.5L18 9l-4.3 1.5L12 15l-1.7-4.5L6 9l4.3-1.5L12 3z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15z"/><path d="M5.5 16l.6 1.4L7.5 18l-1.4.6L5.5 20l-.6-1.4L3.5 18l1.4-.6L5.5 16z"/>'),
  petNone: svg('<circle cx="12" cy="12" r="7"/><path d="M7 17L17 7"/>'),
  petPlane: svg('<path d="M3 11.5L21 4l-7.5 17-3-6.5L3 11.5z"/><path d="M10.5 14.5L21 4"/>'),
  petCoffee: svg('<path d="M6 9h9v6a4 4 0 0 1-4 4h-1a4 4 0 0 1-4-4V9z"/><path d="M15 10.5h2a2 2 0 0 1 0 4h-2"/><path d="M8.5 5.5c0-1 .8-1.5.8-2.5M12 5.5c0-1 .8-1.5.8-2.5"/>'),
  petDrone: svg('<circle cx="6.5" cy="6.5" r="2.8"/><circle cx="17.5" cy="6.5" r="2.8"/><circle cx="6.5" cy="17.5" r="2.8"/><circle cx="17.5" cy="17.5" r="2.8"/><rect x="9.5" y="9.5" width="5" height="5" rx="1.2"/><path d="M8.5 8.5l1.5 1.5M15.5 8.5L14 10M8.5 15.5L10 14M15.5 15.5L14 14"/>'),
  petExtinguisher: svg('<rect x="8.5" y="8" width="7" height="12" rx="3"/><path d="M12 8V5.5M9.5 5.5h5M15.5 6.5l3.5 1.8v2.4M10.5 12h3"/>'),
  petBot: svg('<rect x="4.5" y="7" width="15" height="11" rx="2.5"/><path d="M9 4l2 3M15 4l-2 3"/><circle cx="9.5" cy="12" r="1" fill="currentColor" stroke="none"/><circle cx="14.5" cy="12" r="1" fill="currentColor" stroke="none"/><path d="M9.5 15c1 .9 4 .9 5 0"/>'),
  petStapler: svg('<path d="M4 17h16v2H4z"/><path d="M5 17l13-7.5 1.6 2.8L8.2 17"/><path d="M14 12.2l1.2 2"/>'),
  dice: svg('<rect x="4" y="4" width="16" height="16" rx="3"/><circle cx="9" cy="9" r="1.2" fill="currentColor" stroke="none"/><circle cx="15" cy="9" r="1.2" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="9" cy="15" r="1.2" fill="currentColor" stroke="none"/><circle cx="15" cy="15" r="1.2" fill="currentColor" stroke="none"/>'),
};

export const PET_ICON_MAP = {
  none: ICONS.petNone,
  paper_plane: ICONS.petPlane,
  coffee_cup: ICONS.petCoffee,
  mini_drone: ICONS.petDrone,
  mini_extinguisher: ICONS.petExtinguisher,
  desk_bot: ICONS.petBot,
  gold_stapler: ICONS.petStapler,
};

export const CHAIR_ICON_MAP = {
  office: ICONS.chairOffice,
  gaming: ICONS.chairGaming,
  folding: ICONS.chairFolding,
  sofa: ICONS.chairSofa,
  skateboard: svg('<path d="M2.5 10.5c1 2 2.2 2.5 4 2.5h11c1.8 0 3-.5 4-2.5"/><path d="M4 14.5c.8.8 1.7 1 3 1h10c1.3 0 2.2-.2 3-1"/><circle cx="7.5" cy="18" r="1.6"/><circle cx="16.5" cy="18" r="1.6"/>'),
};

export const TRACK_ENV_LABEL = {
  office: '室內木地板',
  parking: '水泥柱廊',
  rooftop: '黃昏柏油',
  akina: '白天杉木山道',
  akagi: '白天湖畔山道',
  shuto: '夜間高架高速',
  warehouse: '室內倉儲賣場',
};

export const LOADING_TIPS = [
  '左右腳交替踩地，能維持穩定直線並持續加速。',
  '連續踩同一隻腳可以轉彎，但單下推力會略為減少。',
  '椅背朝前才是真正的椅上拉力賽姿態，重心要抓穩。',
  '入彎前搭配漂移鍵，可以更犀利地甩過髮夾彎。',
  '完賽依名次獲得零件，刷新最佳單圈與首次完賽還有額外獎勵。',
  '所有頭盔、配件、椅背、座墊與稱號都是純外觀，比賽維持公平。',
];

// 依真實賽道點位繪製 SVG 迷你路線圖
export function buildTrackSvg(points, { active = false, open = false, reverse = false } = {}) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [x, z] of points) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const W = 120, H = 64, pad = 10;
  const spanX = Math.max(1, maxX - minX);
  const spanZ = Math.max(1, maxZ - minZ);
  const sc = Math.min((W - pad * 2) / spanX, (H - pad * 2) / spanZ);
  const ox = (W - spanX * sc) / 2;
  const oz = (H - spanZ * sc) / 2;
  const sx = (x) => ox + (x - minX) * sc;
  const sz = (z) => oz + (z - minZ) * sc;

  // Catmull-Rom 取樣讓縮圖弧線平順
  const n = points.length;
  const cr = (p0, p1, p2, p3, t) => {
    const t2 = t * t, t3 = t2 * t;
    return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
  };
  let d = '';
  for (let i = 0; i < (open ? n - 1 : n); i++) {
    const p0 = open ? points[Math.max(i - 1, 0)] : points[(i - 1 + n) % n];
    const p1 = points[i];
    const p2 = points[(i + 1) % n];
    const p3 = open ? points[Math.min(i + 2, n - 1)] : points[(i + 2) % n];
    for (let k = 0; k < 6; k++) {
      const t = k / 6;
      const x = sx(cr(p0[0], p1[0], p2[0], p3[0], t)).toFixed(1);
      const y = sz(cr(p0[1], p1[1], p2[1], p3[1], t)).toFixed(1);
      d += (i === 0 && k === 0 ? 'M' : 'L') + x + ',' + y;
    }
  }
  if (open) {
    d += 'L' + sx(points[n - 1][0]).toFixed(1) + ',' + sz(points[n - 1][1]).toFixed(1);
  } else d += 'Z';
  // 單程賽道：起點依方向決定，並標出終點
  const startPt = open && reverse ? points[n - 1] : points[0];
  const endPt = open && reverse ? points[0] : points[n - 1];
  const startX = sx(startPt[0]).toFixed(1);
  const startY = sz(startPt[1]).toFixed(1);
  const endMark = open ? `<rect x="${(sx(endPt[0]) - 3).toFixed(1)}" y="${(sz(endPt[1]) - 3).toFixed(1)}" width="6" height="6" fill="#f4f6f8" stroke="#0b0d10" stroke-width="1.2"/>` : '';
  const stroke = active ? '#f3f5f8' : 'rgba(244,246,248,0.68)';
  const glow = active ? 'rgba(255,255,255,0.26)' : 'rgba(255,255,255,0.12)';
  return `<svg viewBox="0 0 ${W} ${H}" class="track-svg" aria-hidden="true">
    <path d="${d}" fill="none" stroke="${glow}" stroke-width="8.5" stroke-linejoin="round" stroke-linecap="round"/>
    <path d="${d}" fill="none" stroke="${stroke}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>
    <circle cx="${startX}" cy="${startY}" r="3.4" fill="${active ? '#e53935' : '#c9d1dc'}" stroke="#0b0d10" stroke-width="1.4"/>
    ${endMark}
  </svg>`;
}
