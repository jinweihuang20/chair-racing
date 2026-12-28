// 比賽模擬：固定時間步進、與渲染/輸入完全分離。
// 狀態可序列化（getState / loadState），方便之後做多人同步、回放或除錯。

import { Track, TRACKS, normalizeDirection } from './track.js';
import { deriveStats, sanitizeCustom, DEFAULT_CUSTOM } from './chairs.js';
import { sanitizeInput, emptyInput } from './inputs.js';
import { aiInput } from './ai.js';

export const FIXED_DT = 1 / 60;
export const SIM_VERSION = 3;

// ---- 淘汰生存賽（Elimination Survival）參數 ----
export const ELIM = {
  first: 22,     // 首輪寬限時間（秒）
  interval: 18,  // 後續每輪淘汰間隔（秒）
  toast: 2.5,    // 淘汰提示顯示秒數
};

export function isEliminationTrack(trackId) {
  const def = TRACKS[trackId];
  return !!(def && !def.open);
}

// ---- 踩地推進參數 ----
// 一次踩地：腳往前伸、踩到地面、把地面向前蹬（椅子往椅背方向前進）、再收回。
export const PUSH = {
  reach: 0.02,     // 伸出腳（秒）
  stroke: 0.0333333,    // 踩地往後蹬（秒）
  recover: 0.03,   // 收回腳（秒）
  cooldown: 1 / 60,  // 收回後同一隻腳再次踩地前的最短間隔
  sameFootPenalty: 0.5, // 連續用同一隻腳踩，力道打折（鼓勵左右交替）
  // ---- 雙腳轉向 ----
  // 每次踩地會讓椅子往「那隻腳」的方向轉：踩左腳往玩家左邊、踩右腳往玩家右邊（照玩家直覺）。
  // 左右交替時兩邊的轉向互相抵銷，大致直走；重複同一隻腳或某一腳踩得多就往那邊轉。
  turnKick: 1.3,       // 每次踩地加的角速度（rad/s），再乘上椅子的轉向性能
  turnDamp: 2.4,        // 角速度衰減（1/s）：一次踩地約轉 turnKick/turnDamp 弧度
  turnDriftDamp: 2.3,   // 漂移時衰減較慢，轉得更多
  turnMax: 3.4,         // 角速度上限（rad/s）
  turnSameFoot: 1.15,   // 連續同一隻腳時轉向稍強
  playerTurnMul: 0.5,   // 玩家（含阿殘）每次踩地的轉向衝量倍率：turnKick 1.3 × 0.5，單踩一腳約由 30 度降為 15 度；AI 不套用
  playerTurnMax: 1.7,   // 玩家（含阿殘）非漂移時的角速度上限（rad/s），為 turnMax 3.4 的一半，讓連續踩同一腳或阿殘按住單腳的持續轉向速度約減半；AI 仍用 turnMax
  yawFollow: 2.2,       // 滑行時速度方向逐漸跟上椅子朝向（1/s），放開腳後大致沿新方向前進
};
// ---- 漂移（賽車遊戲式甩尾，配合雙腳轉向）----
// 按住漂移（手機「漂移」鍵、空白鍵或 Shift）期間持續處於漂移狀態，直到放開為止；配合彎內側的腳：椅尾甩出，進入側滑，椅子朝向比行進方向轉得更多。
// 只按住漂移、還沒有腳的方向時先等待，椅子照一般方式行駛；腳給方向後開始側滑。
// 漂移中踩同一側（內側）的腳會加大滑移角，踩另一側的腳是反打，縮小滑移角。
// 放開漂移後恢復抓地，行進方向跟上椅子朝向，沿新方向駛出。
// 沒有最低速度限制；速度越低，能維持的滑移角自然越小。
export const DRIFT = {
  initAngle: 0.56,     // 起漂時的目標滑移角（rad，約 32°）
  kickAngle: 0.12,     // 漂移中每踩一次內側腳增加的目標滑移角
  counterAngle: 0.14,  // 每踩一次反打腳減少的目標滑移角
  minAngle: 0.10,
  maxAngle: 0.92,      // 目標滑移角上限（約 53°）
  fullSpeed: 7,        // 達到此速度（m/s）時可維持完整滑移角；更低時依速度比例縮小（連續變化，不是門檻）
  kickWindow: 0.22,    // 先踩腳、隨後在這段時間內按下漂移，也算入彎起漂（秒）
  yawGain: 14.0,       // 椅子朝向追向「行進方向＋目標滑移角」的速度（提高後實際滑移角更貼近目標，車頭更貼向彎內側）
  maxYaw: 4.2,
  grip: 3.6,           // 漂移中未壓腳時的側向抓地
  gripTight: 5.4,      // 漂移中長按內側腳時的側向抓地（髮夾彎可大幅收緊轉彎半徑、拉回內線）
  gripWide: 2.3,       // 漂移中按住外側（反打）腳時的側向抓地（適度放寬弧線，方便調整車線與銜接反彎）
  drag: 0.08,           // 漂移中額外的速度損耗
  slideKeep: 1.0,      // 漂移中側向滑動被抓地消耗掉的速度，按此比例補回總速度（0 = 不補，1 = 完全保留）
  exitTime: 0.45,      // 放開漂移後，抓地逐漸恢復的時間（秒）
  exitGrip: 4.5,
  releaseRate: 1.2,    // 漂移中兩腳都沒按（或兩腳同時按住）時，目標滑移角每秒收回的弧度（0.56 → 0.10 約 0.38 秒）
  counterHoldRate: 0.8, // 漂移中只持續按住反打腳時，目標滑移角每秒收回的弧度
  noseMax: 0.74,       // 漂移中左右腳能把車頭轉離行進方向的最大滑移角（rad，約 42.4°，接近最大轉向力峰值）
  noseRate: 2.7,       // 漂移中按住單腳時，車頭往該腳方向轉動的角速度（rad/s）
  noseReturn: 1.6,     // 漂移中兩腳都沒按或同時按住時，車頭朝行進方向收回的角速度（rad/s）
  noseAccel: 14,       // 車頭轉動角速度跟上目標的速度（1/s），避免突然跳動
  altSlip: 0.16,       // 漂移中左右腳交替狂按的判定：滑移角小於此值 × 速度比例（speed/fullSpeed）時，視為沒有真正側滑的「假漂移」
};
PUSH.baseDv = 1.3;     // 每次踩地增加的速度（m/s），乘上椅子的推力係數
PUSH.duration = PUSH.reach + PUSH.stroke + PUSH.recover;
// 碰撞/撞牆時加到晃動彈簧的速度上限（彈簧 k=60，衝量 1.3 約造成 0.15 弧度的擺幅）
export const WOBBLE_HIT_MAX = 1.3;

// 阿殘（自動油門）直線交替踩地參數：
// 每 15 步（0.25 秒，每秒 4 下、同側腳每 0.50 秒一次）交替踩左右腳。
// 單腳週期 0.50 秒略長於完整出腳動畫（pushVisual 0.42 秒），每次出腳以自然速度完整播放，不顯急促。
// 直線交替不施加單腳轉向衝量（避免椅子左右扭動），單下推力乘以 powerMul 以平順維持接近 4 成極速上限的巡航速度（避免過衝）。
export const AUTO_STRAIGHT = {
  intervalTicks: 15,
  powerMul: 1.2,
};

// ---- 甩尾集氣與氮氣加速 ----
// 玩家（含阿殘）側滑甩尾時集氣，集滿 1 瓶；最多存 2 瓶。已存滿 2 瓶時停止集氣，集氣條歸 0，畫面不會誤以為還能再存。
// 按下氮氣（只在按下的瞬間）且目前沒有在加速時，消耗 1 瓶並加速 nitroDuration 秒。
// 加速中再按不會消耗第二瓶，避免一次點擊或連點把兩瓶一起用掉；加速結束後要放開再按才能用下一瓶。
export const NITRO = {
  chargeTime: 3.0,     // 穩定甩尾集滿 1 瓶的基準時間（秒）；滑移角與速度越高集越快，實際約 2.6～3.3 秒
  minSpeed: 4.0,       // 低於此速度（m/s）的側滑不集氣
  maxBottles: 2,
  duration: 2.4,       // 一瓶氮氣的加速時間（秒）
  capMul: 1.32,        // 加速期間速度上限倍率（+32%），以該角色自己的上限為基準，阿殘也按他的 4 成上限等比提高
  accel: 9.0,          // 加速期間沿椅子前方的額外加速度（m/s²，以一般速度上限 24 m/s 為基準，依角色上限等比縮放）
  kick: 1.6,           // 啟動瞬間的前衝速度（m/s，同樣依角色上限等比縮放）
  refSpeed: 24,
};

// ---- AI 難度（只影響單機比賽的 AI 對手；多人補位 AI 固定使用「普通」）----
// skill：AI 目標速度 = 自身上限 × skill；corner：過彎目標速度倍率；pace：踩地節奏快慢（越大越慢）；
// driftCurv：前方彎道曲率達到此值才飄移集氣（越小越常飄移）；drift：是否會飄移集氣；nitroDelay：直線上拿到氮氣後多久放出（秒，Infinity = 不用氮氣）。
export const AI_DIFFICULTY = {
  easy:   { label: '簡單', skill: 0.88, corner: 0.92, pace: 0.10, drift: false, driftCurv: 0.05,  nitroDelay: Infinity },
  normal: { label: '普通', skill: 1.00, corner: 1.00, pace: 0.00, drift: true,  driftCurv: 0.035, nitroDelay: 0.7 },
  hard:   { label: '困難', skill: 1.05, corner: 1.08, pace: 0.00, drift: true,  driftCurv: 0.022, nitroDelay: 0.12 },
};
export const DEFAULT_AI_DIFFICULTY = 'normal';
export function normalizeDifficulty(d) {
  return d === 'easy' || d === 'hard' || d === 'normal' ? d : DEFAULT_AI_DIFFICULTY;
}

// ---- 尾流（Slipstream）----
// 跟在另一位選手正後方一段時間後，得到小幅加速。判定範圍與畫面尾流氣流線一致：
// 對方在前方 2.2～14 m、橫向偏移 < 1.4 m、自身速度 > 8.5 m/s。
export const SLIPSTREAM = {
  minAhead: 2.2,
  maxAhead: 14.0,
  maxLat: 1.4,
  minSpeed: 8.5,
  chargeTime: 1.0,     // 持續跟在後方這麼久（秒）才開始加速
  decay: 2.0,          // 離開尾流後，累積時間每秒倒退的倍率
  accel: 2.6,          // 尾流中的額外加速度（m/s²，以一般速度上限 24 m/s 為基準，依角色上限等比縮放）
  capMul: 1.06,        // 尾流中的速度上限倍率（+6%），以該角色自己的上限為基準
  refSpeed: 24,
};

// ---- 飄移出彎加速 ----
// 玩家放開飄移時，若這次飄移中「真正側滑」（滑移角夠大）的時間夠長，給一段短暫加速。
// 按住飄移左右腳交替狂按時滑移角很小，不會累積；連續小飄移也不會觸發，且有冷卻時間。
export const EXIT_BOOST = {
  minSlip: 0.24,       // 滑移角至少這麼大（rad，約 14°，再乘上速度比例 speed/fullSpeed）才算真正側滑
  minTime: 0.9,        // 這次飄移中真正側滑累積至少這麼久（秒）
  duration: 0.8,       // 出彎加速時間（秒）
  kick: 0.9,           // 放開瞬間的前衝速度（m/s，依角色上限等比縮放）
  accel: 4.5,          // 加速期間的額外加速度（m/s²，依角色上限等比縮放）
  capMul: 1.10,        // 加速期間速度上限倍率（+10%）
  cooldown: 1.5,       // 兩次出彎加速之間至少間隔（秒）
  refSpeed: 24,
};

