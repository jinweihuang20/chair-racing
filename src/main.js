import * as THREE from 'three';
import './ui/style.css';
import './ui/gtHud.css';
import './ui/premium.css';
import { TRACKS, Track, isOpenTrack, normalizeDirection } from './sim/track.js';
import { RaceWorld, NITRO, isEliminationTrack } from './sim/world.js';
import { getDailyChallenge, DAILY_BONUS_PARTS } from './sim/daily.js';
import { getDailyRecord, recordDailyRun, fetchDailyLeaderboard, submitDailyResult } from './daily/dailyStorage.js';
import {
  CHAIR_TYPES, WHEEL_OPTIONS, MATERIALS, RIDERS,
  ACCESSORIES, HELMETS, BACK_STYLES, SEAT_PADS, VICTORY_POSES, TITLES, PETS,
  COLOR_PRESETS, ACCENT_PRESETS, SHIRT_PRESETS, PANTS_PRESETS, SHOES_PRESETS, HELMET_PRESETS,
  DEFAULT_CUSTOM, CUSTOM_TO_GROUP, UNLOCK_GROUPS,
  sanitizeProgress, sanitizeEquipped, defaultProgress,
  isUnlocked, unlockItem, calcRaceReward, deriveStats,
} from './sim/chairs.js';
import { createSession } from './session/index.js';
import { Controls } from './input/controls.js';
import { RaceRenderer } from './render/raceRenderer.js';
import { RearviewMirror } from './render/rearviewMirror.js';
import { StudioShowroom } from './render/studioShowroom.js';
import { AttractMode } from './render/attractMode.js';
import { buildChair, disposeObject } from './render/chairModel.js';
import { ShowroomPet } from './render/petFollower.js';
import { getPetMilestone, checkPetMilestoneUnlocks, isPetUnlocked, UNLOCKABLE_PETS } from './sim/pets.js';
import { preloadRiders } from './render/riders.js';
import { prepareSceneForRender } from './render/prepare.js';
import { preloadAllAssets, ALL_TRACK_IDS } from './render/assets.js';
import { applyVictoryPose, resetVictoryPose } from './render/victoryPoses.js';
import {
  ICONS, CHAIR_ICON_MAP, PET_ICON_MAP, TRACK_ENV_LABEL, LOADING_TIPS, buildTrackSvg,
} from './ui/icons.js';
import { validateChosenPlayerName as validatePlayerId } from './ui/playerName.js';
import { MultiplayerClient } from './net/MultiplayerClient.js';
import { MP_OVERLAY_HTML, createMultiplayerUI, esc } from './ui/multiplayerUI.js';
import { RACE_CHAT_HTML, createChatUI, isTypingTarget } from './ui/chatUI.js';
import {
  recordKey, courseLabel, RECORD_COURSES, migrateBestRecords, localRecord, legacyMountainRecord,
  fetchRecordsSummary, fetchLeaderboard, submitServerRecord, loadPendingRecords, savePendingRecords,
} from './net/records.js';
import { createGameAudio } from './audio/gameAudio.js';
import { createGameMusic } from './audio/music.js';
import { normalizeSettings, settingsModalHtml, createSettingsUI } from './ui/settings.js';
import {
  GhostRecorder, ghostCourseKey, computeGhostDelta, formatGhostDelta, formatGhostTimeShort,
} from './sim/ghost.js';
import {
  GHOST_MODE_LABELS, normalizeGhostMode, nextGhostMode,
  loadPbGhost, savePbGhost, selectActiveGhosts, pickDeltaGhost,
  fetchWrGhost, submitWrGhost,
} from './ghost/ghostStorage.js';

const gameAudio = createGameAudio();
const gameMusic = createGameMusic(gameAudio); // 背景音樂與音效共用同一個 AudioContext
const MENU_MUSIC_SESSION = {}; // 選單音樂固定使用同一個 session，在各非比賽畫面之間切換時不會從頭重播

const SAVE_KEY = 'chair-racing:save:v1';

function loadSave() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (raw) {
      const d = JSON.parse(raw);
      const progress = sanitizeProgress(d.progress);
      const custom = sanitizeEquipped(d.custom, progress);
      const idCheck = validatePlayerId(d.playerName || '');
      return {
        version: 2,
        playerName: idCheck.ok ? idCheck.value : '',
        custom,
        trackId: TRACKS[d.trackId] ? d.trackId : 'office',
        direction: d.direction === 'reverse' ? 'reverse' : 'forward',
        best: migrateBestRecords(d.best),
        progress,
        settings: normalizeSettings(d.settings),
      };
    }
  } catch (e) { /* 忽略損毀的存檔 */ }
  const progress = defaultProgress();
  return { version: 2, playerName: '', custom: sanitizeEquipped(DEFAULT_CUSTOM, progress), trackId: 'office', direction: 'forward', best: {}, progress, settings: normalizeSettings(null) };
}
function persist() {
  try {
    save.version = 2;
    localStorage.setItem(SAVE_KEY, JSON.stringify(save));
  } catch (e) { /* 無痕模式等 */ }
}
const save = loadSave();
{
  const preUnlocked = checkPetMilestoneUnlocks(save.progress);
  if (preUnlocked.length) persist();
}

// 版本號由 vite.config.js 在建置時注入（v0.1.<提交數>），用來確認線上版本是否已更新。
const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '';
const SPEEDO_MAX = 120; // GT 數位時速錶滿刻度 (km/h)
const SPEEDO_REDZONE = 0.78; // 速度條最高約 22% 為紅區
let speedoShown = -1;
const loadingTipText = LOADING_TIPS[Math.floor(Math.random() * LOADING_TIPS.length)];

const app = document.getElementById('app');
app.innerHTML = `
  <div class="vignette"></div>
  <div id="introBanner" class="intro-banner hidden" aria-live="polite"><span>選手介紹</span></div>

  <div id="loading">
    <div class="loading-card">
      <div class="loading-emblem">${ICONS.emblem}</div>
      <h1 class="loading-title">椅上<span>拉力賽</span></h1>
      <div class="loading-progress-head">
        <div class="loading-status" id="loadingStatus">準備載入遊戲資源…</div>
        <div class="loading-pct" id="loadingPct">0%</div>
      </div>
      <div class="loading-bar determinate" id="loadingBar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><i id="loadingBarFill"></i></div>
      <div class="loading-tip" id="loadingTip">${loadingTipText}</div>
      <div class="app-version loading-version">${APP_VERSION}</div>
    </div>
  </div>

  <div id="menu" class="screen hidden">
    <div class="lobby-view" id="lobbyView">
      <div class="menu-top">
        <div class="brand-lockup">
          <div class="brand-mark">${ICONS.emblem}</div>
          <div class="brand-text">
            <h1>椅上<span>拉力賽</span></h1>
          </div>
        </div>
        <div class="menu-top-right lobby-cluster">
          <button class="driver-card player-card unset" id="menuDriverCard" type="button" title="設定或變更遊戲 ID">
            <span class="player-id-row">
              <span class="player-id-label">ID</span>
              <span class="player-id" id="menuIdLabel">未設定</span>
              <span class="player-id-edit">${ICONS.edit}</span>
            </span>
            <span class="driver-top">
              <span class="title-tag" id="menuTitle"></span>
              <span class="driver-name" id="menuRider"></span>
            </span>
            <span class="driver-meta">
              <span class="driver-chair" id="menuChair"></span>
              <span class="parts-chip">${ICONS.parts}<span id="menuParts">0</span></span>
            </span>
          </button>
          <div class="lobby-utils">
            <button class="lobby-util-btn" id="btnRecords" type="button" aria-label="最佳紀錄" title="最佳紀錄">${ICONS.trophy}<span>最佳紀錄</span></button>
            <button class="lobby-util-btn" id="btnSettings" type="button" aria-label="設定" title="設定">${ICONS.settings}<span>設定</span></button>
          </div>
        </div>
      </div>

      <div class="orbit-hint">${ICONS.rotate}<span>左右拖曳可旋轉預覽</span></div>

      <div class="menu-bottom lobby-bottom">
        <div class="menu-cta">
          <button class="btn primary cta-lg" id="btnStart" type="button">${ICONS.play}<span>本地遊玩</span></button>
          <button class="btn daily-mode-cta" id="btnDailyMode" type="button">${ICONS.calendar}<span>每日挑戰</span></button>
          <button class="btn elim-mode-cta" id="btnElimMode" type="button">${ICONS.elim}<span>淘汰生存賽</span></button>
          <button class="btn ghost-mode-cta" id="btnGhostMode" type="button">${ICONS.ghost}<span>紀錄挑戰</span></button>
          <button class="btn mp-cta is-soon" id="btnMpOpen" type="button" disabled aria-disabled="true">${ICONS.users}<span>多人連線</span><span class="mp-soon-tag">即將開放</span></button>
          <button class="btn garage-cta" id="btnGarage" type="button">${ICONS.gear}<span>椅子與改裝</span></button>
        </div>
      </div>
    </div>

    <div class="track-select-view hidden" id="trackSelectScreen" aria-label="選擇賽道">
      <div class="ts-top">
        <button class="btn ghost small ts-back" id="btnTrackBack" type="button">${ICONS.back}<span>返回</span></button>
        <div class="ts-heading">
          <div class="eyebrow" id="tsEyebrow">本地遊玩</div>
          <h2 id="tsHeading">選擇賽道</h2>
        </div>
        <button class="lobby-util-btn ts-records" id="btnTrackRecords" type="button" aria-label="最佳紀錄" title="最佳紀錄">${ICONS.trophy}<span>最佳紀錄</span></button>
      </div>
      <div class="ts-panel">
        <div class="ts-panel-head">
          <span class="ts-panel-hint">點選賽道預覽，再按「開始比賽」</span>
          <span class="deck-desc" id="trackDesc"></span>
        </div>
        <div class="track-grid" id="trackSelect"></div>
      </div>
      <div class="ts-actions">
        <div class="ghost-target-bar hidden" id="ghostTargetBar" role="group" aria-label="選擇挑戰目標"></div>
        <div class="ai-difficulty" id="aiDifficulty" role="radiogroup" aria-label="AI 難度">
          <span class="ai-difficulty-label">AI 難度</span>
          <div class="ai-difficulty-options">
            <button type="button" class="ai-diff-btn" role="radio" data-difficulty="easy" aria-checked="false">簡單</button>
            <button type="button" class="ai-diff-btn" role="radio" data-difficulty="normal" aria-checked="true">普通</button>
            <button type="button" class="ai-diff-btn" role="radio" data-difficulty="hard" aria-checked="false">困難</button>
          </div>
        </div>
        <div class="ts-selected" id="trackSelectedSummary"></div>
        <button class="btn primary cta-lg" id="btnTrackStart" type="button">${ICONS.play}<span id="btnTrackStartLabel">開始比賽</span></button>
      </div>
    </div>
  </div>

  <div id="garage" class="screen hidden">
    <div class="garage-topbar">
      <button class="btn ghost small" id="btnGarageTopBack" type="button">${ICONS.back}<span>返回</span></button>
      <div class="garage-title-block">
        <h2>椅子與改裝</h2>
        <div class="garage-title-meta">
          <span class="title-tag" id="garageTitleBadge"></span>
          <span class="parts-chip">${ICONS.parts}<span id="garageParts">0</span></span>
        </div>
      </div>
    </div>

    <div class="garage-stage-foot">
      <div class="cam-pills" id="camPills">
        <span class="cam-ico">${ICONS.camera}</span>
        <button class="cam-btn active" data-cam="auto" type="button">自動</button>
        <button class="cam-btn" data-cam="full" type="button">全身</button>
        <button class="cam-btn" data-cam="head" type="button">頭部</button>
        <button class="cam-btn" data-cam="rear" type="button">椅背</button>
      </div>
      <div class="preview-chip hidden" id="previewChip">${ICONS.lock}<span id="previewChipText"></span></div>
    </div>

    <div class="garage-panel">
      <div class="garage-grab"></div>
      <div class="garage-tabs" id="garageTabs"></div>
      <div class="garage-body" id="garageBody"></div>
      <div class="unlock-bar hidden" id="unlockBar"></div>
      <div class="garage-actions">
        <button class="btn ghost" id="btnGarageBack" type="button">返回</button>
        <button class="btn primary" id="btnGarageStart" type="button">${ICONS.play}<span>開始比賽</span></button>
      </div>
    </div>
  </div>

  <div id="hud" class="screen hidden">
    <div class="hud-top gt-strip">
      <div class="pos-card gt-pos" id="posCard">
        <div class="pos-main"><span id="posNum">1</span><small id="posTotal">/6</small></div>
        <span class="pos-label"><b>POS</b><small>名次</small></span>
      </div>
      <div class="gt-div" aria-hidden="true"></div>
      <div class="gt-lap">
        <span class="gt-k">LAP</span>
        <span class="pos-lap" id="lapNum">1/3</span>
      </div>
      <div class="gt-div" aria-hidden="true"></div>
      <div class="timing-card gt-time">
        <div class="timing-main"><span class="timing-lbl">TOTAL</span><b id="timeNum">0:00.000</b></div>
        <div class="timing-splits">
          <span>LAP <b id="curLap">0:00.000</b></span>
          <span class="best">BEST <b id="bestLap">--</b></span>
        </div>
      </div>
    </div>
    <div class="ghost-delta hidden" id="ghostDelta" aria-live="off"><i class="gd-dot"></i><span class="gd-tag" id="ghostDeltaTag">全服</span><b class="gd-val" id="ghostDeltaVal">-0.00s</b></div>
    <div class="rearview-mirror hidden" id="rearviewMirror" aria-hidden="true"><div class="rv-glass"></div></div>
    <div class="hud-net-badge hidden" id="hudNetBadge"></div>
    <button class="pause-btn" id="btnPause" type="button" aria-label="暫停">${ICONS.pause}</button>
    <div class="standings" id="standings"></div>
    <div class="minimap-wrap"><canvas class="minimap" id="minimap" width="260" height="260"></canvas></div>
    <div class="speedo gt-pod" id="speedPod">
      <div class="gt-speed">
        <span class="gt-speed-num" id="speedNum">0</span>
        <span class="gt-speed-unit"><b>KM/H</b><small class="gt-redline-tag">REDLINE</small></span>
      </div>
      <div class="gt-speed-bar" aria-hidden="true"><i id="speedBarFill"></i><em class="gt-speed-redzone"></em></div>
      <div class="nitro-hud hidden" id="nitroHud" aria-label="氮氣">
        <div class="nitro-row">
          <div class="nitro-title">NITRO</div>
          <div class="nitro-gauge"><i id="nitroFill"></i></div>
          <div class="nitro-bottles" id="nitroBottles"><span></span><span></span></div>
        </div>
        <div class="nitro-time hidden" id="nitroTime">
          <span>剩餘</span>
          <div class="nitro-time-bar"><i id="nitroTimeFill"></i></div>
        </div>
      </div>
    </div>

    <div class="center-msg hidden" id="centerMsg"></div>
    <div class="finish-countdown hidden" id="finishCountdown" aria-live="polite">
      <div class="finish-countdown-title">第一名已抵達終點</div>
      <div class="finish-countdown-sub"><b id="finishCountdownNum">15</b> 秒後結算</div>
    </div>
    <div class="lap-banner hidden" id="lapBanner" aria-live="polite">
      <div class="lap-banner-title" id="lapBannerTitle"></div>
      <div class="lap-banner-sub"><span class="lap-banner-time" id="lapBannerTime"></span><span class="lap-banner-best hidden" id="lapBannerBest">最佳單圈</span></div>
    </div>
    <div class="elim-pill hidden" id="elimPill" aria-live="off"></div>
    <div class="elim-toast hidden" id="elimToast" aria-live="polite"></div>
    <div class="warn-msg hidden" id="wrongWay">${ICONS.alert}<span>逆向行駛！</span></div>
    <div class="reset-pill hidden" id="resetPill" aria-live="polite"></div>
  </div>

  <div class="push-hint hidden" id="pushHint"></div>

  <div class="start-hint hidden" id="startHint">起跑時雙腳同按：完美起步</div>
  <div class="perfect-banner hidden" id="perfectBanner">完美起步！</div>

  <div id="touch">
    <div class="tbtn footL" data-touch="leftFoot"><span>左腳</span><small>${ICONS.arrowL}左轉</small></div>
    <div class="tbtn footR" data-touch="rightFoot"><span>右腳</span><small>右轉${ICONS.arrowR}</small></div>
    <div class="tbtn brake" data-touch="brake">${ICONS.brake}<span>煞車</span></div>
    <div class="tbtn drift" data-touch="drift">${ICONS.drift}<span>漂移</span></div>
    <div class="tbtn nitro" data-touch="nitro"><span>氮氣</span><small id="nitroTouchCount">0</small></div>
    <div class="tbtn reverse" data-touch="reverse"><span>倒車</span></div>
    <div class="tbtn reset" data-touch="reset"><span>復位</span></div>
  </div>

  <div id="pause" class="screen hidden">
    <div class="pause-card">
      <div>
        <div class="eyebrow">賽道暫停</div>
        <h2>比賽暫停</h2>
      </div>
      <div class="key-grid" id="pauseControls"></div>
      <div class="pause-actions">
        <button class="btn primary" id="btnResume" type="button">${ICONS.play}<span>繼續比賽</span></button>
        <button class="btn" id="btnPauseSettings" type="button">${ICONS.settings}<span>設定</span></button>
        <button class="btn" id="btnRestart" type="button">${ICONS.restart}<span>重新開始</span></button>
        <button class="btn ghost" id="btnQuit" type="button">${ICONS.home}<span>回到主選單</span></button>
      </div>
    </div>
  </div>

  <div id="results" class="screen hidden">
    <div class="results-panel" id="resultsPanel">
      <div class="results-head">
        <div class="res-title-wrap">
          <div class="res-medal">${ICONS.trophy}</div>
          <div>
            <h2 id="resultsTitle">比賽結果</h2>
            <div class="results-sub" id="resultsSub"></div>
          </div>
        </div>
        <div class="reward-badge">${ICONS.parts}<span id="resultsReward">+0</span></div>
      </div>
      <div class="results-scroll" id="resultsScroll">
        <div class="reward-chips" id="resultsRewardBreakdown"></div>
        <div class="pet-unlock-banner hidden" id="resultsPetUnlock"></div>
        <div class="ghost-duel-card hidden" id="resultsGhostDuel"></div>
        <div class="daily-results-card hidden" id="resultsDailyCard"></div>
        <div class="res-records" id="resultsRecords"></div>
        <div class="table-wrap" id="resultsTableWrap">
          <table><thead><tr><th>名次</th><th>選手</th><th>椅子</th><th>總時間</th><th>最佳單圈</th></tr></thead><tbody id="resultsBody"></tbody></table>
        </div>
      </div>
      <div class="results-actions" id="resultsActions">
        <button class="btn ghost" id="btnResultsMenu" type="button">回主畫面</button>
        <button class="btn" id="btnResultsGarage" type="button">${ICONS.gear}<span>改裝</span></button>
        <button class="btn primary" id="btnAgain" type="button">${ICONS.restart}<span>再來一局</span></button>
      </div>
    </div>
  </div>

  <div id="dailyModal" class="records-modal daily-modal hidden" role="dialog" aria-modal="true" aria-label="每日挑戰">
    <div class="records-card daily-card">
      <div class="records-head daily-head">
        <div class="records-title">${ICONS.calendar}<span id="dailyModalTitle">每日挑戰</span></div>
        <button class="records-close" id="btnDailyClose" type="button" aria-label="關閉">${ICONS.close}</button>
      </div>
      <div class="daily-body" id="dailyModalBody"></div>
      <div class="daily-actions">
        <button class="btn ghost" id="btnDailyBack" type="button">返回</button>
        <button class="btn primary cta-lg" id="btnDailyStart" type="button">${ICONS.play}<span>開始挑戰</span></button>
      </div>
    </div>
  </div>

  <div id="recordsModal" class="records-modal hidden" role="dialog" aria-modal="true" aria-label="最佳紀錄">
    <div class="records-card">
      <div class="records-head">
        <div class="records-title">${ICONS.trophy}<span>最佳紀錄</span></div>
        <button class="records-close" id="btnRecordsClose" type="button" aria-label="關閉">${ICONS.close}</button>
      </div>
      <div class="records-tabs" id="recordsTabs"></div>
      <div class="records-mine" id="recordsMine"></div>
      <div class="records-body" id="recordsBody"></div>
    </div>
  </div>

  ${settingsModalHtml(ICONS)}

  ${MP_OVERLAY_HTML}
  ${RACE_CHAT_HTML}
  <div class="toast hidden" id="toast">${ICONS.check}<span id="toastText"></span></div>
`;

const $ = (id) => document.getElementById(id);

// ---------- 全瀏覽器（Safari / Chrome / Edge）防縮放與觸控手勢封鎖 ----------
(() => {
  const playing = () => document.body.classList.contains('playing');
  const isFormField = (el) => !!(el && el.closest && el.closest('input, textarea, select'));
  const isClickUiInRace = (el) => !!(el && el.closest && el.closest('button:not(.tbtn), a, input, textarea, select, label, .race-chat'));
  const stopAll = (e) => { if (e.cancelable) e.preventDefault(); };
  const stopPlaying = (e) => { if (playing() && !isFormField(e.target) && e.cancelable) e.preventDefault(); };

  // 1. Safari / iOS WebKit 兩指捏合與旋轉手勢：全畫面禁止
  for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) {
    document.addEventListener(ev, stopAll, { passive: false, capture: true });
  }
  // 2. Chrome / Safari 兩指拖曳捏合縮放：攔截 touchmove（不攔 touchstart，避免 iOS Safari 多指操作漏掉 pointerup 卡鍵）
  document.addEventListener('touchmove', (e) => {
    if (e.touches && e.touches.length > 1 && e.cancelable) e.preventDefault();
  }, { passive: false, capture: true });
  // 3. 連點雙擊縮放（iOS Safari / Chrome 在快速連按左右腳或按鈕邊緣時會觸發）
  let lastTouchEnd = 0;
  document.addEventListener('touchend', (e) => {
    const now = performance.now();
    const rapid = now - lastTouchEnd <= 350;
    lastTouchEnd = now;
    if (!e.cancelable) return;
    if (playing() && !isClickUiInRace(e.target)) {
      e.preventDefault();
      return;
    }
    // 非遊玩畫面只在非按鈕／非輸入框的空白或畫布連點時擋掉雙擊縮放，保留按鈕 click 正常運作
    if (rapid && !e.target?.closest?.('button, a, input, textarea, select, label, .track-card, .item-card, .room-card')) {
      e.preventDefault();
    }
  }, { passive: false, capture: true });
  // 4. 雙擊事件：全畫面禁止（除輸入框外）
  document.addEventListener('dblclick', (e) => {
    if (!isFormField(e.target) && e.cancelable) e.preventDefault();
  }, { passive: false, capture: true });
  // 5. Chrome / Edge / Safari 桌機與觸控板捏合縮放（Ctrl/Meta + Wheel）與鍵盤縮放快捷鍵
  window.addEventListener('wheel', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.cancelable) e.preventDefault();
  }, { passive: false, capture: true });
  window.addEventListener('keydown', (e) => {
    if (!playing() || isFormField(e.target)) return;
    if ((e.ctrlKey || e.metaKey) && (e.key === '+' || e.key === '-' || e.key === '=' || e.key === '_' || e.key === '0')) {
      e.preventDefault();
    }
  }, { capture: true });
  // 6. 遊玩中禁止長按右鍵選單與選字
  document.addEventListener('contextmenu', stopPlaying);
  document.addEventListener('selectstart', stopPlaying);
})();
const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;

// 手動復位提示：復位後顯示懲罰倒數
let resetPillKey = '';
function updateResetPill(p) {
  const el = $('resetPill');
  if (!el) return;
  const w = session && session.world;
  const active = !!w && state === 'race' && w.phase === 'racing' && !paused && p && !p.finished;
  let text = '', mode = '';
  if (active && (p.resetPenaltyTimer || 0) > 0) {
    mode = 'penalty';
    text = `復位懲罰 ${Math.max(0, p.resetPenaltyTimer).toFixed(1)}s`;
  }

  const key = mode + '|' + text;
  if (key === resetPillKey) return;
  resetPillKey = key;
  el.textContent = text;
  el.classList.toggle('hidden', !mode);
  el.classList.toggle('penalty', mode === 'penalty');
}

