// Evaluate this expression only from the reviewed, pinned management checkout.
// Private snapshots stay in the connector runtime. Never serialize them to a shell.
(async function reportConnector({ drive, vault, catalog, proof, target, request }) {
  const check = ok => { if (!ok) throw new Error("Stopped: recheck access, conflict or evidence"); };
  const { id, title } = target;
  const tab = "問題回報";
  const { action, apply = false, resume = false, pr, head, run } = request;
  const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const positive = n => Number.isSafeInteger(n) && n > 0;
  const sha = value => typeof value === "string" && /^[a-f0-9]{40}$/.test(value);
  check(id && title && typeof apply === "boolean");
  const ss = { spreadsheet_id: id };

  function email(value) {
    check(typeof value === "string" && /^[^\s@*,;]+@[^\s@*,;]+\.[^\s@*,;]+$/.test(value));
    return value.toLowerCase();
  }

  async function permissions(fileId, type) {
    const file = await drive("get_file_metadata", {
      fileId, includePermissionsForView: "published",
      fields: "id,name,mimeType,driveId,parents,shared,capabilities(canShare)," +
        "permissions(type,role,emailAddress,domain,allowFileDiscovery,permissionDetails(inherited,inheritedFrom))"
    });
    check(file.id === fileId && file.mime_type === "application/vnd.google-apps." + type &&
      file.drive_id === null && file.current_user_can_share === true &&
      file.source_visibility_status === "permission_metadata_available" &&
      Array.isArray(file.permissions));
    const owners = [], editors = [];
    for (const p of file.permissions) {
      check(p.type === "user" && ["owner", "writer"].includes(p.role) &&
        !p.domain && p.allowFileDiscovery == null && !p.inherited && !p.inheritedFrom);
      if (p.permissionDetails != null) {
        check(Array.isArray(p.permissionDetails) && p.permissionDetails.length &&
          p.permissionDetails.every(d => d.inherited === false && !d.inheritedFrom));
      }
      (p.role === "owner" ? owners : editors).push(email(p.emailAddress));
    }
    check(owners.length === 1 && file.shared === (editors.length > 0) &&
      new Set([...owners, ...editors]).size === file.permissions.length);
    return { file, owner: owners[0], editors: editors.sort() };
  }

  async function access() {
    const { file, owner, editors } = await permissions(id, "spreadsheet");
    check(file.title === title);
    if (target.approval === undefined) {
      check(editors.length === 0);
      return { owner, editors };
    }
    const approved = target.approval;
    check(owner === email(approved.owner) && Array.isArray(approved.editors) &&
      approved.editors.length > 0 && equal(editors, approved.editors.map(email).sort()));
    // Explicit null means Drive supplied no parent context. Trust only the
    // complete effective ACL checked above, without inferring grant provenance.
    if (file.parent_ids === null) return { owner, editors, parent: null };
    check(Array.isArray(file.parent_ids) && file.parent_ids.length === 1 &&
      typeof file.parent_ids[0] === "string" && file.parent_ids[0].trim());
    const parent = file.parent_ids[0];
    const folder = await permissions(parent, "folder");
    check(folder.owner === owner && folder.editors.length === 0);
    return { owner, editors, parent };
  }

  if (action === "preflight") {
    check(!apply);
    const acl = await access();
    vault.pin(acl);
    return { authorized: true, parentChecked: Boolean(acl.parent) };
  }

  async function metadata() {
    const acl = await access();
    vault.pin(acl);
    const book = await drive("get_spreadsheet_metadata", ss);
    check(book.spreadsheetId === id && book.properties.title === title);
    const tabs = book.sheets.filter(s => s.properties.title === tab);
    check(tabs.length === 1);
    const { sheetId, gridProperties: grid, sheetType } = tabs[0].properties;
    check(sheetType === "GRID" && Number.isInteger(sheetId) && grid.columnCount >= 9 &&
      grid.rowCount >= 2 && grid.rowCount <= 10000);
    return { sheetId, end: grid.rowCount, acl };
  }

  // Each block is bounded and anchored. Reject formulas, spill values and truncation.
  async function cells(sheetId, blocks) {
    const ranges = blocks.map(([r, c, w, h]) =>
      `'${tab}'!${String.fromCharCode(65 + c)}${r}:${String.fromCharCode(64 + c + w)}${r + h - 1}`);
    const book = await drive("get_spreadsheet_cells", {
      ...ss, ranges, cell_fields: "userEnteredValue,effectiveValue"
    });
    check(book.spreadsheetId === id && book.properties.title === title && book.sheets.length === 1);
    const sheet = book.sheets[0];
    check(sheet.properties.sheetId === sheetId && sheet.properties.title === tab &&
      sheet.data.length === blocks.length);
    return blocks.map(([r, c, w, h], i) => {
      const block = sheet.data[i];
      check((block.startRow ?? 0) === r - 1 && (block.startColumn ?? 0) === c);
      const rows = block.rowData ?? [];
      check(rows.length <= h);
      return rows.map(row => Array.from({ length: w }, (_, j) => {
        const cell = row.values?.[j];
        if (!cell?.userEnteredValue && !cell?.effectiveValue) return "";
        const value = cell.userEnteredValue?.stringValue;
        check(typeof value === "string" && !/^\s*=/.test(value) &&
          (!cell.effectiveValue || cell.effectiveValue.stringValue === value));
        return value;
      }));
    });
  }

  async function queue() {
    const { sheetId, end, acl } = await metadata();
    const [left, right] = await cells(sheetId, [[1, 0, 6, 1], [1, 7, 2, 1]]);
    check(equal(left[0], ["回報 ID", "提交時間", "資源 ID", "名稱", "網址", "問題類型"]) &&
      equal(right[0], ["處理狀態", "管理者備註"]));
    const columns = await cells(sheetId, [0, 2, 5, 7].map(c => [2, c, 1, end - 1]));
    const ids = new Set(), active = [];
    for (let i = 0; i < Math.max(...columns.map(col => col.length)); i++) {
      const [rid, resource, kind, state] = columns.map(col => col[i]?.[0] ?? "");
      if (!rid && !resource && !kind && !state) continue;
      check(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(rid)
        && !ids.has(rid.toLowerCase()));
      ids.add(rid.toLowerCase());
      if (["待修正", "處理中"].includes(state)) active.push({ rid, resource, kind, state, row: i + 2 });
    }
    return { sheetId, active, acl };
  }

  async function snapshot(q, entry) {
    const { rid, resource, kind, state, row } = entry;
    const [a, cf, hi] = await cells(q.sheetId, [[row, 0, 1, 1], [row, 2, 4, 1], [row, 7, 2, 1]]);
    check(a[0][0] === rid && cf[0][0] === resource && cf[0][3] === kind && hi[0][0] === state);
    return { id, title, acl: q.acl, sheetId: q.sheetId, rid, resource, kind, state,
      name: cf[0][1], url: cf[0][2], note: hi[0][1] };
  }

  function unique(q, e) {
    return e.resource && q.active.filter(x => x.resource === e.resource && x.kind === e.kind).length === 1;
  }

  if (action === "list") {
    check(!apply && (!("byId" in request) || request.byId));
    const q = await queue(), result = [];
    let skipped = 0;
    for (const e of q.active) {
      if (e.state !== (resume ? "處理中" : "待修正") || (request.byId && e.rid !== request.byId)) continue;
      const item = catalog.find(x => x.id === e.resource);
      if (!item || !unique(q, e) || !["連結失效", "內容錯誤", "分類不符"].includes(e.kind)) {
        skipped++;
        continue;
      }
      const s = await snapshot(q, e);
      const matches = s.name === item.title && s.url === item.url && item.url === item.source.url;
      const history = [...s.note.matchAll(/^\[YuBan [^\]\n]+\] pr #(\d+) ([a-f0-9]{40})$/gm)];
      if ((!matches && !(resume && history.length)) ||
          /測試|重複|\b(test|duplicate)\b/i.test([s.name, s.url, s.note].join(" "))) {
        skipped++;
        continue;
      }
      result.push({ slot: vault.save(s), resource: item.id, kind: e.kind, matches,
        previousPR: history.length ? Number(history.at(-1)[1]) : null });
    }
    return { result, skipped };
  }

  const old = vault.read(request.slot);
  check(old && old.id === id && old.title === title &&
    old.state === (action === "claim" ? "待修正" : "處理中"));
  const item = catalog.find(x => x.id === old.resource);
  check(item && (action !== "claim" || (item.url === old.url && item.title === old.name)));
  let state = "處理中", event;
  if (action === "check") {
    check(!apply);
    await locate(old);
    return { current: true };
  }
  if (action === "claim") {
    check(request.confirmed === true);
    event = "claim " + item.id;
  } else if (action === "fail") {
    check(["source", "risk", "tests", "push", "ci", "merge", "pages", "live", "access"].includes(request.reason));
    event = "fail " + request.reason;
  } else if (action === "pr") {
    check(positive(pr) && sha(head));
    event = `pr #${pr} ${head}`;
  } else {
    check(action === "done" && positive(pr) && positive(run) && sha(head) &&
      request.deployAuthorized === true && request.browserVerified === true);
    const last = [...old.note.matchAll(/^\[YuBan [^\]\n]+\] (pr #\d+ [a-f0-9]{40})$/gm)].at(-1);
    check(last?.[1] === `pr #${pr} ${head}`);
    // Only public identifiers from the catalog and independently checked GitHub inputs.
    const merge = await proof({ pr, run, head, resource: item.id });
    check(sha(merge));
    event = `done #${pr} ${merge} Pages ${run} yubanstudio.com verified`;
    state = "已修正";
  }

  async function locate(expected) {
    const q = await queue();
    const e = q.active.find(x => x.rid === old.rid);
    check(e && unique(q, e) && equal(await snapshot(q, e), expected));
    return e.row;
  }
  const row = await locate(old);
  if (!apply) return { dryRun: true, state };
  if (action !== "claim" && old.note.endsWith("] " + event)) return { unchanged: true };
  const note = old.note + (old.note ? "\n" : "") + `[YuBan ${new Date().toISOString()}] ${event}`;
  check(note.length <= 50000);
  check(equal(await access(), old.acl));
  await drive("batch_update_spreadsheet", { ...ss, requests: [{ updateCells: {
    start: { sheetId: old.sheetId, rowIndex: row - 1, columnIndex: 7 },
    rows: [{ values: [state, note].map(stringValue => ({ userEnteredValue: { stringValue } })) }],
    fields: "userEnteredValue"
  } }] });
  const updated = { ...old, state, note };
  if (state === "已修正") {
    // Closed rows disappear from the active queue. Recheck the exact written row.
    const q = await queue();
    check(equal(await snapshot(q, { ...updated, row }), updated));
  } else {
    await locate(updated);
  }
  vault.clear(request.slot);
  return { state, slot: state === "處理中" ? vault.save(updated) : null };
})
