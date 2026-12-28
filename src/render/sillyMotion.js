// 誇張卡通反應（純視覺，不影響模擬、物理與操作）。
// 依現有狀態驅動角色與椅子的誇張動作：
//   1. 撞牆／撞車：r.hitWall、r.collisionImpulse 變大＝新的一次撞擊。騎士往行進方向撲出去再彈回，
//      椅子被壓扁後回彈、左右搖晃並扭一下，最後回到原狀。
//   2. 氮氣：騎士更用力往椅背甩（加大既有的氮氣後仰），身體發抖；椅子沿行進方向拉長、上下抖動。
//   3. 飄移／急彎：椅子往彎外側傾（像翹起一側輪子），騎士往外探得更誇張。
//   4. 巡航：踩地時椅子跟著彈跳，身體左右輕晃。
// 騎士模型沒有骨架，只有腳部形態鍵，所以手臂無法單獨揮舞；改用整個身體的甩動、抖動與扭轉表現。
// 所有位移都只加在 sway（椅面以上）與騎士身上，輪子保持貼地；角度都有上限，避免擋住賽道視線。

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export const SILLY = {
  impactDur: 0.95,      // 撞擊反應總長（秒）
  lurchAngle: 0.72,      // 騎士往前撲的最大角度（弧度，約 29 度）
  squash: 0.24,         // 撞擊壓扁量
  impactRoll: 0.16,     // 撞擊後左右搖晃
  impactTwist: 0.2,     // 撞擊後椅面扭動
  nitroExtra: 0.2,      // 氮氣時額外後仰（加上原本 0.28，共約 27 度）
  nitroStretch: 0.07,   // 氮氣時椅子拉長
  driftRoll: 0.2,       // 飄移時椅子額外側傾（弧度）
  driftRider: 0.26,     // 飄移時騎士額外往外探
  maxChairRoll: 0.36,   // 椅子側傾上限（約 21 度）
  maxRiderRoll: 0.55,   // 騎士側傾上限（約 31 度）
  cruiseBounce: 0.045,  // 巡航彈跳高度（公尺）
  cruiseSway: 0.07,    // 巡航身體左右晃
};

export function newSillyState() {
  return {
    inited: false,
    prevHit: 0, prevCol: 0, prevSpeed: 0,
    impactT: 99, impactK: 0, impactSide: 1,
    nitro: 0, drift: 0, cruise: 0,
    pushSeen: 0,
  };
}

// 撞擊包絡：0 → 1（約 0.08 秒）→ 帶一點回彈的衰減
function impactEnv(t) {
  if (t >= SILLY.impactDur) return 0;
  const rise = clamp(t / 0.08, 0, 1);
  const fade = clamp((SILLY.impactDur - t) / 0.15, 0, 1);
  return rise * fade * Math.exp(-t * 3.2) * Math.cos(t * 9.5);
}

/**
 * 更新一位選手的誇張動作狀態並套用到模型。
 * model：buildChair 的根群組
 * s：{ hitWall, collisionImpulse, nitro(0/1), driftAmount(0..1), lean(已含 wobble，帶正負號),
 *      speed, push(0..1 踩地起伏), backFront, time, seed, detectImpactBySpeed }
 */
