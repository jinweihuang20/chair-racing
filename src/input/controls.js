import { emptyInput } from '../sim/inputs.js';

// 鍵盤：Q / Z = 左腳踩地，E / X / C = 右腳踩地（一下踩一次，左右交替）
//       ←→ / A D 轉向，↓ / S 煞車，空白鍵 / Shift 漂移
// 觸控：左下 ◀ ▶ 轉向，右下「左腳」「右腳」交替點擊踩地，「煞車」「漂移」
export class Controls {
  constructor(touchRoot) {
    this.keys = new Set();
    this.touch = { left: false, right: false, leftFoot: false, rightFoot: false, brake: false, drift: false };
    this.touchRoot = touchRoot;
    this.enabled = true;
    this.onAnyKey = null;
    window.addEventListener('keydown', (e) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
      this.keys.add(e.code);
      if (this.onAnyKey) this.onAnyKey(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => { this.keys.clear(); for (const k in this.touch) this.touch[k] = false; });
    if (touchRoot) this.bindTouch(touchRoot);
  }

  bindTouch(root) {
    const bind = (el, name) => {
      const on = (e) => { e.preventDefault(); this.touch[name] = true; el.classList.add('active'); try { el.setPointerCapture(e.pointerId); } catch {} };
      const off = (e) => { e.preventDefault(); this.touch[name] = false; el.classList.remove('active'); };
      el.addEventListener('pointerdown', on);
      el.addEventListener('pointerup', off);
      el.addEventListener('pointercancel', off);
      el.addEventListener('pointerleave', off);
      el.addEventListener('contextmenu', (e) => e.preventDefault());
    };
    root.querySelectorAll('[data-touch]').forEach((el) => bind(el, el.dataset.touch));
  }

  getInput() {
    if (!this.enabled) return emptyInput();
    const k = this.keys, t = this.touch;
    const inp = emptyInput();
    const left = k.has('ArrowLeft') || k.has('KeyA') || t.left;
    const right = k.has('ArrowRight') || k.has('KeyD') || t.right;
    inp.steer = (right ? 1 : 0) - (left ? 1 : 0);
    inp.leftFoot = (k.has('KeyQ') || k.has('KeyZ') || t.leftFoot) ? 1 : 0;
    inp.rightFoot = (k.has('KeyE') || k.has('KeyX') || k.has('KeyC') || t.rightFoot) ? 1 : 0;
    inp.brake = (k.has('ArrowDown') || k.has('KeyS') || t.brake) ? 1 : 0;
    inp.drift = (k.has('Space') || k.has('ShiftLeft') || k.has('ShiftRight') || t.drift) ? 1 : 0;
    return inp;
  }
}
