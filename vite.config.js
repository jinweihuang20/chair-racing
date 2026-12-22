import { defineConfig } from 'vite';

// 相對路徑 base：同一個 build 可以放在 https://<user>.github.io/chair-racing/ 這類專案頁，
// 也可以放在網域根目錄或本機。
export default defineConfig({
  base: './',
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 1200,
  },
});
