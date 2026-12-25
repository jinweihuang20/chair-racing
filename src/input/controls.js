import '../ui/touchLandscape.css';
import { emptyInput } from '../sim/inputs.js';

// 鍵盤：Q / Z = 左腳踩地（往左轉），E / X / C = 右腳踩地（往右轉）
//       一下踩一次，左右交替踩大致直走並加速；重複同一隻腳就往那邊轉。
//       ↓ / S 煞車，空白鍵 / Shift 漂移，W / ↑ / F 氮氣加速。方向鍵與 A/D 不再轉向。
// 觸控：左下「左腳」、右下「右腳」，另有「煞車」「漂移」「氮氣」。
function isTypingTarget(el) {
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true;
}

export class Controls {
  constructor(touchRoot) {
    this.keys = new Set();
    this.touch = { leftFoot: false, rightFoot: false, brake: false, drift: false, nitro: false };
    this.touchRoot = touchRoot;
    this.enabled = true;
    this.onAnyKey = null;
    window.addEventListener('keydown', (e) => {
      // 聊天輸入框打字時不記錄按鍵，避免打字觸發踩腳、煞車或漂移
      if (isTypingTarget(e.target) || isTypingTarget(document.activeElement)) return;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
      this.keys.add(e.code);
      if (this.onAnyKey) this.onAnyKey(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    // 開始在輸入框打字時清掉已按下的遊戲按鍵
    window.addEventListener('focusin', (e) => { if (isTypingTarget(e.target)) this.keys.clear(); });
    window.addEventListener('blur', () => {
      this.keys.clear();
      for (const k in this.touch) this.touch[k] = false;
      if (this.touchPointers) for (const k in this.touchPointers) this.touchPointers[k].clear();
      if (this.touchRoot) this.touchRoot.querySelectorAll('.tbtn.active').forEach((el) => el.classList.remove('active'));
    });
    if (touchRoot) this.bindTouch(touchRoot);
  }

  bindTouch(root) {
    // 手機橫向會在左右兩側各放一組「煞車／漂移」，直向則用 CSS 隱藏這組複製按鈕。
    this.ensureLandscapeDuplicates(root);
    // 同一個動作可能同時被多個按鈕／手指按住：只要還有任何一個指標按著，該動作就維持 true。
    this.touchPointers = { leftFoot: new Set(), rightFoot: new Set(), brake: new Set(), drift: new Set(), nitro: new Set() };
    const heldOn = new Map();
    const bind = (el, name) => {
      if (!this.touchPointers[name]) this.touchPointers[name] = new Set();
      heldOn.set(el, new Set());
      const on = (e) => {
        e.preventDefault();
        heldOn.get(el).add(e.pointerId);
        this.touchPointers[name].add(e.pointerId);
        this.touch[name] = true;
        el.classList.add('active');
        try { el.setPointerCapture(e.pointerId); } catch {}
      };
      const off = (e) => {
        e.preventDefault();
        heldOn.get(el).delete(e.pointerId);
        this.touchPointers[name].delete(e.pointerId);
        if (heldOn.get(el).size === 0) el.classList.remove('active');
        this.touch[name] = this.touchPointers[name].size > 0;
      };
      el.addEventListener('pointerdown', on);
      el.addEventListener('pointerup', off);
      el.addEventListener('pointercancel', off);
      el.addEventListener('lostpointercapture', off);
      el.addEventListener('pointerleave', off);
      // 遊戲觸控鍵改由 Pointer Events 處理，攔截 touchend/touchmove 避免 Safari 與 Chrome 連點雙擊縮放或捏合放大
      el.addEventListener('touchmove', (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
      el.addEventListener('touchend', (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
      el.addEventListener('contextmenu', (e) => e.preventDefault());
    };
    root.querySelectorAll('[data-touch]').forEach((el) => bind(el, el.dataset.touch));
  }

  ensureLandscapeDuplicates(root) {
    if (root.querySelector('.touch-land-dup')) return;
    for (const name of ['brake', 'drift']) {
      const src = root.querySelector(`.tbtn[data-touch="${name}"]:not(.touch-land-dup)`);
      if (!src) continue;
      const clone = src.cloneNode(true);
      clone.classList.add('touch-land-dup', `${name}Dup`);
      clone.removeAttribute('id');
      clone.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
      root.appendChild(clone);
    }
  }

  getInput() {
    if (!this.enabled) return emptyInput();
    if (isTypingTarget(document.activeElement)) return emptyInput();
    const k = this.keys, t = this.touch;
    const inp = emptyInput();
    inp.leftFoot = (k.has('KeyQ') || k.has('KeyZ') || t.leftFoot) ? 1 : 0;
    inp.rightFoot = (k.has('KeyE') || k.has('KeyX') || k.has('KeyC') || t.rightFoot) ? 1 : 0;
    inp.brake = (k.has('ArrowDown') || k.has('KeyS') || t.brake) ? 1 : 0;
    inp.drift = (k.has('Space') || k.has('ShiftLeft') || k.has('ShiftRight') || t.drift) ? 1 : 0;
    inp.nitro = (k.has('KeyW') || k.has('ArrowUp') || k.has('KeyF') || t.nitro) ? 1 : 0;
    return inp;
  }
}
