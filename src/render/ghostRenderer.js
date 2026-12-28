// 3D 全息半透明幽靈車渲染器（PB 冰青 / WR 尊榮金）
// 純渲染層：零物理碰撞、零陰影投射、獨立材質與完整資源釋放。
import * as THREE from 'three';
import { buildChair, disposeObject } from './chairModel.js';
import { newPushVis, updatePushVis } from './pushVisual.js';
import { newSillyState, applySillyMotion } from './sillyMotion.js';
import { legPoseFor } from './footPose.js';
import { sampleGhostAtTime, formatGhostTimeShort } from '../sim/ghost.js';
import { DEFAULT_CUSTOM, sanitizeCustom } from '../sim/chairs.js';

const GHOST_STYLE = {
  pb: {
    color: 0x5ceeff,
    emissive: 0x1698c4,
    emissiveIntensity: 0.72,
    baseOpacity: 0.50,
    hex: '#5ceeff',
    border: 'rgba(92, 238, 255, 0.88)',
    ringColor: 0x5ceeff,
    jetColor: 0x8cf4ff,
    tagPrefix: '個人最佳',
  },
  wr: {
    color: 0xffd266,
    emissive: 0xc97a10,
    emissiveIntensity: 0.75,
    baseOpacity: 0.54,
    hex: '#ffd266',
    border: 'rgba(255, 210, 102, 0.92)',
    ringColor: 0xffd266,
    jetColor: 0xffe296,
    tagPrefix: '全服紀錄',
  },
};

const FADE_START_DIST = 3.2; // 玩家距幽靈 < 3.2m 時開始淡出
const FADE_MIN_OPACITY = 0.14;
const TAG_HIDE_DIST = 1.6;
const TAG_FULL_DIST = 3.0;
const NITRO_LEAN_ANGLE = 0.24;

function clamp01(v) {
  return v < 0 ? 0 : (v > 1 ? 1 : v);
}

function makeGroundHaloTexture(hex) {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const g = c.getContext('2d');
  const cx = size / 2;
  const grad = g.createRadialGradient(cx, cx, size * 0.08, cx, cx, size * 0.5);
  grad.addColorStop(0.0, 'rgba(255,255,255,0.28)');
  grad.addColorStop(0.55, 'rgba(255,255,255,0.12)');
  grad.addColorStop(0.76, 'rgba(255,255,255,0.68)');
  grad.addColorStop(0.84, 'rgba(255,255,255,0.18)');
  grad.addColorStop(1.0, 'rgba(255,255,255,0.0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  g.globalCompositeOperation = 'source-in';
  g.fillStyle = hex;
  g.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function makeGhostNameplate({ kind, merged, name, timeMs }) {
  const style = GHOST_STYLE[kind] || GHOST_STYLE.pb;
  const prefix = merged ? '全服／個人' : style.tagPrefix;
  const tText = formatGhostTimeShort(timeMs);
  const label = kind === 'wr' || merged ? `${prefix} ${name || ''} ${tText}`.replace(/\s+/g, ' ').trim() : `${prefix} ${tText}`;

  const cv = document.createElement('canvas');
  const w = 440, h = 72;
  cv.width = w; cv.height = h;
  const g = cv.getContext('2d');
  g.font = '800 28px "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", system-ui, sans-serif';
  const textW = Math.min(w - 56, g.measureText(label).width);
  const pillW = Math.max(120, textW + 46);
  const pillH = 44;
  const px = (w - pillW) / 2;
  const py = (h - pillH) / 2;

  g.fillStyle = 'rgba(7, 10, 16, 0.78)';
  g.beginPath();
  g.roundRect(px, py, pillW, pillH, 6);
  g.fill();
  g.strokeStyle = style.border;
  g.lineWidth = 2.5;
  g.stroke();

  // 左側色條（合併 WR/PB 時上半金、下半冰青）
  if (merged) {
    g.fillStyle = GHOST_STYLE.wr.hex;
    g.fillRect(px + 2, py + 4, 5, pillH / 2 - 4);
    g.fillStyle = GHOST_STYLE.pb.hex;
    g.fillRect(px + 2, py + pillH / 2, 5, pillH / 2 - 4);
  } else {
    g.fillStyle = style.hex;
    g.fillRect(px + 2, py + 4, 5, pillH - 8);
  }

  g.fillStyle = style.hex;
  g.textBaseline = 'middle';
  g.textAlign = 'left';
  g.fillText(label, px + 18, py + pillH / 2 + 1, pillW - 30);

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    opacity: 1,
    depthTest: false,
    depthWrite: false,
  });
  const sp = new THREE.Sprite(mat);
  sp.scale.set(2.60, 0.43, 1);
  sp.renderOrder = 22;
  sp.userData.tex = tex;
  return sp;
}

