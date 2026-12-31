const assert = require("node:assert/strict");
const { test } = require("node:test");
const { chromium, devices } = require("playwright");
const resources = require("../website/data/sample-resources.json");

const site = "http://127.0.0.1:8765";
const staging = process.env.YUBAN_STAGING_API;
if (staging && !/^https:\/\/yuban-helpful-staging\.[a-z0-9-]+\.workers\.dev$/.test(staging)) {
  throw new Error("Only the dedicated staging Worker is allowed");
}
const api = staging || "http://127.0.0.1:8787";

test("Worker and D1 enforce desired state and validate IDs", async () => {
  const browser = crypto.randomUUID();
  const id = resources[0].id;
  const ids = resources.slice(0, 2).map(resource => resource.id);
  const post = (path, body, origin = site) => fetch(api + path, {
    method: "POST", headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ browser, ...body }),
  });
  const options = await fetch(api + "/vote", {
    method: "OPTIONS",
    headers: { origin: site, "access-control-request-method": "POST",
      "access-control-request-headers": "content-type" },
  });
  assert.equal(options.status, 204);
  assert.equal(options.headers.get("access-control-allow-origin"), site);
  assert.equal(options.headers.get("access-control-allow-methods"), "POST");
  assert.equal(options.headers.get("access-control-allow-credentials"), null);
  const previewOrigin = "https://gitmaruneko.github.io";
  const preview = await post("/counts", { ids }, previewOrigin);
  assert.equal(preview.status, staging ? 200 : 403);
  assert.equal(preview.headers.get("access-control-allow-origin"), staging ? previewOrigin : null);
  const denied = await post("/counts", { ids }, "https://example.net");
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get("access-control-allow-origin"), null);
  const batch = await post("/counts", { ids: resources.slice(0, 100).map(r => r.id) });
  assert.equal(batch.headers.get("cache-control"), "no-store");
  assert.equal(batch.headers.get("set-cookie"), null);
  const rows = await batch.json();
  assert.equal(rows.length, Math.min(100, resources.length));
  for (const row of rows) assert.deepEqual(Object.keys(row).sort(), ["id", "total", "voted"]);
  const count = async () => (await (await post("/counts", { ids })).json()).find(r => r.id === id);
  const before = await count();
  assert.equal(before.voted, false);
  const vote = voted => post("/vote", { id, voted });
  const replies = await Promise.all([vote(true), vote(true)]);
  for (const reply of replies) assert.equal(reply.status, 200);
  assert.deepEqual(await count(), { id, total: before.total + 1, voted: true });
  const other = await post("/counts", { ids: [id], browser: crypto.randomUUID() });
  assert.deepEqual(await other.json(), [{ id, total: before.total + 1, voted: false }]);
  await vote(false);
  await vote(false);
  assert.deepEqual(await count(), before);
  // Allow for a rate-limit window boundary during the burst.
  let status;
  for (let i = 0; i < 41; i++) {
    status = (await vote(false)).status;
    if (status !== 200) break;
  }
  assert.equal(status, 429);
  assert.equal((await post("/vote", { id: "unknown", voted: true })).status, 400);
  assert.equal((await post("/vote", { id, voted: "false" })).status, 400);
  assert.equal((await post("/counts", { ids, browser: "invalid" })).status, 400);
  assert.equal((await post("/counts", { ids }, "https://example.org")).status, 403);
});

