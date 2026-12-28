// AI 對手：沿著中心線前方的目標點決定要往哪邊轉，依前方曲率決定速度。
// 推進和轉向都和玩家一樣只靠雙腳：左右腳交替「踩一下、放一下」大致直走並加速；
// 要往左轉就多踩左腳、要往右轉就多踩右腳，轉得越急越常重複踩同一側的腳。
// 沒有另外的方向輸入。

function angDiff(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return d;
}

export function aiInput(world, r) {
  const track = world.track;
  const dt = 1 / 60;
  const speed = Math.hypot(r.vx, r.vz);
  const look = 6 + speed * 0.55;
  const target = track.pointAtS(r.s + look, r.aiLane);
  const desired = Math.atan2(target.x - r.x, target.z - r.z);
  let err = angDiff(desired, r.heading);

  // 閃避：前方有其他椅子且橫向接近時，往旁邊偏
  let avoid = 0;
  for (const o of world.racers) {
    if (o === r || o.finished) continue;
    const dx = o.x - r.x, dz = o.z - r.z;
    const fx = Math.sin(r.heading), fz = Math.cos(r.heading);
    const ahead = dx * fx + dz * fz;
    const side = dx * fz - dz * fx; // 右側為正
    if (ahead > 0 && ahead < 5 && Math.abs(side) < 1.4) {
      avoid += side >= 0 ? -0.5 : 0.5;
    }
  }
  // 預測目前角速度造成的轉向，避免轉過頭
  const predicted = err - (r.yawRate || 0) * 0.25;
  let steer = Math.max(-1, Math.min(1, predicted * 2.2 + avoid)); // 正 = 要往右

  // 前方彎道曲率
  let maxCurv = 0;
  for (let d = 4; d < 10 + speed * 1.3; d += 3) {
    const i = track.indexAtS(r.s + d);
    maxCurv = Math.max(maxCurv, Math.abs(track.curv[i]));
  }
  // 帶著氮氣時看得更遠，提早判斷彎道，但加速期間不煞車（見下方）
  const lookAhead = (r.nitroTimer || 0) > 0 ? 1.35 : 1;
  if (lookAhead !== 1) {
    for (let d = 10 + speed * 1.3; d < 10 + speed * 1.3 * lookAhead; d += 3) {
      const i = track.indexAtS(r.s + d);
      maxCurv = Math.max(maxCurv, Math.abs(track.curv[i]));
    }
  }
  const cornerSpeed = maxCurv > 0.001 ? Math.sqrt(r.aiLatAccel / maxCurv) : 99;
  let targetSpeed = Math.min(r.stats.maxSpeed * r.aiSkill, cornerSpeed * r.aiSkill);

  // 落後太多時稍微積極一點（橡皮筋，幅度小；多人模式對比領先者，保持公平）
  let leadProg = -Infinity;
  if (world.multiplayer) {
    for (const o of world.racers) if (o.progress > leadProg) leadProg = o.progress;
  } else {
    leadProg = world.racers[0] ? world.racers[0].progress : -Infinity;
  }
  if (leadProg - r.progress > 60) targetSpeed *= 1.06;

  // 卡住時：先用雙腳撐地倒退一小段，再放開並用腳往賽道方向轉身、重新出發
  if (r.stuckTime > 1.5) {
    const cyc = r.stuckTime % 3.2;
    if (cyc < 1.0) return { leftFoot: 0, rightFoot: 0, brake: 1, drift: 0, nitro: 0 };
    r.aiTimer -= 0; // 繼續使用一般踩地節奏
  }
  if (Math.abs(r.trackLateral) > track.halfWidth + 1.5) steer = Math.max(-1, Math.min(1, predicted * 3));

  const turnNeed = Math.abs(steer);
  let brake = 0;
  if (speed > targetSpeed * 1.08) brake = Math.min(1, (speed - targetSpeed) / 5);
  // 需要轉向時先不煞車，才能用腳修正方向
  if (turnNeed > 0.3) brake = 0;
  // 氮氣加速期間不煞車，免得把自己的加速煞掉；入彎前靠提早看到的彎道先放開油門滑行
  const boosting = (r.nitroTimer || 0) > 0;
  if (boosting) brake = 0;

  let leftFoot = 0, rightFoot = 0;
  // 踩地節奏：速度差越多踩得越勤；要轉彎時也會踩（轉向只能靠踩地）；每次踩 = 按住 2 步、放開到下一次
  r.aiTimer -= dt;
  const wantSpeed = speed < targetSpeed;
  const wantPush = (wantSpeed || turnNeed > 0.12) && brake === 0;
  if (r.aiTimer <= 0) {
    if (wantPush) {
      const opposite = r.aiFoot === 0 ? 1 : 0; // 交替
      if (turnNeed > 0.45) {
        // 急轉：重複踩轉向那一側的腳（左腳往左、右腳往右）
        // steer > 0 代表要讓 heading 變大，也就是畫面上往左，所以踩左腳（aiFoot 0）
        r.aiFoot = steer > 0 ? 0 : 1;
      } else if (turnNeed > 0.14) {
        // 小幅修正：多半踩轉向側，但若上一腳就是同一側則交替一次，維持速度
        const turnFoot = steer > 0 ? 0 : 1;
        r.aiFoot = r.aiFoot === turnFoot ? opposite : turnFoot;
      } else {
        r.aiFoot = opposite;
      }
      r.aiHold = 2;
      const deficit = Math.max(0, targetSpeed - speed);
      // 起步時急踩，接近目標速度時放慢節奏；需要轉向時踩勤一點
      let interval = 0.1 + 0.08 * (1 - Math.min(1, deficit / 6)) + (1 - r.aiSkill) * 0.25 + (r.aiPace || 0);
      if (turnNeed > 0.45) interval = Math.min(interval, 0.11);
      r.aiTimer = interval;
    } else {
      r.aiTimer = 0.1;
    }
  }
  if (r.aiHold > 0) {
    r.aiHold--;
    if (r.aiFoot === 0) leftFoot = 1; else rightFoot = 1;
  }

  // 飄移：前方是彎道（曲率夠大）且速度夠快時按住飄移，整個彎道持續飄移以集氮氣；
  // 已經在飄移時，曲率降到門檻的一半以下才放開，避免在彎中反覆放開又按下。
  // 簡單難度不飄移集氣（aiDrift = false）。
  let drift = 0;
  const diff = r.aiDrift !== false;
  if (diff && speed > 9 && Math.abs(r.trackLateral) < track.halfWidth + 0.5 && r.stuckTime <= 1.5) {
    const curvNeed = r.aiDriftCurv ?? 0.035;
    const holding = !!r.driftActive;
    let cornerCurv = 0;
    for (let d = 0; d < 8 + speed * 0.6; d += 3) {
      const i = track.indexAtS(r.s + d);
      cornerCurv = Math.max(cornerCurv, Math.abs(track.curv[i]));
    }
    if (cornerCurv > (holding ? curvNeed * 0.75 : curvNeed)) drift = 1;
    // 近處已經是直線就放開飄移，準備在直線上放氮氣
    let nearDriftCurv = 0;
    for (let d = 0; d <= 9; d += 3) {
      const i = track.indexAtS(r.s + d);
      nearDriftCurv = Math.max(nearDriftCurv, Math.abs(track.curv[i]));
    }
    if (nearDriftCurv < 0.03) drift = 0;
    // 加速中不飄移，保留氮氣速度
    if (boosting) drift = 0;
  }

  // 氮氣：有存瓶、目前沒在加速、位在直線（前方曲率小、朝向誤差小）、沒煞車時放出。
  // 難度決定拿到條件後等待多久才放（簡單不用氮氣）。只在按下瞬間觸發，所以放出後下一步要放開。
  let nitro = 0;
  const delay = r.aiNitroDelay ?? 0.7;
  // 直線判定只看近處（約前方 12 m），不然小型賽道的長距離預判幾乎永遠看得到下一個彎
  let nearCurv = 0;
  for (let d = 0; d <= 12; d += 3) {
    const i = track.indexAtS(r.s + d);
    nearCurv = Math.max(nearCurv, Math.abs(track.curv[i]));
  }
  const straight = nearCurv < 0.045 && Math.abs(err) < 0.25 && brake === 0 && !drift;
  const canFire = (r.nitroCount || 0) > 0 && !boosting && straight && speed > r.stats.maxSpeed * 0.5 && Number.isFinite(delay);
  if (canFire) {
    r.aiNitroWait = (r.aiNitroWait || 0) + dt;
    if (r.aiNitroWait >= delay && !r.prevNitro) {
      nitro = 1;
      r.aiNitroWait = 0;
    }
  } else if (!straight) {
    r.aiNitroWait = 0;
  }
  return { leftFoot, rightFoot, brake, drift, nitro };
}
