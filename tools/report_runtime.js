// Codex connector runtime only. No private data in command strings, output or errors.
(async function run({ tools, store, load, root, target, request, connector }) {
  const prefix = "yuban-report:";
  const stop = () => { throw new Error("Stopped: check access and re-read before retry"); };
  const vault = {
    pin(acl) {
      const key = prefix + "permissions";
      const current = { id: target.id, title: target.title, acl };
      const pinned = load(key);
      if (pinned && JSON.stringify(pinned) !== JSON.stringify(current)) stop();
      if (!pinned) store(key, current);
    },
    save(snapshot) {
      const slot = (load(prefix + "count") || 0) + 1;
      store(prefix + "count", slot);
      store(prefix + slot, snapshot);
      return slot;
    },
    read(slot) { return Number.isSafeInteger(slot) ? load(prefix + slot) : null; },
    clear(slot) { store(prefix + slot, null); }
  };
  if (request.action === "clear") {
    for (let i = 1; i <= (load(prefix + "count") || 0); i++) vault.clear(i);
    store(prefix + "permissions", null);
    store("yuban-target", null);
    store("yuban-requested", null);
    return { cleared: true };
  }
  async function drive(name, args) {
    const response = await tools["mcp__codex_apps__google_drive_" + name](args);
    if (response.isError) stop();
    return response.structuredContent ?? JSON.parse(response.content[0].text);
  }
  async function command(cmd) {
    const result = await tools.exec_command({ cmd, workdir: root, max_output_tokens: 150000, yield_time_ms: 30000 });
    if (result.exit_code !== 0) stop();
    return result.output.trim();
  }
  async function proof({ pr, run, head, resource }) {
    if (!/^resource-[0-9a-f]{12}$/.test(resource) || !Number.isSafeInteger(pr) ||
        !Number.isSafeInteger(run) || !/^[0-9a-f]{40}$/.test(head)) stop();
    return command(`python tools/verify_report.py --pr ${pr} --run ${run} --head ${head} --resource ${resource}`);
  }
  try {
    const catalog = request.action === "preflight" ? [] : JSON.parse(await command("git show HEAD:website/data/sample-resources.json"));
    return await connector({ drive, vault, catalog, proof, target, request });
  } catch {
    stop();
  }
})
