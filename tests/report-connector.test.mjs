import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";

const source = name => readFileSync(new URL("../tools/report_" + name + ".js", import.meta.url), "utf8");
const connector = vm.runInNewContext(source("connector"));
const runtime = vm.runInNewContext(source("runtime"));
const target = { id: "fixture", title: "YUBAN 測試" };
const url = "https://example.org";
const item = { id: "resource-000000000001", title: "Demo", url, source: { url } };
const head = "a".repeat(40);
const asCell = v => ({ userEnteredValue: typeof v === "string" ? { stringValue: v } : v });

const owner = "owner@example.invalid";
const editor = "editor@example.invalid";
const writer = { type: "user", role: "writer", emailAddress: editor };
const approval = { owner, editors: [editor] };

function fixture(approved) {
  const config = { ...target, approval: approved };
  const rows = [
    ["回報 ID", "提交時間", "資源 ID", "名稱", "網址", "問題類型", "禁止讀取", "處理狀態", "管理者備註"],
    [randomUUID(), "", item.id, item.title, url, "連結失效", "secret", "待修正", "private"],
    [randomUUID(), "", item.id, item.title, url, "連結失效", "secret", "待處理", "other"],
  ];
  const properties = { sheetId: 9, title: "問題回報", sheetType: "GRID",
    gridProperties: { columnCount: 9, rowCount: 3 } };
  const book = { spreadsheetId: target.id, properties: { title: target.title }, sheets: [{ properties }] };
  const file = { ...target, drive_id: null, shared: false, current_user_can_share: true,
    mime_type: "application/vnd.google-apps.spreadsheet", parent_ids: ["parent"],
    source_visibility_status: "permission_metadata_available",
    permissions: [{ type: "user", role: "owner", emailAddress: owner }] };
  const folder = { ...file, id: "parent", mime_type: "application/vnd.google-apps.folder",
    permissions: [{ ...file.permissions[0] }] };
  if (approved) {
    file.shared = true;
    file.permissions.push({ ...writer });
  }
  const writes = [], memory = new Map();
  const tools = {
    exec_command({ cmd }) {
      assert.doesNotMatch(cmd, /private|secret|fixture|@/);
      if (cmd.startsWith("git show")) return { exit_code: 0, output: JSON.stringify([item]) };
      assert.equal(cmd, `python tools/verify_report.py --pr 4 --run 7 --head ${head} --resource ${item.id}`);
      return { exit_code: 1 };
    },
    mcp__codex_apps__google_drive_get_file_metadata: ({ fileId }) => ({ structuredContent: fileId === "parent" ? folder : file }),
    mcp__codex_apps__google_drive_get_spreadsheet_metadata: () => ({ structuredContent: book }),
    mcp__codex_apps__google_drive_get_spreadsheet_cells({ ranges, cell_fields }) {
      assert.equal(cell_fields, "userEnteredValue,effectiveValue");
      const data = ranges.map(range => {
        const [, a, r, b, end] = /^'問題回報'!([A-I])(\d+):([A-I])(\d+)$/.exec(range);
        assert.ok(b < "G" || a > "G");
        const startColumn = a.charCodeAt() - 65, startRow = Number(r) - 1;
        const rowData = rows.slice(startRow, Number(end)).map(row => {
          if (row[7] === "待處理") assert.ok(a === b && "ACFH".includes(a));
          return { values: row.slice(startColumn, b.charCodeAt() - 64).map(asCell) };
        });
        return { startRow, startColumn, rowData };
      });
      return { structuredContent: { ...book, sheets: [{ properties, data }] } };
    },
    mcp__codex_apps__google_drive_batch_update_spreadsheet({ requests }) {
      assert.equal(requests.length, 1);
      const { start, rows: changes, fields } = requests[0].updateCells;
      assert.equal(fields, "userEnteredValue");
      assert.equal(start.sheetId, 9);
      assert.equal(start.columnIndex, 7);
      assert.equal(changes.length, 1);
      assert.equal(changes[0].values.length, 2);
      const cells = changes[0].values.map(x => x.userEnteredValue.stringValue);
      writes.push(start.rowIndex);
      rows[start.rowIndex].splice(7, 2, ...cells);
      return { structuredContent: {} };
    },
  };
  async function run(request) {
    const result = await runtime({ tools, target: config, connector, request,
      load: key => memory.get(key), store: (k, v) => memory.set(k, v) });
    assert.doesNotMatch(JSON.stringify(result), /private|secret|fixture|@/);
    return result;
  }
  return { run, rows, file, folder, config, writes, tools };
}

