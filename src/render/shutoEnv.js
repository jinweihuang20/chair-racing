import * as THREE from 'three';
import { loadTex, pbrSet } from './assets.js';
import { loadGlbModels, xform, addGlbInstances } from './glbInstancer.js';
import { buildTokyoTower } from './tokyoTower.js';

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

// 首都高綠色高架路標門架貼圖（官方首都高綠 #00703c + 圓角 C1 標誌 + 日英雙語）
function shutoGantrySignTex(key, line1, line2, badge = 'C1', arrowText = '') {
  return cachedTex(`shuto_sign_v2_${key}`, 768, 224, (g, w, h) => {
    g.fillStyle = '#00703c';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = '#f6faf7';
    g.lineWidth = 10;
    g.beginPath();
    g.roundRect(10, 10, w - 20, h - 20, 14);
    g.stroke();

    // 官方首都高 C1 圓角徽章
    g.fillStyle = '#f6faf7';
    g.beginPath();
    g.roundRect(36, 44, 124, 136, 18);
    g.fill();
    g.strokeStyle = '#00703c';
    g.lineWidth = 6;
    g.strokeRect(46, 54, 104, 116);
    g.fillStyle = '#00703c';
    g.font = '900 58px "Noto Sans JP", "Noto Sans TC", sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(badge, 98, 116);

    g.fillStyle = '#ffffff';
    g.textAlign = 'left';
    g.font = 'bold 58px "Noto Sans JP", "Hiragino Sans", "Noto Sans TC", sans-serif';
    g.fillText(line1, 186, 84, w - (arrowText ? 310 : 220));
    g.fillStyle = '#e0f5e8';
    g.font = 'bold 34px "Noto Sans JP", "Hiragino Sans", "Noto Sans TC", sans-serif';
    g.fillText(line2, 186, 152, w - (arrowText ? 310 : 220));

    if (arrowText) {
      g.fillStyle = '#ffffff';
      g.textAlign = 'center';
      g.font = '900 84px sans-serif';
      g.fillText(arrowText, w - 82, 116);
    }
  });
}

// 首都高 LED 道路情報板貼圖（點陣暖橘／警戒紅／順暢綠日文顯示）
function shutoLedBoardTex(key, line1, line2, color1 = '#ffae30', color2 = '#ffd27a') {
  return cachedTex(`shuto_led_${key}`, 640, 192, (g, w, h) => {
    g.fillStyle = '#0a0d12';
    g.fillRect(0, 0, w, h);
    // 細緻 LED 點陣網格背景
    g.fillStyle = '#141922';
    for (let y = 10; y < h - 10; y += 10) {
      for (let x = 10; x < w - 10; x += 10) {
        g.fillRect(x, y, 4, 4);
      }
    }
    g.strokeStyle = '#384152';
    g.lineWidth = 10;
    g.strokeRect(5, 5, w - 10, h - 10);

    // 輕微外光暈字體
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.shadowColor = color1;
    g.shadowBlur = 14;
    g.fillStyle = color1;
    g.font = 'bold 54px "Noto Sans JP", "Noto Sans TC", sans-serif';
    g.fillText(line1, w / 2, 68, w - 56);
    g.shadowColor = color2;
    g.shadowBlur = 10;
    g.fillStyle = color2;
    g.font = 'bold 42px "Noto Sans JP", "Noto Sans TC", sans-serif';
    g.fillText(line2, w / 2, 134, w - 56);
    g.shadowBlur = 0;
  });
}

