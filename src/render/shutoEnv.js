import * as THREE from 'three';
import { loadTex, pbrSet } from './assets.js';
import { loadGlbModels, xform, addGlbInstances } from './glbInstancer.js';

// 東京首都高 C1（夜間高架高速道路）環境
// 原則：WebGL2 效能優先，無後處理、無動態大量點光源。
// - 近景（高架橋體、隧道殼、路燈、橋墩、護欄、導向箭頭板、鄰近大樓）：InstancedMesh + 連續帶狀幾何
// - 遠景（東京夜景摩天樓群與東京鐵塔）：平面貼圖卡環繞地平線

export const SHUTO_TUNNEL_START_U = 0.40;
export const SHUTO_TUNNEL_END_U = 0.60;
const GROUND_Y = -11.0;
const DECK_DEPTH = 1.25;
const TUNNEL_H = 8.4; // 遠高於追尾鏡頭最高高度（~3.3m），確保鏡頭絕不穿牆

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

// 夜間天空與環境反射 equirectangular 貼圖（用於 PMREM 反射與天空球）
function shutoSkyTex() {
  return cachedTex('shuto_sky_eq', 1024, 512, (g, w, h) => {
    const grd = g.createLinearGradient(0, 0, 0, h);
    grd.addColorStop(0.0, '#0a1530');
    grd.addColorStop(0.28, '#14254f');
    grd.addColorStop(0.45, '#2b325f');
    grd.addColorStop(0.51, '#5a3a45');
    grd.addColorStop(0.56, '#2a2440');
    grd.addColorStop(0.75, '#12192e');
    grd.addColorStop(1.0, '#0a0f1f');
    g.fillStyle = grd;
    g.fillRect(0, 0, w, h);

    // 暖橘色東京都市光害光暈
    const glows = [
      [w * 0.22, h * 0.50, w * 0.20, 'rgba(255,162,78,0.34)'],
      [w * 0.58, h * 0.49, w * 0.24, 'rgba(255,138,92,0.32)'],
      [w * 0.85, h * 0.51, w * 0.18, 'rgba(105,175,255,0.30)'],
      [w * 0.42, h * 0.48, w * 0.14, 'rgba(255,85,145,0.14)'],
    ];
    for (const [cx, cy, r, col] of glows) {
      const rg = g.createRadialGradient(cx, cy, 4, cx, cy, r);
      rg.addColorStop(0, col);
      rg.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = rg;
      g.fillRect(cx - r, cy - r, r * 2, r * 2);
    }

    // 星星改由獨立 THREE.Points 繪製，避免低解析 equirectangular 貼圖在天空球上變成方塊
  });
}

// 首都高瀝青路面：雙車道虛線分隔、白色實線邊線、細微瀝青顆粒與輪胎壓痕
function shutoRoadTex() {
  return cachedTex('shuto_road', 512, 512, (g, w, h) => {
    const rnd = seededRandom(9011);
    g.fillStyle = '#464a52';
    g.fillRect(0, 0, w, h);

    // 細顆粒與縱向微濕光澤帶
    for (let i = 0; i < 4500; i++) {
      const v = 26 + Math.floor(rnd() * 26);
      g.fillStyle = `rgb(${v + 28},${v + 30},${v + 34})`;
      g.fillRect(rnd() * w, rnd() * h, 2, 2 + rnd() * 4);
    }
    // 胎痕暗帶
    for (const cx of [0.27, 0.73]) {
      const rg = g.createLinearGradient(w * (cx - 0.12), 0, w * (cx + 0.12), 0);
      rg.addColorStop(0, 'rgba(0,0,0,0)');
      rg.addColorStop(0.3, 'rgba(8,10,14,0.34)');
      rg.addColorStop(0.7, 'rgba(8,10,14,0.34)');
      rg.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = rg;
      g.fillRect(w * (cx - 0.12), 0, w * 0.24, h);
    }
    // 外側路肩
    g.fillStyle = '#3a3e46';
    g.fillRect(0, 0, w * 0.08, h);
    g.fillRect(w * 0.92, 0, w * 0.08, h);

    // 白色實線邊線
    g.fillStyle = '#f5f8ff';
    g.fillRect(w * 0.085, 0, w * 0.022, h);
    g.fillRect(w * 0.893, 0, w * 0.022, h);

    // 中央白色虛線
    g.fillStyle = '#ffffff';
    g.fillRect(w * 0.491, h * 0.05, w * 0.018, h * 0.34);
    g.fillRect(w * 0.491, h * 0.55, w * 0.018, h * 0.34);

    // 路肩警示貓眼反光點
    for (const x of [w * 0.055, w * 0.945]) {
      g.fillStyle = '#ffbe44';
      g.fillRect(x - 3, h * 0.24, 6, 12);
      g.fillRect(x - 3, h * 0.74, 6, 12);
    }
  }, { repeat: true });
}


// 夜間車道發光標線遮罩（僅讓白虛線、邊線與黃貓眼反光點自發光，瀝青保持濕潤深藍灰）
function shutoRoadEmissiveTex() {
  return cachedTex('shuto_road_em', 512, 512, (g, w, h) => {
    g.fillStyle = '#000000';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#eaf0ff';
    g.fillRect(w * 0.085, 0, w * 0.022, h);
    g.fillRect(w * 0.893, 0, w * 0.022, h);
    g.fillStyle = '#eef4ff';
    g.fillRect(w * 0.491, h * 0.05, w * 0.018, h * 0.34);
    g.fillRect(w * 0.491, h * 0.55, w * 0.018, h * 0.34);
    g.fillStyle = '#ffc94d';
    for (const x of [w * 0.055, w * 0.945]) {
      g.fillRect(x - 3, h * 0.24, 6, 12);
      g.fillRect(x - 3, h * 0.74, 6, 12);
    }
  }, { repeat: true });
}

// 黃白路緣石
function shutoCurbTex() {
  return cachedTex('shuto_curb', 256, 32, (g, w, h) => {
    g.fillStyle = '#f5b82e';
    g.fillRect(0, 0, 128, h);
    g.fillStyle = '#eef1f6';
    g.fillRect(128, 0, 128, h);
    g.fillStyle = 'rgba(0,0,0,0.22)';
    g.fillRect(0, h - 5, w, 5);
  }, { repeat: true });
}

// 紅白防撞護欄條紋
function shutoBarrierTex() {
  return cachedTex('shuto_barrier', 256, 64, (g, w, h) => {
    g.fillStyle = '#d4dae2';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#4e5563';
    g.fillRect(0, h * 0.42, w, h * 0.58);
    g.save();
    g.beginPath();
    g.rect(0, 4, w, h * 0.34);
    g.clip();
    g.fillStyle = '#eceff3';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#dc2a2d';
    for (let x = -64; x < w + 64; x += 48) {
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x + 24, 0);
      g.lineTo(x + 8, h);
      g.lineTo(x - 16, h);
      g.closePath();
      g.fill();
    }
    g.restore();
    g.fillStyle = '#f2f5f9';
    g.fillRect(0, 0, w, 4);
  }, { repeat: true });
}