// 暫停面板操作提示（區分觸控與鍵盤）
$('pauseControls').innerHTML = isTouch
  ? `
    <div class="key-item"><span class="key-cap">左腳</span><span>往前踩並往左轉</span></div>
    <div class="key-item"><span class="key-cap">右腳</span><span>往前踩並往右轉</span></div>
    <div class="key-item"><span class="key-cap">交替</span><span>直線加速衝刺</span></div>
    <div class="key-item"><span class="key-cap">煞車 / 漂移</span><span>減速與甩尾</span></div>
    <div class="key-item"><span class="key-cap">倒車</span><span>停下後慢慢倒退，左右腳可轉向</span></div>
    <div class="key-item"><span class="key-cap">復位</span><span>回到賽道中線，懲罰 1.2 秒</span></div>
    <div class="key-item"><span class="key-cap">氮氣</span><span>甩尾集氣，集滿後使用</span></div>
  `
  : `
    <div class="key-item"><span class="key-cap">A</span><span>左腳（左轉）</span></div>
    <div class="key-item"><span class="key-cap">D</span><span>右腳（右轉）</span></div>
    <div class="key-item"><span class="key-cap">↓ / S</span><span>倒車（先煞車再倒退）</span></div>
    <div class="key-item"><span class="key-cap">R</span><span>手動復位（懲罰 1.2 秒）</span></div>
    <div class="key-item"><span class="key-cap">空白鍵</span><span>漂移甩尾</span></div>
    <div class="key-item"><span class="key-cap">W / ↑ / F</span><span>氮氣加速</span></div>
  `;

// ---------- 渲染器 ----------
const canvas = document.createElement('canvas');
app.prepend(canvas);
function makeRenderer() {
  const r = new THREE.WebGLRenderer({
    canvas,
    antialias: !isTouch,
    powerPreference: 'high-performance',
  });
  r.outputColorSpace = THREE.SRGBColorSpace;
  r.toneMapping = THREE.ACESFilmicToneMapping;
  r.toneMappingExposure = 1.0;
  r.shadowMap.enabled = true;
  r.shadowMap.type = THREE.PCFSoftShadowMap;
  return r;
}

const renderer = makeRenderer();
const rendererBackend = renderer.capabilities?.isWebGL2 ? 'webgl2' : 'webgl';
async function ensureRendererReady() {
  console.info('[椅子賽車] 渲染後端:', rendererBackend);
}

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, 1, 0.05, 800);
const raceRenderer = new RaceRenderer(renderer, scene, camera);
const studio = new StudioShowroom(scene, renderer, camera);
const attract = new AttractMode({ renderer, scene, camera, raceRenderer, isMobile: isTouch, getPlayerCustom: () => save.custom });
let attractToken = 0;
// 主選單示範賽：回到選單後在背景載入秋名山，載好才從攝影棚淡入示範畫面；離開選單時停止
function stopAttract() {
  attractToken++;
  if (attract.active) attract.stop();
}
function scheduleAttract() {
  const token = ++attractToken;
  setTimeout(() => {
    if (token !== attractToken || state !== 'menu' || attract.active) return;
    withEnvLock(async () => {
      if (token !== attractToken || state !== 'menu' || attract.active) return;
      try {
        studio.leave();
        if (showChair) showChair.visible = false;
        envKey = null;
        await attract.start();
        envTrackId = raceRenderer.envTrackId;
        if (token !== attractToken || state !== 'menu') { attract.stop(); }
      } catch (e) {
        console.warn('示範賽載入失敗', e);
        attract.stop();
        if (state === 'menu') { enterStudio(); if (showChair) showChair.visible = true; }
      }
    });
  }, 250);
}
const showroomPet = new ShowroomPet(scene);
let studioEnvRT = null;
raceRenderer.baseFov = 62;

let lastResizeW = 0;
let lastResizeH = 0;
function resize() {
  const w = innerWidth, h = innerHeight;
  // 手機聊天打字時若瀏覽器因鍵盤縮小視窗，維持原本畫面尺寸，避免版面跟著跳動
  if (document.body.classList.contains('chat-typing') && w === lastResizeW && h < lastResizeH - 80) return;
  const maxPR = isTouch ? 1.5 : 2;
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, maxPR));
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  raceRenderer.portrait = w / h < 1;
  lastResizeW = w;
  lastResizeH = h;
  document.documentElement.style.setProperty('--app-h', h + 'px');
}
addEventListener('resize', resize);
resize();

// ---------- 狀態 ----------
let state = 'loading'; // loading | menu | garage | race | pause | results
let session = null;
let envKey = null;
let envTrackId = null;
let envPrepared = false;
let showChair = null;
let lobbyGroup = null;
let lobbyLineupKey = '';
// 等候室排隊展示的世代：每次離開等候室（開始比賽、回選單、進車庫等）就加一。
// 非同步的等候室流程若在等待期間被較新的流程取代，醒來後不可再把 state 改回 mpLobby、也不可重建排隊展示，
// 否則比賽開始後場景裡會留下一個面向鏡頭、不會動、掛著自己名字的等候室展示模型。
let lobbyEpoch = 0;
function invalidateLobbyLineup() {
  lobbyEpoch++;
  clearLobbyLineup();
}
let isMultiplayerRace = false;
let activeLocalPlayerId = 'player';
let garageReturnTo = 'menu';
let lastRaceTrackId = null;
const mpClient = new MultiplayerClient();
let showAngle = 0;
let manualOrbitActive = false;
let manualOrbitAngle = 0;
let draggingOrbit = false;
let dragLastX = 0;
let previewPoseTime = 0;
let garageTab = 'rider'; // rider | look | chair | gear | pose
let garageCam = 'auto';  // auto | full | head | rear
// 點選尚未解鎖的項目時只暫時預覽，不寫入存檔
let previewLock = null; // { customKey, group, id }
let paused = false;
let resultsShown = false;
const RESULTS_INPUT_LOCK_MS = 1200;
let resultsLockUntil = 0;
let resultsLockTimer = null;
function lockResultsActions() {
  if (resultsLockTimer) { clearTimeout(resultsLockTimer); resultsLockTimer = null; }
  resultsLockUntil = performance.now() + RESULTS_INPUT_LOCK_MS;
  const actions = $('resultsActions');
  const btns = [$('btnResultsMenu'), $('btnResultsGarage'), $('btnAgain')];
  if (actions) actions.classList.add('is-locked');
  for (const b of btns) if (b) b.disabled = true;
  resultsLockTimer = setTimeout(() => {
    resultsLockTimer = null;
    if (actions) actions.classList.remove('is-locked');
    for (const b of btns) if (b) b.disabled = false;
  }, RESULTS_INPUT_LOCK_MS);
}
function isResultsLocked() {
  return performance.now() < resultsLockUntil;
}
let preparing = false;
let loadingToken = 0;

// ---------- 進入賽道：載入畫面、多人等待全員載入、倒數前 5 秒開場鏡頭 ----------
const INTRO_SEC = 5;
let raceEntry = null; // { kind:'local'|'mp', phase:'loading'|'waiting'|'intro'|'done', shownLoader, token, introStart, introFrom }
let mpGate = null;    // 伺服器開賽前階段：{ stage:'loading'|'intro'|'go', ... , recvAt }
let mpGateRaceActive = false;
let toastTimer = null;

// 主選單與車庫可用拖曳旋轉 3D 預覽（不影響比賽觸控）
canvas.addEventListener('pointerdown', (e) => {
  if (state !== 'menu' && state !== 'garage') return;
  draggingOrbit = true;
  dragLastX = e.clientX;
  if (!manualOrbitActive) {
    manualOrbitActive = true;
    manualOrbitAngle = currentOrbitAngle();
  }
  try { canvas.setPointerCapture(e.pointerId); } catch {}
});
canvas.addEventListener('pointermove', (e) => {
  if (!draggingOrbit) return;
  const dx = e.clientX - dragLastX;
  dragLastX = e.clientX;
  manualOrbitAngle -= dx * 0.0085;
});
const endDrag = () => { draggingOrbit = false; };
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);
canvas.addEventListener('lostpointercapture', endDrag);

function showToast(text) {
  const el = $('toast');
  $('toastText').textContent = text;
  el.classList.remove('hidden');
  el.style.animation = 'none';
  void el.offsetWidth;
  el.style.animation = '';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2400);
}

// 多人房間聊天（單人模式不會顯示）
const chatUI = createChatUI({ $, client: mpClient, showToast, getAppState: () => state });
function syncChatMode(id) {
  if (!chatUI) return;
  if (!mpClient.roomCode) { chatUI.setMode('none'); return; }
  if (id === 'mpLobby') chatUI.setMode('lobby');
  else if (id === 'race' && isMultiplayerRace) chatUI.setMode('race');
  else if (id === 'results' && isMultiplayerRace) chatUI.setMode('results');
  else if (id === 'pause' && isMultiplayerRace) { /* 暫停面板時維持比賽聊天顯示狀態 */ }
  else chatUI.setMode('none');
}

const mpUI = createMultiplayerUI({
  $,
  onRaceGate,
  client: mpClient,
  save,
  persist,
  showToast,
  getAppState: () => state,
  onCloseReconnectToMenu() {
    if (state !== 'menu') goMenu();
  },
  onUpdateMenuId(id) {
    const el = $('menuIdLabel');
    const btn = $('menuDriverCard');
    if (el) el.textContent = id || '未設定';
    if (btn) {
      btn.classList.toggle('unset', !id);
      btn.title = id ? '變更遊戲 ID' : '設定你的遊戲 ID';
    }
  },
  onOpenGarageFromLobby() {
    garageReturnTo = 'lobby';
    goGarage();
  },
  onRoomChanged(room, { entered }) {
    if (entered) {
      goMpLobby(room);
    } else if (state === 'mpLobby') {
      syncLobbyEnvironmentAndLineup(room);
    }
  },
  onRaceStart(msg) {
    startMultiplayerRace(msg);
  },
  onReturnedToLobby(room) {
    isMultiplayerRace = false;
    cancelRaceEntry();
    endRace();
    goMpLobby(room);
  },
  onRaceEnd(msg) {
    if (state !== 'results' && session && session.world) {
      session.world.phase = 'finished';
      if (Array.isArray(msg.standings)) {
        for (const st of msg.standings) {
          const r = session.world.racers.find((x) => x.id === st.id);
          if (r) {
            r.position = st.position;
            r.finished = st.finished;
            r.finishTime = st.finishTime;
            r.bestLap = st.bestLap;
            r.disconnected = st.disconnected;
            r.isAI = st.isAI;
          }
        }
      }
      showResults(session.world);
    } else if (state === 'results') {
      updateResultsButtons();
    }
  },
  onLeftToHub() {
    isMultiplayerRace = false;
    invalidateLobbyLineup();
    cancelRaceEntry();
    endRace();
    goMpHub();
  },
});

function setLoadingProgress(pct, label) {
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  const bar = $('loadingBar');
  const fill = $('loadingBarFill');
  const pctEl = $('loadingPct');
  const statusEl = $('loadingStatus');
  if (bar) {
    bar.classList.add('determinate');
    bar.setAttribute('aria-valuenow', String(clamped));
  }
  if (fill) fill.style.transform = `scaleX(${clamped / 100})`;
  if (pctEl) {
    pctEl.classList.remove('hidden');
    pctEl.textContent = `${clamped}%`;
  }
  if (statusEl && label !== undefined) statusEl.textContent = label;
}
function showLoading({ determinate = false, label = '賽道與車輛準備中…' } = {}) {
  loadingToken++;
  const tipEl = $('loadingTip');
  if (tipEl) tipEl.textContent = LOADING_TIPS[Math.floor(Math.random() * LOADING_TIPS.length)];
  const bar = $('loadingBar');
  const fill = $('loadingBarFill');
  const pctEl = $('loadingPct');
  const statusEl = $('loadingStatus');
  if (determinate) {
    setLoadingProgress(0, label);
  } else {
    if (bar) {
      bar.classList.remove('determinate');
      bar.removeAttribute('aria-valuenow');
    }
    if (fill) { fill.style.width = ''; fill.style.transform = ''; }
    if (pctEl) pctEl.classList.add('hidden');
    if (statusEl) statusEl.textContent = label;
  }
  $('loading').classList.remove('hidden');
}
function hideLoading() { $('loading').classList.add('hidden'); }

function setIntroBanner(show) {
  const el = $('introBanner');
  if (el) el.classList.toggle('hidden', !show);
}

function beginRaceEntry(kind) {
  raceEntry = { kind, phase: 'loading', shownLoader: false, token: 0, introStart: 0, introFrom: 0 };
  setIntroBanner(false);
  // 立即顯示載入畫面：賽道準備常常長時間佔住主執行緒，延遲顯示的計時器會來不及執行，
  // 而且要等載入畫面真的畫出來之後才開始準備，避免看到尚未完成的賽道。
  showLoading({ label: '賽道與車輛準備中…' });
  raceEntry.shownLoader = true;
  raceEntry.token = loadingToken;
}

async function paintLoadingScreen() {
  await new Promise((r) => requestAnimationFrame(() => r()));
  await new Promise((r) => setTimeout(r, 0));
}

function hideRaceEntryLoader(entry) {
  if (entry.shownLoader && entry.token === loadingToken) hideLoading();
  entry.shownLoader = false;
}

function showWaitingOthers(entry) {
  const g = mpGate;
  let text = '等待其他玩家載入完成…';
  if (g && g.stage === 'loading' && g.total) text = `等待其他玩家載入完成…（已完成 ${g.loaded}/${g.total}）`;
  if (!entry.shownLoader || $('loading').classList.contains('hidden')) {
    showLoading({ label: text });
    entry.shownLoader = true;
    entry.token = loadingToken;
  } else {
    const statusEl = $('loadingStatus');
    if (statusEl) statusEl.textContent = text;
    const pctEl = $('loadingPct');
    if (pctEl) pctEl.classList.add('hidden');
    const bar = $('loadingBar');
    if (bar) bar.classList.remove('determinate');
    const fill = $('loadingBarFill');
    if (fill) { fill.style.width = ''; fill.style.transform = ''; }
  }
}

function startIntro(entry, fromSec = 0) {
  entry.phase = 'intro';
  entry.introStart = performance.now();
  entry.introFrom = Math.max(0, Math.min(INTRO_SEC, fromSec));
  hideRaceEntryLoader(entry);
  setIntroBanner(false);
}

function finishIntro(entry) {
  entry.phase = 'done';
  setIntroBanner(false);
  hideRaceEntryLoader(entry);
  if (entry.kind === 'local' && session && !isMultiplayerRace) session.start();
}

function cancelRaceEntry() {
  if (raceEntry) {
    if (raceEntry.phase !== 'done') hideRaceEntryLoader(raceEntry);
    raceEntry = null;
  }
  setIntroBanner(false);
}

// 每幀更新開場流程；回傳目前開場鏡頭進度（0..1），不在開場中則回傳 null
function updateRaceEntry() {
  const entry = raceEntry;
  if (!entry || (state !== 'race' && state !== 'pause')) return null;
  if (entry.kind === 'mp' && (entry.phase === 'waiting' || entry.phase === 'intro')) {
    const g = mpGate;
    if (!mpGateRaceActive || !g || g.stage === 'go') {
      if (entry.phase === 'intro') finishIntro(entry);
      else { entry.phase = 'done'; hideRaceEntryLoader(entry); }
    } else if (g.stage === 'intro') {
      const elapsed = (g.elapsed || 0) + (performance.now() - g.recvAt) / 1000;
      if (entry.phase === 'waiting') startIntro(entry, elapsed);
    } else if (entry.phase === 'waiting') {
      showWaitingOthers(entry);
    }
  }
  if (entry.phase !== 'intro') return null;
  let t;
  if (entry.kind === 'mp' && mpGate && mpGate.stage === 'intro') {
    t = (mpGate.elapsed || 0) + (performance.now() - mpGate.recvAt) / 1000;
  } else {
    t = entry.introFrom + (performance.now() - entry.introStart) / 1000;
  }
  if (t >= INTRO_SEC) {
    if (entry.kind === 'local') finishIntro(entry);
    else { entry.phase = 'done'; setIntroBanner(false); }
    return entry.kind === 'local' ? null : 1;
  }
  return Math.max(0, t / INTRO_SEC);
}

function onRaceGate(msg) {
  if (!msg || !msg.gate) return;
  mpGate = { ...msg.gate, recvAt: performance.now() };
}

function effectiveCustom() {
  if (!previewLock) return save.custom;
  return { ...save.custom, [previewLock.customKey]: previewLock.id };
}

function canAffordInGroup(groupKey) {
  const map = UNLOCK_GROUPS[groupKey];
  if (!map) return false;
  return Object.values(map).some((item) => item.cost > 0 && !isUnlocked(save.progress, groupKey, item.id) && save.progress.parts >= item.cost);
}
function canAffordAny() {
  return Object.keys(UNLOCK_GROUPS).some(canAffordInGroup);
}
function tabHasAffordable(tabId) {
  if (tabId === 'look') return canAffordInGroup('helmets');
  if (tabId === 'gear') return canAffordInGroup('backStyles') || canAffordInGroup('seatPads') || canAffordInGroup('accessories');
  if (tabId === 'pose') return canAffordInGroup('victoryPoses') || canAffordInGroup('titles');
  if (tabId === 'pet') return canAffordInGroup('pets');
  return false;
}

function updateMenuBadge() {
  const t = TITLES[save.custom.title] || TITLES.rookie;
  const r = RIDERS[save.custom.riderIndex] || RIDERS[0];
  const ch = CHAIR_TYPES[save.custom.chairType] || CHAIR_TYPES.office;
  $('menuTitle').textContent = t.name;
  $('menuRider').textContent = r.name;
  $('menuChair').textContent = ch.name;
  $('menuParts').textContent = save.progress.parts;
  const hasNew = canAffordAny();
  $('btnGarage').classList.toggle('has-dot', hasNew);
  $('btnResultsGarage').classList.toggle('has-dot', hasNew);
}

function resolvedCamMode() {
  if (garageCam !== 'auto') return garageCam;
  if (garageTab === 'look') return 'head';
  if (garageTab === 'gear') return 'rear';
  if (garageTab === 'pose') return 'pose';
  if (garageTab === 'pet') return 'pet';
  return 'full';
}

function currentOrbitAngle() {
  const isGarage = state === 'garage';
  const orbit = isGarage ? showAngle : showAngle * 0.6;
  const camMode = resolvedCamMode();
  let angleCenter = Math.PI * 0.8;
  let sweep = 0.6;
  if (isGarage && camMode === 'head') { angleCenter = Math.PI * 0.86; sweep = 0.52; }
  else if (isGarage && camMode === 'rear') { angleCenter = Math.PI * 0.32; sweep = 0.88; }
  else if (isGarage && camMode === 'pose') { angleCenter = Math.PI * 0.88; sweep = 0.45; }
  else if (isGarage && camMode === 'pet') { angleCenter = Math.PI * 0.82; sweep = 0.24; }
  return angleCenter + Math.sin(orbit) * sweep;
}

function poseShowScene() {
  if (!showChair) return;
  const base = showChair.userData.baseHeading || 0;
  const w = innerWidth, h = innerHeight;
  const portrait = w / h < 1;
  const isGarage = state === 'garage';
  const cx = showChair.position.x, cz = showChair.position.z;
  const camMode = isGarage ? resolvedCamMode() : 'menu';

  let radius = isGarage ? 2.65 : 4.05;
  let height = isGarage ? 1.28 : 1.78;
  let targetY = isGarage && portrait ? 0.08 : 0.72;
  if (studio.active && !isGarage) {
    // 攝影棚：略低的英雄視角，展示台完整入鏡
    radius = portrait ? 4.35 : 3.9;
    height = portrait ? 1.12 : 1.05;
    targetY = 0.62;
  } else if (studio.active && isGarage && camMode === 'full') {
    height = portrait ? height : 1.05;
  }

  if (camMode === 'head') {
    radius = portrait ? 2.65 : 1.98;
    height = portrait ? 1.48 : 1.38;
    targetY = portrait ? 0.34 : 1.04;
  } else if (camMode === 'rear') {
    radius = portrait ? 3.15 : 2.38;
    height = portrait ? 1.32 : 1.24;
    targetY = portrait ? -0.1 : 0.82;
  } else if (camMode === 'pose') {
    radius = portrait ? 3.25 : 2.48;
    height = portrait ? 1.36 : 1.3;
    targetY = portrait ? -0.14 : 0.78;
  } else if (camMode === 'pet') {
    radius = portrait ? 3.45 : 2.85;
    height = portrait ? 1.48 : 1.36;
    targetY = portrait ? -0.05 : 0.92;
  } else if (isGarage && portrait) {
    radius = 3.2;
    height = 1.35;
    // 攝影棚：直向車庫把椅子與展示台往上移，避免滾輪被鏡頭按鈕與下方改裝抽屜蓋住
    targetY = studio.active ? -0.42 : -0.18;
  }

  const baseYaw = base + (showChair.userData.backrestFront === false ? 0 : Math.PI);
  if (isGarage && garageTab === 'pose') {
    const ec = effectiveCustom();
    applyVictoryPose(showChair, ec.victoryPose, previewPoseTime, ec.chairType, baseYaw);
  } else {
    showChair.rotation.y = baseYaw;
    resetVictoryPose(showChair);
  }

  const a = base + (manualOrbitActive ? manualOrbitAngle : currentOrbitAngle());
  const rr = portrait ? radius * 1.24 : radius;
  const camX = cx + Math.sin(a) * rr;
  const camZ = cz + Math.cos(a) * rr;
  camera.position.set(camX, height, camZ);

  // 電腦／橫向車庫：將鏡頭目標微往畫面右移，讓椅子居中在左側開放舞台，不被右側改裝欄遮住
  let tx = cx, tz = cz;
  if (isGarage && !portrait) {
    const fdx = cx - camX, fdz = cz - camZ;
    const fl = Math.hypot(fdx, fdz) || 1;
    const rx = -fdz / fl, rz = fdx / fl;
    const panelRatio = Math.min(0.45, Math.max(0.26, (h <= 520 ? Math.min(370, Math.max(290, w * 0.44)) : Math.min(430, Math.max(340, w * 0.34))) / w));
    const fovRad = (camera.fov * Math.PI) / 180;
    const halfWorldW = rr * Math.tan(fovRad / 2) * (w / h);
    const shiftRight = halfWorldW * panelRatio * 0.92;
    tx += rx * shiftRight;
    tz += rz * shiftRight;
  } else if (!isGarage && portrait) {
    targetY = studio.active ? 0.5 : 0.48;
  }

  camera.lookAt(tx, targetY, tz);

  if (raceRenderer.sun) {
    const d = raceRenderer.cfg.sun.dir;
    raceRenderer.sun.position.set(cx + d[0] * 30, d[1] * 30, cz + d[2] * 30);
    raceRenderer.sun.target.position.set(cx, 0, cz);
  }
  const showRider = showChair.userData.rider;
  if (showRider && showRider.userData.keepFeetAboveFloor) showRider.userData.keepFeetAboveFloor(studio.active ? 0 : showChair.position.y);
  if (studio.active) studio.update(cx, cz);
  raceRenderer.updateAtmosphereAndCull();
}

async function finishShowScreen(expectedToken = loadingToken, { hideLoader = true } = {}) {
  preparing = true;
  try {
    poseShowScene();
    await prepareSceneForRender(renderer, scene, camera, { skipRender: envPrepared });
    preparedEnvs.add(envTrackId);
    envPrepared = false;
  } catch (e) {
    console.warn('場景準備失敗', e);
  } finally {
    preparing = false;
    if (hideLoader && expectedToken === loadingToken) hideLoading();
  }
}
const controls = new Controls($('touch'));

function show(id) {
  for (const s of ['menu', 'garage', 'mpHub', 'mpLobby', 'hud', 'pause', 'results']) {
    $(s).classList.toggle('hidden', s !== id && !(id === 'race' && s === 'hud') && !(id === 'pause' && s === 'hud'));
  }
  if (id !== 'race' && raceRenderer.speedFxEl) raceRenderer.speedFxEl.style.opacity = '0';
  // 氮氣介面與完美起步提示只在比賽畫面出現；離開比賽時立刻收起（選單、車庫、大廳不會再跑 updateHUD）
  if (id !== 'race' && id !== 'pause') hideNitroHud();

  syncChatMode(id);
}

// ---------- 鏡頭角度按鈕 ----------
$('camPills').querySelectorAll('[data-cam]').forEach((btn) => {
  btn.onclick = () => {
    garageCam = btn.dataset.cam;
    manualOrbitActive = false;
    updateCamButtons();
    poseShowScene();
  };
});
function updateCamButtons() {
  $('camPills').querySelectorAll('[data-cam]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.cam === garageCam);
  });
}

// ---------- 選單 UI ----------
// 環境快取鍵：單程賽道的反向會交換起點與終點，所以正向、反向各自建立一份場景
function envIdFor(trackId, direction) {
  return isOpenTrack(trackId) && direction === 'reverse' ? `${trackId}:reverse` : trackId;
}
function localDirection() { return normalizeDirection(save.trackId, save.direction); }
function localEnvId() { return envIdFor(save.trackId, localDirection()); }