// ---- 完美起步 ----
// 起跑前後的判定時間：GO 前 before 秒內，或 GO 後 after 秒內。
// 左右腳都要在這段時間附近「按下」（按下的瞬間），而且兩腳按下的時間差不超過 together 秒。
// 從倒數一開始就一直按住雙腳不算：按住不會產生新的按下瞬間。
export const START_BOOST = {
  before: 0.35,
  after: 0.28,
  together: 0.12,
  impulse: 3.4,        // 起步瞬間增加的前進速度（m/s，以一般速度上限 24 m/s 為基準，依角色上限等比縮放）
  duration: 1.1,       // 起步後的短暫加速時間（秒）
  accel: 5.0,          // 短暫加速期間的額外加速度（m/s²，同樣等比縮放）
  capMul: 1.18,        // 短暫加速期間的速度上限倍率
  refSpeed: 24,
};

// ---- 倒車（後退鍵）----
// 按住倒車（鍵盤 ↓ / S、手機「倒車」鍵）：前進中先平順煞車到接近停止，停下後沿椅背反方向（-heading）慢慢倒退，
// 上限 REVERSE.cap；倒退中按左右腳只轉向、不往前推進，方便從牆邊或髮夾彎倒出來。
export const REVERSE = {
  brakeDecel: 14,      // 前進中按住倒車的減速度（m/s²）
  switchSpeed: 0.6,    // 前進速度低於此值（m/s）後開始往後倒
  accel: 3.2,          // 倒退加速度（m/s²），像用腳往後蹬，溫和可控
  cap: 3.8,            // 倒退速度上限（m/s）
  turnKick: 1.1,       // 倒退中每踩一次左右腳的轉向衝量（rad/s）
};

// ---- 手動復位（帶懲罰）----
// 玩家按下復位（鍵盤 R、手機「復位」鍵）時，把椅子放回賽道中線並朝正前方，
// 速度歸零並鎖定 RESET.penalty 秒不能推進，作為公平的時間懲罰。復位不會讓進度前進。沒有自動復位。
export const RESET = {
  penalty: 1.2,          // 復位後鎖定推進的秒數
  toast: 1.6,            // 復位提示持續秒數
  nitroPenalty: 0.25,    // 復位時扣除目前氮氣集氣條的比例
  backOffset: 2.0,       // 單程賽道復位時往後退的距離（公尺），絕不往前
};

const AI_NAMES = ['阿強', '小美', '課長', '總務阿姨', '工讀生'];
const AI_PRESETS = [
  { chairType: 'gaming', wheel: 'racing', material: 'leather', color: '#7a1f1f', accent: '#111111', accessory: 'flag', backStyle: 'number', seatPad: 'racingTrim', riderColor: '#222226', pantsColor: '#1f2328', shoesColor: '#8a2c2c', helmet: 'fullFace', helmetColor: '#8f2424', victoryPose: 'driftShow' },
  { chairType: 'office', wheel: 'standard', material: 'mesh', color: '#2b2f36', accent: '#888888', accessory: 'cup', backStyle: 'headrest', seatPad: 'gel', riderColor: '#b5483a', pantsColor: '#2a2f38', helmet: 'commuter', helmetColor: '#e6e4de', victoryPose: 'nod' },
  { chairType: 'folding', wheel: 'grip', material: 'plastic', color: '#d8d2c4', accent: '#555555', accessory: 'duck', backStyle: 'standard', seatPad: 'memory', riderColor: '#3d6b4a', helmet: 'hardHat', helmetColor: '#e2b72b', victoryPose: 'bounce' },
  { chairType: 'gaming', wheel: 'standard', material: 'leather', color: '#1f3a6e', accent: '#c0c0c0', accessory: 'jet', backStyle: 'lumbar', seatPad: 'standard', riderColor: '#c9a23a', pantsColor: '#263a52', helmet: 'openFace', helmetColor: '#1d3c6d', victoryPose: 'spin' },
  { chairType: 'office', wheel: 'racing', material: 'fabric', color: '#4a4a4f', accent: '#222222', accessory: 'coffee', backStyle: 'headrest', seatPad: 'standard', riderColor: '#6a4a7a', shoesColor: '#5a3a24', helmet: 'pilot', helmetColor: '#5c4b3a', victoryPose: 'leanBack' },
];

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function angDiff(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return d;
}

