// 進入點：在 App 內建瀏覽器（LINE、Threads、Instagram 等）中開啟時，先顯示「請用預設瀏覽器開啟」的提示，
// 不載入遊戲；一般瀏覽器照常載入遊戲。
import { detectInAppBrowser, showInAppBrowserGate } from './ui/inAppBrowser.js';

const inApp = detectInAppBrowser();
if (inApp) {
  document.getElementById('bootShell')?.remove();
  showInAppBrowserGate(inApp);
} else {
  import('./main.js');
}
