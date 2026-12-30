// 多人連線介面模組：遊戲 ID 系統、跑跑卡丁車風房間列表、快速進房、建立房間、等候大廳
import { TRACKS, isOpenTrack } from '../sim/track.js';
import { CHAIR_TYPES, RIDERS, TITLES } from '../sim/chairs.js';
import { suggestPlayerId, PLAYER_ID_MIN, PLAYER_ID_MAX } from '../sim/playerId.js';
import { validateChosenPlayerName as validatePlayerId } from './playerName.js';
import { DEFAULT_SERVER_URL, getServerUrl, setServerUrlOverride } from '../net/serverConfig.js';
import { ICONS, TRACK_ENV_LABEL } from './icons.js';
import { LOBBY_CHAT_HTML } from './chatUI.js';

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

export const MP_OVERLAY_HTML = `
  <div id="mpHub" class="screen hidden">
    <div class="mp-hub-shell">
      <div class="mp-topbar">
        <div class="mp-title-wrap">
          <button class="btn ghost small" id="btnMpHubBack" type="button">${ICONS.back}<span>主選單</span></button>
          <h2>多人連線大廳</h2>
          <span class="srv-pill checking" id="mpSrvPill"><i class="srv-dot"></i><span id="mpSrvText">連線檢查中…</span></span>
        </div>
        <div class="mp-toolbar-right">
          <button class="id-pill-btn" id="btnMpEditId" type="button" title="變更遊戲 ID">
            ${ICONS.edit}<span>ID</span><span class="id-val" id="mpMyIdLabel">未設定</span>
          </button>
        </div>
      </div>

      <div class="mp-banner hidden" id="mpErrorBanner">
        <div class="banner-text">
          <span id="mpErrorMain">無法連線至多人伺服器</span>
          <small id="mpErrorSub"></small>
        </div>
        <button class="btn small" id="btnMpRetry" type="button">重新連線</button>
      </div>

      <div class="mp-banner info hidden" id="mpReconnectBanner">
        <div class="banner-text">
          <span id="mpReconnectText">偵測到剛斷線的房間，是否重新加入？</span>
        </div>
        <div style="display:flex;gap:6px;">
          <button class="btn small primary" id="btnMpReconnect" type="button">重新連線</button>
          <button class="btn small ghost" id="btnMpDismissReconnect" type="button">忽略</button>
        </div>
      </div>

      <div class="mp-toolbar">
        <div class="mp-toolbar-left">
          <button class="btn primary" id="btnMpQuickJoin" type="button">${ICONS.play}<span>快速進房</span></button>
          <button class="btn cyan" id="btnMpCreateRoom" type="button">${ICONS.users}<span>建立房間</span></button>
          <button class="btn ghost small" id="btnMpRefresh" type="button">${ICONS.restart}<span>重新整理</span></button>
        </div>
        <form class="code-join-box" id="mpCodeForm">
          <input class="text-input code" id="mpJoinCodeInput" type="text" maxlength="6" placeholder="房號代碼" autocomplete="off" />
          <button class="btn small" id="btnMpJoinCode" type="submit">加入</button>
        </form>
      </div>

      <div class="mp-room-list-panel">
        <div class="mp-list-head">
          <div class="chip-row" id="mpFilterStatus">
            <button class="opt-chip active" data-filter="all" type="button">全部房間</button>
            <button class="opt-chip" data-filter="open" type="button">只看可加入</button>
          </div>
          <div class="chip-row" id="mpFilterTrack">
            <button class="opt-chip cyan active" data-track="all" type="button">全部賽道</button>
            ${Object.values(TRACKS).map((t) => `<button class="opt-chip cyan" data-track="${t.id}" type="button">${t.name}</button>`).join('')}
          </div>
        </div>
        <div class="mp-room-grid" id="mpRoomGrid"></div>
      </div>

      <div class="mp-foot-bar">
        <span style="font-size:11.5px;color:var(--muted);" id="mpRoomCountLabel">0 個公開房間</span>
        <button class="srv-cfg-toggle" id="btnToggleSrvCfg" type="button">伺服器設定</button>
      </div>
      <div class="srv-cfg-box hidden" id="mpSrvCfgBox">
        <input class="text-input" id="mpSrvUrlInput" type="url" placeholder="${DEFAULT_SERVER_URL}" />
        <button class="btn small primary" id="btnSaveSrvUrl" type="button">套用</button>
        <button class="btn small ghost" id="btnResetSrvUrl" type="button">還原預設</button>
      </div>
    </div>
  </div>

  <div id="mpLobby" class="screen hidden">
    <div class="lobby-topbar">
      <button class="btn ghost small" id="btnLobbyLeave" type="button">${ICONS.logout}<span>離開房間</span></button>
      <div class="lobby-code-card">
        <div>
          <div class="lobby-code-label" id="lobbyRoomNum">房間代碼</div>
          <div class="lobby-code-val" id="lobbyCodeVal">-----</div>
        </div>
        <div class="lobby-code-btns">
          <button class="icon-btn" id="btnCopyCode" type="button" title="複製房號">${ICONS.copy}</button>
          <button class="icon-btn" id="btnCopyLink" type="button" title="複製邀請連結">${ICONS.link}</button>
        </div>
      </div>
    </div>

    <div class="lobby-stage-labels">
      <div class="lobby-notice-pill hidden" id="lobbyNotice"></div>
    </div>

    <div class="lobby-panel">
      <div class="lobby-panel-head">
        <div>
          <div class="eyebrow" id="lobbyHostLabel">等候大廳</div>
          <h2 id="lobbyRoomName">房間</h2>
        </div>
        <span class="parts-chip" id="lobbyCountChip">${ICONS.users}<span id="lobbyCountText">1/6</span></span>
      </div>
      <div class="lobby-panel-scroll">
        <div class="lobby-players" id="lobbyPlayers"></div>
        <div class="lobby-settings">
          <div class="field-label"><span>賽道</span><span id="lobbyTrackMeta" style="color:var(--accent);"></span></div>
          <div class="lobby-track-mini" id="lobbyTrackBtns">
            ${Object.values(TRACKS).map((t) => `<button class="lt-btn" data-track="${t.id}" type="button">${t.name}</button>`).join('')}
          </div>
          <div class="field-label" style="margin-top:4px;"><span>圈數</span></div>
          <div class="chip-row" id="lobbyLapsBtns">
            ${[2, 3, 5].map((l) => `<button class="opt-chip" data-laps="${l}" type="button">${l} 圈</button>`).join('')}
          </div>
          <div class="field-label direction-field hidden" style="margin-top:4px;"><span>方向（單程）</span></div>
          <div class="chip-row direction-field hidden" id="lobbyDirBtns">
            <button class="opt-chip" data-dir="forward" type="button">正向</button>
            <button class="opt-chip" data-dir="reverse" type="button">反向</button>
          </div>
          <div class="field-label" style="margin-top:4px;"><span>人數上限</span></div>
          <div class="chip-row" id="lobbyMaxBtns">
            ${[4, 6, 8].map((n) => `<button class="opt-chip" data-max="${n}" type="button">${n} 人</button>`).join('')}
          </div>
          <div class="toggle-row" id="lobbyAiToggle" role="button" tabindex="0">
            <div><b>AI 補位</b><small>開賽時以 AI 補滿空位</small></div>
            <div class="toggle-pill"></div>
          </div>
          <div class="toggle-row" id="lobbyPublicToggle" role="button" tabindex="0">
            <div><b>公開於房間列表</b><small>關閉後僅能透過房號或連結加入</small></div>
            <div class="toggle-pill"></div>
          </div>
        </div>
      </div>
      ${LOBBY_CHAT_HTML}
      <div class="lobby-actions">
        <button class="btn primary main-cta" id="btnLobbyMain" type="button">${ICONS.play}<span>開始比賽</span></button>
        <div class="lobby-actions-row">
          <button class="btn" id="btnLobbyGarage" type="button">${ICONS.gear}<span>改裝</span></button>
          <button class="btn ghost" id="btnLobbyEditId" type="button">${ICONS.edit}<span>改 ID</span></button>
        </div>
        <div class="lobby-wait-note hidden" id="lobbyWaitNote"></div>
      </div>
    </div>
  </div>

  <div id="idModal" class="modal-backdrop hidden">
    <form class="modal-card" id="idModalForm" role="dialog" aria-modal="true" aria-labelledby="idModalTitle">
      <div class="modal-head">
        <div>
          <div class="eyebrow">選手身分</div>
          <h3 id="idModalTitle">設定你的遊戲 ID</h3>
        </div>
        <button class="modal-close" id="btnIdModalClose" type="button" aria-label="關閉">${ICONS.close}</button>
      </div>
      <p class="modal-desc" id="idModalDesc">多人連線大廳、比賽排行榜、角色頭上與結算畫面都會顯示你的遊戲 ID。</p>
      <div class="field-group">
        <label class="field-label" for="idInput"><span>遊戲 ID</span><span style="color:var(--muted);">${PLAYER_ID_MIN}～${PLAYER_ID_MAX} 字</span></label>
        <div class="field-row">
          <input class="text-input" id="idInput" type="text" maxlength="${PLAYER_ID_MAX}" placeholder="例如：辦公室椅王" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="done" aria-describedby="idError" />
          <button class="btn small ghost" id="btnIdSuggest" type="button" title="隨機產生" style="flex:0 0 auto;">${ICONS.dice}</button>
        </div>
        <div class="field-hint">可輸入中文、英文、數字、空白及 _ - .（同一房間不可重複）</div>
        <div class="field-error" id="idError"></div>
      </div>
      <div class="modal-actions">
        <button class="btn ghost" id="btnIdCancel" type="button">取消</button>
        <button class="btn primary" id="btnIdSave" type="submit">儲存 ID</button>
      </div>
    </form>
  </div>

  <div id="createRoomModal" class="modal-backdrop hidden">
    <form class="modal-card" id="createRoomForm">
      <div class="modal-head">
        <div>
          <div class="eyebrow">開設新房間</div>
          <h3>建立多人房間</h3>
        </div>
        <button class="modal-close" id="btnCreateClose" type="button" aria-label="關閉">${ICONS.close}</button>
      </div>
      <div class="field-group">
        <label class="field-label" for="createRoomName">房間名稱（選填）</label>
        <input class="text-input" id="createRoomName" type="text" maxlength="18" placeholder="留空將自動使用你的 ID" autocomplete="off" />
      </div>
      <div class="field-group">
        <div class="field-label"><span>賽道</span></div>
        <div class="chip-row" id="createTrackChips">
          ${Object.values(TRACKS).map((t) => `<button class="opt-chip" data-track="${t.id}" type="button">${t.name}</button>`).join('')}
        </div>
      </div>
      <div class="field-group">
        <div class="field-label"><span>圈數</span></div>
        <div class="chip-row" id="createLapsChips">
          ${[2, 3, 5].map((l) => `<button class="opt-chip" data-laps="${l}" type="button">${l} 圈</button>`).join('')}
        </div>
      </div>
      <div class="field-group direction-field hidden" id="createDirGroup">
        <div class="field-label"><span>方向（單程，正向為地圖 START → FINISH）</span></div>
        <div class="chip-row" id="createDirChips">
          <button class="opt-chip" data-dir="forward" type="button">正向</button>
          <button class="opt-chip" data-dir="reverse" type="button">反向</button>
        </div>
      </div>
      <div class="field-group">
        <div class="field-label"><span>人數上限</span></div>
        <div class="chip-row" id="createMaxChips">
          ${[4, 6, 8].map((n) => `<button class="opt-chip" data-max="${n}" type="button">${n} 人</button>`).join('')}
        </div>
      </div>
      <div class="toggle-row on" id="createAiToggle" role="button" tabindex="0">
        <div><b>AI 補位</b><small>人數不足時以 AI 補滿空位</small></div>
        <div class="toggle-pill"></div>
      </div>
      <div class="toggle-row on" id="createPublicToggle" role="button" tabindex="0">
        <div><b>公開於房間列表</b><small>讓大廳玩家可直接看到並加入</small></div>
        <div class="toggle-pill"></div>
      </div>
      <div class="modal-actions">
        <button class="btn ghost" id="btnCreateCancel" type="button">取消</button>
        <button class="btn primary" id="btnCreateSubmit" type="submit">建立房間</button>
      </div>
    </form>
  </div>

  <div id="mpReconnectOverlay" class="mp-reconnect-overlay hidden" role="status" aria-live="polite">
    <div class="mp-reconnect-card" id="mpReconnectCard">
      <div class="mp-reconnect-head">
        <i class="mp-reconnect-dot" aria-hidden="true"></i>
        <div class="mp-reconnect-copy">
          <b id="mpReconnectTitle">連線中斷，正在自動重新連線…</b>
          <small id="mpReconnectSub">正在嘗試連回房間</small>
        </div>
      </div>
      <div class="mp-reconnect-actions">
        <button class="btn small primary" id="btnReconnectNow" type="button">立即重試</button>
        <button class="btn small ghost" id="btnReconnectBack" type="button">放棄並返回</button>
      </div>
    </div>
  </div>
`;