// 單程賽道（秋名、赤城）的方向選擇：正向 / 反向
function renderDirectionChoice() {
  let box = $('directionChoice');
  if (!box) {
    box = document.createElement('div');
    box.id = 'directionChoice';
    box.className = 'direction-choice';
    const grid = $('trackSelect');
    grid.parentNode.insertBefore(box, grid);
  }
  if (trackSelectMode === 'elim' || !isOpenTrack(save.trackId)) { box.classList.add('hidden'); box.innerHTML = ''; return; }
  box.classList.remove('hidden');
  const dir = localDirection();
  box.innerHTML = `<span class="direction-label">方向</span>` +
    [['forward', '正向', '地圖 START → FINISH'], ['reverse', '反向', '地圖 FINISH → START']].map(([v, name, note]) =>
      `<button type="button" class="direction-btn${dir === v ? ' active' : ''}" data-dir="${v}" aria-pressed="${dir === v}">${name}<small>${note}</small></button>`).join('');
  box.querySelectorAll('[data-dir]').forEach((b) => {
    b.onclick = () => {
      const v = b.dataset.dir === 'reverse' ? 'reverse' : 'forward';
      if (v === localDirection()) return;
      // 選賽道畫面背景是攝影棚，切換方向不必重建 3D 賽道
      save.direction = v; persist(); renderTrackSelect();
    };
  });
}


// ---------- 每個賽道的最佳紀錄（本機個人紀錄 + 全伺服器紀錄） ----------
let serverRecords = null;        // GET /records 摘要：courses[key]
let serverRecordsState = 'idle'; // idle | loading | ok | offline | unsupported
let lastResultsRecord = null;    // 最近一場結算的紀錄資訊（排行榜用來標示本次成績）

function stdLaps(trackId) { return TRACKS[trackId].laps; }

// 賽道卡片顯示的方向：山道依目前選擇的方向，繞圈賽道不分方向
function cardDirection(trackId) { return isOpenTrack(trackId) ? localDirection() : 'forward'; }

function cardRecordHtml(trackId) {
  const dir = cardDirection(trackId);
  const key = recordKey(trackId, dir);
  const loc = localRecord(save.best, key);
  const srv = serverRecords && serverRecords[key];
  const open = isOpenTrack(trackId);
  const mine = open ? (loc.finish['1'] || null) : (loc.lap || null);
  const world = srv ? (open ? (srv.finish && srv.finish['1'] ? srv.finish['1'].time : null) : (srv.lap ? srv.lap.time : null)) : null;
  const parts = [];
  if (mine) parts.push(`<span>我 ${fmtTime(mine)}</span>`);
  if (world) parts.push(`<span>全服 ${fmtTime(world)}</span>`);
  if (parts.length) return parts.join('');
  const legacy = legacyMountainRecord(save.best, trackId);
  if (legacy) return `<span>舊 ${fmtTime(legacy)}</span>`;
  return '<span>尚無紀錄</span>';
}

async function refreshServerRecords() {
  if (serverRecordsState === 'loading') return;
  serverRecordsState = 'loading';
  const res = await fetchRecordsSummary();
  if (res.ok) { serverRecords = res.courses; serverRecordsState = 'ok'; }
  else serverRecordsState = res.unsupported ? 'unsupported' : 'offline';
  if (state === 'menu') renderTrackSelect();
  flushPendingRecords();
}

function pendingKeyOf(p) { return `${recordKey(p.trackId, p.direction)}|${p.laps}|${p.name}`.toLowerCase(); }

function queuePendingRecord(payload) {
  const list = loadPendingRecords();
  const k = pendingKeyOf(payload);
  const i = list.findIndex((x) => pendingKeyOf(x) === k);
  if (i >= 0) {
    const old = list[i];
    list[i] = {
      ...old, ...payload,
      finishTime: Math.min(old.finishTime, payload.finishTime),
      bestLap: old.bestLap && payload.bestLap ? Math.min(old.bestLap, payload.bestLap) : (payload.bestLap || old.bestLap || null),
    };
  } else list.push(payload);
  savePendingRecords(list);
}

let flushingPending = false;
async function flushPendingRecords() {
  if (flushingPending || !validatePlayerId(save.playerName || '').ok) return;
  const list = loadPendingRecords();
  if (!list.length) return;
  flushingPending = true;
  try {
    const keep = [];
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      const res = await submitServerRecord(p);
      if (res.ok || res.rejected) continue; // 成功或被伺服器判定不合理：移除
      keep.push(p); // 離線或伺服器尚未支援：保留
      if (res.offline || res.unsupported) { keep.push(...list.slice(i + 1)); break; }
    }
    savePendingRecords(keep);
  } finally { flushingPending = false; }
}

function recordLine(label, value, extra = '') {
  return `<div class="rr-line"><span class="rr-lbl">${label}</span><div class="rr-val"><b>${value}</b>${extra}</div></div>`;
}
function newBadge(text = '新紀錄') { return `<span class="rr-new">${text}</span>`; }

// ---------- 幽靈挑戰（1v1 單挑）與幽靈車狀態 ----------
let trackSelectMode = 'race'; // 'race' | 'ghost' | 'elim'
let isGhostChallenge = false;
let isDailyChallenge = false;
let isEliminationRace = false;
let activeDailyChallenge = null;
let dailyFetchToken = 0;
let lastElimPillKey = '';
let lastElimToastKey = '';
let ghostRecorder = null;
const wrGhostCache = new Map(); // courseKey -> ghost | null
const activeGhostState = { course: null, laps: 1, pb: null, wr: null, active: [], deltaRef: null, fetchToken: 0, wrPendingApply: false };
let lastGhostDeltaKey = '';
let ghostTargetFetchToken = 0;

function normalizeGhostTarget(raw) {
  return raw === 'pb' || raw === 'both' || raw === 'wr' ? raw : 'wr';
}

function getEffectiveGhostTarget(pb, wr) {
  const pref = normalizeGhostTarget(save.settings.ghostTarget);
  if (pref === 'wr' && !wr && pb) return 'wr'; // 保留使用者選擇「單挑 WR」，若尚無 WR 會在介面顯示立標提示
  return pref;
}

function syncGhostToggleButtons() {
  // 已由獨立「幽靈挑戰」模式取代；若選賽道畫面停在幽靈挑戰則即時刷新目標列
  if (trackSelectOpen && trackSelectMode === 'ghost') renderGhostTargetBar();
}

function renderGhostTargetBar() {
  const bar = $('ghostTargetBar');
  if (!bar) return;
  if (trackSelectMode !== 'ghost') {
    bar.classList.add('hidden');
    bar.innerHTML = '';
    return;
  }
  bar.classList.remove('hidden');
  const dir = localDirection();
  const trackId = save.trackId;
  const def = TRACKS[trackId] || TRACKS.office;
  const laps = def.open ? 1 : def.laps;
  const course = ghostCourseKey(trackId, dir);
  const pbRaw = loadPbGhost(course);
  const pb = pbRaw && pbRaw.laps === laps ? pbRaw : null;
  const wrRaw = wrGhostCache.has(course) ? wrGhostCache.get(course) : null;
  const wr = wrRaw && wrRaw.laps === laps ? wrRaw : null;
  const curTarget = normalizeGhostTarget(save.settings.ghostTarget);

  const wrSub = wr ? `${formatGhostTimeShort(wr.timeMs)}・${esc(wr.name)}` : '尚無紀錄｜完賽即立標';
  const pbSub = pb ? formatGhostTimeShort(pb.timeMs) : '尚無紀錄｜完賽即立標';
  const bothSub = (wr || pb) ? `${wr ? '全服' : ''}${wr && pb ? '＋' : ''}${pb ? '個人' : ''}` : '完賽建立首筆紀錄';

  bar.innerHTML = [
    { val: 'wr', title: '挑戰全服紀錄', sub: wrSub, cls: 'is-wr' },
    { val: 'pb', title: '挑戰個人最佳', sub: pbSub, cls: 'is-pb' },
    { val: 'both', title: '全服＋個人', sub: bothSub, cls: 'is-both' },
  ].map((o) => `
    <button type="button" class="gt-target-btn ${o.cls}${curTarget === o.val ? ' active' : ''}" data-ghost-target="${o.val}" aria-pressed="${curTarget === o.val}">
      <span class="gt-target-title">${o.title}</span>
      <span class="gt-target-sub">${o.sub}</span>
    </button>
  `).join('');

  bar.querySelectorAll('[data-ghost-target]').forEach((btn) => {
    btn.onclick = () => {
      const next = normalizeGhostTarget(btn.dataset.ghostTarget);
      if (save.settings.ghostTarget === next) return;
      save.settings.ghostTarget = next;
      settingsUI.syncInputs();
      persist();
      renderGhostTargetBar();
    };
  });

  // 背景即時更新該賽道的 WR 幽靈紀錄時間
  const tok = ++ghostTargetFetchToken;
  fetchWrGhost(course).then((freshWr) => {
    if (tok !== ghostTargetFetchToken || !trackSelectOpen || trackSelectMode !== 'ghost') return;
    if (ghostCourseKey(save.trackId, localDirection()) !== course) return;
    const prev = wrGhostCache.get(course);
    wrGhostCache.set(course, freshWr);
    const changed = (!!freshWr !== !!prev) || (freshWr && prev && (freshWr.timeMs !== prev.timeMs || freshWr.name !== prev.name));
    if (changed) renderGhostTargetBar();
  }).catch(() => {});
}

function hideGhostDeltaHud() {
  const el = $('ghostDelta');
  if (el && !el.classList.contains('hidden')) el.classList.add('hidden');
  lastGhostDeltaKey = '';
}

function applyActiveGhostsToRenderer() {
  // 只有在獨立「幽靈挑戰」模式下才於賽道上渲染幽靈車（一般單人比賽與多人連線保持乾淨）
  if (!isGhostChallenge || isMultiplayerRace || (state !== 'race' && state !== 'pause')) {
    activeGhostState.active = [];
    activeGhostState.deltaRef = null;
    raceRenderer.clearGhosts();
    hideGhostDeltaHud();
    return;
  }
  const wantLaps = activeGhostState.laps;
  const pb = activeGhostState.pb && activeGhostState.pb.laps === wantLaps ? activeGhostState.pb : null;
  const wr = activeGhostState.wr && activeGhostState.wr.laps === wantLaps ? activeGhostState.wr : null;
  const targetMode = getEffectiveGhostTarget(pb, wr);
  const active = selectActiveGhosts({ pb, wr, mode: targetMode });
  activeGhostState.active = active;
  activeGhostState.deltaRef = pickDeltaGhost(active);
  raceRenderer.setGhosts(active);
  if (!activeGhostState.deltaRef) hideGhostDeltaHud();
}

function prepareGhostsForCourse(trackId, direction, laps) {
  const course = ghostCourseKey(trackId, direction);
  const token = ++activeGhostState.fetchToken;
  activeGhostState.course = course;
  activeGhostState.laps = laps;
  activeGhostState.wrPendingApply = false;
  activeGhostState.pb = loadPbGhost(course);
  activeGhostState.wr = wrGhostCache.has(course) ? wrGhostCache.get(course) : null;

  ghostRecorder = new GhostRecorder({
    course,
    laps,
    name: save.playerName || '玩家',
    riderIndex: save.custom?.riderIndex ?? 0,
    chairType: save.custom?.chairType || 'office',
    backrestFront: save.custom?.backrestFront !== false,
  });

  applyActiveGhostsToRenderer();

  // 非同步向伺服器抓取最新 WR 幽靈（離線靜默降級）
  fetchWrGhost(course).then((wr) => {
    if (token !== activeGhostState.fetchToken) return;
    if (isMultiplayerRace || (state !== 'race' && state !== 'pause')) return;
    wrGhostCache.set(course, wr);
    const prevWr = activeGhostState.wr;
    const changed = (!!wr !== !!prevWr) || (wr && prevWr && (wr.timeMs !== prevWr.timeMs || wr.name !== prevWr.name));
    if (changed) {
      activeGhostState.wr = wr;
      // 絕不在 compileAsync (preparing === true) 進行中銷毀／重建材質，避免 Three.js currentProgram.isReady() 當掉
      if (preparing) activeGhostState.wrPendingApply = true;
      else applyActiveGhostsToRenderer();
    }
  }).catch(() => {});
}

function ghostRecordHtml(info) {
  const g = info && info.ghost;
  if (!g) return '';
  const bits = [];
  if (g.isNewWr) {
    const deltaText = g.wrDiffMs > 0 ? `（快 ${(g.wrDiffMs / 1000).toFixed(2)} 秒）` : '';
    bits.push(`<div class="rr-line rr-ghost-line wr"><span class="rr-lbl">紀錄挑戰</span><div class="rr-val"><span class="rr-ghost-badge wr">刷新全服紀錄！${deltaText}</span></div></div>`);
  } else if (g.kind === 'beatPb') {
    bits.push(`<div class="rr-line rr-ghost-line pb"><span class="rr-lbl">紀錄挑戰</span><div class="rr-val"><span class="rr-ghost-badge pb">刷新個人最佳（快 ${(g.diffMs / 1000).toFixed(2)} 秒）</span></div></div>`);
  } else if (g.kind === 'firstPb') {
    bits.push(`<div class="rr-line rr-ghost-line pb"><span class="rr-lbl">紀錄挑戰</span><div class="rr-val"><span class="rr-ghost-badge pb first">已儲存本賽道個人最佳紀錄（${formatGhostTimeShort(g.timeMs)}）</span></div></div>`);
  } else if (g.kind === 'slowerPb') {
    bits.push(`<div class="rr-line rr-ghost-line"><span class="rr-lbl">紀錄挑戰</span><div class="rr-val"><span class="rr-muted">距個人最佳差 +${(g.diffMs / 1000).toFixed(2)} 秒</span></div></div>`);
  }
  if (g.wrNeedId) {
    bits.push(`<div class="rr-note">設定遊戲 ID 後，突破紀錄可上傳全服紀錄</div>`);
  }
  return bits.join('');
}

function syncTrackSelectModeUI() {
  const isGhost = trackSelectMode === 'ghost';
  const isElim = trackSelectMode === 'elim';
  const ey = $('tsEyebrow');
  if (ey) ey.textContent = isGhost ? '1v1 競速' : (isElim ? '生存競賽' : '本地遊玩');
  const hd = $('tsHeading');
  if (hd) hd.textContent = isGhost ? '紀錄挑戰' : (isElim ? '淘汰生存賽' : '選擇賽道');
  const cta = $('btnTrackStartLabel');
  if (cta) cta.textContent = isGhost ? '開始挑戰' : (isElim ? '開始生存賽' : '開始比賽');
  const hint = document.querySelector('.ts-panel-hint');
  if (hint) {
    hint.textContent = isGhost
      ? '無 AI 對手，與紀錄影子 1 對 1 競速'
      : (isElim ? '每輪最後一名出局，僅限封閉繞圈賽道' : '點選賽道預覽，再按「開始比賽」');
  }
  renderGhostTargetBar();
  syncAiDifficultyUI();
}

