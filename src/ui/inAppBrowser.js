// 內建瀏覽器（LINE、Threads、Instagram 等 App 內開啟的網頁）偵測與提示畫面。
//
// 能做到的程度：
// - LINE 的 openExternalBrowser=1 只在「於 LINE 聊天室等處點擊連結」時生效；已經在 LINE 內建瀏覽器
//   開啟的頁面用程式加上這個參數再重新載入，並不會跳到外部瀏覽器（有公開的實測紀錄）。
// - iOS 的 WKWebView（Threads、Instagram、Facebook 等）沒有網頁可以可靠呼叫、把頁面交給預設瀏覽器的方法。
// - Android 部分內建瀏覽器可以用 intent:// 交給預設瀏覽器，但 Meta 系（Facebook、Instagram、Messenger、
//   Threads）與 WeChat 會擋掉 intent://，而且失敗時網頁無從得知。
// 因此這裡不自動跳轉、也不假裝按鈕能打開瀏覽器：偵測到內建瀏覽器時擋住遊戲，顯示說明，
// 提供「複製連結」，Android 上 intent:// 可能有效的 App 另外提供一個「嘗試」按鈕。

const APPS = [
  { id: 'line', name: 'LINE', re: /\bLine\/\d/i },
  { id: 'threads', name: 'Threads', re: /\bBarcelona\b|\bThreads[\s\/]/i },
  { id: 'instagram', name: 'Instagram', re: /\bInstagram\b/i },
  { id: 'messenger', name: 'Messenger', re: /FBAN\/Messenger|MessengerForiOS|MessengerLite|\bMessenger\b/i },
  { id: 'facebook', name: 'Facebook', re: /FBAN|FBAV|FB_IAB|FBIOS|FB4A/i },
  { id: 'wechat', name: 'WeChat', re: /MicroMessenger/i },
  { id: 'tiktok', name: 'TikTok', re: /musical_ly|BytedanceWebview|\bTikTok|trill_/i },
  { id: 'kakaotalk', name: 'KakaoTalk', re: /KAKAOTALK/i },
  { id: 'snapchat', name: 'Snapchat', re: /Snapchat/i },
  { id: 'twitter', name: 'X', re: /\bTwitter(Android| for iPhone)?\b/i },
  { id: 'telegram', name: 'Telegram', re: /Telegram/i },
  { id: 'pinterest', name: 'Pinterest', re: /Pinterest/i },
  { id: 'linkedin', name: 'LinkedIn', re: /LinkedInApp/i },
];

function platformOf(ua, nav) {
  if (/Android/i.test(ua)) return 'android';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios';
  // iPadOS 預設送出桌機版 Safari 的 UA（Macintosh），用觸控點數判斷
  if (/Macintosh/i.test(ua) && nav && nav.maxTouchPoints > 1) return 'ios';
  return 'other';
}

/**
 * 回傳 { app, appName, platform } 或 null（一般瀏覽器）。
 */
export function detectInAppBrowser(ua = navigator.userAgent, nav = navigator) {
  ua = String(ua || '');
  const platform = platformOf(ua, nav);
  for (const a of APPS) {
    if (a.re.test(ua)) return { app: a.id, appName: a.name, platform };
  }
  // 其他 Android App 內嵌的 WebView 會在 UA 加上「; wv」
  if (platform === 'android' && /;\s*wv\)/i.test(ua)) {
    return { app: 'webview', appName: 'App', platform };
  }
  return null;
}

// Android 上會擋掉 intent:// 的 App（以及不確定是否支援的）
const ANDROID_NO_INTENT = new Set(['facebook', 'messenger', 'instagram', 'threads', 'tiktok', 'wechat', 'line']);

function stepsFor(info) {
  const { app, platform } = info;
  const ios = platform === 'ios';
  switch (app) {
    case 'line':
      return ios
        ? ['點畫面右上角的「⋯」或分享按鈕', '選擇「在其他瀏覽器開啟」或「在 Safari 中開啟」（名稱依版本可能不同）']
        : ['點畫面右上角的「⋮」', '選擇「使用預設瀏覽器開啟」'];
    case 'threads':
    case 'instagram':
      return ['點畫面右上角的「⋯」', ios ? '選擇「在外部瀏覽器中開啟」（Open in external browser）' : '選擇「在外部瀏覽器中開啟」或「在 Chrome 中開啟」'];
    case 'facebook':
    case 'messenger':
      return ['點畫面右上角或右下角的「⋯」', ios ? '選擇「在 Safari 中開啟」或「在外部瀏覽器中開啟」' : '選擇「在外部瀏覽器中開啟」'];
    case 'wechat':
      return ['點畫面右上角的「⋯」', '選擇「在瀏覽器開啟」（在瀏覽器中打開）'];
    default:
      return ['點畫面角落的「⋯」或「⋮」選單', '選擇「在瀏覽器中開啟」、「在外部瀏覽器中開啟」或類似的選項'];
  }
}

function androidIntentUrl(href) {
  const u = new URL(href);
  // intent:// 以 #Intent; 開頭的片段放參數，原本網址的 #hash 無法一起帶過去
  return `intent://${u.host}${u.pathname}${u.search}#Intent;scheme=${u.protocol.replace(':', '')};action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;S.browser_fallback_url=${encodeURIComponent(u.href)};end`;
}

