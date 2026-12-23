# 椅子賽車 多人連線伺服器

這是「椅子賽車」的權威多人連線伺服器，使用 Node.js + `ws`（WebSocket），並直接共用前端的 `src/sim/` 模擬核心（固定步長 1/60 秒、雙腳踩地物理、賽道與遊戲 ID 驗證完全一致）。

## 需求
- Node.js 18 以上（建議 Node 20 / 22 / 24）
- npm

## 本機啟動

```bash
cd server
npm install
npm start
```

預設監聽：
- HTTP 健康檢查：`http://0.0.0.0:8787/health`
- 公開房間列表：`http://0.0.0.0:8787/rooms`
- WebSocket 端點：`ws://0.0.0.0:8787/ws`

可用環境變數覆寫：
- `PORT`：預設 `8787`
- `HOST`：預設 `0.0.0.0`
- `CORS_ORIGINS`：逗號分隔的允許來源，預設已包含 `https://jinweihuang20.github.io`、`https://chair-racing.gwtech.org` 與本機 `localhost`

## 透過 Cloudflare Tunnel 掛載到 https://chair-racing.gwtech.org/

請在你的正式主機（跑現有 Cloudflare Tunnel 的那一台）完成以下步驟：

1. 取得程式碼並安裝伺服器套件：
   ```bash
   git clone https://github.com/jinweihuang20/chair-racing.git
   cd chair-racing/server
   npm install --omit=dev
   ```
2. 啟動伺服器（建議用 PM2、Windows Service / NSSM 或 systemd 常駐並開機自動啟動）：
   - 範例（PM2）：
     ```bash
     npm install -g pm2
     pm2 start index.js --name chair-racing-mp
     pm2 save
     ```
3. 在 Cloudflare Tunnel 設定（`config.yml` 或 Cloudflare Zero Trust Dashboard 的 Public Hostname）新增一筆規則（**不要改動 `game-status.gwtech.org`**）：
   ```yaml
   ingress:
     - hostname: chair-racing.gwtech.org
       service: http://127.0.0.1:8787
     # 保留你原本的 game-status.gwtech.org 設定...
   ```
   Cloudflare Tunnel 原生支援 WebSocket（`wss://chair-racing.gwtech.org/ws`），不需要另外開路由器連接埠。
4. 驗證：
   - 打開 `https://chair-racing.gwtech.org/health`，應該回傳 `{"ok":true,"service":"chair-racing-mp",...}`。
   - 前端 `https://jinweihuang20.github.io/chair-racing/` 預設即連線到 `https://chair-racing.gwtech.org`。

## 本機開發測試

開發時可以在前端網址加上 `?server=http://localhost:8787`，或在「多人連線大廳」右下角點「伺服器設定」切換位址。
