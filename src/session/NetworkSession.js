// 多人連線 Session：
// 1. 本地玩家：逐固定步（60Hz）記錄輸入與客戶端預測 + 伺服器權威狀態逐步重播 + 誤差平滑校正（含位置與身體/椅子姿勢）
// 2. 遠端玩家與 AI：以伺服器 tick 時間軸建立快照緩衝區並做延遲內插（短時間封包延遲時有界外插）
// 3. 固定模擬步之間（例如 120/144Hz 螢幕）：精確保存上一步 prev 狀態並以真實 alpha 內插渲染
import { RaceWorld, FIXED_DT, PUSH } from '../sim/world.js';
import { sanitizeInput, emptyInput } from '../sim/inputs.js';

const SNAPSHOT_DT = 3 * FIXED_DT; // 伺服器 20 Hz 快照間隔（0.05s）
const MAX_PENDING_INPUTS = 120;   // 最多保留 2 秒未確認輸入
const MAX_SNAPSHOTS = 32;         // 最多保留 1.6 秒快照歷史
const MAX_STEPS_PER_FRAME = 6;
const SNAP_DIST = 2.5;            // 本地誤差超過 2.5m 直接校正
const REMOTE_SNAP_DIST = 6.0;     // 遠端瞬移超過 6m 直接對齊
const MAX_EXTRAPOLATION = 0.10;   // 封包延遲時最多短暫外插 100ms
const BASE_INTERP_DELAY = 0.11;   // 遠端內插延遲基準（約 2.2 個快照）
const MIN_INTERP_DELAY = 0.09;
const MAX_INTERP_DELAY = 0.22;
const ERR_POS_DECAY = 12;
const ERR_POSE_DECAY = 14;
const MAX_POSE_ERR = 0.25;
const LOCAL_SEP_RELEASE = 10; // 本地椅子畫面推開量收回速度（1/s）

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