async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (e) { /* 改用備援方式 */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;font-size:16px;';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch (e) {
    return false;
  }
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function showInAppBrowserGate(info) {
  const href = location.href; // 保留 query（例如 ?room=）與 hash
  const where = info.app === 'webview' ? 'App 內建瀏覽器' : `${info.appName} 的內建瀏覽器`;
  const steps = stepsFor(info);
  const canTryIntent = info.platform === 'android' && !ANDROID_NO_INTENT.has(info.app);

  const style = document.createElement('style');
  style.textContent = `
.iab-gate{position:fixed;inset:0;z-index:99999;overflow:auto;-webkit-overflow-scrolling:touch;background:#080a0f;color:#f3f5f8;
  font-family:"Noto Sans TC","PingFang TC","Microsoft JhengHei","Heiti TC",system-ui,-apple-system,sans-serif;
  display:flex;align-items:flex-start;justify-content:center;padding:max(20px,env(safe-area-inset-top)) max(16px,env(safe-area-inset-right)) max(20px,env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left));box-sizing:border-box}
.iab-gate *{box-sizing:border-box}
.iab-card{width:100%;max-width:440px;margin:auto 0;background:rgba(255,255,255,.045);border:1px solid rgba(255,255,255,.13);border-radius:14px;padding:22px 20px}
.iab-title{margin:0 0 10px;font-size:21px;line-height:1.35;color:#f3f5f8}
.iab-lead{margin:0 0 16px;font-size:15px;line-height:1.6;color:#f3f5f8}
.iab-steps{margin:0 0 16px;padding:12px 14px 12px 34px;background:rgba(0,0,0,.28);border-radius:10px;font-size:15px;line-height:1.7}
.iab-steps li+li{margin-top:4px}
.iab-label{font-size:13px;color:#9aa3b2;margin:0 0 6px}
.iab-url{width:100%;font-size:14px;padding:10px 12px;border-radius:9px;border:1px solid rgba(255,255,255,.24);background:#0b0e14;color:#f3f5f8;margin:0 0 10px}
.iab-btn{display:block;width:100%;padding:13px 14px;border-radius:10px;font-size:16px;font-weight:700;border:none;cursor:pointer;margin:0 0 10px}
.iab-btn.primary{background:#f3f5f8;color:#0b0d12}
.iab-btn.secondary{background:rgba(255,255,255,.085);color:#f3f5f8;border:1px solid rgba(255,255,255,.24)}
.iab-note{margin:6px 0 0;font-size:13px;line-height:1.6;color:#9aa3b2}
.iab-status{min-height:1.4em;margin:0 0 4px;font-size:14px;color:#2ed573}
`;
  document.head.appendChild(style);

  const gate = document.createElement('div');
  gate.className = 'iab-gate';
  gate.id = 'inapp-browser-gate';
  gate.setAttribute('role', 'dialog');
  gate.setAttribute('aria-modal', 'true');
  gate.innerHTML = `
    <div class="iab-card">
      <h1 class="iab-title">請用手機預設瀏覽器開啟</h1>
      <p class="iab-lead">目前是在 ${esc(where)}中開啟椅上拉力賽。請改用手機的預設瀏覽器（Safari、Chrome 等）開啟，才能正常遊玩。</p>
      <p class="iab-label">方法一：使用 ${esc(info.app === 'webview' ? '這個 App' : info.appName)} 的選單</p>
      <ol class="iab-steps">${steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
      <p class="iab-label">方法二：複製連結，貼到預設瀏覽器開啟</p>
      <input class="iab-url" type="text" readonly value="${esc(href)}" aria-label="遊戲連結" />
      <button type="button" class="iab-btn primary" data-act="copy">複製連結</button>
      ${canTryIntent ? '<button type="button" class="iab-btn secondary" data-act="intent">嘗試用預設瀏覽器開啟</button>' : ''}
      <p class="iab-status" aria-live="polite"></p>
      <p class="iab-note">${canTryIntent ? '「嘗試用預設瀏覽器開啟」不一定有效；如果沒有反應，請用上面的方法。' : '網頁無法自動跳到外部瀏覽器，需要你自己用上面的方法開啟。'}</p>
    </div>`;
  document.body.appendChild(gate);

  const status = gate.querySelector('.iab-status');
  const urlInput = gate.querySelector('.iab-url');
  gate.querySelector('[data-act="copy"]').addEventListener('click', async () => {
    const ok = await copyText(href);
    if (ok) {
      status.style.color = '#2ed573';
      status.textContent = '已複製連結，請打開手機的預設瀏覽器貼上並前往。';
    } else {
      status.style.color = '#d8dee9';
      status.textContent = '無法自動複製，請長按上方連結全選後複製。';
      urlInput.focus();
      urlInput.select();
    }
  });
  urlInput.addEventListener('focus', () => urlInput.select());
  const intentBtn = gate.querySelector('[data-act="intent"]');
  if (intentBtn) {
    intentBtn.addEventListener('click', () => {
      status.style.color = '#9aa3b2';
      status.textContent = '正在嘗試開啟預設瀏覽器…如果沒有反應，請用上面的方法。';
      location.href = androidIntentUrl(href);
    });
  }
}
