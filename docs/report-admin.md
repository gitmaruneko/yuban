# 問題回報管理上線手冊

這是明確呼叫的 [Codex Skill](../.agents/skills/yuban-fix-reports/SKILL.md)。沒有試算表觸發器。管理者先在私人「問題回報」分頁檢查內容，將測試及重複設「無需處理」，只把已批准的設「待修正」。新回報仍為「待處理」。領取後為「處理中」，待確認正式部署才轉「已修正」。

## 啟用順序

1. 先在隔離測試表、獨立 Apps Script 與假資料演練。依[收件設定](../website/README.md#問題回報上線順序)保留原九欄。核准上線後，管理者在私人專案備份版本，更新 [Code.gs](../tools/recommendations.gs)，保留原屬性、Sheets v4、部署身分和網址。編輯既有網頁應用程式部署選新版本。只有匿名收件 POST 對外，不提供管理 API。
2. 管理者從編輯器手動執行 refreshReportDropdowns，授權後核對 H2 到最後資料列的五種選項、既有狀態及 I 欄。可重跑，只改驗證。確認新增列有同一驗證且預設待處理，推薦分頁不變。舊版程式重試可能寫回舊規則，故先更新部署。不要用匿名 URL 呼叫管理函式。
3. 由管理者配置下述私人存取。先以測試身分執行唯讀 list、指定一筆及無 --apply 的試跑，再用隔離資料試領、重排、重讀及失敗恢復。執行 TESTING.md。核准並合併技能後，更新本機 main，重新開啟 Codex 專案，確認技能清單可見。正式啟用先要求 dry-run，再決定是否部署。

## 首選：已授權的 Codex Google Drive／Sheets 連接器

在有 Google Sheets 讀寫工具及私有 JavaScript 執行環境的 Codex 使用。首次由管理者在私人環境指定唯一原生試算表及精確標題，或指定精確標題供 Drive 查詢，勿將識別碼或名稱寫進專案。只允許未共用、僅擁有者的檔案，最多 10,000 列。若已分享給服務帳戶，此模式會停止，請勿自行變更分享。無需服務帳戶、額外金鑰或 google-auth。沒有可信的目標設定或查到多份就停止。

依[連接器操作規格](../.agents/skills/yuban-fix-reports/connector.md)執行。先驗證檔案、分頁與欄名，再讀 A/C/F/H，僅針對候選讀取 D/E/I。永不讀取 G 或推薦分頁資料。管理者須先排除測試、重複及需解讀私人說明的案件。相同資源與類型有多筆進行中、無公開 ID、公式、對應不符、其他類型或不確定時交人工。工具在連接器私有工作階段暫存必要欄位，結束清除。只以純文字寫入 H/I，保留原備註。不得用一般雲端指令列傳送或落地私人列。

公開驗證使用 GitHub 網路與 Python 標準庫。兩模式共用同一個 verify 函式，核對 PR 最新提交、CI、合併後的 main、Pages 執行及正式索引。另須從正式首頁走過實際使用流程。GitHub 權限及網路不足時不結案。

## 備援：無連接器時的本機 ADC

此模式在私人 Python 程序內讀取 A:I（含 G 做重複與整列指紋檢查），不輸出原文。若不允許讀取 G，請只用連接器。兩模式不可交替操作同一批次。


- 專用 Google Cloud 專案啟用 Sheets API，使用無其他檔案權限的專用服務帳戶，只分享這一份受限制試算表給它。唯讀檢查先給檢視者，正式寫入才給編輯者。Sheets OAuth 範圍無法限單一分頁，建議用受保護範圍限制該帳戶只能編輯問題回報 H/I，保留擁有者收件權限。編輯者仍能讀取整份檔案，若不可接受請停用。移除分享即可撤權。
- 在 repo 外獨立 Python 環境安裝 `python -m pip install "google-auth[requests]>=2,<3"`。管理工具採 Application Default Credentials（ADC）。Windows 可用管理者自身的短期服務帳戶模擬，在外部終端執行 `gcloud auth application-default login --impersonate-service-account=專用帳戶電子郵件`，僅讓該操作者對該帳戶具有 Service Account Token Creator。用完撤銷本機 ADC。雲端優先使用受信任的 Workload Identity Federation 或工作負載身分模擬同一專用帳戶。外部設定檔以 GOOGLE_APPLICATION_CREDENTIALS 指向 repo 外的私有路徑，勿下載服務帳戶金鑰。
- 透過受保護的執行環境只給管理程序 YUBAN_REPORT_SHEET（試算表 ID），指定單筆另給 YUBAN_REPORT_ID。Windows 用私有程序環境設定，勿在命令歷史貼值。只在隔離的可信管理環境執行程式，禁用 HTTP 偵錯、命令追蹤及輸出存檔。勿讓分支程式或同一環境內的不可信程序讀取 ADC。若 Codex 雲端無法安全注入執行期身分、存取 Google 或隔離權限，改在已配置的可信本機執行。一般連接器登入不會自動提供 ADC，勿把憑證貼到對話。缺權限立即停止。
- GitHub 另需既有授權的 gh 或 connector，依步驟給予讀取 Actions、分支推送、PR 及合併權限。公開證據檢查不使用 token，API 限流、網路中斷或證據不足時保持未結案。

## 連接器與隔離演練

不得匯出連接器權杖、手動替代工具寫表或用其他身分繞過拒絕。ADC 模式未指定 YUBAN_REPORT_SHEET 時會在搜尋 Google 憑證前停止。

隔離演練只用新建、名稱含「YUBAN 測試」、確認未共用且僅擁有者可見的空白表。不要複製正式表。以假 UUID、公開索引資料和虛構說明製作三筆不同狀態的資料。確認 list 只選待修正，試跑不寫入。整列重排後按原快照領取，讀回核對僅目標 H/I 改變。另加人工備註後舊快照必須失效。重新讀取再模擬失敗，確認保留備註和處理中狀態。連接器的假資料往返只驗證儲存格操作，實際 ADC 及正式結案授權仍須分別驗證。

## 日常使用

- `$yuban-fix-reports 處理所有待修正的問題並部署`
- `$yuban-fix-reports 只檢查指定 ID，dry-run`（連接器私下指定 byId，ADC 設 YUBAN_REPORT_ID）
- `$yuban-fix-reports 恢復指定 ID 的處理中案件並部署`

`python tools/report_admin.py list` 僅顯示可處理摘要。加 --by-id 指定一筆、--resume 檢視處理中。缺公開對應、ID 衝突、測試、重複及公式備註等可能被排除，空清單不代表表中沒有其他案件。需解讀私人敘述時交管理者處理。寫入動詞預設 dry-run，參見技能。I 欄保留原文並附 UTC 時間、PR 號、完整 SHA、Pages run ID 或失敗分類。對照 GitHub 的 pull/N 與 actions/runs/W。工具僅自動結案公開索引小修，檔案範圍見 tools/report_admin.py。

**單一寫入者**。操作期間暫停人工編輯、排序及其他管理程序。連接器比對必要欄位快照，ADC 比對完整列指紋，寫前重找唯一 ID，僅 RAW 更新 H/I，再讀回核對。Sheets 讀寫之間無原子條件鎖，無法保證同時編輯安全。發現競爭或結果不明，停止並由管理者核對版本紀錄，勿直接重送。撤回技能只需停止呼叫並移除專用帳戶授權，不要清除歷史。
