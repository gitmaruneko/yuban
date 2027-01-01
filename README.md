# YuBan 育伴

Helping parents find trustworthy knowledge and practical tools for raising children.

[![GitHub Pages 部署狀態](https://github.com/gitmaruneko/yuban/actions/workflows/deploy-pages.yml/badge.svg?branch=main)](https://github.com/gitmaruneko/yuban/actions/workflows/deploy-pages.yml)

[前往 YuBan 正式網站](https://yubanstudio.com/)

## 專案快照

資料統計（2026-09-09）：**101** 筆資源、**96** 筆人工核實資源、**46** 個主題分類。

- 資源資料經欄位、分類與重複網址驗證後才會納入網站索引。
- [開發歷程](docs/HISTORY.md) 記錄重要功能、資源與工作流程的演進。
- 部署 badge 顯示 `main` 最新 GitHub Actions 部署流程的結果；正式網站可直接由上方連結開啟。

---

## 部署

本專案已設定 GitHub Actions 來自動部署 GitHub Pages。

Pull Request 合併到 `main` 後，工作流程會再次執行完整檢查，將 `website` 資料夾上傳為網站產物，並部署至 GitHub Pages。

目前部署網址：

https://yubanstudio.com/

---

## 開發流程

### 測試

最方便的方式是在 VS Code 按 `Ctrl+Shift+B`，選擇或執行預設的 `Run All Tests` 工作。也可以開啟命令面板（`Ctrl+Shift+P`），執行 `Tasks: Run Task`，再選擇 `Run All Tests`。

在專案根目錄執行全部測試：

```bash
python -m unittest discover -s tests -v
node --test tests/search-utils.test.mjs tests/recommendations.test.mjs
python tools/validate_resources.py
```

測試涵蓋資源資料驗證，以及首頁搜尋與篩選的核心規則。對 `main` 建立 Pull Request 及 GitHub Pages 部署前，都會自動執行相同檢查。

### 新增育兒資源

將新資源依照 `docs/resource-template.csv` 的欄位格式填入 Excel 工作簿，放在 `docs/` 後，在專案根目錄執行：

```bash
python tools/import_resources.py --input docs/你的新資源.xlsx
python tools/validate_resources.py
```

匯入成功後，來源 Excel 會歸檔至 `docs/imported-resources/`，完整累積資料會產生在 `docs/resource_total.xlsx`。相同網址或 ID 的資源會自動跳過，不會重複加入；若省略 `--input`，則會以 `docs/resource_total.xlsx` 作為輸入。

資源模板另外提供年齡群組、地區、資源類型、使用對象、來源地區與語言欄位。地區可填入全國、縣市或鄉鎮名稱；多個值請以逗號分隔。既有索引資料會由網站以相容預設值載入，之後可逐筆補齊分類。

### 本地開發

1. 進入專案根目錄：
   ```bash
   cd yuban
   ```
2. 開啟本地靜態預覽
   - 直接用瀏覽器打開 `website/index.html`。
   - 或使用簡單的本地靜態伺服器，例如：
     ```bash
     npx serve website
     ```

### 推送與部署

1. 從最新的 `main` 建立短期分支：
   ```bash
   git switch main
   git pull
   git switch -c feature/主題
   ```
   修正問題時使用 `fix/主題`。
2. 將變更加入 git 並建立提交：
   ```bash
   git add .
   git commit -m "feat: ..."
   ```
3. 推送短期分支：
   ```bash
   git push -u origin feature/主題
   ```
4. 需要遠端預覽時，到 [yuban-preview Actions](https://github.com/gitmaruneko/yuban-preview/actions/workflows/deploy-preview.yml) 手動執行 `Deploy preview`，在 `source_ref` 輸入完整分支名稱。完成後開啟 https://gitmaruneko.github.io/yuban-preview/ 檢查結果。
5. 從短期分支建立 targeting `main` 的 Pull Request，等待 `PR checks / test` 通過後合併。
6. 合併後刪除短期分支。

Pull Request 合併後，GitHub Actions 會在 `main` 再次執行完整檢查，成功才將 `website` 資料夾部署至正式 GitHub Pages。不要直接推送 `main`。

---

### AI 開發

This project uses Matt Pocock Skills for AI-assisted development.

To update skills:

```bash
npx skills@latest update
```

## 資源直連與「有幫助」

列表、卡片的標題在新分頁開啟原始網站。「查看詳情」留在育伴。按 👍 有幫助 可投票，再按一次可取消。票數只表示匿名回饋，不代表人數，不參與搜尋或推薦排序。

### 資料與權限

GitHub Pages 仍只發布 `website/`。推薦和問題回報共用 Apps Script 與受限制的 Google Sheet，分頁收件。詳見[後端先行的部署步驟](website/README.md#問題回報上線順序)。匿名投票完全獨立，無須調整 Google 權限。詳見[架構決策](docs/adr/0003-resource-feedback.md)。

- [Worker](feedback/worker.mjs) 打包時從公開 JSON 取得允許的資源 ID。瀏覽器用 localStorage 保存隨機 UUID v4，依 Worker 網址區分。請求不傳送 Cookie、來源頁路徑、姓名、Email 或孩子資料。請勿記錄請求本文。
- [D1 表 helpful](feedback/schema.sql) 每筆有效票只存 `resource_id` 和 `voter`（UUID 的 SHA-256 雜湊），兩欄合成主鍵。同一識別碼的投票可以關聯，無自動到期，取消即刪除。清除瀏覽資料、換裝置或無痕模式可能再次計票，也可能無法撤回舊票。禁止儲存時回饋無法使用。
- JSON POST `/counts` 傳入 `{browser, ids}`（每批 1–100 個不重複 ID），`/vote` 傳入 `{browser, id, voted}`（布林目標值）。兩者回傳 `[{id, total, voted}]`。寫入與讀回在同一交易內完成。重新整理、切換檢視、回到分頁時查詢最新結果。逾時或錯誤顯示「重新查詢」，未知票數留空。
- 每分鐘每識別碼限 120 次查詢、20 次寫入。另以 Cloudflare 提供的連線 IP 雜湊作每分鐘 300 次的限流鍵，不寫入 D1。超限回傳 429。[限流器](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) 在各節點分別近似計數，共用網路可能受影響。Origin 檢查無法阻止偽造用戶端，GitHub Pages 同一網域的不同路徑也共用來源。請將測試與正式資料庫分開。

### 成本

小規模可從免費方案開始。[Workers](https://developers.cloudflare.com/workers/platform/pricing/) 每日 10 萬次請求，[D1](https://developers.cloudflare.com/d1/platform/pricing/) 每日讀取 500 萬列、寫入 10 萬列，總儲存 5 GB。預檢也會增加請求量，批次統計會讀取符合條件的票列，一次查詢可能耗用多列。請監看帳戶使用量，超出免費額度可能暫停服務。升級前確認官方最新費率。

### 本機測試

使用 Node.js 24、Chrome、可由 Node 載入的 Playwright 與 Wrangler 4。可在專案外的工具目錄安裝 Playwright 並把 NODE_PATH 指向其 node_modules。先執行 [TESTING.md](TESTING.md) 的完整自動檢查，再從專案根目錄分別開啟三個終端機。

1. 啟動網站 `python -m http.server 8765 --bind 127.0.0.1 --directory website`。
2. 在第二個終端機執行以下指令，僅使用本機 D1。

   ```sh
   cd feedback
   npx wrangler@4 d1 execute DB --config wrangler.example.toml --local --file schema.sql
   npx wrangler@4 dev --config wrangler.example.toml --local --port 8787
   ```

3. 執行 `node --test tests/helpful.browser.cjs tests/submission.browser.cjs`。測試只在瀏覽器攔截模組設定，接到本機 Worker，驗證並行重送、取消、限流、重新整理、鍵盤、外連、故障及下載。手動測試可暫將 [helpful.mjs](website/helpful.mjs) 的 endpoint 設為 `http://127.0.0.1:8787`，開啟 `http://127.0.0.1:8765/`。不要提交本機網址。

### 雲端 staging 驗證

測試 Worker 與 D1 均名為 `yuban-helpful-staging`。本機專用設定為 `feedback/wrangler.staging.toml`，已排除於 Git。換機時由範例複製，填入 staging 的 Worker 名稱、database_name 與 database_id，保留 `http://127.0.0.1:8765` 來源，並在 [vars] 區段設定 `PREVIEW_ORIGIN = "https://gitmaruneko.github.io"`，限流 namespace_id 依 READS、WRITES、NETWORK 順序為 82063711、82063712、82063713。頂層設定 `workers_dev = true`、`preview_urls = false`，另加 `[observability]` 區段設定 `enabled = false`。不得共用正式 D1 或限流器。

1. 依本機測試步驟啟動靜態伺服器。略過本機 Wrangler，從根目錄在 PowerShell 執行下列指令，將帳戶子網域替換為實際值。測試使用隨機 UUID 寫入並取消測試票，會觸發限流。首次發布若預檢回 404，請先確認網址、部署狀態和來源，再重測。

   ```powershell
   $env:YUBAN_STAGING_API = "https://yuban-helpful-staging.<帳戶子網域>.workers.dev"
   node --test tests/helpful.browser.cjs
   Remove-Item Env:YUBAN_STAGING_API
   ```

2. Playwright 只在測試瀏覽器替換 API 網址。[共用預覽站](https://gitmaruneko.github.io/yuban-preview/) 依來源與 /yuban-preview/ 路徑選用 staging API。正式站僅在 `https://yubanstudio.com/` 下選用 productionApi。正式 Worker 僅允許轉址後的自訂網域，預覽 Worker 只允許本機與 GitHub Pages 來源。測試涵蓋 CORS、批次、並行重送、限流、桌機和手機操作，以及攔截請求模擬的 503 和斷線。
3. 在 `feedback/` 執行 `npx wrangler@4 d1 execute yuban-helpful-staging --config wrangler.staging.toml --remote --command "SELECT COUNT(*) AS votes FROM helpful"` 核對前後總數。到 Cloudflare 儀表板核對用量，統計可能延遲。測試環境仍是公開 URL，CORS 只限制瀏覽器。停止測試時可在該 Worker 的 Domains & Routes 停用 workers.dev，保留 D1。
4. 更新 staging 時，先以 `npx wrangler@4 whoami` 確認帳戶，核對設定與綁定後從 `feedback/` 執行 `npx wrangler@4 deploy --config wrangler.staging.toml --name yuban-helpful-staging`。不要把 OAuth 憑證或 API Token 放進網頁、設定檔或測試輸出。

### 正式投票服務

正式 Worker 和 D1 均為 `yuban-helpful`，限流 namespace_id 依序為 7101、7102、7103。正式設定檔 `feedback/wrangler.toml` 會被 Wrangler 自動讀取，測試請明確指定測試設定檔。以下為首次建立流程，既有服務更新請沿用原 D1。

1. 準備 Cloudflare 帳戶，在 `feedback/` 下執行 `npx wrangler@4 login`，再執行 `npx wrangler@4 d1 create yuban-helpful`。將 [wrangler.example.toml](feedback/wrangler.example.toml) 複製為已忽略的 `wrangler.toml`。填入新 database_id，確認 DB 綁定、Worker 名稱與三個未和其他服務共用的限流 namespace_id。SITE_ORIGIN 填前端來源，即 `https://yubanstudio.com`，不含路徑及結尾斜線。
2. 核對目標資料庫後執行 `npx wrangler@4 d1 execute DB --remote --file schema.sql`，再執行 `npx wrangler@4 deploy`。此步會發布 Worker。管理憑證只留在部署環境。
3. 將 Worker 的 HTTPS 網址（無結尾斜線）填入 `website/helpful.mjs` 的 productionApi。留空時顯示「暫停使用」且不送出請求。先在預覽環境確認，再按原流程發布 Pages。之後公開資源 ID 有增刪時須同步重新部署 Worker，否則含未知 ID 的整批查詢會失敗。移除資源不會自動刪除歷史票，請勿重用 ID。

### 回滾

- 正式發布前記下 Pages 提交、Worker 版本與 D1 備份位置。首次上線沒有前一個 Worker 版本時，先把前端 productionApi 還原為空字串並重新發布 Pages，必要時停用該 Worker 的公開路由。確認資源連結仍可用且不再送出投票請求。
- 後續更新可在 Cloudflare 的該 Worker → Deployments 選擇已驗證版本回滾，先確認版本綁定仍指向正確的環境。重新驗證 CORS 與計票。Worker 回滾不會還原 D1 資料。遇到資料損壞時先暫停寫入、保留現況，再評估 D1 Time Travel 的還原點與可能遺失的票數。不要直接刪表或清空資料庫。

## 私人問題回報管理

管理者選「待修正」後，可明確呼叫 `$yuban-fix-reports 處理所有待修正的問題並部署`。先依[啟用手冊](docs/report-admin.md)更新下拉選單並設定私人存取。
