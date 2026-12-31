# 育伴 MVP 靜態網站

## 本機預覽

請透過靜態伺服器預覽，避免瀏覽器阻擋 JSON 載入：

```bash
python -m http.server 8000 --directory website
```

開啟 http://localhost:8000/。

## 推薦表單與私人 Google Sheet

1. 試算表共用設為「受限制」，只授權管理者。使用「資源推薦」分頁，第一列 A 到 J 依序為「投稿 ID、提交時間、資源名稱、原始網址、比對用網址、推薦原因、審核狀態、重複對應、審核備註、上架日期」。維持欄位順序，排序時一起移動整列。
2. 管理者由試算表的「擴充功能」開啟 Apps Script，將 [recommendations.gs](../tools/recommendations.gs) 完整貼入 Code.gs 並儲存。使用 V8，在「服務」按加號，加入 [Google Sheets API v4](https://developers.google.com/apps-script/advanced/sheets)，識別碼用 `Sheets`。使用自訂 Cloud 專案時也須在該專案啟用 Sheets API。
3. 在 Apps Script「專案設定」新增指令碼屬性 `SPREADSHEET_ID`，值用試算表網址中 `/d/` 與 `/edit` 之間的字串。不要將試算表 ID、帳號憑證或權杖寫入網站。
4. 依 [Google 網頁應用程式部署指南](https://developers.google.com/apps-script/guides/web) 選「部署 → 新增部署作業 → 網頁應用程式」。以「我」的身分執行，由管理者授權。存取設為允許任何人（含未登入者），這項設定只適用於網頁應用程式。若組織不允許匿名存取，請勿放寬試算表權限。更新程式後須編輯部署並選新版本。
5. 把 `https://script.google.com/macros/s/部署識別碼/exec` 填入 [submit.html](submit.html) 的 `data-endpoint`，勿使用測試用的 `/dev`。留空時不會傳送或顯示成功。GitHub Pages 只部署 website 目錄，Apps Script 需另行部署。
6. 在預覽站以未登入的無痕視窗提交「測試｜育伴收件驗證」，網址用 `https://example.org/?id=7&utm_source=test`。確認畫面顯示收到，且私人表只有一筆該 ID，狀態「待審」、比對用網址為 `https://example.org/?id=7`。若失敗，先查 Apps Script 執行紀錄、部署權限和跨域回應。勿改用 no-cors，瀏覽器必須能讀到回執。

### 審核與上架

- 每次獨立推薦會新增一列。相同比對網址的後續投稿標為「重複推薦」，H 欄指向原投稿 ID。保留原始網址及每次原因。相同名稱、不同網址交給管理者確認。
- 在 G 欄將通過項目設為「待上架」。批次處理時以有權限的帳號提供私人 Sheet 連結給 Codex，只讀取待上架項目。先依 `comparisonUrl_` 規則比對最新公開清單、已上架列與同批網址，跳過已存在項目，列出名稱相近但網址不同者等候確認。依下方既有格式補齊資料並匯入，勿公開投稿 ID、推薦原因或私人審核筆記。
- 管理者在正式站確認後，才手動改成「已上架」並填寫上架日期。問題回報維持 GitHub Issue 流程。

## 資源資料

網站資料由 `docs/resource_total.xlsx` 產生。新增資源時，將新資料填入新的 Excel 工作簿後，在專案根目錄執行：

```bash
python tools/import_resources.py --input docs/你的新資源.xlsx
python tools/validate_resources.py
```

匯入程式會先驗證工作簿中的網址沒有出現在既有 JSON 索引；若有重複，會停止而不變更資料。只有已明確決定排除的既有網址，才可透過 `--exclude-url` 指定，並會在輸出中列出。成功匯入與資料驗證後，來源檔會移至 `docs/imported-resources/`，再更新完整的 `docs/resource_total.xlsx`。資源數量不限，並把工作簿的詳細分類轉成 PRD 定義的網站分類。

## 頁面

- `index.html`：資源搜尋與篩選
- `resource.html?id=...`：育伴資源詳情
- `submit.html`：資源推薦與問題回報
- `learning-materials/`：可下載的學習素材
- `parenting-tools.html`：育兒工具清單，新增工具時沿用 `article.tool-card` 版型。

## 贊助設定

`data/support-config.json` 管理街口支付與 LINE Pay 的贊助設定。目前已啟用街口 QR Code，網站會在首頁頁尾展示；未來可透過 `enabled` 與 provider 設定停用或切換收款方式。
