import "./report-connector.test.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import vm from "node:vm";

const source = readFileSync(new URL("../tools/recommendations.gs", import.meta.url), "utf8");
const headers = ["投稿 ID", "提交時間", "資源名稱", "原始網址", "比對用網址",
  "推薦原因", "審核狀態", "重複對應", "審核備註", "上架日期"];
const submission = () => ({
  id: randomUUID(), title: "測試", url: "https://Example.org/p?utm_medium=a&id=3#section",
});

function inbox(columns = headers, expectedRange = "'資源推薦'!A:J") {
  const rows = [];
  let locked = false;
  const validations = [];
  const SpreadsheetApp = {
    openById(id) {
      assert.ok(locked);
      assert.equal(id, "private");
      return { getSheetByName(name) {
        assert.equal(name, "問題回報");
        return { getLastRow: () => rows.length + 1, getRange(row, column, height, width) {
          if (row === 1) return { getValues: () => [columns] };
          if (height) return { setDataValidation(rule) { validations.push({ row, column, height, width, ...rule }); } };
          if (column === 1) return { getValue: () => rows[row - 2][0] };
          return { setDataValidation(rule) { validations.push({ row, column, ...rule }); } };
        } };
      } };
    },
    newDataValidation() {
      const rule = {};
      return {
        requireValueInList(values, show) { Object.assign(rule, { values: [...values], show }); return this; },
        setAllowInvalid(allow) { rule.allow = allow; return this; },
        build() { return rule; },
      };
    },
    flush() { assert.ok(locked); },
  };
  const api = {
    get: () => ({ values: [columns, ...rows] }),
    append({ values: [row] }, id, range, options) {
      assert.ok(locked);
      assert.equal(id, "private");
      assert.equal(range, expectedRange);
      assert.equal(options.valueInputOption, "RAW");
      assert.ok(options.includeValuesInResponse);
      rows.push([...row]);
      return { updates: { updatedRange: range.split("!")[0] + `!A${rows.length + 1}:I${rows.length + 1}`,
        updatedRows: 1, updatedData: { values: [row] } } };
    },
  };
  const [run, refresh] = vm.runInNewContext(source + "\n[doPost, refreshReportDropdowns]", {
    SpreadsheetApp,
    Sheets: { Spreadsheets: { Values: api } },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => "private" }) },
    Utilities: { formatDate: () => "2026-12-31 10:00:00" },
    LockService: { getScriptLock: () => ({
      waitLock() { locked = true; }, releaseLock() { locked = false; },
    }) },
    ContentService: { MimeType: {}, createTextOutput: (json) => ({ setMimeType: () => JSON.parse(json) }) },
  });
  return { rows, api, refresh, validations, SpreadsheetApp, post(parameter) {
    const result = run({ parameter });
    assert.equal(locked, false);
    return result;
  } };
}

test("Anonymous submission only appends literal fields and returns its own receipt", () => {
  const { post, rows } = inbox();
  const item = { ...submission(), reason: "=1+1", status: "已上架", notes: "override" };
  assert.deepEqual(post(item), { ok: true, id: item.id });
  assert.deepEqual(rows[0], [item.id, "2026-12-31 10:00:00", item.title, item.url,
    "https://example.org/p?id=3#section", "=1+1", "待審", "", "", ""]);
});

test("Lost write receipt and replay never overwrite review or append twice", () => {
  const { api, post, rows } = inbox();
  const item = submission();
  const append = api.append;
  api.append = (...args) => { append(...args); return { updates: {} }; };
  assert.deepEqual(post(item), { ok: false });
  rows[0][6] = "待上架";
  assert.deepEqual(post(item), { ok: true, id: item.id });
  assert.equal(post({ ...item, title: "changed" }).ok, false);
  assert.equal(rows.length, 1);
  assert.equal(rows[0][6], "待上架");
});

test("Distinct requests preserve reasons, original reference after sorting and content parameters", () => {
  const { post, rows } = inbox();
  const item = submission();
  post(item);
  post({ ...submission(), url: "https://example.org/p?id=3&UTM_SOURCE=b#section", reason: "第二次" });
  assert.deepEqual(rows[1].slice(5, 8), ["第二次", "重複推薦", item.id]);
  rows.reverse();
  post(submission());
  assert.equal(rows[2][7], item.id);
  post({ ...submission(), url: "https://example.org/p?id=4#section" });
  assert.equal(rows[3][6], "待審");
});