// 隧道內壁磁磚貼圖（上部淺灰白磚、下半深灰污漬帶、橘白安全反光線）
function shutoTunnelWallTex() {
  return cachedTex('shuto_tunnel_wall', 256, 256, (g, w, h) => {
    const grd = g.createLinearGradient(0, 0, 0, h);
    grd.addColorStop(0.0, '#4c525f');
    grd.addColorStop(0.28, '#6f7685');
    grd.addColorStop(0.68, '#8a919e');
    grd.addColorStop(0.84, '#4b515c');
    grd.addColorStop(1.0, '#2c313a');
    g.fillStyle = grd;
    g.fillRect(0, 0, w, h);

    g.strokeStyle = 'rgba(20,24,30,0.34)';
    g.lineWidth = 2;
    for (let y = 0; y < h; y += 32) {
      g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke();
    }
    for (let x = 0; x < w; x += 64) {
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke();
    }
    // 隧道結構肋骨陰影
    g.fillStyle = 'rgba(18,22,28,0.42)';
    g.fillRect(0, 0, 14, h);
    // 安全反光條
    g.fillStyle = '#ffb13b';
    g.fillRect(0, h * 0.78, w, 8);
    g.fillStyle = '#f0f4fa';
    g.fillRect(0, h * 0.74, w, 4);
  }, { repeat: true });
}

// 隧道天花板吸音肋板
function shutoTunnelCeilTex() {
  return cachedTex('shuto_tunnel_ceil', 256, 256, (g, w, h) => {
    g.fillStyle = '#2c303b';
    g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 32) {
      g.fillStyle = y % 64 === 0 ? '#21252e' : '#353a47';
      g.fillRect(0, y, w, 28);
    }
    g.strokeStyle = 'rgba(255,190,110,0.12)';
    g.lineWidth = 2;
    g.strokeRect(4, 4, w - 8, h - 8);
  }, { repeat: true });
}

// 下方東京地面街道燈火格線
function shutoCityGroundTex() {
  return cachedTex('shuto_city_ground', 512, 512, (g, w, h) => {
    const rnd = seededRandom(5512);
    g.fillStyle = '#0d1528';
    g.fillRect(0, 0, w, h);
    for (let gx = 0; gx < 8; gx++) {
      for (let gz = 0; gz < 8; gz++) {
        const x = gx * 64 + 6, y = gz * 64 + 6;
        g.fillStyle = rnd() < 0.5 ? '#162038' : '#111a30';
        g.fillRect(x, y, 52, 52);
        for (let k = 0; k < 5; k++) {
          const lx = x + 4 + rnd() * 42;
          const ly = y + 4 + rnd() * 42;
          g.fillStyle = rnd() < 0.65 ? 'rgba(255,196,120,0.5)' : 'rgba(130,200,255,0.45)';
          g.fillRect(lx, ly, 3 + rnd() * 5, 3);
        }
      }
    }
    // 主要大道橘白車燈線
    g.fillStyle = 'rgba(255,172,82,0.48)';
    for (let i = 0; i < 8; i += 2) {
      g.fillRect(0, i * 64, w, 3);
      g.fillRect(i * 64, 0, 3, h);
    }
    g.fillStyle = 'rgba(255,90,90,0.34)';
    for (let i = 1; i < 8; i += 2) {
      g.fillRect(0, i * 64, w, 2);
      g.fillRect(i * 64, 0, 2, h);
    }
  }, { repeat: true });
}

// 鄰近辦公大樓窗景貼圖
function shutoBuildingTex() {
  return cachedTex('shuto_bldg_win', 256, 512, (g, w, h) => {
    const rnd = seededRandom(3141);
    g.fillStyle = '#0e1422';
    g.fillRect(0, 0, w, h);
    const cols = 16, rows = 42;
    const cw = w / cols, rh = h / rows;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const p = rnd();
        if (p < 0.38) {
          g.fillStyle = p < 0.17 ? '#ffd99e' : (p < 0.29 ? '#cfe6ff' : '#8fd2ff');
          g.globalAlpha = 0.5 + rnd() * 0.45;
          g.fillRect(c * cw + 3, r * rh + 2, Math.max(2, cw - 6), Math.max(2, rh - 4));
          g.globalAlpha = 1;
        } else {
          g.fillStyle = '#182032';
          g.fillRect(c * cw + 3, r * rh + 2, Math.max(2, cw - 6), Math.max(2, rh - 4));
        }
      }
    }
  }, { repeat: true });
}