function renderResultsRecords(info) {
  const box = $('resultsRecords');
  if (!box) return;
  if (!info) { box.innerHTML = ''; box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  const { trackId, direction, open, laps, finished, finishTime, bestLap, local, legacy } = info;
  let html = `<div class="rr-head"><span>${esc(courseLabel(trackId, direction))}・最佳紀錄</span><button type="button" class="rr-board-btn" id="btnResultsRecords">全伺服器排行榜</button></div>`;
  if (!finished) {
    html += '<div class="rr-note">未完賽，本次不列入紀錄</div>';
  } else {
    if (open) {
      html += recordLine('本次完賽', fmtTime(finishTime), local.newFinish ? newBadge('個人新紀錄') : '');
      html += recordLine('個人最佳完賽', local.bestFinish ? fmtTime(local.bestFinish) : '--');
    } else {
      html += recordLine('本次最佳單圈', bestLap ? fmtTime(bestLap) : '--', local.newLap ? newBadge('個人新紀錄') : '');
      html += recordLine('本次完賽時間', fmtTime(finishTime) + `<small>（${laps} 圈）</small>`, local.newFinish ? newBadge('個人新紀錄') : '');
      html += recordLine('個人最佳', `單圈 ${local.bestLap ? fmtTime(local.bestLap) : '--'}・完賽 ${local.bestFinish ? fmtTime(local.bestFinish) : '--'}`);
    }
    if (legacy) html += `<div class="rr-note">舊紀錄（未分方向）${fmtTime(legacy)}</div>`;
    html += ghostRecordHtml(info);
    html += `<div class="rr-server" id="resultsServerRecord">${serverRecordHtml(info)}</div>`;
  }
  box.innerHTML = html;
  const btn = $('btnResultsRecords');
  if (btn) btn.onclick = () => openRecordsModal(trackId, direction, laps);
}

function serverRecordHtml(info) {
  const s = info.server;
  const open = info.open;
  if (!s) return '<span class="rr-muted">全伺服器紀錄：上傳中…</span>';
  if (s.state === 'noid') return '<span class="rr-muted">全伺服器紀錄：設定遊戲 ID 後，完賽成績才會列入全伺服器排行榜</span>';
  if (s.state === 'pending') return `<span class="rr-muted">全伺服器紀錄：${esc(s.error || '暫時無法上傳')}，已保留，稍後自動補傳</span>`;
  if (s.state === 'rejected') return `<span class="rr-muted">全伺服器紀錄：未列入（${esc(s.error || '成績未通過驗證')}）</span>`;
  const r = s.res;
  const lines = [];
  const one = (label, part) => {
    if (!part) return;
    const best = part.serverBest;
    const rank = part.rank ? `第 ${part.rank} 名／${part.total} 人` : '未列入前段';
    let body = `<span class="rr-srv-rank"><span class="rr-k">你的名次</span><b>${rank}</b>`;
    if (part.newServerBest) body += newBadge('全伺服器新紀錄');
    body += '</span>';
    if (best) body += `<span class="rr-srv-best"><span class="rr-k">最快</span><b>${fmtTime(best.time)}</b><span class="rr-who">（${esc(best.name)}）</span></span>`;
    if (!part.newServerBest && part.improved && part.previous) body += '<span class="rr-updated">✓ 已更新你的上傳</span>';
    lines.push(`<div class="rr-line rr-srv-line"><span class="rr-lbl">${label}</span><div class="rr-val">${body}</div></div>`);
  };
  if (open) one('全伺服器完賽', r.finish);
  else { one('全伺服器單圈', r.lap); one('全伺服器完賽', r.finish); }
  return lines.join('');
}

async function uploadRaceRecord(info, payload) {
  if (!validatePlayerId(payload.name || '').ok) { info.server = { state: 'noid' }; if (lastResultsRecord === info) renderResultsRecords(info); return; }
  const res = await submitServerRecord(payload);
  if (res.ok) {
    info.server = { state: 'ok', res };
    refreshServerRecords();
  } else if (res.rejected) {
    info.server = { state: 'rejected', error: res.error };
  } else {
    queuePendingRecord(payload);
    info.server = { state: 'pending', error: res.unsupported ? '伺服器尚未更新' : res.error };
  }
  if (lastResultsRecord === info && state === 'results') renderResultsRecords(info);
}

// ---------- 最佳紀錄排行榜 ----------
const recordsView = { trackId: 'office', direction: 'forward', laps: 3, board: 'lap', token: 0 };

function openRecordsModal(trackId, direction, laps) {
  const t = TRACKS[trackId] ? trackId : save.trackId;
  recordsView.trackId = t;
  recordsView.direction = isOpenTrack(t) ? normalizeDirection(t, direction ?? localDirection()) : 'forward';
  recordsView.laps = isOpenTrack(t) ? 1 : ([2, 3, 5].includes(Number(laps)) ? Number(laps) : stdLaps(t));
  recordsView.board = isOpenTrack(t) ? 'finish' : 'lap';
  $('recordsModal').classList.remove('hidden');
  renderRecordsModal();
}
function closeRecordsModal() { $('recordsModal').classList.add('hidden'); }

// ---------- 每日挑戰（Daily Challenge） ----------
function dailyBoardRowsHtml(entries, myName) {
  if (!entries || !entries.length) {
    return '<div class="daily-board-empty">今日尚未有人上榜，搶下第一名吧！</div>';
  }
  const myKey = String(myName || '').trim().toLowerCase();
  return entries.map((e) => {
    const me = myKey && String(e.name || '').trim().toLowerCase() === myKey;
    const rCls = e.rank <= 3 ? ` r${e.rank}` : '';
    return `<div class="daily-row${me ? ' me' : ''}"><span class="rank-num${rCls}">${e.rank}</span><span class="daily-row-name">${esc(e.name)}${me ? '<span class="st-tag me">你</span>' : ''}</span><b class="daily-row-time">${formatGhostTimeShort(e.timeMs)}</b></div>`;
  }).join('');
}

function renderDailyModalBody(daily, boardState) {
  const body = $('dailyModalBody');
  const titleEl = $('dailyModalTitle');
  if (!body) return;
  if (titleEl) titleEl.textContent = daily.title;
  const rec = getDailyRecord(daily.dateKey);
  const trackDef = TRACKS[daily.trackId] || TRACKS.office;
  const pbText = rec.bestTimeMs ? formatGhostTimeShort(rec.bestTimeMs) : '尚無紀錄';
  const rewardBadge = rec.rewardClaimed
    ? '<span class="daily-reward-tag claimed">今日首勝已領取</span>'
    : `<span class="daily-reward-tag">首勝獎勵 +${daily.bonusParts} 零件</span>`;
  const idNotice = save.playerName
    ? ''
    : '<div class="daily-id-hint">提示：先在主畫面點右上角名牌設定遊戲 ID，成績才會登上當日全服榜！</div>';
  let boardHtml = '';
  if (boardState.status === 'loading') {
    boardHtml = '<div class="daily-board-empty">載入今日全服榜單中…</div>';
  } else if (boardState.status === 'offline') {
    boardHtml = `<div class="daily-board-empty">${esc(boardState.error || '目前離線，僅顯示本機紀錄')}</div>`;
  } else {
    boardHtml = dailyBoardRowsHtml((boardState.entries || []).slice(0, 5), save.playerName);
  }

  body.innerHTML = `
    <div class="daily-hero">
      <img class="daily-hero-img" src="${trackPreviewSrc(daily.trackId)}" alt="" draggable="false" decoding="async">
      <span class="daily-hero-scrim" aria-hidden="true"></span>
      <div class="daily-hero-info">
        <div class="daily-hero-date">${esc(daily.dateLabel)} · 台灣時間每日重置</div>
        <div class="daily-hero-track">${esc(daily.courseName)}</div>
        <div class="daily-hero-meta">${daily.open ? '單程計時（0 AI）' : `${trackDef.laps} 圈計時（0 AI）`}</div>
      </div>
    </div>
    <div class="daily-lock-grid">
      <div class="daily-lock-item"><span class="dl-k">統一借用椅子</span><b class="dl-v">${esc(daily.chairName)}</b></div>
      <div class="daily-lock-item"><span class="dl-k">指定選手</span><b class="dl-v">${esc(daily.riderName)}</b></div>
      <div class="daily-lock-item"><span class="dl-k">今日個人最佳</span><b class="dl-v num">${pbText}</b></div>
    </div>
    <div class="daily-reward-row">${rewardBadge}</div>
    ${idNotice}
    <div class="daily-board-section">
      <div class="daily-board-head">今日全服前 5 名</div>
      <div class="daily-board-list">${boardHtml}</div>
    </div>
  `;
}

async function openDailyModal() {
  if (state !== 'menu') return;
  const daily = getDailyChallenge();
  activeDailyChallenge = daily;
  const modal = $('dailyModal');
  if (!modal) return;
  modal.classList.remove('hidden');
  renderDailyModalBody(daily, { status: 'loading', entries: [] });
  const tok = ++dailyFetchToken;
  const res = await fetchDailyLeaderboard(daily.dateKey);
  if (tok !== dailyFetchToken || modal.classList.contains('hidden')) return;
  if (res.ok) {
    renderDailyModalBody(daily, { status: 'ok', entries: res.entries });
  } else {
    renderDailyModalBody(daily, { status: 'offline', error: res.error, entries: [] });
  }
}

function closeDailyModal() {
  dailyFetchToken++;
  const modal = $('dailyModal');
  if (modal) modal.classList.add('hidden');
}

function renderRecordsTabs() {
  const tabs = $('recordsTabs');
  tabs.innerHTML = RECORD_COURSES.map((c) => {
    const active = c.trackId === recordsView.trackId && (!c.open || c.direction === recordsView.direction);
    return `<button type="button" class="records-tab${active ? ' active' : ''}" data-track="${c.trackId}" data-dir="${c.direction}">${esc(courseLabel(c.trackId, c.direction))}</button>`;
  }).join('');
  tabs.querySelectorAll('.records-tab').forEach((b) => {
    b.onclick = () => {
      recordsView.trackId = b.dataset.track;
      recordsView.direction = b.dataset.dir;
      const open = isOpenTrack(recordsView.trackId);
      recordsView.laps = open ? 1 : stdLaps(recordsView.trackId);
      recordsView.board = open ? 'finish' : 'lap';
      renderRecordsModal();
    };
  });
  const act = tabs.querySelector('.records-tab.active');
  if (act && act.scrollIntoView) act.scrollIntoView({ block: 'nearest', inline: 'center' });
}

function myLocalSummaryHtml() {
  const { trackId, direction, laps } = recordsView;
  const open = isOpenTrack(trackId);
  const loc = localRecord(save.best, recordKey(trackId, direction));
  const bits = [];
  if (open) bits.push(`完賽 ${loc.finish['1'] ? fmtTime(loc.finish['1']) : '尚無紀錄'}`);
  else {
    bits.push(`最佳單圈 ${loc.lap ? fmtTime(loc.lap) : '尚無紀錄'}`);
    bits.push(`完賽（${laps} 圈）${loc.finish[String(laps)] ? fmtTime(loc.finish[String(laps)]) : '尚無紀錄'}`);
  }
  let html = `<div class="records-mine-line"><span>我的本機紀錄</span><b>${bits.join('・')}</b></div>`;
  const legacy = legacyMountainRecord(save.best, trackId);
  if (legacy) html += `<div class="records-mine-line legacy"><span>舊紀錄（未分方向）</span><b>${fmtTime(legacy)}</b></div>`;
  return html;
}

function boardTableHtml(list, myName) {
  if (!list || !list.length) return '<div class="records-empty">還沒有人留下紀錄，完賽後就會出現在這裡</div>';
  const myKey = (myName || '').toLowerCase();
  return `<table class="records-table"><thead><tr><th>名次</th><th>玩家</th><th>時間</th><th>模式</th></tr></thead><tbody>${list.map((e) => {
    const me = myKey && String(e.name).toLowerCase() === myKey;
    const rc = e.rank <= 3 ? ` r${e.rank}` : '';
    return `<tr class="${me ? 'me' : ''}"><td><span class="rank-num${rc}">${e.rank}</span></td><td>${esc(e.name)}${me ? '<span class="st-tag me-tag">我</span>' : ''}</td><td class="rt-time">${fmtTime(e.time)}</td><td>${e.mode === 'multi' ? '多人' : '單人'}</td></tr>`;
  }).join('')}</tbody></table>`;
}

async function renderRecordsModal() {
  renderRecordsTabs();
  $('recordsMine').innerHTML = myLocalSummaryHtml();
  const body = $('recordsBody');
  const { trackId, direction, laps } = recordsView;
  const open = isOpenTrack(trackId);
  const token = ++recordsView.token;
  const switchHtml = open ? '' : `<div class="records-switch">
      <button type="button" class="records-sw${recordsView.board === 'lap' ? ' active' : ''}" data-board="lap">最佳單圈</button>
      <button type="button" class="records-sw${recordsView.board === 'finish' ? ' active' : ''}" data-board="finish">完賽時間（${laps} 圈）</button>
    </div>`;
  body.innerHTML = switchHtml + '<div class="records-empty">載入全伺服器紀錄中…</div>';
  const res = await fetchLeaderboard({ trackId, direction, laps, name: save.playerName });
  if (token !== recordsView.token) return;
  let content = '';
  if (!res.ok) {
    content = `<div class="records-empty">${res.unsupported ? '伺服器尚未更新，暫時無法顯示全伺服器紀錄' : '目前無法連線到紀錄伺服器，請稍後再試'}</div>`;
  } else {
    const list = recordsView.board === 'lap' && !open ? res.lap : res.finish;
    content = boardTableHtml(list, save.playerName);
    const me = res.me && (recordsView.board === 'lap' && !open ? res.me.lap : res.me.finish);
    if (save.playerName) {
      content += me
        ? `<div class="records-me-rank">我的排名：第 ${me.rank} 名／${me.total} 人・${fmtTime(me.time)}</div>`
        : '<div class="records-me-rank muted">我還沒有列入這個排行榜</div>';
    } else {
      content += '<div class="records-me-rank muted">設定遊戲 ID 後，完賽成績才會列入全伺服器排行榜</div>';
    }
  }
  body.innerHTML = switchHtml + content;
  body.querySelectorAll('.records-sw').forEach((b) => {
    b.onclick = () => { recordsView.board = b.dataset.board; renderRecordsModal(); };
  });
}

// 賽道實景縮圖：與音效相同使用 BASE_URL 相對路徑，GitHub Pages 子路徑 /chair-racing/ 也能正確載入
const TRACK_IMG_BASE = import.meta.env.BASE_URL || './';
function trackPreviewSrc(trackId) {
  const file = isOpenTrack(trackId)
    ? `${trackId}-${localDirection() === 'reverse' ? 'reverse' : 'forward'}.webp`
    : `${trackId}.webp`;
  return `${TRACK_IMG_BASE}img/tracks/${file}`;
}

// 桌機／高螢幕：右側「目前賽道」上方的 GT Circuit Experience 風格大預覽
function renderTrackHero() {
  const actions = document.querySelector('#trackSelectScreen .ts-actions');
  if (!actions) return;
  let hero = $('trackHero');
  if (!hero) {
    hero = document.createElement('div');
    hero.id = 'trackHero';
    hero.className = 'ts-hero';
    hero.setAttribute('aria-hidden', 'true');
    actions.insertBefore(hero, actions.firstChild);
  }
  const t = TRACKS[save.trackId];
  const reverse = !!t.open && localDirection() === 'reverse';
  const cleared = save.progress.clearedTracks.includes(t.id);
  hero.innerHTML = `
    <img class="track-photo" src="${trackPreviewSrc(t.id)}" alt="" draggable="false" decoding="async">
    <span class="track-shot-scrim" aria-hidden="true"></span>
    <div class="ts-hero-top">
      <span class="ts-hero-kicker">CIRCUIT</span>
      <span class="track-laps">${t.open ? (reverse ? '單程・反向' : '單程・正向') : `${t.laps} 圈`}</span>
    </div>
    ${buildTrackSvg(t.points, { active: true, open: !!t.open, reverse })}
    <div class="ts-hero-caption">
      <span class="ts-hero-env">${esc(TRACK_ENV_LABEL[t.id] || '')}${cleared ? '・已通關' : '・首通 +30'}</span>
      <span class="ts-hero-name">${esc(t.name)}</span>
      <span class="ts-hero-rec">${cardRecordHtml(t.id)}</span>
    </div>
  `;
}

function renderTrackSelect() {
  const box = $('trackSelect');
  box.innerHTML = '';
  const isElim = trackSelectMode === 'elim';
  const tracksList = isElim ? Object.values(TRACKS).filter((t) => isEliminationTrack(t.id)) : Object.values(TRACKS);
  if (isElim && !isEliminationTrack(save.trackId) && tracksList.length) {
    save.trackId = tracksList[0].id;
    persist();
  }
  for (const t of tracksList) {
    const selected = t.id === save.trackId;
    const cleared = save.progress.clearedTracks.includes(t.id);
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'track-card' + (selected ? ' selected' : '');
    const reverseCard = !!t.open && localDirection() === 'reverse';
    b.innerHTML = `
      <div class="track-shot">
        <img class="track-photo" src="${trackPreviewSrc(t.id)}" alt="" draggable="false" decoding="async">
        <span class="track-shot-scrim" aria-hidden="true"></span>
        <div class="track-card-top">
          <span class="${cleared ? 'track-cleared' : 'track-bonus'}">${cleared ? '已通' : '首通 +30'}</span>
          <span class="track-laps">${isElim ? '淘汰生存' : (t.open ? (reverseCard ? '單程・反向' : '單程・正向') : `${t.laps} 圈`)}</span>
        </div>
        ${buildTrackSvg(t.points, { active: selected, open: !!t.open, reverse: reverseCard })}
        <div class="track-shot-caption">
          <span class="track-name">${t.name}</span>
          <span class="track-env">${TRACK_ENV_LABEL[t.id] || ''}</span>
        </div>
      </div>
      <div class="track-sub">
        <span class="track-best">${cardRecordHtml(t.id)}</span>
      </div>
      <div class="track-rec-m">${cardRecordHtml(t.id)}</div>
    `;
    b.onclick = async () => {
      // 觸控裝置不一定會送出 dblclick：已選取的卡片在短時間內再點一次也視為開始比賽
      const now = performance.now();
      if (save.trackId === t.id && trackSelectOpen && lastTrackTap.id === t.id && now - lastTrackTap.at < 380) {
        lastTrackTap = { id: null, at: 0 };
        startRace({ ghostChallenge: trackSelectMode === 'ghost', elimination: trackSelectMode === 'elim' });
        return;
      }
      lastTrackTap = { id: t.id, at: now };
      // 選賽道畫面背景是攝影棚，切換賽道不必重建 3D 賽道，選擇即時生效
      save.trackId = t.id; persist(); renderTrackSelect();
    };
    box.appendChild(b);
  }
  $('trackDesc').textContent = TRACKS[save.trackId].desc;
  const summary = $('trackSelectedSummary');
  if (summary) {
    const t = TRACKS[save.trackId];
    const dirText = t.open ? (localDirection() === 'reverse' ? '・反向' : '・正向') : '';
    summary.innerHTML = `<span class="ts-selected-label">目前賽道</span><span class="ts-selected-name">${esc(t.name)}${isElim ? '' : dirText}</span><span class="ts-selected-laps">${isElim ? '淘汰生存' : (t.open ? '單程' : `${t.laps} 圈`)}</span>`;
  }
  renderDirectionChoice();
  renderGhostTargetBar();
  renderTrackHero();
  updateMenuBadge();
}

// ---------- 改裝 UI ----------
const GARAGE_TABS = [
  { id: 'rider', label: '角色', icon: ICONS.rider },
  { id: 'look', label: '外觀', icon: ICONS.helmet },
  { id: 'chair', label: '椅子', icon: ICONS.chair },
  { id: 'gear', label: '裝備', icon: ICONS.gear },
  { id: 'pet', label: '飛寵', icon: ICONS.pet },
  { id: 'pose', label: '姿勢', icon: ICONS.pose },
];

const CHAIR_ARCHETYPE = {
  office: '均衡型',
  gaming: '高速型',
  folding: '靈活型',
  sofa: '穩重型',
  // 電競椅同性能外觀款
  executive: '同性能', barber: '同性能', ergonomic: '同性能', deskchair: '同性能', massage: '同性能', throne: '同性能', skateboard: '同性能',
};

function wheelTag(w) {
  const parts = [];
  if (w.speedMul > 1) parts.push('極速+');
  if (w.speedMul < 1) parts.push('極速-');
  if (w.gripMul > 1) parts.push('抓地+');
  if (w.gripMul < 1) parts.push('抓地-');
  return parts.length ? parts.join('・') : '全能均衡';
}

function makeSection(title, tag = '') {
  const sec = document.createElement('div');
  sec.className = 'g-section';
  sec.innerHTML = `<div class="g-sec-head"><div class="g-sec-title">${title}</div>${tag ? `<span class="g-sec-tag">${tag}</span>` : ''}</div>`;
  return sec;
}

function addSwatches(container, presets, current, onPick, { allowOriginal = false, allowCustom = false } = {}) {
  const row = document.createElement('div');
  row.className = 'swatch-row';
  if (allowOriginal) {
    const orig = document.createElement('button');
    orig.type = 'button';
    orig.className = 'swatch-reset' + (current === '' ? ' selected' : '');
    orig.textContent = '原色';
    orig.onclick = () => onPick('');
    row.appendChild(orig);
  }
  for (const col of presets) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'swatch' + (current && col.toLowerCase() === current.toLowerCase() ? ' selected' : '');
    b.style.background = col;
    b.setAttribute('aria-label', col);
    b.onclick = () => onPick(col);
    row.appendChild(b);
  }
  if (allowCustom) {
    const wrap = document.createElement('label');
    wrap.className = 'swatch-custom';
    wrap.title = '自訂顏色';
    const cp = document.createElement('input');
    cp.type = 'color';
    cp.value = current || '#1b1b1d';
    cp.addEventListener('input', (e) => onPick(e.target.value));
    wrap.appendChild(cp);
    row.appendChild(wrap);
  }
  container.appendChild(row);
}

function pickCosmetic(customKey, item, unlocked) {
  const group = CUSTOM_TO_GROUP[customKey];
  if (unlocked) {
    previewLock = null;
    save.custom[customKey] = item.id;
    onCustomChanged(customKey === 'victoryPose');
  } else {
    previewLock = { customKey, group, id: item.id };
    if (customKey === 'victoryPose') previewPoseTime = 0;
    renderGarage();
    rebuildShowChair();
  }
}

function makeItemCard({ item, selected, previewing, unlocked, icon, sub = '', onClick }) {
  const b = document.createElement('button');
  b.type = 'button';
  const have = save.progress.parts;
  const canBuy = !unlocked && have >= item.cost;
  b.className = 'item-card'
    + (selected ? ' selected' : '')
    + (previewing ? ' previewing' : '')
    + (unlocked ? '' : ' locked')
    + (canBuy ? ' affordable' : '');

  let metaHtml = '';
  if (previewing) metaHtml = `<span class="item-meta preview">${ICONS.lock}預覽中</span>`;
  else if (selected) metaHtml = `<span class="item-meta equipped">${ICONS.check}已裝備</span>`;
  else if (unlocked) metaHtml = `<span class="item-meta">已擁有</span>`;
  else if (canBuy) metaHtml = `<span class="item-meta can-buy">${ICONS.parts}${item.cost} 可解鎖</span>`;
  else metaHtml = `<span class="item-meta short">${ICONS.lock}${item.cost} 零件</span>`;

  b.innerHTML = `
    <div class="item-card-top">
      <div class="item-card-ico">${icon}</div>
      ${metaHtml}
    </div>
    <div class="item-name">${item.name}</div>
    ${sub ? `<div class="item-sub">${sub}</div>` : ''}
  `;
  b.onclick = onClick;
  return b;
}

function renderUnlockBar() {
  const bar = $('unlockBar');
  const chip = $('previewChip');
  if (!previewLock) {
    bar.classList.add('hidden');
    bar.innerHTML = '';
    chip.classList.add('hidden');
    return;
  }
  const item = UNLOCK_GROUPS[previewLock.group][previewLock.id];
  const have = save.progress.parts;
  const canBuy = have >= item.cost;
  const pct = Math.min(100, Math.round((have / Math.max(1, item.cost)) * 100));
  const petMs = previewLock.group === 'pets' ? getPetMilestone(item, save.progress) : null;

  chip.classList.remove('hidden');
  $('previewChipText').textContent = `預覽中：${item.name}`;

  bar.classList.remove('hidden');
  bar.innerHTML = `
    <div class="unlock-top">
      <div class="unlock-info">
        <b>${ICONS.lock}${item.name}</b>
        <span>${petMs ? `達成「${petMs.label}」(${petMs.progressText}) 免費解鎖，或花費 ${item.cost} 零件（目前 ${have}）` : `${item.desc ? item.desc + '・' : ''}需要 ${item.cost} 零件（目前 ${have}${canBuy ? '' : '，還差 ' + (item.cost - have)}）`}</span>
      </div>
    </div>
    ${canBuy ? '' : `<div class="unlock-meter"><i style="width:${petMs ? Math.max(pct, petMs.pct) : pct}%"></i></div>`}
    <div class="unlock-btns">
      <button class="btn ghost small" id="btnCancelPreview" type="button">取消預覽</button>
      <button class="btn small ${canBuy ? 'primary' : ''}" id="btnUnlockNow" type="button" ${canBuy ? '' : 'disabled'}>
        ${canBuy ? ICONS.unlock + '<span>解鎖並裝備</span>' : `<span>還差 ${item.cost - have} 零件</span>`}
      </button>
    </div>
  `;
  $('btnCancelPreview').onclick = () => {
    previewLock = null;
    renderGarage();
    rebuildShowChair();
  };
  const btn = $('btnUnlockNow');
  if (btn && canBuy) {
    btn.onclick = () => {
      const res = unlockItem(save.progress, previewLock.group, previewLock.id);
      if (res.ok) {
        save.custom[previewLock.customKey] = previewLock.id;
        const unlockedName = item.name;
        previewLock = null;
        persist();
        renderGarage();
        rebuildShowChair();
        updateMenuBadge();
        showToast(`已解鎖並裝備：${unlockedName}`);
      }
    };
  }
}

