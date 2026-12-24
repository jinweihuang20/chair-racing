// 多人房間聊天介面：等候室聊天區、比賽中／結算畫面的聊天浮窗、快速短句與表情
// 所有玩家文字與名稱一律用 textContent 寫入，不會當成 HTML 解析。

export const CHAT_TEXT_MAX = 80;
export const CHAT_QUICK_LIST = [
  { id: 'cheer', label: '💪 加油' },
  { id: 'nice', label: '🏎️ 好車' },
  { id: 'wait', label: '✋ 等等我' },
  { id: 'gg', label: '🙏 謝謝大家' },
  { id: 'wave', label: '👋 揮手' },
  { id: 'like', label: '👍 比讚' },
];
const QUICK_EMOJI = { cheer: '💪', nice: '🏎️', wait: '✋', gg: '🙏', wave: '👋', like: '👍' };
const MAX_KEEP = 60;
const CLIENT_MIN_INTERVAL_MS = 650;
const FEED_SHOW_MS = 7000;
const FEED_MAX_LINES = 3;

const CHAT_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5.5h16v11H9l-5 4z"/></svg>';
const SEND_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12l16-8-6 16-2.5-6.5z"/></svg>';
const CLOSE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';

function quickButtonsHtml() {
  return CHAT_QUICK_LIST.map((q) => '<button class="chat-quick-btn" type="button" data-quick="' + q.id + '">' + q.label + '</button>').join('');
}

export const LOBBY_CHAT_HTML = [
  '<div class="lobby-chat" id="lobbyChat">',
  '  <div class="chat-head"><span class="chat-head-title">' + CHAT_ICON + '<span>房間聊天</span></span><span class="chat-hint" id="lobbyChatHint"></span></div>',
  '  <div class="chat-log" id="lobbyChatLog" role="log" aria-live="polite"></div>',
  '  <div class="chat-quick" id="lobbyChatQuick">' + quickButtonsHtml() + '</div>',
  '  <form class="chat-form" id="lobbyChatForm" autocomplete="off">',
  '    <input class="chat-input" id="lobbyChatInput" type="text" maxlength="' + CHAT_TEXT_MAX + '" placeholder="輸入訊息…" enterkeyhint="send" autocomplete="off" />',
  '    <button class="chat-send" type="submit" aria-label="送出">' + SEND_ICON + '</button>',
  '  </form>',
  '</div>',
].join('\n');

export const RACE_CHAT_HTML = [
  '<div id="raceChat" class="race-chat hidden" data-mode="race">',
  '  <div class="race-chat-feed" id="raceChatFeed" aria-live="polite"></div>',
  '  <button class="race-chat-toggle" id="raceChatToggle" type="button" aria-label="開啟聊天">' + CHAT_ICON + '<span>聊天</span><i class="race-chat-badge hidden" id="raceChatBadge"></i></button>',
  '  <div class="race-chat-panel hidden" id="raceChatPanel">',
  '    <div class="chat-head"><span class="chat-head-title">' + CHAT_ICON + '<span>房間聊天</span></span><span class="chat-hint" id="raceChatHint"></span><button class="chat-close" id="raceChatClose" type="button" aria-label="收合聊天">' + CLOSE_ICON + '</button></div>',
  '    <div class="chat-log" id="raceChatLog" role="log"></div>',
  '    <div class="chat-quick" id="raceChatQuick">' + quickButtonsHtml() + '</div>',
  '    <form class="chat-form" id="raceChatForm" autocomplete="off">',
  '      <input class="chat-input" id="raceChatInput" type="text" maxlength="' + CHAT_TEXT_MAX + '" placeholder="輸入訊息…" enterkeyhint="send" autocomplete="off" />',
  '      <button class="chat-send" type="submit" aria-label="送出">' + SEND_ICON + '</button>',
  '    </form>',
  '  </div>',
  '</div>',
].join('\n');

export function isTypingTarget(el) {
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true;
}