// 遠景東京天際線平面貼圖卡（可選含紅色東京鐵塔）
function shutoSkylineCardTex(variant, withTower = false) {
  return cachedTex(`shuto_skyline_${variant}_${withTower ? 't' : 'n'}`, 1024, 512, (g, w, h) => {
    const rnd = seededRandom(8800 + variant * 137);
    g.clearRect(0, 0, w, h);

    // 底部都市暖光霧
    const haze = g.createLinearGradient(0, h, 0, h * 0.35);
    haze.addColorStop(0, 'rgba(42,26,46,0.92)');
    haze.addColorStop(0.32, 'rgba(24,20,40,0.48)');
    haze.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = haze;
    g.fillRect(0, h * 0.35, w, h * 0.65);

    // 兩排層次摩天樓
    for (let layer = 0; layer < 2; layer++) {
      let x = -10;
      while (x < w + 20) {
        const bw = layer === 0 ? (34 + rnd() * 58) : (42 + rnd() * 64);
        const bh = layer === 0 ? (150 + rnd() * 240) : (80 + rnd() * 165);
        const by = h - bh;
        g.fillStyle = layer === 0 ? '#0c1222' : '#080c18';
        g.fillRect(x, by, bw - 4, bh);

        const cols = Math.max(2, Math.floor((bw - 12) / 9));
        const rows = Math.max(4, Math.floor((bh - 18) / 10));
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const p = rnd();
            if (p < (layer === 0 ? 0.36 : 0.44)) {
              const col = p < 0.15 ? '#ffd695' : (p < 0.27 ? '#c6e2ff' : (p < 0.32 ? '#ff8fb8' : '#7fe0ff'));
              g.fillStyle = col;
              g.globalAlpha = 0.5 + rnd() * 0.48;
              g.fillRect(x + 6 + c * 9, by + 10 + r * 10, 5, 4);
            }
          }
        }
        g.globalAlpha = 1;

        if (rnd() < 0.45) {
          g.fillStyle = rnd() < 0.5 ? '#ff3a4e' : '#40d8ff';
          g.fillRect(x + 6, by + 2, bw - 16, 4);
        }
        if (bh > 240) {
          const ag = g.createRadialGradient(x + bw * 0.5, by - 4, 1, x + bw * 0.5, by - 4, 10);
          ag.addColorStop(0, 'rgba(255,60,60,1)');
          ag.addColorStop(1, 'rgba(255,60,60,0)');
          g.fillStyle = ag;
          g.fillRect(x + bw * 0.5 - 10, by - 14, 20, 20);
        }
        x += bw - 2;
      }
    }

    // 招牌紅色東京鐵塔剪影
    if (withTower) {
      const tx = w * 0.52;
      const baseY = h;
      const topY = h * 0.06;
      const tg = g.createRadialGradient(tx, h * 0.54, 12, tx, h * 0.54, 200);
      tg.addColorStop(0, 'rgba(255,98,42,0.48)');
      tg.addColorStop(1, 'rgba(255,60,20,0)');
      g.fillStyle = tg;
      g.fillRect(tx - 200, topY, 400, h - topY);

      g.strokeStyle = '#ff9852';
      g.lineWidth = 5;
      g.beginPath();
      g.moveTo(tx - 66, baseY);
      g.quadraticCurveTo(tx - 24, h * 0.62, tx - 8, h * 0.24);
      g.lineTo(tx + 8, h * 0.24);
      g.quadraticCurveTo(tx + 24, h * 0.62, tx + 66, baseY);
      g.closePath();
      g.stroke();

      g.beginPath();
      g.moveTo(tx - 34, baseY);
      g.quadraticCurveTo(tx, h * 0.72, tx + 34, baseY);
      g.stroke();

      for (const fy of [0.68, 0.54, 0.42, 0.30]) {
        const yy = h * fy;
        const hw = (fy - 0.15) * 114;
        g.beginPath(); g.moveTo(tx - hw, yy); g.lineTo(tx + hw, yy); g.stroke();
      }
      g.fillStyle = '#fff0d6';
      g.fillRect(tx - 30, h * 0.59, 60, 11);
      g.fillRect(tx - 15, h * 0.32, 30, 8);
      g.fillStyle = '#ff422a';
      g.fillRect(tx - 3, topY, 6, h * 0.18);
      g.fillStyle = '#ffffff';
      g.fillRect(tx - 3, topY + 24, 6, 14);
      g.fillRect(tx - 3, topY + 52, 6, 14);
    }
  });
}

// 首都高綠色高架路標門架貼圖
function shutoGantrySignTex(key, line1, line2, badge = 'C1') {
  return cachedTex(`shuto_sign_${key}`, 512, 160, (g, w, h) => {
    g.fillStyle = '#0e6b3f';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = '#f2f6f2';
    g.lineWidth = 8;
    g.strokeRect(8, 8, w - 16, h - 16);

    g.fillStyle = '#f4f7f5';
    g.beginPath();
    g.roundRect(28, 34, 88, 92, 12);
    g.fill();
    g.fillStyle = '#0e6b3f';
    g.font = 'bold 42px "Noto Sans TC", sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(badge, 72, 82);

    g.fillStyle = '#ffffff';
    g.textAlign = 'left';
    g.font = 'bold 44px "Noto Sans TC", "Hiragino Sans", sans-serif';
    g.fillText(line1, 136, 58);
    g.fillStyle = '#e2f5e9';
    g.font = 'bold 30px "Noto Sans TC", "Hiragino Sans", sans-serif';
    g.fillText(line2, 136, 110);
  });
}

// 彎道黃黑箭頭導向板
function shutoChevronTex() {
  return cachedTex('shuto_chevron', 128, 128, (g, w, h) => {
    g.fillStyle = '#181a20';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#ffd83d';
    g.beginPath();
    g.moveTo(26, 14);
    g.lineTo(68, 14);
    g.lineTo(108, 64);
    g.lineTo(68, 114);
    g.lineTo(26, 114);
    g.lineTo(66, 64);
    g.closePath();
    g.fill();
  });
}


