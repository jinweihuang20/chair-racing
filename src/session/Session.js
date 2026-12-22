// Session 介面：遊戲主迴圈只透過這個介面取得模擬狀態與送出本地輸入。
// 之後要做多人連線時，只要實作同樣介面的 NetworkSession（把輸入送到伺服器、
// 接收權威狀態並做插值/預測），渲染層與 UI 不需要修改。
//
// interface Session {
//   readonly world: RaceWorld          // 目前的模擬世界（本地或由網路狀態同步）
//   start(): void
//   submitLocalInput(input): void      // 每幀提交本地玩家輸入（可序列化）
//   update(frameDt): void              // 推進模擬（內部以固定步長）
//   getAlpha(): number                 // 內插係數 0..1，渲染層用於平滑
//   drainEvents(): Array               // 取出模擬事件
//   dispose(): void
// }

export const SESSION_INTERFACE_METHODS = ['start', 'submitLocalInput', 'update', 'getAlpha', 'drainEvents', 'dispose'];