function renderGarage() {
  const c = effectiveCustom();
  const tInfo = TITLES[save.custom.title] || TITLES.rookie;
  $('garageTitleBadge').textContent = tInfo.name;
  $('garageParts').textContent = save.progress.parts;
  updateCamButtons();

  // 分頁按鈕
  const tabsEl = $('garageTabs');
  tabsEl.innerHTML = '';
  for (const t of GARAGE_TABS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tab' + (t.id === garageTab ? ' active' : '');
    b.innerHTML = `${t.icon}<span>${t.label}</span>${tabHasAffordable(t.id) ? '<i class="dot-alert"></i>' : ''}`;
    b.onclick = () => {
      if (garageTab === t.id) return;
      garageTab = t.id;
      previewLock = null;
      previewPoseTime = 0;
      manualOrbitActive = false;
      renderGarage();
      rebuildShowChair();
      poseShowScene();
    };
    tabsEl.appendChild(b);
  }

  const body = $('garageBody');
  body.innerHTML = '';

  if (garageTab === 'rider') {
    const sec = makeSection('選擇角色', '皆免費');
    const grid = document.createElement('div');
    grid.className = 'rider-grid four';
    for (const o of Object.values(RIDERS)) {
      const active = o.id === c.riderIndex;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'rider-card' + (active ? ' selected' : '');
      b.innerHTML = `
        ${o.autoThrottle ? '<span class="rider-badge">自動油門</span>' : ''}
        <div class="rider-avatar">${ICONS.rider}</div>
        <div class="rider-name">${o.name}</div>
        <div class="rider-state">${active ? '出賽中' : '點擊選用'}</div>
      `;
      b.onclick = () => { save.custom.riderIndex = o.id; previewLock = null; onCustomChanged(); };
      grid.appendChild(b);
    }
    sec.appendChild(grid);
    const desc = document.createElement('div');
    desc.className = 'info-strip';
    desc.textContent = RIDERS[c.riderIndex].desc;
    sec.appendChild(desc);
    body.appendChild(sec);

    const hint = document.createElement('div');
    hint.className = 'info-strip muted';
    hint.textContent = '阿翰、大偉、小琳操控能力完全一致；阿殘內建自動油門，只需控制方向、煞車、倒車與漂移，極速上限為一般 4 成。切換到「外觀」分頁可調整頭盔與服裝配色。';
    body.appendChild(hint);
  } else if (garageTab === 'look') {
    const secH = makeSection('頭盔款式', '純外觀');
    const gridH = document.createElement('div');
    gridH.className = 'item-grid';
    for (const o of Object.values(HELMETS)) {
      const unlocked = isUnlocked(save.progress, 'helmets', o.id);
      const isPrev = previewLock && previewLock.customKey === 'helmet' && previewLock.id === o.id;
      const isEq = save.custom.helmet === o.id && !isPrev;
      gridH.appendChild(makeItemCard({
        item: o,
        selected: isEq,
        previewing: isPrev,
        unlocked,
        icon: ICONS.helmet,
        onClick: () => pickCosmetic('helmet', o, unlocked),
      }));
    }
    secH.appendChild(gridH);
    if (HELMETS[c.helmet] && HELMETS[c.helmet].desc) {
      const d = document.createElement('div');
      d.className = 'info-strip';
      d.textContent = HELMETS[c.helmet].desc;
      secH.appendChild(d);
    }
    body.appendChild(secH);

    const sHC = makeSection('頭盔配色');
    addSwatches(sHC, HELMET_PRESETS, c.helmetColor, (col) => { save.custom.helmetColor = col; onCustomChanged(); });
    body.appendChild(sHC);

    const sS = makeSection('上衣顏色', save.custom.riderIndex === 1 ? '袖口與衣邊' : '');
    addSwatches(sS, SHIRT_PRESETS, c.riderColor, (col) => { save.custom.riderColor = col; onCustomChanged(); });
    body.appendChild(sS);

    const sP = makeSection('褲子顏色');
    addSwatches(sP, PANTS_PRESETS, c.pantsColor, (col) => { save.custom.pantsColor = col; onCustomChanged(); }, { allowOriginal: true });
    body.appendChild(sP);

    const sSh = makeSection('鞋子顏色');
    addSwatches(sSh, SHOES_PRESETS, c.shoesColor, (col) => { save.custom.shoesColor = col; onCustomChanged(); }, { allowOriginal: true });
    body.appendChild(sSh);
  } else if (garageTab === 'chair') {
    const secC = makeSection('底盤椅型', '影響操控');
    const cGrid = document.createElement('div');
    cGrid.className = 'rider-grid chair-grid';
    for (const o of Object.values(CHAIR_TYPES)) {
      const active = o.id === c.chairType;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chair-card' + (active ? ' selected' : '');
      b.innerHTML = `${CHAIR_ICON_MAP[o.id] || ICONS.chair}<b>${o.name}</b><small>${CHAIR_ARCHETYPE[o.id] || ''}</small>`;
      b.onclick = () => { save.custom.chairType = o.id; onCustomChanged(); };
      cGrid.appendChild(b);
    }
    secC.appendChild(cGrid);

    const desc = document.createElement('div');
    desc.className = 'info-strip';
    desc.textContent = CHAIR_TYPES[c.chairType].desc;
    secC.appendChild(desc);

    const secO = makeSection('乘坐方向', '純外觀');
    const oGrid = document.createElement('div');
    oGrid.className = 'rider-grid orient-grid';
    const orientOpts = [
      { front: true, name: '椅背在前', small: '目前模式・側身回頭' },
      { front: false, name: '椅背在後', small: '正向乘坐・向前踩地' },
    ];
    for (const o of orientOpts) {
      const active = (c.backrestFront !== false) === o.front;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chair-card' + (active ? ' selected' : '');
      b.setAttribute('aria-pressed', active ? 'true' : 'false');
      b.innerHTML = `<b>${o.name}</b><small>${o.small}</small>`;
      b.onclick = () => { save.custom.backrestFront = o.front; previewLock = null; onCustomChanged(); };
      oGrid.appendChild(b);
    }
    secO.appendChild(oGrid);
    const oDesc = document.createElement('div');
    oDesc.className = 'info-strip';
    oDesc.textContent = c.backrestFront !== false
      ? '椅背在前：維持目前的乘坐方式，騎士側身回頭望向前方。'
      : '椅背在後：椅背在騎士身後，騎士正向面對前方，雙腳向前踩地推進。';
    secO.appendChild(oDesc);
    body.appendChild(secO);

    const st = deriveStats(c);
    const stats = document.createElement('div');
    stats.className = 'stats-card';
    const statRows = [
      ['極速', (st.maxSpeed - 18) / 12],
      ['踩地推力', (st.pushMul * st.accel - 9) / 8],
      ['操控轉向', (st.turnRate - 1.5) / 1.6],
      ['側向抓地', (st.grip - 5) / 5],
    ];
    stats.innerHTML = statRows.map(([n, raw]) => {
      const pct = Math.round(Math.max(0.08, Math.min(1, raw)) * 100);
      return `<div class="stat-row"><span>${n}</span><div class="stat-track"><div class="stat-fill" style="width:${pct}%"></div></div><span class="stat-val">${pct}</span></div>`;
    }).join('') + (st.autoThrottle ? `<div class="info-strip muted" style="margin-top:6px">阿殘自動油門：極速上限為一般 4 成（${st.maxSpeed.toFixed(1)} m/s）</div>` : '');
    secC.appendChild(stats);
    body.appendChild(secC);

    const secW = makeSection('輪子改裝', '影響操控');
    const wGrid = document.createElement('div');
    wGrid.className = 'item-grid three';
    for (const o of Object.values(WHEEL_OPTIONS)) {
      wGrid.appendChild(makeItemCard({
        item: o,
        selected: o.id === c.wheel,
        previewing: false,
        unlocked: true,
        icon: ICONS.wheel,
        sub: wheelTag(o),
        onClick: () => { save.custom.wheel = o.id; onCustomChanged(); },
      }));
    }
    secW.appendChild(wGrid);
    body.appendChild(secW);

    const secM = makeSection('椅面材質');
    const mGrid = document.createElement('div');
    mGrid.className = 'mat-grid';
    for (const o of Object.values(MATERIALS)) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'mat-chip' + (o.id === c.material ? ' selected' : '');
      b.innerHTML = `<i class="mat-dot ${o.id}"></i><span>${o.name}</span>`;
      b.onclick = () => { save.custom.material = o.id; onCustomChanged(); };
      mGrid.appendChild(b);
    }
    secM.appendChild(mGrid);
    body.appendChild(secM);

    const sCol = makeSection('椅面烤漆');
    addSwatches(sCol, COLOR_PRESETS, c.color, (col) => { save.custom.color = col; onCustomChanged(); }, { allowCustom: true });
    body.appendChild(sCol);

    const sAcc = makeSection('飾條配色');
    addSwatches(sAcc, ACCENT_PRESETS, c.accent, (col) => { save.custom.accent = col; onCustomChanged(); });
    body.appendChild(sAcc);
  } else if (garageTab === 'gear') {
    const secB = makeSection('椅背改裝', '純外觀');
    const gridB = document.createElement('div');
    gridB.className = 'item-grid';
    for (const o of Object.values(BACK_STYLES)) {
      const unlocked = isUnlocked(save.progress, 'backStyles', o.id);
      const isPrev = previewLock && previewLock.customKey === 'backStyle' && previewLock.id === o.id;
      gridB.appendChild(makeItemCard({
        item: o, selected: save.custom.backStyle === o.id && !isPrev, previewing: isPrev, unlocked,
        icon: ICONS.chair, onClick: () => pickCosmetic('backStyle', o, unlocked),
      }));
    }
    secB.appendChild(gridB);
    if (BACK_STYLES[c.backStyle] && BACK_STYLES[c.backStyle].desc) {
      const d = document.createElement('div'); d.className = 'info-strip'; d.textContent = BACK_STYLES[c.backStyle].desc; secB.appendChild(d);
    }
    body.appendChild(secB);

    const secP = makeSection('座墊改裝', '純外觀');
    const gridP = document.createElement('div');
    gridP.className = 'item-grid';
    for (const o of Object.values(SEAT_PADS)) {
      const unlocked = isUnlocked(save.progress, 'seatPads', o.id);
      const isPrev = previewLock && previewLock.customKey === 'seatPad' && previewLock.id === o.id;
      gridP.appendChild(makeItemCard({
        item: o, selected: save.custom.seatPad === o.id && !isPrev, previewing: isPrev, unlocked,
        icon: ICONS.chair, onClick: () => pickCosmetic('seatPad', o, unlocked),
      }));
    }
    secP.appendChild(gridP);
    if (SEAT_PADS[c.seatPad] && SEAT_PADS[c.seatPad].desc) {
      const d = document.createElement('div'); d.className = 'info-strip'; d.textContent = SEAT_PADS[c.seatPad].desc; secP.appendChild(d);
    }
    body.appendChild(secP);

    const secA = makeSection('個性配件', '純外觀');
    const gridA = document.createElement('div');
    gridA.className = 'item-grid';
    for (const o of Object.values(ACCESSORIES)) {
      const unlocked = isUnlocked(save.progress, 'accessories', o.id);
      const isPrev = previewLock && previewLock.customKey === 'accessory' && previewLock.id === o.id;
      gridA.appendChild(makeItemCard({
        item: o, selected: save.custom.accessory === o.id && !isPrev, previewing: isPrev, unlocked,
        icon: ICONS.gear, onClick: () => pickCosmetic('accessory', o, unlocked),
      }));
    }
    secA.appendChild(gridA);
    if (ACCESSORIES[c.accessory] && ACCESSORIES[c.accessory].desc) {
      const d = document.createElement('div'); d.className = 'info-strip'; d.textContent = ACCESSORIES[c.accessory].desc; secA.appendChild(d);
    }
    body.appendChild(secA);

    const note = document.createElement('div');
    note.className = 'info-strip muted';
    note.textContent = '椅背、座墊與所有配件皆為純外觀改裝，不會影響極速或踩地推力。';
    body.appendChild(note);
  } else if (garageTab === 'pet') {
    const ownedCount = UNLOCKABLE_PETS.filter((p) => isPetUnlocked(save.progress, p.id)).length;
    const secP = makeSection('辦公室飛寵', `已解鎖 ${ownedCount}/${UNLOCKABLE_PETS.length}・純外觀無加成`);
    const gridP = document.createElement('div');
    gridP.className = 'pet-grid';
    for (const o of Object.values(PETS)) {
      const unlocked = isPetUnlocked(save.progress, o.id);
      const isPrev = previewLock && previewLock.customKey === 'pet' && previewLock.id === o.id;
      const isEq = save.custom.pet === o.id && !isPrev;
      const canBuy = !unlocked && save.progress.parts >= o.cost;
      const ms = getPetMilestone(o, save.progress);

      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pet-card'
        + (isEq ? ' selected' : '')
        + (isPrev ? ' previewing' : '')
        + (unlocked ? '' : ' locked')
        + (canBuy ? ' affordable' : '');

      let metaHtml = '';
      if (isPrev) metaHtml = `<span class="item-meta preview">${ICONS.lock}預覽中</span>`;
      else if (isEq) metaHtml = `<span class="item-meta equipped">${ICONS.check}已裝備</span>`;
      else if (unlocked) metaHtml = `<span class="item-meta">已擁有</span>`;
      else if (canBuy) metaHtml = `<span class="item-meta can-buy">${ICONS.parts}${o.cost} 可購買</span>`;
      else metaHtml = `<span class="item-meta short">${ICONS.lock}${o.cost} 零件</span>`;

      const msHtml = !unlocked && ms
        ? `<div class="pet-milestone">
            <div class="pet-ms-row"><span>免費條件：${ms.label}</span><b>${ms.progressText}</b></div>
            <div class="pet-ms-bar"><i style="width:${ms.pct}%;background:${o.accent}"></i></div>
          </div>`
        : '';

      b.innerHTML = `
        <div class="pet-card-top">
          <div class="pet-card-ico" style="color:${o.accent};border-color:${o.accent}44">${PET_ICON_MAP[o.id] || ICONS.pet}</div>
          <div class="pet-card-head">
            <div class="pet-name-row">
              <span class="pet-name">${o.name}</span>
              ${o.id !== 'none' ? `<span class="pet-trait-badge" style="color:${o.accent};border-color:${o.accent}55">${o.trait}</span>` : ''}
            </div>
            <div class="pet-desc">${o.desc}</div>
          </div>
          <div class="pet-meta-col">${metaHtml}</div>
        </div>
        ${msHtml}
      `;
      b.onclick = () => pickCosmetic('pet', o, unlocked);
      gridP.appendChild(b);
    }
    secP.appendChild(gridP);
    body.appendChild(secP);

    const note = document.createElement('div');
    note.className = 'info-strip muted';
    note.textContent = '點擊未解鎖飛寵可在左側舞台即時預覽；所有飛寵皆為純外觀與專屬粒子特效，零速度加成，紀錄挑戰完全公平。';
    body.appendChild(note);
  } else if (garageTab === 'pose') {
    const secV = makeSection('勝利姿勢', '即時預覽');
    const gridV = document.createElement('div');
    gridV.className = 'item-grid';
    for (const o of Object.values(VICTORY_POSES)) {
      const unlocked = isUnlocked(save.progress, 'victoryPoses', o.id);
      const isPrev = previewLock && previewLock.customKey === 'victoryPose' && previewLock.id === o.id;
      gridV.appendChild(makeItemCard({
        item: o, selected: save.custom.victoryPose === o.id && !isPrev, previewing: isPrev, unlocked,
        icon: ICONS.pose, onClick: () => pickCosmetic('victoryPose', o, unlocked),
      }));
    }
    secV.appendChild(gridV);
    if (VICTORY_POSES[c.victoryPose] && VICTORY_POSES[c.victoryPose].desc) {
      const d = document.createElement('div');
      d.className = 'info-strip';
      d.textContent = VICTORY_POSES[c.victoryPose].desc + '（左側舞台正循環播放中）';
      secV.appendChild(d);
    }
    body.appendChild(secV);

    const secT = makeSection('選手稱號');
    const listT = document.createElement('div');
    listT.style.cssText = 'display:flex;flex-direction:column;gap:5px;';
    for (const o of Object.values(TITLES)) {
      const unlocked = isUnlocked(save.progress, 'titles', o.id);
      const isPrev = previewLock && previewLock.customKey === 'title' && previewLock.id === o.id;
      const isEq = save.custom.title === o.id && !isPrev;
      const canBuy = !unlocked && save.progress.parts >= o.cost;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'title-card' + (isEq ? ' selected' : '') + (isPrev ? ' previewing' : '') + (unlocked ? '' : ' locked');
      let meta = '';
      if (isPrev) meta = `<span class="item-meta preview">預覽中</span>`;
      else if (isEq) meta = `<span class="item-meta equipped">${ICONS.check}配戴中</span>`;
      else if (unlocked) meta = `<span class="item-meta">已擁有</span>`;
      else if (canBuy) meta = `<span class="item-meta can-buy">${ICONS.parts}${o.cost} 可解鎖</span>`;
      else meta = `<span class="item-meta short">${ICONS.lock}${o.cost}</span>`;
      b.innerHTML = `<span class="title-card-name">${o.name}</span>${meta}`;
      b.onclick = () => pickCosmetic('title', o, unlocked);
      listT.appendChild(b);
    }
    secT.appendChild(listT);
    body.appendChild(secT);

    const secR = makeSection('出賽紀錄');
    const rec = document.createElement('div');
    rec.className = 'record-grid';
    rec.innerHTML = `
      <div class="record-tile"><b>${save.progress.racesFinished}</b><small>完賽場次</small></div>
      <div class="record-tile"><b>${save.progress.wins}</b><small>奪冠次數</small></div>
      <div class="record-tile"><b>${save.progress.clearedTracks.length}/${Object.keys(TRACKS).length}</b><small>征服賽道</small></div>
    `;
    secR.appendChild(rec);
    const tip = document.createElement('div');
    tip.className = 'info-strip muted';
    tip.textContent = '完賽依名次獲得 15～60 零件，刷新最佳單圈額外 +15，每條賽道首次完賽額外 +30。';
    secR.appendChild(tip);
    body.appendChild(secR);
  }

  renderUnlockBar();
}

function onCustomChanged(resetPose = false) {
  persist();
  if (resetPose) previewPoseTime = 0;
  renderGarage();
  rebuildShowChair();
  updateMenuBadge();
}

function rebuildShowChair() {
  if (showChair) { scene.remove(showChair); disposeObject(showChair); }
  const ec = effectiveCustom();
  showChair = buildChair(ec);
  scene.add(showChair);
  placeShowChair();
  showroomPet.setPet(ec.pet);
}
let showTrack = null;
// 展示台台面在 y = 0；把椅子抬到滾輪最低點剛好貼齊台面（不懸空、不陷入）
const _groundBox = new THREE.Box3();
function groundChairOnStudio(ch) {
  ch.position.y = 0;
  ch.updateMatrixWorld(true);
  let minY = Infinity;
  const casters = ch.userData.groundParts || ch.userData.casters || [];
  for (const c of casters) {
    _groundBox.setFromObject(c);
    if (!_groundBox.isEmpty()) minY = Math.min(minY, _groundBox.min.y);
  }
  if (!Number.isFinite(minY)) {
    _groundBox.setFromObject(ch);
    minY = _groundBox.min.y;
  }
  ch.position.y = Number.isFinite(minY) ? -minY : 0;
  ch.updateMatrixWorld(true);
}
function placeShowChair() {
  if (!showChair) return;
  if (studio.active) {
    showChair.position.set(0, 0, 0);
    showChair.userData.baseHeading = 0;
    groundChairOnStudio(showChair);
    studio.setStageRadius(1.62);
    studio.setContact(0, 0, 1.25, true);
    return;
  }
  if (!showTrack) return;
  const p = showTrack.pointAtS(showTrack.length - 6, -showTrack.halfWidth * 0.42);
  showChair.position.set(p.x, 0, p.z);
  showChair.userData.baseHeading = p.heading;
}

// 進入極簡攝影棚：收起（快取）目前賽道與其燈光，換上攝影棚背景、霧與打光
function enterStudio() {
  if (raceRenderer.envGroup || raceRenderer.views.length) raceRenderer.clear();
  if (!studio.studioEnv) {
    try {
      const pmrem = new THREE.PMREMGenerator(renderer);
      const envScene = new THREE.Scene();
      const dome = new THREE.Mesh(new THREE.SphereGeometry(10, 24, 16), new THREE.ShaderMaterial({
        side: THREE.BackSide,
        vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
        fragmentShader: 'varying vec3 vP; void main(){ float h = normalize(vP).y; vec3 top = vec3(0.20,0.24,0.34); vec3 mid = vec3(0.42,0.36,0.28); vec3 bot = vec3(0.03,0.035,0.05); vec3 c = h > 0.0 ? mix(mid, top, smoothstep(0.0, 0.8, h)) : mix(mid, bot, smoothstep(0.0, -0.6, h)); gl_FragColor = vec4(c, 1.0); }',
      }));
      envScene.add(dome);
      studioEnvRT = pmrem.fromScene(envScene, 0.04);
      pmrem.dispose();
      studio.studioEnv = studioEnvRT.texture;
    } catch (e) { console.warn('攝影棚環境反射建立失敗', e); }
  }
  studio.enter();
  envKey = 'studio';
}

// ---------- 背景預先建立其他賽道 ----------
let envLock = Promise.resolve();
function withEnvLock(fn) {
  const run = envLock.then(fn, fn);
  envLock = run.catch(() => {});
  return run;
}
let bgTarget = null;
const preparedEnvs = new Set();
const trackCache = new Map();
let preloadDone = false;
let prewarmStarted = false;
const nextPaint = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
function isEnvPreloaded(eid) {
  return !!eid && raceRenderer.hasEnv(eid) && preparedEnvs.has(eid);
}
function getOrCreateTrack(trackId, dir) {
  const eid = envIdFor(trackId, dir);
  let tr = trackCache.get(eid);
  if (!tr) {
    tr = new Track(TRACKS[trackId], 40, { direction: dir });
    trackCache.set(eid, tr);
  }
  return tr;
}
let foregroundWaiting = 0;
let foregroundTrack = null;
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
const fgBusy = () => foregroundWaiting > 0;
const later = () => new Promise((r) => setTimeout(r, 0));
const partialEnvs = new Map();

async function bgPrepareTrack(trackId, track) {
  if (fgBusy()) return false;
  if (showChair) showChair.visible = true;
  showTrack = track;
  placeShowChair();
  poseShowScene();
  await waitForTextures();
  if (fgBusy()) return false;
  await later();
  if (fgBusy()) return false;
  if (typeof renderer.compileAsync === 'function') await renderer.compileAsync(scene, camera);
  if (fgBusy()) return false;
  await later();
  if (fgBusy()) return false;
  if (!bgTarget) bgTarget = new THREE.WebGLRenderTarget(Math.max(1, canvas.width), Math.max(1, canvas.height), { depthBuffer: true });
  const prevTarget = renderer.getRenderTarget();
  const prevShadowAuto = renderer.shadowMap.autoUpdate;
  renderer.shadowMap.autoUpdate = true;
  renderer.shadowMap.needsUpdate = true;
  renderer.setRenderTarget(bgTarget);
  const saved = [];
  scene.traverse((o) => {
    if (o.isMesh || o.isSprite || o.isLine || o.isPoints) {
      saved.push([o, o.visible, o.frustumCulled]);
      o.visible = true; o.frustumCulled = false;
    }
  });
  renderer.render(scene, camera);
  for (const [o, v, fc] of saved) { o.visible = v; o.frustumCulled = fc; }
  renderer.setRenderTarget(prevTarget);
  renderer.shadowMap.autoUpdate = prevShadowAuto;
  if (fgBusy()) return false;
  renderer.render(scene, camera);
  preparedEnvs.add(trackId);
  partialEnvs.delete(trackId);
  return true;
}

async function prewarmTrack(trackId) {
  if (fgBusy()) return;
  if (preparedEnvs.has(trackId)) return;
  if (state !== 'menu' && state !== 'garage') return;
  if (!raceRenderer.envGroup || !envTrackId) return;
  const prevTrack = envTrackId;
  if (prevTrack === trackId) return;
  const showVisible = showChair ? showChair.visible : false;
  const savedTrack = showTrack;
  preparing = true;
  let track = null;
  try {
    raceRenderer.parkEnv();
    if (raceRenderer.restoreEnv(trackId)) {
      track = partialEnvs.get(trackId) || new Track(TRACKS[trackId]);
    } else {
      track = new Track(TRACKS[trackId]);
      await raceRenderer.load({ track, racers: [] });
    }
    partialEnvs.set(trackId, track);
    await bgPrepareTrack(trackId, track);
  } catch (e) {
    console.warn('背景預先建立賽道失敗', e);
  } finally {
    const handOver = foregroundWaiting > 0 && foregroundTrack === trackId && !!raceRenderer.envGroup && raceRenderer.envTrackId === trackId && state !== 'race';
    if (handOver) {
      envTrackId = trackId;
      if (showChair) showChair.visible = showVisible;
      placeShowChair();
      preparing = false;
    } else {
      if (raceRenderer.envGroup && raceRenderer.envTrackId === trackId) raceRenderer.parkEnv();
      if (!raceRenderer.envGroup) raceRenderer.restoreEnv(prevTrack);
      envTrackId = prevTrack;
      showTrack = savedTrack;
      if (showChair) showChair.visible = showVisible;
      placeShowChair();
      poseShowScene();
      renderer.render(scene, camera);
      preparing = false;
    }
  }
}

async function prewarmOtherTracks() {
  if (prewarmStarted) return;
  prewarmStarted = true;
  // 僅在背景非同步預載貼圖與 HDR，不再於主畫面搶鎖同步烘培其他賽道（避免切換秋名／赤城時嚴重卡頓與畫面錯亂）
  prefetchOtherTracks(save.trackId).catch(() => {});
}
const prewarmTries = new Map();

async function ensureEnvironment(trackId, direction = undefined, { showLoader = true } = {}) {
  const dir = normalizeDirection(trackId, direction ?? (trackId === save.trackId ? save.direction : 'forward'));
  const eid = envIdFor(trackId, dir);
  if (envKey === eid) return false;
  const needLoader = showLoader && !isEnvPreloaded(eid);
  if (needLoader) showLoading();
  const reuse = envTrackId === eid && !!raceRenderer.envGroup;
  if (!reuse) raceRenderer.clear();
  if (showChair) { scene.remove(showChair); }
  showTrack = getOrCreateTrack(trackId, dir);
  const fakeWorld = { track: showTrack, racers: [] };
  await raceRenderer.load(fakeWorld, { reuseEnv: reuse });
  envTrackId = eid;
  envKey = eid;
  if (showChair) scene.add(showChair);
  placeShowChair();
  envPrepared = preparedEnvs.has(eid);
  return needLoader;
}

// ---------- 流程 ----------
function clearLobbyLineup() {
  resetLobbyViewShift();
  if (lobbyGroup) {
    scene.remove(lobbyGroup);
    disposeObject(lobbyGroup);
    lobbyGroup = null;
  }
  lobbyLineupKey = '';
}

function buildLobbyLineup(room) {
  if (!room) return;
  if (!studio.active && !showTrack) return;
  if (state !== 'mpLobby') return; // 不在等候室就不建立排隊展示
  const key = room.players.map((p) => `${p.id}:${p.name}:${JSON.stringify(p.custom)}:${p.connected ? 1 : 0}`).join('|');
  if (lobbyLineupKey === key && lobbyGroup) return;
  clearLobbyLineup();
  lobbyLineupKey = key;
  const grp = new THREE.Group();
  const list = room.players;
  const n = list.length;
  const spacing = n <= 3 ? 1.55 : n <= 5 ? 1.32 : 1.15;
  const basePt = studio.active ? { x: 0, z: 0, heading: 0 } : showTrack.pointAtS(showTrack.length - 7, 0);
  const rightX = Math.cos(basePt.heading);
  const rightZ = -Math.sin(basePt.heading);

  list.forEach((p, idx) => {
    const off = (idx - (n - 1) / 2) * spacing;
    const depth = -Math.abs(idx - (n - 1) / 2) * 0.28;
    const fx = Math.sin(basePt.heading), fz = Math.cos(basePt.heading);
    const ch = buildChair(p.custom, { riderVariant: p.custom?.riderIndex ?? 0 });
    ch.position.set(basePt.x + rightX * off + fx * depth, 0, basePt.z + rightZ * off + fz * depth);
    ch.rotation.y = basePt.heading + (ch.userData.backrestFront === false ? 0 : Math.PI);
    if (studio.active) groundChairOnStudio(ch);
    const cv = document.createElement('canvas');
    cv.width = 256; cv.height = 60;
    const g = cv.getContext('2d');
    g.font = '800 28px "Noto Sans TC", "Microsoft JhengHei", system-ui, sans-serif';
    const label = p.name;
    const tw = Math.min(220, g.measureText(label).width);
    const pw = Math.max(82, tw + 34);
    const px = (256 - pw) / 2;
    g.fillStyle = p.id === mpClient.playerId ? 'rgba(243,245,248,0.94)' : 'rgba(10,14,22,0.85)';
    g.beginPath(); g.roundRect(px, 10, pw, 40, 8); g.fill();
    g.fillStyle = p.id === mpClient.playerId ? '#0b0d12' : '#f8fafc';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(label, 128, 31, pw - 16);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
    sp.position.set(0, 1.85, 0);
    sp.scale.set(1.25, 0.29, 1);
    ch.add(sp);
    grp.add(ch);
  });

  grp.userData.center = new THREE.Vector3(basePt.x, 0.75, basePt.z);
  grp.userData.baseHeading = basePt.heading;
  grp.userData.count = n;
  lobbyGroup = grp;
  scene.add(grp);
  if (studio.active) {
    const halfSpan = ((n - 1) / 2) * spacing + 0.6;
    studio.setStageRadius(Math.max(1.62, halfSpan + 0.35));
    studio.setContact(0, 0, 1.25, false);
  }
}

// 直向手機的等候大廳：房間面板疊在下方，把 3D 排隊畫面（含頭頂名字）框進面板上方的可見區域。
let lobbyViewShifted = false;
function resetLobbyViewShift() {
  if (!lobbyViewShifted) return;
  lobbyViewShifted = false;
  camera.updateProjectionMatrix();
}

function lobbyPortraitVisibleBand() {
  // 與 CSS「@media (max-width: 760px) and (orientation: portrait)」一致
  if (!(innerWidth <= 760 && innerHeight >= innerWidth)) return null;
  const lobby = document.getElementById('mpLobby');
  if (!lobby || lobby.classList.contains('hidden')) return null;
  const topbar = lobby.querySelector('.lobby-topbar');
  const panel = lobby.querySelector('.lobby-panel');
  if (!topbar || !panel) return null;
  const top = topbar.getBoundingClientRect().bottom + 6;
  let bottom = panel.getBoundingClientRect().top - 6;
  const notice = document.getElementById('lobbyNotice');
  if (notice && !notice.classList.contains('hidden')) {
    bottom = Math.min(bottom, notice.getBoundingClientRect().top - 4);
  }
  if (!(bottom - top > 40)) return null;
  return { top, bottom };
}

const _lobbyBox = new THREE.Box3();
const _lobbyCorner = new THREE.Vector3();
const LOBBY_SWAY = 0.28; // poseLobbyScene 的左右擺動幅度
function fitLobbyLineupToBand(band, camAngle, dist) {
  lobbyGroup.updateMatrixWorld(true);
  _lobbyBox.setFromObject(lobbyGroup);
  if (_lobbyBox.isEmpty()) return;
  const h = innerHeight, w = innerWidth;
  const c = lobbyGroup.userData.center;
  const cy = camera.position.y;
  const measure = () => {
    camera.updateMatrixWorld(true);
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < 8; i++) {
      _lobbyCorner.set(
        i & 1 ? _lobbyBox.max.x : _lobbyBox.min.x,
        i & 2 ? _lobbyBox.max.y : _lobbyBox.min.y,
        i & 4 ? _lobbyBox.max.z : _lobbyBox.min.z,
      ).project(camera);
      const sx = (_lobbyCorner.x + 1) / 2 * w;
      const sy = (1 - _lobbyCorner.y) / 2 * h;
      minX = Math.min(minX, sx); maxX = Math.max(maxX, sx);
      minY = Math.min(minY, sy); maxY = Math.max(maxY, sy);
    }
    return { minX, maxX, minY, maxY };
  };
  const place = (angle, d) => {
    camera.position.set(c.x + Math.sin(angle) * d, cy, c.z + Math.cos(angle) * d);
    camera.lookAt(c.x, 0.15, c.z);
  };
  const bandH = band.bottom - band.top;
  const availW = w - 24;
  // 取整個擺動範圍內最需要的距離，避免鏡頭左右擺時遠近跟著跳動
  const baseAngle = (lobbyGroup.userData.baseHeading || 0) + Math.PI;
  let fitDist = dist;
  for (const off of [-LOBBY_SWAY, 0, LOBBY_SWAY]) {
    let d = dist;
    for (let iter = 0; iter < 4; iter++) {
      place(baseAngle + off, d);
      const m = measure();
      const need = Math.max((m.maxY - m.minY) / bandH, (m.maxX - m.minX) / availW);
      if (!(need > 1.001)) break;
      d *= need * 1.03;
    }
    fitDist = Math.max(fitDist, d);
  }
  place(camAngle, fitDist);
  const m = measure();
  const shiftPx = (band.top + band.bottom) / 2 - (m.minY + m.maxY) / 2;
  // 投影矩陣偏移：整個畫面垂直平移 shiftPx（負值＝往上）
  camera.projectionMatrix.elements[9] += (2 * shiftPx) / h;
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  lobbyViewShifted = true;
}
function poseLobbyScene() {
  if (!lobbyGroup) return;
  resetLobbyViewShift();
  const c = lobbyGroup.userData.center;
  const bh = lobbyGroup.userData.baseHeading || 0;
  const n = lobbyGroup.userData.count || 1;
  const w = innerWidth, h = innerHeight;
  const portrait = w / h < 1;
  const dist = (portrait ? 5.2 : 4.8) + Math.max(0, n - 1) * (portrait ? 0.85 : 0.65);
  const camAngle = bh + Math.PI + Math.sin(showAngle * 0.35) * 0.28;
  const cx = c.x + Math.sin(camAngle) * dist;
  const cz = c.z + Math.cos(camAngle) * dist;
  const cy = portrait ? 2.45 : 2.15;
  camera.position.set(cx, cy, cz);

  let tx = c.x, tz = c.z, ty = portrait ? 0.15 : 0.75;
  if (!portrait) {
    const fdx = c.x - cx, fdz = c.z - cz;
    const fl = Math.hypot(fdx, fdz) || 1;
    const rx = -fdz / fl, rz = fdx / fl;
    const shift = dist * 0.22;
    tx += rx * shift;
    tz += rz * shift;
  }
  camera.lookAt(tx, ty, tz);
  if (portrait) {
    const band = lobbyPortraitVisibleBand();
    if (band) fitLobbyLineupToBand(band, camAngle, dist);
  }
  if (raceRenderer.sun && !studio.active) {
    const d = raceRenderer.cfg.sun.dir;
    raceRenderer.sun.position.set(c.x + d[0] * 30, d[1] * 30, c.z + d[2] * 30);
    raceRenderer.sun.target.position.set(c.x, 0, c.z);
  }
  if (studio.active) studio.update(c.x, c.z);
}

