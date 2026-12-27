import { defineConfig } from 'vite';
import { execSync } from 'node:child_process';

// 版本號：建置時注入，格式為 v0.1.<提交數>，例如 v0.1.59。
// 提交數是目前分支的提交總數，每次新提交都會加一，所以每次發布都會變。
// 需要完整的 git 歷史；GitHub Pages 的 checkout 已設定 fetch-depth: 0。
// 若沒有 git、歷史是淺層複製、或算不出提交數，改顯示 git 短雜湊，建置不會失敗。
function git(cmd) {
  return execSync(cmd, { stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8' }).trim();
}
function resolveAppVersion() {
  try {
    const shallow = git('git rev-parse --is-shallow-repository');
    const count = Number(git('git rev-list --count HEAD'));
    if (shallow === 'false' && Number.isInteger(count) && count > 0) return `v0.1.${count}`;
  } catch { /* 沒有 git 時走備援 */ }
  try {
    const hash = git('git rev-parse --short=7 HEAD');
    if (hash) return hash;
  } catch { /* 沒有 git 時走備援 */ }
  const sha = (process.env.GITHUB_SHA || '').slice(0, 7);
  return sha || 'build';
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