// 柔和圓形光暈貼圖（消除地面／天花板加色光斑的硬矩形邊框）
function softGlowTex(key, inner, mid) {
  return cachedTex(`shuto_glow_${key}`, 128, 128, (g, w, h) => {
    const r = w / 2;
    const grd = g.createRadialGradient(r, r, 0, r, r, r * 0.85);
    grd.addColorStop(0.0, inner);
    grd.addColorStop(0.38, mid);
    grd.addColorStop(0.78, 'rgba(0,0,0,0)');
    grd.addColorStop(1.0, 'rgba(0,0,0,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, w, h);
  });
}

// ---------- 沿賽道幾何工具 ----------

function ribbonRange(track, i0, i1, l0, l1, y0, y1 = y0, { uvW = 1, uvH = 1, flipWinding = false } = {}) {
  const n = track.n;
  const pos = [], uv = [], idx = [], nor = [];
  const count = i1 - i0;
  for (let t = 0; t <= count; t++) {
    const k = ((i0 + t) % n + n) % n;
    const sVal = t === count && i1 === n ? track.length : (track.s[i0] + (t / Math.max(1, count)) * (track.s[Math.min(i1, n)] - track.s[i0]));
    const nx = -track.tz[k], nz = track.tx[k];
    const ey = track.hasElevation ? track.elev[k] : 0;
    pos.push(track.x[k] + nx * l0, y0 + ey, track.z[k] + nz * l0);
    pos.push(track.x[k] + nx * l1, y1 + ey, track.z[k] + nz * l1);
    uv.push(0, sVal / uvH, uvW, sVal / uvH);
    nor.push(0, 1, 0, 0, 1, 0);
  }
  for (let t = 0; t < count; t++) {
    const a = t * 2, b = a + 1, c = a + 2, d = a + 3;
    if (flipWinding) idx.push(a, c, b, b, c, d);
    else idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function wallRange(track, i0, i1, lateral, y0, y1, { uvLen = 4, flipSign = false } = {}) {
  const n = track.n;
  const pos = [], uv = [], idx = [];
  const count = i1 - i0;
  for (let t = 0; t <= count; t++) {
    const k = ((i0 + t) % n + n) % n;
    const sVal = track.s[i0] + (t / Math.max(1, count)) * (track.s[Math.min(i1, n)] - track.s[i0]);
    const nx = -track.tz[k], nz = track.tx[k];
    const ey = track.hasElevation ? track.elev[k] : 0;
    const x = track.x[k] + nx * lateral;
    const z = track.z[k] + nz * lateral;
    pos.push(x, y0 + ey, z, x, y1 + ey, z);
    uv.push(sVal / uvLen, 0, sVal / uvLen, 1);
  }
  const sign = (Math.sign(lateral) || 1) * (flipSign ? -1 : 1);
  for (let t = 0; t < count; t++) {
    const a = t * 2, b = a + 1, c = a + 2, d = a + 3;
    if (sign > 0) idx.push(a, c, b, b, c, d);
    else idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// ---------- 建立環境 ----------

export async function buildShutoEnvironment(scene, group, track, renderer) {
  const hw = track.halfWidth; // 4.8
  const shoulder = 0.9;
  const deckHW = hw + shoulder; // 5.7
  const curbW = 0.35;
  const barrierLat = deckHW + curbW + 0.08; // 6.13
  const tunnelHW = hw + 1.85; // 6.65（寬敞隧道內牆）

  const n = track.n;
  const len = track.length;
  const modelsPromise = loadGlbModels({
    utilBox1: 'models/shuto/utility_box_01.glb',
    utilBox2: 'models/shuto/utility_box_02.glb',
    barrel: 'models/shuto/Barrel_02.glb',
    tyre: 'models/shuto/old_tyre.glb',
    wallLamp: 'models/shuto/industrial_wall_lamp.glb',
  });
  const tStartIdx = Math.round(SHUTO_TUNNEL_START_U * n);
  const tEndIdx = Math.round(SHUTO_TUNNEL_END_U * n);
  const inTunnelIdx = (i) => i >= tStartIdx && i <= tEndIdx;
  const inTunnelS = (s) => {
    const u = ((s % len) + len) % len / len;
    return u >= SHUTO_TUNNEL_START_U && u <= SHUTO_TUNNEL_END_U;
  };

  // 1. 夜間天空球與 PMREM 環境反射貼圖
  const skyTex = shutoSkyTex();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envRT = pmrem.fromEquirectangular(skyTex);
  pmrem.dispose();
  scene.environment = envRT.texture;
  scene.background = new THREE.Color(0x0e1936);
  scene.backgroundBlurriness = 0;
  scene.backgroundIntensity = 1;

  const skyDome = new THREE.Mesh(
    new THREE.SphereGeometry(620, 32, 20),
    new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, fog: false, depthWrite: false })
  );
  group.add(skyDome);

  // 銳利星空點陣（跟隨鏡頭）
  const starCount = 380;
  const starPos = new Float32Array(starCount * 3);
  const starRnd = seededRandom(7703);
  for (let i = 0; i < starCount; i++) {
    const theta = starRnd() * Math.PI * 2;
    const phi = Math.acos(0.18 + starRnd() * 0.82); // 上半球
    const r = 560;
    starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    starPos[i * 3 + 1] = r * Math.cos(phi);
    starPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  const starField = new THREE.Points(starGeo, new THREE.PointsMaterial({
    color: 0xeaf2ff, size: 1.8, sizeAttenuation: false, transparent: true, opacity: 0.82, fog: false, depthWrite: false,
  }));
  group.add(starField);

  const fog = new THREE.FogExp2(0x13203d, 0.0014);
  scene.fog = fog;

  // 2. 下方東京夜間街道地面
  const cityGround = new THREE.Mesh(
    new THREE.PlaneGeometry(920, 920),
    new THREE.MeshBasicMaterial({ map: shutoCityGroundTex(), color: 0xffffff })
  );
  {
    const uv = cityGround.geometry.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 14, uv.getY(i) * 14);
  }
  cityGround.rotation.x = -Math.PI / 2;
  cityGround.position.y = GROUND_Y;
  group.add(cityGround);

  // 3. 高架橋道路表面（暗黑濕潤質感瀝青 + 清晰雙車道白線與邊線）
  const asphaltPbr = pbrSet('asphalt_track');
  const concWallNor = loadTex('tex/concrete_wall_003_nor_gl_512.webp');
  const concWallArm = loadTex('tex/concrete_wall_003_arm_512.webp');
  const concWallDiff = loadTex('tex/concrete_wall_003_diff_512.webp', { srgb: true });
  for (const t of [concWallNor, concWallArm, concWallDiff]) {
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
  }
  const metalNor = loadTex('tex/guardrail_metal_nor_gl_512.webp');
  const metalArm = loadTex('tex/guardrail_metal_arm_512.webp');
  for (const t of [metalNor, metalArm]) {
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
  }

  const roadMat = new THREE.MeshStandardMaterial({
    map: shutoRoadTex(),
    emissiveMap: shutoRoadEmissiveTex(),
    emissive: 0xffffff,
    emissiveIntensity: 0.92,
    color: 0xffffff,
    roughness: 0.42,
    metalness: 0.10,
    envMapIntensity: 0.90,
  });
  const roadMesh = new THREE.Mesh(ribbonRange(track, 0, n, -deckHW, deckHW, 0.014, 0.014, { uvW: 1, uvH: 18 }), roadMat);
  roadMesh.receiveShadow = true;
  group.add(roadMesh);

  // 黃白路緣石
  const curbTex = shutoCurbTex();
  const curbMat = new THREE.MeshStandardMaterial({
    map: curbTex,
    emissiveMap: curbTex,
    emissive: 0xffffff,
    emissiveIntensity: 0.28,
    roughness: 0.56,
    metalness: 0.06,
  });
  for (const sgn of [-1, 1]) {
    const cg = ribbonRange(track, 0, n, sgn * deckHW, sgn * (deckHW + curbW), 0.024, 0.024, { uvW: 1, uvH: 3.2, flipWinding: sgn < 0 });
    const cm = new THREE.Mesh(cg, curbMat);
    cm.receiveShadow = true;
    group.add(cm);
  }

  // 4. 高架橋箱型結構底板與兩側混凝土側樑
  const concreteMat = new THREE.MeshStandardMaterial({ map: concWallDiff, normalMap: concWallNor, roughnessMap: concWallArm, color: 0x828ea6, roughness: 0.85, metalness: 0.06, side: THREE.DoubleSide });
  const underMat = new THREE.MeshStandardMaterial({ color: 0x20242e, roughness: 0.92, side: THREE.DoubleSide });
  group.add(new THREE.Mesh(ribbonRange(track, 0, n, -barrierLat - 0.3, barrierLat + 0.3, -DECK_DEPTH, -DECK_DEPTH, { flipWinding: true }), underMat));
  for (const sgn of [-1, 1]) {
    group.add(new THREE.Mesh(wallRange(track, 0, n, sgn * (barrierLat + 0.28), -DECK_DEPTH, 0.05, { uvLen: 8, flipSign: true }), concreteMat));
  }

  // 5. 紅白防撞護欄（隧道外完整護欄）
  const barrierTex = shutoBarrierTex();
  const barrierMat = new THREE.MeshStandardMaterial({
    map: barrierTex,
    emissiveMap: barrierTex,
    emissive: 0xffffff,
    emissiveIntensity: 0.24,
    roughness: 0.48,
    metalness: 0.20,
    side: THREE.DoubleSide,
  });
  for (const sgn of [-1, 1]) {
    const b1 = new THREE.Mesh(wallRange(track, 0, tStartIdx, sgn * barrierLat, 0, 1.05, { uvLen: 6 }), barrierMat);
    const b2 = new THREE.Mesh(wallRange(track, tEndIdx, n, sgn * barrierLat, 0, 1.05, { uvLen: 6 }), barrierMat);
    b1.receiveShadow = true; b2.receiveShadow = true;
    group.add(b1, b2);
  }


  // 5b. 全程護欄貓眼反光燈（隧道外雙側每 6m 一顆，夜間過彎路線極清晰）
  {
    const eyePtsL = [], eyePtsR = [];
    const step = 6.0;
    const total = Math.floor(len / step);
    for (let i = 0; i < total; i++) {
      const s = i * (len / total);
      if (inTunnelS(s)) continue;
      eyePtsL.push(s);
      eyePtsR.push(s);
    }
    const eyeGeo = new THREE.BoxGeometry(0.14, 0.14, 0.42);
    const eyeWhiteMat = new THREE.MeshBasicMaterial({ color: 0xf4f8ff });
    const eyeAmberMat = new THREE.MeshBasicMaterial({ color: 0xffb830 });
    const dummy = new THREE.Object3D();
    if (eyePtsL.length) {
      const mL = new THREE.InstancedMesh(eyeGeo, eyeWhiteMat, eyePtsL.length);
      const mR = new THREE.InstancedMesh(eyeGeo, eyeAmberMat, eyePtsR.length);
      eyePtsL.forEach((s, i) => {
        const ey = track.heightAtS(s);
        const pl = track.pointAtS(s, -(barrierLat - 0.14));
        dummy.position.set(pl.x, ey + 0.96, pl.z);
        dummy.rotation.set(0, pl.heading, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        mL.setMatrixAt(i, dummy.matrix);
        const pr = track.pointAtS(s, barrierLat - 0.14);
        dummy.position.set(pr.x, ey + 0.96, pr.z);
        dummy.rotation.set(0, pr.heading, 0);
        dummy.updateMatrix();
        mR.setMatrixAt(i, dummy.matrix);
      });
      group.add(mL, mR);
    }
  }

  // 6. 高架橋墩（InstancedMesh 向下延伸至地面）
  {
    const pierStep = 30;
    const pierCount = Math.floor(len / pierStep);
    const colGeo = new THREE.BoxGeometry(2.6, 1, 2.2);
    const capGeo = new THREE.BoxGeometry(barrierLat * 2 + 1.0, 1.15, 2.5);
    const pierMat = new THREE.MeshStandardMaterial({ map: concWallDiff, normalMap: concWallNor, roughnessMap: concWallArm, color: 0x7a859c, roughness: 0.88, metalness: 0.05 });
    const cols = new THREE.InstancedMesh(colGeo, pierMat, pierCount);
    const caps = new THREE.InstancedMesh(capGeo, pierMat, pierCount);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < pierCount; i++) {
      const s = (i + 0.5) * (len / pierCount);
      const p = track.pointAtS(s);
      const ey = track.heightAtS(s);
      const topY = ey - DECK_DEPTH;
      const colH = Math.max(2, topY - GROUND_Y);
      dummy.position.set(p.x, GROUND_Y + colH / 2, p.z);
      dummy.rotation.set(0, p.heading, 0);
      dummy.scale.set(1, colH, 1);
      dummy.updateMatrix();
      cols.setMatrixAt(i, dummy.matrix);

      dummy.position.set(p.x, topY - 0.5, p.z);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      caps.setMatrixAt(i, dummy.matrix);
    }
    group.add(cols, caps);
  }

  // 7. 隧道區間（u = 0.40 .. 0.60）：寬敞混凝土箱型隧道 + 暖橘鈉燈條 + 洞口門架
  {
    const wallMat = new THREE.MeshStandardMaterial({
      map: shutoTunnelWallTex(),
      normalMap: concWallNor,
      roughnessMap: concWallArm,
      roughness: 0.72,
      metalness: 0.08,
      emissive: 0x45321a,
      emissiveIntensity: 0.56,
      side: THREE.DoubleSide,
    });
    wallMat.normalScale.set(0.4, 0.4);
    const ceilInnerMat = new THREE.MeshStandardMaterial({
      map: shutoTunnelCeilTex(),
      roughness: 0.82,
      emissive: 0x332210,
      emissiveIntensity: 0.42,
      side: THREE.DoubleSide,
    });
    const outerMat = new THREE.MeshStandardMaterial({
      color: 0x3f485c,
      roughness: 0.85,
      side: THREE.DoubleSide,
    });

    for (const sgn of [-1, 1]) {
      group.add(new THREE.Mesh(wallRange(track, tStartIdx, tEndIdx, sgn * tunnelHW, -0.05, TUNNEL_H, { uvLen: 10 }), wallMat));
      group.add(new THREE.Mesh(wallRange(track, tStartIdx, tEndIdx, sgn * (tunnelHW + 0.55), -DECK_DEPTH, TUNNEL_H + 0.55, { uvLen: 10, flipSign: true }), outerMat));
    }
    group.add(new THREE.Mesh(ribbonRange(track, tStartIdx, tEndIdx, -tunnelHW, tunnelHW, TUNNEL_H, TUNNEL_H, { uvW: 2, uvH: 10, flipWinding: true }), ceilInnerMat));
    group.add(new THREE.Mesh(ribbonRange(track, tStartIdx, tEndIdx, -tunnelHW - 0.55, tunnelHW + 0.55, TUNNEL_H + 0.55, TUNNEL_H + 0.55, { uvW: 1, uvH: 12 }), outerMat));

    // 隧道暖橘色鈉燈帶（InstancedMesh 純自發光，無重效能動態點光）
    const tunnelLen = track.s[tEndIdx] - track.s[tStartIdx];
    const lightStep = 7.5;
    const lCount = Math.floor(tunnelLen / lightStep);
    const stripGeo = new THREE.BoxGeometry(0.48, 0.14, 4.0);
    const stripMat = new THREE.MeshBasicMaterial({ color: 0xffb852 });
    const glowGeo = new THREE.PlaneGeometry(3.2, 5.6);
    glowGeo.rotateX(Math.PI / 2);
    const glowMat = new THREE.MeshBasicMaterial({
      map: softGlowTex('tun_ceil', 'rgba(255,180,82,0.55)', 'rgba(255,130,36,0.20)'),
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const floorGlowGeo = new THREE.PlaneGeometry(deckHW * 2.0, 9.5);
    floorGlowGeo.rotateX(-Math.PI / 2);
    const floorGlowMat = new THREE.MeshBasicMaterial({
      map: softGlowTex('tun_floor', 'rgba(255,176,72,0.34)', 'rgba(255,126,28,0.12)'),
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const strips = new THREE.InstancedMesh(stripGeo, stripMat, lCount * 2);
    const glows = new THREE.InstancedMesh(glowGeo, glowMat, lCount * 2);
    const fGlows = new THREE.InstancedMesh(floorGlowGeo, floorGlowMat, lCount);
    const dummy = new THREE.Object3D();
    let idx = 0;
    for (let i = 0; i < lCount; i++) {
      const s = track.s[tStartIdx] + (i + 0.5) * (tunnelLen / lCount);
      const ey = track.heightAtS(s);
      const pc = track.pointAtS(s, 0);
      const fPitch = -Math.atan(track.gradeAtS(s));
      dummy.position.set(pc.x, ey + 0.055, pc.z);
      dummy.rotation.order = 'YXZ';
      dummy.rotation.set(fPitch, pc.heading, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      fGlows.setMatrixAt(i, dummy.matrix);

      for (const side of [-1, 1]) {
        const p = track.pointAtS(s, side * (hw - 0.5));
        dummy.position.set(p.x, ey + TUNNEL_H - 0.18, p.z);
        dummy.rotation.set(0, p.heading, 0);
        dummy.updateMatrix();
        strips.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(p.x, ey + TUNNEL_H - 0.30, p.z);
        dummy.updateMatrix();
        glows.setMatrixAt(idx, dummy.matrix);
        idx++;
      }
    }
    group.add(strips, glows, fGlows);

    // 隧道內路面兩側暖黃反光導標燈
    const studStep = 5.0;
    const studCount = Math.floor(tunnelLen / studStep);
    const studGeo = new THREE.BoxGeometry(0.14, 0.08, 0.55);
    const studMat = new THREE.MeshBasicMaterial({ color: 0xffc64b });
    const studs = new THREE.InstancedMesh(studGeo, studMat, studCount * 2);
    let si = 0;
    for (let i = 0; i < studCount; i++) {
      const s = track.s[tStartIdx] + (i + 0.5) * (tunnelLen / studCount);
      const ey = track.heightAtS(s);
      for (const side of [-1, 1]) {
        const p = track.pointAtS(s, side * (deckHW + 0.12));
        dummy.position.set(p.x, ey + 0.08, p.z);
        dummy.rotation.set(0, p.heading, 0);
        dummy.updateMatrix();
        studs.setMatrixAt(si++, dummy.matrix);
      }
    }
    group.add(studs);

    // 隧道入口與出口混凝土門架
    const portalMat = new THREE.MeshStandardMaterial({ map: concWallDiff, normalMap: concWallNor, roughnessMap: concWallArm, color: 0x5c6473, roughness: 0.86 });
    const portalSignTex = shutoGantrySignTex('tunnel', 'C1 汐留隧道', 'TUNNEL 注意減速', 'C1');
    const portalSignMat = new THREE.MeshBasicMaterial({ map: portalSignTex });
    for (const [sPortal, faceBack] of [[track.s[tStartIdx], true], [track.s[tEndIdx], false]]) {
      const p = track.pointAtS(sPortal);
      const ey = track.heightAtS(sPortal);
      const pg = new THREE.Group();
      pg.position.set(p.x, ey, p.z);
      pg.rotation.y = p.heading;
      const beam = new THREE.Mesh(new THREE.BoxGeometry(tunnelHW * 2 + 2.4, 2.1, 1.3), portalMat);
      beam.position.set(0, TUNNEL_H + 0.55, 0);
      pg.add(beam);
      for (const side of [-1, 1]) {
        const jamb = new THREE.Mesh(new THREE.BoxGeometry(1.15, TUNNEL_H + 1.6, 1.3), portalMat);
        jamb.position.set(side * (tunnelHW + 0.65), (TUNNEL_H + 0.5) / 2, 0);
        pg.add(jamb);
        const warn = new THREE.Mesh(new THREE.BoxGeometry(0.2, 2.5, 1.38), new THREE.MeshBasicMaterial({ color: 0xffa030 }));
        warn.position.set(side * (tunnelHW + 0.05), 1.8, 0);
        pg.add(warn);
      }
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(7.8, 1.8), portalSignMat);
      sign.position.set(0, TUNNEL_H + 0.55, faceBack ? -0.68 : 0.68);
      sign.rotation.y = faceBack ? Math.PI : 0;
      pg.add(sign);
      const pLight = new THREE.Mesh(new THREE.BoxGeometry(tunnelHW * 1.9, 0.2, 1.36), new THREE.MeshBasicMaterial({ color: 0xffb347 }));
      pLight.position.set(0, TUNNEL_H - 0.1, 0);
      pg.add(pLight);
      group.add(pg);
    }
  }

  // 8. 高架路燈（隧道外，InstancedMesh 彎臂橘白鈉燈）
  {
    const lampPts = [];
    const lampStep = 22;
    const total = Math.floor(len / lampStep);
    for (let i = 0; i < total; i++) {
      const s = i * (len / total);
      if (inTunnelS(s)) continue;
      lampPts.push({ s, side: -1 });
      if (i % 2 === 0) lampPts.push({ s, side: 1 });
    }
    const poleGeo = new THREE.CylinderGeometry(0.08, 0.12, 6.8, 6);
    const armGeo = new THREE.BoxGeometry(2.3, 0.1, 0.12);
    const headGeo = new THREE.BoxGeometry(0.9, 0.18, 0.38);
    const poolGeo = new THREE.PlaneGeometry(9.4, 14.8);
    poolGeo.rotateX(-Math.PI / 2);

    const poleMat = new THREE.MeshStandardMaterial({ color: 0x8c96a6, normalMap: metalNor, roughnessMap: metalArm, metalness: 0.62, roughness: 0.5 });
    const headMat = new THREE.MeshBasicMaterial({ color: 0xffd28a });
    const poolMat = new THREE.MeshBasicMaterial({
      map: softGlowTex('lamp_pool', 'rgba(255,180,68,0.48)', 'rgba(255,126,32,0.18)'),
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const poles = new THREE.InstancedMesh(poleGeo, poleMat, lampPts.length);
    const arms = new THREE.InstancedMesh(armGeo, poleMat, lampPts.length);
    const heads = new THREE.InstancedMesh(headGeo, headMat, lampPts.length);
    const pools = new THREE.InstancedMesh(poolGeo, poolMat, lampPts.length);
    const dummy = new THREE.Object3D();

    lampPts.forEach((lp, i) => {
      const p = track.pointAtS(lp.s, lp.side * (barrierLat + 0.12));
      const ey = track.heightAtS(lp.s);
      dummy.position.set(p.x, ey + 3.4, p.z);
      dummy.rotation.order = 'XYZ';
      dummy.rotation.set(0, p.heading, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      poles.setMatrixAt(i, dummy.matrix);

      const pa = track.pointAtS(lp.s, lp.side * (barrierLat - 1.0));
      dummy.position.set(pa.x, ey + 6.75, pa.z);
      dummy.updateMatrix();
      arms.setMatrixAt(i, dummy.matrix);

      const ph = track.pointAtS(lp.s, lp.side * (barrierLat - 1.9));
      dummy.position.set(ph.x, ey + 6.66, ph.z);
      dummy.updateMatrix();
      heads.setMatrixAt(i, dummy.matrix);

      const pp = track.pointAtS(lp.s, lp.side * (hw * 0.55));
      const pPitch = -Math.atan(track.gradeAtS(lp.s));
      dummy.position.set(pp.x, ey + 0.055, pp.z);
      dummy.rotation.order = 'YXZ';
      dummy.rotation.set(pPitch, pp.heading, 0);
      dummy.updateMatrix();
      pools.setMatrixAt(i, dummy.matrix);
    });
    group.add(poles, arms, heads, pools);
  }

  // 9. 綠色日本首都高龍門路標架（避開起點與隧道區間）
  {
    const signs = [
      { u: 0.13, key: 'ginza', l1: '銀座・霞關', l2: '↑ 都心環狀線內回', badge: 'C1' },
      { u: 0.34, key: 'pre_tun', l1: '前方隧道減速', l2: 'TUNNEL 50m', badge: 'C1' },
      { u: 0.66, key: 'shibuya', l1: '涉谷・新宿', l2: '← 東京鐵塔・谷町', badge: 'C1' },
      { u: 0.86, key: 'hamazaki', l1: '濱崎橋・終點', l2: '↑ 直線衝刺區', badge: 'C1' },
    ];
    const steelMat = new THREE.MeshStandardMaterial({ color: 0x6e7888, normalMap: metalNor, roughnessMap: metalArm, metalness: 0.68, roughness: 0.52 });
    for (const sg of signs) {
      const s = sg.u * len;
      const p = track.pointAtS(s);
      const ey = track.heightAtS(s);
      const g = new THREE.Group();
      g.position.set(p.x, ey, p.z);
      g.rotation.y = p.heading;
      const postLat = barrierLat + 0.32;
      for (const side of [-1, 1]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.32, 7.6, 0.32), steelMat);
        post.position.set(side * postLat, 3.8, 0);
        g.add(post);
      }
      const truss = new THREE.Mesh(new THREE.BoxGeometry(postLat * 2 + 0.4, 0.45, 0.45), steelMat);
      truss.position.set(0, 6.75, 0);
      g.add(truss);
      const signTex = shutoGantrySignTex(sg.key, sg.l1, sg.l2, sg.badge);
      const signMat = new THREE.MeshBasicMaterial({ map: signTex });
      const backing = new THREE.Mesh(new THREE.BoxGeometry(7.2, 2.25, 0.14), steelMat);
      backing.position.set(0, 6.75, 0.12);
      g.add(backing);
      const face = new THREE.Mesh(new THREE.PlaneGeometry(7.0, 2.1), signMat);
      face.position.set(0, 6.75, 0.04);
      face.rotation.y = Math.PI;
      g.add(face);
      const face2 = new THREE.Mesh(new THREE.PlaneGeometry(7.0, 2.1), signMat);
      face2.position.set(0, 6.75, 0.21);
      g.add(face2);
      group.add(g);
    }
  }

  // 10. 彎道外側黃黑箭頭導向板（InstancedMesh）
  {
    const chevrons = [];
    for (let i = 0; i < n; i += 6) {
      const c = track.curv[i];
      if (Math.abs(c) < 0.015) continue;
      const side = c < 0 ? 1 : -1;
      chevrons.push({ i, side });
    }
    if (chevrons.length) {
      const chGeo = new THREE.PlaneGeometry(1.35, 1.35);
      const chMat = new THREE.MeshBasicMaterial({ map: shutoChevronTex(), side: THREE.DoubleSide });
      const chMesh = new THREE.InstancedMesh(chGeo, chMat, chevrons.length);
      const dummy = new THREE.Object3D();
      chevrons.forEach((ch, idx) => {
        const s = track.s[ch.i];
        const lat = (inTunnelIdx(ch.i) ? tunnelHW - 0.18 : barrierLat - 0.08) * ch.side;
        const p = track.pointAtS(s, lat);
        const ey = track.heightAtS(s);
        dummy.position.set(p.x, ey + 1.55, p.z);
        dummy.rotation.set(0, p.heading + (ch.side > 0 ? Math.PI : 0) + (ch.side > 0 ? 0.18 : -0.18), 0);
        dummy.updateMatrix();
        chMesh.setMatrixAt(idx, dummy.matrix);
      });
      group.add(chMesh);
    }
  }

  // 11. 鄰近都市中低層辦公大樓（避開高架橋與隧道）
  {
    const rnd = seededRandom(202612);
    const bldgGeo = new THREE.BoxGeometry(1, 1, 1);
    const bldgTex = shutoBuildingTex();
    const bldgMat = new THREE.MeshStandardMaterial({
      map: bldgTex,
      emissiveMap: bldgTex,
      emissive: 0xffeedd,
      emissiveIntensity: 0.78,
      roughness: 0.45,
      metalness: 0.35,
    });
    const list = [];
    for (let tries = 0; tries < 900 && list.length < 56; tries++) {
      const x = (rnd() - 0.5) * 440;
      const z = (rnd() - 0.5) * 380;
      const nr = track.nearest(x, z);
      if (nr.dist < 25) continue;
      if (z < -70 && z > -130 && x > 40) continue;
      list.push({
        x, z,
        w: 16 + rnd() * 24,
        d: 16 + rnd() * 24,
        h: 22 + rnd() * 52,
        rot: Math.floor(rnd() * 4) * (Math.PI / 2) + (rnd() - 0.5) * 0.1,
      });
    }
    const bldgs = new THREE.InstancedMesh(bldgGeo, bldgMat, list.length);
    const dummy = new THREE.Object3D();
    list.forEach((b, i) => {
      dummy.position.set(b.x, GROUND_Y + b.h / 2, b.z);
      dummy.rotation.set(0, b.rot, 0);
      dummy.scale.set(b.w, b.h, b.d);
      dummy.updateMatrix();
      bldgs.setMatrixAt(i, dummy.matrix);
    });
    group.add(bldgs);
  }

  // 12. 遠景東京夜景摩天樓與東京鐵塔（平面貼圖卡環繞地平線）
  {
    const cardCount = 12;
    const radius = 310;
    const cardW = 190;
    const cardH = 148;
    for (let i = 0; i < cardCount; i++) {
      const a = (i / cardCount) * Math.PI * 2;
      // 讓東京鐵塔卡位於起跑直線正前偏右遠方（a=0 -> +X, -Z 視野）
      const isTower = i === 11;
      const tex = shutoSkylineCardTex(i % 4, isTower);
      const card = new THREE.Mesh(
        new THREE.PlaneGeometry(cardW, cardH),
        new THREE.MeshBasicMaterial({ map: tex, transparent: true, fog: false, depthWrite: false, side: THREE.DoubleSide })
      );
      card.position.set(Math.cos(a) * radius, GROUND_Y + cardH * (isTower ? 0.54 : 0.45), Math.sin(a) * radius);
      card.lookAt(0, GROUND_Y + cardH * (isTower ? 0.54 : 0.45), 0);
      group.add(card);
    }
  }


  // 13. 近景真實 CC0 3D 道具實例化放置（路側電箱、防撞桶、廢輪胎緩衝墊、隧道工業壁燈）
  const shModels = await modelsPromise;
  {
    const util1M = [], util2M = [], barrelM = [], tyreM = [], lampM = [];

    // 13a. 隧道內壁工業壁燈（沿雙側內壁 ±(tunnelHW - 0.12)，高 y=4.6m）
    if (shModels.wallLamp) {
      const sc = 0.72 / Math.max(0.2, shModels.wallLamp.size.y);
      const tLen = track.s[tEndIdx] - track.s[tStartIdx];
      const count = Math.floor(tLen / 16);
      for (let i = 0; i < count; i++) {
        const s = track.s[tStartIdx] + (i + 0.5) * (tLen / count);
        const ey = track.heightAtS(s);
        for (const side of [-1, 1]) {
          const p = track.pointAtS(s, side * (tunnelHW - 0.18));
          lampM.push(xform(p.x, ey + 4.4, p.z, p.heading + (side > 0 ? -Math.PI / 2 : Math.PI / 2), sc));
        }
      }
      addGlbInstances(group, shModels.wallLamp, lampM);
    }

    // 13b. 隧道洞口兩側與急彎外側：防撞警示桶、道路電箱、廢輪胎緩衝疊（嚴格位於護欄外緣/路肩，絕不擋路）
    const portalSpots = [
      [track.s[tStartIdx] - 5.5, -1], [track.s[tStartIdx] - 5.5, 1],
      [track.s[tEndIdx] + 5.5, -1], [track.s[tEndIdx] + 5.5, 1],
    ];
    for (const [s, side] of portalSpots) {
      const p = track.pointAtS(s, side * (deckHW - 0.15));
      const ey = track.heightAtS(s);
      if (shModels.barrel) {
        const sc = 1.05 / Math.max(0.3, shModels.barrel.size.y);
        barrelM.push(xform(p.x, ey + 0.02, p.z, p.heading, sc));
        barrelM.push(xform(p.x - p.tx * 0.85, ey + 0.02, p.z - p.tz * 0.85, p.heading + 1.1, sc));
      }
      const pu = track.pointAtS(s - 3.5, side * (barrierLat + 0.65));
      if (shModels.utilBox2 && side > 0) {
        const sc = 1.8 / Math.max(0.3, shModels.utilBox2.size.y);
        util2M.push(xform(pu.x, ey - 0.1, pu.z, pu.heading - Math.PI / 2, sc));
      }
    }

    // 沿起跑直線與高速彎道外側擺放道路控制電箱（護欄外基座）與防撞輪胎疊
    for (let u = 0.04; u < 0.96; u += 0.08) {
      const s = u * len;
      if (inTunnelS(s)) continue;
      const side = Math.round(u * 100) % 2 === 0 ? -1 : 1;
      const ey = track.heightAtS(s);
      const pBox = track.pointAtS(s, side * (barrierLat - 0.42));
      if (shModels.utilBox1 && (u < 0.38 || u > 0.64)) {
        if (Math.abs(u - 0.06) < 0.03 || Math.abs(u - 0.22) < 0.03 || Math.abs(u - 0.68) < 0.03 || Math.abs(u - 0.84) < 0.03) {
          const sc = 1.48 / Math.max(0.3, shModels.utilBox1.size.y);
          util1M.push(xform(pBox.x, ey + 0.02, pBox.z, pBox.heading + (side > 0 ? -Math.PI / 2 : Math.PI / 2), sc));
        }
      }
      const pTyre = track.pointAtS(s + 9, -side * (deckHW - 0.28));
      if (shModels.tyre) {
        const eyt = track.heightAtS(s + 9);
        const sc = 0.78 / Math.max(0.2, Math.max(shModels.tyre.size.x, shModels.tyre.size.y));
        // 若模型原始方向為直立輪胎（高 > 厚），繞 X 軸放平再疊高
        const upright = shModels.tyre.size.y > Math.min(shModels.tyre.size.x, shModels.tyre.size.z) * 1.3;
        const thick = (upright ? Math.min(shModels.tyre.size.x, shModels.tyre.size.z) : shModels.tyre.size.y) * sc;
        const rx = upright ? Math.PI / 2 : 0;
        const yOff = upright ? thick * 0.52 : 0.02;
        tyreM.push(xform(pTyre.x, eyt + yOff, pTyre.z, pTyre.heading, sc, sc, sc, rx, 0));
        tyreM.push(xform(pTyre.x, eyt + yOff + thick * 0.92, pTyre.z, pTyre.heading + 0.8, sc, sc, sc, rx, 0));
      }
    }

    // 起跑直線顯眼處（s=52m, 76m）放置防撞桶與電箱，讓第一眼就有首都高寫實設備細節
    for (const [s, side] of [[52, -1], [68, 1], [86, -1]]) {
      const ey = track.heightAtS(s);
      const p = track.pointAtS(s, side * (barrierLat - 0.45));
      if (shModels.utilBox2 && s === 52) {
        const sc = 1.72 / Math.max(0.3, shModels.utilBox2.size.y);
        util2M.push(xform(p.x, ey + 0.02, p.z, p.heading + Math.PI / 2, sc));
      } else if (shModels.barrel) {
        const sc = 1.05 / Math.max(0.3, shModels.barrel.size.y);
        barrelM.push(xform(p.x, ey + 0.02, p.z, p.heading, sc));
        barrelM.push(xform(p.x + p.tx * 0.75, ey + 0.02, p.z + p.tz * 0.75, p.heading + 0.9, sc));
      }
    }

    addGlbInstances(group, shModels.utilBox1, util1M);
    addGlbInstances(group, shModels.utilBox2, util2M);
    addGlbInstances(group, shModels.barrel, barrelM);
    addGlbInstances(group, shModels.tyre, tyreM);
  }

  return {
    fog,
    cameraFar: 950,
    updateAtmosphere: (camPos) => {
      skyDome.position.set(camPos.x, 0, camPos.z);
      starField.position.set(camPos.x, 0, camPos.z);
    },
  };
}
