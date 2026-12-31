// 椅上拉力賽「設定」：設定項目定義、存檔正規化與設定視窗。
// 之後要新增設定時，只要在 SETTINGS_SECTIONS 加一個項目（並在 applySetting 補上對應效果），
// 視窗、拉桿、存檔與「恢復預設」都會自動處理。

import './settings-landscape.css';

// type: 'range' 拉桿、'toggle' 開關、'select' 分段選擇。
export const SETTINGS_SECTIONS = [
  {
    id: 'camera',
    title: '畫面與鏡頭',
    items: [
      {
        key: 'cameraDist', type: 'range', label: '鏡頭距離',
        min: 2.6, max: 7.0, step: 0.1, default: 3.3,
        ends: ['近', '遠'],
        format: (v) => `${v.toFixed(1)} m`,
      },
      {
        key: 'rearviewMirror', type: 'toggle', label: '後視鏡',
        default: true,
      },
    ],
  },
  {
    id: 'ghost',
    title: '紀錄挑戰',
    items: [
      {
        key: 'ghostTarget', type: 'select', label: '預設挑戰目標',
        default: 'wr',
        options: [
          { value: 'wr', label: '全服紀錄' },
          { value: 'pb', label: '個人最佳' },
          { value: 'both', label: '全服＋個人' },
        ],
      },
    ],
  },
  {
    id: 'sound',
    title: '聲音',
    items: [
      {
        key: 'musicVol', type: 'range', label: '背景音樂音量',
        min: 0, max: 100, step: 1, default: 100,
        format: (v) => `${Math.round(v)}%`,
      },
      {
        key: 'sfxVol', type: 'range', label: '音效音量',
        min: 0, max: 100, step: 1, default: 100,
        format: (v) => `${Math.round(v)}%`,
      },
    ],
  },
];

export const SETTINGS_ITEMS = SETTINGS_SECTIONS.flatMap((s) => s.items);

export const DEFAULT_SETTINGS = Object.freeze(
  Object.fromEntries(SETTINGS_ITEMS.map((it) => [it.key, it.default])),
);

function decimalsOf(step) {
  const s = String(step);
  const i = s.indexOf('.');
  return i < 0 ? 0 : s.length - i - 1;
}

function normalizeItem(it, raw) {
  if (it.type === 'select') {
    const valid = it.options.some((o) => o.value === raw);
    return valid ? raw : it.default;
  }
  if (it.type === 'toggle') {
    if (raw === true || raw === 'true' || raw === 1) return true;
    if (raw === false || raw === 'false' || raw === 0) return false;
    return it.default;
  }
  if (it.type === 'range') {
    const n = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
    if (typeof n !== 'number' || !Number.isFinite(n)) return it.default;
    const clamped = Math.min(it.max, Math.max(it.min, n));
    // 對齊 step，避免浮點誤差（例如 3.3000000000000003）
    const snapped = it.min + Math.round((clamped - it.min) / it.step) * it.step;
    const d = decimalsOf(it.step);
    return Number(Math.min(it.max, Math.max(it.min, snapped)).toFixed(d));
  }
  return raw === undefined ? it.default : raw;
}

// 讀取存檔中的 settings；缺少或損毀的項目回到預設值，未知的鍵保留（避免舊版／新版互相覆蓋時遺失）。
export function normalizeSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const out = { ...src };
  for (const it of SETTINGS_ITEMS) out[it.key] = normalizeItem(it, src[it.key]);
  return out;
}

const escAttr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

function itemHtml(it) {
  if (it.type === 'select') {
    const btns = it.options.map((o) =>
      `<button type="button" class="settings-seg-btn" data-setting-seg="${it.key}" data-seg-val="${escAttr(o.value)}" aria-pressed="false">${escAttr(o.label)}</button>`
    ).join('');
    return `
    <div class="settings-row" data-setting="${it.key}">
      <div class="settings-row-head">
        <span class="settings-label">${escAttr(it.label)}</span>
      </div>
      <div class="settings-seg" role="group" aria-label="${escAttr(it.label)}">${btns}</div>
    </div>`;
  }
  if (it.type === 'toggle') {
    return `
    <div class="settings-row settings-row-toggle" data-setting="${it.key}">
      <div class="settings-row-head">
        <span class="settings-label" id="settingLabel_${it.key}">${escAttr(it.label)}</span>
        <button type="button" class="settings-toggle" id="setting_${it.key}" role="switch" aria-checked="false"
          aria-labelledby="settingLabel_${it.key}" data-setting-toggle="${it.key}"><i></i></button>
      </div>
    </div>`;
  }
  if (it.type !== 'range') return '';
  const ends = it.ends
    ? `<div class="settings-ends"><span>${escAttr(it.ends[0])}</span><span>${escAttr(it.ends[1])}</span></div>`
    : '';
  return `
    <div class="settings-row" data-setting="${it.key}">
      <div class="settings-row-head">
        <label class="settings-label" for="setting_${it.key}">${escAttr(it.label)}</label>
        <output class="settings-value" id="settingVal_${it.key}" for="setting_${it.key}"></output>
      </div>
      <input class="settings-range" id="setting_${it.key}" type="range"
        min="${it.min}" max="${it.max}" step="${it.step}" data-setting-input="${it.key}"
        aria-label="${escAttr(it.label)}">
      ${ends}
    </div>`;
}