export function createMultiplayerUI({ $, client, save, persist, showToast, getAppState, onRaceGate, onOpenGarageFromLobby, onRoomChanged, onRaceStart, onReturnedToLobby, onRaceEnd, onLeftToHub, onCloseReconnectToMenu, onUpdateMenuId }) {
  let rooms = [];
  // 單程賽道（秋名、赤城）顯示「單程」與方向，不顯示圈數
  const lapLabel = (r) => (isOpenTrack(r.trackId) ? `單程・${r.direction === 'reverse' ? '反向' : '正向'}` : `${r.laps} 圈`);
  let filterStatus = 'all';
  let filterTrack = 'all';
  let currentRoom = null;
  let idModalCallback = null;
  let createCfg = { trackId: save.trackId || 'office', direction: 'forward', laps: 3, maxPlayers: 6, aiFill: true, isPublic: true };
  let noticeTimer = null;
  let pollTimer = null;
  let pendingRoomCodeFromUrl = null;
  let hubActive = false;

  try {
    const code = new URLSearchParams(location.search).get('room');
    if (code) pendingRoomCodeFromUrl = code.trim().toUpperCase();
  } catch { /* ignore */ }

  function hasValidPlayerId() {
    return validatePlayerId(save.playerName || '').ok;
  }

  function updateIdLabels() {
    const ok = hasValidPlayerId();
    const label = ok ? save.playerName : '未設定';
    $('mpMyIdLabel').textContent = label;
    $('btnMpEditId').classList.toggle('unset', !ok);
    onUpdateMenuId?.(ok ? save.playerName : '');
  }

  let forcedIdModal = false;
  let inertBackground = [];
  let idComposing = false;
  let idConfirmKey = null;
  const idDefaultDesc = $('idModalDesc').textContent;

  function syncIdViewport() {
    const modal = $('idModal');
    const vv = window.visualViewport;
    if (!forcedIdModal || !vv || vv.scale > 1.01) {
      for (const prop of ['top', 'bottom', 'height']) modal.style.removeProperty(prop);
      $('idModalForm').style.removeProperty('max-height');
      return;
    }
    modal.style.top = vv.offsetTop + 'px';
    modal.style.bottom = 'auto';
    modal.style.height = vv.height + 'px';
    $('idModalForm').style.maxHeight = Math.max(120, vv.height - 24) + 'px';
  }

  function setForcedIdModal(forced) {
    const modal = $('idModal');
    modal.classList.toggle('is-forced', forced);
    $('btnIdModalClose').classList.toggle('hidden', forced);
    $('btnIdCancel').classList.toggle('hidden', forced);
    $('idModalDesc').textContent = forced
      ? '請先設定遊戲 ID 才能開始遊戲。排行榜、角色頭上與結算畫面都會顯示這個名字，之後仍可在主選單變更。'
      : idDefaultDesc;
    if (forced === forcedIdModal) return;
    forcedIdModal = forced;
    if (forced) {
      // 背景不可點擊或用 Tab 取得焦點
      for (let node = modal; node && node !== document.body; node = node.parentElement) {
        const parent = node.parentElement;
        if (!parent) break;
        for (const sibling of parent.children) {
          if (sibling === node || !(sibling instanceof HTMLElement) || sibling.inert) continue;
          if (sibling.tagName === 'SCRIPT') continue;
          sibling.inert = true;
          inertBackground.push(sibling);
        }
      }
      window.visualViewport?.addEventListener('resize', syncIdViewport);
      window.visualViewport?.addEventListener('scroll', syncIdViewport);
      syncIdViewport();
      window.dispatchEvent(new Event('chair-racing:clear-input'));
    } else {
      for (const el of inertBackground) el.inert = false;
      inertBackground = [];
      idComposing = false;
      window.visualViewport?.removeEventListener('resize', syncIdViewport);
      window.visualViewport?.removeEventListener('scroll', syncIdViewport);
      syncIdViewport();
    }
  }

  function openIdModal({ title = '設定你的遊戲 ID', onSaved = null } = {}) {
    const forced = !hasValidPlayerId();
    // 強制取名視窗已開啟時，保留原本等待中的動作與輸入內容
    if (forced && forcedIdModal) {
      if (onSaved) {
        const prev = idModalCallback;
        idModalCallback = prev ? (v) => { prev(v); onSaved(v); } : onSaved;
      }
      return;
    }
    idModalCallback = onSaved;
    $('idModalTitle').textContent = forced ? '請先設定你的遊戲 ID' : title;
    $('idInput').value = hasValidPlayerId() ? save.playerName : '';
    $('idError').textContent = '';
    $('idModal').classList.remove('hidden');
    setForcedIdModal(forced);
    setTimeout(() => {
      if ($('idModal').classList.contains('hidden')) return;
      // 手機上由玩家點擊輸入框開啟鍵盤，避免自動彈出使畫面跳動
      if (forcedIdModal && matchMedia('(pointer: coarse)').matches) return;
      $('idInput').focus({ preventScroll: true });
    }, 40);
  }

  function closeIdModal() {
    if (forcedIdModal && !hasValidPlayerId()) return;
    if (forcedIdModal && document.activeElement instanceof HTMLElement && $('idModal').contains(document.activeElement)) {
      document.activeElement.blur();
    }
    setForcedIdModal(false);
    $('idModal').classList.add('hidden');
    idModalCallback = null;
  }

  function requirePlayerId(nextFn) {
    if (hasValidPlayerId()) {
      nextFn();
      return;
    }
    openIdModal({
      title: '先取一個遊戲 ID 吧！',
      onSaved: () => nextFn(),
    });
  }

  $('btnIdModalClose').onclick = closeIdModal;
  $('btnIdCancel').onclick = closeIdModal;
  $('btnIdSuggest').onclick = () => {
    $('idInput').value = suggestPlayerId();
    $('idError').textContent = '';
    if (!(forcedIdModal && matchMedia('(pointer: coarse)').matches)) $('idInput').focus({ preventScroll: true });
  };
  $('idInput').addEventListener('compositionstart', () => { idComposing = true; });
  $('idInput').addEventListener('compositionend', () => { idComposing = false; });
  $('idInput').addEventListener('input', () => {
    const v = validatePlayerId($('idInput').value.trim());
    $('idError').textContent = $('idInput').value.length === 0 ? '' : (v.ok ? '' : v.error);
  });
  $('idModalForm').onsubmit = (e) => {
    e.preventDefault();
    if (idComposing) return;
    const v = validatePlayerId($('idInput').value.trim());
    if (!v.ok) {
      $('idError').textContent = v.error;
      return;
    }
    save.playerName = v.value;
    persist();
    updateIdLabels();
    if (currentRoom && client.status === 'connected') {
      client.updateProfile({ name: v.value });
    }
    const cb = idModalCallback;
    closeIdModal();
    showToast('遊戲 ID 已設為「' + v.value + '」');
    if (cb) cb(v.value);
  };

  // 強制取名期間，鍵盤只用於輸入與視窗操作
  for (const type of ['keydown', 'keypress', 'keyup']) {
    window.addEventListener(type, (e) => {
      if (!forcedIdModal) {
        // 以 Enter 確認後，按住不放的重複事件不可觸發遊戲動作
        if (idConfirmKey && e.code === idConfirmKey) {
          if (type === 'keyup' || (type === 'keydown' && !e.repeat)) {
            idConfirmKey = null;
          } else {
            e.preventDefault();
            e.stopImmediatePropagation();
            return;
          }
        }
        return;
      }
      if (type === 'keyup') return; // 讓放開按鍵的事件清除遊戲按鍵狀態
      e.stopImmediatePropagation();
      if (type !== 'keydown') return;
      const composing = idComposing || e.isComposing || e.keyCode === 229;
      if (e.key === 'Escape') {
        e.preventDefault();
        return;
      }
      if (e.key === 'Enter' || e.code === 'NumpadEnter') {
        if (composing) return;
        if (e.target === $('btnIdSuggest')) return;
        e.preventDefault();
        if (e.repeat) return;
        $('idModalForm').requestSubmit();
        if (!forcedIdModal) idConfirmKey = e.code;
        return;
      }
      if (e.key === 'Tab') {
        const items = [...$('idModal').querySelectorAll('input, button')].filter((el) => !el.disabled && el.getClientRects().length > 0);
        if (!items.length) return;
        e.preventDefault();
        const i = items.indexOf(document.activeElement);
        const next = e.shiftKey ? (i <= 0 ? items.length - 1 : i - 1) : (i + 1) % items.length;
        items[next].focus({ preventScroll: true });
      }
    }, true);
  }
  document.addEventListener('focusin', (e) => {
    if (forcedIdModal && !$('idModal').contains(e.target)) {
      $('idInput').focus({ preventScroll: true });
    }
  });

  function setSrvStatus(mode, text, detail = '') {
    const pill = $('mpSrvPill');
    pill.classList.remove('online', 'offline', 'checking');
    pill.classList.add(mode);
    $('mpSrvText').textContent = text;
    const banner = $('mpErrorBanner');
    if (mode === 'offline') {
      $('mpErrorMain').textContent = text;
      $('mpErrorSub').textContent = detail || `目標伺服器：${client.serverUrl}（你仍可回主選單進行「本地遊玩」）`;
      banner.classList.remove('hidden');
    } else {
      banner.classList.add('hidden');
    }
  }

  let reconnectOverlayState = 'idle';

  function renderReconnectOverlay(info) {
    const wrap = $('mpReconnectOverlay');
    const card = $('mpReconnectCard');
    const title = $('mpReconnectTitle');
    const sub = $('mpReconnectSub');
    const btnNow = $('btnReconnectNow');
    const btnBack = $('btnReconnectBack');
    const st = info?.state || 'idle';
    reconnectOverlayState = st;

    if (st === 'idle') {
      wrap.classList.add('hidden');
      wrap.classList.remove('is-failed');
      card.classList.remove('failed');
      return;
    }

    const code = info.session?.code || currentRoom?.code || '';
    const codeText = code ? `房間 #${code}` : '多人房間';
    wrap.classList.remove('hidden');

    if (st === 'reconnecting') {
      wrap.classList.remove('is-failed');
      card.classList.remove('failed');
      title.textContent = info.startup
        ? `正在自動連回${codeText}…`
        : '連線中斷，正在自動重新連線…';
      const attemptText = info.attempt > 0 ? `第 ${info.attempt}/${info.maxAttempts} 次嘗試` : '準備重試…';
      sub.textContent = info.attempt === 0 && info.delayMs > 0
        ? `${codeText}・即將重新連線…`
        : `${codeText}・${attemptText}`;
      btnNow.classList.remove('hidden');
      btnNow.textContent = '立即重試';
      btnBack.textContent = currentRoom ? '離開並返回' : '放棄重連';
    } else if (st === 'failed') {
      wrap.classList.add('is-failed');
      card.classList.add('failed');
      title.textContent = info.replaced ? '連線已由其他視窗接手' : '重新連線失敗';
      sub.textContent = info.message || `無法重新連回${codeText}，房間可能已結束或席次已逾時。`;
      // 被其他分頁取代時不鼓勵互踢重試
      btnNow.classList.toggle('hidden', !!info.replaced);
      btnNow.textContent = '手動重試';
      btnBack.textContent = getAppState?.() === 'menu' ? '回到主選單' : '前往多人大廳';
    }
  }

  $('btnReconnectNow').onclick = () => {
    client.startAutoReconnect(null, { immediate: true, resetAttempts: true });
  };

  $('btnReconnectBack').onclick = () => {
    const appState = getAppState?.() || '';
    const wasInRoom = !!currentRoom;
    if (wasInRoom && client.status === 'connected') client.leaveRoom();
    else client.abandonReconnect();
    currentRoom = null;
    renderReconnectOverlay({ state: 'idle' });
    checkReconnectBanner();
    if (appState === 'menu' && !wasInRoom) {
      onCloseReconnectToMenu?.();
      return;
    }
    onLeftToHub?.();
  };

  function checkReconnectBanner() {
    const saved = client.getSavedSession();
    const el = $('mpReconnectBanner');
    if (saved && !currentRoom && client.status === 'connected' && reconnectOverlayState === 'idle') {
      $('mpReconnectText').textContent = `偵測到先前的房間 ${saved.code}，是否嘗試重新連線？`;
      el.classList.remove('hidden');
    } else {
      el.classList.add('hidden');
    }
  }

  function tryResumeSavedSession() {
    const saved = client.getSavedSession();
    if (!saved) return false;
    client.startAutoReconnect(saved, { immediate: true, resetAttempts: true, startup: true });
    return true;
  }

  $('btnMpReconnect').onclick = () => {
    const saved = client.getSavedSession();
    if (!saved) return;
    $('mpReconnectBanner').classList.add('hidden');
    client.startAutoReconnect(saved, { immediate: true, resetAttempts: true });
  };
  $('btnMpDismissReconnect').onclick = () => {
    client.abandonReconnect();
    $('mpReconnectBanner').classList.add('hidden');
  };

  async function ensureConnected() {
    if (client.status === 'connected') return true;
    setSrvStatus('checking', '連線中…');
    try {
      await client.connect();
      setSrvStatus('online', '伺服器線上');
      client.requestRoomList();
      checkReconnectBanner();
      return true;
    } catch (e) {
      setSrvStatus('offline', '伺服器暫時無法連線', `${e.message || '連線失敗'}・目前無法加入線上房間，你仍可先玩本地遊玩。`);
      return false;
    }
  }

  async function refreshHub() {
    const ok = await ensureConnected();
    if (!ok) {
      renderRoomList();
      return;
    }
    client.requestRoomList();
    checkReconnectBanner();
  }

  function enterHub() {
    hubActive = true;
    updateIdLabels();
    $('mpSrvUrlInput').value = client.serverUrl;
    if (pendingRoomCodeFromUrl) {
      $('mpJoinCodeInput').value = pendingRoomCodeFromUrl;
      pendingRoomCodeFromUrl = null;
    }
    renderRoomList();
    refreshHub();
    clearInterval(pollTimer);
    pollTimer = setInterval(() => {
      if (hubActive && !currentRoom && client.status === 'connected') {
        client.requestRoomList();
      }
    }, 5000);
  }

  function exitHub() {
    hubActive = false;
    clearInterval(pollTimer);
    pollTimer = null;
  }

  // 伺服器位址設定（方便開發測試本機或自架網址）
  $('btnToggleSrvCfg').onclick = () => {
    $('mpSrvCfgBox').classList.toggle('hidden');
    $('mpSrvUrlInput').value = client.serverUrl;
  };
  $('btnSaveSrvUrl').onclick = async () => {
    const next = setServerUrlOverride($('mpSrvUrlInput').value);
    client.setServerUrl(next);
    showToast(`已切換伺服器：${next}`);
    await refreshHub();
  };
  $('btnResetSrvUrl').onclick = async () => {
    const next = setServerUrlOverride('');
    client.setServerUrl(next);
    $('mpSrvUrlInput').value = next;
    showToast('已還原預設伺服器');
    await refreshHub();
  };

  $('btnMpRetry').onclick = refreshHub;
  $('btnMpRefresh').onclick = refreshHub;
  $('btnMpEditId').onclick = () => openIdModal({ title: '變更遊戲 ID' });
  $('btnLobbyEditId').onclick = () => openIdModal({ title: '變更遊戲 ID' });

  // 房間篩選
  $('mpFilterStatus').querySelectorAll('[data-filter]').forEach((btn) => {
    btn.onclick = () => {
      filterStatus = btn.dataset.filter;
      $('mpFilterStatus').querySelectorAll('[data-filter]').forEach((b) => b.classList.toggle('active', b === btn));
      renderRoomList();
    };
  });
  $('mpFilterTrack').querySelectorAll('[data-track]').forEach((btn) => {
    btn.onclick = () => {
      filterTrack = btn.dataset.track;
      $('mpFilterTrack').querySelectorAll('[data-track]').forEach((b) => b.classList.toggle('active', b === btn));
      renderRoomList();
    };
  });

  function renderRoomList() {
    const grid = $('mpRoomGrid');
    const filtered = rooms.filter((r) => {
      if (filterStatus === 'open' && !r.isJoinable) return false;
      if (filterTrack !== 'all' && r.trackId !== filterTrack) return false;
      return true;
    });
    const openCount = rooms.filter((r) => r.isJoinable).length;
    $('mpRoomCountLabel').textContent = `${rooms.length} 個公開房間・${openCount} 間可加入`;

    if (client.status !== 'connected') {
      grid.innerHTML = `
        <div class="mp-empty">
          <b>目前尚未連線到多人伺服器</b>
          <span>伺服器尚未啟動或暫時無法連線。你仍可回到主選單選擇「本地遊玩」。</span>
        </div>`;
      return;
    }

    if (filtered.length === 0) {
      grid.innerHTML = `
        <div class="mp-empty">
          <b>${rooms.length === 0 ? '目前還沒有公開房間' : '沒有符合篩選條件的房間'}</b>
          <span>按「快速進房」會自動幫你開設一間，或按「建立房間」自訂規則。</span>
        </div>`;
      return;
    }

    grid.innerHTML = filtered.map((r) => {
      const tr = TRACKS[r.trackId] || TRACKS.office;
      let badgeCls = 'open', badgeText = '等待中', cardCls = '';
      if (r.phase === 'racing') { badgeCls = 'racing'; badgeText = '比賽中'; cardCls = 'locked racing'; }
      else if (r.phase === 'results') { badgeCls = 'racing'; badgeText = '結算中'; cardCls = 'locked racing'; }
      else if (r.isFull) { badgeCls = 'full'; badgeText = '已滿'; cardCls = 'locked full'; }
      const numStr = String(r.number).padStart(3, '0');
      return `
        <button class="room-card ${cardCls}" type="button" data-room-code="${esc(r.code)}" ${r.isJoinable ? '' : 'disabled'}>
          <div class="room-card-top">
            <span class="room-num">No.${numStr}</span>
            <span class="room-badge ${badgeCls}">${badgeText}</span>
          </div>
          <div class="room-title">${esc(r.name)}</div>
          <div class="room-meta">
            <span>${esc(tr.name)}・${TRACK_ENV_LABEL[tr.env] || ''}・${lapLabel(r)}</span>
            <span class="room-count">${r.playerCount}/${r.maxPlayers} 人</span>
          </div>
          <div class="room-foot">
            <span>房主：${esc(r.hostName)}</span>
            <span class="room-code-mini">#${esc(r.code)}</span>
          </div>
        </button>`;
    }).join('');

    grid.querySelectorAll('[data-room-code]').forEach((btn) => {
      btn.onclick = () => {
        if (btn.disabled) return;
        const code = btn.dataset.roomCode;
        joinRoomByCode(code);
      };
    });
  }

  async function joinRoomByCode(rawCode) {
    const code = String(rawCode || '').trim().toUpperCase();
    if (!code) { showToast('請輸入房間代碼'); return; }
    requirePlayerId(async () => {
      if (!(await ensureConnected())) return;
      client.joinRoom(code, save.playerName, save.custom);
    });
  }

  $('mpCodeForm').onsubmit = (e) => {
    e.preventDefault();
    joinRoomByCode($('mpJoinCodeInput').value);
  };

  $('btnMpQuickJoin').onclick = () => {
    requirePlayerId(async () => {
      if (!(await ensureConnected())) return;
      client.quickJoin({ name: save.playerName, custom: save.custom, trackId: save.trackId, aiFill: true });
    });
  };

  // 建立房間彈窗
  function syncCreateModal() {
    $('createTrackChips').querySelectorAll('[data-track]').forEach((b) => b.classList.toggle('active', b.dataset.track === createCfg.trackId));
    const createOpen = isOpenTrack(createCfg.trackId);
    $('createLapsChips').querySelectorAll('[data-laps]').forEach((b) => {
      b.classList.toggle('active', !createOpen && Number(b.dataset.laps) === createCfg.laps);
      b.disabled = createOpen;
    });
    $('createLapsChips').parentNode.querySelector('.field-label span').textContent = createOpen ? '圈數（單程賽道固定跑一趟）' : '圈數';
    $('createDirGroup').classList.toggle('hidden', !createOpen);
    $('createDirChips').querySelectorAll('[data-dir]').forEach((b) => b.classList.toggle('active', b.dataset.dir === (createCfg.direction || 'forward')));
    $('createMaxChips').querySelectorAll('[data-max]').forEach((b) => b.classList.toggle('active', Number(b.dataset.max) === createCfg.maxPlayers));
    $('createAiToggle').classList.toggle('on', createCfg.aiFill);
    $('createPublicToggle').classList.toggle('on', createCfg.isPublic);
  }
  function openCreateModal() {
    createCfg.trackId = save.trackId || 'office';
    $('createRoomName').value = '';
    syncCreateModal();
    $('createRoomModal').classList.remove('hidden');
  }
  function closeCreateModal() {
    $('createRoomModal').classList.add('hidden');
  }
  $('btnMpCreateRoom').onclick = () => requirePlayerId(async () => {
    if (!(await ensureConnected())) return;
    openCreateModal();
  });
  $('btnCreateClose').onclick = closeCreateModal;
  $('btnCreateCancel').onclick = closeCreateModal;
  $('createTrackChips').querySelectorAll('[data-track]').forEach((b) => {
    b.onclick = () => { createCfg.trackId = b.dataset.track; syncCreateModal(); };
  });
  $('createLapsChips').querySelectorAll('[data-laps]').forEach((b) => {
    b.onclick = () => { createCfg.laps = Number(b.dataset.laps); syncCreateModal(); };
  });
  $('createDirChips').querySelectorAll('[data-dir]').forEach((b) => {
    b.onclick = () => { createCfg.direction = b.dataset.dir === 'reverse' ? 'reverse' : 'forward'; syncCreateModal(); };
  });
  $('createMaxChips').querySelectorAll('[data-max]').forEach((b) => {
    b.onclick = () => { createCfg.maxPlayers = Number(b.dataset.max); syncCreateModal(); };
  });
  $('createAiToggle').onclick = () => { createCfg.aiFill = !createCfg.aiFill; syncCreateModal(); };
  $('createPublicToggle').onclick = () => { createCfg.isPublic = !createCfg.isPublic; syncCreateModal(); };
  $('createRoomForm').onsubmit = async (e) => {
    e.preventDefault();
    if (!(await ensureConnected())) return;
    client.createRoom({
      name: save.playerName,
      custom: save.custom,
      roomName: $('createRoomName').value.trim(),
      trackId: createCfg.trackId,
      direction: isOpenTrack(createCfg.trackId) ? createCfg.direction : 'forward',
      laps: createCfg.laps,
      maxPlayers: createCfg.maxPlayers,
      aiFill: createCfg.aiFill,
      isPublic: createCfg.isPublic,
    });
    closeCreateModal();
  };

  // 等候大廳 UI
  function showLobbyNotice(text) {
    const el = $('lobbyNotice');
    el.textContent = text;
    el.classList.remove('hidden');
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => el.classList.add('hidden'), 3600);
  }

  function renderLobby() {
    if (!currentRoom) return;
    const r = currentRoom;
    const myId = client.playerId;
    const me = r.players.find((p) => p.id === myId);
    const isHost = !!(me && me.isHost);
    const numStr = String(r.number).padStart(3, '0');
    $('lobbyRoomNum').textContent = `No.${numStr}・房間代碼`;
    $('lobbyCodeVal').textContent = r.code;
    $('lobbyRoomName').textContent = r.name;
    $('lobbyHostLabel').textContent = r.isPublic ? '公開房間' : '私人房間';
    $('lobbyCountText').textContent = `${r.playerCount}/${r.maxPlayers}`;

    const tr = TRACKS[r.trackId] || TRACKS.office;
    $('lobbyTrackMeta').textContent = `${tr.name}・${lapLabel(r)}`;

    const rows = [];
    for (const p of r.players) {
      const ch = CHAIR_TYPES[p.custom?.chairType] || CHAIR_TYPES.office;
      const rd = RIDERS[p.custom?.riderIndex] || RIDERS[0];
      const ti = TITLES[p.custom?.title] || TITLES.rookie;
      const isMe = p.id === myId;
      let stateCls = 'wait', stateText = '未準備';
      if (p.isHost) { stateCls = 'host'; stateText = '房主'; }
      else if (!p.connected) { stateCls = 'wait'; stateText = '重連中'; }
      else if (p.inResults) { stateCls = 'wait'; stateText = '結算中'; }
      else if (p.ready) { stateCls = 'ready'; stateText = '已準備'; }
      const pingText = p.connected && p.pingMs > 0 ? `・${p.pingMs}ms` : '';
      rows.push(`
        <div class="lp-row${isMe ? ' me' : ''}${p.connected ? '' : ' offline'}">
          <div class="lp-swatch" style="background:${esc(p.custom?.color || '#f0b840')}"></div>
          <div class="lp-main">
            <div class="lp-name-row">
              ${p.isHost ? ICONS.crown : ''}
              <span class="lp-name">${esc(p.name)}</span>
              ${isMe ? '<span class="lp-tag">你</span>' : ''}
            </div>
            <div class="lp-sub">${esc(rd.name)}${rd.autoThrottle ? '（自動油門）' : ''}・${esc(ch.name)}・${esc(ti.name)}${pingText}</div>
          </div>
          <span class="lp-state ${stateCls}">${stateText}</span>
        </div>`);
    }
    const emptySlots = Math.max(0, r.maxPlayers - r.players.length);
    for (let i = 0; i < emptySlots; i++) {
      rows.push(`<div class="lp-row empty">${r.aiFill ? '空位（開賽後由 AI 補位）' : '等待玩家加入…'}</div>`);
    }
    $('lobbyPlayers').innerHTML = rows.join('');

    $('lobbyTrackBtns').querySelectorAll('[data-track]').forEach((b) => {
      b.classList.toggle('active', b.dataset.track === r.trackId);
      b.disabled = !isHost;
    });
    const lobbyOpen = isOpenTrack(r.trackId);
    $('lobbyLapsBtns').querySelectorAll('[data-laps]').forEach((b) => {
      b.classList.toggle('active', !lobbyOpen && Number(b.dataset.laps) === r.laps);
      b.disabled = !isHost || lobbyOpen;
    });
    document.querySelectorAll('.direction-field').forEach((el) => { if (el.id !== 'createDirGroup') el.classList.toggle('hidden', !lobbyOpen); });
    $('lobbyDirBtns').querySelectorAll('[data-dir]').forEach((b) => {
      b.classList.toggle('active', b.dataset.dir === (r.direction === 'reverse' ? 'reverse' : 'forward'));
      b.disabled = !isHost;
    });
    $('lobbyMaxBtns').querySelectorAll('[data-max]').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.max) === r.maxPlayers);
      b.disabled = !isHost || Number(b.dataset.max) < r.players.length;
    });
    $('lobbyAiToggle').classList.toggle('on', r.aiFill);
    $('lobbyAiToggle').style.opacity = isHost ? '1' : '0.65';
    $('lobbyAiToggle').style.pointerEvents = isHost ? 'auto' : 'none';
    $('lobbyPublicToggle').classList.toggle('on', r.isPublic);
    $('lobbyPublicToggle').style.opacity = isHost ? '1' : '0.65';
    $('lobbyPublicToggle').style.pointerEvents = isHost ? 'auto' : 'none';

    const mainBtn = $('btnLobbyMain');
    const waitNote = $('lobbyWaitNote');
    if (isHost) {
      // 仍停留在結算畫面的玩家不算未準備（與伺服器一致），開賽時會一併進入新比賽
      const notReady = r.players.filter((p) => !p.isHost && !p.ready && p.connected && !p.inResults).length;
      const needMore = !r.aiFill && r.players.filter((p) => p.connected).length < 2;
      mainBtn.className = 'btn primary main-cta';
      mainBtn.innerHTML = `${ICONS.play}<span>開始比賽</span>`;
      mainBtn.disabled = notReady > 0 || needMore;
      if (needMore) {
        waitNote.textContent = '未開啟 AI 補位時，至少需要 2 位玩家';
        waitNote.classList.remove('hidden');
      } else if (notReady > 0) {
        waitNote.textContent = `等待 ${notReady} 位玩家按下準備…`;
        waitNote.classList.remove('hidden');
      } else {
        waitNote.classList.add('hidden');
      }
    } else {
      const isReady = !!(me && me.ready);
      mainBtn.disabled = false;
      mainBtn.className = isReady ? 'btn ready-on main-cta' : 'btn cyan main-cta';
      mainBtn.innerHTML = isReady ? `${ICONS.check}<span>已準備（點此取消）</span>` : `${ICONS.play}<span>準備完成</span>`;
      waitNote.textContent = isReady ? '等待房主開始比賽…' : '準備好後請按下「準備完成」';
      waitNote.classList.remove('hidden');
    }
  }

  $('lobbyTrackBtns').querySelectorAll('[data-track]').forEach((b) => {
    b.onclick = () => { if (currentRoom && isMeHost()) client.updateSettings({ trackId: b.dataset.track }); };
  });
  $('lobbyLapsBtns').querySelectorAll('[data-laps]').forEach((b) => {
    b.onclick = () => { if (currentRoom && isMeHost()) client.updateSettings({ laps: Number(b.dataset.laps) }); };
  });
  $('lobbyDirBtns').querySelectorAll('[data-dir]').forEach((b) => {
    b.onclick = () => { if (currentRoom && isMeHost()) client.updateSettings({ direction: b.dataset.dir === 'reverse' ? 'reverse' : 'forward' }); };
  });
  $('lobbyMaxBtns').querySelectorAll('[data-max]').forEach((b) => {
    b.onclick = () => { if (currentRoom && isMeHost()) client.updateSettings({ maxPlayers: Number(b.dataset.max) }); };
  });
  $('lobbyAiToggle').onclick = () => {
    if (currentRoom && isMeHost()) client.updateSettings({ aiFill: !currentRoom.aiFill });
  };
  $('lobbyPublicToggle').onclick = () => {
    if (currentRoom && isMeHost()) client.updateSettings({ isPublic: !currentRoom.isPublic });
  };

  function isMeHost() {
    return !!currentRoom?.players.find((p) => p.id === client.playerId && p.isHost);
  }

  $('btnLobbyMain').onclick = () => {
    if (!currentRoom) return;
    if (isMeHost()) {
      client.startRace();
    } else {
      const me = currentRoom.players.find((p) => p.id === client.playerId);
      client.setReady(!(me && me.ready));
    }
  };
  $('btnLobbyGarage').onclick = () => {
    onOpenGarageFromLobby?.();
  };
  $('btnLobbyLeave').onclick = () => {
    client.leaveRoom();
    currentRoom = null;
    onLeftToHub?.();
  };
  $('btnCopyCode').onclick = async () => {
    if (!currentRoom) return;
    try { await navigator.clipboard.writeText(currentRoom.code); showToast(`已複製房號：${currentRoom.code}`); }
    catch { showToast(`房間代碼：${currentRoom.code}`); }
  };
  $('btnCopyLink').onclick = async () => {
    if (!currentRoom) return;
    const url = `${location.origin}${location.pathname}?room=${encodeURIComponent(currentRoom.code)}`;
    try { await navigator.clipboard.writeText(url); showToast('已複製邀請連結'); }
    catch { showToast(url); }
  };

  // 監聽伺服器事件
  client.on('room_list', (msg) => {
    rooms = Array.isArray(msg.rooms) ? msg.rooms : [];
    renderRoomList();
  });

  client.on('room_joined', (msg) => {
    currentRoom = msg.room;
    exitHub();
    renderLobby();
    if (msg.reconnected) {
      if (msg.room?.phase === 'racing') {
        showToast('已重新連回比賽！');
        return;
      }
      const meSlot = msg.room?.players?.find((p) => p.id === client.playerId);
      // 房間已回到大廳，但自己還沒按「回到房間」：仍算在結算畫面
      const stillInResults = msg.room?.phase === 'results' || (msg.room?.phase === 'lobby' && !!meSlot?.inResults);
      if (stillInResults) {
        if (getAppState?.() === 'results') {
          showToast('已重新連回結算畫面');
          return;
        }
        onRoomChanged?.(currentRoom, { entered: true, reconnected: true });
        // 這個玩家已經被帶回房間等待畫面，但伺服器仍把他記成停留在結算畫面：
        // 通知伺服器他已回到房間，否則房間會一直停在結算中（房間列表顯示「結算中」、其他人無法加入）。
        // 之後伺服器補送的 race_end 不會讓他回到結算畫面：goMpLobby 會清掉比賽 session。
        client.returnLobby();
        showToast('已重新連回房間，本場比賽已進入結算');
        return;
      }
      onRoomChanged?.(currentRoom, { entered: true, reconnected: true });
      showToast('已重新連回房間！');
      return;
    }
    onRoomChanged?.(currentRoom, { entered: true, quickJoined: !!msg.quickJoined });
    if (msg.quickJoined) showToast(`快速進房成功：${currentRoom.name}`);
  });

  client.on('room_state', (msg) => {
    if (!msg.room) return;
    currentRoom = msg.room;
    renderLobby();
    onRoomChanged?.(currentRoom, { entered: false });
  });

  client.on('player_notice', (msg) => {
    if (msg.text) {
      showLobbyNotice(msg.text);
      showToast(msg.text);
    }
  });

  client.on('race_gate', (msg) => {
    onRaceGate?.(msg);
  });

  client.on('race_start', (msg) => {
    onRaceStart?.(msg);
  });

  client.on('race_end', (msg) => {
    if (msg.room) currentRoom = msg.room;
    renderLobby();
    onRaceEnd?.(msg);
  });

  client.on('returned_to_lobby', (msg) => {
    if (msg.room) currentRoom = msg.room;
    renderLobby();
    onReturnedToLobby?.(currentRoom);
  });

  client.on('error', (msg) => {
    if (msg.code === 'RECONNECT_FAILED') {
      // 由全域重連失敗卡片清楚顯示原因與操作按鈕，避免重複跳 toast
      return;
    }
    showToast(msg.message || '操作失敗');
    if (msg.code === 'DUPLICATE_NAME') {
      openIdModal({
        title: '遊戲 ID 已被此房間使用',
        onSaved: null,
      });
      $('idError').textContent = msg.message || '請更換其他遊戲 ID';
    }
  });

  client.on('reconnect_state', (info) => {
    renderReconnectOverlay(info);
    checkReconnectBanner();
    if (info.state === 'reconnecting' && info.attempt === 0) {
      setSrvStatus('checking', '自動重連中…');
    } else if (info.state === 'idle' && info.recovered) {
      setSrvStatus('online', '伺服器線上');
    } else if (info.state === 'failed') {
      setSrvStatus('offline', info.replaced ? '連線已被取代' : '重新連線失敗', info.message || '');
    }
  });

  client.on('close', (ev) => {
    if (!ev.intentional && ev.code !== 4001) {
      if (client.autoReconnectEnabled && client.reconnectSession) {
        setSrvStatus('checking', '連線中斷，自動重連中…');
        showToast('連線中斷，正在自動重新連線…');
      } else if (currentRoom || hubActive) {
        setSrvStatus('offline', '連線已中斷', '伺服器連線意外中斷，請重新連線或改玩本地遊玩。');
        showToast('與多人伺服器連線中斷');
      }
    }
  });

  updateIdLabels();

  return {
    get currentRoom() { return currentRoom; },
    get hasPendingUrlRoom() { return !!pendingRoomCodeFromUrl; },
    get isHost() { return isMeHost(); },
    hasValidPlayerId,
    requirePlayerId,
    openIdModal,
    updateIdLabels,
    enterHub,
    exitHub,
    renderLobby,
    tryResumeSavedSession,
    clearRoom() { currentRoom = null; },
    syncLocalCustomToRoom() {
      if (currentRoom && client.status === 'connected') {
        client.updateProfile({ custom: save.custom });
      }
    },
  };
}
