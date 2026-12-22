// AI 對手：沿著中心線前方的目標點轉向，依前方曲率決定速度，並閃避其他椅子。

function angDiff(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return d;
}

export function aiInput(world, r) {
  const track = world.track;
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
  let steer = Math.max(-1, Math.min(1, err * 2.2 + avoid));

  // 前方彎道曲率
  let maxCurv = 0;
  for (let d = 4; d < 10 + speed * 1.3; d += 3) {
    const i = track.indexAtS(r.s + d);
    maxCurv = Math.max(maxCurv, Math.abs(track.curv[i]));
  }
  const cornerSpeed = maxCurv > 0.001 ? Math.sqrt(r.aiLatAccel / maxCurv) : 99;
  const targetSpeed = Math.min(r.stats.maxSpeed * r.aiSkill, cornerSpeed * r.aiSkill);

  let throttle = 0, brake = 0;
  if (speed < targetSpeed) throttle = 1;
  else if (speed > targetSpeed * 1.08) brake = Math.min(1, (speed - targetSpeed) / 5);
  else throttle = 0.6;

  // 落後太多時稍微加速（橡皮筋，幅度小）
  const player = world.racers[0];
  if (player && player.progress - r.progress > 60) throttle = Math.min(1, throttle + 0.2);

  const drift = Math.abs(err) > 0.45 && speed > 14 ? 1 : 0;

  // 卡住時倒退
  if (r.stuckTime > 1.5) {
    return { steer: -steer, throttle: 0, brake: 1, drift: 0 };
  }
  if (Math.abs(r.trackLateral) > track.halfWidth + 1.5) steer = Math.max(-1, Math.min(1, err * 3));
  return { steer, throttle, brake, drift };
}
