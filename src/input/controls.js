import '../ui/touchLandscape.css';
import { emptyInput } from '../sim/inputs.js';

// 鍵盤：A = 左腳踩地（往左轉），D = 右腳踩地（往右轉）
//       一下踩一次，左右交替踩大致直走並加速；重複同一隻腳就往那邊轉。
//       ↓ / S 倒車（前進中先煞車，停下後慢慢倒退；倒退中可用左右腳轉向），空白鍵 / Shift 漂移，W / ↑ / F 氮氣加速。左右方向鍵不再轉向。
// 觸控：左下「左腳」、右下「右腳」，另有「煞車」「漂移」「氮氣」「倒車」「復位」。
//       R 手動復位（回到賽道中線朝正前方，帶 1.2 秒懲罰）。
function isTypingTarget(el) {
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true;
}

export class Controls {
  constructor(touchRoot) {
    this.keys = new Set();
    this.touch = { leftFoot: false, rightFoot: false, brake: false, drift: false, nitro: false, reverse: false, reset: false };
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
    window.addEventListener('chair-racing:clear-input', () => this.keys.clear());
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
    this.touchPointers = { leftFoot: new Set(), rightFoot: new Set(), brake: new Set(), drift: new Set(), nitro: new Set(), reverse: new Set(), reset: new Set() };
    const heldOn = new Map();      // el -> Set<pointerId>
    const ptrOwner = new Map();    // pointerId -> { el, name }

    const releasePointerId = (pid) => {
      const own = ptrOwner.get(pid);
      if (!own) return;
      ptrOwner.delete(pid);
      const { el, name } = own;
      const set = heldOn.get(el);
      if (set) {
        set.delete(pid);
        if (set.size === 0) el.classList.remove('active');
      }
      if (this.touchPointers[name]) {
        this.touchPointers[name].delete(pid);
        this.touch[name] = this.touchPointers[name].size > 0;
      }
    };

    const releaseAllTouch = () => {
      ptrOwner.clear();
      for (const [el, set] of heldOn.entries()) {
        set.clear();
        el.classList.remove('active');
      }
      for (const k of Object.keys(this.touchPointers)) {
        this.touchPointers[k].clear();
        this.touch[k] = false;
      }
    };

    // 全域監聽放開／取消，就算手指滑出按鈕外或系統中斷也不會卡鍵
    window.addEventListener('pointerup', (e) => releasePointerId(e.pointerId), { capture: true });
    window.addEventListener('pointercancel', (e) => releasePointerId(e.pointerId), { capture: true });
    // 保底：螢幕上已無任何手指時強制釋放所有觸控鍵（根除 iOS Safari 偶發漏送 pointerup）
    const onTouchEmpty = (e) => {
      if (e.touches && e.touches.length === 0 && ptrOwner.size > 0) releaseAllTouch();
    };
    window.addEventListener('touchend', onTouchEmpty, { capture: true, passive: true });
    window.addEventListener('touchcancel', onTouchEmpty, { capture: true, passive: true });

    const bind = (el, name) => {
      if (!this.touchPointers[name]) this.touchPointers[name] = new Set();
      heldOn.set(el, new Set());
      const on = (e) => {
        if (e.cancelable) e.preventDefault();
        releasePointerId(e.pointerId);
        ptrOwner.set(e.pointerId, { el, name });
        heldOn.get(el).add(e.pointerId);
        this.touchPointers[name].add(e.pointerId);
        this.touch[name] = true;
        el.classList.add('active');
        // 僅滑鼠使用 setPointerCapture；觸控改由全域 pointerup/pointercancel 回收，避開 iOS Safari 多指卡鍵 bug
        if (e.pointerType === 'mouse') {
          try { el.setPointerCapture(e.pointerId); } catch {}
        }
      };
      const off = (e) => {
        if (e.cancelable) e.preventDefault();
        releasePointerId(e.pointerId);
      };
      el.addEventListener('pointerdown', on);
      el.addEventListener('pointerup', off);
      el.addEventListener('pointercancel', off);
      el.addEventListener('lostpointercapture', off);
      // 遊戲觸控鍵改由 Pointer Events 處理，攔截 touchmove 避免捏合放大
      el.addEventListener('touchmove', (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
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
    inp.leftFoot = (k.has('KeyA') || t.leftFoot) ? 1 : 0;
    inp.rightFoot = (k.has('KeyD') || t.rightFoot) ? 1 : 0;
    inp.brake = t.brake ? 1 : 0;
    inp.drift = (k.has('Space') || k.has('ShiftLeft') || k.has('ShiftRight') || t.drift) ? 1 : 0;
    inp.nitro = (k.has('KeyW') || k.has('ArrowUp') || k.has('KeyF') || t.nitro) ? 1 : 0;
    inp.reverse = (k.has('ArrowDown') || k.has('KeyS') || t.reverse) ? 1 : 0;
    inp.reset = (k.has('KeyR') || t.reset) ? 1 : 0;
    return inp;
  }
}
