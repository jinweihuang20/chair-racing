// 主選單示範賽影片：在原本 3D 人物展示的位置播放預先錄好的示範賽片段。
// 只在主選單大廳顯示；影片載入失敗或無法播放時，退回原本的人物展示。
const BASE = import.meta.env.BASE_URL || './';

export class MenuDemoVideo {
  constructor({ lobbyView, onVisibility }) {
    this.onVisibility = onVisibility;
    this.failed = false;
    this.wantShow = false;
    this.loaded = false;
    const wrap = document.createElement('div');
    wrap.id = 'menuDemoVideo';
    wrap.setAttribute('aria-hidden', 'true');
    const v = document.createElement('video');
    v.muted = true;
    v.defaultMuted = true;
    v.loop = true;
    v.playsInline = true;
    v.setAttribute('muted', '');
    v.setAttribute('playsinline', '');
    v.setAttribute('webkit-playsinline', '');
    v.preload = 'none';
    v.disablePictureInPicture = true;
    v.poster = BASE + 'video/attract-poster.webp';
    v.tabIndex = -1;
    wrap.append(v);
    lobbyView.prepend(wrap);
    this.wrap = wrap;
    this.video = v;
    const fail = () => this.fail();
    v.addEventListener('error', fail);
    v.addEventListener('canplay', () => this.reveal());
    v.addEventListener('playing', () => this.reveal());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) v.pause();
      else if (this.wantShow && !this.failed) this.play();
    });
  }

  get showing() { return this.wrap.classList.contains('is-visible'); }

  play() {
    const p = this.video.play();
    if (p && p.catch) p.catch((e) => {
      // 自動播放被擋（例如省電模式）：保留 poster 畫面；真正的載入錯誤才退回人物展示
      if (e && e.name === 'NotSupportedError') this.fail();
    });
  }

  reveal() {
    if (!this.wantShow || this.failed) return;
    if (this.showing) return;
    this.wrap.classList.add('is-visible');
    this.onVisibility(true);
  }

  fail() {
    this.failed = true;
    this.wrap.classList.remove('is-visible');
    this.wrap.classList.add('is-failed');
    this.onVisibility(false);
  }

  // 主選單顯示後呼叫：第一次才設定來源並開始載入
  show() {
    if (this.failed) { this.onVisibility(false); return; }
    this.wantShow = true;
    if (!this.loaded) {
      this.loaded = true;
      this.video.src = BASE + 'video/attract.mp4';
      this.video.load();
    }
    if (this.video.readyState >= 3) this.reveal();
    if (!document.hidden) this.play();
  }

  hide() {
    this.wantShow = false;
    this.video.pause();
    this.wrap.classList.remove('is-visible');
    this.onVisibility(false);
  }
}