// 路面白色拉長日本高速公路標示貼圖（60 速限 / C1 / 箭頭）
function shutoRoadStencilTex(kind) {
  return cachedTex(`shuto_stencil_${kind}`, 256, 512, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.fillStyle = 'rgba(244,248,255,0.88)';
    if (kind === '60') {
      g.save();
      g.translate(w / 2, h / 2);
      g.scale(0.95, 2.3);
      g.font = '900 176px sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText('60', 0, 8);
      g.restore();
    } else if (kind === 'C1') {
      g.save();
      g.translate(w / 2, h / 2);
      g.scale(0.95, 2.2);
      g.font = '900 172px sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText('C1', 0, 8);
      g.restore();
    } else if (kind === 'arrow') {
      g.beginPath();
      g.moveTo(w * 0.5, 24);
      g.lineTo(w * 0.84, 190);
      g.lineTo(w * 0.62, 190);
      g.lineTo(w * 0.62, 488);
      g.lineTo(w * 0.38, 488);
      g.lineTo(w * 0.38, 190);
      g.lineTo(w * 0.16, 190);
      g.closePath();
      g.fill();
    } else if (kind === 'gore') {
      g.fillStyle = '#ffd230';
      g.fillRect(0, 0, w, h);
      g.fillStyle = '#1d222b';
      for (let y = -h; y < h * 2; y += 96) {
        g.beginPath();
        g.moveTo(0, y);
        g.lineTo(w, y + 48);
        g.lineTo(w, y + 96);
        g.lineTo(0, y + 48);
        g.closePath();
        g.fill();
      }
    }
  });
}

// 首都高金屬吸音遮音壁貼圖（下半混凝土紐澤西護欄 + 波紋吸音板）
function shutoSoundWallTex() {
  return cachedTex('shuto_sound_wall', 256, 256, (g, w, h) => {
    // 混凝土紐澤西護欄基座
    g.fillStyle = '#7e8798';
    g.fillRect(0, h * 0.56, w, h * 0.44);
    // 紅白反光警示帶
    g.save();
    g.beginPath();
    g.rect(0, h * 0.58, w, h * 0.12);
    g.clip();
    g.fillStyle = '#eef2f6';
    g.fillRect(0, h * 0.58, w, h * 0.12);
    g.fillStyle = '#d92d2d';
    for (let x = -32; x < w + 32; x += 48) {
      g.beginPath();
      g.moveTo(x, h * 0.58); g.lineTo(x + 24, h * 0.58);
      g.lineTo(x + 12, h * 0.70); g.lineTo(x - 12, h * 0.70);
      g.closePath(); g.fill();
    }
    g.restore();
    // 波紋鋼質吸音板
    g.fillStyle = '#626c7d';
    g.fillRect(0, 0, w, h * 0.56);
    for (let y = 8; y < h * 0.55; y += 14) {
      g.fillStyle = 'rgba(255,255,255,0.08)';
      g.fillRect(0, y, w, 4);
      g.fillStyle = 'rgba(10,14,22,0.22)';
      g.fillRect(0, y + 6, w, 4);
    }
    // 直立 H 型鋼支柱分隔
    g.fillStyle = '#434b5a';
    g.fillRect(0, 0, 12, h * 0.56);
    g.fillRect(w / 2 - 6, 0, 12, h * 0.56);
  }, { repeat: true });
}

// 隧道口車道號誌燈（綠 ↓）與非常電話燈箱貼圖
function shutoLaneCtrlTex() {
  return cachedTex('shuto_lane_ctrl', 128, 128, (g, w, h) => {
    g.fillStyle = '#11151d';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = '#3c4657';
    g.lineWidth = 8;
    g.strokeRect(4, 4, w - 8, h - 8);
    g.shadowColor = '#2eff7b';
    g.shadowBlur = 16;
    g.fillStyle = '#3dff88';
    g.beginPath();
    g.moveTo(w * 0.5, 102);
    g.lineTo(w * 0.80, 62);
    g.lineTo(w * 0.62, 62);
    g.lineTo(w * 0.62, 24);
    g.lineTo(w * 0.38, 24);
    g.lineTo(w * 0.38, 62);
    g.lineTo(w * 0.20, 62);
    g.closePath();
    g.fill();
  });
}