export function settingsModalHtml(icons) {
  const sections = SETTINGS_SECTIONS.map((s) => `
    <section class="settings-section" data-section="${s.id}">
      <h3 class="settings-section-title">${escAttr(s.title)}</h3>
      ${s.items.map(itemHtml).join('')}
    </section>`).join('');
  return `
  <div id="settingsModal" class="settings-modal hidden" role="dialog" aria-modal="true" aria-label="設定">
    <div class="settings-card">
      <div class="settings-head">
        <div class="settings-title">${icons.settings}<span>設定</span></div>
        <button class="records-close" id="btnSettingsClose" type="button" aria-label="關閉">${icons.close}</button>
      </div>
      <div class="settings-body">${sections}</div>
      <div class="settings-foot">
        <button class="btn ghost" id="btnSettingsReset" type="button">恢復預設</button>
        <button class="btn primary" id="btnSettingsDone" type="button">完成</button>
      </div>
      <div class="settings-version app-version" id="settingsVersion"></div>
    </div>
  </div>`;
}

// 綁定設定視窗。opts：
//   settings：目前設定物件（會被直接修改）
//   onChange(key, value, settings)：任一設定改變時呼叫（套用效果並存檔）
//   onReset(settings)：恢復預設後呼叫
export function createSettingsUI({ settings, onChange, onReset }) {
  const modal = document.getElementById('settingsModal');
  let lastFocus = null;

  const isOpen = () => !modal.classList.contains('hidden');

  function syncInputs() {
    for (const it of SETTINGS_ITEMS) {
      const input = document.getElementById('setting_' + it.key);
      const out = document.getElementById('settingVal_' + it.key);
      const v = settings[it.key];
      if (input && input.value !== String(v)) input.value = String(v);
      if (input && it.type === 'range') {
        const pct = ((v - it.min) / (it.max - it.min)) * 100;
        input.style.setProperty('--fill', pct.toFixed(2) + '%');
        input.setAttribute('aria-valuetext', it.format ? it.format(v) : String(v));
      }
      if (out) out.textContent = it.format ? it.format(v) : String(v);
      if (it.type === 'toggle') {
        const btn = document.getElementById('setting_' + it.key);
        if (btn) {
          btn.classList.toggle('on', !!v);
          btn.setAttribute('aria-checked', v ? 'true' : 'false');
        }
      }
      if (it.type === 'select') {
        modal.querySelectorAll(`[data-setting-seg="${it.key}"]`).forEach((btn) => {
          const on = btn.dataset.segVal === String(v);
          btn.classList.toggle('active', on);
          btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
      }
    }
  }

  function setValue(key, raw) {
    const it = SETTINGS_ITEMS.find((x) => x.key === key);
    if (!it) return;
    const v = normalizeItem(it, raw);
    if (settings[key] === v) { syncInputs(); return; }
    settings[key] = v;
    syncInputs();
    if (onChange) onChange(key, v, settings);
  }

  modal.addEventListener('input', (e) => {
    const key = e.target && e.target.dataset ? e.target.dataset.settingInput : null;
    if (key) setValue(key, e.target.value);
  });
  modal.addEventListener('click', (e) => {
    const btn = e.target && e.target.closest ? e.target.closest('[data-setting-seg]') : null;
    if (btn) setValue(btn.dataset.settingSeg, btn.dataset.segVal);
    const tg = e.target && e.target.closest ? e.target.closest('[data-setting-toggle]') : null;
    if (tg) {
      const key = tg.dataset.settingToggle;
      setValue(key, !settings[key]);
    }
  });

  function open() {
    if (isOpen()) return;
    lastFocus = document.activeElement;
    syncInputs();
    modal.classList.remove('hidden');
  }
  function close() {
    if (!isOpen()) return;
    modal.classList.add('hidden');
    if (lastFocus && typeof lastFocus.blur === 'function') lastFocus.blur();
    lastFocus = null;
  }

  document.getElementById('btnSettingsClose').onclick = close;
  document.getElementById('btnSettingsDone').onclick = close;
  document.getElementById('btnSettingsReset').onclick = () => {
    for (const it of SETTINGS_ITEMS) settings[it.key] = it.default;
    syncInputs();
    if (onReset) onReset(settings);
  };
  modal.addEventListener('click', (e) => { if (e.target === modal) close(); });

  // Escape 關閉設定：用捕獲階段先攔截，避免同時觸發暫停切換或關閉其他視窗
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'Escape' || !isOpen()) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    close();
  }, true);

  syncInputs();
  return { open, close, isOpen, syncInputs };
}
