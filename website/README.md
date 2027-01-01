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

### 問題回報上線順序

1. 在同一份受限制的試算表新增「問題回報」分頁，保留原「資源推薦」及其所有欄位。將以下一行貼到 A1（以 Tab 分欄），確認 A 到 I 的欄名完全相符。

   ```text
   回報 ID	提交時間	資源 ID	名稱	網址	問題類型	補充說明	處理狀態	管理者備註
   ```

2. 不需預填空列或手動設定 H2:H。每次新增回報後，程式依寫入回執定位該列，核對 A 欄 ID，在 H 欄設定「待處理」「待修正」「處理中」「已修正」「無需處理」下拉並拒絕其他值。新列預設「待處理」。管理者只編輯 H、I，排序需包含整列。
   若設定驗證失敗，資料可能已寫入，但不會顯示成功。請在同一頁保持內容不變重試，程式會依 ID 重新定位並補設驗證，不重複新增或重設狀態與備註。若持續失敗，管理者應確認部署帳號具有 H 欄編輯權限及 SpreadsheetApp 試算表授權，按提示重新授權。
3. 先在隔離的測試表與部署驗證。正式更新時保留原指令碼屬性、Sheets v4 和部署網址，依上節更新程式，在「管理部署作業」編輯現有部署並選新版本。只有網頁應用程式允許匿名 POST，試算表維持受限制。
4. 合併網站前，用無痕視窗在測試前端從詳情頁點「回報問題」，確認帶入名稱和網址，選擇問題類型並填寫不含個資的測試說明。核對回報 ID、資源 ID、狀態下拉與唯一新增列，另測舊版推薦只進推薦分頁。確認可讀取兩種成功回執後再發布網站。
5. 若需回滾，先還原網站再還原指令碼，保留兩個分頁。舊後端缺少推薦所需的 id 時會拒絕回報，前端保留輸入供重試。請勿將 reportId 改成 id。

同頁未修改的重試沿用回報 ID。每個台北時間曆分鐘全站最多新增 20 筆回報，達上限後請稍後再試。此限制無法防止匿名請求耗盡執行或讀取配額，需監看 Apps Script 用量。請勿在說明填寫個資，也不要公開試算表、回報或管理者備註。

### 審核與上架

- 每次獨立推薦會新增一列。相同比對網址的後續投稿標為「重複推薦」，H 欄指向原投稿 ID。保留原始網址及每次原因。相同名稱、不同網址交給管理者確認。
- 在 G 欄將通過項目設為「待上架」。批次處理時以有權限的帳號提供私人 Sheet 連結給 Codex，只讀取待上架項目。先依 `comparisonUrl_` 規則比對最新公開清單、已上架列與同批網址，跳過已存在項目，列出名稱相近但網址不同者等候確認。依下方既有格式補齊資料並匯入，勿公開投稿 ID、推薦原因或私人審核筆記。
- 管理者在正式站確認後，才手動改成「已上架」並填寫上架日期。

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

既有問題回報分頁由管理者手動執行 `refreshReportDropdowns` 更新驗證。詳見[管理手冊](../docs/report-admin.md)。