function shutoClearanceBarTex() {
  return cachedTex('shuto_clearance_bar', 512, 64, (g, w, h) => {
    g.fillStyle = '#f2f5f9';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#d92828';
    for (let x = -64; x < w + 64; x += 48) {
      g.beginPath();
      g.moveTo(x, 0); g.lineTo(x + 24, 0);
      g.lineTo(x + 8, h); g.lineTo(x - 16, h);
      g.closePath(); g.fill();
    }
    g.fillStyle = '#141820';
    g.fillRect(w * 0.35, 8, w * 0.30, h - 16);
    g.fillStyle = '#ffe052';
    g.font = 'bold 34px "Noto Sans JP", sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('高さ制限 4.1m', w / 2, h / 2 + 2);
  });
}

function shutoEmergencyPhoneTex() {
  return cachedTex('shuto_emg_phone', 160, 128, (g, w, h) => {
    g.fillStyle = '#0e7a48';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = '#ffffff';
    g.lineWidth = 6;
    g.strokeRect(5, 5, w - 10, h - 10);
    g.fillStyle = '#ff9824';
    g.fillRect(14, 16, w - 28, 38);
    g.fillStyle = '#101418';
    g.font = 'bold 26px "Noto Sans JP", sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('SOS', w / 2, 36);
    g.fillStyle = '#ffffff';
    g.font = 'bold 30px "Noto Sans JP", sans-serif';
    g.fillText('非常電話', w / 2, 86);
  });
}

