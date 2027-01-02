// 主選單「示範賽」運鏡（attract mode）：純展示用，AI 椅子在秋名山即時比賽，電影鏡頭輪流切換。
// 不寫入任何紀錄、幽靈、排行榜、統計或成就，也不播放踩地等音效；選單音樂維持原樣。
import * as THREE from 'three';
import { RaceWorld } from '../sim/world.js';
import { LocalSession } from '../session/LocalSession.js';
import { sanitizeCustom } from '../sim/chairs.js';

const DEMO_CHAIRS = [
  { chairType: 'gaming', wheel: 'racing', material: 'leather', color: '#7a1f1f', accent: '#111111', accessory: 'flag', backStyle: 'number', seatPad: 'racingTrim', helmet: 'fullFace', helmetColor: '#8f2424' },
  { chairType: 'gaming', wheel: 'standard', material: 'leather', color: '#1f3a6e', accent: '#c0c0c0', accessory: 'jet', backStyle: 'lumbar', helmet: 'openFace', helmetColor: '#1d3c6d' },
  { chairType: 'office', wheel: 'racing', material: 'fabric', color: '#d9a441', accent: '#222222', accessory: 'coffee', backStyle: 'headrest', helmet: 'pilot', helmetColor: '#5c4b3a' },
  { chairType: 'folding', wheel: 'grip', material: 'plastic', color: '#e8e4dc', accent: '#555555', accessory: 'duck', helmet: 'hardHat', helmetColor: '#e2b72b' },
  { chairType: 'office', wheel: 'standard', material: 'mesh', color: '#2f5d3a', accent: '#888888', accessory: 'cup', helmet: 'commuter', helmetColor: '#e6e4de' },
];

const SHOTS = ['lowChase', 'frontTrack', 'trackside', 'drone', 'orbit'];
const SHOT_FOV = { lowChase: 60, frontTrack: 50, trackside: 38, drone: 55, orbit: 46, reduced: 52 };