// 可重現的偽隨機（多人時所有端可用相同種子）
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class RaceWorld {
  /**
   * @param {object} config
   * @param {string} config.trackId
   * @param {Array<{id:string,name:string,isAI:boolean,custom:object}>} config.racers
   * @param {number} [config.laps]
   * @param {number} [config.seed]
   */
  constructor(config) {
    this.config = JSON.parse(JSON.stringify(config));
    const def = TRACKS[config.trackId] || TRACKS.office;
    // 單程賽道（秋名、赤城）：正向 = 地圖 START→FINISH，反向 = FINISH→START；固定只跑一趟
    this.direction = normalizeDirection(def.id, config.direction);
    this.track = new Track(def, 40, { direction: this.direction });
    this.open = this.track.open;
    this.mode = (config.mode === 'elimination' || config.elimination) && !this.open ? 'elimination' : 'race';
    this.isElimination = this.mode === 'elimination';
    this.laps = this.isElimination ? 99 : (this.open ? 1 : (config.laps || def.laps));
    this.elimTimer = this.isElimination ? (config.elimFirst ?? ELIM.first) : 0;
    this.elimInterval = this.isElimination ? (config.elimInterval ?? ELIM.interval) : 0;
    this.elimRound = this.isElimination ? 1 : 0;
    this.elimLog = [];
    this.lastEliminated = null;
    this.multiplayer = !!config.multiplayer;
    this.finishGrace = config.finishGrace ?? 15; // 第一名抵達終點後，最多再等這麼多秒就強制結算
    this.seed = config.seed ?? 12345;
    this.rng = mulberry32(this.seed);
    this.tick = 0;
    this.time = 0;           // 比賽時間（起步後）
    this.phase = 'countdown'; // countdown | racing | finished
    this.countdown = 3.6;
    this.finishTimer = 0;
    this.events = [];        // 本步產生的事件（碰撞、過檢查點…），渲染層可拿來播音效/特效
    this.racers = config.racers.map((rc, i) => this.makeRacer(rc, i));
    // AI 難度：單機依設定；多人補位 AI 固定「普通」。在所有選手建立後才套用，不影響原本的隨機序列（車道、起步節奏）。
    this.difficulty = this.multiplayer ? DEFAULT_AI_DIFFICULTY : normalizeDifficulty(config.difficulty);
    for (const r of this.racers) {
      if (!r.isAI) continue;
      const d = AI_DIFFICULTY[this.difficulty];
      // 保留原本 0.97～1.00 的個體差異；「普通」的 skill 1.0 時與原本完全相同
      r.aiSkill = r.aiSkill * d.skill;
      r.aiLatAccel *= d.corner;
      r.aiPace = d.pace;
      r.aiDrift = d.drift;
      r.aiDriftCurv = d.driftCurv;
      r.aiNitroDelay = d.nitroDelay;
    }
    this.placeOnGrid();
  }

  static singlePlayerConfig({ trackId, custom, opponents = 5, seed, difficulty }) {
    const racers = [{ id: 'player', name: '你', isAI: false, custom: sanitizeCustom(custom || DEFAULT_CUSTOM) }];
    for (let i = 0; i < opponents; i++) {
      racers.push({ id: 'ai' + i, name: AI_NAMES[i % AI_NAMES.length], isAI: true, custom: sanitizeCustom(AI_PRESETS[i % AI_PRESETS.length]) });
    }
    return { trackId, racers, seed, difficulty: normalizeDifficulty(difficulty) };
  }

  makeRacer(rc, i) {
    const custom = sanitizeCustom(rc.custom);
    const stats = deriveStats(custom);
    return {
      id: rc.id, index: i, name: rc.name, isAI: !!rc.isAI, isBotFill: !!rc.isBotFill, disconnected: !!rc.disconnected, custom, stats,
      x: 0, z: 0, heading: 0, vx: 0, vz: 0, vf: 0, vl: 0, ax: 0, prevVf: 0, yawRate: 0,
      // 視覺用的動態（由模擬計算，保持確定性）
      yawVis: 0, lean: 0, pitch: 0, wobble: 0, wobbleV: 0, seatSpin: 0,
      wheelSpin: 0, steerVis: 0,
      // 賽程
      s: 0, trackIndex: -1, trackLateral: 0, cpNext: 1, lap: 0, progress: 0,
      lapStartTime: 0, lastLap: 0, bestLap: 0, finished: false, finishTime: 0, position: i + 1,
      offTrack: false, hitWall: 0, collisionImpulse: 0, driftAmount: 0,
      input: emptyInput(),
      // 踩地狀態（每隻腳：-1 表示閒置，否則為這次踩地經過的秒數）
      pushL: -1, pushR: -1, pushLCd: 0, pushRCd: 0, pushPowL: 0, pushPowR: 0,
      prevLeftFoot: 0, prevRightFoot: 0, lastFoot: 0, pushCount: 0, lastPushPower: 0,
      lastPushDrift: 0, // 上一次踩地時是否按住漂移（判定漂移中左右交替狂按用）
      altDriftChain: 0, // 漂移中、滑移角很小的左右交替連續次數
      // 漂移狀態：driftActive 是否正在側滑、driftSide 側滑方向（1 左、-1 右）、driftTarget 目標滑移角
      driftActive: 0, driftSide: 0, driftTarget: 0, driftRecover: 0, prevDrift: 0,
      kickSide: 0, kickAge: 99, // 最近一次踩地的方向與經過時間（起漂判定用）
      // 氮氣：nitroCharge 集氣條 0..1、nitroCount 已存瓶數 0..2、nitroTimer 加速剩餘秒數、prevNitro 上一步是否按住氮氣
      nitroCharge: 0, nitroCount: 0, nitroTimer: 0, prevNitro: 0,
      nitroOver: 0, // 用過氮氣且速度仍高於目前上限：期間把側向分量裡的超速收回
      // 完美起步：startPrevL/R 起跑判定用的上一步左右腳、startEdgeL/R 距離該腳最近一次按下的秒數
      perfectStartTimer: 0, perfectStarted: 0, perfectLaunchPending: 0, startPrevL: 0, startPrevR: 0, startEdgeL: 99, startEdgeR: 99,
      footTurn: 0, // 最近一次踩地加的角速度方向：1 左腳（畫面往左）、-1 右腳（畫面往右）、0 無
      aiFoot: 0, aiHold: 0, aiTimer: 0.1 + this.rng() * 0.2,
      aiSkill: 0.97 + this.rng() * 0.03, aiLane: (this.rng() - 0.5) * this.track.halfWidth * 0.9,
      aiLatAccel: 20 + this.rng() * 4, stuckTime: 0, wrongWay: false,
      // 倒車與手動復位：stuckTimer 保留欄位（固定 0，維持網路快照欄位配置）、resetPenaltyTimer 復位後鎖定剩餘秒數、
      // justResetTimer 復位提示剩餘秒數、resetCount 本場復位次數
      stuckTimer: 0, resetPenaltyTimer: 0, justResetTimer: 0, resetCount: 0, reversing: 0, prevReset: 0,
      // 淘汰生存賽狀態
      eliminated: false, elimRank: 0,
      // 尾流：slipTime 持續跟在後方的累積秒數、slipDraft 目前是否在別人後方（0..1 強度）、slipBoost 尾流加速是否生效
      slipTime: 0, slipDraft: 0, slipBoost: 0,
      // 飄移出彎加速：driftGoodTime 本次飄移真正側滑的累積秒數、driftPeakSlip 本次飄移最大滑移角、
      // exitBoostTimer 出彎加速剩餘秒數、exitBoostCd 冷卻剩餘秒數
      driftGoodTime: 0, driftPeakSlip: 0, exitBoostTimer: 0, exitBoostCd: 0,
      aiNitroWait: 0, // AI 在直線上準備放氮氣的等待時間
    };
  }

  placeOnGrid() {
    const t = this.track;
    this.racers.forEach((r, i) => {
      const row = Math.floor(i / 2), col = i % 2;
      // 單程賽道的起跑格排在起點線之後，全部位於賽道內
      const s = this.open ? 4 + row * 3.6 : t.length - 6 - row * 3.6;
      const lat = (col === 0 ? -1 : 1) * t.halfWidth * 0.42;
      const p = t.pointAtS(s, lat);
      r.x = p.x; r.z = p.z; r.heading = p.heading;
      const n = t.nearest(r.x, r.z);
      r.s = n.s; r.trackIndex = n.index; r.trackLateral = n.lateral;
      r.cpNext = 1; r.lap = 0;
      r.progress = this.open ? n.s : n.s - t.length; // 環狀賽道起跑線前為負
    });
    this.updatePositions();
  }

  /**
   * 推進一個固定步。
   * @param {Record<string, object>} inputsById 以 racer id 為鍵的輸入；AI 會忽略。
   */
  step(inputsById = {}) {
    const dt = FIXED_DT;
    this.events = [];
    this.tick++;

    if (this.phase === 'countdown') {
      const before = Math.ceil(this.countdown - 0.6);
      this.countdown -= dt;
      const after = Math.ceil(this.countdown - 0.6);
      if (after < before && after >= 0) this.events.push({ type: 'countdown', value: after });
      if (this.countdown <= 0.6) {
        this.phase = 'racing';
        this.events.push({ type: 'go' });
      }
    } else if (this.phase === 'racing' || this.phase === 'finished') {
      this.time += dt;
    }

    const locked = this.phase === 'countdown';
    for (const r of this.racers) {
      let inp;
      if (locked) inp = emptyInput();
      else if (r.eliminated) inp = emptyInput(); // 已淘汰選手不再加速，自然滑行退場
      else if (r.finished) inp = this.cruiseInput(r); // 完賽後自動慢慢踩
      else if (r.isAI) inp = aiInput(this, r);
      else inp = inputsById[r.id];
      r.input = sanitizeInput(inp);
      // 倒數期間椅子不會移動，但完美起步要看玩家實際的左右腳（含 GO 前的按下瞬間）
      if (!r.isAI) this.updatePerfectStart(r, locked ? sanitizeInput(inputsById[r.id]) : r.input, dt);
      // 倒數期間輸入會被清空，另外記下實際是否按住復位，避免倒數時按住的復位在 GO 後被當成新的按下
      if (locked && !r.isAI) r.countdownResetHeld = sanitizeInput(inputsById[r.id]).reset;
      this.integrate(r, dt);
      this.updateNitroCharge(r, dt);
    }
    this.updateSlipstream(dt);

    this.resolveChairCollisions();
    for (const r of this.racers) {
      if ((r.resetPenaltyTimer || 0) > 0 && this.phase === 'racing') this.holdResetPenalty(r);
      this.resolveTrackBounds(r, dt);
      if ((r.resetPenaltyTimer || 0) > 0 && this.phase === 'racing') this.holdResetPenalty(r);
      this.updateAutoReset(r, dt);
      this.updateProgress(r, dt);
      this.updateVisualDynamics(r, dt);
    }
    this.updatePositions();

    if (this.phase === 'racing') {
      if (this.isElimination) {
        this.updateElimination(dt);
      } else {
        const allDone = this.racers.every((r) => r.finished);
        // 第一名（不論是玩家或 AI）抵達終點就開始結算倒數；時間到仍未完賽者維持未完賽並強制結算。
        // 單機與多人都一樣，多人由伺服器的模擬判定，所有客戶端同時進入結算。
        const anyFinished = this.racers.some((r) => r.finished);
        if (anyFinished) this.finishTimer += dt;
        if (allDone || (anyFinished && this.finishTimer >= this.finishGrace)) {
          this.phase = 'finished';
          this.events.push({ type: 'raceEnd' });
        }
      }
    } else if (this.lastEliminated && this.lastEliminated.timer > 0) {
      this.lastEliminated.timer = Math.max(0, this.lastEliminated.timer - dt);
    }
    return this.events;
  }

  // 完賽後：慢慢左右交替踩，滑向終點後停下
  cruiseInput(r) {
    const inp = emptyInput();
    const slot = Math.floor(this.time / 0.9);
    if ((r.vf || 0) < 5 && this.time - slot * 0.9 < 0.05) {
      if (slot % 2 === 0) inp.leftFoot = 1; else inp.rightFoot = 1;
    }
    return inp;
  }

  // 更新兩隻腳的踩地狀態，回傳這一步增加的前進速度
  updateFeet(r, inp, dt, vf, surfaceGrip) {
    let dv = 0;
    const feet = [
      { key: 'L', held: inp.leftFoot, prev: r.prevLeftFoot },
      { key: 'R', held: inp.rightFoot, prev: r.prevRightFoot },
    ];
    // 煞車時腳踩住地面，不能推進
    const canStart = inp.brake <= 0 && !inp.reverse && vf >= -0.5;
    for (const f of feet) {
      const pk = 'push' + f.key, ck = 'push' + f.key + 'Cd';
      if (r[ck] > 0) r[ck] -= dt;
      if (r[pk] >= 0) {
        const before = r[pk];
        r[pk] += dt;
        // 蹬地階段：平均分配這次踩地的速度增量
        const s0 = PUSH.reach, s1 = PUSH.reach + PUSH.stroke;
        const a = clamp(before, s0, s1), b = clamp(r[pk], s0, s1);
        if (b > a) dv += r['pushPow' + f.key] * ((b - a) / PUSH.stroke);
        if (r[pk] >= PUSH.duration) { r[pk] = -1; r[ck] = PUSH.cooldown; }
      } else if (f.held && !f.prev && inp.reverse && this.phase === 'racing' && !r.finished && !(r.resetPenaltyTimer > 0)) {
        // 倒車中踩左右腳：只轉向、不推進（倒退時 integrate 會把轉向左右反轉，和倒車直覺一致）
        const side = f.key === 'L' ? 1 : -1;
        const turnScale = clamp(r.stats.turnRate / 2.3, 0.7, 1.3);
        r.yawRate = (r.yawRate || 0) + side * REVERSE.turnKick * (r.isAI ? 1 : PUSH.playerTurnMul) * turnScale;
        r.footTurn = side;
        r.lastFoot = f.key === 'L' ? 1 : 2;
      } else if (f.held && !f.prev && r[ck] <= 0 && canStart) {
        r[pk] = 0;
        const footId = f.key === 'L' ? 1 : 2;
        const same = r.lastFoot === footId;
        const prevFootId = r.lastFoot;
        r.lastFoot = footId;
        const st = r.stats;
        const speedRatio = clamp(Math.max(vf, 0) / st.maxSpeed, 0, 1.3);
        // 速度越快，腳相對地面的速度差越小，每次踩地的效果越弱
        let power = PUSH.baseDv * st.pushMul * (1 - 0.72 * speedRatio * speedRatio) * surfaceGrip;
        if (same) power *= PUSH.sameFootPenalty;
        if (inp.autoStraight) {
          // 自動油門直線交替：只產生自然交替的推進與腿部動作，不施加左右轉向衝量也不觸發起漂方向，避免椅子左右扭動
          power *= AUTO_STRAIGHT.powerMul;
          r.footTurn = 0;
        } else {
          // 轉向：heading 增加時，追尾相機畫面上看起來是往左（相機看向 +Z 時畫面右邊是世界 -X）。
          // 所以左腳給 +1（畫面上往玩家左邊）、右腳給 -1（畫面上往玩家右邊）。
          const side = f.key === 'L' ? 1 : -1;
          const turnScale = clamp(st.turnRate / 2.3, 0.7, 1.3);
          r.yawRate = (r.yawRate || 0) + side * PUSH.turnKick * (r.isAI ? 1 : PUSH.playerTurnMul) * turnScale * (same ? PUSH.turnSameFoot : 1);
          r.footTurn = side;
          // 記錄這一步的踩地方向（雙腳同時踩則互相抵銷）
          r.stepKick = (r.stepKick || 0) + side;
        }
        // 雙腳同時踩：每隻腳的力道略減（總和仍比單腳大，但不如交替有效率）
        // 漂移中左右腳交替狂按：上一次踩地也在按住漂移期間、這次換另一隻腳，且椅子其實沒有側滑（滑移角很小）時，
        // 這次踩地不出推力。左右交替會讓車頭左右擺動互相抵銷，滑移角一直很小，卻仍維持漂移狀態並靠連續踩地保持高速；
        // 真正的甩尾（同一側腳連續踩或按住）滑移角大，反打腳也發生在滑移角大的時候，都不受影響。
        let altDrift = false;
        let smallOpp = false;
        if (inp.drift && !r.isAI && prevFootId && !same && r.lastPushDrift) {
          const psp = Math.hypot(r.vx, r.vz);
          const pslip = psp > 0.05 ? Math.abs(angDiff(r.heading, Math.atan2(r.vx, r.vz))) : 0;
          const pscale = clamp(psp / DRIFT.fullSpeed, 0, 1);
          if (pslip < DRIFT.altSlip * pscale) smallOpp = true;
        }
        // 起漂或換邊的第一次反向踩地仍保留推力；只有滑移角一直很小卻連續左右交替，才視為狂按假漂移。
        if (smallOpp) {
          r.altDriftChain = (r.altDriftChain || 0) + 1;
          if (r.altDriftChain >= 2) altDrift = true;
        } else {
          r.altDriftChain = 0;
        }
        r['pushPow' + f.key] = altDrift ? 0 : Math.max(0.2, power);
        r.lastPushDrift = inp.drift ? 1 : 0;
        r.pushCount++;
        this.events.push({ type: 'push', id: r.id, foot: f.key, power });
      }
    }
    // 同時踩兩腳時稍微打折
    if (r.pushL >= 0 && r.pushR >= 0 && Math.abs(r.pushL - r.pushR) < 0.06) dv *= 0.8;
    r.prevLeftFoot = inp.leftFoot ? 1 : 0;
    r.prevRightFoot = inp.rightFoot ? 1 : 0;
    return dv;
  }

  // 自動油門角色（例如「阿殘」）：依玩家的方向輸入自動產生與實際按腳一致的踩地脈衝。
  // - 煞車或倒退時不自動推進，雙腳維持煞車動作。
  // - 漂移中（按住漂移鍵）：完全交回玩家實際的左右腳輸入，與一般角色一致（不自動連踩、不自動交替踩）。
  //   避免連踩單腳把滑移角瞬間拉到上限，也避免側滑時自動推進把椅子往彎外拋；
  //   按住左/右腳決定起漂方向，放開再按同側腳加深、另一側反打，放開漂移後立即恢復自動油門。
  // - 單按左腳（左轉）：左腳持續自動踩地（畫面左轉，僅左腳出腳）。
  // - 單按右腳（右轉）：右腳持續自動踩地（畫面右轉，僅右腳出腳）。
  // - 未按或雙腳同時按（直線）：依固定節奏（每 0.25 秒一次，同側腳 0.50 秒一次）左右交替踩地，
  //   並標記 autoStraight 讓 updateFeet 取消單腳轉向衝量、保持直行。
  resolveFootInput(r, inp, dt, vf) {
    if (!r.stats.autoThrottle || r.isAI || this.phase !== 'racing' || r.finished) return inp;
    if (inp.drift) return inp;
    if (inp.reverse) {
      // 倒車中：不自動推進，左右腳交回玩家，只用來轉向
      return { leftFoot: inp.leftFoot ? 1 : 0, rightFoot: inp.rightFoot ? 1 : 0, brake: inp.brake, drift: inp.drift, nitro: inp.nitro, reverse: 1 };
    }
    if (inp.brake > 0 || vf < -0.5) {
      return { leftFoot: 0, rightFoot: 0, brake: inp.brake, drift: inp.drift };
    }
    const wantL = !!inp.leftFoot && !inp.rightFoot;
    const wantR = !!inp.rightFoot && !inp.leftFoot;
    const readyL = r.pushL < 0 && r.pushLCd - dt <= 1e-6;
    const readyR = r.pushR < 0 && r.pushRCd - dt <= 1e-6;
    let leftFoot = 0;
    let rightFoot = 0;
    let autoStraight = false;
    if (wantL) {
      if (readyL && !r.prevLeftFoot) leftFoot = 1;
    } else if (wantR) {
      if (readyR && !r.prevRightFoot) rightFoot = 1;
    } else {
      autoStraight = true;
      const stepIdx = Math.round(this.time / FIXED_DT);
      if (stepIdx >= 1 && (stepIdx - 1) % AUTO_STRAIGHT.intervalTicks === 0) {
        const nextFoot = r.lastFoot === 1 ? 2 : 1;
        if (nextFoot === 1 && readyL && !r.prevLeftFoot) leftFoot = 1;
        else if (nextFoot === 2 && readyR && !r.prevRightFoot) rightFoot = 1;
      }
    }
    return { leftFoot, rightFoot, brake: inp.brake, drift: inp.drift, autoStraight };
  }


  // 完美起步判定。raw 是玩家實際輸入（倒數期間也一樣）。
  updatePerfectStart(r, raw, dt) {
    const L = raw.leftFoot ? 1 : 0;
    const R = raw.rightFoot ? 1 : 0;
    r.startEdgeL = (r.startEdgeL ?? 99) + dt;
    r.startEdgeR = (r.startEdgeR ?? 99) + dt;
    if (L && !r.startPrevL) r.startEdgeL = 0;
    if (R && !r.startPrevR) r.startEdgeR = 0;
    r.startPrevL = L;
    r.startPrevR = R;
    if (this.phase !== 'countdown' && (r.perfectStartTimer || 0) > 0) r.perfectStartTimer = Math.max(0, r.perfectStartTimer - dt);
    if (r.perfectLaunchPending && this.phase === 'racing') this.applyPerfectLaunch(r);
    if (r.perfectStarted || r.finished) return;
    let inWindow = false;
    if (this.phase === 'countdown') {
      const untilGo = this.countdown - 0.6;
      inWindow = untilGo > 0 && untilGo <= START_BOOST.before + 1e-9;
    } else if (this.phase === 'racing') {
      inWindow = this.time <= START_BOOST.after + 1e-9;
    }
    if (!inWindow || !L || !R) return;
    if (r.startEdgeL > START_BOOST.together + 1e-9 || r.startEdgeR > START_BOOST.together + 1e-9) return;
    // 兩腳的按下瞬間至少有一個落在判定時間內（較晚按下的那一腳）
    const latestEdge = Math.min(r.startEdgeL, r.startEdgeR);
    if (this.phase === 'racing' && this.time - latestEdge > START_BOOST.before + START_BOOST.after) return;
    r.perfectStarted = 1;
    r.perfectStartTimer = START_BOOST.duration;
    if (this.phase === 'countdown') {
      // GO 前觸發：先記下，等出發那一步才給初速，倒數期間椅子仍停在起跑格
      r.perfectLaunchPending = 1;
    } else {
      this.applyPerfectLaunch(r);
    }
    this.events.push({ type: 'perfectStart', id: r.id });
  }

  applyPerfectLaunch(r) {
    r.perfectLaunchPending = 0;
    const scale = r.stats.maxSpeed / START_BOOST.refSpeed;
    const fx = Math.sin(r.heading), fz = Math.cos(r.heading);
    r.vx += fx * START_BOOST.impulse * scale;
    r.vz += fz * START_BOOST.impulse * scale;
  }

  // 甩尾集氣：側滑中、速度足夠、沒煞車、沒離開賽道時累積。
  updateNitroCharge(r, dt) {
    if (this.phase !== 'racing' || r.finished) return;
    if ((r.nitroCount || 0) >= NITRO.maxBottles) { r.nitroCharge = 0; return; }
    const sliding = !!r.driftActive && !!r.driftSide;
    const speed = Math.hypot(r.vx, r.vz);
    if (!sliding || speed < NITRO.minSpeed || (r.input && r.input.brake > 0) || r.offTrack) return;
    const velH = Math.atan2(r.vx, r.vz);
    const slip = Math.abs(angDiff(r.heading, velH));
    const slipK = 0.92 + 0.08 * clamp(slip / 0.45, 0, 1);
    const spdK = 0.92 + 0.08 * clamp(speed / 12, 0, 1);
    r.nitroCharge = (r.nitroCharge || 0) + (slipK * spdK / NITRO.chargeTime) * dt;
    if (r.nitroCharge >= 1 - 1e-9) {
      r.nitroCount = (r.nitroCount || 0) + 1;
      r.nitroCharge = r.nitroCount >= NITRO.maxBottles ? 0 : Math.max(0, r.nitroCharge - 1);
      this.events.push({ type: 'nitroReady', id: r.id, count: r.nitroCount });
    }
  }

  integrate(r, dt) {
    const st = r.stats;
    const inp = r.input;
    const fx = Math.sin(r.heading), fz = Math.cos(r.heading);
    const rx = fz, rz = -fx; // 右側向量
    let vf = r.vx * fx + r.vz * fz;
    let vl = r.vx * rx + r.vz * rz;
    const speed = Math.hypot(r.vx, r.vz);

    // 路面：離開賽道的草地/邊緣會變慢
    const surfaceGrip = r.offTrack ? 0.55 : 1;

    // 雙腳踩地推進：一般角色只有「按下的那一刻」才踩一次；自動油門角色由 resolveFootInput 自動產生踩地脈衝
    const penaltyLocked = (r.resetPenaltyTimer || 0) > 0 && this.phase === 'racing' && !r.finished;
    const reversing = !!inp.reverse && this.phase === 'racing' && !r.finished && !penaltyLocked;
    r.reversing = reversing ? 1 : 0;
    let footInp = this.resolveFootInput(r, inp, dt, vf);
    if (penaltyLocked) {
      // 復位懲罰期間：腳不會踩地推進，但仍記錄按鍵狀態，解除後不會把一直按住的腳當成新的一下
      footInp = { leftFoot: inp.leftFoot ? 1 : 0, rightFoot: inp.rightFoot ? 1 : 0, brake: 1, drift: 0 };
    }
    const pushPower = penaltyLocked ? (this.updateFeet(r, footInp, dt, vf, surfaceGrip), 0) : this.updateFeet(r, footInp, dt, vf, surfaceGrip);
    vf += pushPower;

    // 倒車
    if (reversing) {
      if (vf > REVERSE.switchSpeed) {
        vf = Math.max(REVERSE.switchSpeed, vf - REVERSE.brakeDecel * dt);
      } else {
        vf -= REVERSE.accel * dt;
        if (vf < -REVERSE.cap) vf = Math.min(-REVERSE.cap + REVERSE.accel * dt, vf + 3.0 * dt); // 超過上限時溫和收回
        vf = Math.max(vf, -REVERSE.cap);
      }
    }

    // 煞車：雙腳踩住地面摩擦減速；靜止時用腳慢慢往後挪（倒退）
    if (inp.brake > 0) {
      if (vf > 0.3) vf -= inp.brake * st.brake * 0.8 * dt;
      else vf -= inp.brake * 2.2 * dt;
    }
    vf = Math.max(vf, reversing ? -REVERSE.cap : -3);

    // 坡度：重力沿坡面的分量。沿速度方向的坡度上坡減速、下坡加速；
    // 靜止時也會被重力往下坡拉（倒數期間除外，起跑格上的椅子不會滑走）。
    if (this.track.hasElevation) {
      const nr = this.track.nearest(r.x, r.z, r.trackIndex);
      const grade = this.track.gradeAtS(nr.s);
      if (grade !== 0) {
        const p = this.track.pointAtS(nr.s);
        const gDown = 9.81 * grade / Math.sqrt(1 + grade * grade); // 沿切線往上坡為正的阻力大小
        let ax = -p.tx * gDown, az = -p.tz * gDown;
        const sp = Math.hypot(r.vx, r.vz);
        if (this.phase === 'countdown') { ax = 0; az = 0; }
        else if (sp < 0.05 && gDown <= 0.8) {
          // 接近靜止且坡度不大時，輪子與地面的靜摩擦讓椅子停住，不會自己慢慢滑
          ax = 0; az = 0;
        }
        // 這一步的踩地推進已經加在 vf 上，但還沒寫回 r.vx/r.vz，
        // 所以先用 vf/vl 組出目前速度，加上重力後再拆回 vf/vl，避免把踩地的加速蓋掉。
        let wx = fx * vf + rx * vl + ax * dt;
        let wz = fz * vf + rz * vl + az * dt;
        vf = wx * fx + wz * fz;
        vl = wx * rx + wz * rz;
      }
    }
    // 下坡時允許稍微超過原本的最高速度，上坡則自然達不到
    const downhillBoost = this.track.hasElevation ? 1.18 : 1;

    // 滾動阻力 + 空氣阻力：不踩的時候椅子會滑行並逐漸變慢
    const coasting = r.pushL < 0 && r.pushR < 0;
    const roll = st.rollResist * (r.offTrack ? 2.4 : 1) * (inp.brake > 0 ? 1.6 : 1);
    const drag = 0.16 + (r.offTrack ? 1.4 : 0);
    vf -= vf * drag * dt;
    if (coasting || inp.brake > 0) vf -= Math.sign(vf) * Math.min(Math.abs(vf), roll * dt);
    let maxS = st.maxSpeed * (r.offTrack ? 0.6 : 1) * (r.finished ? 0.55 : 1) * downhillBoost;
    // 氮氣：按下瞬間且目前沒有加速中，消耗 1 瓶
    const nitroHeld = inp.nitro ? 1 : 0;
    const nitroPressed = nitroHeld && !r.prevNitro;
    r.prevNitro = nitroHeld;
    if (nitroPressed && this.phase === 'racing' && !r.finished && !reversing && !penaltyLocked && (r.nitroCount || 0) > 0 && (r.nitroTimer || 0) <= 0) {
      r.nitroCount -= 1;
      r.nitroTimer = NITRO.duration;
      const scale = st.maxSpeed / NITRO.refSpeed;
      vf += NITRO.kick * scale;
      this.events.push({ type: 'nitro', id: r.id });
    }
    if ((r.nitroTimer || 0) > 0) {
      r.nitroTimer = Math.max(0, r.nitroTimer - dt);
      if (inp.brake <= 0 && !r.finished) {
        const scale = st.maxSpeed / NITRO.refSpeed;
        vf += NITRO.accel * scale * dt;
        maxS *= NITRO.capMul;
      } else {
        maxS *= 1; // 煞車或完賽時不提高上限，但仍讓計時結束
      }
    } else if ((r.perfectStartTimer || 0) > 0 && inp.brake <= 0 && !r.finished && this.phase === 'racing') {
      const scale = st.maxSpeed / START_BOOST.refSpeed;
      vf += START_BOOST.accel * scale * dt;
      maxS *= START_BOOST.capMul;
    }
    // 飄移出彎加速
    if ((r.exitBoostCd || 0) > 0) r.exitBoostCd = Math.max(0, r.exitBoostCd - dt);
    if ((r.exitBoostTimer || 0) > 0) {
      r.exitBoostTimer = Math.max(0, r.exitBoostTimer - dt);
      if (inp.brake <= 0 && !r.finished && !reversing) {
        const scale = st.maxSpeed / EXIT_BOOST.refSpeed;
        vf += EXIT_BOOST.accel * scale * dt;
        maxS = Math.max(maxS, st.maxSpeed * (r.offTrack ? 0.6 : 1) * (r.finished ? 0.55 : 1) * downhillBoost * EXIT_BOOST.capMul);
      }
    }
    // 尾流加速（上一步結束時判定）
    if (r.slipBoost && inp.brake <= 0 && !r.finished && !reversing && this.phase === 'racing') {
      const scale = st.maxSpeed / SLIPSTREAM.refSpeed;
      vf += SLIPSTREAM.accel * scale * dt;
      maxS = Math.max(maxS, st.maxSpeed * (r.offTrack ? 0.6 : 1) * (r.finished ? 0.55 : 1) * downhillBoost * SLIPSTREAM.capMul);
    }
    if (vf > maxS) vf -= (vf - maxS) * Math.min(1, 2.5 * dt);
    // 超速原本只收回前進分量 vf。漂移時氮氣速度有很大一部分在側向 vl，
    // 氮氣結束後總速度會比直線駕駛更久停在上限之上。
    // 只在用過氮氣、且總速度仍高於目前上限時，縮小側向分量，讓總速度以同樣速率回到上限。
    if ((r.nitroTimer || 0) > 0) r.nitroOver = 1;
    if (r.nitroOver) {
      const spTot = Math.hypot(vf, vl);
      if (spTot > maxS && Math.abs(vl) > 1e-6) {
        const floor = Math.max(maxS, Math.abs(vf));
        if (spTot > floor) {
          const next = spTot - (spTot - floor) * Math.min(1, 2.5 * dt);
          const vl2 = next * next - vf * vf;
          vl = Math.sign(vl) * Math.sqrt(Math.max(0, vl2));
        }
      } else if ((r.nitroTimer || 0) <= 0 && spTot <= maxS + 1e-4) {
        r.nitroOver = 0;
      }
    }

    // 轉向：只由雙腳踩地決定（見 updateFeet 的轉向衝量），沒有另外的方向鍵。
    // 角速度隨時間衰減。倒退時左右相反（像倒車）。
    const dir = vf >= -0.2 ? 1 : -1;
    // 漂移：按住漂移且往前移動就能側滑，沒有最低速度限制。
    // AI 沒有飄移時維持原本的操控（轉向倍率、角速度上限 turnMax）。AI 按住飄移時改用和玩家相同的甩尾模型，才能真正側滑並集氮氣。
    if (r.isAI && !(inp.drift || r.driftActive || (r.driftRecover || 0) > 0)) {
      const drifting = inp.drift && speed > 6;
      const turnMul = drifting ? 1.3 : 1;
      r.yawRate = (r.yawRate || 0) * Math.exp(-(drifting ? PUSH.turnDriftDamp : PUSH.turnDamp) * dt);
      r.yawRate = clamp(r.yawRate, -PUSH.turnMax, PUSH.turnMax);
      if (Math.abs(r.yawRate) < 0.01) r.yawRate = 0;
      r.heading += r.yawRate * dir * turnMul * dt;
      let grip = drifting ? st.driftGrip : st.grip;
      grip *= surfaceGrip;
      const nfx = Math.sin(r.heading), nfz = Math.cos(r.heading);
      const nrx = nfz, nrz = -nfx;
      const wvx = fx * vf + rx * vl, wvz = fz * vf + rz * vl;
      vf = wvx * nfx + wvz * nfz;
      vl = wvx * nrx + wvz * nrz;
      vl *= Math.exp(-grip * dt);
      if (coasting && inp.brake <= 0 && vf > 0.5 && !drifting) {
        const k = 1 - Math.exp(-PUSH.yawFollow * dt);
        vl *= 1 - k;
      }
      r.vx = nfx * vf + nrx * vl;
      r.vz = nfz * vf + nrz * vl;
      r.x += r.vx * dt;
      r.z += r.vz * dt;
      r.vf = vf; r.vl = vl;
      r.driftAmount = clamp(Math.abs(vl) / 4, 0, 1);
      r.steerVis += (clamp((r.yawRate || 0) / 2, -1, 1) - r.steerVis) * Math.min(1, 10 * dt);
      r.wheelSpin += vf * dt * 8;
      r.ax = (vf - (r.prevVf || 0)) / dt;
      r.prevVf = vf;
      r.stepKick = 0;
      if (penaltyLocked) this.holdResetPenalty(r);
      return;
    }
    const driftHeld = !!inp.drift;
    const driftPressed = driftHeld && !r.prevDrift;
    r.prevDrift = driftHeld ? 1 : 0;
    let kick = r.stepKick || 0;
    r.stepKick = 0;
    kick = kick > 0 ? 1 : kick < 0 ? -1 : 0;
    r.kickAge = (r.kickAge ?? 99) + dt;
    if (kick !== 0) { r.kickSide = kick; r.kickAge = 0; }
    const movingForward = vf > 0.05;
    const heldL = !!inp.leftFoot, heldR = !!inp.rightFoot;
    // 漂移方向：這一步新踩的腳；沒有新踩腳時，只有單腳按住才算該腳方向（兩腳同時按住互相抵銷）；
    // 腳都放開但剛踩過不到 kickWindow 秒，也沿用那一腳的方向。
    const footDir = () => {
      if (kick !== 0) return kick;
      if (heldL !== heldR) return heldL ? 1 : -1;
      if (!heldL && !heldR && r.kickSide && r.kickAge <= DRIFT.kickWindow) return r.kickSide;
      return 0;
    };
    if (driftHeld) {
      // 按住漂移期間持續處於漂移狀態，直到放開為止：不需要一直踩腳，也不會因為滑移角變小或速度變低而自己結束。
      if (!r.driftActive) {
        r.driftActive = 1;
        r.driftSide = 0;
        r.driftTarget = 0;
        r.driftRecover = 0;
        r.driftGoodTime = 0;
        r.driftPeakSlip = 0;
      }
      if (!r.driftSide) {
        // 還沒有方向：等腳給方向，期間椅子照一般方式行駛
        const side = footDir();
        if (side !== 0 && movingForward) {
          r.driftSide = side;
          r.driftTarget = DRIFT.initAngle;
          r.driftEntry = 1; // 起漂：腳已放開時，車頭仍平滑轉到起漂滑移角
          r.driftYaw = 0;
          r.kickSide = 0;
        }
      }
    } else if (r.driftActive) {
      // 放開漂移：結束側滑，抓地在 exitTime 內逐漸恢復
      this.tryExitBoost(r, !!r.driftSide);
      const hadSlide = !!r.driftSide;
      r.driftActive = 0;
      r.driftSide = 0;
      r.driftTarget = 0;
      r.driftEntry = 0;
      r.driftYaw = 0;
      r.driftRecover = hadSlide ? DRIFT.exitTime : 0;
    }
    const drifting = !!r.driftActive && !!r.driftSide;
    const heldSteer = heldL === heldR ? 0 : heldL ? 1 : -1;

    if (drifting) {
      // 側滑中：左右腳直接控制車頭朝向。
      // 只按住左腳：車頭往左轉；只按住右腳：車頭往右轉；角速度平滑跟上，滑移角限制在上限內。
      // 兩腳都沒按或同時按住：車頭朝行進方向收回，滑移角接近 0 時結束側滑。
      const speedNow = Math.hypot(vf, vl);
      const velH = speedNow > 0.05 ? Math.atan2(r.vx, r.vz) : r.heading;
      const slip = angDiff(r.heading, velH); // 正值 = 朝向偏在行進方向的左側
      const scale = clamp(speedNow / DRIFT.fullSpeed, 0, 1) * (movingForward ? 1 : 0);
      const lim = DRIFT.noseMax * scale;
      const entryLim = DRIFT.initAngle * scale;
      let steer = heldSteer;
      if (r.driftEntry) {
        // 反打、雙腳同按，或滑移角已到起漂角時結束起漂輔助
        if ((heldL && heldR) || (steer !== 0 && steer !== r.driftSide) || Math.abs(slip) >= entryLim - 0.05) r.driftEntry = 0;
        else steer = r.driftSide; // 起漂後腳已放開：先讓車頭轉到起漂滑移角
      }
      let want;
      if (steer !== 0) {
        want = steer * DRIFT.noseRate;
        // 已到滑移角上限且還往外轉：不再加大滑移角，車頭跟著行進方向一起轉
      } else {
        want = Math.abs(slip) < 1e-4 ? 0 : -Math.sign(slip) * DRIFT.noseReturn;
      }
      const k = 1 - Math.exp(-DRIFT.noseAccel * dt);
      r.driftYaw = (r.driftYaw || 0) + (want - (r.driftYaw || 0)) * k;
      let dh = r.driftYaw * dt;
      if (steer === 0) {
        // 收回時不越過行進方向
        if (slip > 0 && dh < -slip) dh = -slip;
        if (slip < 0 && dh > -slip) dh = -slip;
      }
      // 幾乎停止或沒有往前移動時，行進方向不穩定，不再轉動或限制車頭，避免停下時車頭亂轉
      const noseStable = speedNow >= 0.5 && movingForward;
      if (noseStable) r.heading += dh * dir;
      let slipAfter = angDiff(r.heading, velH);
      if (noseStable && slipAfter > lim) { r.heading -= slipAfter - lim; slipAfter = lim; }
      if (noseStable && slipAfter < -lim) { r.heading -= slipAfter + lim; slipAfter = -lim; }
      if (steer !== 0 && Math.abs(slipAfter) > 0.05) r.driftSide = slipAfter > 0 ? 1 : -1;
      if (steer === 0 && Math.abs(slipAfter) <= DRIFT.minAngle * 0.5) {
        r.driftSide = 0;
        r.driftTarget = 0;
        r.driftRecover = DRIFT.exitTime;
        r.driftYaw = 0;
        r.kickSide = 0;
      } else {
        r.driftTarget = Math.abs(slipAfter);
      }
      // 出彎加速判定：只累積真正側滑的時間
      if (r.driftSide) {
        const aSlip = Math.abs(slipAfter);
        r.driftPeakSlip = Math.max(r.driftPeakSlip || 0, aSlip);
        if (aSlip >= EXIT_BOOST.minSlip * scale) r.driftGoodTime = (r.driftGoodTime || 0) + dt;
      }
      r.yawRate = 0;
      // 漂移中的阻力作用在整個速度向量上：原本空氣阻力與滑行滾動阻力只扣前進分量 vf，
      // 側滑時速度有一部分在側向 vl，等於少扣了阻力，側滑越大扣得越少。
      // 這裡把同樣的阻力補扣在側向分量上（滾動阻力依側向所占比例分攤，總減速量與直線相同）。
      {
        const kDrag = Math.max(0, 1 - drag * dt);
        vl *= kDrag;
        if (DRIFT.drag > 0) { vf -= vf * DRIFT.drag * dt; vl *= Math.max(0, 1 - DRIFT.drag * dt); }
        if (coasting || inp.brake > 0) {
          const sp = Math.hypot(vf, vl);
          if (sp > 1e-6) {
            const kRoll = Math.max(0, 1 - (roll * dt * Math.abs(vl) / sp) / sp);
            vf *= kRoll; vl *= kRoll;
          }
        }
      }
    } else {
      r.yawRate = (r.yawRate || 0) * Math.exp(-PUSH.turnDamp * dt);
      // AI 飄移期間沿用 AI 原本的角速度上限，避免等待起漂時轉向突然變弱
      const yawCap = r.isAI ? PUSH.turnMax : PUSH.playerTurnMax;
      r.yawRate = clamp(r.yawRate, -yawCap, yawCap);
      if (Math.abs(r.yawRate) < 0.01) r.yawRate = 0;
      r.heading += r.yawRate * dir * dt;
    }

    // 側向抓地（漂移時降低；放開漂移後逐漸恢復）
    let grip;
    if (drifting) {
      if (heldSteer !== 0 && heldSteer === r.driftSide) grip = DRIFT.gripTight;
      else if (heldSteer !== 0 && heldSteer === -r.driftSide) grip = DRIFT.gripWide;
      else grip = DRIFT.grip;
    } else if ((r.driftRecover || 0) > 0) {
      r.driftRecover = Math.max(0, r.driftRecover - dt);
      const u = r.driftRecover / DRIFT.exitTime; // 1 → 0
      grip = st.grip + (Math.min(st.driftGrip, DRIFT.exitGrip) - st.grip) * u;
    } else {
      grip = st.grip;
    }
    grip *= surfaceGrip;
    // 重新以新朝向計算側向速度（轉向會把前進速度轉成側滑）
    const nfx = Math.sin(r.heading), nfz = Math.cos(r.heading);
    const nrx = nfz, nrz = -nfx;
    const wvx = fx * vf + rx * vl, wvz = fz * vf + rz * vl;
    vf = wvx * nfx + wvz * nfz;
    vl = wvx * nrx + wvz * nrz;
    const spBefore = Math.hypot(vf, vl);
    vl *= Math.exp(-grip * dt);
    if (drifting && DRIFT.slideKeep > 0) {
      // 側滑時側向速度被抓地消耗，總速度會跟著掉；把其中一部分補回，讓漂移中速度大致維持（不會加速）
      const spAfter = Math.hypot(vf, vl);
      if (spAfter > 0.05 && spBefore > spAfter) {
        const k = 1 + (spBefore / spAfter - 1) * DRIFT.slideKeep;
        vf *= k; vl *= k;
      }
    }
    // 滑行時讓移動方向慢慢跟上椅子朝向，放開腳後椅子會沿著轉過去的方向前進
    if (coasting && inp.brake <= 0 && vf > 0.5 && !drifting) {
      const k = 1 - Math.exp(-PUSH.yawFollow * dt);
      vl *= 1 - k;
    }

    // 漂移中不再補回阻力與側滑消耗的速度：先前這段補回會把漂移中扣掉的速度補回去，
    // 造成按住漂移左右移動時速度幾乎不掉，氮氣後能長時間維持高速。
    r.vx = nfx * vf + nrx * vl;
    r.vz = nfz * vf + nrz * vl;
    r.x += r.vx * dt;
    r.z += r.vz * dt;

    r.vf = vf; r.vl = vl;
    r.driftAmount = clamp(Math.abs(vl) / 4, 0, 1);
    r.steerVis += (clamp((r.yawRate || 0) / 2, -1, 1) - r.steerVis) * Math.min(1, 10 * dt);
    r.wheelSpin += vf * dt * 8;
    r.ax = (vf - (r.prevVf || 0)) / dt;
    r.prevVf = vf;
    if (penaltyLocked) this.holdResetPenalty(r);
  }

  // 放開飄移時：這次飄移真正側滑夠久、滑移角夠大、且不在冷卻中，給短暫出彎加速。
  tryExitBoost(r, hadSlide) {
    const good = r.driftGoodTime || 0;
    const peak = r.driftPeakSlip || 0;
    r.driftGoodTime = 0;
    r.driftPeakSlip = 0;
    if (!hadSlide || r.isAI || this.phase !== 'racing' || r.finished) return;
    if ((r.exitBoostCd || 0) > 0) return;
    if (good < EXIT_BOOST.minTime) return;
    if (peak < EXIT_BOOST.minSlip * 1.15) return;
    if (r.input && r.input.brake > 0) return;
    r.exitBoostTimer = EXIT_BOOST.duration;
    r.exitBoostCd = EXIT_BOOST.cooldown + EXIT_BOOST.duration;
    const scale = r.stats.maxSpeed / EXIT_BOOST.refSpeed;
    const fx = Math.sin(r.heading), fz = Math.cos(r.heading);
    // 沿行進方向前衝，避免側滑中往椅背方向推造成橫向跳動
    const sp = Math.hypot(r.vx, r.vz);
    if (sp > 0.5) { r.vx += (r.vx / sp) * EXIT_BOOST.kick * scale; r.vz += (r.vz / sp) * EXIT_BOOST.kick * scale; }
    else { r.vx += fx * EXIT_BOOST.kick * scale; r.vz += fz * EXIT_BOOST.kick * scale; }
    this.events.push({ type: 'exitBoost', id: r.id });
  }

  // 尾流：跟在另一位選手正後方累積時間，滿 chargeTime 後加速；離開後累積時間逐漸倒退。
  updateSlipstream(dt) {
    const S = SLIPSTREAM;
    const racing = this.phase === 'racing';
    for (const r of this.racers) {
      let draft = 0;
      const speed = Math.hypot(r.vx, r.vz);
      if (racing && !r.finished && !r.eliminated && speed > S.minSpeed * Math.min(1, r.stats.maxSpeed / S.refSpeed) && this.racers.length > 1) {
        const fx = Math.sin(r.heading), fz = Math.cos(r.heading);
        const rx = fz, rz = -fx;
        let bestAlong = Infinity;
        for (const o of this.racers) {
          if (o === r || o.eliminated) continue;
          const dx = o.x - r.x, dz = o.z - r.z;
          const along = dx * fx + dz * fz;
          if (along < S.minAhead || along > S.maxAhead || along >= bestAlong) continue;
          const lat = Math.abs(dx * rx + dz * rz);
          if (lat >= S.maxLat) continue;
          bestAlong = along;
        }
        if (bestAlong < Infinity) {
          const close = 1 - (bestAlong - S.minAhead) / (S.maxAhead - S.minAhead);
          draft = 0.35 + 0.65 * close;
        }
      }
      r.slipDraft = draft;
      if (draft > 0) r.slipTime = Math.min(S.chargeTime, (r.slipTime || 0) + dt);
      else r.slipTime = Math.max(0, (r.slipTime || 0) - dt * S.decay);
      const was = r.slipBoost ? 1 : 0;
      r.slipBoost = draft > 0 && r.slipTime >= S.chargeTime - 1e-9 ? 1 : 0;
      if (r.slipBoost && !was) this.events.push({ type: 'slipstream', id: r.id });
    }
  }

  // 復位懲罰期間固定在原地：速度與角速度歸零
  holdResetPenalty(r) {
    r.vx = 0; r.vz = 0; r.vf = 0; r.vl = 0; r.yawRate = 0;
  }

  resolveChairCollisions() {
    const rs = this.racers;
    for (let i = 0; i < rs.length; i++) {
      for (let j = i + 1; j < rs.length; j++) {
        const a = rs[i], b = rs[j];
        const dx = b.x - a.x, dz = b.z - a.z;
        const minD = a.stats.radius + b.stats.radius;
        const d2 = dx * dx + dz * dz;
        if (d2 >= minD * minD || d2 === 0) continue;
        // 剛復位或已淘汰的椅子不參與互撞，避免重生後卡住或成為幽靈路障
        if (a.eliminated || b.eliminated) continue;
        if ((a.resetPenaltyTimer || 0) > 0 || (b.resetPenaltyTimer || 0) > 0) continue;
        const d = Math.sqrt(d2);
        const nx = dx / d, nz = dz / d;
        const overlap = minD - d;
        const ma = a.stats.mass, mb = b.stats.mass, mt = ma + mb;
        a.x -= nx * overlap * (mb / mt); a.z -= nz * overlap * (mb / mt);
        b.x += nx * overlap * (ma / mt); b.z += nz * overlap * (ma / mt);
        const rvx = b.vx - a.vx, rvz = b.vz - a.vz;
        const vn = rvx * nx + rvz * nz;
        if (vn < 0) {
          // 碰撞偏向打亂節奏而非把人撞飛：降低反彈係數並限制單次速度修正
          const e = 0.35;
          const rawImp = (-(1 + e) * vn) / (1 / ma + 1 / mb);
          const jImp = Math.min(rawImp, 5.5);
          a.vx -= (jImp / ma) * nx; a.vz -= (jImp / ma) * nz;
          b.vx += (jImp / mb) * nx; b.vz += (jImp / mb) * nz;
          const impact = Math.abs(vn);
          if (impact > 1.2) {
            a.collisionImpulse = Math.max(a.collisionImpulse, impact);
            b.collisionImpulse = Math.max(b.collisionImpulse, impact);
            // 較明顯的擦撞會短暫打亂踩地節奏（輕微冷卻）
            if (impact > 2.2) {
              const disrupt = Math.min(0.2, 0.08 + (impact - 2.2) * 0.025);
              a.pushLCd = Math.max(a.pushLCd, disrupt);
              a.pushRCd = Math.max(a.pushRCd, disrupt);
              b.pushLCd = Math.max(b.pushLCd, disrupt);
              b.pushRCd = Math.max(b.pushRCd, disrupt);
            }
            // 撞到時的晃動衝量設上限，避免高速擦撞讓上半部瞬間甩到最大角度而劇烈抖動
            a.wobbleV += Math.min(WOBBLE_HIT_MAX, impact * 0.42 / ma); b.wobbleV += Math.min(WOBBLE_HIT_MAX, impact * 0.42 / mb);
            this.events.push({ type: 'collision', a: a.id, b: b.id, impulse: impact, x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 });
          }
        }
      }
    }
  }

  resolveTrackBounds(r, dt = FIXED_DT) {
    const t = this.track;
    const n = t.nearest(r.x, r.z, r.trackIndex);
    r.trackIndex = n.index;
    r.s = n.s;
    r.trackLateral = n.lateral;
    const limit = t.halfWidth + 0.9 - r.stats.radius * 0.3; // 護欄內側（含路肩）
    r.offTrack = false; // 路肩不減速，也不扣抓地力與氮氣集氣
    if (Math.abs(n.lateral) > limit) {
      const p = t.pointAtS(n.s);
      const sign = Math.sign(n.lateral);
      const push = Math.abs(n.lateral) - limit;
      r.x -= p.nx * sign * push;
      r.z -= p.nz * sign * push;
      const vn = r.vx * p.nx * sign + r.vz * p.nz * sign;
      if (vn > 0) {
        r.vx -= 1.35 * vn * p.nx * sign;
        r.vz -= 1.35 * vn * p.nz * sign;
        // 街機平衡：貼牆磨擦明顯降速（約每幀扣 3.4%，杜絕高速貼牆過彎）
        const scrape = Math.exp(-2.1 * dt);
        // 高速重撞（垂直撞牆速度 > 2.2 m/s）額外一次性扣掉 14%～35% 速度，並中斷漂移與集氣
        const hardHit = vn > 2.2;
        const impactMul = hardHit ? Math.max(0.65, 1 - (vn - 2.2) * 0.045 - 0.14) : 1;
        const mul = scrape * impactMul;
        r.vx *= mul;
        r.vz *= mul;
        if (hardHit && r.driftActive) {
          r.driftActive = 0;
          r.driftSide = 0;
          r.driftTarget = 0;
          r.driftEntry = 0;
          r.driftYaw = 0;
          r.driftRecover = DRIFT.exitTime;
        }
        if (vn > 1.5) {
          r.hitWall = vn;
          r.wobbleV += Math.min(WOBBLE_HIT_MAX, vn * 0.3);
          this.events.push({ type: 'wall', id: r.id, impulse: vn, x: r.x, z: r.z });
        }
      }
      r.trackLateral = limit * sign;
    }
    // 單程賽道：起點後方與終點前方用無形的牆擋住，不會開出賽道兩端
    if (t.open && n.beyond) {
      const atEnd = n.beyond > 0;
      const p = t.pointAtS(atEnd ? t.length : 0);
      const along = (r.x - p.x) * p.tx + (r.z - p.z) * p.tz;
      const bound = r.stats.radius + 0.3;
      if (atEnd && along > -bound) {
        const push = along + bound;
        r.x -= p.tx * push; r.z -= p.tz * push;
        const vt = r.vx * p.tx + r.vz * p.tz;
        if (vt > 0) { r.vx -= 1.2 * vt * p.tx; r.vz -= 1.2 * vt * p.tz; }
      } else if (!atEnd && along < bound) {
        const push = bound - along;
        r.x += p.tx * push; r.z += p.tz * push;
        const vt = r.vx * p.tx + r.vz * p.tz;
        if (vt < 0) { r.vx -= 1.2 * vt * p.tx; r.vz -= 1.2 * vt * p.tz; }
      }
    }
  }

  // 手動復位與復位懲罰計時。在 resolveTrackBounds 之後呼叫（此時 s、trackLateral 已更新）。
  updateAutoReset(r, dt) {
    if ((r.justResetTimer || 0) > 0) r.justResetTimer = Math.max(0, r.justResetTimer - dt);
    if (this.phase !== 'racing' || r.finished || r.eliminated) {
      // 倒數或完賽期間按下的復位不算：記錄按住狀態，開跑後要放開再按才會觸發
      r.prevReset = this.phase === 'countdown' ? (r.countdownResetHeld ? 1 : 0) : (r.input && r.input.reset ? 1 : 0);
      r.stuckTimer = 0;
      if ((r.resetPenaltyTimer || 0) > 0) r.resetPenaltyTimer = 0;
      return;
    }
    if ((r.resetPenaltyTimer || 0) > 0) {
      r.resetPenaltyTimer = Math.max(0, r.resetPenaltyTimer - dt);
      this.holdResetPenalty(r);
      r.stuckTimer = 0;
      // 懲罰期間按下的復位忽略，且不會在懲罰結束後補觸發
      r.prevReset = r.input && r.input.reset ? 1 : 0;
      return;
    }
    const inp = r.input || {};
    // 手動復位：只在按下的瞬間觸發一次，懲罰期間、倒數或完賽時忽略；一直按住不會重複觸發。
    // 沒有自動復位：卡住或逆向時由玩家自己按復位。
    const resetHeld = inp.reset ? 1 : 0;
    const resetPressed = resetHeld && !r.prevReset;
    r.prevReset = resetHeld;
    if (resetPressed && !r.isAI) this.applyAutoReset(r);
  }

  applyAutoReset(r) {
    const t = this.track;
    let s = r.s;
    if (this.open) {
      // 單程賽道：往後退一點，絕不往前；並避開兩端的無形牆
      s = Math.max(0, s - RESET.backOffset);
      const margin = r.stats.radius + 0.6;
      s = clamp(s, margin, t.length - margin);
    } else {
      s = ((s % t.length) + t.length) % t.length;
    }
    const p = t.pointAtS(s, 0);
    r.x = p.x; r.z = p.z;
    r.heading = p.heading;
    const n = t.nearest(r.x, r.z, r.trackIndex);
    r.s = n.s; r.trackIndex = n.index; r.trackLateral = n.lateral;
    this.holdResetPenalty(r);
    r.angVel = 0;
    // 取消漂移、氮氣加速與完美起步加速，並扣一部分集氣
    r.driftActive = 0; r.driftSide = 0; r.driftTarget = 0; r.driftRecover = 0;
    r.driftEntry = 0; r.driftYaw = 0; r.kickSide = 0;
    r.nitroTimer = 0;
    r.perfectStartTimer = 0;
    r.nitroCharge = Math.max(0, (r.nitroCharge || 0) * (1 - RESET.nitroPenalty));
    r.pushL = -1; r.pushR = -1;
    r.stuckTimer = 0;
    r.stuckTime = 0;
    r.resetPenaltyTimer = RESET.penalty;
    r.justResetTimer = RESET.toast;
    r.resetCount = (r.resetCount || 0) + 1;
    r.hitWall = 0;
    this.events.push({ type: 'autoReset', id: r.id, count: r.resetCount });
  }

  updateProgress(r, dt) {
    if (this.open) return this.updateProgressOpen(r, dt);
    const t = this.track;
    const cpLen = t.length / t.checkpointCount;
    // 下一個檢查點的弧長
    const cpS = (r.cpNext * cpLen) % t.length;
    let ds = r.s - cpS;
    ds = ((ds % t.length) + t.length) % t.length;
    // 剛通過檢查點：s 位於檢查點之後一小段內
    if (ds < cpLen * 0.5 && !r.finished) {
      if (r.cpNext === 0) {
        // 通過終點線
        r.lap += 1;
        const lapTime = this.time - r.lapStartTime;
        // 起跑格在終點線後方、lap 從 0 開始，且必須依序通過所有檢查點才會跨線，
        // 所以 lap 由 0 變 1 就是完成第 1 圈；第 1 圈也要記入單圈時間與最佳單圈。
        r.lastLap = lapTime;
        if (!r.bestLap || lapTime < r.bestLap) r.bestLap = lapTime;
        r.lapStartTime = this.time;
        this.events.push({ type: 'lap', id: r.id, lap: r.lap });
        if (r.lap >= this.laps) {
          r.finished = true;
          r.finishTime = this.time;
          this.events.push({ type: 'finish', id: r.id, time: this.time });
        }
      } else {
        this.events.push({ type: 'checkpoint', id: r.id, cp: r.cpNext });
      }
      r.cpNext = (r.cpNext + 1) % t.checkpointCount;
    }
    // 進度：完成圈數 * 長度 + s（起跑前 s 接近 length，progress 為負）
    let prog = r.lap * t.length + r.s;
    // 若剛倒退跨越終點線造成 s 跳動，保持連續
    if (r.lap === 0 && r.s > t.length * 0.5) prog -= t.length;
    r.progress = prog;

    const speed = Math.hypot(r.vx, r.vz);
    if (this.phase === 'racing' && !r.finished && !r.eliminated && speed < 1.2) r.stuckTime += dt; else r.stuckTime = Math.max(0, r.stuckTime - dt * 2);
    if (r.eliminated) { r.wrongWay = false; return; }
    const moveHeading = Math.atan2(r.vx, r.vz);
    const p = t.pointAtS(r.s);
    r.wrongWay = speed > 2 && Math.cos(angDiff(moveHeading, p.heading)) < -0.3;
  }

  // 單程賽道：檢查點依序通過，抵達終點線即完賽，進度不繞回起點
  updateProgressOpen(r, dt) {
    const t = this.track;
    const C = t.checkpointCount;
    const cpLen = t.length / C;
    if (!r.finished && r.cpNext < C) {
      const cpS = r.cpNext * cpLen;
      if (r.s >= cpS && r.s < cpS + cpLen * 0.5 + 2) {
        this.events.push({ type: 'checkpoint', id: r.id, cp: r.cpNext });
        r.cpNext += 1;
      }
    }
    if (!r.finished && r.cpNext >= C && r.s >= t.length - 1.0) {
      r.lap = 1;
      r.finished = true;
      r.finishTime = this.time;
      r.lastLap = this.time;
      r.bestLap = this.time;
      this.events.push({ type: 'finish', id: r.id, time: this.time });
    }
    r.progress = r.finished ? t.length : r.s;
    const speed = Math.hypot(r.vx, r.vz);
    if (this.phase === 'racing' && !r.finished && speed < 1.2) r.stuckTime += dt; else r.stuckTime = Math.max(0, r.stuckTime - dt * 2);
    const moveHeading = Math.atan2(r.vx, r.vz);
    const p = t.pointAtS(r.s);
    r.wrongWay = speed > 2 && Math.cos(angDiff(moveHeading, p.heading)) < -0.3;
  }

  updateVisualDynamics(r, dt) {
    // 椅面慣性旋轉：椅子轉向時，椅面因為慣性稍微落後
    const yaw = r.yawRate || 0;
    r.seatSpin += (-yaw * 0.12 - r.seatSpin) * Math.min(1, 6 * dt);
    // 側傾：離心力讓騎士往彎外傾
    const latAcc = yaw * (r.vf || 0);
    const targetLean = clamp(-latAcc * 0.012, -0.22, 0.22);
    r.lean += (targetLean - r.lean) * Math.min(1, 6 * dt);
    // 前後傾：加速後仰、煞車前傾
    const ax = clamp(r.ax || 0, -30, 30);
    const targetPitch = clamp(-ax * 0.006, -0.12, 0.14);
    r.pitch += (targetPitch - r.pitch) * Math.min(1, 7 * dt);
    // 彈簧晃動
    const k = 60, c = 6.5;
    const drive = -yaw * (r.vf || 0) * 0.004 + (r.driftAmount || 0) * Math.sin(this.time * 23 + r.index) * 0.05;
    r.wobbleV += (-k * (r.wobble - drive) - c * r.wobbleV) * dt;
    r.wobble += r.wobbleV * dt;
    r.wobble = clamp(r.wobble, -0.3, 0.3);
    r.collisionImpulse *= Math.exp(-6 * dt);
    r.hitWall *= Math.exp(-6 * dt);
  }

  updateElimination(dt) {
    if (this.lastEliminated && this.lastEliminated.timer > 0) {
      this.lastEliminated.timer = Math.max(0, this.lastEliminated.timer - dt);
    }
    const active = this.racers.filter((r) => !r.eliminated);
    if (active.length <= 1) {
      if (active.length === 1) {
        const win = active[0];
        win.elimRank = 1;
        win.finished = true;
        win.finishTime = this.time;
      }
      this.phase = 'finished';
      this.updatePositions();
      this.events.push({ type: 'raceEnd' });
      return;
    }
    this.elimTimer -= dt;
    if (this.elimTimer > 0) return;

    // 淘汰目前存活選手中的最後一名（進度最低者；平手時索引較後者）
    active.sort((a, b) => a.progress - b.progress || b.index - a.index);
    const victim = active[0];
    victim.eliminated = true;
    victim.elimRank = active.length;
    victim.finished = true;
    victim.finishTime = this.time;
    victim.wrongWay = false;
    victim.driftActive = 0;
    victim.nitroTimer = 0;

    const remaining = active.length - 1;
    const rec = { id: victim.id, name: victim.name, rank: victim.elimRank, time: this.time, remaining, timer: ELIM.toast };
    this.elimLog.push({ id: victim.id, name: victim.name, rank: victim.elimRank, time: this.time });
    this.lastEliminated = rec;
    this.events.push({ type: 'eliminated', id: victim.id, name: victim.name, rank: victim.elimRank, remaining });

    if (!victim.isAI || remaining <= 1) {
      if (remaining === 1) {
        const survivor = active[1];
        survivor.elimRank = 1;
        survivor.finished = true;
        survivor.finishTime = this.time;
      }
      this.phase = 'finished';
      this.updatePositions();
      this.events.push({ type: 'raceEnd' });
    } else {
      this.elimRound += 1;
      this.elimTimer = this.elimInterval || ELIM.interval;
      this.updatePositions();
    }
  }

  getActiveRacers() {
    return this.racers.filter((r) => !r.eliminated);
  }

  updatePositions() {
    if (this.isElimination) {
      const order = [...this.racers].sort((a, b) => {
        if (!a.eliminated && b.eliminated) return -1;
        if (a.eliminated && !b.eliminated) return 1;
        if (a.eliminated && b.eliminated) return (a.elimRank || 99) - (b.elimRank || 99);
        return b.progress - a.progress || a.index - b.index;
      });
      order.forEach((r, i) => { r.position = i + 1; });
      return;
    }
    const order = [...this.racers].sort((a, b) => {
      if (a.finished && b.finished) return a.finishTime - b.finishTime;
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.progress - a.progress;
    });
    order.forEach((r, i) => { r.position = i + 1; });
  }

  getStandings() {
    return [...this.racers].sort((a, b) => a.position - b.position);
  }

  // ---- 序列化 ----
  getState() {
    return {
      v: SIM_VERSION,
      tick: this.tick, time: this.time, phase: this.phase, countdown: this.countdown, finishTimer: this.finishTimer,
      racers: this.racers.map((r) => {
        const { stats, custom, input, ...rest } = r;
        return { ...rest, input: { ...input } };
      }),
    };
  }

  loadState(state) {
    this.tick = state.tick; this.time = state.time; this.phase = state.phase;
    this.countdown = state.countdown; this.finishTimer = state.finishTimer;
    for (const rs of state.racers) {
      const r = this.racers.find((x) => x.id === rs.id);
      if (r) Object.assign(r, rs, { input: { ...rs.input } });
    }
  }

  // 精簡網路快照（20 Hz 廣播用，數值適度四捨五入降低頻寬；尾部欄位 46..50 向下相容）
  getNetState() {
    const r2 = (v) => Math.round((v || 0) * 100) / 100;
    const r3 = (v) => Math.round((v || 0) * 1000) / 1000;
    const r4 = (v) => Math.round((v || 0) * 10000) / 10000;
    return {
      t: this.tick,
      tm: r3(this.time),
      ph: this.phase === 'countdown' ? 0 : this.phase === 'racing' ? 1 : 2,
      cd: r2(this.countdown),
      ft: r2(this.finishTimer),
      rs: this.racers.map((r) => [
        r.id,
        r4(r.x), r4(r.z), r4(r.heading),
        r3(r.vx), r3(r.vz), r3(r.vf), r3(r.vl), r3(r.yawRate),
        r3(r.lean), r3(r.pitch), r3(r.wobble), r3(r.seatSpin), r3(r.wheelSpin), r3(r.steerVis),
        r3(r.s), r.trackIndex, r.cpNext, r.lap, r3(r.progress),
        r3(r.lapStartTime), r3(r.lastLap), r3(r.bestLap),
        r.finished ? 1 : 0, r3(r.finishTime), r.position,
        r.offTrack ? 1 : 0, r.wrongWay ? 1 : 0,
        r3(r.collisionImpulse), r3(r.hitWall), r3(r.driftAmount),
        r3(r.pushL), r3(r.pushR), r3(r.pushLCd), r3(r.pushRCd),
        r3(r.pushPowL), r3(r.pushPowR),
        r.prevLeftFoot ? 1 : 0, r.prevRightFoot ? 1 : 0, r.lastFoot,
        r.isAI ? 1 : 0, r.disconnected ? 1 : 0,
        r.input.leftFoot ? 1 : 0, r.input.rightFoot ? 1 : 0, r2(r.input.brake), r.input.drift ? 1 : 0,
        // 向下相容擴充欄位（供客戶端重播與視覺動態精確對齊）
        r3(r.wobbleV), r3(r.ax), r3(r.prevVf), r.footTurn || 0, r.pushCount || 0,
        // 漂移狀態（向下相容擴充欄位 51..57，客戶端預測重播需要）
        r.driftActive ? 1 : 0, r.driftSide || 0, r3(r.driftTarget), r3(r.driftRecover), r.prevDrift ? 1 : 0,
        r.kickSide || 0, r3(Math.min(r.kickAge ?? 99, 99)),
        // 漂移車頭控制（向下相容擴充欄位 58..59，客戶端預測重播需要）
        r3(r.driftYaw), r.driftEntry ? 1 : 0,
        // 氮氣與完美起步（向下相容擴充欄位 60..68，客戶端預測重播與遠端特效需要）
        r3(r.nitroCharge), r.nitroCount || 0, r3(r.nitroTimer), r.prevNitro ? 1 : 0,
        r3(r.perfectStartTimer), r.perfectStarted ? 1 : 0,
        r.startPrevL ? 1 : 0, r.startPrevR ? 1 : 0,
        r3(Math.min(r.startEdgeL ?? 99, 99)), r3(Math.min(r.startEdgeR ?? 99, 99)),
        r.input.nitro ? 1 : 0,
        r.perfectLaunchPending ? 1 : 0,
        // 倒車與自動復位（向下相容擴充欄位 72..76，客戶端預測重播需要）
        r3(r.stuckTimer), r3(r.resetPenaltyTimer), r3(r.justResetTimer), r.resetCount || 0, r.input.reverse ? 1 : 0,
        r.prevReset ? 1 : 0, r.input.reset ? 1 : 0,
        // 漂移中交替踩地判定（向下相容擴充欄位 79..80，客戶端預測重播需要）
        r.lastPushDrift ? 1 : 0,
        r.altDriftChain || 0,
        r.nitroOver ? 1 : 0,
        // 尾流與飄移出彎加速（向下相容擴充欄位 82..89，客戶端預測重播與尾流特效需要）
        r3(r.slipTime), r3(r.slipDraft), r.slipBoost ? 1 : 0,
        r3(r.exitBoostTimer), r3(r.exitBoostCd), r3(r.driftGoodTime), r3(r.driftPeakSlip),
        r3(r.aiNitroWait),
      ]),
    };
  }

  applyNetRacerTuple(r, a) {
    r.x = a[1]; r.z = a[2]; r.heading = a[3];
    r.vx = a[4]; r.vz = a[5]; r.vf = a[6]; r.vl = a[7]; r.yawRate = a[8];
    r.lean = a[9]; r.pitch = a[10]; r.wobble = a[11]; r.seatSpin = a[12]; r.wheelSpin = a[13]; r.steerVis = a[14];
    r.s = a[15]; r.trackIndex = a[16]; r.cpNext = a[17]; r.lap = a[18]; r.progress = a[19];
    r.lapStartTime = a[20]; r.lastLap = a[21]; r.bestLap = a[22];
    r.finished = !!a[23]; r.finishTime = a[24]; r.position = a[25];
    r.offTrack = !!a[26]; r.wrongWay = !!a[27];
    r.collisionImpulse = a[28]; r.hitWall = a[29]; r.driftAmount = a[30];
    r.pushL = a[31]; r.pushR = a[32]; r.pushLCd = a[33]; r.pushRCd = a[34];
    r.pushPowL = a[35]; r.pushPowR = a[36];
    r.prevLeftFoot = a[37]; r.prevRightFoot = a[38]; r.lastFoot = a[39];
    r.isAI = !!a[40]; r.disconnected = !!a[41];
    r.input = { leftFoot: a[42], rightFoot: a[43], brake: a[44], drift: a[45] };
    if (a.length > 46) {
      r.wobbleV = a[46] || 0;
      r.ax = a[47] || 0;
      r.prevVf = a[48] || 0;
      r.footTurn = a[49] || 0;
      r.pushCount = a[50] || 0;
    }
    if (a.length > 51) {
      r.driftActive = a[51] ? 1 : 0;
      r.driftSide = a[52] || 0;
      r.driftTarget = a[53] || 0;
      r.driftRecover = a[54] || 0;
      r.prevDrift = a[55] ? 1 : 0;
      r.kickSide = a[56] || 0;
      r.kickAge = a[57] ?? 99;
    }
    if (a.length > 58) {
      r.driftYaw = a[58] || 0;
      r.driftEntry = a[59] ? 1 : 0;
    }
    if (a.length > 60) {
      r.nitroCharge = a[60] || 0;
      r.nitroCount = a[61] || 0;
      r.nitroTimer = a[62] || 0;
      r.prevNitro = a[63] ? 1 : 0;
      r.perfectStartTimer = a[64] || 0;
      r.perfectStarted = a[65] ? 1 : 0;
      r.startPrevL = a[66] ? 1 : 0;
      r.startPrevR = a[67] ? 1 : 0;
      r.startEdgeL = a[68] ?? 99;
      r.startEdgeR = a[69] ?? 99;
      r.input = { ...r.input, nitro: a[70] ? 1 : 0 };
      r.perfectLaunchPending = a.length > 71 && a[71] ? 1 : 0;
    }
    if (a.length > 72) {
      r.stuckTimer = a[72] || 0;
      r.resetPenaltyTimer = a[73] || 0;
      r.justResetTimer = a[74] || 0;
      r.resetCount = a[75] || 0;
      r.input = { ...r.input, reverse: a[76] ? 1 : 0 };
    }
    if (a.length > 77) {
      r.prevReset = a[77] ? 1 : 0;
      r.input = { ...r.input, reset: a[78] ? 1 : 0 };
    }
    if (a.length > 79) r.lastPushDrift = a[79] ? 1 : 0;
    if (a.length > 80) r.altDriftChain = a[80] || 0;
    if (a.length > 81) r.nitroOver = a[81] ? 1 : 0;
    if (a.length > 82) {
      r.slipTime = a[82] || 0;
      r.slipDraft = a[83] || 0;
      r.slipBoost = a[84] ? 1 : 0;
      r.exitBoostTimer = a[85] || 0;
      r.exitBoostCd = a[86] || 0;
      r.driftGoodTime = a[87] || 0;
      r.driftPeakSlip = a[88] || 0;
      r.aiNitroWait = a[89] || 0;
    }
  }

  applyNetState(s) {
    this.tick = s.t; this.time = s.tm;
    this.phase = s.ph === 0 ? 'countdown' : s.ph === 1 ? 'racing' : 'finished';
    this.countdown = s.cd; this.finishTimer = s.ft;
    for (const a of s.rs) {
      const r = this.racers.find((x) => x.id === a[0]);
      if (r) this.applyNetRacerTuple(r, a);
    }
  }
}

export { AI_NAMES, AI_PRESETS };