// 都市建築直立發光日文霓虹看板
function shutoNeonSignTex(key, chars, bg, fg, border) {
  return cachedTex(`shuto_neon_${key}`, 128, 384, (g, w, h) => {
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    g.strokeStyle = border;
    g.lineWidth = 10;
    g.strokeRect(6, 6, w - 12, h - 12);
    g.fillStyle = fg;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.shadowColor = fg;
    g.shadowBlur = 12;
    const step = (h - 48) / chars.length;
    g.font = `900 ${Math.min(72, Math.floor(step * 0.78))}px "Noto Sans JP", "Hiragino Sans", sans-serif`;
    for (let i = 0; i < chars.length; i++) {
      g.fillText(chars[i], w / 2, 24 + step * (i + 0.52));
    }
    g.shadowBlur = 0;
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
  // 低矮紅白護欄（全程保底）
  for (const sgn of [-1, 1]) {
    const b1 = new THREE.Mesh(wallRange(track, 0, tStartIdx, sgn * barrierLat, 0, 1.05, { uvLen: 6 }), barrierMat);
    const b2 = new THREE.Mesh(wallRange(track, tEndIdx, n, sgn * barrierLat, 0, 1.05, { uvLen: 6 }), barrierMat);
    b1.receiveShadow = true; b2.receiveShadow = true;
    group.add(b1, b2);
  }
  // 首都高經典雙層遮音壁（金屬吸音板 + 上段半透明壓克力／聚碳酸酯隔音板）
  // 刻意保留起點直線左側（東京鐵塔景觀側）與高架觀景大彎為低矮開放護欄，讓東京鐵塔與摩天樓夜景一覽無遺！
  const soundWallMat = new THREE.MeshStandardMaterial({
    map: shutoSoundWallTex(),
    roughness: 0.62,
    metalness: 0.25,
    side: THREE.DoubleSide,
  });
  const glassBarrierMat = new THREE.MeshBasicMaterial({
    color: 0x9ec0f0,
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const glassCapMat = new THREE.MeshStandardMaterial({ color: 0x76839a, metalness: 0.65, roughness: 0.45, side: THREE.DoubleSide });
  const soundRanges = [
    [Math.floor(n * 0.22), tStartIdx, -1],
    [Math.floor(n * 0.24), tStartIdx, 1],
    [Math.floor(n * 0.78), Math.floor(n * 0.96), -1],
    [Math.floor(n * 0.78), Math.floor(n * 0.96), 1],
  ];
  for (const [i0, i1, sgn] of soundRanges) {
    if (i1 <= i0 + 2) continue;
    const lat = sgn * (barrierLat + 0.06);
    group.add(new THREE.Mesh(wallRange(track, i0, i1, lat, 0.0, 1.95, { uvLen: 6 }), soundWallMat));
    group.add(new THREE.Mesh(wallRange(track, i0, i1, lat, 1.95, 2.75, { uvLen: 6 }), glassBarrierMat));
    group.add(new THREE.Mesh(wallRange(track, i0, i1, lat, 2.75, 2.86, { uvLen: 6 }), glassCapMat));
  }

  // 5a. 日本高速公路路面標示貼紙（60 速限、C1、箭頭、黃黑槽化線）
  {
    const st60Mat = new THREE.MeshBasicMaterial({ map: shutoRoadStencilTex('60'), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    const stC1Mat = new THREE.MeshBasicMaterial({ map: shutoRoadStencilTex('C1'), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    const stArrMat = new THREE.MeshBasicMaterial({ map: shutoRoadStencilTex('arrow'), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    const stGeo = new THREE.PlaneGeometry(2.35, 6.2);
    stGeo.rotateX(-Math.PI / 2);
    stGeo.rotateY(Math.PI);
    const dummy = new THREE.Object3D();
    const putStencils = (mat, spots) => {
      const m = new THREE.InstancedMesh(stGeo, mat, spots.length);
      spots.forEach(([u, lat], idx) => {
        const s = u * len;
        const p = track.pointAtS(s, lat);
        const ey = track.heightAtS(s);
        const pitch = -Math.atan(track.gradeAtS(s));
        dummy.position.set(p.x, ey + 0.048, p.z);
        dummy.rotation.order = 'YXZ';
        dummy.rotation.set(pitch, p.heading, 0);
        dummy.updateMatrix();
        m.setMatrixAt(idx, dummy.matrix);
      });
      group.add(m);
    };
    putStencils(st60Mat, [[0.04, -2.0], [0.04, 2.0], [0.26, -2.0], [0.52, 2.0], [0.80, -2.0]]);
    putStencils(stC1Mat, [[0.08, -2.0], [0.08, 2.0], [0.64, -2.0], [0.90, 2.0]]);
    putStencils(stArrMat, [[0.14, -2.0], [0.14, 2.0], [0.35, -2.0], [0.35, 2.0], [0.70, -2.0], [0.70, 2.0], [0.94, -2.0], [0.94, 2.0]]);

    // 隧道口與分歧處黃黑警示槽化線帶
    const goreMat = new THREE.MeshBasicMaterial({ map: shutoRoadStencilTex('gore'), transparent: true, opacity: 0.92, depthWrite: false });
    const goreGeo = new THREE.PlaneGeometry(1.1, 7.5);
    goreGeo.rotateX(-Math.PI / 2);
    const goreSpots = [
      [SHUTO_TUNNEL_START_U - 0.015, -(deckHW - 0.5)],
      [SHUTO_TUNNEL_START_U - 0.015, (deckHW - 0.5)],
      [SHUTO_TUNNEL_END_U + 0.015, -(deckHW - 0.5)],
      [SHUTO_TUNNEL_END_U + 0.015, (deckHW - 0.5)],
    ];
    const gm = new THREE.InstancedMesh(goreGeo, goreMat, goreSpots.length);
    goreSpots.forEach(([u, lat], idx) => {
      const s = u * len;
      const p = track.pointAtS(s, lat);
      const ey = track.heightAtS(s);
      dummy.position.set(p.x, ey + 0.046, p.z);
      dummy.rotation.order = 'YXZ';
      dummy.rotation.set(-Math.atan(track.gradeAtS(s)), p.heading, 0);
      dummy.updateMatrix();
      gm.setMatrixAt(idx, dummy.matrix);
    });
    group.add(gm);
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

    // 隧道內壁非常電話（SOS 緊急電話燈箱）
    {
      const emgTex = shutoEmergencyPhoneTex();
      const emgMat = new THREE.MeshBasicMaterial({ map: emgTex });
      const emgGeo = new THREE.PlaneGeometry(1.0, 0.8);
      const emgSpots = [0.44, 0.50, 0.56];
      for (const u of emgSpots) {
        const s = u * len;
        const ey = track.heightAtS(s);
        for (const side of [-1, 1]) {
          const p = track.pointAtS(s, side * (tunnelHW - 0.08));
          const em = new THREE.Mesh(emgGeo, emgMat);
          em.position.set(p.x, ey + 2.35, p.z);
          em.rotation.y = p.heading + (side > 0 ? -Math.PI / 2 : Math.PI / 2);
          group.add(em);
          const frame = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.7, 0.85), new THREE.MeshBasicMaterial({ color: 0xff9224 }));
          frame.position.set(p.x, ey + 1.0, p.z);
          frame.rotation.y = p.heading;
          group.add(frame);
        }
      }
    }

    // 汐留トンネル 隧道入口與出口寫實混凝土門架（綠底銘牌 + 紅白高さ制限橫桿 + 雙車道綠↓號誌）
    const portalMat = new THREE.MeshStandardMaterial({ map: concWallDiff, normalMap: concWallNor, roughnessMap: concWallArm, color: 0x6c7587, roughness: 0.84 });
    const portalSignTex = shutoGantrySignTex('shiodome_tun', '汐留トンネル', 'Shiodome Tunnel · 速度注意', 'C1');
    const portalSignMat = new THREE.MeshBasicMaterial({ map: portalSignTex });
    const clearBarMat = new THREE.MeshBasicMaterial({ map: shutoClearanceBarTex() });
    const laneCtrlMat = new THREE.MeshBasicMaterial({ map: shutoLaneCtrlTex() });
    for (const [sPortal, faceBack] of [[track.s[tStartIdx], true], [track.s[tEndIdx], false]]) {
      const p = track.pointAtS(sPortal);
      const ey = track.heightAtS(sPortal);
      const pg = new THREE.Group();
      pg.position.set(p.x, ey, p.z);
      pg.rotation.y = p.heading;
      const zOut = faceBack ? -0.78 : 0.78;
      const rotOut = faceBack ? Math.PI : 0;

      // 厚實箱型門楣與兩側翼牆
      const beam = new THREE.Mesh(new THREE.BoxGeometry(tunnelHW * 2 + 2.8, 2.5, 1.5), portalMat);
      beam.position.set(0, TUNNEL_H + 0.75, 0);
      pg.add(beam);
      for (const side of [-1, 1]) {
        const jamb = new THREE.Mesh(new THREE.BoxGeometry(1.3, TUNNEL_H + 2.0, 1.5), portalMat);
        jamb.position.set(side * (tunnelHW + 0.72), (TUNNEL_H + 0.6) / 2, 0);
        pg.add(jamb);
        const warn = new THREE.Mesh(new THREE.BoxGeometry(0.24, 3.0, 1.58), new THREE.MeshBasicMaterial({ color: 0xffa828 }));
        warn.position.set(side * (tunnelHW + 0.04), 1.9, 0);
        pg.add(warn);
      }
      // 汐留トンネル 銘牌
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(8.6, 2.15), portalSignMat);
      sign.position.set(0, TUNNEL_H + 0.95, zOut);
      sign.rotation.y = rotOut;
      pg.add(sign);
      // 紅白限高橫桿
      const clearBar = new THREE.Mesh(new THREE.BoxGeometry(tunnelHW * 1.92, 0.52, 0.16), clearBarMat);
      clearBar.position.set(0, TUNNEL_H - 0.55, zOut * 1.03);
      pg.add(clearBar);
      // 入口雙車道照明綠箭頭號誌燈（↓）
      for (const lx of [-2.25, 2.25]) {
        const lc = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 1.0), laneCtrlMat);
        lc.position.set(lx, TUNNEL_H - 1.42, zOut * 1.04);
        lc.rotation.y = rotOut;
        pg.add(lc);
      }
      // 入口加強鈉燈光帶
      const pLight = new THREE.Mesh(new THREE.BoxGeometry(tunnelHW * 1.9, 0.22, 1.52), new THREE.MeshBasicMaterial({ color: 0xffc864 }));
      pLight.position.set(0, TUNNEL_H - 0.12, 0);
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

  // 9. 首都高 C1 雙弦鋼桁架龍門路標＋LED 道路情報板
  {
    const steelMat = new THREE.MeshStandardMaterial({ color: 0x737f92, normalMap: metalNor, roughnessMap: metalArm, metalness: 0.72, roughness: 0.48 });
    const makeTrussGantry = (u, panelW, panelH, tex, hasFlankLights = false) => {
      const s = u * len;
      const p = track.pointAtS(s);
      const ey = track.heightAtS(s);
      const g = new THREE.Group();
      g.position.set(p.x, ey, p.z);
      g.rotation.y = p.heading;
      const postLat = barrierLat + 0.42;
      const spanW = postLat * 2 + 0.5;
      // 兩側雙管鋼柱
      for (const side of [-1, 1]) {
        for (const dz of [-0.28, 0.28]) {
          const post = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 8.2, 8), steelMat);
          post.position.set(side * postLat, 4.1, dz);
          g.add(post);
        }
        for (let hy = 1.5; hy <= 7.5; hy += 1.5) {
          const tie = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.10, 0.62), steelMat);
          tie.position.set(side * postLat, hy, 0);
          g.add(tie);
        }
      }
      // 開放式上下雙弦鋼桁架橫樑
      const yBot = 6.25, yTop = 7.45;
      for (const y of [yBot, yTop]) {
        for (const dz of [-0.28, 0.28]) {
          const chord = new THREE.Mesh(new THREE.BoxGeometry(spanW, 0.14, 0.14), steelMat);
          chord.position.set(0, y, dz);
          g.add(chord);
        }
      }
      const bays = 8;
      for (let i = 0; i <= bays; i++) {
        const bx = -spanW * 0.5 + (i / bays) * spanW;
        const vert = new THREE.Mesh(new THREE.BoxGeometry(0.09, yTop - yBot, 0.09), steelMat);
        vert.position.set(bx, (yBot + yTop) * 0.5, -0.28);
        g.add(vert);
        const vert2 = vert.clone();
        vert2.position.z = 0.28;
        g.add(vert2);
      }
      const backing = new THREE.Mesh(new THREE.BoxGeometry(panelW + 0.2, panelH + 0.2, 0.16), steelMat);
      backing.position.set(0, 6.85, -0.34);
      g.add(backing);
      const signMat = new THREE.MeshBasicMaterial({ map: tex });
      const front = new THREE.Mesh(new THREE.PlaneGeometry(panelW, panelH), signMat);
      front.position.set(0, 6.85, -0.44);
      front.rotation.y = Math.PI;
      g.add(front);
      const back = new THREE.Mesh(new THREE.PlaneGeometry(panelW, panelH), signMat);
      back.position.set(0, 6.85, -0.24);
      g.add(back);
      if (hasFlankLights) {
        for (const lx of [-panelW * 0.32, panelW * 0.32]) {
          const lampBar = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.10, 0.26), new THREE.MeshBasicMaterial({ color: 0xeaf4ff }));
          lampBar.position.set(lx, 6.85 - panelH * 0.5 - 0.18, -0.62);
          g.add(lampBar);
        }
      }
      group.add(g);
    };

    // 4 面首都高官方綠色大型雙語路標
    makeTrussGantry(0.125, 8.2, 2.35, shutoGantrySignTex('shibakoen', '芝公園・霞が関', 'Shibakoen · Kasumigaseki', 'C1', '↑'), true);
    makeTrussGantry(0.325, 8.2, 2.35, shutoGantrySignTex('pre_shiodome', '汐留トンネル', 'Shiodome Tunnel · 銀座 Ginza', 'C1', '↑'), true);
    makeTrussGantry(0.665, 8.2, 2.35, shutoGantrySignTex('tanimachi', '谷町 JCT・渋谷', 'Tanimachi · Shibuya · 東京タワー', 'C1', '←'), true);
    makeTrussGantry(0.865, 8.2, 2.35, shutoGantrySignTex('hamazaki', '浜崎橋 JCT・芝浦', 'Hamazakibashi · Shibaura', 'C1', '↑'), true);

    // 3 面 LED 道路情報板（暖橘／警戒紅／順暢綠點陣文字）
    makeTrussGantry(0.195, 6.6, 1.95, shutoLedBoardTex('curve', 'この先 急カーブ 注意', '速度落せ / SHARP CURVE', '#ff9f26', '#ff4d36'), false);
    makeTrussGantry(0.352, 6.6, 1.95, shutoLedBoardTex('tun_led', '汐留トンネル 速度注意', '前照灯 点灯確認', '#ffb838', '#ffe49e'), false);
    makeTrussGantry(0.725, 6.6, 1.95, shutoLedBoardTex('smooth', 'C1 内回り 順調', '芝公園 → 浜崎橋 渋滞なし', '#45ff8e', '#c4ffda'), false);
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
      // 急彎外側琥珀色閃爍風格警示燈（警戒灯）
      const bkGeo = new THREE.SphereGeometry(0.18, 6, 5);
      const bkMat = new THREE.MeshBasicMaterial({ color: 0xff9e1a });
      const bkMesh = new THREE.InstancedMesh(bkGeo, bkMat, chevrons.length);
      chevrons.forEach((ch, idx) => {
        const s = track.s[ch.i];
        const lat = (inTunnelIdx(ch.i) ? tunnelHW - 0.18 : barrierLat - 0.08) * ch.side;
        const p = track.pointAtS(s, lat);
        const ey = track.heightAtS(s);
        dummy.position.set(p.x, ey + 2.45, p.z);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        bkMesh.setMatrixAt(idx, dummy.matrix);
      });
      group.add(bkMesh);
    }
  }

  // 11. 鄰近東京高樓群（嚴格讓出起點直線→東京鐵塔的壯闊視廊＋屋頂機械室與紅色航空障害燈＋日文直立霓虹看板）
  {
    const rnd = seededRandom(202612);
    const bldgGeo = new THREE.BoxGeometry(1, 1, 1);
    const bldgTex = shutoBuildingTex();
    const bldgMat = new THREE.MeshStandardMaterial({
      map: bldgTex,
      emissiveMap: bldgTex,
      emissive: 0xffeedd,
      emissiveIntensity: 0.80,
      roughness: 0.42,
      metalness: 0.36,
    });
    const list = [];
    for (let tries = 0; tries < 1200 && list.length < 56; tries++) {
      const x = (rnd() - 0.5) * 440;
      const z = (rnd() - 0.5) * 380;
      const nr = track.nearest(x, z);
      if (nr.dist < 27) continue;
      // 清除起跑直線往東京鐵塔 (242, -126) 的正視廊，絕不擋住鐵塔弧形塔腳、主展望台與尖塔！
      if (x > -20 && z < -62 && z > -165) continue;
      // 東京鐵塔基座芝公園緩衝區
      if (Math.hypot(x - 268, z - (-134)) < 62) continue;
      list.push({
        x, z,
        w: 16 + rnd() * 22,
        d: 16 + rnd() * 22,
        h: 24 + rnd() * 58,
        rot: Math.floor(rnd() * 4) * (Math.PI / 2) + (rnd() - 0.5) * 0.08,
      });
    }
    const bldgs = new THREE.InstancedMesh(bldgGeo, bldgMat, list.length);
    const capGeo = new THREE.BoxGeometry(0.55, 4.2, 0.55);
    const capMat = new THREE.MeshBasicMaterial({ color: 0x202634 });
    const caps = new THREE.InstancedMesh(capGeo, capMat, list.length);
    const avGeo = new THREE.SphereGeometry(0.65, 6, 5);
    const avMat = new THREE.MeshBasicMaterial({ color: 0xff2828, fog: false });
    const avLights = new THREE.InstancedMesh(avGeo, avMat, list.length);
    const dummy = new THREE.Object3D();
    list.forEach((b, i) => {
      dummy.position.set(b.x, GROUND_Y + b.h / 2, b.z);
      dummy.rotation.set(0, b.rot, 0);
      dummy.scale.set(b.w, b.h, b.d);
      dummy.updateMatrix();
      bldgs.setMatrixAt(i, dummy.matrix);

      dummy.position.set(b.x, GROUND_Y + b.h + 2.0, b.z);
      dummy.scale.set(b.w, 1, b.d);
      dummy.updateMatrix();
      caps.setMatrixAt(i, dummy.matrix);

      dummy.position.set(b.x, GROUND_Y + b.h + 4.8, b.z);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      avLights.setMatrixAt(i, dummy.matrix);
    });
    group.add(bldgs, caps, avLights);

    // 挑選靠近起點直線與外彎兩側的建築懸掛高品味日文直立霓虹看板
    const neonDefs = [
      { key: 'ginza', chars: '銀座', bg: '#0c1b36', fg: '#ffe07d', bd: '#ffd04f' },
      { key: 'shinbashi', chars: '新橋', bg: '#2c0f1e', fg: '#ff96c2', bd: '#ff4f98' },
      { key: 'shiodome', chars: '汐留', bg: '#0a2426', fg: '#78f5ff', bd: '#24d9f0' },
      { key: 'tokyo', chars: '東京', bg: '#2a1608', fg: '#ffb357', bd: '#ff7a22' },
    ];
    let nIdx = 0;
    for (const b of list) {
      if (nIdx >= 10) break;
      const dTrack = track.nearest(b.x, b.z).dist;
      if (dTrack > 52 || b.h < 30) continue;
      const nd = neonDefs[nIdx % neonDefs.length];
      const tex = shutoNeonSignTex(nd.key, nd.chars, nd.bg, nd.fg, nd.bd);
      const sign = new THREE.Mesh(
        new THREE.PlaneGeometry(3.8, 12.5),
        new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide })
      );
      const tp = track.pointAtS(track.nearest(b.x, b.z).s);
      const dx = tp.x - b.x, dz = tp.z - b.z;
      const dl = Math.hypot(dx, dz) || 1;
      sign.position.set(b.x + (dx / dl) * (b.w * 0.56), GROUND_Y + b.h * 0.56, b.z + (dz / dl) * (b.d * 0.56));
      sign.lookAt(tp.x, sign.position.y, tp.z);
      group.add(sign);
      nIdx++;
    }
  }

  // 12. 遠景東京夜景摩天樓群（純背景平面貼圖卡，不畫平面假鐵塔）＋ 忠實比例 3D 鋼骨東京鐵塔！
  {
    const cardCount = 12;
    const radius = 325;
    const cardW = 198;
    const cardH = 148;
    for (let i = 0; i < cardCount; i++) {
      const a = (i / cardCount) * Math.PI * 2;
      const tex = shutoSkylineCardTex(i % 4, false);
      const card = new THREE.Mesh(
        new THREE.PlaneGeometry(cardW, cardH),
        new THREE.MeshBasicMaterial({ map: tex, transparent: true, fog: false, depthWrite: false, side: THREE.DoubleSide })
      );
      card.position.set(Math.cos(a) * radius, GROUND_Y + cardH * 0.44, Math.sin(a) * radius);
      card.lookAt(0, GROUND_Y + cardH * 0.44, 0);
      group.add(card);
    }

    // 忠實比例 3D 開放式鋼骨東京鐵塔（主直線左前方天際線壯闊構圖）
    const tokyoTower = buildTokyoTower(group, { x: 268, y: GROUND_Y, z: -134, totalH: 138, rotY: 0.24 });
    // 微脈動紅色航空障害燈
    group.userData.tokyoTower = tokyoTower;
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
