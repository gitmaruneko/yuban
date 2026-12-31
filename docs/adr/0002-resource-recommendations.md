# 0002 在站內向私人 Google Sheet 推薦資源

育伴以 GitHub Pages 部署，沒有伺服器端路由。推薦表單使用免登入的表單編碼 POST，經 Google Apps Script 寫入私人 Google Sheet。公開網站仍只從 repo 讀取資源。問題回報仍使用 GitHub Issue。

只提供 doPost。管理者在指令碼屬性指定試算表，公開請求無法指定工作表、讀取清單或修改審核資料。Sheets API 使用 RAW 模式，避免把投稿內容解讀成公式。匿名端點可能收到垃圾投稿並消耗配額，管理者需監看使用量。

同一頁面內，內容不變的失敗重試沿用 UUID。修改內容後再送、重新載入或成功後再送視為新投稿。指令碼用同一把鎖包住查重與寫入，每次讀取現有列，適合目前的小量人工審核。相同 ID 須符合原投稿內容。不同 ID 的比對網址相同仍寫入新列，保留每次原因。比對時統一主機與協定大小寫、補根路徑，只移除 utm_*、fbclid、gclid，保留其他參數順序與片段。

前端跟隨 [Content Service 重新導向](https://developers.google.com/apps-script/guides/content)，只接受已確認寫入或查得相同投稿的成功回執，且 ID 必須相符。逾時 30 秒、無法讀取回執或部署缺漏皆保留原表單供重試。詳見[收件設定](../../website/README.md)。