for (const device of ["Desktop Chrome", "Pixel 5"]) {
  test(device + " feedback and navigation", async t => {
    const browser = await chromium.launch({ channel: "chrome" });
    t.after(() => browser.close());
    const page = await browser.newPage(devices[device]);
    page.setDefaultTimeout(staging ? 15000 : 6000);
    await page.route("https://cdn.jsdelivr.net/**", route => route.abort());
    await page.route(/\/helpful\.mjs(\?.*)?$/, async route => {
      const response = await route.fetch();
      const body = (await response.text()).replace(/const endpoint = ".*";/, 'const endpoint = "' + api + '";');
      await route.fulfill({ response, body });
    });
    const batches = [];
    page.on("request", request => {
      if (request.url() === api + "/counts" && request.method() === "POST")
        batches.push(request.postDataJSON().ids);
    });
    await page.goto(site);
    const first = page.locator("#resultsGrid article").first();
    const title = first.locator("h3 a");
    const firstDetails = await first.locator(".detail-link").evaluate(link => link.href);
    const resource = resources.find(
      r => r.id === new URL(firstDetails).searchParams.get("id"));
    const button = first.locator(".helpful");
    const state = (pressed, root = first) =>
      root.locator('.helpful[aria-pressed="' + pressed + '"]').waitFor();
    await state(false);
    assert.equal(batches.length, 1);
    assert.equal(batches[0].length, 24);
    const total = Number((await button.innerText()).match(/\d+/)[0]);
    assert.equal(await button.innerText(), String(total));
    const icon = button.locator('svg[aria-hidden="true"]');
    assert.equal(await icon.evaluate(svg => getComputedStyle(svg).fill), "none");
    const target = await button.boundingBox();
    assert.ok(target.width >= 44 && target.height >= 44);
    assert.equal(await button.getAttribute("aria-label"), "👍 有幫助 " + total);
    await page.context().route(new URL(resource.url).href, route => route.fulfill({ body: "source" }));
    for (const view of ["list", "cards"]) {
      if (view === "cards") await page.locator('[data-view="cards"]').click();
      await state(view === "cards");
      assert.equal(await title.getAttribute("href"), resource.url);
      assert.equal(await title.getAttribute("target"), "_blank");
      assert.equal(await title.getAttribute("rel"), "noopener noreferrer");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      const [popup] = await Promise.all([page.waitForEvent("popup"), title.press("Enter")]);
      await popup.waitForLoadState();
      assert.equal(popup.url(), new URL(resource.url).href);
      assert.equal(await popup.evaluate(() => window.opener), null);
      await popup.close();
      await state(view === "cards");
      if (view === "list") {
        await button.press("Space");
        await state(true);
      }
      assert.equal(await button.innerText(), String(total + 1));
      assert.equal(await icon.evaluate(svg => getComputedStyle(svg).fill === getComputedStyle(svg).color), true);
      assert.equal(await button.evaluate(el => {
        const style = getComputedStyle(el);
        return style.borderWidth === "0px" && style.boxShadow === "none" &&
          style.backgroundColor === "rgba(0, 0, 0, 0)";
      }), true);
      assert.equal(await button.getAttribute("aria-label"), "👍 有幫助 " + (total + 1) + " · 已投票");
    }
    await page.reload();
    await state(true);
    await first.locator(".detail-link").press("Enter");
    await page.waitForURL(firstDetails);
    await state(true, page);
    assert.equal(await page.locator("#detailTitle").innerText(), resource.title);
    assert.equal(await page.locator(".helpful").innerText(), "👍 有幫助 " + (total + 1) + " · 已投票");
    const heading = await page.locator("#detailTitle").boundingBox();
    const feedback = await page.locator(".helpful").boundingBox();
    assert.ok(feedback.x >= heading.x + heading.width - 1);
    assert.ok(Math.abs(feedback.y + feedback.height / 2 - heading.y - heading.height / 2) < 2);
    assert.equal(await page.getByText("內容形式", { exact: true }).count(), 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.locator(".helpful").press("Enter");
    await state(false, page);
    assert.equal(await page.locator(".helpful").innerText(), "👍 有幫助 " + total);
    await page.goBack();
    await state(false);
    await page.route(api + "/vote", route => route.fulfill({ status: 503 }));
    await button.click();
    await first.getByText(/重新查詢/).waitFor();
    assert.equal(await button.getAttribute("aria-pressed"), null);
    await button.click();
    await state(false);
    await page.locator("#loadMore").click();
    assert.equal(await page.locator("#resultsGrid article").count(), 48);
    await page.locator("#q").fill(resource.title);
    await page.waitForFunction(() => document.querySelectorAll("#resultsGrid article").length === 1);
    await page.locator("#topic-filter").selectOption({ label: resource.topic }, { force: true });
    assert.equal(await title.innerText(), resource.title);

    await page.route(api + "/counts", route => route.abort());
    await page.reload();
    await first.getByText(/重新查詢/).waitFor();
    assert.equal(await title.getAttribute("href"), resource.url);
    const materials = devices[device].isMobile
      ? page.locator(".primary-nav").getByRole("link", { name: "學習素材" })
      : page.locator(".materials-link");
    await materials.click();
    const [download] = await Promise.all([
      page.waitForEvent("download"), page.locator("a[download]").first().click(),
    ]);
    assert.match(download.suggestedFilename(), /\.zip$/);
    assert.equal(await download.failure(), null);
  });
}

test("only the live custom domain uses production feedback", async t => {
  const chrome = await chromium.launch({ channel: "chrome" });
  t.after(() => chrome.close());
  const page = await chrome.newPage();
  const requests = [];
  // Simulate each public URL with local code and intercept all network traffic.
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.pathname === "/helpful.mjs") {
      return route.fulfill({ path: require.resolve("../website/helpful.mjs"), contentType: "text/javascript" });
    }
    if (url.pathname === "/counts") {
      requests.push(url.origin);
      return route.abort();
    }
    return route.fulfill({ contentType: "text/html", body: `
      <script type="module">
        import { helpfulButton, refreshFeedback } from "/helpful.mjs";
        document.body.append(helpfulButton({id:"sample",title:"Example"}));
        refreshFeedback();
      </script>` });
  });
  for (const [url, expected] of [
    ["https://yubanstudio.com/", "https://yuban-helpful.yubanstudio.workers.dev"],
    ["https://gitmaruneko.github.io/yuban-preview/", "https://yuban-helpful-staging.yubanstudio.workers.dev"],
    ["https://gitmaruneko.github.io/yuban/", null],
  ]) {
    requests.length = 0;
    await page.goto(url, { waitUntil: "networkidle" });
    assert.equal(await page.locator(".helpful").isDisabled(), !expected);
    assert.deepEqual(requests, expected ? [expected] : []);
  }
});
