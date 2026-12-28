// 誇張卡通反應（純視覺，不影響模擬、物理與操作）。
// 大動作一律讓「整張椅子＋騎士」當成一個整體：傾斜、搖晃、彈跳、壓扁／拉長都套在 lean 群組
// （包含椅腳與輪子），並以地面接觸點為支點，所以椅子不會在氣壓棒處折斷。
//   1. 撞牆／撞車：整張椅子往前一頓、壓扁、左右搖晃，並短暫原地轉一下再很快回到原本朝向。
//   2. 氮氣：整張椅子往後仰並發抖，騎士留在座位上（原本的氮氣後仰縮小，避免穿過椅背）。
//   3. 飄移／急彎：整張椅子翹起一側輪子往彎外側傾。
//   4. 巡航：踩地時整張椅子輕輕彈跳。
// 騎士本身只保留很小的附加動作，而且只繞臀部（nitroPivot，椅面高度）旋轉，不會離開椅面或穿過椅背。
// 既有的上半部側傾（sway，只轉椅面以上）會被搬到整張椅子上，椅面與椅腳保持一直線。

import * as THREE from 'three';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export const SILLY = {
  impactDur: 0.9,       // 撞擊反應總長（秒）
  impactPitch: 0.36,    // 撞擊時整張椅子往前頓的角度（弧度）
  squash: 0.26,          // 撞擊壓扁量
  impactRoll: 0.26,      // 撞擊後左右搖晃
  impactSpin: 0.62,     // 撞擊後整張椅子短暫轉一下（弧度，約 24 度）
  nitroPitch: 0.30,     // 氮氣時整張椅子往後仰（弧度，約 14 度）
  nitroRiderKeep: 0.3,  // 氮氣時保留多少原本的騎士後仰（其餘改由整張椅子後仰）
  nitroStretch: 0.05,   // 氮氣時沿行進方向拉長
  driftRoll: 0.30,      // 飄移時整張椅子額外側傾（弧度）
  driftRider: 0.06,     // 飄移時騎士繞臀部往外傾一點點
  maxRoll: 0.5,        // 整張椅子側傾上限（約 24 度）
  maxPitch: 0.48,       // 整張椅子前後傾上限（約 21 度）
  cruiseBounce: 0.09,   // 巡航踩地彈跳高度（公尺）
};

export function newSillyState() {
  return {
    inited: false,
    prevHit: 0, prevCol: 0, prevSpeed: 0,
    impactT: 99, impactK: 0, impactSide: 1,
    nitro: 0, drift: 0, cruise: 0, driftTilt: 0,
  };
}

// 撞擊包絡：0 → 1（約 0.07 秒）→ 帶一點回彈的衰減
function impactEnv(t) {
  if (t >= SILLY.impactDur) return 0;
  const fade = clamp((SILLY.impactDur - t) / 0.15, 0, 1);
  return fade * Math.exp(-t * 3.0) * Math.cos(t * 9.0);
}

const _p = new THREE.Vector3();

// 輪子接地面的接觸點（lean 群組座標）
function contacts(ud) {
  if (ud.sillyContacts) return ud.sillyContacts;
  const pts = [];
  for (const c of ud.casters || []) pts.push(new THREE.Vector3(c.position.x, 0, c.position.z));
  if (!pts.length) {
    for (const x of [-0.3, 0.3]) for (const z of [-0.3, 0.3]) pts.push(new THREE.Vector3(x, 0, z));
  }
  ud.sillyContacts = pts;
  return pts;
}

/**
 * 更新一位選手的誇張動作狀態並套用到模型。
 * model：buildChair 的根群組
 * s：{ hitWall, collisionImpulse, nitro(0/1), driftAmount(0..1), lean(已含 wobble，帶正負號),
 *      speed, push(0..1 踩地起伏), backFront, time, seed, detectImpactBySpeed }
 */