export function applySillyMotion(model, st, s, dt) {
  const ud = model.userData;
  if (!ud || !ud.sway) return;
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
  if (impulse > 0) {
    const k = clamp(impulse / 5, 0.35, 1);
    if (st.impactT >= SILLY.impactDur || k >= st.impactK * 0.8) {
      st.impactT = 0;
      st.impactK = k;
      st.impactSide = (s.lean || 0) >= 0 ? 1 : -1;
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
  const swayK = ud.swayFactor ?? 1;
  const flexK = swayK > 0 ? 0.55 + 0.45 * swayK : 0.35; // 摺疊椅骨架硬，動作縮小但仍看得出來
  const lean = s.lean || 0;

  const imp = impactEnv(st.impactT) * st.impactK;
  const impAbs = Math.abs(imp);
  const nitro = st.nitro;
  const drift = st.drift;
  const cruise = st.cruise;
  const push = clamp(s.push || 0, 0, 1);

  // ---- 椅子上半部 ----
  const sway = ud.sway;
  if (ud.swayBaseY === undefined) ud.swayBaseY = sway.position.y;
  // 側傾：飄移／急彎往彎外（沿用既有 lean 的方向），加上撞擊後搖晃
  let roll = sway.rotation.z * (1 + 0.35 * drift); // 既有側傾再依飄移程度放大
  const leanSign = lean >= 0 ? -1 : 1; // 既有寫法 rotation.z = -lean * k
  roll += leanSign * SILLY.driftRoll * drift * Math.min(1, Math.abs(lean) / 0.12 + 0.35) * flexK;
  roll += st.impactSide * SILLY.impactRoll * imp * Math.cos(st.impactT * 16) * flexK;
  roll += nitro * Math.sin(time * 43 + seed) * 0.012;
  sway.rotation.z = clamp(roll, -SILLY.maxChairRoll, SILLY.maxChairRoll);

  // 前後：撞擊時椅面往前栽一下，氮氣時往後仰一點並抖動，巡航時隨踩地點頭
  let pitch = sway.rotation.x;
  pitch += travel * 0.14 * imp;
  pitch += -travel * 0.05 * nitro + nitro * Math.sin(time * 51 + seed) * 0.014;
  pitch += travel * push * 0.025 * cruise;
  sway.rotation.x = pitch;

  // 上下彈跳與壓扁：彈跳只往上，輪子不會離地以外的部分穿地
  const bounce = cruise * (SILLY.cruiseBounce * (0.5 + 0.5 * Math.sin(time * 11 + seed)) + push * 0.022);
  const nitroBob = nitro * (0.008 + 0.006 * Math.sin(time * 47 + seed));
  sway.position.y = ud.swayBaseY + bounce + nitroBob - 0.05 * Math.max(0, imp);

  // 壓扁／拉長：撞擊壓扁變寬，氮氣沿前後拉長
  const sq = SILLY.squash * Math.max(0, imp) * flexK;
  const st2 = SILLY.nitroStretch * nitro;
  sway.scale.set(1 + sq * 0.7 - st2 * 0.35, 1 - sq + nitro * 0.015 * Math.sin(time * 47 + seed), 1 + sq * 0.7 + st2);

  // 撞擊後椅面扭一下（只轉椅面，不轉整台椅子，方向仍清楚）
  if (ud.swivel) {
    ud.swivel.rotation.y += st.impactSide * SILLY.impactTwist * imp * Math.sin(st.impactT * 13 + 0.6) * flexK;
  }

  // ---- 騎士 ----
  const rider = ud.rider;
  if (!rider) return;
  const upper = rider.userData.upper;
  const np = rider.userData.nitroPivot || upper;
  if (upper) {
    // 側傾：飄移時往外探更多，巡航時左右輕晃，撞擊時跟著晃
    let rz = upper.rotation.z;
    rz += leanSign * SILLY.driftRider * drift * Math.min(1, Math.abs(lean) / 0.12 + 0.35);
    rz += cruise * SILLY.cruiseSway * Math.sin(time * 3.1 + seed) * (1 - drift);
    rz += st.impactSide * 0.1 * imp * Math.cos(st.impactT * 16);
    upper.rotation.z = clamp(rz, -SILLY.maxRiderRoll, SILLY.maxRiderRoll);
    // 撞擊時身體扭動（像被撞得東倒西歪）
    upper.rotation.y += st.impactSide * 0.22 * imp;
    // 氮氣時上身發抖
    upper.rotation.y += nitro * Math.sin(time * 39 + seed) * 0.035;
  }
  if (np) {
    // 撞擊：往行進方向撲出去，再彈回來（正 rotation.x 讓頭頂往模型 +Z 倒）
    np.rotation.x += travel * SILLY.lurchAngle * imp;
    // 氮氣：更用力甩向椅背（椅背方向＝ -Z 模型座標，與既有氮氣後仰同方向）
    np.rotation.x += -SILLY.nitroExtra * nitro + nitro * Math.sin(time * 45 + seed) * 0.02;
    // 巡航：隨踩地輕輕前後點
    np.rotation.x += travel * push * 0.03 * cruise;
  }
}

// 回到比賽以外（例如結算）時還原被改過的縮放與高度
export function resetSillyMotion(model) {
  const ud = model && model.userData;
  if (!ud || !ud.sway) return;
  ud.sway.scale.set(1, 1, 1);
  if (ud.swayBaseY !== undefined) ud.sway.position.y = ud.swayBaseY;
}
