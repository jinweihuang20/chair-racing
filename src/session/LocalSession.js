// 本地單機 Session：以固定時間步進推進 RaceWorld。
import { RaceWorld, FIXED_DT } from '../sim/world.js';

export class LocalSession {
  constructor(config, { localPlayerId = 'player' } = {}) {
    this.config = config;
    this.localPlayerId = localPlayerId;
    this.world = new RaceWorld(config);
    this.accumulator = 0;
    this.pendingInput = null;
    this.events = [];
    this.running = false;
    this.maxStepsPerFrame = 8;
  }

  start() { this.running = true; }

  submitLocalInput(input) { this.pendingInput = input; }

  update(frameDt) {
    if (!this.running) return;
    this.accumulator += Math.min(frameDt, 0.25);
    let steps = 0;
    while (this.accumulator >= FIXED_DT && steps < this.maxStepsPerFrame) {
      const inputs = {};
      if (this.pendingInput) inputs[this.localPlayerId] = this.pendingInput;
      const ev = this.world.step(inputs);
      for (const e of ev) this.events.push(e);
      this.accumulator -= FIXED_DT;
      steps++;
    }
    if (steps === this.maxStepsPerFrame) this.accumulator = 0;
  }

  getAlpha() { return Math.max(0, Math.min(1, this.accumulator / FIXED_DT)); }

  drainEvents() { const e = this.events; this.events = []; return e; }

  dispose() { this.running = false; }
}
