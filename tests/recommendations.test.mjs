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

function inbox() {
  const rows = [];
  let locked = false;
  const api = {
    get: () => ({ values: [headers, ...rows] }),
    append({ values: [row] }, id, range, options) {
      assert.ok(locked);
      assert.equal(id, "private");
      assert.equal(range, "'資源推薦'!A:J");
      assert.equal(options.valueInputOption, "RAW");
      assert.ok(options.includeValuesInResponse);
      rows.push([...row]);
      return { updates: { updatedRows: 1, updatedData: { values: [row] } } };
    },
  };
  const run = vm.runInNewContext(source + "\ndoPost", {
    Sheets: { Spreadsheets: { Values: api } },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => "private" }) },
    Utilities: { formatDate: () => "2026-12-31 10:00:00" },
    LockService: { getScriptLock: () => ({
      waitLock() { locked = true; }, releaseLock() { locked = false; },
    }) },
    ContentService: { MimeType: {}, createTextOutput: (json) => ({ setMimeType: () => JSON.parse(json) }) },
  });
  return { rows, api, post(parameter) {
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