async function syncLobbyEnvironmentAndLineup(room) {
  if (!room || state !== 'mpLobby') return;
  if (!studio.active) {
    foregroundWaiting++;
    foregroundTrack = room.trackId;
    let showedLoader = false;
    try {
      const epoch = lobbyEpoch;
      await withEnvLock(async () => {
        if (epoch !== lobbyEpoch || state !== 'mpLobby') return; // 等待期間已離開等候室
        enterStudio();
        if (epoch !== lobbyEpoch || state !== 'mpLobby') return;
        if (showChair) showChair.visible = false;
        buildLobbyLineup(room);
        poseLobbyScene();
      });
    } finally {
      foregroundWaiting--;
      if (showedLoader && state === 'mpLobby') hideLoading();
    }
  } else {
    if (showChair) showChair.visible = false;
    buildLobbyLineup(room);
    poseLobbyScene();
  }
}

async function goMpHub() {
  stopAttract();
  previewLock = null;
  manualOrbitActive = false;
  invalidateLobbyLineup();
  state = 'mpHub';
  cancelRaceEntry();
  endRace();
  enterStudio();
  if (!showChair) rebuildShowChair();
  else placeShowChair();
  showChair.visible = true;
  show('mpHub');
  mpUI.enterHub();
  $('touch').classList.remove('show');
  $('pushHint').classList.add('hidden');
  document.body.classList.remove('playing');
}

async function goMpLobby(room) {
  if (!room) return;
  stopAttract();
  mpUI.exitHub();
  previewLock = null;
  manualOrbitActive = false;
  garageReturnTo = 'menu';
  foregroundWaiting++;
  foregroundTrack = room.trackId;
  const needLoader = false;
  const token = loadingToken;
  const epoch = lobbyEpoch;
  try {
    await withEnvLock(async () => {
      if (epoch !== lobbyEpoch) {
        // 等待期間已開始比賽或離開房間：不要回到等候室，也不要重建排隊展示
        if (needLoader && token === loadingToken) hideLoading();
        return;
      }
      preparing = true;
      state = 'mpLobby';
      isMultiplayerRace = false;
      cancelRaceEntry();
      endRace();
      enterStudio();
      if (epoch !== lobbyEpoch) {
        preparing = false;
        if (needLoader && token === loadingToken) hideLoading();
        return;
      }
      if (showChair) showChair.visible = false;
      buildLobbyLineup(room);
      mpUI.renderLobby();
      show('mpLobby');
      poseLobbyScene();
      await prepareSceneForRender(renderer, scene, camera, { skipRender: envPrepared });
      preparedEnvs.add(envTrackId);
      envPrepared = false;
      preparing = false;
      if (needLoader && token === loadingToken) hideLoading();
    });
  } catch (e) {
    console.warn(e);
    preparing = false;
    if (needLoader && token === loadingToken) hideLoading();
  } finally {
    foregroundWaiting--;
  }
  $('touch').classList.remove('show');
  $('pushHint').classList.add('hidden');
  document.body.classList.remove('playing');
}

async function startMultiplayerRace(msg) {
  if (!validatePlayerId(save.playerName || '').ok) {
    mpUI.requirePlayerId(() => startMultiplayerRace(msg));
    return;
  }
  stopAttract();
  const { config, yourId, state: initialState } = msg;
  mpUI.exitHub();
  previewLock = null;
  manualOrbitActive = false;
  invalidateLobbyLineup();
  foregroundWaiting++;
  foregroundTrack = config.trackId;
  const targetEid = envIdFor(config.trackId, config.direction);
  beginRaceEntry('mp');
  const entry = raceEntry;
  mpGateRaceActive = true;
  if (msg.gate) mpGate = { ...msg.gate, recvAt: performance.now() };
  else if (!msg.resumed) mpGate = null;
  await paintLoadingScreen();
  try {
    await withEnvLock(async () => {
      // 伺服器在 race_start 之後緊接著送 room_state；若當時還停在等候室狀態，會把排隊展示建回來。
      // 這裡再清一次，確保比賽場景不會留下等候室的展示模型。
      invalidateLobbyLineup();
      preparing = true;
      state = 'race';
      isMultiplayerRace = true;
      isGhostChallenge = false;
      isDailyChallenge = false;
      isEliminationRace = false;
      activeDailyChallenge = null;
      activeLocalPlayerId = yourId;
      lastRaceTrackId = config.trackId;
      resultsShown = false;
      paused = false;
      endRace();
      show('race');
      if (showChair) showChair.visible = false;
      studio.leave();
      const reuse = envTrackId === targetEid && !!raceRenderer.envGroup;
      if (!reuse) raceRenderer.clear();
      envKey = null;
      session = createSession(config, {
        mode: 'network',
        client: mpClient,
        localPlayerId: yourId,
        initialState,
      });
      try {
        await raceRenderer.load(session.world, {
          reuseEnv: reuse,
          localPlayerId: yourId,
          getRenderOffset: (id) => session.getRenderOffset?.(id),
        });
        envTrackId = targetEid;
        raceRenderer.update(0, 1, 'race');
        raceRenderer.hideNearCamera('race');
        await prepareSceneForRender(renderer, scene, camera);
      } catch (e) {
        console.warn('多人賽道準備失敗', e);
      }
      session.start();
      preparing = false;
      // 本機載入完成：回報伺服器，並依伺服器目前階段決定等待其他玩家、播放開場鏡頭或直接比賽
      if (raceEntry === entry) {
        entry.phase = 'waiting';
        mpClient.send({ type: 'race_loaded' });
        const g = mpGate;
        if (!g) {
          // 舊版伺服器沒有開賽前等待流程：維持原本直接進入
          entry.phase = 'done';
          hideRaceEntryLoader(entry);
        } else if (g.stage === 'go' || session.world.phase !== 'countdown') {
          entry.phase = 'done';
          hideRaceEntryLoader(entry);
        } else if (g.stage === 'intro') {
          startIntro(entry, (g.elapsed || 0) + (performance.now() - g.recvAt) / 1000);
        } else {
          showWaitingOthers(entry);
        }
      }
      $('touch').classList.toggle('show', isTouch);
      document.body.classList.add('playing');
      $('centerMsg').classList.add('hidden');
      $('hudNetBadge').classList.remove('hidden');
      lastMsg = '';
    });
  } catch (e) {
    console.warn(e);
    preparing = false;
    if (raceEntry === entry) cancelRaceEntry();
  } finally {
    foregroundWaiting--;
  }
}

async function goMenu() {
  previewLock = null;
  manualOrbitActive = false;
  foregroundWaiting++;
  foregroundTrack = save.trackId;
  const needLoader = false;
  if (needLoader) showLoading();
  const token = loadingToken;
  try { await withEnvLock(() => goMenuLocked(token, { hideLoader: needLoader })); }
  catch (e) { console.warn(e); if (needLoader && token === loadingToken) hideLoading(); }
  finally { foregroundWaiting--; }
}
async function goMenuLocked(token = loadingToken, { hideLoader = true } = {}) {
  stopAttract();
  mpUI.exitHub();
  invalidateLobbyLineup();
  isMultiplayerRace = false;
  isGhostChallenge = false;
  isDailyChallenge = false;
  isEliminationRace = false;
  activeLocalPlayerId = 'player';
  garageReturnTo = 'menu';
  closeDailyModal();
  preparing = true;
  state = 'menu';
  setTrackSelectOpen(false); // 回到主選單時一律顯示大廳，不停留在選賽道畫面
  cancelRaceEntry();
  endRace();
  $('hudNetBadge').classList.add('hidden');
  enterStudio();
  rebuildShowChair();
  showChair.visible = true;
  renderTrackSelect();
  refreshServerRecords();
  show('menu');
  await finishShowScreen(token, { hideLoader });
  $('touch').classList.remove('show');
  $('pushHint').classList.add('hidden');
  document.body.classList.remove('playing');
  scheduleAttract();
}
async function goGarage() {
  previewLock = null;
  previewPoseTime = 0;
  garageCam = 'auto';
  manualOrbitActive = false;
  foregroundWaiting++;
  foregroundTrack = save.trackId;
  const needLoader = false;
  if (needLoader) showLoading();
  const token = loadingToken;
  try { await withEnvLock(() => goGarageLocked(token, { hideLoader: needLoader })); }
  catch (e) { console.warn(e); if (needLoader && token === loadingToken) hideLoading(); }
  finally { foregroundWaiting--; }
}
async function goGarageLocked(token = loadingToken, { hideLoader = true } = {}) {
  stopAttract();
  mpUI.exitHub();
  invalidateLobbyLineup();
  preparing = true;
  state = 'garage';
  cancelRaceEntry();
  endRace();
  enterStudio();
  rebuildShowChair();
  showChair.visible = true;
  renderGarage();
  $('btnGarageStart').innerHTML = garageReturnTo === 'lobby' ? `${ICONS.check}<span>套用並回大廳</span>` : `${ICONS.play}<span>開始比賽</span>`;
  $('btnGarageBack').textContent = garageReturnTo === 'lobby' ? '回大廳' : '返回';
  show('garage');
  await finishShowScreen(token, { hideLoader });
}

function endRace() {
  gameAudio.resetRace();
  ghostRecorder = null;
  activeGhostState.fetchToken++;
  activeGhostState.active = [];
  activeGhostState.deltaRef = null;
  activeGhostState.wrPendingApply = false;
  raceRenderer.clearGhosts();
  hideGhostDeltaHud();
  const ep = $('elimPill'); if (ep) ep.classList.add('hidden');
  const et = $('elimToast'); if (et) et.classList.add('hidden');
  lastElimPillKey = '';
  lastElimToastKey = '';
  if (session) {
    session.dispose();
    session = null;
  }
  paused = false;
}

async function startRace({ ghostChallenge = false, dailyChallenge = null, elimination = false } = {}) {
  if (!validatePlayerId(save.playerName || '').ok) {
    mpUI.requirePlayerId(() => startRace({ ghostChallenge, dailyChallenge, elimination }));
    return;
  }
  const daily = dailyChallenge || null;
  isDailyChallenge = !!daily;
  isGhostChallenge = !!ghostChallenge && !isDailyChallenge;
  isEliminationRace = !!elimination && !isDailyChallenge && !isGhostChallenge;
  if (daily) activeDailyChallenge = daily;
  const targetTrack = daily ? daily.trackId : save.trackId;
  if (isEliminationRace && !isEliminationTrack(targetTrack)) {
    save.trackId = 'office';
    persist();
  }
  closeDailyModal();
  previewLock = null;
  manualOrbitActive = false;
  foregroundWaiting++;
  foregroundTrack = daily ? daily.trackId : save.trackId;
  beginRaceEntry('local');
  const entry = raceEntry;
  const token = loadingToken;
  await paintLoadingScreen();
  try { await withEnvLock(() => startRaceLocked(token, { entry, ghostChallenge: isGhostChallenge, dailyChallenge: daily, elimination: isEliminationRace })); }
  catch (e) { console.warn(e); preparing = false; if (raceEntry === entry) cancelRaceEntry(); }
  finally { foregroundWaiting--; }
}
async function startRaceLocked(token = loadingToken, { entry = null, ghostChallenge = false, dailyChallenge = null, elimination = false } = {}) {
  stopAttract();
  mpClient.abandonReconnect();
  mpUI.clearRoom();
  mpUI.exitHub();
  invalidateLobbyLineup();
  isMultiplayerRace = false;
  const daily = dailyChallenge || null;
  isDailyChallenge = !!daily;
  isGhostChallenge = !!ghostChallenge && !isDailyChallenge;
  isEliminationRace = !!elimination && !isDailyChallenge && !isGhostChallenge;
  if (daily) activeDailyChallenge = daily;
  const raceTrackId = daily ? daily.trackId : save.trackId;
  const raceDir = daily ? daily.direction : localDirection();
  const raceEnvId = envIdFor(raceTrackId, raceDir);
  // 每日挑戰：臨時借用當天指定椅子與非自動油門選手，不改動玩家車庫存檔
  const raceCustom = daily
    ? { ...save.custom, chairType: daily.chairId, riderIndex: daily.riderIndex }
    : save.custom;
  activeLocalPlayerId = 'player';
  lastRaceTrackId = raceTrackId;
  preparing = true;
  state = 'race';
  resultsShown = false;
  paused = false;
  endRace();
  show('race');
  $('hudNetBadge').classList.add('hidden');
  if (showChair) showChair.visible = false;
  studio.leave();
  const reuse = envTrackId === raceEnvId && !!raceRenderer.envGroup;
  if (!reuse) raceRenderer.clear();
  envKey = null;
  const opponents = (isGhostChallenge || isDailyChallenge) ? 0 : 5;
  const config = RaceWorld.singlePlayerConfig({ trackId: raceTrackId, custom: raceCustom, opponents, seed: (Math.random() * 1e9) | 0, difficulty: aiDifficulty });
  config.direction = raceDir;
  if (isEliminationRace) config.mode = 'elimination';
  session = createSession(config);
  try {
    await raceRenderer.load(session.world, { reuseEnv: reuse, localPlayerId: 'player' });
    envTrackId = raceEnvId;
    if (!isDailyChallenge && !isEliminationRace) {
      prepareGhostsForCourse(config.trackId, config.direction, session.world.laps);
    } else {
      ghostRecorder = null;
      raceRenderer.clearGhosts();
      activeGhostState.active = [];
      activeGhostState.deltaRef = null;
    }
    raceRenderer.update(0, 1, 'race');
    raceRenderer.hideNearCamera('race');
    await prepareSceneForRender(renderer, scene, camera);
  } catch (e) {
    console.warn('場景準備失敗', e);
  }
  // 載入完成後先播放 5 秒開場鏡頭，結束才開始倒數（session 延後啟動）
  preparing = false;
  if (activeGhostState.wrPendingApply) {
    activeGhostState.wrPendingApply = false;
    applyActiveGhostsToRenderer();
  }
  if (entry && raceEntry === entry) startIntro(entry, 0);
  else session.start();
  $('touch').classList.toggle('show', isTouch);
  document.body.classList.add('playing');
  $('centerMsg').classList.add('hidden');
  lastMsg = '';
}

function exitGarage() {
  if (garageReturnTo === 'lobby' && mpUI.currentRoom) {
    mpUI.syncLocalCustomToRoom();
    goMpLobby(mpUI.currentRoom);
    return;
  }
  goMenu();
}
function handleQuitFromRace() {
  if (isMultiplayerRace) {
    mpClient.leaveRoom();
    mpUI.clearRoom();
    isMultiplayerRace = false;
    activeLocalPlayerId = 'player';
    goMpHub();
    return;
  }
  goMenu();
}
function leaveMultiplayerRoomToHub() {
  mpClient.leaveRoom();
  mpUI.clearRoom();
  isMultiplayerRace = false;
  activeLocalPlayerId = 'player';
  goMpHub();
}
function handleResultsAgain() {
  if (isResultsLocked()) return;
  // 多人結算畫面不提供「再來一場」：Enter（含按鈕取得焦點後按 Enter）不會重賽，也不會代替玩家按「回到房間」
  if (isMultiplayerRace) return;
  if (isDailyChallenge && activeDailyChallenge) {
    startRace({ dailyChallenge: activeDailyChallenge });
    return;
  }
  startRace({ ghostChallenge: isGhostChallenge, elimination: isEliminationRace });
}
function handleResultsMenu() {
  if (isResultsLocked()) return;
  // 多人結算畫面的「離開」：只讓自己離開房間，回到多人大廳（房間列表）
  if (isMultiplayerRace) {
    leaveMultiplayerRoomToHub();
    return;
  }
  goMenu();
}
function handleResultsGarage() {
  if (isResultsLocked()) return;
  if (isMultiplayerRace) {
    // 多人結算畫面不顯示改裝；若被觸發，只讓自己回到房間大廳
    showToast('請先回到房間再改裝');
    mpClient.returnLobby();
    return;
  }
  goGarage();
}

// ---------- 大廳 → 選賽道（本地遊玩） ----------
// AI 難度（單機比賽）：簡單 / 普通 / 困難，存在本機，預設普通。
const AI_DIFFICULTY_KEY = 'chair-racing:ai-difficulty';
function loadAiDifficulty() {
  try {
    const v = localStorage.getItem(AI_DIFFICULTY_KEY);
    return v === 'easy' || v === 'hard' ? v : 'normal';
  } catch (e) { return 'normal'; }
}
let aiDifficulty = loadAiDifficulty();
function syncAiDifficultyUI() {
  const box = $('aiDifficulty');
  if (!box) return;
  // 紀錄挑戰沒有 AI 對手，不顯示難度
  box.classList.toggle('hidden', trackSelectMode === 'ghost');
  for (const b of box.querySelectorAll('.ai-diff-btn')) {
    const on = b.dataset.difficulty === aiDifficulty;
    b.classList.toggle('active', on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
  }
}
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('.ai-diff-btn');
  if (!b) return;
  const v = b.dataset.difficulty;
  aiDifficulty = v === 'easy' || v === 'hard' ? v : 'normal';
  try { localStorage.setItem(AI_DIFFICULTY_KEY, aiDifficulty); } catch (err) { /* 無痕模式等 */ }
  syncAiDifficultyUI();
});

let trackSelectOpen = false;
let lastTrackTap = { id: null, at: 0 };
function setTrackSelectOpen(open, mode = trackSelectMode) {
  trackSelectOpen = !!open;
  if (trackSelectOpen) trackSelectMode = mode === 'ghost' ? 'ghost' : (mode === 'elim' ? 'elim' : 'race');
  $('lobbyView').classList.toggle('hidden', trackSelectOpen);
  $('trackSelectScreen').classList.toggle('hidden', !trackSelectOpen);
  $('menu').classList.toggle('tracks-open', trackSelectOpen);
  if (trackSelectOpen) {
    syncTrackSelectModeUI();
    renderTrackSelect();
    refreshServerRecords();
  }
}
function openTrackSelect(mode = 'race') { if (state === 'menu') setTrackSelectOpen(true, mode); }
function closeTrackSelect() { if (trackSelectOpen) setTrackSelectOpen(false); }

$('btnStart').onclick = () => openTrackSelect('race');
if ($('btnDailyMode')) $('btnDailyMode').onclick = () => openDailyModal();
if ($('btnElimMode')) $('btnElimMode').onclick = () => openTrackSelect('elim');
if ($('btnGhostMode')) $('btnGhostMode').onclick = () => openTrackSelect('ghost');
if ($('btnDailyClose')) $('btnDailyClose').onclick = closeDailyModal;
if ($('btnDailyBack')) $('btnDailyBack').onclick = closeDailyModal;
if ($('btnDailyStart')) $('btnDailyStart').onclick = () => {
  const daily = activeDailyChallenge || getDailyChallenge();
  startRace({ dailyChallenge: daily });
};
if ($('dailyModal')) $('dailyModal').onclick = (e) => { if (e.target.id === 'dailyModal') closeDailyModal(); };
$('btnTrackBack').onclick = closeTrackSelect;
$('btnTrackStart').onclick = () => startRace({ ghostChallenge: trackSelectMode === 'ghost', elimination: trackSelectMode === 'elim' });
$('btnTrackRecords').onclick = () => openRecordsModal(save.trackId, localDirection());
$('btnMpOpen').onclick = () => { if ($('btnMpOpen').disabled) return; mpUI.requirePlayerId(() => goMpHub()); };
$('btnMpHubBack').onclick = goMenu;
$('btnGarage').onclick = () => { garageReturnTo = 'menu'; goGarage(); };
// 合併後的玩家名牌：點擊開啟遊戲 ID 設定（改裝請用「椅子與改裝」）
$('menuDriverCard').onclick = () => mpUI.openIdModal({ title: save.playerName ? '變更遊戲 ID' : '設定你的遊戲 ID' });
$('btnGarageBack').onclick = exitGarage;
$('btnGarageTopBack').onclick = exitGarage;
$('btnGarageStart').onclick = () => {
  if (garageReturnTo === 'lobby' && mpUI.currentRoom) {
    mpUI.syncLocalCustomToRoom();
    goMpLobby(mpUI.currentRoom);
    return;
  }
  startRace();
};
$('btnPause').onclick = () => togglePause();
$('btnResume').onclick = () => togglePause(false);
$('btnRestart').onclick = () => {
  if (isMultiplayerRace) return;
  if (isDailyChallenge && activeDailyChallenge) startRace({ dailyChallenge: activeDailyChallenge });
  else startRace({ ghostChallenge: isGhostChallenge, elimination: isEliminationRace });
};
$('btnQuit').onclick = handleQuitFromRace;
// ---------- 設定（鏡頭距離、背景音樂與音效音量） ----------
const rearviewMirror = new RearviewMirror(renderer, scene);
// 後視鏡只在比賽進行中顯示：倒數、比賽中、完賽後等待結算；暫停、結算畫面、開場載入／等待／開場運鏡時隱藏
function rearviewShouldShow(world) {
  if (!rearviewMirror.enabled || state !== 'race' || !world) return false;
  if (raceEntry && raceEntry.phase !== 'done') return false;
  return world.phase === 'countdown' || world.phase === 'racing' || world.phase === 'finished';
}
function updateRearviewMirror(world, mode) {
  const el = $('rearviewMirror');
  const show = mode === 'race' && rearviewShouldShow(world);
  if (el) el.classList.toggle('hidden', !show);
  document.body.classList.toggle('rearview-on', show);
  if (show) rearviewMirror.render(el, raceRenderer);
}

function applySetting(key, st = save.settings) {
  if (key === undefined || key === 'cameraDist') raceRenderer.setCameraDist(st.cameraDist);
  if (key === undefined || key === 'musicVol') gameMusic.setVolume(st.musicVol / 100);
  if (key === undefined || key === 'sfxVol') gameAudio.setVolume(st.sfxVol / 100);
  if (key === undefined || key === 'rearviewMirror') {
    rearviewMirror.setEnabled(st.rearviewMirror !== false);
    if (st.rearviewMirror === false) {
      const el = $('rearviewMirror');
      if (el) el.classList.add('hidden');
      document.body.classList.remove('rearview-on');
    }
  }
  if (key === undefined || key === 'ghostTarget') {
    syncGhostToggleButtons();
    applyActiveGhostsToRenderer();
  }
}
const settingsUI = createSettingsUI({
  settings: save.settings,
  onChange: (key) => { applySetting(key); persist(); },
  onReset: () => { applySetting(); persist(); },
});
$('btnSettings').onclick = () => settingsUI.open();
$('btnPauseSettings').onclick = () => settingsUI.open();
applySetting(); // 套用存檔中的設定
if ($('settingsVersion')) $('settingsVersion').textContent = APP_VERSION ? `椅上拉力賽 ${APP_VERSION}` : '椅上拉力賽';