const lerp = (a, b, t) => a + (b - a) * t;
const damp = (rate, dt) => 1 - Math.exp(-rate * dt);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export class AttractMode {
  constructor({ renderer, scene, camera, raceRenderer, isMobile }) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.rr = raceRenderer;
    this.isMobile = !!isMobile;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.active = false;
    this.session = null;
    this.world = null;
    this.shotIdx = 0;
    this.shotT = 0;
    this.shotDur = 5.5;
    this.fade = 0; // 0 = 畫面正常，1 = 全黑
    this.fadePhase = 'in'; // in | hold | out | none
    this.pendingNext = null;
    this.camInit = false;
    this.time = 0;
    this.anchorS = 0;
    this.anchorSide = 1;
    this.restarting = false;
    this.savedPR = null;
    this.savedShadow = null;
    this._pos = new THREE.Vector3();
    this._look = new THREE.Vector3();
    this._smoothPos = new THREE.Vector3();
    this._smoothLook = new THREE.Vector3();

    const mk = (id, css) => { const el = document.createElement('div'); el.id = id; el.style.cssText = css; el.setAttribute('aria-hidden', 'true'); return el; };
    const base = 'position:fixed;left:0;right:0;pointer-events:none;z-index:1;background:#000;display:none;';
    this.barTop = mk('attractBarTop', base + 'top:0;height:5.2vh;');
    this.barBottom = mk('attractBarBottom', base + 'bottom:0;height:5.2vh;');
    this.fadeEl = mk('attractFade', 'position:fixed;inset:0;pointer-events:none;z-index:1;background:#000;opacity:0;display:none;');
    document.body.append(this.barTop, this.barBottom, this.fadeEl);
  }

  get chairCount() { return this.isMobile ? 3 : 5; }

  makeSession() {
    const racers = [];
    for (let i = 0; i < this.chairCount; i++) {
      racers.push({ id: 'demo' + i, name: 'DEMO', isAI: true, custom: sanitizeCustom({ ...DEMO_CHAIRS[i % DEMO_CHAIRS.length] }) });
    }
    const session = new LocalSession({ trackId: 'akina', direction: 'forward', racers, seed: (Math.random() * 1e9) | 0, difficulty: 'normal' }, { localPlayerId: 'demo0' });
    const w = session.world;
    w.phase = 'racing';
    w.countdown = 0;
    session.start();
    return session;
  }

  // 由 main.js 在環境鎖內呼叫；回傳是否成功開始
  async start() {
    if (this.active) return true;
    this.session = this.makeSession();
    this.world = this.session.world;
    this.rr.clear();
    await this.rr.load(this.world, { localPlayerId: 'demo0', shadows: !this.isMobile });
    if (this.isMobile) {
      this.savedPR = this.renderer.getPixelRatio();
      this.renderer.setPixelRatio(Math.min(this.savedPR, 1));
      this.renderer.setSize(innerWidth, innerHeight, false);
      if (this.rr.sun) { this.savedShadow = this.rr.sun.castShadow; this.rr.sun.castShadow = false; }
    }
    this.active = true;
    this.time = 0;
    this.shotIdx = Math.floor(Math.random() * SHOTS.length);
    this.beginShot(true);
    this.fade = 1;
    this.fadePhase = 'in';
    this.camInit = false;
    for (const el of [this.barTop, this.barBottom, this.fadeEl]) el.style.display = 'block';
    document.body.classList.add('attract-on');
    return true;
  }

  stop() {
    if (!this.active && !this.session) return;
    this.active = false;
    if (this.session) this.session.dispose();
    this.session = null;
    this.world = null;
    for (const el of [this.barTop, this.barBottom, this.fadeEl]) el.style.display = 'none';
    this.fadeEl.style.opacity = '0';
    document.body.classList.remove('attract-on');
    if (this.savedPR !== null) {
      this.renderer.setPixelRatio(this.savedPR);
      this.renderer.setSize(innerWidth, innerHeight, false);
      this.savedPR = null;
    }
    if (this.savedShadow !== null && this.rr.sun) { this.rr.sun.castShadow = this.savedShadow; }
    this.savedShadow = null;
    this.camera.fov = 62;
    this.camera.updateProjectionMatrix();
  }

  beginShot(first = false) {
    this.shotT = 0;
    this.shotDur = 4.5 + Math.random() * 2.2;
    const shot = this.shotName;
    const lead = this.lead();
    if (shot === 'trackside') {
      const tr = this.world.track;
      this.anchorS = clamp(lead.s + 26 + Math.random() * 10, 2, tr.length - 2);
      this.anchorSide = Math.random() < 0.5 ? -1 : 1;
    }
    this.camInit = false;
    if (first) this.camInit = false;
  }

  get shotName() { return this.reduced ? 'reduced' : SHOTS[this.shotIdx % SHOTS.length]; }

  lead() {
    let best = this.world.racers[0];
    for (const r of this.world.racers) if (r.progress > best.progress) best = r;
    return best;
  }

  // 賽道座標：s 沿線、lat 橫向（公尺），回傳世界座標與路面高度
  frame(s, lat, h) {
    const tr = this.world.track;
    s = clamp(s, 0, tr.length);
    const p = tr.pointAtS(s, lat);
    return { x: p.x, y: tr.heightAtS(s) + h, z: p.z, p };
  }

  computeShot(dt) {
    const tr = this.world.track;
    const lead = this.lead();
    const ls = lead.s;
    const hw = tr.halfWidth;
    const t = this.shotT;
    const shot = this.shotName;
    let cam, look, fov = SHOT_FOV[shot] || 52, rate = 3.2;
    if (shot === 'lowChase') {
      cam = this.frame(ls - 5.2, clamp(lead.trackLateral || 0, -hw * 0.5, hw * 0.5) * 0.6 + 0.5, 0.62);
      look = this.frame(ls + 7, 0, 0.9);
      fov = 60 + Math.min(6, Math.hypot(lead.vx, lead.vz) * 0.35);
      rate = 4.5;
    } else if (shot === 'frontTrack') {
      cam = this.frame(ls + 8.5, -hw * 0.35, 1.15);
      look = { x: lead.x, y: tr.heightAtS(ls) + 0.75, z: lead.z };
      rate = 4.0;
    } else if (shot === 'trackside') {
      cam = this.frame(this.anchorS, this.anchorSide * (hw + 0.3), 2.3);
      look = { x: lead.x, y: tr.heightAtS(ls) + 0.8, z: lead.z };
      rate = 2.6;
    } else if (shot === 'drone') {
      const side = Math.sin(t * 0.35) * hw * 0.6;
      cam = this.frame(ls - 10 + t * 1.2, side, 7.5 - t * 0.25);
      look = this.frame(ls + 10, 0, 0.5);
      rate = 2.2;
    } else if (shot === 'orbit') {
      const a = t * 0.42 + 0.6;
      const rad = 5.4;
      const back = -Math.cos(a) * rad, side = Math.sin(a) * rad * 0.8;
      cam = this.frame(ls + back, clamp((lead.trackLateral || 0) + side, -hw - 0.2, hw + 0.2), 1.9);
      look = { x: lead.x, y: tr.heightAtS(ls) + 0.7, z: lead.z };
      rate = 3.0;
    } else { // reduced motion：高處緩慢跟隨
      cam = this.frame(ls - 9, 0, 5.5);
      look = this.frame(ls + 8, 0, 0.6);
      rate = 1.2;
    }
    // 保底：鏡頭永遠高於該處路面
    const nr = tr.nearest(cam.x, cam.z, -1);
    const groundY = tr.heightAtS(nr.s);
    if (cam.y < groundY + 0.5) cam.y = groundY + 0.5;
    this._pos.set(cam.x, cam.y, cam.z);
    this._look.set(look.x, look.y, look.z);
    return { fov, rate };
  }

  async restartRace() {
    if (this.restarting || !this.active) return;
    this.restarting = true;
    const old = this.session;
    try {
      this.session = this.makeSession();
      this.world = this.session.world;
      if (old) old.dispose();
      await this.rr.load(this.world, { reuseEnv: true, localPlayerId: 'demo0' });
      if (this.isMobile && this.rr.sun) this.rr.sun.castShadow = false;
    } finally {
      this.restarting = false;
    }
  }

  update(dt) {
    if (!this.active || !this.world) return;
    dt = Math.min(dt, 0.05);
    this.time += dt;
    if (!this.restarting) {
      this.session.update(dt, () => this.rr.snapshot());
      this.session.drainEvents(); // 丟棄事件：不觸發音效或任何紀錄
    }
    const lead = this.lead();
    const tr = this.world.track;
    const nearEnd = lead.s > tr.length - 45 || this.world.phase === 'finished' || this.time > 150;

    // 鏡頭切換：淡出到黑 → 換鏡頭 → 淡入
    this.shotT += dt;
    if (!this.reduced && this.fadePhase === 'none' && (this.shotT > this.shotDur || nearEnd)) {
      this.fadePhase = 'out';
      this.pendingNext = nearEnd ? 'restart' : 'next';
    }
    if (this.reduced && nearEnd && this.fadePhase === 'none') { this.fadePhase = 'out'; this.pendingNext = 'restart'; }
    if (this.fadePhase === 'in') {
      this.fade = Math.max(0, this.fade - dt / 0.7);
      if (this.fade <= 0) this.fadePhase = 'none';
    } else if (this.fadePhase === 'out') {
      this.fade = Math.min(1, this.fade + dt / 0.45);
      if (this.fade >= 1) {
        if (this.pendingNext === 'restart') { this.time = 0; this.restartRace(); }
        else this.shotIdx = (this.shotIdx + 1) % SHOTS.length;
        this.pendingNext = null;
        this.beginShot();
        this.fadePhase = 'in';
      }
    }
    this.fadeEl.style.opacity = String(this.fade);

    // 椅子動畫與陰影跟著領先者
    this.rr.localPlayerId = lead.id;
    this.rr.update(dt, this.session.getAlpha(), 'race');
    this.rr.hideNearCamera('race');

    const { fov, rate } = this.computeShot(dt);
    const k = this.camInit ? damp(rate, dt) : 1;
    this._smoothPos.lerp(this._pos, k);
    this._smoothLook.lerp(this._look, this.camInit ? damp(rate * 1.3, dt) : 1);
    this.camInit = true;
    this.camera.position.copy(this._smoothPos);
    this.camera.lookAt(this._smoothLook);
    const targetFov = fov;
    if (Math.abs(this.camera.fov - targetFov) > 0.01) {
      this.camera.fov = lerp(this.camera.fov, targetFov, damp(1.5, dt));
      this.camera.updateProjectionMatrix();
    }
    this.renderer.render(this.scene, this.camera);
  }
}
