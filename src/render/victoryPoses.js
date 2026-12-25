// 勝利姿勢（結算畫面與改裝畫面預覽，純視覺，維持坐姿與腳不穿地）
// 依椅子類型尊重 SWAY_FACTOR：摺疊椅骨架剛性，不隨意彎折；旋轉時辦公/電競椅轉椅面，摺疊椅轉整張椅子。

const clamp01 = (v) => Math.max(0, Math.min(1, v));

export function resetVictoryPose(chairObj) {
  if (!chairObj || !chairObj.userData) return;
  const ud = chairObj.userData;
  if (ud.sway) { ud.sway.rotation.set(0, 0, 0); }
  if (ud.swivel) { ud.swivel.rotation.set(0, 0, 0); }
  if (ud.rider && ud.rider.userData.upper) {
    ud.rider.userData.upper.rotation.set(0, 0, 0);
  }
  if (ud.rider && ud.rider.userData.nitroPivot) ud.rider.userData.nitroPivot.rotation.x = 0;
  if (ud.rider && ud.rider.userData.setLegPose) ud.rider.userData.setLegPose(null);
}

/**
 * 套用勝利姿勢。
 * @param {THREE.Object3D} chairObj buildChair 回傳的根群組
 * @param {string} poseId nod | spin | leanBack | bounce | driftShow
 * @param {number} t 經過時間（秒）
 * @param {string} chairType office | gaming | folding
 * @param {number} baseYaw 椅子原本應朝向的世界 Y 旋轉
 */
export function applyVictoryPose(chairObj, poseId, t, chairType = 'office', baseYaw = 0) {
  if (!chairObj || !chairObj.userData) return;
  const ud = chairObj.userData;
  const sway = ud.sway;
  const swivel = ud.swivel;
  const rider = ud.rider;
  const upper = rider && rider.userData.upper;
  const swayK = ud.swayFactor ?? 0.5;
  const isFolding = chairType === 'folding';

  let chairYaw = baseYaw;
  let swivelYaw = 0;
  let swayX = 0;
  let swayZ = 0;
  let upperX = 0;
  let upperZ = 0;
  let weights = null;

  if (poseId === 'spin') {
    // 轉椅慶祝：辦公/電競椅氣壓棒旋轉，摺疊椅整張椅子輕轉；雙腳微抬避免拖地
    const spin = t * 2.1;
    if (isFolding) {
      chairYaw = baseYaw + spin;
    } else {
      swivelYaw = spin;
    }
    swayZ = Math.sin(t * 2.1) * 0.04 * swayK;
    upperX = -0.05;
    weights = { L_lift: 0.72, R_lift: 0.72 };
  } else if (poseId === 'leanBack') {
    // 霸氣後仰：微後仰 + 悠哉左右擺動 + 交替踏腳
    const w = Math.sin(t * 2.2);
    swivelYaw = Math.sin(t * 1.1) * 0.42;
    swayX = -0.07 * (swayK > 0 ? 1 : 0.25);
    swayZ = w * 0.04 * swayK;
    upperX = -0.09 + Math.sin(t * 4.4) * 0.025;
    upperZ = w * 0.04;
    const alt = Math.sin(t * 3.8);
    weights = {
      L_brake: clamp01(0.45 + alt * 0.35),
      R_brake: clamp01(0.45 - alt * 0.35),
    };
  } else if (poseId === 'bounce') {
    // 興奮彈跳：節奏性前傾律動 + 雙腳交替開心抬腳
    const beat = Math.abs(Math.sin(t * 5.2));
    const alt = Math.sin(t * 5.2);
    swivelYaw = Math.sin(t * 2.6) * 0.35;
    swayX = beat * 0.06 * (swayK > 0 ? 1 : 0.2);
    swayZ = alt * 0.055 * swayK;
    upperX = beat * 0.09;
    upperZ = alt * 0.05;
    weights = {
      L_lift: clamp01(alt > 0 ? alt * 0.9 : 0.1),
      R_lift: clamp01(alt < 0 ? -alt * 0.9 : 0.1),
    };
  } else if (poseId === 'driftShow') {
    // 甩尾謝幕：帥氣左右切擺，停頓展示側面輪廓
    const cyc = Math.sin(t * 1.9);
    const snap = Math.tanh(cyc * 2.4);
    if (isFolding) chairYaw = baseYaw + snap * 0.55;
    else swivelYaw = snap * 0.65;
    swayZ = -snap * 0.11 * swayK;
    upperZ = -snap * 0.08 * Math.max(0.4, swayK);
    upperX = 0.04 * Math.abs(snap);
    weights = {
      L_coast: clamp01(snap > 0 ? snap * 0.8 : 0.15),
      R_coast: clamp01(snap < 0 ? -snap * 0.8 : 0.15),
    };
  } else {
    // nod（點頭致意，預設）：沉穩左右微轉 + 紳士點頭致意
    const n = Math.max(0, Math.sin(t * 2.6));
    swivelYaw = Math.sin(t * 1.2) * 0.26;
    swayX = n * 0.03 * (swayK > 0 ? 1 : 0.15);
    upperX = n * 0.12;
    upperZ = Math.sin(t * 1.2) * 0.03;
    weights = { L_brake: 0.25, R_brake: 0.25 };
  }

  chairObj.rotation.y = chairYaw;
  if (sway) {
    sway.rotation.x = swayX;
    sway.rotation.z = swayZ;
  }
  if (swivel) {
    swivel.rotation.y = swivelYaw;
  }
  if (upper) {
    upper.rotation.x = upperX;
    upper.rotation.z = upperZ;
  }
  if (rider && rider.userData.setLegPose) {
    rider.userData.setLegPose(weights);
  }
  if (rider && rider.userData.keepFeetAboveFloor) {
    rider.userData.keepFeetAboveFloor(chairObj.position.y);
  }
}
