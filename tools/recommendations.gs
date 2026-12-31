// Google Apps Script V8. Enable the advanced Google Sheets service (v4).
const HEADERS = ["投稿 ID", "提交時間", "資源名稱", "原始網址", "比對用網址",
  "推薦原因", "審核狀態", "重複對應", "審核備註", "上架日期"];
const INBOX = "'資源推薦'!A:J";

function doPost(event) {
  let result = { ok: false };
  try {
    const { id, title, url, reason = "" } = event.parameter;
    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(id)
        || !title.trim() || title.length > 250 || url.length > 4096 || reason.length > 3000) {
      throw new Error("Invalid recommendation");
    }
    const item = { id, title: title.trim(), url: url.trim(), reason: reason.trim().replace(/\r\n?/g, "\n") };
    item.key = comparisonUrl_(item.url);
    const lock = LockService.getScriptLock();
    lock.waitLock(15000);
    try {
      save_(PropertiesService.getScriptProperties().getProperty("SPREADSHEET_ID"), item);
      result = { ok: true, id };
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
  // RAW keeps user input literal, including titles or reasons beginning with "=".
  const { updates } = api.append({ values: [row] }, sheetId, INBOX, {
    valueInputOption: "RAW", insertDataOption: "INSERT_ROWS", includeValuesInResponse: true,
  });
  const saved = updates.updatedData.values[0];
  if (updates.updatedRows !== 1 || row.some((value, i) => value !== (saved[i] || ""))) {
    throw new Error("Unconfirmed write");
  }
}