class GhostVisual {
  constructor(scene, entry) {
    this.scene = scene;
    this.kind = entry.kind === 'wr' ? 'wr' : 'pb';
    this.merged = !!entry.merged;
    this.ghost = entry.ghost;
    this.style = GHOST_STYLE[this.kind];

    const custom = sanitizeCustom({
      ...DEFAULT_CUSTOM,
      chairType: this.ghost.chairType || 'office',
      riderIndex: this.ghost.riderIndex ?? 0,
      backrestFront: this.ghost.backrestFront !== false,
    });

    this.model = buildChair(custom, { riderVariant: custom.riderIndex });

    // 專用半透明全息材質（絕不共用／污染 live racer 材質）
    this.holoMat = new THREE.MeshStandardMaterial({
      color: this.style.color,
      emissive: this.style.emissive,
      emissiveIntensity: this.style.emissiveIntensity,
      roughness: 0.34,
      metalness: 0.2,
      transparent: true,
      opacity: this.style.baseOpacity,
      depthWrite: false,
    });

    // 替換所有子網格材質並關閉陰影，確保不干擾場景陰影貼圖與既有材質
    this.model.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = false;
        o.receiveShadow = false;
        o.material = this.holoMat;
        o.renderOrder = 8;
      }
    });
    this.scene.add(this.model);

    // 地面全息光環（高速與夜間首都高都能一眼看清幽靈位置）
    this.haloTex = makeGroundHaloTexture(this.style.hex);
    this.haloMat = new THREE.MeshBasicMaterial({
      map: this.haloTex,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.haloGeo = new THREE.PlaneGeometry(1.75, 1.75);
    this.halo = new THREE.Mesh(this.haloGeo, this.haloMat);
    this.halo.rotation.x = -Math.PI / 2;
    this.halo.position.y = 0.025;
    this.halo.renderOrder = 6;
    this.scene.add(this.halo);

    // 氮氣噴射光錐（僅在 nitro === 1 時顯示）
    this.jetGeo = new THREE.ConeGeometry(0.11, 0.78, 8, 1, true);
    this.jetGeo.rotateX(-Math.PI / 2);
    this.jetMat = new THREE.MeshBasicMaterial({
      color: this.style.jetColor,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.jetL = new THREE.Mesh(this.jetGeo, this.jetMat);
    this.jetR = new THREE.Mesh(this.jetGeo, this.jetMat);
    this.jetL.visible = false;
    this.jetR.visible = false;
    this.jetL.renderOrder = 9;
    this.jetR.renderOrder = 9;
    this.scene.add(this.jetL, this.jetR);

    // 浮動標牌
    this.nameplate = makeGhostNameplate({
      kind: this.kind,
      merged: this.merged,
      name: this.ghost.name,
      timeMs: this.ghost.timeMs,
    });
    this.scene.add(this.nameplate);

    // 動畫狀態
    this.pushVis = newPushVis();
    this.legShown = null;
    this.nitroLean = 0;
    this.wheelSpin = 0;
    this.elevHint = -1;
    this.prevLegBits = -1;
    this.lastSample = null;
    this.visible = true;
    this.curX = 0;
    this.curY = 0;
    this.curZ = 0;
    this.curYaw = 0;
  }

  update({ tMs, dt, time, track, playerPos, show }) {
    if (!show) {
      this._setVisible(false);
      return null;
    }
    const s = sampleGhostAtTime(this.ghost, Math.max(0, tMs));
    if (!s) {
      this._setVisible(false);
      return null;
    }
    this.lastSample = s;
    this._setVisible(true);

    const x = s.x;
    const z = s.z;
    const h = s.yaw;
    let gy = s.y || 0;
    let slopePitch = 0;
    if (track && track.hasElevation) {
      const nr = track.nearest(x, z, this.elevHint);
      this.elevHint = nr.index;
      // 與即時賽道高度貼合（避免任何量化落差或浮空）
      gy = track.heightAtS(nr.s);
      const tp = track.pointAtS(nr.s);
      const along = Math.sin(h) * tp.tx + Math.cos(h) * tp.tz;
      slopePitch = Math.atan(track.gradeAtS(nr.s) * along);
    }

    this.curX = x;
    this.curY = gy;
    this.curZ = z;
    this.curYaw = h;

    const m = this.model;
    const ud = m.userData;
    const backFront = ud.backrestFront !== false;
    const baseYaw = backFront ? h + Math.PI : h;

    m.position.set(x, gy, z);
    m.rotation.order = 'YXZ';
    m.rotation.y = baseYaw;
    m.rotation.x = backFront ? -slopePitch : slopePitch;

    const speed = Math.hypot(s.vx, s.vz);
    const swayK = ud.swayFactor ?? 1;
    if (ud.sway) {
      // 幽靈紀錄沒有飄移旗標：只在側傾持續偏大時才顯示側傾，一般踩踏不晃
      this.ghostLean = (this.ghostLean || 0) + ((s.drift || 0) - (this.ghostLean || 0)) * (1 - Math.exp(-Math.max(dt, 0) * 4));
      this.ghostDrift = Math.min(1, Math.max(0, (Math.abs(this.ghostLean) - 0.1) / 0.08));
      ud.sway.rotation.z = -this.ghostLean * swayK * this.ghostDrift;
      ud.sway.rotation.x = 0;
    }
    if (ud.swivel) ud.swivel.rotation.y = 0;

    // 還原踩地／滑行腿部動作（偵測 bitmask 中的左右腳奇偶翻轉）
    const bits = s.leg | 0;
    let simPushL = -1;
    let simPushR = -1;
    if (this.prevLegBits >= 0) {
      const lParChanged = (bits & 4) !== (this.prevLegBits & 4);
      const rParChanged = (bits & 8) !== (this.prevLegBits & 8);
      const lTurnedOn = (bits & 1) && !(this.prevLegBits & 1);
      const rTurnedOn = (bits & 2) && !(this.prevLegBits & 2);
      if (lParChanged || lTurnedOn) simPushL = 0.005;
      if (rParChanged || rTurnedOn) simPushR = 0.005;
    } else {
      if (bits & 1) simPushL = 0.005;
      if (bits & 2) simPushR = 0.005;
    }
    this.prevLegBits = bits;
    const braking = (bits & 16) ? 1 : 0;

    const fakeRacer = {
      vx: s.vx,
      vz: s.vz,
      pushL: simPushL,
      pushR: simPushR,
      input: { brake: braking },
    };
    updatePushVis(this.pushVis, fakeRacer, dt);

    if (ud.rider) {
      const upper = ud.rider.userData.upper;
      if (upper) {
        upper.rotation.z = 0;
        upper.rotation.x = 0;
      }
      const np = ud.rider.userData.nitroPivot || upper;
      const wantNitro = s.nitro ? 1 : 0;
      this.nitroLean += (wantNitro - this.nitroLean) * (1 - Math.exp(-Math.max(dt, 0) * (wantNitro ? 10 : 5)));
      if (np) np.rotation.x = -NITRO_LEAN_ANGLE * this.nitroLean;

      // 誇張卡通反應（與正式選手共用同一套視覺動作；幽靈紀錄沒有撞擊欄位，改用瞬間掉速推測）
      if (!this.silly) this.silly = newSillyState();
      applySillyMotion(m, this.silly, {
        nitro: s.nitro ? 1 : 0,
        driftAmount: this.ghostDrift || 0,
        lean: this.ghostLean || 0,
        speed,
        backFront,
        time,
        seed: 0.9,
        detectImpactBySpeed: true,
      }, dt);
      if (ud.rider.userData.setLegPose) {
        const targetPose = legPoseFor(fakeRacer, this.pushVis);
        if (!this.legShown || dt <= 0) {
          this.legShown = { ...targetPose };
        } else {
          const k = 1 - Math.exp(-Math.max(dt, 0) * 18);
          const keys = new Set([...Object.keys(this.legShown), ...Object.keys(targetPose)]);
          for (const key of keys) {
            const tv = targetPose[key] || 0;
            const cv = this.legShown[key] || 0;
            const nv = cv + (tv - cv) * k;
            if (Math.abs(nv) < 0.004 && tv === 0) delete this.legShown[key];
            else this.legShown[key] = nv;
          }
        }
        ud.rider.userData.setLegPose(this.legShown);
      }
      if (ud.rider.userData.keepFeetAboveFloor) {
        ud.rider.userData.keepFeetAboveFloor(gy);
      }
    }

    // 滾輪旋轉與轉向
    this.wheelSpin += speed * Math.max(0, dt) * 24;
    const moveDir = speed > 0.5 ? Math.atan2(s.vx, s.vz) : h;
    if (ud.casters) {
      for (const c of ud.casters) {
        if (c.userData?.fork) {
          c.userData.fork.rotation.y = moveDir - m.rotation.y;
          c.userData.fork.children.forEach((ch) => {
            if (ch.geometry && ch.geometry.type === 'CylinderGeometry' && ch.rotation.z !== 0) {
              ch.rotation.x = this.wheelSpin;
            }
          });
        }
      }
    }

    // 地面全息光環
    this.halo.position.set(x, gy + 0.025, z);
    this.halo.rotation.order = 'YXZ';
    this.halo.rotation.z = -h;
    this.halo.rotation.x = -Math.PI / 2 + slopePitch;

    // 距離淡出（< 3.2m 時降低透明度與標牌，絕不遮擋玩家視線）
    let alphaScale = 1;
    let tagAlpha = 1;
    if (playerPos) {
      const dist = Math.hypot(x - playerPos.x, z - playerPos.z);
      if (dist < FADE_START_DIST) {
        const k = clamp01(dist / FADE_START_DIST);
        alphaScale = (FADE_MIN_OPACITY / this.style.baseOpacity) + (1 - FADE_MIN_OPACITY / this.style.baseOpacity) * k;
      }
      tagAlpha = clamp01((dist - TAG_HIDE_DIST) / Math.max(0.01, TAG_FULL_DIST - TAG_HIDE_DIST));
    }
    const pulse = 0.94 + 0.06 * Math.sin(time * 4.2 + (this.kind === 'wr' ? 1.5 : 0));
    this.holoMat.opacity = this.style.baseOpacity * alphaScale * pulse;
    this.haloMat.opacity = 0.68 * alphaScale * pulse;

    // 氮氣噴射光錐
    const showJet = !!s.nitro && !s.done;
    this.jetL.visible = showJet;
    this.jetR.visible = showJet;
    if (showJet) {
      const fx = Math.sin(h), fz = Math.cos(h);
      const rx = Math.cos(h), rz = -Math.sin(h);
      const lenPulse = 0.85 + 0.25 * Math.sin(time * 38);
      this.jetL.position.set(x - fx * 0.56 - rx * 0.16, gy + 0.44, z - fz * 0.56 - rz * 0.16);
      this.jetR.position.set(x - fx * 0.56 + rx * 0.16, gy + 0.44, z - fz * 0.56 + rz * 0.16);
      this.jetL.rotation.set(0, h, 0);
      this.jetR.rotation.set(0, h, 0);
      this.jetL.scale.set(1, 1, lenPulse);
      this.jetR.scale.set(1, 1, lenPulse);
      this.jetMat.opacity = 0.52 * alphaScale;
    }

    // 浮動標牌
    this.nameplate.position.set(x, gy + 1.94, z);
    this.nameplate.material.opacity = tagAlpha;
    this.nameplate.visible = tagAlpha > 0.02;

    return { kind: this.kind, merged: this.merged, x, z, prog: s.prog, done: s.done };
  }

  _setVisible(v) {
    if (this.visible === v) return;
    this.visible = v;
    this.model.visible = v;
    this.halo.visible = v;
    this.nameplate.visible = v;
    if (!v) {
      this.jetL.visible = false;
      this.jetR.visible = false;
    }
  }

  resetAnim() {
    this.pushVis = newPushVis();
    this.legShown = null;
    this.prevLegBits = -1;
    this.nitroLean = 0;
    this.wheelSpin = 0;
  }

  dispose() {
    this.scene.remove(this.model);
    disposeObject(this.model);
    this.holoMat.dispose();

    this.scene.remove(this.halo);
    this.haloGeo.dispose();
    this.haloMat.dispose();
    this.haloTex.dispose();

    this.scene.remove(this.jetL, this.jetR);
    this.jetGeo.dispose();
    this.jetMat.dispose();

    this.scene.remove(this.nameplate);
    if (this.nameplate.userData.tex) this.nameplate.userData.tex.dispose();
    this.nameplate.material.dispose();
  }
}

export class GhostRenderer {
  constructor(scene) {
    this.scene = scene;
    this.visuals = [];
    this.lastPositions = [];
  }

  setGhosts(entries = []) {
    const keyOf = (entry) => {
      const g = entry && entry.ghost;
      if (!g) return '';
      return `${entry.kind}|${entry.merged ? 1 : 0}|${g.course}|${g.timeMs}|${g.savedAt}|${g.name}|${g.riderIndex}|${g.chairType}`;
    };
    const nextKeys = new Set();
    const byKey = new Map();
    for (const v of this.visuals) {
      byKey.set(v._cacheKey || '', v);
    }
    const nextVisuals = [];
    for (const entry of entries) {
      if (!entry || !entry.ghost) continue;
      const k = keyOf(entry);
      if (nextKeys.has(k)) continue;
      nextKeys.add(k);
      const reuse = byKey.get(k);
      if (reuse) {
        byKey.delete(k);
        nextVisuals.push(reuse);
      } else {
        const nv = new GhostVisual(this.scene, entry);
        nv._cacheKey = k;
        nextVisuals.push(nv);
      }
    }
    // 只釋放真正被移除或更換的舊幽靈（避免多餘的 dispose 與著色器重編）
    for (const stale of byKey.values()) stale.dispose();
    this.visuals = nextVisuals;
    this.lastPositions = [];
  }

  resetAnim() {
    for (const v of this.visuals) v.resetAnim();
  }

  update({ tMs, dt, time, track, playerPos, show }) {
    this.lastPositions = [];
    for (const v of this.visuals) {
      const pos = v.update({ tMs, dt, time, track, playerPos, show });
      if (pos) this.lastPositions.push(pos);
    }
    return this.lastPositions;
  }

  clear() {
    for (const v of this.visuals) v.dispose();
    this.visuals = [];
    this.lastPositions = [];
  }
}