test("Invalid submissions and failed writes cannot report success", () => {
  const { api, post, rows } = inbox();
  for (const url of ["ftp://a", "http://", "https://a b", "https://a:99999", "https://[bad]"]) {
    assert.equal(post({ ...submission(), url }).ok, false);
  }
  assert.equal(post({ ...submission(), title: "  " }).ok, false);
  assert.equal(rows.length, 0);
  const item = { ...submission(), url: "http://example.org" };
  const append = api.append;
  api.append = () => { throw new Error("private"); };
  assert.deepEqual(post(item), { ok: false });
  api.append = append;
  assert.equal(post(item).ok, true);
  assert.equal(rows.length, 1);
});

const reports = () => inbox(["回報 ID", "提交時間", "資源 ID", "名稱", "網址", "問題類型",
  "補充說明", "處理狀態", "管理者備註"], "'問題回報'!A:I");
const report = () => ({
  kind: "report", reportId: randomUUID(), resourceId: "resource-1", title: "=1+1",
  url: "https://example.org", issueType: "內容錯誤", reason: "=2+2",
});

test("Reports are literal, isolated, and retryable after a lost receipt", () => {
  const { api, post, rows } = reports();
  const item = { ...report(), status: "已修正", notes: "override" };
  const append = api.append;
  api.append = (...args) => { append(...args); return { updates: {} }; };
  assert.deepEqual(post(item), { ok: false });
  assert.deepEqual(rows[0], [item.reportId, "2026-12-31 10:00:00", "resource-1", "=1+1",
    item.url, "內容錯誤", "=2+2", "待處理", ""]);
  rows[0][7] = "處理中";
  rows[0][8] = "private";
  assert.deepEqual(post(item), { ok: true, kind: "report", id: item.reportId });
  assert.deepEqual(post({ ...item, issueType: "其他" }), { ok: false });
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].slice(7), ["處理中", "private"]);
});

test("Invalid or mixed reports fail closed, burst limit still allows retries", () => {
  const { post, rows } = reports();
  for (const invalid of [{ kind: "other" }, { id: randomUUID() }, { reportId: "" },
    { issueType: "unknown" }, { reason: " " }, { resourceId: "=x" }, { url: "javascript:x" }]) {
    assert.deepEqual(post({ ...report(), ...invalid }), { ok: false });
  }
  assert.equal(rows.length, 0);
  const first = { ...report(), resourceId: undefined };
  assert.ok(post(first).ok);
  for (let i = 1; i < 20; i++) assert.ok(post(report()).ok);
  assert.deepEqual(post(report()), { ok: false });
  assert.ok(post(first).ok);
  assert.equal(rows.length, 20);
  assert.deepEqual(inbox().post({ ...submission(), kind: "report" }), { ok: false });
});

test("Report dropdown is strict on each inserted H cell and repaired by ID after sorting", () => {
  const { post, rows, validations, SpreadsheetApp } = reports();
  const rule = { column: 8, values: ["待處理", "待修正", "處理中", "已修正", "無需處理"], show: true, allow: false };
  assert.ok(post(report()).ok);
  assert.deepEqual(validations, [{ row: 2, ...rule }]);
  const item = report();
  const flush = SpreadsheetApp.flush;
  SpreadsheetApp.flush = () => { validations.pop(); throw new Error("validation failed"); };
  assert.deepEqual(post(item), { ok: false });
  assert.equal(validations.length, 1);
  rows[1][7] = "已修正";
  rows[1][8] = "keep";
  rows.reverse();
  SpreadsheetApp.flush = flush;
  assert.ok(post(item).ok);
  assert.deepEqual(validations[1], { row: 2, ...rule });
  assert.ok(post(report()).ok);
  assert.deepEqual(validations[2], { row: 4, ...rule });
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0].slice(7), ["已修正", "keep"]);
});

test("Manual migration changes only report validation and is repeatable", () => {
  const { rows, validations, refresh } = reports();
  refresh();
  assert.equal(validations.length, 0);
  rows.push(["a", "", "", "", "", "", "", "已修正", "keep"], ["b", "", "", "", "", "", "", "待處理"]);
  const before = structuredClone(rows);
  refresh();
  refresh();
  const rule = { row: 2, column: 8, height: 2, width: 1, show: true, allow: false,
    values: ["待處理", "待修正", "處理中", "已修正", "無需處理"] };
  assert.deepEqual(validations, [rule, rule]);
  assert.deepEqual(rows, before);
  assert.throws(inbox().refresh, /Unexpected headers/);
});