function wrapAngle(a) {
  let d = a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function lerpAngle(a, b, t) {
  return a + wrapAngle(b - a) * t;
}

function isNewerSeq(seq, prev) {
  return seq > prev || (prev - seq > 10000);
}

function encodeInput(inp) {
  return [
    inp.leftFoot ? 1 : 0,
    inp.rightFoot ? 1 : 0,
    Math.round((inp.brake || 0) * 100) / 100,
    inp.drift ? 1 : 0,
    inp.nitro ? 1 : 0,
    inp.reverse ? 1 : 0,
    inp.reset ? 1 : 0,
  ];
}

// 踩地動畫計時器內插：避免把閒置(-1)和進行中(>=0)線性平均，或在換腳時倒退
function interpPushTimer(a, b, u) {
  if (a >= 0 && b >= 0) {
    if (b >= a) return lerp(a, b, u);
    // 跨入新一次踩地
    return u < 0.5 ? a : b;
  }
  if (a >= 0 && b < 0) {
    const est = a + u * SNAPSHOT_DT;
    return est < PUSH.duration ? est : -1;
  }
  if (a < 0 && b >= 0) {
    return u >= 0.5 ? b : -1;
  }
  return -1;
}

function parseSnapshot(s) {
  const racers = new Map();
  for (const a of s.rs) {
    racers.set(a[0], {
      x: a[1], z: a[2], heading: a[3],
      vx: a[4], vz: a[5], vf: a[6], vl: a[7], yawRate: a[8],
      lean: a[9], pitch: a[10], wobble: a[11], seatSpin: a[12], wheelSpin: a[13], steerVis: a[14],
      s: a[15], trackIndex: a[16], cpNext: a[17], lap: a[18], progress: a[19],
      lapStartTime: a[20], lastLap: a[21], bestLap: a[22],
      finished: !!a[23], finishTime: a[24], position: a[25],
      offTrack: !!a[26], wrongWay: !!a[27],
      collisionImpulse: a[28], hitWall: a[29], driftAmount: a[30],
      pushL: a[31], pushR: a[32], pushLCd: a[33], pushRCd: a[34],
      pushPowL: a[35], pushPowR: a[36],
      prevLeftFoot: a[37], prevRightFoot: a[38], lastFoot: a[39],
      isAI: !!a[40], disconnected: !!a[41],
      input: { leftFoot: a[42], rightFoot: a[43], brake: a[44], drift: a[45], nitro: a.length > 70 ? (a[70] ? 1 : 0) : 0 },
      wobbleV: a.length > 46 ? (a[46] || 0) : 0,
      ax: a.length > 47 ? (a[47] || 0) : 0,
      prevVf: a.length > 48 ? (a[48] || 0) : 0,
      footTurn: a.length > 49 ? (a[49] || 0) : 0,
      pushCount: a.length > 50 ? (a[50] || 0) : 0,
      driftActive: a.length > 51 ? (a[51] ? 1 : 0) : 0,
      driftSide: a.length > 52 ? (a[52] || 0) : 0,
      nitroCharge: a.length > 60 ? (a[60] || 0) : 0,
      nitroCount: a.length > 61 ? (a[61] || 0) : 0,
      nitroTimer: a.length > 62 ? (a[62] || 0) : 0,
      perfectStartTimer: a.length > 64 ? (a[64] || 0) : 0,
      resetPenaltyTimer: a.length > 73 ? (a[73] || 0) : 0,
    });
  }
  return {
    tick: s.t,
    time: s.t * FIXED_DT,
    simTime: s.tm,
    phase: s.ph === 0 ? 'countdown' : s.ph === 1 ? 'racing' : 'finished',
    countdown: s.cd,
    finishTimer: s.ft,
    racers,
  };
}

function captureLocalPose(r) {
  return {
    x: r.x,
    z: r.z,
    heading: r.heading,
    lean: r.lean || 0,
    pitch: r.pitch || 0,
    wobble: r.wobble || 0,
    seatSpin: r.seatSpin || 0,
  };
}

function saveAuthoritativeProgress(r) {
  return {
    cpNext: r.cpNext,
    lap: r.lap,
    lapStartTime: r.lapStartTime,
    lastLap: r.lastLap,
    bestLap: r.bestLap,
    finished: r.finished,
    finishTime: r.finishTime,
    position: r.position,
  };
}

function restoreAuthoritativeProgress(r, saved) {
  r.cpNext = saved.cpNext;
  r.lap = saved.lap;
  r.lapStartTime = saved.lapStartTime;
  r.lastLap = saved.lastLap;
  r.bestLap = saved.bestLap;
  r.finished = saved.finished;
  r.finishTime = saved.finishTime;
  r.position = saved.position;
}

export class NetworkSession {
  constructor(config, { client, localPlayerId, initialState = null }) {
    this.config = config;
    this.client = client;
    this.localPlayerId = localPlayerId;
    this.world = new RaceWorld(config);

    this.running = false;
    this.accumulator = 0;
    this.seq = 0;
    this.pendingInputs = []; // 每個固定模擬步各一筆：{ seq, input }
    this.unsentInputs = [];  // 待送出的緊湊批次：{ s, i }
    this.latestInput = emptyInput();
    this.events = [];

    // 遠端玩家（以及非預測狀態下的本地玩家）快照緩衝內插
    this.snapshotBuffer = [];
    this.interpTime = null;
    this.interpDelay = BASE_INTERP_DELAY;
    this.snapJitter = 0;
    this.lastSnapPerf = 0;

    // 本地固定步間內插用 prev 狀態（在每個 FIXED_DT 模擬步前更新）
    this.localPrev = null;
    this.isPredicting = false;

    // 本地預測校正誤差平滑（位置 + 朝向 + 身體/椅子姿勢）
    this.localErrX = 0;
    this.localErrZ = 0;
    this.localErrH = 0;
    this.localErrLean = 0;
    this.localErrPitch = 0;
    this.localErrWobble = 0;
    this.localErrSeatSpin = 0;
    // 本地椅子的畫面推開量（只影響本地椅子的顯示）
    this.localSepX = 0;
    this.localSepZ = 0;

    if (initialState) {
      this.world.applyNetState(initialState);
      const snap = parseSnapshot(initialState);
      this.snapshotBuffer.push(snap);
      this.interpTime = snap.time - this.interpDelay;
    }

    this.unsubState = this.client.on('state', (msg) => this.handleServerState(msg));
  }

  start() { this.running = true; }

  submitLocalInput(input) {
    this.latestInput = sanitizeInput(input);
  }

  clearLocalErrors() {
    this.localErrX = 0;
    this.localErrZ = 0;
    this.localErrH = 0;
    this.localErrLean = 0;
    this.localErrPitch = 0;
    this.localErrWobble = 0;
    this.localErrSeatSpin = 0;
  }

  // 在本地預測／重播單步推進物理與視覺動態，保留伺服器權威的圈數／完賽／名次
  stepLocalRacer(r, inp) {
    const w = this.world;
    const savedProg = saveAuthoritativeProgress(r);
    const savedEvents = w.events;
    w.events = [];

    r.input = sanitizeInput(inp);
    if (!r.isAI) w.updatePerfectStart(r, r.input, FIXED_DT);
    w.integrate(r, FIXED_DT);
    // 本地預測也計算與其他椅子的碰撞（只移動本地椅子，其他椅子維持伺服器快照內插的位置）
    this.resolveLocalChairCollisions(r);
    if ((r.resetPenaltyTimer || 0) > 0 && w.phase === 'racing') w.holdResetPenalty(r);
    w.resolveTrackBounds(r);
    if ((r.resetPenaltyTimer || 0) > 0 && w.phase === 'racing') w.holdResetPenalty(r);
    w.updateAutoReset(r, FIXED_DT);
    if (!r.isAI) w.updateNitroCharge(r, FIXED_DT);

    // 同步更新進度與逆向提示（不提前觸發跨圈／完賽）
    const t = w.track;
    let prog = savedProg.lap * t.length + r.s;
    if (t.open) prog = r.s;
    else if (savedProg.lap === 0 && r.s > t.length * 0.5) prog -= t.length;
    r.progress = prog;
    const speed = Math.hypot(r.vx, r.vz);
    const p = t.pointAtS(r.s);
    r.wrongWay = speed > 2 && Math.cos(wrapAngle(Math.atan2(r.vx, r.vz) - p.heading)) < -0.3;

    w.updateVisualDynamics(r, FIXED_DT);
    restoreAuthoritativeProgress(r, savedProg);
    w.events = savedEvents;
  }

  // 本地預測中的椅子互撞：
  // 成熟的物理多人遊戲（如 Rocket League 的 predict everything）讓本地玩家與其他物體在同一條時間軸上模擬，
  // 碰撞才會在本地立即發生，之後再由伺服器權威狀態校正。
  // 這裡其他選手（含 AI）仍照舊以伺服器快照內插顯示，所有玩家看到的位置一致；
  // 本地預測的椅子則對「畫面上實際顯示的其他椅子位置」做碰撞，重疊時只把本地椅子推開並套用同樣的反彈規則。
  // 其他椅子不被移動，伺服器仍是唯一權威。
  resolveLocalChairCollisions(r) {
    const w = this.world;
    for (const o of w.racers) {
      if (o === r) continue;
      const dx = o.x - r.x, dz = o.z - r.z;
      const minD = r.stats.radius + o.stats.radius;
      const d2 = dx * dx + dz * dz;
      if (d2 >= minD * minD) continue;
      // 剛自動復位的椅子短暫不參與互撞（與伺服器 resolveChairCollisions 一致）
      if ((r.resetPenaltyTimer || 0) > 0 || (o.resetPenaltyTimer || 0) > 0) continue;
      let nx, nz, d;
      if (d2 === 0) { nx = Math.sin(r.heading); nz = Math.cos(r.heading); d = 0; }
      else { d = Math.sqrt(d2); nx = dx / d; nz = dz / d; }
      const overlap = minD - d;
      r.x -= nx * overlap; r.z -= nz * overlap;
      const rvx = o.vx - r.vx, rvz = o.vz - r.vz;
      const vn = rvx * nx + rvz * nz;
      if (vn < 0) {
        const e = 0.35;
        const ma = r.stats.mass, mb = o.stats.mass;
        const rawImp = (-(1 + e) * vn) / (1 / ma + 1 / mb);
        const jImp = Math.min(rawImp, 5.5);
        r.vx -= (jImp / ma) * nx; r.vz -= (jImp / ma) * nz;
      }
    }
  }

  recordSnapshot(s) {
    const nowPerf = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    const last = this.snapshotBuffer[this.snapshotBuffer.length - 1];
    if (last && s.t <= last.tick && (last.tick - s.t) < 1000) {
      return null; // 忽略重複或亂序的舊快照
    }
    if (last && this.lastSnapPerf > 0) {
      const arrivalDt = (nowPerf - this.lastSnapPerf) / 1000;
      const expectedDt = Math.max(FIXED_DT, (s.t - last.tick) * FIXED_DT);
      if (arrivalDt > 0 && arrivalDt < 0.5) {
        const dev = Math.abs(arrivalDt - expectedDt);
        this.snapJitter += (dev - this.snapJitter) * 0.15;
        this.interpDelay = clamp(
          Math.max(BASE_INTERP_DELAY, 2 * SNAPSHOT_DT + this.snapJitter * 1.5),
          MIN_INTERP_DELAY,
          MAX_INTERP_DELAY
        );
      }
    }
    this.lastSnapPerf = nowPerf;

    const snap = parseSnapshot(s);
    // 若 tick 大幅倒退（例如房間重置），清空舊緩衝
    if (last && last.tick - s.t >= 1000) {
      this.snapshotBuffer.length = 0;
      this.interpTime = snap.time - this.interpDelay;
    }
    this.snapshotBuffer.push(snap);
    if (this.snapshotBuffer.length > MAX_SNAPSHOTS) {
      this.snapshotBuffer.shift();
    }
    if (this.interpTime === null) {
      this.interpTime = snap.time - this.interpDelay;
    }
    return snap;
  }

  handleServerState(msg) {
    const s = msg.s;
    if (!s) return;
    if (msg.ev && msg.ev.length) {
      for (const e of msg.ev) this.events.push(e);
    }

    const snap = this.recordSnapshot(s);
    if (!snap) return;

    const w = this.world;
    const prevPhase = w.phase;
    const prevTime = w.time;
    w.tick = s.t;
    w.phase = snap.phase;
    w.countdown = s.cd;
    w.finishTimer = s.ft;

    const ackSeq = msg.ack && this.localPlayerId ? (msg.ack[this.localPlayerId] || 0) : 0;
    const isFinalSnapshot = w.phase === 'finished';

    // 找出本地選手的最新伺服器狀態
    const localTuple = this.localPlayerId ? s.rs.find((a) => a[0] === this.localPlayerId) : null;
    const localRacer = this.localPlayerId ? w.racers.find((x) => x.id === this.localPlayerId) : null;

    if (localTuple && localRacer) {
      const serverIsAI = !!localTuple[40];
      const serverFinished = !!localTuple[23];
      const shouldPredict = w.phase === 'racing' && !serverIsAI && !serverFinished;

      if (shouldPredict) {
        if (!this.isPredicting || prevPhase !== 'racing') {
          // 剛從倒數進入比賽或剛從 AI 接回控制權：對齊伺服器狀態並重設預測基準
          w.applyNetRacerTuple(localRacer, localTuple);
          this.pendingInputs = [];
          this.unsentInputs = [];
          this.localPrev = captureLocalPose(localRacer);
          this.clearLocalErrors();
          this.isPredicting = true;
          w.time = s.tm;
        } else {
          const oldSim = captureLocalPose(localRacer);
          const oldPrev = this.localPrev ? { ...this.localPrev } : null;

          // 應用伺服器權威狀態（包含 wobbleV / ax / prevVf / footTurn / pushCount）
          w.applyNetRacerTuple(localRacer, localTuple);

          // 僅保留伺服器尚未實際模擬完成的輸入，逐一完整重播
          this.pendingInputs = this.pendingInputs.filter((p) => isNewerSeq(p.seq, ackSeq));
          const replayCount = this.pendingInputs.length;
          for (let i = 0; i < replayCount; i++) {
            w.time = s.tm + (i + 1) * FIXED_DT;
            this.stepLocalRacer(localRacer, this.pendingInputs[i].input);
          }
          // 讓比賽計時器保持單調平滑
          w.time = Math.max(s.tm + replayCount * FIXED_DT, prevTime);

          // 計算重播後與重播前的差值
          const dx = localRacer.x - oldSim.x;
          const dz = localRacer.z - oldSim.z;
          const dh = wrapAngle(localRacer.heading - oldSim.heading);
          const dLean = (localRacer.lean || 0) - oldSim.lean;
          const dPitch = (localRacer.pitch || 0) - oldSim.pitch;
          const dWobble = (localRacer.wobble || 0) - oldSim.wobble;
          const dSeat = (localRacer.seatSpin || 0) - oldSim.seatSpin;

          const nextErrX = this.localErrX - dx;
          const nextErrZ = this.localErrZ - dz;
          const nextErrH = wrapAngle(this.localErrH - dh);
          const deltaDist = Math.hypot(dx, dz);
          const errDist = Math.hypot(nextErrX, nextErrZ);

          if (deltaDist < SNAP_DIST && errDist < SNAP_DIST * 1.4) {
            // 平移 localPrev 與扣減 localErr，使 lerp(localPrev, r, alpha) + localErr 在快照抵達瞬間完全連續不跳動
            if (oldPrev) {
              this.localPrev = {
                x: oldPrev.x + dx,
                z: oldPrev.z + dz,
                heading: oldPrev.heading + dh,
                lean: oldPrev.lean + dLean,
                pitch: oldPrev.pitch + dPitch,
                wobble: oldPrev.wobble + dWobble,
                seatSpin: oldPrev.seatSpin + dSeat,
              };
            }
            this.localErrX = nextErrX;
            this.localErrZ = nextErrZ;
            this.localErrH = nextErrH;
            this.localErrLean = clamp(this.localErrLean - dLean, -MAX_POSE_ERR, MAX_POSE_ERR);
            this.localErrPitch = clamp(this.localErrPitch - dPitch, -MAX_POSE_ERR, MAX_POSE_ERR);
            this.localErrWobble = clamp(this.localErrWobble - dWobble, -MAX_POSE_ERR, MAX_POSE_ERR);
            this.localErrSeatSpin = clamp(this.localErrSeatSpin - dSeat, -MAX_POSE_ERR, MAX_POSE_ERR);
          } else {
            // 大誤差（例如傳送或嚴重延遲）直接校正
            this.localPrev = captureLocalPose(localRacer);
            this.clearLocalErrors();
          }
        }
      } else {
        // 倒數、AI 代駕或完賽階段：停止本地預測
        this.isPredicting = false;
        this.pendingInputs = [];
        this.unsentInputs = [];
        this.localPrev = null;
        this.clearLocalErrors();
        w.time = s.tm;
        if (w.phase === 'countdown' || isFinalSnapshot) {
          w.applyNetRacerTuple(localRacer, localTuple);
        }
      }
    } else {
      w.time = s.tm;
    }

    // 遠端玩家在倒數與結束快照直接套用權威狀態；比賽中一律交由 update() 的快照緩衝內插平滑驅動
    if (w.phase === 'countdown' || isFinalSnapshot) {
      for (const a of s.rs) {
        if (a[0] === this.localPlayerId) continue;
        const r = w.racers.find((x) => x.id === a[0]);
        if (r) w.applyNetRacerTuple(r, a);
      }
    } else {
      // 權威名次／完賽／離線狀態即時同步給 HUD（不覆蓋正在內插的位置與姿勢）
      for (const a of s.rs) {
        if (a[0] === this.localPlayerId) continue;
        const r = w.racers.find((x) => x.id === a[0]);
        if (!r) continue;
        r.lap = a[18];
        r.progress = a[19];
        r.lapStartTime = a[20];
        r.lastLap = a[21];
        r.bestLap = a[22];
        r.finished = !!a[23];
        r.finishTime = a[24];
        r.position = a[25];
        r.isAI = !!a[40];
        r.disconnected = !!a[41];
      }
    }
  }

  applySnapshotPose(r, a, b, u) {
    if (!b || a === b) {
      r.x = a.x; r.z = a.z; r.heading = a.heading;
      r.vx = a.vx; r.vz = a.vz; r.vf = a.vf; r.vl = a.vl; r.yawRate = a.yawRate;
      r.lean = a.lean; r.pitch = a.pitch; r.wobble = a.wobble;
      r.seatSpin = a.seatSpin; r.wheelSpin = a.wheelSpin; r.steerVis = a.steerVis;
      r.driftAmount = a.driftAmount; r.collisionImpulse = a.collisionImpulse; r.hitWall = a.hitWall;
      r.pushL = a.pushL; r.pushR = a.pushR;
      r.offTrack = a.offTrack; r.wrongWay = a.wrongWay;
      r.input = { ...a.input };
      r.driftActive = a.driftActive || 0;
      r.driftSide = a.driftSide || 0;
      r.nitroCharge = a.nitroCharge || 0;
      r.nitroCount = a.nitroCount || 0;
      r.nitroTimer = a.nitroTimer || 0;
      r.perfectStartTimer = a.perfectStartTimer || 0;
      r.resetPenaltyTimer = a.resetPenaltyTimer || 0;
      return;
    }

    const dist = Math.hypot(b.x - a.x, b.z - a.z);
    if (dist > REMOTE_SNAP_DIST) {
      this.applySnapshotPose(r, b, null, 0);
      return;
    }

    r.x = lerp(a.x, b.x, u);
    r.z = lerp(a.z, b.z, u);
    r.heading = lerpAngle(a.heading, b.heading, u);
    r.vx = lerp(a.vx, b.vx, u);
    r.vz = lerp(a.vz, b.vz, u);
    r.vf = lerp(a.vf, b.vf, u);
    r.vl = lerp(a.vl, b.vl, u);
    r.yawRate = lerp(a.yawRate, b.yawRate, u);
    r.lean = lerp(a.lean, b.lean, u);
    r.pitch = lerp(a.pitch, b.pitch, u);
    r.wobble = lerp(a.wobble, b.wobble, u);
    r.seatSpin = lerp(a.seatSpin, b.seatSpin, u);
    r.wheelSpin = lerp(a.wheelSpin, b.wheelSpin, u);
    r.steerVis = lerp(a.steerVis, b.steerVis, u);
    r.driftAmount = lerp(a.driftAmount, b.driftAmount, u);
    r.collisionImpulse = lerp(a.collisionImpulse, b.collisionImpulse, u);
    r.hitWall = lerp(a.hitWall, b.hitWall, u);
    r.pushL = interpPushTimer(a.pushL, b.pushL, u);
    r.pushR = interpPushTimer(a.pushR, b.pushR, u);
    const src = u >= 0.5 ? b : a;
    r.offTrack = src.offTrack;
    r.wrongWay = src.wrongWay;
    r.input = { ...src.input };
    r.driftActive = src.driftActive || 0;
    r.driftSide = src.driftSide || 0;
    r.nitroCharge = src.nitroCharge || 0;
    r.nitroCount = src.nitroCount || 0;
    r.nitroTimer = src.nitroTimer || 0;
    r.perfectStartTimer = src.perfectStartTimer || 0;
    r.resetPenaltyTimer = src.resetPenaltyTimer || 0;
  }

  updateInterpolatedRacers(frameDt) {
    const buf = this.snapshotBuffer;
    if (buf.length === 0) return;

    const latest = buf[buf.length - 1];
    if (this.interpTime === null) {
      this.interpTime = latest.time - this.interpDelay;
    } else {
      this.interpTime += frameDt;
      const targetTime = latest.time - this.interpDelay;
      const drift = targetTime - this.interpTime;
      if (Math.abs(drift) > 0.35) {
        this.interpTime = targetTime;
      } else {
        // 溫和微調播放速度（最多 ±15%），維持低延遲且不產生橡皮筋拉扯感
        this.interpTime += clamp(drift * 2.5, -0.15, 0.15) * frameDt;
      }
    }

    const w = this.world;
    if (w.phase === 'countdown' || w.phase === 'finished') return;

    // 找出夾住 interpTime 的前後兩張快照
    let snapA = buf[0];
    let snapB = null;
    let u = 0;
    let extrap = 0;

    if (this.interpTime <= buf[0].time) {
      snapA = buf[0];
    } else if (this.interpTime >= latest.time) {
      snapA = latest;
      extrap = Math.min(MAX_EXTRAPOLATION, this.interpTime - latest.time);
    } else {
      for (let i = buf.length - 2; i >= 0; i--) {
        if (buf[i].time <= this.interpTime) {
          snapA = buf[i];
          snapB = buf[i + 1];
          const span = snapB.time - snapA.time;
          u = span > 1e-6 ? clamp((this.interpTime - snapA.time) / span, 0, 1) : 0;
          break;
        }
      }
    }

    for (const r of w.racers) {
      if (r.id === this.localPlayerId && this.isPredicting) continue;
      const a = snapA.racers.get(r.id);
      if (!a) continue;
      if (snapB) {
        const b = snapB.racers.get(r.id);
        this.applySnapshotPose(r, a, b, u);
      } else if (extrap > 0) {
        this.applySnapshotPose(r, a, null, 0);
        r.x += a.vx * extrap;
        r.z += a.vz * extrap;
        r.heading += a.yawRate * extrap;
        r.wheelSpin += a.vf * extrap * 8;
        if (r.pushL >= 0) r.pushL = (r.pushL + extrap) < PUSH.duration ? (r.pushL + extrap) : -1;
        if (r.pushR >= 0) r.pushR = (r.pushR + extrap) < PUSH.duration ? (r.pushR + extrap) : -1;
      } else {
        this.applySnapshotPose(r, a, null, 0);
      }
    }
  }

  update(frameDt) {
    if (!this.running) return;
    const dt = Math.min(frameDt, 0.1);
    const w = this.world;
    const localRacer = w.racers.find((r) => r.id === this.localPlayerId);

    // 固定 60 Hz 步長：逐步記錄輸入並推進本地預測（每步前保存 prev 供步間渲染內插）
    this.accumulator += Math.min(frameDt, 0.25);
    let steps = 0;
    while (this.accumulator >= FIXED_DT && steps < MAX_STEPS_PER_FRAME) {
      if (w.phase === 'racing' && localRacer && !localRacer.finished && !localRacer.isAI) {
        if (!this.isPredicting) {
          this.isPredicting = true;
          this.localPrev = captureLocalPose(localRacer);
        } else {
          this.localPrev = captureLocalPose(localRacer);
        }
        this.seq++;
        const copy = { ...this.latestInput };
        this.pendingInputs.push({ seq: this.seq, input: copy });
        if (this.pendingInputs.length > MAX_PENDING_INPUTS) this.pendingInputs.shift();
        this.unsentInputs.push({ s: this.seq, i: encodeInput(copy) });

        w.time += FIXED_DT;
        this.stepLocalRacer(localRacer, copy);
      }
      this.accumulator -= FIXED_DT;
      steps++;
    }
    if (steps === MAX_STEPS_PER_FRAME) this.accumulator = 0;

    // 每渲染幀批次送出累積的未送出輸入（60Hz 下最多 1 則/幀，低於伺服器速率限制且不遺失任何短按）
    // 倒數期間也送出目前按鍵（不佔用序號），伺服器只用來判定完美起步，不會讓椅子移動
    if (w.phase === 'countdown') {
      this.client.sendInput(0, this.latestInput, null);
    }
    if (this.unsentInputs.length > 0 && w.phase === 'racing' && this.isPredicting) {
      const batch = this.unsentInputs.length > 16
        ? this.unsentInputs.slice(this.unsentInputs.length - 16)
        : this.unsentInputs;
      const latest = batch[batch.length - 1];
      this.client.sendInput(latest.s, this.latestInput, batch);
      this.unsentInputs = [];
    }

    // 遠端玩家（與非預測狀態的本地玩家）快照緩衝平滑內插
    this.updateInterpolatedRacers(dt);

    // 平滑衰減本地校正誤差（位置與姿勢）
    const posDecay = Math.exp(-dt * ERR_POS_DECAY);
    const poseDecay = Math.exp(-dt * ERR_POSE_DECAY);
    this.localErrX *= posDecay;
    this.localErrZ *= posDecay;
    this.localErrH *= posDecay;
    this.localErrLean *= poseDecay;
    this.localErrPitch *= poseDecay;
    this.localErrWobble *= poseDecay;
    this.localErrSeatSpin *= poseDecay;
    if (Math.abs(this.localErrX) < 0.0005) this.localErrX = 0;
    if (Math.abs(this.localErrZ) < 0.0005) this.localErrZ = 0;
    if (Math.abs(this.localErrH) < 0.0005) this.localErrH = 0;
    if (Math.abs(this.localErrLean) < 0.0005) this.localErrLean = 0;
    if (Math.abs(this.localErrPitch) < 0.0005) this.localErrPitch = 0;
    if (Math.abs(this.localErrWobble) < 0.0005) this.localErrWobble = 0;
    if (Math.abs(this.localErrSeatSpin) < 0.0005) this.localErrSeatSpin = 0;

    // 伺服器校正的平滑會把校正量慢慢消除，期間本地椅子的畫面位置可能又與其他椅子重疊；
    // 這裡只調整本地椅子的畫面位置，把它推開到剛好接觸，其他椅子仍顯示伺服器快照內插的位置。
    this.updateLocalDisplaySeparation(dt);
  }

  localDisplayBase() {
    const r = this.world.racers.find((x) => x.id === this.localPlayerId);
    if (!r) return null;
    const k = 1 - this.getAlpha();
    const prev = this.localPrev;
    return {
      r,
      x: r.x + (prev ? (prev.x - r.x) * k : 0) + this.localErrX,
      z: r.z + (prev ? (prev.z - r.z) * k : 0) + this.localErrZ,
    };
  }

  updateLocalDisplaySeparation(dt) {
    const w = this.world;
    if (!this.isPredicting || w.phase !== 'racing') {
      this.localSepX = 0; this.localSepZ = 0;
      return;
    }
    const base = this.localDisplayBase();
    if (!base) return;
    const L = base.r;
    let px = base.x, pz = base.z;
    // 以目前畫面位置（含上一幀的推開量）為起點，逐一對其他椅子推出重疊
    px += this.localSepX; pz += this.localSepZ;
    let moved = false;
    for (let iter = 0; iter < 3; iter++) {
      let any = false;
      for (const o of w.racers) {
        if (o === L) continue;
        const minD = L.stats.radius + o.stats.radius;
        let dx = px - o.x, dz = pz - o.z;
        const d = Math.hypot(dx, dz);
        if (d >= minD - 1e-6) continue;
        let nx, nz;
        if (d > 1e-4) { nx = dx / d; nz = dz / d; }
        else { nx = -Math.sin(L.heading); nz = -Math.cos(L.heading); }
        px = o.x + nx * minD; pz = o.z + nz * minD;
        any = true; moved = true;
      }
      if (!any) break;
    }
    const tx = px - base.x, tz = pz - base.z;
    if (moved) {
      this.localSepX = tx; this.localSepZ = tz;
    } else {
      // 不再需要推開：平滑收回
      const release = Math.exp(-dt * LOCAL_SEP_RELEASE);
      this.localSepX *= release; this.localSepZ *= release;
      if (Math.hypot(this.localSepX, this.localSepZ) < 0.002) { this.localSepX = 0; this.localSepZ = 0; }
      // 收回過程中不可重新穿入其他椅子
      const cx = base.x + this.localSepX, cz = base.z + this.localSepZ;
      for (const o of w.racers) {
        if (o === L) continue;
        const minD = L.stats.radius + o.stats.radius;
        if (Math.hypot(cx - o.x, cz - o.z) < minD - 1e-4) {
          this.localSepX = tx; this.localSepZ = tz;
          break;
        }
      }
    }
  }

  // 回傳真實固定步間內插係數（0..1）
  getAlpha() {
    return clamp(this.accumulator / FIXED_DT, 0, 1);
  }

  // 提供本地玩家的渲染修正量 =（固定步間內插偏移）+（平滑衰減的伺服器校正誤差）
  getRenderOffset(racerId) {
    if (racerId !== this.localPlayerId || !this.isPredicting) return null;
    const r = this.world.racers.find((x) => x.id === this.localPlayerId);
    if (!r) return null;

    const k = 1 - this.getAlpha();
    const prev = this.localPrev;
    const x = (prev ? (prev.x - r.x) * k : 0) + this.localErrX + this.localSepX;
    const z = (prev ? (prev.z - r.z) * k : 0) + this.localErrZ + this.localSepZ;
    const h = (prev ? wrapAngle(prev.heading - r.heading) * k : 0) + this.localErrH;
    const lean = (prev ? (prev.lean - r.lean) * k : 0) + this.localErrLean;
    const pitch = (prev ? (prev.pitch - r.pitch) * k : 0) + this.localErrPitch;
    const wobble = (prev ? (prev.wobble - r.wobble) * k : 0) + this.localErrWobble;
    const seatSpin = (prev ? (prev.seatSpin - r.seatSpin) * k : 0) + this.localErrSeatSpin;

    if (
      Math.abs(x) < 0.0005 && Math.abs(z) < 0.0005 && Math.abs(h) < 0.0005 &&
      Math.abs(lean) < 0.0005 && Math.abs(pitch) < 0.0005 &&
      Math.abs(wobble) < 0.0005 && Math.abs(seatSpin) < 0.0005
    ) {
      return null;
    }
    return { x, z, h, lean, pitch, wobble, seatSpin };
  }

  drainEvents() {
    const e = this.events;
    this.events = [];
    return e;
  }

  dispose() {
    this.running = false;
    this.pendingInputs = [];
    this.unsentInputs = [];
    this.snapshotBuffer = [];
    this.localPrev = null;
    if (this.unsubState) {
      this.unsubState();
      this.unsubState = null;
    }
  }
}
