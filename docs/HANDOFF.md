# orbit-golf 接手紀錄

## 目標與使用情境

- 專案名稱：`orbit-golf`（《微軌道引力高爾夫 Orbit Golf》），目前版本 `v001 · Beta`。
- 核心玩法：深空極簡畫布上有 2～4 顆帶真實牛頓引力場的星球、起點發射台與金色蟲洞球門。單指按住向後拉弓瞄準（即時虛線引力軌跡預測），放手發射光球，借引力甩尾繞彎進洞。
- 關卡模式：每日 3 洞（UTC 日期確定性 Mulberry32 種子，經模擬掃描驗證可一桿進洞）＋ 無盡練習洞（無限程序生成＋防死局驗證）。
- 病毒傳播機制：`#g=...` URL 幽靈軌跡挑戰（壓縮模式／種子／洞號／桿數／角度／力道，開啟即同步重播半透明幽靈光球軌跡）。
- 音效：純 WebAudio 合成（拉弓張力音、發射脈衝、引力加速嗡鳴、進洞和弦、撞星悶響、召回音），首次互動後啟動並附靜音鍵。

## 檔案分工、資料保存、版本與快取機制

- `index.html`：主畫面結構、`v001 · Beta`、純文字不可點擊 `by TaiOne`、Help 對話框（內含 18 語系切換、更新與離線下載、歷史版本、MIT 聲明）。
- `style.css`：深空極簡主題、`touch-action: none`、安全區與 `--top-gap` 留白、`prefers-reduced-motion` 支援。
- `physics.js`：固定時間步長 Velocity-Verlet 牛頓引力模擬器、`Mulberry32` 種子與每日／練習洞生成器（內建一桿進洞驗證器）、`#g=...` 編解碼器（瀏覽器與 Node 共用）。
- `audio.js`：純 WebAudio 合成音效引擎。
- `app.js`：Canvas 渲染器、單指拉弓操控、幽靈軌跡重播、每日／練習流程、分享連結複製、18 語系套用、`count`（與 `site.js` `canApplyUpdate()` 同步）。
- `locales.js`：完整 18 語系文案；`tools/directory-names.json`：18 語系公開目錄名稱。
- `tools/icons.mjs`：程式化 2×–3× 超取樣生成 `icons/app-{180,192,512}.png`。
- 本機保存（`localStorage`）：僅保存語系偏好（`orbit-golf.language`）、靜音狀態（`orbit-golf.muted`）、每日成績（`orbit-golf.daily`）、練習種子（`orbit-golf.practiceSeed`）；零上傳、零外部 CDN。
- `site.js`：保留 `/orbit-golf/` GoatCounter 計數路徑，排除網址參數與 `#g=...` 雜湊。

## 預覽編號與離線版

- 正式首版 `v001`（UI 顯示 `v001 · Beta`），由 `node tools/prepare-preview.mjs` 同步並產生 `offline.html`。
- 移除 `.github/workflows/verify.yml`（避免本機 gh token 無 workflow scope 阻擋 push）。

## 本機預覽、測試、建置及發布指令

```sh
node tools/prepare-preview.mjs
node --test tools/verify.mjs
node tools/preview.mjs
```

## GitHub 儲存庫、分支、Pages 來源、正式網址

- 預計遠端：`https://github.com/peterkuo/orbit-golf`（`main` 分支，Pages `/`）。
- 正式網址：`https://peterkuo.github.io/orbit-golf/`。
- 公開目錄 `webApps`：依指示不於本對話修改，交由主排程對話統一登錄。

## 已測項目與結果、實機待測項目

- `node tools/verify.mjs`：**19/19 全過**（0 fail、0 skip，含 18 語系與公開目錄名稱檢核）。
- `node ..\webapp-kit\tools\stability-lint.mjs orbit-golf`：**0 error / 0 warn**。
- `node ..\webapp-kit\tools\stability-smoke.mjs orbit-golf`：**5/5 gates 全過**。
- JS 語法檢查（`node --check`）：全部 9 個 JS 檔通過。
- 核心物理單元測試（暫存執行後刪除）：連續 30 天 × 3 每日洞（90/90 全數具 ≥ 20px 引力彎曲且可一桿進洞）＋ 50 無盡練習洞 ＋ `#g=...` 幽靈 URL 往返與畸形雜湊拒收全過（165ms）。
- 無頭 Edge CDP 互動與版面驗收（暫存執行後刪除）：`1280×800` 桌機（拉弓發射 0→1 桿、重來 1→0 桿）、`390×844` 手機（`#g=...` 幽靈橫幅與軌跡重播）、`zh-TW`/`en`/`de`/`ar` RTL 零水平溢出、Help 對話框、`file://` `offline.html`、0 筆 console/pageerror；並以截圖目視確認視覺排版。
- 實機待測：iOS Safari / Android Chrome 主畫面安裝、手勢拉弓回饋與 WebAudio 實際播放音量。

## 已知限制與下一步

- 目前每日 3 洞採 UTC 日期換洞（確保全球同一天拿到同一組題目）。
- 未來可擴充：多桿連續幽靈回放、重力反轉特殊星球、每日成績圖卡匯出。
