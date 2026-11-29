# ⚔️ PIXEL DUNGEON ─ 肉鴿卡牌

桌面型像素風肉鴿卡牌遊戲：在 4×4 棋盤上排數字卡與機制卡、組出最大傷害，
在**行動值**耗盡前擊倒怪物；走地圖、選路線、融合卡牌，挑戰無盡輪次。

> 🔵 藍色＝傷害　🔴 紅色＝強化周圍　⚪ 白色＝道具（每回合限 1 個）
> 🧙 行動值（AP）：怪物每回合攻擊會扣它；歸零後仍可打完該回合（不屈，每場限 1 次），
> 但那一擊打不死怪物就會失敗。每場勝利後會恢復行動值。

## 🎮 玩遊戲

| 方式 | 說明 |
|---|---|
| **網頁版（推薦給測試）** | 本倉庫開啟 GitHub Pages 後直接玩：`https://<帳號>.github.io/<倉庫名>/` |
| **Windows 安裝版** | 到 [Releases](../../releases) 下載 `PIXEL DUNGEON_x.x.x_x64-setup.exe` 安裝 |
| **本地網頁版** | clone 後在專案根目錄跑 `npx serve`（或 `python -m http.server`），開 `http://localhost:3000`（8000） |

## 🐛 測試回報

歡迎到 [Issues](../../issues) 回報：遇到什麼狀況、當時第幾輪第幾層、
打了什麼怪（第 3 輪起怪物有雙特性）、有截图更好。

## 🛠 開發

```bash
# 跑測試（Node 即可，無需瀏覽器；593 項）
node test/run-tests.js

# 同步遊戲靜態檔到桌面版資料夾（改 js/css 後、打包前要跑）
node desktop/tools/sync-dist.js

# 打包 Windows exe（需 Rust + Node；產出在 desktop/src-tauri/target/release/bundle/nsis/）
cd desktop && npm install && npm run build
```

### 專案結構

```text
index.html            # 網頁版入口（純靜態，無框架）
js/                   # 遊戲邏輯（模組化 script，無打包）
css/style.css         # 像素風樣式
assets/               # 圖示 SVG 與音效 wav
test/run-tests.js     # 整合測試（vm 模擬 DOM）
docs/                 # 設計文件（對局回顧範例等）
desktop/              # Tauri 桌面版（src-tauri 為 Rust 殼）
```

### 平衡速查（改數值都在 `js/config.js`）

- 行動值起始 50；戰後恢復 `10 + 2×擊殺數`，**軟上限＝最大行動值 30%**
- 怪物血量：每輪 ×1.5~3（Boss ×3~5）；**攻擊力線性 +0.8 倍/輪**（±30% 浮動）
- 第 3 輪起怪物帶**雙特性**；不屈（歸零後打完該回合）**每場限 1 次**
- 經濟：normal 7-14／elite 18-28／boss 40-50 金幣，每輪 +8%；
  回收站＝重新進貨（遞增價）＋★+2 直升（70G）＋永久被動（回購漲價）