export function createChatUI({ $, client, showToast, getAppState }) {
  let messages = [];
  let roomCode = null;
  let supported = null; // null 未知、true 支援、false 舊版伺服器
  let mode = 'none'; // none | lobby | race | results
  let panelOpen = false;
  let unread = 0;
  let lastSentAt = 0;
  let feedTimers = [];
  let baseInnerHeight = window.innerHeight;
  let baseInnerWidth = window.innerWidth;

  const logs = () => [$('lobbyChatLog'), $('raceChatLog')].filter(Boolean);

  function setSupported(v) {
    supported = v;
    updateAvailability();
  }

  function updateAvailability() {
    const old = supported === false;
    const connected = client.status === 'connected';
    for (const id of ['lobbyChatInput', 'raceChatInput']) {
      const el = $(id);
      if (!el) continue;
      el.disabled = old || !connected;
      el.placeholder = old ? '伺服器尚未支援聊天' : (connected ? '輸入訊息…' : '連線中斷…');
    }
    document.querySelectorAll('.chat-quick-btn, .chat-send').forEach((b) => { b.disabled = old || !connected; });
    for (const id of ['lobbyChatHint', 'raceChatHint']) {
      const h = $(id);
      if (!h) continue;
      h.textContent = old ? '伺服器尚未更新，暫無法聊天' : (!connected ? '連線中斷' : '');
    }
    $('lobbyChat')?.classList.toggle('chat-disabled', old);
    $('raceChat')?.classList.toggle('chat-disabled', old);
  }

  function makeRow(m, { compact = false } = {}) {
    const row = document.createElement('div');
    if (m.kind === 'system') {
      row.className = 'chat-msg system';
      const t = document.createElement('span');
      t.className = 'chat-sys-text';
      t.textContent = m.text || '';
      row.appendChild(t);
      return row;
    }
    const mine = m.playerId && m.playerId === client.playerId;
    row.className = 'chat-msg' + (mine ? ' me' : '') + (m.kind === 'quick' ? ' quick' : '');
    const name = document.createElement('span');
    name.className = 'chat-name';
    name.textContent = (m.name || '玩家') + (mine ? '（你）' : '');
    const text = document.createElement('span');
    text.className = 'chat-text';
    if (m.kind === 'quick') {
      const emoji = m.emoji || QUICK_EMOJI[m.quick] || '';
      text.textContent = (emoji ? emoji + ' ' : '') + (m.text || '');
    } else {
      text.textContent = m.text || '';
    }
    row.appendChild(name);
    row.appendChild(text);
    if (compact) row.classList.add('compact');
    return row;
  }

  function isNearBottom(el) {
    return el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  }

  function renderLogs({ force = false } = {}) {
    for (const el of logs()) {
      const stick = force || isNearBottom(el);
      el.replaceChildren();
      if (!messages.length) {
        const empty = document.createElement('div');
        empty.className = 'chat-empty';
        empty.textContent = supported === false ? '伺服器尚未支援聊天' : '還沒有訊息，和同房玩家打聲招呼吧！';
        el.appendChild(empty);
      } else {
        for (const m of messages) el.appendChild(makeRow(m));
      }
      if (stick) el.scrollTop = el.scrollHeight;
    }
  }

  function scrollLogsToBottom() {
    for (const el of logs()) el.scrollTop = el.scrollHeight;
  }

  function pushFeed(m) {
    const feed = $('raceChatFeed');
    if (!feed || mode === 'lobby' || mode === 'none' || panelOpen) return;
    const line = makeRow(m, { compact: true });
    line.classList.add('feed-line');
    feed.appendChild(line);
    while (feed.children.length > FEED_MAX_LINES) feed.removeChild(feed.firstChild);
    const timer = setTimeout(() => {
      line.classList.add('fade');
      setTimeout(() => { line.remove(); }, 450);
      feedTimers = feedTimers.filter((t) => t !== timer);
    }, FEED_SHOW_MS);
    feedTimers.push(timer);
  }

  function clearFeed() {
    for (const t of feedTimers) clearTimeout(t);
    feedTimers = [];
    $('raceChatFeed')?.replaceChildren();
  }

  function updateBadge() {
    const b = $('raceChatBadge');
    if (!b) return;
    b.textContent = unread > 9 ? '9+' : String(unread);
    b.classList.toggle('hidden', unread <= 0 || panelOpen);
  }

  function addMessage(m, { live = true } = {}) {
    if (!m || typeof m !== 'object') return;
    if (m.id != null && messages.some((x) => x.id === m.id)) return;
    messages.push(m);
    if (messages.length > MAX_KEEP) messages.splice(0, messages.length - MAX_KEEP);
    renderLogs();
    if (live) {
      pushFeed(m);
      if ((mode === 'race' || mode === 'results') && !panelOpen && m.kind !== 'system' && m.playerId !== client.playerId) {
        unread++;
        updateBadge();
      }
    }
  }

  function resetMessages() {
    messages = [];
    unread = 0;
    clearFeed();
    updateBadge();
    renderLogs({ force: true });
  }

  // ---------- 送出 ----------
  function canSendNow() {
    if (supported === false) { showToast?.('多人伺服器尚未更新，暫時無法聊天'); return false; }
    if (client.status !== 'connected') { showToast?.('連線中斷，暫時無法送出訊息'); return false; }
    const now = performance.now();
    if (now - lastSentAt < CLIENT_MIN_INTERVAL_MS) { showToast?.('發言太快了，請稍候再送'); return false; }
    return true;
  }

  function sendText(raw, inputEl) {
    const text = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!text) return;
    if (!canSendNow()) return;
    const clipped = [...text].slice(0, CHAT_TEXT_MAX).join('');
    if (client.send({ type: 'chat', text: clipped })) {
      lastSentAt = performance.now();
      if (inputEl) inputEl.value = '';
    }
  }

  function sendQuick(id) {
    if (!CHAT_QUICK_LIST.some((q) => q.id === id)) return;
    if (!canSendNow()) return;
    if (client.send({ type: 'chat', quick: id })) lastSentAt = performance.now();
  }

  function bindForm(formId, inputId) {
    const form = $(formId);
    const input = $(inputId);
    if (!form || !input) return;
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      sendText(input.value, input);
      // 比賽中送出後收起鍵盤，避免一直擋住畫面
      if (mode === 'race') input.blur();
    });
    // 打字時不要把按鍵傳給遊戲（踩腳、暫停、結算 Enter 再來一場）
    for (const ev of ['keydown', 'keyup', 'keypress']) {
      input.addEventListener(ev, (e) => {
        e.stopPropagation();
        if (ev === 'keydown' && e.key === 'Escape') { input.blur(); if (mode !== 'lobby') closePanel(); }
      });
    }
    input.addEventListener('focus', () => { document.body.classList.add('chat-typing'); updateKeyboardInset(); });
    input.addEventListener('blur', () => {
      setTimeout(() => {
        if (!isTypingTarget(document.activeElement)) document.body.classList.remove('chat-typing');
        updateKeyboardInset();
      }, 60);
    });
  }

  function bindQuick(containerId) {
    const box = $(containerId);
    if (!box) return;
    box.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-quick]');
      if (!btn || btn.disabled) return;
      sendQuick(btn.dataset.quick);
    });
    // 避免點按鈕時輸入框失焦造成鍵盤收合又彈出（手機）
    box.addEventListener('pointerdown', (e) => {
      if (isTypingTarget(document.activeElement)) e.preventDefault();
    });
  }

  // 手機橫向（矮螢幕）：等候室右側面板放不下選手列表＋聊天，將聊天區移到左側 3D 預覽區下方
  const lobbyLandMq = typeof matchMedia === 'function' ? matchMedia('(max-height: 520px) and (orientation: landscape)') : null;
  function placeLobbyChat() {
    const chat = $('lobbyChat');
    const lobby = $('mpLobby');
    if (!chat || !lobby) return;
    const panel = lobby.querySelector('.lobby-panel');
    const actions = panel?.querySelector('.lobby-actions');
    if (!panel || !actions) return;
    if (lobbyLandMq && lobbyLandMq.matches) {
      if (chat.parentNode !== lobby) lobby.appendChild(chat);
    } else if (chat.parentNode !== panel) {
      panel.insertBefore(chat, actions);
    }
  }
  placeLobbyChat();
  lobbyLandMq?.addEventListener?.('change', placeLobbyChat);

  bindForm('lobbyChatForm', 'lobbyChatInput');
  bindForm('raceChatForm', 'raceChatInput');
  bindQuick('lobbyChatQuick');
  bindQuick('raceChatQuick');

  function openPanel({ focus = false } = {}) {
    panelOpen = true;
    unread = 0;
    updateBadge();
    $('raceChatPanel').classList.remove('hidden');
    $('raceChatToggle').classList.add('hidden');
    $('raceChat').classList.add('open');
    clearFeed();
    renderLogs({ force: true });
    scrollLogsToBottom();
    if (focus && supported !== false) setTimeout(() => $('raceChatInput').focus(), 30);
  }

  function closePanel() {
    panelOpen = false;
    const input = $('raceChatInput');
    if (document.activeElement === input) input.blur();
    $('raceChatPanel').classList.add('hidden');
    $('raceChatToggle').classList.remove('hidden');
    $('raceChat').classList.remove('open');
    updateBadge();
  }

  $('raceChatToggle').addEventListener('click', () => openPanel());
  $('raceChatClose').addEventListener('click', () => closePanel());
  // 比賽中觸控聊天按鈕不要影響踏板
  $('raceChat').addEventListener('pointerdown', (e) => e.stopPropagation());

  // ---------- 手機鍵盤：版面不跟著縮放，聊天框浮到鍵盤上方 ----------
  function updateKeyboardInset() {
    const vv = window.visualViewport;
    let inset = 0;
    if (vv && isTypingTarget(document.activeElement) && document.activeElement.classList?.contains('chat-input')) {
      inset = Math.max(0, Math.round(baseInnerHeight - vv.height - vv.offsetTop));
      // 部分瀏覽器會縮小 layout viewport，此時 fixed 元素本身已在鍵盤上方
      if (window.innerHeight < baseInnerHeight - 80 && window.innerWidth === baseInnerWidth) inset = 0;
    }
    document.documentElement.style.setProperty('--kb', inset + 'px');
    document.body.classList.toggle('kb-open', inset > 0);
    if (window.scrollY || window.scrollX) window.scrollTo(0, 0);
  }
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', updateKeyboardInset);
    window.visualViewport.addEventListener('scroll', updateKeyboardInset);
  }
  window.addEventListener('resize', () => {
    if (!document.body.classList.contains('chat-typing')) {
      baseInnerHeight = window.innerHeight;
      baseInnerWidth = window.innerWidth;
    }
    updateKeyboardInset();
  });
  window.addEventListener('orientationchange', () => {
    setTimeout(() => { baseInnerHeight = window.innerHeight; baseInnerWidth = window.innerWidth; updateKeyboardInset(); }, 350);
  });

  // ---------- 依畫面切換聊天顯示位置 ----------
  function setMode(next) {
    if (next === mode) return;
    const prev = mode;
    mode = next;
    const lobby = $('lobbyChat');
    const race = $('raceChat');
    if (lobby) lobby.classList.toggle('hidden', mode !== 'lobby');
    if (mode === 'race' || mode === 'results') {
      race.classList.remove('hidden');
      race.dataset.mode = mode;
      if (prev === 'race' || prev === 'results') {
        // 比賽↔結算之間保留展開狀態
      } else {
        closePanel();
      }
      if (mode === 'results') unread = 0;
      updateBadge();
      renderLogs({ force: true });
    } else {
      if (panelOpen || document.activeElement === $('raceChatInput')) closePanel();
      race.classList.add('hidden');
      clearFeed();
    }
    if (mode === 'lobby') {
      renderLogs({ force: true });
      scrollLogsToBottom();
    }
    const active = document.activeElement;
    if (isTypingTarget(active) && active.classList?.contains('chat-input') && active.offsetParent === null) active.blur();
  }

  // ---------- 伺服器事件 ----------
  client.on('welcome', (msg) => {
    setSupported(Array.isArray(msg.features) && msg.features.includes('chat'));
  });

  client.on('room_joined', (msg) => {
    const code = msg.code || msg.room?.code || null;
    if (code !== roomCode || !msg.reconnected) {
      roomCode = code;
      resetMessages();
    }
  });

  client.on('chat_history', (msg) => {
    if (supported !== true) setSupported(true);
    if (msg.code && roomCode && msg.code !== roomCode) return;
    const list = Array.isArray(msg.messages) ? msg.messages.slice(-MAX_KEEP) : [];
    messages = list;
    renderLogs({ force: true });
  });

  client.on('chat_message', (msg) => {
    if (supported !== true) setSupported(true);
    if (!roomCode) return;
    addMessage(msg.message, { live: true });
  });

  client.on('left_room', () => {
    roomCode = null;
    resetMessages();
    setMode('none');
  });

  client.on('status', () => updateAvailability());
  client.on('close', () => updateAvailability());

  updateAvailability();
  renderLogs({ force: true });

  return {
    setMode,
    openPanel,
    closePanel,
    clear() { roomCode = null; resetMessages(); setMode('none'); },
    get supported() { return supported; },
    isTyping() { return isTypingTarget(document.activeElement); },
  };
}