test("Private connector uses sparse reads, follows sorting and preserves human notes", async () => {
  const { run, rows, writes } = fixture();
  const { result: [entry] } = await run({ action: "list" });
  const claim = { action: "claim", slot: entry.slot, confirmed: true };
  assert.ok((await run(claim)).dryRun);
  assert.equal(writes.length, 0);
  [rows[1], rows[2]] = [rows[2], rows[1]];
  const { slot } = await run({ ...claim, apply: true });
  assert.deepEqual(writes, [2]);
  assert.ok(rows[2][8].startsWith("private\n"));
  assert.ok((await run({ action: "check", slot })).current);
  rows[2][8] += "\nhuman";
  await assert.rejects(run({ action: "check", slot }));
  await assert.rejects(run({ action: "fail", slot, reason: "ci", apply: true }));
  const resumed = (await run({ action: "list", resume: true })).result[0];
  await run({ action: "fail", slot: resumed.slot, reason: "pages", apply: true });
  assert.ok(rows[2][8].includes("human"));
  assert.equal(rows[2][7], "處理中");
  assert.equal(rows[1][8], "other");
});

test("Unsafe targets, duplicate IDs, formulas, competing work and stale status fail closed", async () => {
  for (const mutate of [
    ({ file }) => { file.shared = true; },
    ({ rows }) => { rows[0][8] = "wrong"; },
    ({ rows }) => { rows[2][0] = rows[1][0]; },
    ({ rows }) => { rows[1][8] = { formulaValue: "=1" }; },
    ({ rows }) => { rows[2][7] = "處理中"; },
    ({ rows }) => { rows[1][7] = "無需處理"; },
  ]) {
    const ctx = fixture();
    const [entry] = (await ctx.run({ action: "list" })).result;
    mutate(ctx);
    await assert.rejects(ctx.run({ action: "claim", slot: entry.slot, confirmed: true, apply: true }));
    assert.equal(ctx.writes.length, 0);
  }
});

test("Closure requires explicit confirmations and successful public verification", async () => {
  const { run, rows, tools } = fixture();
  const [entry] = (await run({ action: "list" })).result;
  const claimed = await run({ action: "claim", confirmed: true, slot: entry.slot, apply: true });
  const { slot } = await run({ action: "pr", slot: claimed.slot, pr: 4, head, apply: true });
  const done = { action: "done", slot, pr: 4, head, run: 7, apply: true };
  await assert.rejects(run(done));
  Object.assign(done, { deployAuthorized: true, browserVerified: true });
  await assert.rejects(run(done));
  assert.equal(rows[1][7], "處理中");
  const original = tools.exec_command;
  tools.exec_command = input => input.cmd.startsWith("git ") ? original(input) :
    { exit_code: 0, output: "b".repeat(40) };
  await assert.rejects(run({ ...done, head: "c".repeat(40) }));
  assert.equal((await run(done)).state, "已修正");
  assert.ok(rows[1][8].includes("Pages 7"));
  await assert.rejects(run(done));
});

test("Missing selection, absent readback and cleared snapshots cannot authorize work", async () => {
  const { run, rows, tools } = fixture();
  await assert.rejects(run({ action: "list", byId: undefined }));
  assert.equal((await run({ action: "list", byId: rows[2][0] })).result.length, 0);
  const [entry] = (await run({ action: "list", byId: rows[1][0] })).result;
  const claim = { action: "claim", slot: entry.slot, confirmed: true, apply: true };
  tools.mcp__codex_apps__google_drive_batch_update_spreadsheet = () => ({ structuredContent: {} });
  await assert.rejects(run(claim));
  await run({ action: "clear" });
  await assert.rejects(run({ ...claim, apply: false }));
});

test("Only explicit exact individual editors can join the sole owner", async () => {
  const ctx = fixture(approval);
  ctx.file.permissions.reverse();
  const [entry] = (await ctx.run({ action: "list" })).result;
  const claimed = await ctx.run({ action: "claim", slot: entry.slot, confirmed: true, apply: true });
  assert.equal(claimed.state, "處理中");
  assert.deepEqual(ctx.writes, [1]);
  const restricted = fixture();
  restricted.file.shared = true;
  restricted.file.permissions.push(writer);
  await assert.rejects(restricted.run({ action: "list" }));
  assert.equal(restricted.writes.length, 0);
});

