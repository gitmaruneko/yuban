// Google Apps Script V8. Enable the advanced Google Sheets service (v4).
const HEADERS = ["投稿 ID", "提交時間", "資源名稱", "原始網址", "比對用網址",
  "推薦原因", "審核狀態", "重複對應", "審核備註", "上架日期"];
const INBOX = "'資源推薦'!A:J";

function doPost(event) {
  let result = { ok: false };
  try {
    const p = event.parameter;
    const report = p.kind === "report";
    if (p.kind !== undefined && !report || report && p.id !== undefined ||
        !report && (p.reportId !== undefined || p.issueType !== undefined)) {
      throw new Error("Invalid submission type");
    }
    const id = report ? p.reportId : p.id;
    const { title, url, reason = "" } = p;
    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(id)
        || !title.trim() || title.length > 250 || url.length > 4096 || reason.length > 3000) {
      throw new Error("Invalid submission");
    }
    const item = { id, title: title.trim(), url: url.trim(), reason: reason.trim().replace(/\r\n?/g, "\n") };
    item.key = comparisonUrl_(item.url);
    if (report) {
      item.resourceId = p.resourceId || "";
      item.issueType = p.issueType;
      if (!/^[a-zA-Z0-9_-]{0,128}$/.test(item.resourceId) || !item.reason ||
          !["連結失效", "內容錯誤", "分類不符", "其他"].includes(item.issueType)) {
        throw new Error("Invalid report");
      }
    }
    const lock = LockService.getScriptLock();
    lock.waitLock(15000);
    try {
      const sheetId = PropertiesService.getScriptProperties().getProperty("SPREADSHEET_ID");
      if (report) {
        saveReport_(sheetId, item);
        result = { ok: true, kind: "report", id };
      } else {
        save_(sheetId, item);
        result = { ok: true, id };
      }
    } finally {
      lock.releaseLock();
    }
  } catch {
    // Never expose the spreadsheet ID, existing submissions or review decisions.
  }
  return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
}