$('btnRecords').onclick = () => openRecordsModal(save.trackId, localDirection());
$('btnRecordsClose').onclick = closeRecordsModal;
$('recordsModal').addEventListener('click', (e) => { if (e.target === $('recordsModal')) closeRecordsModal(); });
window.addEventListener('keydown', (e) => { if (e.code === 'Escape' && !$('recordsModal').classList.contains('hidden')) closeRecordsModal(); });
// 選賽道畫面按 Escape 返回大廳（設定、最佳紀錄、ID 視窗開著時先交給它們處理）
window.addEventListener('keydown', (e) => {
  if (e.code !== 'Escape' || state !== 'menu' || !trackSelectOpen) return;
  if (!$('recordsModal').classList.contains('hidden') || !$('settingsModal').classList.contains('hidden')) return;
  const idModal = $('idModal');
  if (idModal && !idModal.classList.contains('hidden')) return;
  closeTrackSelect();
}, true);
$('btnAgain').onclick = () => {
  if (isResultsLocked()) return;
  // 多人結算畫面的「回到房間」：只讓自己回到房間大廳，等伺服器回覆 returned_to_lobby 後切換畫面
  if (isMultiplayerRace) {
    if (state === 'results') mpClient.returnLobby();
    return;
  }
  handleResultsAgain();
};
$('btnResultsMenu').onclick = handleResultsMenu;
$('btnResultsGarage').onclick = handleResultsGarage;

function togglePause(force) {
  if (state !== 'race' && state !== 'pause') return;
  paused = force === undefined ? !paused : force;
  state = paused ? 'pause' : 'race';
  $('btnRestart').classList.toggle('hidden', isMultiplayerRace);
  $('btnQuit').innerHTML = isMultiplayerRace ? `${ICONS.logout}<span>離開房間</span>` : `${ICONS.home}<span>回到主選單</span>`;
  $('pause').classList.toggle('hidden', !paused);
  $('touch').classList.toggle('show', isTouch && !paused);
}
controls.onAnyKey = (code) => {
  if (isTypingTarget(document.activeElement)) return;
  if (code === 'Escape' || code === 'KeyP') togglePause();
  if (code === 'Enter' && state === 'results') handleResultsAgain();
};

// ---------- HUD ----------
function fmtTime(t) {
  if (!t && t !== 0) return '--';
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(3).padStart(6, '0')}`;
}

let lastMsg = '';
let hintHtml = '';
let lastStandingHtml = '';
function updatePushHint(world, p) {
  const el = $('pushHint');
  const racing = state === 'race' && !p.finished && (world.phase === 'countdown' || world.time < 7);
  el.classList.toggle('hidden', !racing);
  if (!racing) return;
  const txt = p.stats?.autoThrottle
    ? (isTouch ? '自動油門・按住左/右轉向' : '自動油門・按住 A 左轉・D 右轉')
    : (isTouch ? '左右交替踩地直走' : 'A 左腳・D 右腳 交替踩地');
  const html = `<span>${txt}</span><span class="feet"><i class="${p.pushL >= 0 ? 'on' : ''}">左</i><i class="${p.pushR >= 0 ? 'on' : ''}">右</i></span>`;
  if (html !== hintHtml) { hintHtml = html; el.innerHTML = html; }
}
function setCenter(msg) {
  if (msg === lastMsg) return;
  lastMsg = msg;
  const el = $('centerMsg');
  if (!msg) el.classList.add('hidden');
  else {
    el.textContent = msg;
    el.classList.remove('hidden');
    el.style.animation = 'none';
    void el.offsetWidth;
    el.style.animation = '';
  }
}

// ---------- 完成每圈提示（繞圈賽道） ----------
// 以本地玩家 lap 的變化判斷：lap 由 0→1 起才是完成第 1 圈（起跑線在起跑格前方，開賽時不會跨線）。
// 單機與多人（伺服器快照）都直接讀 world 內的 lap，不依賴事件，因此多人模式同樣有效。
const lapBanner = { world: null, lap: 0, best: 0, timer: null };
function hideLapBanner() {
  if (lapBanner.timer) { clearTimeout(lapBanner.timer); lapBanner.timer = null; }
  const el = $('lapBanner');
  if (el) el.classList.add('hidden');
}
function showLapBanner(title, timeText, isBest, final) {
  const el = $('lapBanner');
  el.classList.toggle('final', !!final);
  el.classList.toggle('best', !!isBest);
  $('lapBannerTitle').textContent = title;
  $('lapBannerTime').textContent = timeText;
  $('lapBannerBest').classList.toggle('hidden', !isBest);
  el.classList.remove('hidden');
  el.style.animation = 'none';
  void el.offsetWidth;
  el.style.animation = '';
  if (lapBanner.timer) clearTimeout(lapBanner.timer);
  lapBanner.timer = setTimeout(() => { el.classList.add('hidden'); lapBanner.timer = null; }, 2600);
}
function trackLapBanner(world) {
  const p = world.racers.find((r) => r.id === activeLocalPlayerId);
  if (!p) return;
  if (lapBanner.world !== world) {
    lapBanner.world = world;
    lapBanner.lap = p.lap;
    lapBanner.best = 0;
    hideLapBanner();
    return;
  }
  const prev = lapBanner.lap;
  if (p.lap === prev) return;
  lapBanner.lap = p.lap;
  if (world.open || world.isElimination) return; // 單程山道／淘汰生存賽沒有圈數提示
  if (p.lap !== prev + 1 || prev < 0) return; // 重連或重置造成的跳動不提示
  if (p.lap < 1) return;
  // 第 1 圈模擬沒有寫入 lastLap（只在 lap > 1 時記錄），改用跨線後重設的 lapStartTime
  const lapTime = p.lap === 1 ? p.lapStartTime : p.lastLap;
  if (!(lapTime > 0)) return;
  const isBest = !lapBanner.best || lapTime < lapBanner.best - 1e-6;
  if (isBest) lapBanner.best = lapTime;
  const timeText = `第 ${p.lap} 圈 ${fmtTime(lapTime)}`;
  if (p.finished || p.lap >= world.laps) {
    showLapBanner('完成比賽', timeText, isBest, true);
  } else if (p.lap + 1 === world.laps) {
    showLapBanner('最後一圈', timeText, isBest, true);
  } else {
    showLapBanner(`第 ${p.lap + 1} 圈`, timeText, isBest, false);
  }
}

// 第一名抵達終點後的結算倒數：所有玩家（包含仍在比賽中的人）都看得到

function hideNitroHud() {
  for (const id of ['nitroHud', 'startHint', 'perfectBanner']) {
    const el = $(id);
    if (el) el.classList.add('hidden');
  }
}

function updateNitroHud(world, p) {
  const hud = $('nitroHud');
  if (!hud) return;
  // 只在進行中的比賽（倒數或比賽中）顯示；結算前的 finished、選單等一律隱藏
  const inRace = (state === 'race' || state === 'pause') && (world.phase === 'countdown' || world.phase === 'racing');
  hud.classList.toggle('hidden', !inRace);
  if (!inRace) {
    const hint = $('startHint');
    if (hint) hint.classList.add('hidden');
    const banner = $('perfectBanner');
    if (banner) banner.classList.add('hidden');
    return;
  }
  const charge = Math.max(0, Math.min(1, p.nitroCharge || 0));
  const count = p.nitroCount || 0;
  const boosting = (p.nitroTimer || 0) > 0;
  const fill = $('nitroFill');
  const pct = 'scaleX(' + charge.toFixed(3) + ')';
  if (fill.style.transform !== pct) fill.style.transform = pct;
  hud.classList.toggle('ready', count > 0 && !boosting);
  hud.classList.toggle('boosting', boosting);
  const timeRow = $('nitroTime');
  const timeFill = $('nitroTimeFill');
  if (timeRow) timeRow.classList.toggle('hidden', !boosting);
  if (timeFill) {
    const left = boosting ? Math.max(0, Math.min(1, (p.nitroTimer || 0) / NITRO.duration)) : 0;
    const tp = 'scaleX(' + left.toFixed(3) + ')';
    if (timeFill.style.transform !== tp) timeFill.style.transform = tp;
  }
  const bottles = $('nitroBottles');
  if (bottles) {
    const spans = bottles.children;
    for (let i = 0; i < spans.length; i++) spans[i].classList.toggle('on', i < count);
  }
  const touchBtn = document.querySelector('#touch .tbtn.nitro');
  if (touchBtn) {
    touchBtn.classList.toggle('ready', count > 0 && !boosting);
    touchBtn.classList.toggle('boosting', boosting);
    const n = $('nitroTouchCount');
    const label = String(count);
    if (n && n.textContent !== label) n.textContent = label;
  }
  const hint = $('startHint');
  if (hint) hint.classList.toggle('hidden', world.phase !== 'countdown');
  const banner = $('perfectBanner');
  if (banner) {
    const show = (p.perfectStarted && (p.perfectStartTimer || 0) > 0.12) || (world.phase === 'countdown' && p.perfectStarted);
    banner.classList.toggle('hidden', !show);
  }
}

function updateFinishCountdown(world) {
  const el = $('finishCountdown');
  if (!el) return;
  const active = world.phase === 'racing' && !world.isElimination && world.racers.some((r) => r.finished && !r.eliminated);
  el.classList.toggle('hidden', !active);
  if (!active) return;
  const left = Math.max(0, Math.ceil((world.finishGrace || 15) - (world.finishTimer || 0)));
  const num = $('finishCountdownNum');
  const txt = String(left);
  if (num.textContent !== txt) num.textContent = txt;
}

function updateHUD(world) {
  const p = world.racers.find((r) => r.id === activeLocalPlayerId) || world.racers[0];
  if (!p) return;
  const pc = $('posCard');
  if ((isGhostChallenge || isDailyChallenge) && !isMultiplayerRace) {
    const ref = isDailyChallenge ? null : activeGhostState.deltaRef;
    const vsSub = isDailyChallenge ? '統一條件' : (ref ? (ref.merged ? '雙紀錄' : (ref.kind === 'wr' ? '全服紀錄' : '個人最佳')) : '單人計時');
    $('posNum').textContent = isDailyChallenge ? '每日' : '1v1';
    $('posNum').classList.add('is-ghost-1v1');
    $('posTotal').textContent = '';
    $('posTotal').classList.add('hidden');
    const lblB = pc.querySelector('.pos-label b');
    const lblS = pc.querySelector('.pos-label small');
    if (lblB) lblB.textContent = isDailyChallenge ? '每日挑戰' : (ref ? '紀錄挑戰' : '計時');
    if (lblS) lblS.textContent = vsSub;
    pc.classList.add('is-ghost-mode');
    pc.classList.toggle('rank-1', false);
    pc.classList.toggle('rank-2', false);
    pc.classList.toggle('rank-3', false);
  } else {
    $('posNum').textContent = p.position;
    $('posNum').classList.remove('is-ghost-1v1');
    $('posTotal').textContent = '/' + world.racers.length;
    $('posTotal').classList.remove('hidden');
    const lblB = pc.querySelector('.pos-label b');
    const lblS = pc.querySelector('.pos-label small');
    if (lblB) lblB.textContent = 'POS';
    if (lblS) lblS.textContent = '名次';
    pc.classList.remove('is-ghost-mode');
    pc.classList.toggle('rank-1', p.position === 1);
    pc.classList.toggle('rank-2', p.position === 2);
    pc.classList.toggle('rank-3', p.position === 3);
  }

  const lapShown = Math.max(1, Math.min(world.laps, p.lap + 1));
  if (world.isElimination) {
    const alive = world.getActiveRacers().length;
    $('lapNum').textContent = `存活 ${alive}/${world.racers.length}`;
  } else if (world.open) {
    const pct = Math.max(0, Math.min(100, Math.floor((p.progress / world.track.length) * 100)));
    $('lapNum').textContent = p.finished ? '單程・完賽' : `單程・${pct}%`;
  } else $('lapNum').textContent = `${p.finished ? world.laps : lapShown}/${world.laps}`;
  $('timeNum').textContent = fmtTime(p.finished ? p.finishTime : world.time);
  $('curLap').textContent = fmtTime(world.phase === 'countdown' ? 0 : (p.finished ? p.lastLap : world.time - p.lapStartTime));
  $('bestLap').textContent = p.bestLap ? fmtTime(p.bestLap) : '--';

  const kmh = Math.round(Math.hypot(p.vx, p.vz) * 3.6);
  if (kmh !== speedoShown) {
    speedoShown = kmh;
    $('speedNum').textContent = kmh;
    const ratio = Math.max(0, Math.min(1, kmh / SPEEDO_MAX));
    // GT 數位儀表：水平速度條依時速比例填滿，進入最高約 22% 紅區時切換為賽事紅
    const bar = $('speedBarFill');
    if (bar) {
      bar.style.transform = 'scaleX(' + ratio.toFixed(3) + ')';
      // 填滿段前段為攝影棚白，超過紅區起點（78%）的部分轉為賽事紅
      const cut = ratio > SPEEDO_REDZONE ? ((SPEEDO_REDZONE / ratio) * 100).toFixed(2) + '%' : '100%';
      const bg = `linear-gradient(90deg, #f3f5f8 0 ${cut}, #e53935 ${cut} 100%)`;
      if (bar.style.background !== bg) bar.style.background = bg;
    }
    const pod = $('speedPod');
    if (pod) pod.classList.toggle('redzone', ratio >= SPEEDO_REDZONE);
  }

  $('wrongWay').classList.toggle('hidden', !p.wrongWay);
  updateResetPill(p);
  // 淘汰生存賽：倒數膠囊與危險脈衝提示
  const elimPill = $('elimPill');
  if (elimPill) {
    const showElim = !!world.isElimination && !isMultiplayerRace && world.phase === 'racing' && !p.eliminated;
    if (showElim) {
      const alive = world.getActiveRacers().length;
      const tLeft = Math.max(0, world.elimTimer || 0);
      const isLast = p.position === alive && alive > 1;
      const danger = isLast && tLeft <= 5.0;
      const text = danger
        ? `危險！最後一名！ ${tLeft.toFixed(1)}s`
        : `淘汰倒數 ${tLeft.toFixed(1)}s · 存活 ${alive}/${world.racers.length}`;
      const key = (danger ? 'D|' : 'N|') + text;
      if (key !== lastElimPillKey) {
        lastElimPillKey = key;
        elimPill.textContent = text;
        elimPill.classList.toggle('danger', danger);
      }
      elimPill.classList.remove('hidden');
    } else {
      if (lastElimPillKey !== '') {
        lastElimPillKey = '';
        elimPill.classList.add('hidden');
        elimPill.classList.remove('danger');
      }
    }
  }
  const elimToast = $('elimToast');
  if (elimToast) {
    const le = world.isElimination ? world.lastEliminated : null;
    if (le && le.timer > 0 && world.phase === 'racing') {
      const key = `${le.rank}|${le.name}`;
      if (key !== lastElimToastKey) {
        lastElimToastKey = key;
        elimToast.textContent = `⚡ ${le.name} 遭到淘汰！（第 ${le.rank} 名）`;
      }
      elimToast.classList.remove('hidden');
    } else if (lastElimToastKey !== '') {
      lastElimToastKey = '';
      elimToast.classList.add('hidden');
    }
  }
  // 即時幽靈車秒差 Pill（僅單機 racing 期間顯示）
  const dEl = $('ghostDelta');
  if (dEl) {
    const ref = !isMultiplayerRace && world.phase === 'racing' && !p.finished ? activeGhostState.deltaRef : null;
    const dMs = ref ? computeGhostDelta(ref.ghost, world.time * 1000, p.progress) : null;
    if (ref && dMs !== null) {
      const ahead = dMs <= 0;
      const tag = ref.merged ? '全服／個人' : (ref.kind === 'wr' ? '全服' : '個人');
      const val = formatGhostDelta(dMs);
      const key = `${ref.kind}|${tag}|${ahead ? 1 : 0}|${val}`;
      if (key !== lastGhostDeltaKey) {
        lastGhostDeltaKey = key;
        dEl.classList.remove('hidden', 'ahead', 'behind', 'kind-wr', 'kind-pb');
        dEl.classList.add(ahead ? 'ahead' : 'behind', ref.kind === 'wr' ? 'kind-wr' : 'kind-pb');
        const tEl = $('ghostDeltaTag');
        const vEl = $('ghostDeltaVal');
        if (tEl) tEl.textContent = tag;
        if (vEl) vEl.textContent = val;
      }
    } else {
      hideGhostDeltaHud();
    }
  }
  updateNitroHud(world, p);
  updatePushHint(world, p);

  if (raceEntry && raceEntry.phase !== 'done' && (state === 'race' || state === 'pause')) {
    setCenter('');
  } else if (world.phase === 'countdown') {
    const n = Math.ceil(world.countdown - 0.6);
    setCenter(String(Math.max(1, n)));
  } else if (world.time < 1.0 && world.phase === 'racing') setCenter('出發！');
  else if (p.finished) setCenter('完賽！');
  else setCenter('');
  updateFinishCountdown(world);

  if (isMultiplayerRace) {
    const code = mpUI.currentRoom?.code || mpClient.roomCode || '';
    if (mpClient.reconnectState === 'reconnecting') {
      $('hudNetBadge').innerHTML = `<span>#${esc(code)}</span><span class="ping-bad">重連中…</span>`;
    } else if (mpClient.reconnectState === 'failed') {
      $('hudNetBadge').innerHTML = `<span>#${esc(code)}</span><span class="ping-bad">已斷線</span>`;
    } else {
      const rtt = mpClient.rttMs || 0;
      const pCls = rtt === 0 ? '' : rtt < 80 ? 'ping-good' : rtt < 160 ? 'ping-mid' : 'ping-bad';
      $('hudNetBadge').innerHTML = `<span>#${esc(code)}</span><span class="${pCls}">${rtt > 0 ? rtt + 'ms' : '連線中'}</span>`;
    }
  }

  const standingsEl = $('standings');
  const hideStandings = (isGhostChallenge || isDailyChallenge) && !isMultiplayerRace;
  if (standingsEl) standingsEl.classList.toggle('hidden', hideStandings);
  const stHtml = hideStandings ? '' : world.getStandings().map((r) => {
    const isMe = r.id === activeLocalPlayerId;
    const elimCls = r.eliminated ? ' eliminated' : '';
    const tag = r.eliminated
      ? '<span class="st-tag off">淘汰</span>'
      : (r.disconnected ? '<span class="st-tag off">離線</span>' : (r.isBotFill ? '<span class="st-tag">AI</span>' : ''));
    return `<div class="st-row${isMe ? ' me' : ''}${elimCls}"><span class="st-pos">${r.position}</span><span class="st-bar" style="background:${esc(r.custom.color)}"></span><span class="st-name">${esc(r.name)}${tag}</span></div>`;
  }).join('');
  if (stHtml !== lastStandingHtml) {
    lastStandingHtml = stHtml;
    $('standings').innerHTML = stHtml;
  }
  drawMinimap(world);
}

function drawMinimap(world) {
  const c = $('minimap');
  const g = c.getContext('2d');
  const W = c.width;
  g.clearRect(0, 0, W, W);
  const t = world.track;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < t.n; i++) { minX = Math.min(minX, t.x[i]); maxX = Math.max(maxX, t.x[i]); minZ = Math.min(minZ, t.z[i]); maxZ = Math.max(maxZ, t.z[i]); }
  const pad = 26;
  const sc = Math.min((W - pad * 2) / (maxX - minX), (W - pad * 2) / (maxZ - minZ));
  const ox = (W - (maxX - minX) * sc) / 2, oz = (W - (maxZ - minZ) * sc) / 2;
  const X = (x) => ox + (x - minX) * sc, Z = (z) => oz + (z - minZ) * sc;

  // 外圈賽道陰影
  g.strokeStyle = 'rgba(255,255,255,0.18)';
  g.lineWidth = 14;
  g.lineJoin = 'round';
  g.beginPath();
  for (let i = 0; i <= (t.open ? t.n - 1 : t.n); i += 3) { const k = i % t.n; if (i === 0) g.moveTo(X(t.x[k]), Z(t.z[k])); else g.lineTo(X(t.x[k]), Z(t.z[k])); }
  if (t.open) g.lineTo(X(t.x[t.n - 1]), Z(t.z[t.n - 1])); else g.closePath();
  g.stroke();

  g.strokeStyle = 'rgba(244,246,248,0.82)';
  g.lineWidth = 6;
  g.stroke();

  // 起終點線
  const p0 = t.pointAtS(0);
  g.strokeStyle = '#e53935'; g.lineWidth = 5;
  g.beginPath(); g.moveTo(X(p0.x + p0.nx * t.halfWidth * 1.4), Z(p0.z + p0.nz * t.halfWidth * 1.4)); g.lineTo(X(p0.x - p0.nx * t.halfWidth * 1.4), Z(p0.z - p0.nz * t.halfWidth * 1.4)); g.stroke();
  if (t.open) {
    // 單程賽道：終點線
    const pe = t.pointAtS(t.length);
    g.strokeStyle = '#ffffff'; g.lineWidth = 5;
    g.beginPath(); g.moveTo(X(pe.x + pe.nx * t.halfWidth * 1.4), Z(pe.z + pe.nz * t.halfWidth * 1.4)); g.lineTo(X(pe.x - pe.nx * t.halfWidth * 1.4), Z(pe.z - pe.nz * t.halfWidth * 1.4)); g.stroke();
  }

  // 幽靈車標記（畫在玩家標記下方，避免遮擋玩家）
  if (!isMultiplayerRace && activeGhostState.active.length) {
    const gPositions = raceRenderer.getGhostPositions();
    for (const gp of gPositions) {
      if (gp.done) continue;
      const isWr = gp.kind === 'wr';
      g.fillStyle = isWr ? '#ffd266' : '#5ceeff';
      g.beginPath();
      g.arc(X(gp.x), Z(gp.z), isWr ? 7.5 : 6.5, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = '#0b0d10';
      g.lineWidth = 2;
      g.stroke();
    }
  }

  // 車手標記
  for (const r of [...world.racers].reverse()) {
    if (r.eliminated && r.id !== activeLocalPlayerId) continue;
    const isMe = r.id === activeLocalPlayerId;
    g.fillStyle = isMe ? '#f3f5f8' : r.custom.color;
    g.beginPath(); g.arc(X(r.x), Z(r.z), isMe ? 9.5 : (r.isBotFill ? 5.5 : 7), 0, Math.PI * 2); g.fill();
    g.strokeStyle = isMe ? '#0b0d10' : (r.isBotFill ? 'rgba(255,255,255,0.65)' : '#38bdf8'); g.lineWidth = isMe ? 2.5 : 2; g.stroke();
  }
}

function updateResultsButtons() {
  // 多人結算：每位玩家（房主與非房主）都可以自己選「回到房間」或「離開」，房主不能替其他人決定
  if (isMultiplayerRace) {
    $('btnResultsMenu').textContent = '離開';
    $('btnResultsGarage').classList.toggle('hidden', true);
    $('btnAgain').classList.remove('hidden');
    $('btnAgain').innerHTML = '<span>回到房間</span>';
  } else {
    $('btnResultsMenu').textContent = '回主畫面';
    $('btnResultsGarage').classList.toggle('hidden', false);
    $('btnAgain').classList.remove('hidden');
    $('btnAgain').innerHTML = `${ICONS.restart}<span>再來一局</span>`;
  }
}

