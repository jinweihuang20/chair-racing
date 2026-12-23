import { defineConfig } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// 相對路徑 base：同一個 build 可以放在 https://<user>.github.io/chair-racing/ 這類專案頁，
// 也可以放在網域根目錄或本機。
// 將 'three' 導向 three/webgpu，讓整個專案與 JSM loader 共用同一份 Three.js（WebGPU + 自動退回 WebGL2）。
export default defineConfig({
  base: './',
  resolve: {
    alias: [
      { find: /^three$/, replacement: path.resolve(__dirname, 'node_modules/three/build/three.webgpu.js') },
    ],
  },
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 2200,
  },
});
