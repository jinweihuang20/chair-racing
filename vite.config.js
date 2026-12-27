import { defineConfig } from 'vite';
import { execSync } from 'node:child_process';


// 進入點 boot.js 會動態載入 main.js（App 內建瀏覽器提示頁不載入遊戲）。
// 在 index.html 加上 modulepreload，讓瀏覽器解析 HTML 時就同時下載遊戲主程式與其靜態相依 chunk，
// 不必等 boot chunk 下載並執行後才開始下載。App 內建瀏覽器中這些預載只是多下載，不會執行遊戲。
function preloadDynamicEntries() {
  return {
    name: 'chair-racing-preload-dynamic-entries',
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        const bundle = ctx.bundle;
        if (!bundle) return html;
        const chunks = Object.values(bundle).filter((c) => c.type === 'chunk');
        const boot = chunks.find((c) => c.isEntry);
        if (!boot) return html;
        const byName = new Map(chunks.map((c) => [c.fileName, c]));
        const wanted = new Set();
        const visit = (file) => {
          if (wanted.has(file)) return;
          wanted.add(file);
          const c = byName.get(file);
          if (c) for (const dep of c.imports) visit(dep);
        };
        for (const dep of boot.dynamicImports) visit(dep);
        const tags = [...wanted].filter((file) => file !== boot.fileName).map((file) => ({ tag: 'link', attrs: { rel: 'modulepreload', crossorigin: true, href: './' + file }, injectTo: 'head' }));
        return { html, tags };
      },
    },
  };
}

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
  plugins: [preloadDynamicEntries()],
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 1200,
    rolldownOptions: {
      output: {
        // Three.js 獨立成 vendor chunk：遊戲程式更新時，瀏覽器可沿用已快取的 Three.js
        codeSplitting: {
          groups: [{ name: 'three', test: /node_modules[\\/]three[\\/]/ }],
        },
      },
    },
  },
});