// Apps Script V8 has no browser URL or URLSearchParams globals.
function comparisonUrl_(url) {
  const parts = /^(https?):\/\/([^/?#]+)([^?#]*)(?:\?([^#]*))?(#.*)?$/i.exec(url);
  if (!parts || /[\s\\\x00-\x1f]/.test(url)) throw new Error("Invalid URL");
  const [, scheme, authority, path, query = "", fragment = ""] = parts;
  const host = /^([\p{L}\p{N}._-]+|\[[a-f0-9:]+\])(?::(\d{1,5}))?$/iu.exec(authority);
  if (!host || Number(host[2]) > 65535 || !validHost_(host[1])) throw new Error("Invalid host");
  const kept = query.split("&").filter((pair) => {
    if (!pair) return false;
    const name = pair.split("=", 1)[0];
    return !/^(utm_.*|fbclid|gclid)$/i.test(name);
  });
  const origin = scheme.toLowerCase() + "://" + authority.toLowerCase();
  return origin + (path || "/") + (kept.length ? "?" + kept.join("&") : "") + fragment;
}

function validHost_(host) {
  if (host.startsWith("[")) {
    const groups = host.slice(1, -1).split("::");
    const blocks = groups.filter(Boolean).flatMap((part) => part.split(":"));
    return (groups.length === 1 ? blocks.length === 8 : groups.length === 2 && blocks.length < 8)
      && blocks.every((block) => /^[a-f0-9]{1,4}$/i.test(block));
  }
  const labels = host.replace(/\.$/, "").split(".");
  if (/^\d+$/.test(labels[labels.length - 1])) {
    return labels.length === 4 && labels.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
  }
  return labels.every((label) => label && label.length <= 63 && !/^-|-$/.test(label));
}

function save_(sheetId, item) {
  const api = Sheets.Spreadsheets.Values;
  const [header, ...rows] = api.get(sheetId, INBOX).values;
  if (HEADERS.some((name, i) => header[i] !== name)) throw new Error("Unexpected headers");

  const { id, title, url, key, reason } = item;
  const previous = rows.find((row) => row[0] === id);
  if (previous) {
    if (previous[2] !== title || previous[3] !== url || (previous[5] || "") !== reason) {
      throw new Error("Conflicting submission ID");
    }
    return;
  }

  const match = rows.find((row) => row[4] === key && row[0]);
  const submitted = Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy-MM-dd HH:mm:ss");
  const row = [id, submitted, title, url, key, reason, match ? "重複推薦" : "待審",
    match ? (match[7] || match[0]) : "", "", ""];
  appendConfirmed_(sheetId, INBOX, row);
}

const REPORT_HEADERS = ["回報 ID", "提交時間", "資源 ID", "名稱", "網址", "問題類型", "補充說明", "處理狀態", "管理者備註"];

function saveReport_(sheetId, item) {
  const range = "'問題回報'!A:I";
  const [header, ...rows] = Sheets.Spreadsheets.Values.get(sheetId, range).values;
  if (REPORT_HEADERS.some((name, i) => header[i] !== name)) throw new Error("Unexpected headers");

  const fields = [item.resourceId, item.title, item.url, item.issueType, item.reason];
  const previous = rows.find((row) => row[0] === item.id);
  if (previous) {
    if (fields.some((value, i) => value !== previous[i + 2])) throw new Error("Conflicting report ID");
    ensureReportStatus_(sheetId, rows.indexOf(previous) + 2, item.id);
    return;
  }
  // Bound bursts of new reports under the script lock, without tracking visitors.
  const submitted = Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy-MM-dd HH:mm:ss");
  const minute = submitted.slice(0, 16);
  if (rows.filter((row) => String(row[1]).startsWith(minute)).length >= 20) {
    throw new Error("Report limit reached");
  }
  const written = appendConfirmed_(sheetId, range, [item.id, submitted, ...fields, "待處理", ""]);
  const match = /!A([1-9]\d*):I\1$/.exec(written);
  if (!match) throw new Error("Unexpected report range");
  ensureReportStatus_(sheetId, Number(match[1]), item.id);
}

function ensureReportStatus_(sheetId, row, id) {
  // INSERT_ROWS may drop validation. Repair only the rule, never the reviewed value.
  const sheet = SpreadsheetApp.openById(sheetId).getSheetByName("問題回報");
  if (row < 2 || sheet.getRange(row, 1).getValue() !== id) throw new Error("Report moved");
  sheet.getRange(row, 8).setDataValidation(reportRule_());
  SpreadsheetApp.flush();
}

function appendConfirmed_(sheetId, range, row) {
  const api = Sheets.Spreadsheets.Values;
  // RAW keeps user input literal, including titles or reasons beginning with "=".
  const { updates } = api.append({ values: [row] }, sheetId, range, {
    valueInputOption: "RAW", insertDataOption: "INSERT_ROWS", includeValuesInResponse: true,
  });
  const saved = updates.updatedData.values[0];
  if (updates.updatedRows !== 1 || row.some((value, i) => value !== (saved[i] || ""))) {
    throw new Error("Unconfirmed write");
  }
  return updates.updatedRange;
}

function reportRule_() {
  return SpreadsheetApp.newDataValidation()
    .requireValueInList(["待處理", "待修正", "處理中", "已修正", "無需處理"], true)
    .setAllowInvalid(false)
    .build();
}

// Run manually in the private editor. Never dispatch this from doPost.
function refreshReportDropdowns() {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const id = PropertiesService.getScriptProperties().getProperty("SPREADSHEET_ID");
    const sheet = SpreadsheetApp.openById(id).getSheetByName("問題回報");
    const header = sheet.getRange(1, 1, 1, 9).getValues()[0];
    if (REPORT_HEADERS.some((name, i) => header[i] !== name)) throw new Error("Unexpected headers");
    const count = sheet.getLastRow() - 1;
    if (count > 0) {
      sheet.getRange(2, 8, count, 1).setDataValidation(reportRule_());
      SpreadsheetApp.flush();
    }
  } finally {
    lock.releaseLock();
  }
}
