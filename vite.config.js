import { defineConfig } from 'vite';
import { execSync } from 'node:child_process';

// 版本號：建置時注入 git 短雜湊與提交日期（台灣時間），每次發布新版本都會改變。
// 若建置環境沒有 git 或找不到提交，改用建置時間，確保建置不會失敗。
function git(cmd) {
  return execSync(cmd, { stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8' }).trim();
}
function formatTaipei(date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}
function resolveAppVersion() {
  try {
    const hash = git('git rev-parse --short=7 HEAD');
    const ts = Number(git('git log -1 --format=%ct')) * 1000;
    if (hash && Number.isFinite(ts) && ts > 0) return `${hash} · ${formatTaipei(new Date(ts))}`;
  } catch { /* 沒有 git 時走備援 */ }
  const sha = (process.env.GITHUB_SHA || '').slice(0, 7);
  return `${sha || 'build'} · 建置 ${formatTaipei(new Date())}`;
}

// 相對路徑 base：同一個 build 可以放在 https://<user>.github.io/chair-racing/ 這類專案頁，
// 也可以放在網域根目錄或本機。
// 使用穩定的 THREE.WebGLRenderer（three@0.170 的 WebGPURenderer／PostProcessing 在手機與 WebGL2 後端有嚴重卡頓與亮度跳動問題）。
export default defineConfig({
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(resolveAppVersion()),
  },
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 1200,
  },
});
