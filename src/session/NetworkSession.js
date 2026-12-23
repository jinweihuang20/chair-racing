// 多人連線 Session：本地預測 + 伺服器權威狀態校正 + 遠端選手平滑內插
import { RaceWorld, FIXED_DT } from '../sim/world.js';
import { sanitizeInput, emptyInput } from '../sim/inputs.js';

function lerpAngle(a, b, t) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

function inputsEqual(a, b) {
  return a.leftFoot === b.leftFoot && a.rightFoot === b.rightFoot && a.brake === b.brake && a.drift === b.drift;
}

export class NetworkSession {
  constructor(config, { client, localPlayerId, initialState = null }) {
    this.config = config;
    this.client = client;
    this.localPlayerId = localPlayerId;
    this.world = new RaceWorld(config);
    if (initialState) this.world.loadState ? null : null;
    if (initialState) this.world.applyNetState(initialState);

    this.running = false;
    this.accumulator = 0;
    this.seq = 0;
    this.pendingInputs = []; // { seq, input }
    this.latestInput = emptyInput();
    this.lastSentInput = emptyInput();
    this.ticksSinceSend = 0;
    this.events = [];

    // 遠端玩家平滑目標狀態
    this.remoteTargets = new Map();
    for (const r of this.world.racers) {
      if (r.id !== this.localPlayerId) {
        this.remoteTargets.set(r.id, { x: r.x, z: r.z, heading: r.heading });
      }
    }
    // 本地預測校正誤差平滑
    this.localErrX = 0;
    this.localErrZ = 0;
    this.localErrH = 0;

    this.unsubState = this.client.on('state', (msg) => this.handleServerState(msg));
  }

  start() { this.running = true; }

  submitLocalInput(input) {
    this.latestInput = sanitizeInput(input);
  }

  handleServerState(msg) {
    const s = msg.s;
    if (!s) return;
    if (msg.ev && msg.ev.length) {
      for (const e of msg.ev) this.events.push(e);
    }

    const w = this.world;
    w.tick = s.t;
    w.time = s.tm;
    w.phase = s.ph === 0 ? 'countdown' : s.ph === 1 ? 'racing' : 'finished';
    w.countdown = s.cd;
    w.finishTimer = s.ft;

    const ackSeq = msg.ack && this.localPlayerId ? (msg.ack[this.localPlayerId] || 0) : 0;

    for (const tuple of s.rs) {
      const id = tuple[0];
      const r = w.racers.find((x) => x.id === id);
      if (!r) continue;

      if (id === this.localPlayerId) {
        const oldX = r.x;
        const oldZ = r.z;
        const oldH = r.heading;

        // 應用伺服器權威狀態
        w.applyNetRacerTuple(r, tuple);

        // 只在比賽進行且未被 AI 代駕/未完賽時重放尚未確認的輸入
        if (w.phase === 'racing' && !r.isAI && !r.finished) {
          this.pendingInputs = this.pendingInputs.filter((p) => p.seq > ackSeq);
          const replayList = this.pendingInputs.slice(-24);
          for (const p of replayList) {
            r.input = sanitizeInput(p.input);
            w.integrate(r, FIXED_DT);
            w.resolveTrackBounds(r);
          }
          const dx = oldX - r.x;
          const dz = oldZ - r.z;
          let dh = oldH - r.heading;
          while (dh > Math.PI) dh -= Math.PI * 2;
          while (dh < -Math.PI) dh += Math.PI * 2;
          const dist = Math.hypot(dx, dz);
          if (dist < 2.2) {
            // 小誤差平滑吸收，避免畫面跳動
            this.localErrX = dx;
            this.localErrZ = dz;
            this.localErrH = dh;
          } else {
            // 大誤差直接校正
            this.localErrX = 0;
            this.localErrZ = 0;
            this.localErrH = 0;
          }
        } else {
          this.pendingInputs = [];
          this.localErrX = 0;
          this.localErrZ = 0;
          this.localErrH = 0;
        }
      } else {
        // 遠端玩家：更新目標狀態，位置交給 update() 平滑內插
        const dispX = r.x;
        const dispZ = r.z;
        const dispH = r.heading;
        w.applyNetRacerTuple(r, tuple);
        const dist = Math.hypot(r.x - dispX, r.z - dispZ);
        this.remoteTargets.set(id, { x: r.x, z: r.z, heading: r.heading });
        if (dist < 6 && w.phase !== 'finished') {
          r.x = dispX;
          r.z = dispZ;
          r.heading = dispH;
        }
      }
    }
    w.updatePositions();
  }

  update(frameDt) {
    if (!this.running) return;
    const w = this.world;
    const localRacer = w.racers.find((r) => r.id === this.localPlayerId);

    // 固定步長送出輸入並預測本地移動
    this.accumulator += Math.min(frameDt, 0.25);
    let steps = 0;
    while (this.accumulator >= FIXED_DT && steps < 6) {
      this.ticksSinceSend++;
      const changed = !inputsEqual(this.latestInput, this.lastSentInput);
      if (w.phase === 'racing' && localRacer && !localRacer.finished && !localRacer.isAI) {
        if (changed || this.ticksSinceSend >= 3) {
          this.seq++;
          const copy = { ...this.latestInput };
          this.client.sendInput(this.seq, copy);
          this.lastSentInput = copy;
          this.ticksSinceSend = 0;
          this.pendingInputs.push({ seq: this.seq, input: copy });
          if (this.pendingInputs.length > 60) this.pendingInputs.shift();
        }
        // 本地預測一小步
        localRacer.input = sanitizeInput(this.latestInput);
        w.integrate(localRacer, FIXED_DT);
        w.resolveTrackBounds(localRacer);
        w.updateVisualDynamics(localRacer, FIXED_DT);
      }
      this.accumulator -= FIXED_DT;
      steps++;
    }
    if (steps === 6) this.accumulator = 0;

    // 遠端玩家平滑內插往權威目標前進
    const blend = 1 - Math.exp(-Math.min(frameDt, 0.1) * 14);
    for (const r of w.racers) {
      if (r.id === this.localPlayerId) continue;
      const t = this.remoteTargets.get(r.id);
      if (!t) continue;
      r.x += (t.x - r.x) * blend;
      r.z += (t.z - r.z) * blend;
      r.heading = lerpAngle(r.heading, t.heading, blend);
    }

    // 平滑衰減本地校正誤差
    const errDecay = Math.exp(-Math.min(frameDt, 0.1) * 14);
    this.localErrX *= errDecay;
    this.localErrZ *= errDecay;
    this.localErrH *= errDecay;
  }

  getAlpha() { return 1; }

  getRenderOffset(racerId) {
    if (racerId !== this.localPlayerId) return null;
    if (Math.abs(this.localErrX) < 0.002 && Math.abs(this.localErrZ) < 0.002 && Math.abs(this.localErrH) < 0.002) return null;
    return { x: this.localErrX, z: this.localErrZ, h: this.localErrH };
  }

  drainEvents() {
    const e = this.events;
    this.events = [];
    return e;
  }

  dispose() {
    this.running = false;
    if (this.unsubState) {
      this.unsubState();
      this.unsubState = null;
    }
  }
}