export function applySillyMotion(model, st, s, dt) {
  const ud = model.userData;
  if (!ud || !ud.sway || !ud.lean) return;
  dt = Math.max(0, Math.min(dt || 0, 0.1));
  const hit = s.hitWall || 0, col = s.collisionImpulse || 0;
  if (!st.inited) {
    st.inited = true;
    st.prevHit = hit; st.prevCol = col; st.prevSpeed = s.speed || 0;
  }
  // 新撞擊：hitWall／collisionImpulse 比上一幀大（它們之後以 exp(-6t) 衰減）
  let impulse = 0;
  if (hit > st.prevHit + 0.05 && hit > 1.5) impulse = Math.max(impulse, hit);
  if (col > st.prevCol + 0.05 && col > 1.2) impulse = Math.max(impulse, col);
  if (s.detectImpactBySpeed) {
    // 幽靈紀錄沒有撞擊欄位：用瞬間大幅掉速推測
    const drop = st.prevSpeed - (s.speed || 0);
    if (drop > 2.2 && dt > 0 && drop / Math.max(dt, 1 / 120) > 25) impulse = Math.max(impulse, drop * 1.2);
  }
  st.prevHit = hit; st.prevCol = col; st.prevSpeed = s.speed || 0;
  const lean = s.lean || 0;
  if (impulse > 0) {
    const k = clamp(impulse / 5, 0.35, 1);
    if (st.impactT >= SILLY.impactDur || k >= st.impactK * 0.8) {
      st.impactT = 0;
      st.impactK = k;
      st.impactSide = lean >= 0 ? 1 : -1;
    }
  } else {
    st.impactT += dt;
  }

  // 平滑的氮氣、飄移、巡航量
  const kFast = 1 - Math.exp(-dt * 10);
  const kSlow = 1 - Math.exp(-dt * 5);
  st.nitro += ((s.nitro ? 1 : 0) - st.nitro) * (s.nitro ? kFast : kSlow);
  if (st.nitro < 0.002) st.nitro = 0;
  const driftWant = clamp(s.driftAmount || 0, 0, 1);
  st.drift += (driftWant - st.drift) * (1 - Math.exp(-dt * 7));
  const speed = s.speed || 0;
  const cruiseWant = clamp((speed - 1.5) / 8, 0, 1);
  st.cruise += (cruiseWant - st.cruise) * (1 - Math.exp(-dt * 4));

  const time = s.time || 0;
  const seed = s.seed || 0;
  const travel = s.backFront ? -1 : 1; // 模型座標中行進方向的 Z 正負
  const sway = ud.sway;
  const grp = ud.lean;

  const imp = impactEnv(st.impactT) * st.impactK;
  const tImp = st.impactT;
  const nitro = st.nitro;
  const drift = st.drift;
  const cruise = st.cruise;
  const push = clamp(s.push || 0, 0, 1);
  // 飄移側傾方向只看不含晃動的側傾，並平滑通過 0，避免左右瞬間翻面
  const steerLean = s.baseLean !== undefined ? s.baseLean : lean;
  const tiltWant = -clamp(steerLean / 0.1, -1, 1) * drift; // 既有側傾寫法 rotation.z = -lean * k，沿用同方向
  st.driftTilt += (tiltWant - st.driftTilt) * (1 - Math.exp(-dt * 6));
  const tilt = st.driftTilt;

  // ---- 整張椅子（含輪子與騎士）----
  // 側傾：把既有的上半部側傾搬過來，飄移時再加大，撞擊後左右搖晃，氮氣時輕微發抖
  let roll = sway.rotation.z;
  // 飄移時的彈簧晃動原本只動椅面，搬到整張椅子後會顯得亂晃，飄移中大幅減弱
  if (s.wobbleRoll) roll -= s.wobbleRoll * 0.8 * drift;
  roll += SILLY.driftRoll * tilt;
  roll += st.impactSide * SILLY.impactRoll * imp * Math.cos(tImp * 15);
  roll += nitro * Math.sin(time * 43 + seed) * 0.018;
  roll = clamp(roll, -SILLY.maxRoll, SILLY.maxRoll);

  // 前後：撞擊往行進方向頓一下，氮氣往後仰並發抖
  let pitch = sway.rotation.x;
  pitch += travel * SILLY.impactPitch * imp;
  pitch += -travel * SILLY.nitroPitch * nitro + nitro * Math.sin(time * 51 + seed) * 0.022;
  pitch = clamp(pitch, -SILLY.maxPitch, SILLY.maxPitch);

  // 撞擊後整張椅子（含騎士）短暫轉一下，很快回到原本朝向
  let spin = 0;
  if (tImp < SILLY.impactDur) {
    spin = st.impactSide * SILLY.impactSpin * st.impactK * Math.sin(tImp * 7.5) * Math.exp(-tImp * 3.6);
  }

  // 彈跳：巡航時隨踩地輕輕彈起，氮氣時上下抖
  const hop = cruise * (1 - 0.7 * drift) * push * SILLY.cruiseBounce * (0.55 + 0.45 * Math.sin(time * 12 + seed))
    + nitro * 0.012 * (0.5 + 0.5 * Math.sin(time * 47 + seed));

  // 壓扁／拉長：撞擊壓扁變寬，回彈時稍微拉高，氮氣沿前後拉長
  const sq = SILLY.squash * imp;
  const str = SILLY.nitroStretch * nitro;
  grp.rotation.order = 'YXZ';
  grp.rotation.set(pitch, spin, roll);
  grp.scale.set(1 + sq * 0.55 - str * 0.3, 1 - sq, 1 + sq * 0.55 + str);
  grp.position.set(0, hop, 0);

  // 以貼地的輪子為支點：讓最低點留在地面（加上彈跳高度），另一側輪子翹起。
  // 水平位移用各輪子的加權平均，換支點時不會突然跳位
  grp.updateMatrix();
  const pts = contacts(ud);
  let lowY = Infinity;
  for (const c of pts) {
    _p.copy(c).applyMatrix4(grp.matrix);
    if (_p.y < lowY) lowY = _p.y;
  }
  let wSum = 0, dx = 0, dz = 0;
  for (const c of pts) {
    _p.copy(c).applyMatrix4(grp.matrix);
    const w = Math.exp(-(_p.y - lowY) / 0.04);
    wSum += w; dx += w * (c.x - _p.x); dz += w * (c.z - _p.z);
  }
  if (wSum > 0) {
    grp.position.x += dx / wSum;
    grp.position.z += dz / wSum;
    grp.position.y += hop - lowY;
  }

  // 椅面以上不再相對椅腳傾斜，避免看起來像從氣壓棒折斷
  sway.rotation.x = 0;
  sway.rotation.z = 0;
  sway.scale.set(1, 1, 1);
  if (ud.swayBaseY !== undefined) sway.position.y = ud.swayBaseY;

  // ---- 騎士：只保留繞臀部的小動作 ----
  const rider = ud.rider;
  if (!rider) return;
  const upper = rider.userData.upper;
  const np = rider.userData.nitroPivot;
  if (upper) {
    // 既有的騎士側傾繞地面原點旋轉，會把人帶離椅面；整張椅子已經一起側傾，這裡拿掉
    upper.rotation.z = 0;
  }
  if (np) {
    // 氮氣：縮小原本繞臀部的後仰，避免上身穿過椅背
    np.rotation.x *= 1 - (1 - SILLY.nitroRiderKeep) * nitro;
    // 飄移：繞臀部往彎外傾一點點
    np.rotation.z = SILLY.driftRider * tilt;
    // 撞擊：繞臀部輕輕往前點一下（椅背在前方時改為往後，不會撞進椅背）
    // 椅背永遠在模型 -Z，正角度讓頭往 +Z（離開椅背）倒
    np.rotation.x += 0.07 * Math.max(0, imp);
  } else if (upper) {
    upper.rotation.x *= 1 - (1 - SILLY.nitroRiderKeep) * nitro;
  }
}

// 回到比賽以外（例如結算）時還原被改過的整張椅子變換
export function resetSillyMotion(model) {
  const ud = model && model.userData;
  if (!ud || !ud.sway) return;
  ud.sway.scale.set(1, 1, 1);
  if (ud.swayBaseY !== undefined) ud.sway.position.y = ud.swayBaseY;
  if (ud.lean) {
    ud.lean.position.set(0, 0, 0);
    ud.lean.rotation.set(0, 0, 0);
    ud.lean.scale.set(1, 1, 1);
  }
  const rider = ud.rider;
  if (rider && rider.userData.nitroPivot) rider.userData.nitroPivot.rotation.z = 0;
}