function showResults(world) {
  resultsShown = true;
  state = 'results';
  const trackKey = lastRaceTrackId || save.trackId;
  const p = world.racers.find((r) => r.id === activeLocalPlayerId) || world.racers[0];
  const isDailyResults = isDailyChallenge && !isMultiplayerRace && !!activeDailyChallenge;
  const isElimResults = !!world.isElimination && !isMultiplayerRace;
  const completed = !!p.finished && p.finishTime > 0;
  if (isElimResults) {
    $('resultsTitle').textContent = p.position === 1 ? '生存冠軍！' : `第 ${p.position} 名 遭到淘汰`;
  } else if (isDailyResults) {
    $('resultsTitle').textContent = completed ? '每日挑戰完賽！' : '挑戰未完成';
  } else {
    $('resultsTitle').textContent = p.position === 1 ? '奪得冠軍！' : `完賽・第 ${p.position} 名`;
  }

  const panel = $('resultsPanel');
  panel.classList.remove('rank-1', 'rank-2', 'rank-3');
  if (p.position <= 3) panel.classList.add(`rank-${p.position}`);

  // 紀錄鍵：山道分正反向；舊版以 lastRaceTrackId（不分方向）為鍵
  const raceDirection = isOpenTrack(trackKey) ? normalizeDirection(trackKey, world.direction) : 'forward';
  const recKey = recordKey(trackKey, raceDirection);
  const open = isOpenTrack(trackKey);
  const laps = open ? 1 : world.laps;
  const lapsKey = String(laps);

  const entry = (save.best[recKey] && typeof save.best[recKey] === 'object') ? save.best[recKey] : { lap: null, finish: {} };
  if (!entry.finish || typeof entry.finish !== 'object') entry.finish = {};
  const prevLap = entry.lap || null;
  const prevFinish = entry.finish[lapsKey] || null;
  // 獎勵沿用原本規則：刷新最佳單圈（山道即完賽時間）
  const isNewBest = !isDailyResults && !isElimResults && !!(completed && p.bestLap && (!prevLap || p.bestLap < prevLap));
  const local = { newLap: false, newFinish: false, bestLap: prevLap, bestFinish: prevFinish };
  if (completed && !isDailyResults && !isElimResults) {
    if (p.bestLap && (!entry.lap || p.bestLap < entry.lap)) { entry.lap = p.bestLap; local.newLap = !open; }
    if (!entry.finish[lapsKey] || p.finishTime < entry.finish[lapsKey]) { entry.finish[lapsKey] = p.finishTime; local.newFinish = true; }
    save.best[recKey] = entry;
    local.bestLap = entry.lap || null;
    local.bestFinish = entry.finish[lapsKey] || null;
  }

  const isDuelRace = isGhostChallenge && !isMultiplayerRace;
  const isFirstClear = !isDailyResults && !isElimResults && !save.progress.clearedTracks.includes(trackKey);
  if (isFirstClear && completed) save.progress.clearedTracks.push(trackKey);
  if (completed || isElimResults) {
    save.progress.racesFinished += 1;
    if (isDuelRace || isDailyResults) {
      save.progress.timeTrialsFinished = (save.progress.timeTrialsFinished || 0) + 1;
    } else {
      if (p.position <= 3) save.progress.podiums = (save.progress.podiums || 0) + 1;
      if (p.position === 1) save.progress.wins += 1;
    }
  }
  const newlyUnlockedPets = checkPetMilestoneUnlocks(save.progress);

  // 每日挑戰與淘汰生存賽獎勵計算
  const dailyRecRes = (isDailyResults && completed)
    ? recordDailyRun(activeDailyChallenge.dateKey, Math.round(p.finishTime * 1000))
    : null;
  const reward = calcRaceReward({
    position: p.position,
    isNewBest: !isDailyResults && !isElimResults && isNewBest,
    isFirstTrackClear: !isDailyResults && !isElimResults && isFirstClear && completed,
  });
  if (dailyRecRes && dailyRecRes.firstClearToday && dailyRecRes.bonusParts > 0) {
    reward.lines.push({ label: '每日首勝', amount: dailyRecRes.bonusParts });
    reward.total += dailyRecRes.bonusParts;
  }
  if (isElimResults && p.position <= 3) {
    const elimBonus = p.position === 1 ? 60 : (p.position === 2 ? 35 : 20);
    reward.lines.push({ label: p.position === 1 ? '生存冠軍' : '前三存活', amount: elimBonus });
    reward.total += elimBonus;
  }
  save.progress.parts += reward.total;
  persist();
  updateMenuBadge();

  // 副標只保留賽道與方向／圈數；姿勢與新紀錄由下方紀錄區塊呈現，避免手機上換行
  const lapText = isElimResults
    ? '淘汰生存賽'
    : (isDailyResults ? `每日挑戰・${activeDailyChallenge.dateLabel}` : (world.open ? (world.direction === 'reverse' ? '反向' : '正向') : `${world.laps} 圈`));
  $('resultsSub').textContent = `${(TRACKS[trackKey] || TRACKS.office).name}・${lapText}`;
  $('resultsReward').textContent = `+${reward.total}`;
  $('resultsRewardBreakdown').innerHTML = reward.lines
    .map((l) => `<span class="r-chip">${l.label} +${l.amount}</span>`)
    .join('') + `<span class="r-chip total">累計 ${save.progress.parts} 零件</span>`;

  const petBanner = $('resultsPetUnlock');
  if (petBanner) {
    if (newlyUnlockedPets.length) {
      const names = newlyUnlockedPets.map((pt) => `<b>${esc(pt.name)}</b>`).join('、');
      petBanner.classList.remove('hidden');
      petBanner.innerHTML = `
        <div class="pub-left">
          <span class="pub-ico">${ICONS.pet}</span>
          <div><div class="pub-title">解鎖新飛寵！</div><div class="pub-sub">${names}（純外觀特效）</div></div>
        </div>
        ${isMultiplayerRace ? '' : '<button type="button" class="btn small primary" id="btnEquipNewPet">前往裝備</button>'}
      `;
      const btnEquip = $('btnEquipNewPet');
      if (btnEquip) btnEquip.onclick = () => { garageTab = 'pet'; goGarage(); };
    } else {
      petBanner.classList.add('hidden');
      petBanner.innerHTML = '';
    }
  }

  const duelEl = $('resultsGhostDuel');
  const dailyCardEl = $('resultsDailyCard');
  const tblWrap = $('resultsTableWrap');
  const isDuelResults = isGhostChallenge && !isMultiplayerRace;
  panel.classList.toggle('is-ghost-duel', isDuelResults);
  panel.classList.toggle('is-daily-results', isDailyResults);
  if (tblWrap) tblWrap.classList.toggle('hidden', isDuelResults || isDailyResults);
  if (duelEl) duelEl.classList.toggle('hidden', !isDuelResults);
  if (dailyCardEl) dailyCardEl.classList.toggle('hidden', !isDailyResults);
  if (isDailyResults && dailyCardEl) {
    const daily = activeDailyChallenge;
    const myMs = completed ? Math.round(p.finishTime * 1000) : null;
    const pbMs = dailyRecRes ? dailyRecRes.bestTimeMs : getDailyRecord(daily.dateKey).bestTimeMs;
    const renderDailyResCard = (boardInfo) => {
      const rankText = boardInfo.rank ? `第 ${boardInfo.rank} 名` : (save.playerName ? (boardInfo.loading ? '上傳中…' : '未上榜') : '未設 ID');
      const statusHtml = boardInfo.loading
        ? '<div class="daily-board-empty">正在更新今日全服榜…</div>'
        : (boardInfo.offline
          ? `<div class="daily-board-empty">${esc(boardInfo.error || '目前離線，成績已暫存本機')}</div>`
          : dailyBoardRowsHtml((boardInfo.entries || []).slice(0, 5), save.playerName));
      const hint = save.playerName ? '' : '<div class="daily-id-hint">設定遊戲 ID 後即可參與當日全服排名！</div>';
      dailyCardEl.innerHTML = `
        <div class="daily-res-stats">
          <div class="drs-item"><span class="dl-k">本次成績</span><b class="dl-v num">${myMs ? formatGhostTimeShort(myMs) : '未完賽'}</b></div>
          <div class="drs-item"><span class="dl-k">個人最佳${dailyRecRes && dailyRecRes.isNewBest ? '・新紀錄' : ''}</span><b class="dl-v num">${pbMs ? formatGhostTimeShort(pbMs) : '--'}</b></div>
          <div class="drs-item"><span class="dl-k">今日名次</span><b class="dl-v">${esc(rankText)}</b></div>
        </div>
        <div class="daily-res-combo">統一條件：${esc(daily.courseName)} ／ ${esc(daily.chairName)} ／ ${esc(daily.riderName)}</div>
        ${hint}
        <div class="daily-board-section">
          <div class="daily-board-head">今日全服榜</div>
          <div class="daily-board-list">${statusHtml}</div>
        </div>
      `;
    };
    if (completed && save.playerName && myMs) {
      renderDailyResCard({ loading: true, entries: [] });
      submitDailyResult({ date: daily.dateKey, name: save.playerName, timeMs: myMs }).then((res) => {
        if (state !== 'results' || !isDailyChallenge) return;
        if (res.ok) renderDailyResCard({ rank: res.rank, entries: res.entries });
        else renderDailyResCard({ offline: true, error: res.error, entries: [] });
      }).catch(() => {});
    } else {
      renderDailyResCard({ loading: true, entries: [] });
      fetchDailyLeaderboard(daily.dateKey).then((res) => {
        if (state !== 'results' || !isDailyChallenge) return;
        if (res.ok) renderDailyResCard({ entries: res.entries });
        else renderDailyResCard({ offline: true, error: res.error, entries: [] });
      }).catch(() => {});
    }
  }

  if (isDuelResults && duelEl) {
    const ref = activeGhostState.deltaRef;
    const myMs = completed ? Math.round(p.finishTime * 1000) : null;
    if (!completed) {
      $('resultsTitle').textContent = '挑戰未完成';
      duelEl.innerHTML = '<div class="gdc-empty">未完成賽道，請再試一次！</div>';
    } else if (!ref || !ref.ghost) {
      $('resultsTitle').textContent = '首筆紀錄已建立！';
      duelEl.innerHTML = `
        <div class="gdc-row">
          <div class="gdc-side me">
            <span class="gdc-lbl">你的成績</span>
            <b class="gdc-time">${formatGhostTimeShort(myMs)}</b>
          </div>
          <div class="gdc-mid"><span class="gdc-vs">新紀錄</span><span class="gdc-delta set">已立標</span></div>
          <div class="gdc-side ghost">
            <span class="gdc-lbl">挑戰目標</span>
            <b class="gdc-time empty">尚無紀錄</b>
          </div>
        </div>`;
    } else {
      const targetMs = ref.ghost.timeMs;
      const diffMs = myMs - targetMs;
      const won = diffMs < 0;
      const isWr = ref.kind === 'wr';
      const targetName = isWr ? `全服紀錄 ${esc(ref.ghost.name || '')}`.trim() : '個人最佳';
      $('resultsTitle').textContent = won
        ? (isWr ? '擊敗全服紀錄！' : '打破個人最佳！')
        : `差距 +${(diffMs / 1000).toFixed(2)}s`;
      duelEl.innerHTML = `
        <div class="gdc-row">
          <div class="gdc-side me">
            <span class="gdc-lbl">你的成績</span>
            <b class="gdc-time">${formatGhostTimeShort(myMs)}</b>
          </div>
          <div class="gdc-mid">
            <span class="gdc-vs">VS</span>
            <span class="gdc-delta ${won ? 'win' : 'lose'}">${formatGhostDelta(diffMs)}</span>
          </div>
          <div class="gdc-side ghost ${isWr ? 'is-wr' : 'is-pb'}">
            <span class="gdc-lbl">${targetName}</span>
            <b class="gdc-time">${formatGhostTimeShort(targetMs)}</b>
          </div>
        </div>`;
    }
  }

  const tblTimeHead = $('resultsTableWrap')?.querySelector('thead th:nth-child(4)');
  if (tblTimeHead) tblTimeHead.textContent = isElimResults ? '生存時間' : '總時間';
  const myTitle = (TITLES[save.custom.title] || TITLES.rookie).name;
  $('resultsBody').innerHTML = (isDuelResults || isDailyResults) ? '' : world.getStandings().map((r) => {
    const isMe = r.id === activeLocalPlayerId;
    const ti = (TITLES[r.custom?.title] || TITLES.rookie).name;
    let badge = '';
    if (isElimResults && r.eliminated) badge = '<span class="st-tag off">淘汰</span>';
    else if (isElimResults && r.position === 1) badge = '<span class="title-mini">生存王</span>';
    else if (isMe) badge = `<span class="title-mini">${esc(myTitle)}</span>`;
    else if (r.disconnected) badge = '<span class="st-tag off">離線</span>';
    else if (r.isBotFill) badge = '<span class="st-tag">AI</span>';
    else if (isMultiplayerRace) badge = `<span class="st-tag">${esc(ti)}</span>`;
    const label = `${esc(r.name)}${badge}`;
    const rCls = r.position <= 3 ? ` r${r.position}` : '';
    const timeCol = r.finished ? fmtTime(r.finishTime) : (isElimResults ? fmtTime(world.time) : '未完賽');
    return `<tr class="${isMe ? 'me' : ''}"><td><span class="rank-num${rCls}">${r.position}</span></td><td>${label}</td><td><span class="dot" style="background:${esc(r.custom.color)}"></span>${esc((CHAIR_TYPES[r.custom.chairType] || CHAIR_TYPES.office).name)}</td><td>${timeCol}</td><td>${r.bestLap ? fmtTime(r.bestLap) : '--'}</td></tr>`;
  }).join('');

  const recInfo = {
    trackId: trackKey, direction: raceDirection, open, laps, finished: completed,
    finishTime: p.finishTime, bestLap: p.bestLap, local,
    legacy: legacyMountainRecord(save.best, trackKey), server: null,
  };
  // 單機完賽：結算與儲存 PB 幽靈車，若突破 WR 且有設定遊戲 ID 則非同步上傳
  if (!isMultiplayerRace && completed && ghostRecorder) {
    const prevPb = activeGhostState.pb && activeGhostState.pb.laps === laps ? activeGhostState.pb : null;
    const prevWr = activeGhostState.wr && activeGhostState.wr.laps === laps ? activeGhostState.wr : null;
    const finishedGhost = ghostRecorder.finish(p.finishTime, p, world.track);
    ghostRecorder = null;
    if (finishedGhost) {
      if (!prevPb || finishedGhost.timeMs < prevPb.timeMs) {
        const saved = savePbGhost(finishedGhost);
        if (saved.ok) {
          activeGhostState.pb = saved.ghost;
          recInfo.ghost = {
            kind: prevPb ? 'beatPb' : 'firstPb',
            diffMs: prevPb ? (prevPb.timeMs - finishedGhost.timeMs) : 0,
            timeMs: finishedGhost.timeMs,
            isNewWr: false,
            wrDiffMs: 0,
            wrNeedId: false,
          };
        }
      } else {
        recInfo.ghost = {
          kind: 'slowerPb',
          diffMs: finishedGhost.timeMs - prevPb.timeMs,
          timeMs: finishedGhost.timeMs,
          isNewWr: false,
          wrDiffMs: 0,
          wrNeedId: false,
        };
      }
      const mayBeatWr = !prevWr || finishedGhost.timeMs < prevWr.timeMs;
      if (mayBeatWr) {
        if (save.playerName) {
          submitWrGhost(finishedGhost).then((res) => {
            if (res && res.ok && res.isNewWr) {
              wrGhostCache.set(finishedGhost.course, finishedGhost);
              activeGhostState.wr = finishedGhost;
              if (recInfo.ghost) {
                recInfo.ghost.isNewWr = true;
                recInfo.ghost.wrDiffMs = prevWr ? (prevWr.timeMs - finishedGhost.timeMs) : 0;
              }
              if (lastResultsRecord === recInfo && state === 'results') renderResultsRecords(recInfo);
            }
          }).catch(() => {});
        } else if (recInfo.ghost) {
          recInfo.ghost.wrNeedId = true;
        }
      }
    }
  }

  lastResultsRecord = recInfo;
  renderResultsRecords((isDailyResults || isElimResults) ? null : recInfo);
  if (completed && !isDailyResults && !isElimResults) {
    uploadRaceRecord(recInfo, {
      name: save.playerName || '',
      trackId: trackKey,
      direction: raceDirection,
      laps,
      finishTime: Math.round(p.finishTime * 1000) / 1000,
      bestLap: !open && p.bestLap ? Math.round(p.bestLap * 1000) / 1000 : null,
      mode: isMultiplayerRace ? 'multi' : 'single',
      chair: p.custom?.chairType || null,
    });
  }

  updateResultsButtons();
  const rScroll = $('resultsScroll');
  if (rScroll) rScroll.scrollTop = 0;
  show('results');
  lockResultsActions();
  $('hudNetBadge').classList.add('hidden');
  $('pushHint').classList.add('hidden');
  $('touch').classList.remove('show');
  document.body.classList.remove('playing');
}

// ---------- 主迴圈 ----------
let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  // 背景音樂：比賽進行中（開場鏡頭、倒數、比賽中；單機暫停時暫停並保留位置）播放該賽道的音樂並循環；
  // 其餘非比賽畫面（載入中、主選單、車庫、選賽道、紀錄、多人房間列表／大廳／等候室、開賽前等待其他玩家、
  // 比賽結束與結算畫面、離開比賽回到選單或大廳）循環播放選單音樂。切換時舊的一首淡出、新的一首淡入，不會同時播放。
  // 放在 preparing 提早返回之前，背景預載賽道時選單音樂不會中斷；尚未點擊解鎖或分頁隱藏時由 music.js 等待。
  {
    let raceTrackMusic = null;
    if (session && (state === 'race' || state === 'pause')) {
      const world = session.world;
      const entryWaiting = raceEntry && (raceEntry.phase === 'loading' || raceEntry.phase === 'waiting');
      if (world.phase !== 'finished' && !entryWaiting) raceTrackMusic = world.track && world.track.id;
    }
    if (raceTrackMusic) {
      gameMusic.update(raceTrackMusic, session, state === 'pause' && !isMultiplayerRace ? 'pause' : 'play');
    } else {
      gameMusic.update('menu', MENU_MUSIC_SESSION, 'play');
    }
  }
  if (preparing) return;

  if (state === 'mpLobby' && lobbyGroup) {
    showroomPet.setVisible(false);
    showAngle += dt * 0.4;
    poseLobbyScene();
    renderer.render(scene, camera);
    return;
  }

  if (state === 'menu' && attract.active) {
    showroomPet.setVisible(false);
    attract.update(dt);
    return;
  }
  if ((state === 'menu' || state === 'garage' || state === 'mpHub') && showChair) {
    if (!manualOrbitActive) showAngle += dt * 0.45;
    if (state === 'garage' && garageTab === 'pose') previewPoseTime += dt;
    poseShowScene();
    if (showChair.userData.animate) showChair.userData.animate(now * 0.001, showChair.userData);
    const acc = showChair.userData.accessory;
    if (acc && acc.userData.spin) acc.userData.spin.rotation.z += dt * 8;
    if (acc && acc.userData.jetGlow) acc.userData.jetGlow.emissiveIntensity = 0.7 + 0.3 * Math.sin(now * 0.005);
    if (acc && acc.userData.flag) {
      const pos = acc.userData.flag.geometry.attributes.position;
      const b = acc.userData.flagBase;
      for (let i = 0; i < pos.count; i++) {
        const bx = b[i * 3];
        const k = (bx + 0.13) / 0.26;
        pos.setZ(i, Math.sin(bx * 18 + now * 0.008) * 0.03 * k);
      }
      pos.needsUpdate = true;
    }
    showroomPet.update(dt, now * 0.001, showChair, {
      camPos: camera.position,
      isPetTab: state === 'garage' && garageTab === 'pet',
      visible: showChair.visible,
    });
    renderer.render(scene, camera);
    return;
  }
  showroomPet.setVisible(false);

  if (session && (state === 'race' || state === 'pause' || state === 'results')) {
    const world = session.world;
    if ((!paused || isMultiplayerRace) && state !== 'results') {
      session.submitLocalInput(paused ? { leftFoot: 0, rightFoot: 0, brake: 0, drift: 0, nitro: 0 } : controls.getInput());
      // 單機模式與多人模式相同，在每個固定模擬步前保存 prev，避免一次跑 0 步或多步時內插基準錯位造成整台椅子前後跳動
      if (!isMultiplayerRace) {
        session.update(dt, () => {
          raceRenderer.snapshot();
          if (ghostRecorder && world.phase === 'racing') {
            const pRec = world.racers.find((r) => r.id === activeLocalPlayerId);
            if (pRec && !pRec.finished) ghostRecorder.record(world.time, pRec, world.track);
          }
        });
      }
      else session.update(dt);
      const frameEvents = session.drainEvents();
      gameAudio.handleEvents(frameEvents, world, activeLocalPlayerId);
      for (const e of frameEvents) {
        if (e.type === 'nitro' && e.id === activeLocalPlayerId) {
          save.progress.nitroUses = (save.progress.nitroUses || 0) + 1;
        }
        if ((e.type === 'collision' && (e.a === activeLocalPlayerId || e.b === activeLocalPlayerId)) || (e.type === 'wall' && e.id === activeLocalPlayerId)) {
          if (e.impulse > 2) raceRenderer.addShake(Math.min(0.4, e.impulse * 0.04));
        }
      }
    }
    const mode = state === 'results' ? 'results' : 'race';
    const introProgress = state === 'results' ? null : updateRaceEntry();
    raceRenderer.update(dt, session.getAlpha(), mode);
    if (introProgress !== null) raceRenderer.applyIntroCamera(introProgress);
    raceRenderer.hideNearCamera(mode);
    raceRenderer.render();
    updateRearviewMirror(world, mode);
    if (state !== 'results') { trackLapBanner(world); updateHUD(world); } else hideLapBanner();
    // 音效：踩地、滾輪、漂移依目前狀態更新；暫停或結算畫面時停止循環聲
    gameAudio.update(world, activeLocalPlayerId, { active: state === 'race' && (!paused || isMultiplayerRace) });
    const localRacer = !isMultiplayerRace ? (world.racers.find((r) => r.id === activeLocalPlayerId) || world.racers[0]) : null;
    if (!resultsShown && (world.phase === 'finished' || (localRacer && localRacer.finished))) {
      world.phase = 'finished';
      showResults(world);
    }
  }
}

// ---------- 啟動：一次載入所有資源與全部賽道 ----------
function buildPreloadEnvList(initialEid) {
  const list = [];
  for (const id of ALL_TRACK_IDS) {
    const def = TRACKS[id];
    if (!def) continue;
    if (def.open) {
      list.push({ trackId: id, dir: 'forward', eid: envIdFor(id, 'forward'), label: `${def.name}（正向）`, weight: 11 });
      list.push({ trackId: id, dir: 'reverse', eid: envIdFor(id, 'reverse'), label: `${def.name}（反向）`, weight: 11 });
    } else {
      list.push({ trackId: id, dir: 'forward', eid: envIdFor(id, 'forward'), label: def.name, weight: 6 });
    }
  }
  // 把玩家目前選取的賽道排到最後，建完就直接留在場上供主畫面使用，少一次 park/restore
  list.sort((a, b) => (a.eid === initialEid ? 1 : b.eid === initialEid ? -1 : 0));
  return list;
}

(async () => {
  const initialEid = localEnvId();
  const envList = buildPreloadEnvList(initialEid);
  const W_SYS = 2;
  const W_RIDERS = 15;
  const W_ASSETS = 20;
  const W_FINAL = 1;
  const W_ENVS = 0; // 啟動不再預先建立賽道
  const TOTAL_W = W_SYS + W_RIDERS + W_ASSETS + W_ENVS + W_FINAL;

  let doneSys = 0;
  let doneRiders = 0;
  let doneAssets = 0;
  let doneEnvs = 0;
  let currentLabel = '準備載入遊戲資源…';
  const pushProgress = (label = currentLabel) => {
    currentLabel = label;
    const raw = ((doneSys + doneRiders + doneAssets + doneEnvs) / TOTAL_W) * 100;
    setLoadingProgress(Math.min(99, raw), label);
  };

  showLoading({ determinate: true, label: currentLabel });
  const bootToken = loadingToken;
  await nextPaint();

  try {
    const rendererReadyP = (async () => {
      await ensureRendererReady();
      try { if (document.fonts && document.fonts.ready) await document.fonts.ready; } catch (e) { /* 忽略 */ }
      doneSys = W_SYS;
      pushProgress();
    })();
    const ridersReadyP = preloadRiders((done, total) => {
      doneRiders = (done / Math.max(1, total)) * W_RIDERS;
      pushProgress(`下載騎士模型與動作… (${done}/${total})`);
    });
    const assetsReadyP = preloadAllAssets((done, total, label) => {
      doneAssets = (done / Math.max(1, total)) * W_ASSETS;
      pushProgress(`${label} (${done}/${total})`);
    });

    await Promise.all([rendererReadyP, ridersReadyP, assetsReadyP]);
    doneSys = W_SYS;
    doneRiders = W_RIDERS;
    doneAssets = W_ASSETS;

    // 啟動時不預先建立 3D 賽道：主畫面直接進入輕量的極簡攝影棚，賽道在按「開始比賽」時才載入
    preparing = true;

    pushProgress('準備主畫面…');
    await nextPaint();
    await withEnvLock(() => goMenuLocked(bootToken, { hideLoader: false }));
    preloadDone = true;
    setLoadingProgress(100, '載入完成');
    await nextPaint();
    await new Promise((r) => setTimeout(r, 140));
  } catch (e) {
    console.warn('啟動預載失敗', e);
  } finally {
    preparing = false;
    if (bootToken === loadingToken) hideLoading();
  }

  requestAnimationFrame(frame);
  // 若頁面重新整理或手機背景被回收前仍在有效房間內，優先自動連回原房間
  const wasUnnamed = !validatePlayerId(save.playerName || '').ok;
  mpUI.requirePlayerId(() => {
    if (wasUnnamed) flushPendingRecords();
    if (!mpUI.tryResumeSavedSession() && mpUI.hasPendingUrlRoom) {
      mpUI.requirePlayerId(() => goMpHub());
    }
  });
  syncGhostToggleButtons();
  window.__chairRacing = {
    get state() { return state; },
    get attract() { return attract; },
    get world() { return session ? session.world : null; },
    get save() { return save; },
    get rendererBackend() { return rendererBackend; },
    get envStats() { return raceRenderer.envStats; },
    get blurActive() { return raceRenderer.blurActive; },
    get cachedEnvs() { return raceRenderer.cachedEnvIds(); },
    get preloadDone() { return preloadDone; },
    get ghostState() { return activeGhostState; },
    get ghostRenderer() { return raceRenderer.ghostRenderer; },
    get isGhostChallenge() { return isGhostChallenge; },
    showResultsForTest() { if (session && session.world) showResults(session.world); },
    openTrackSelect,
    startRace, goMenu, goGarage, get raceEntry() { return raceEntry; },
    get renderer() { return renderer; },
    scene,
  };
})();