test("Reject incomplete, inherited, wrong-role or unapproved grants before reading cells", async () => {
  const mutations = [
    c => { c.file.current_user_can_share = false; },
    c => { c.file.source_visibility_status = "access_not_verified"; },
    c => { c.file.drive_id = "shared"; },
    c => { c.file.permissions[0].emailAddress = null; },
    c => { c.file.permissions[1].emailAddress = undefined; },
    c => { c.file.permissions[1].emailAddress = "unknown@example.invalid"; },
    c => { c.file.permissions[1].role = "reader"; },
    c => { c.file.permissions[1].permissionDetails = [{ inherited: true }]; },
    c => { c.file.permissions.push({ ...writer }); },
    c => { c.file.parent_ids = []; },
    c => { c.folder.current_user_can_share = false; },
    c => { c.folder.shared = true; c.folder.permissions.push(writer); },
    c => { c.folder.permissions[0].emailAddress = "other@example.invalid"; },
    c => { c.config.approval = { owner: editor, editors: [owner] }; },
    c => { c.config.approval = { owner, editors: [editor, "extra@example.invalid"] }; },
    ...["anyone", "domain", "group", "unknown"].map(type => c => { c.file.permissions[1].type = type; }),
  ];
  for (const mutate of mutations) {
    const ctx = fixture(approval);
    let reads = 0;
    ctx.tools.mcp__codex_apps__google_drive_get_spreadsheet_cells = () => { reads++; };
    mutate(ctx);
    await assert.rejects(ctx.run({ action: "list" }));
    assert.equal(reads, 0);
    assert.equal(ctx.writes.length, 0);
  }
});

test("Pin identity for the invocation and recheck immediately before writing", async () => {
  const ctx = fixture(approval);
  const [entry] = (await ctx.run({ action: "list" })).result;
  const metadata = ctx.tools.mcp__codex_apps__google_drive_get_file_metadata;
  let reads = 0;
  ctx.tools.mcp__codex_apps__google_drive_get_file_metadata = args => {
    if (args.fileId === target.id && ++reads === 2) ctx.file.permissions[1].emailAddress = "new@example.invalid";
    return metadata(args);
  };
  await assert.rejects(ctx.run({ action: "claim", slot: entry.slot, confirmed: true, apply: true }));
  assert.equal(reads, 2);
  assert.equal(ctx.writes.length, 0);
  ctx.config.approval = { owner, editors: ["new@example.invalid"] };
  await assert.rejects(ctx.run({ action: "list" }));
  const solo = fixture();
  await solo.run({ action: "list" });
  solo.file.permissions[0].emailAddress = "another@example.invalid";
  await assert.rejects(solo.run({ action: "list" }));
});

function metadataOnly() {
  const ctx = fixture(approval);
  Object.assign(ctx.file, { parent_ids: null, drive_id: null, has_augmented_permissions: null });
  ctx.file.permissions = ctx.file.permissions.map(p => ({
    ...p, displayName: null, domain: null, allowFileDiscovery: null,
  }));
  const calls = [];
  for (const key of Object.keys(ctx.tools)) {
    const original = ctx.tools[key];
    ctx.tools[key] = args => {
      calls.push(key);
      if (!key.endsWith("_get_file_metadata")) throw Error("Unexpected access");
      return original(args);
    };
  }
  return { ...ctx, calls };
}

test("Metadata-only preflight accepts exact effective ACL when normalized parent is null", async () => {
  const ctx = metadataOnly();
  const result = await ctx.run({ action: "preflight" });
  assert.equal(result.authorized, true);
  assert.equal(result.parentChecked, false);
  assert.deepEqual(ctx.calls, ["mcp__codex_apps__google_drive_get_file_metadata"]);
  ctx.file.parent_ids = ["parent"];
  await assert.rejects(ctx.run({ action: "preflight" }));
  const known = metadataOnly();
  known.file.parent_ids = ["parent"];
  assert.equal((await known.run({ action: "preflight" })).parentChecked, true);
  assert.equal(known.calls.length, 2);
  known.file.parent_ids = null;
  await assert.rejects(known.run({ action: "preflight" }));
});

test("Null parent cannot excuse missing, unapproved, broad or inherited permissions", async () => {
  for (const mutate of [
    c => { delete c.file.parent_ids; },
    c => { delete c.file.drive_id; },
    c => { c.file.drive_id = "shared"; },
    c => { c.file.current_user_can_share = null; },
    c => { c.file.source_visibility_status = "access_not_verified"; },
    c => { c.file.source_visibility_status = "unknown"; },
    c => { c.file.permissions = null; },
    c => { c.file.permissions[1].emailAddress = null; },
    c => { c.file.permissions[1].inherited = true; },
    c => { c.file.permissions[1].permissionDetails = [{ inherited: true }]; },
    c => { c.file.permissions.push({ ...writer, emailAddress: "extra@example.invalid" }); },
    c => { c.file.permissions[1].emailAddress = "changed@example.invalid"; },
    c => { delete c.config.approval; },
    ...["group", "domain", "anyone", "unknown"].map(type => c => { c.file.permissions[1].type = type; }),
  ]) {
    const ctx = metadataOnly();
    mutate(ctx);
    await assert.rejects(ctx.run({ action: "preflight" }));
    assert.deepEqual(ctx.calls, ["mcp__codex_apps__google_drive_get_file_metadata"]);
  }
});
