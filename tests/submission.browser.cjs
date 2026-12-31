const assert = require("node:assert/strict");
const { test } = require("node:test");
const { chromium, devices } = require("playwright");

const pageUrl = "http://127.0.0.1:8765/submit.html";
const endpoint = "https://script.google.com/macros/s/test/exec";
const failure = "目前無法送出，請稍後再試。";
const success = "已收到你的推薦，謝謝你分享！我們會確認資源內容，再決定是否收錄。";

for (const device of ["Desktop Chrome", "Pixel 5"]) {
  test(device, async (t) => {
    const browser = await chromium.launch({ channel: "chrome" });
    t.after(() => browser.close());
    const page = await browser.newPage(devices[device]);
    page.setDefaultTimeout(4000);
    const requests = [];
    let respond;
    await page.route(endpoint, (route) => {
      requests.push(route.request());
      return respond(route);
    });
    await page.goto(pageUrl);
    assert.equal(await page.locator(".nav-cta").innerText(), "提交資源");
    assert.equal(await page.locator("h1").innerText(), "推薦育兒資源");
    assert.doesNotMatch(await page.locator("main").innerText(), /GitHub/);
    const form = page.locator("form");
    const dialog = page.getByRole("dialog", { name: "送出成功 待審核" });
    const title = page.locator("#resourceTitle");
    const url = page.locator("#resourceUrl");
    const button = page.getByRole("button", { name: "送出推薦" });
    const status = (text) => page.getByText(text, { exact: true }).waitFor();

    await form.evaluate((el) => el.dataset.endpoint = "");
    await title.fill("   ");
    await title.press("Enter");
    assert.ok(await title.evaluate((el) => el === document.activeElement));
    assert.equal(await page.locator(".form-error:visible").count(), 2);
    await title.fill("  [TEST] 育伴  ");
    for (const invalid of ["bad", "ftp://example.org", "https://", "https:///bad", "http://a b"]) {
      await url.fill(invalid);
      await button.click();
      assert.ok(await page.locator("#resourceUrlError").isVisible());
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await url.fill("http://example.org/article");
    await button.click();
    await status(failure);
    assert.equal(requests.length, 0);

    await form.evaluate((el, value) => el.dataset.endpoint = value, endpoint);
    let release;
    const pending = new Promise((resolve) => {
      respond = (route) => {
        release = () => route.fulfill({ status: 503 });
        resolve();
      };
    });
    if (device === "Pixel 5") await button.tap();
    else await button.press("Enter");
    await pending;
    assert.ok(await button.isDisabled());
    await form.evaluate((el) => el.requestSubmit());
    await release();
    await status(failure);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].method(), "POST");
    const payload = (i) => Object.fromEntries(new URLSearchParams(requests.at(i).postData()));
    assert.equal(payload(0).title, "[TEST] 育伴");
    assert.equal(payload(0).reason, "");
    assert.equal(await url.inputValue(), "http://example.org/article");
    assert.equal(await form.locator("select:visible").count(), 0);
    respond = (route) => route.fulfill({ json: { ok: true, id: "wrong" } });
    await button.click();
    await status(failure);
    assert.deepEqual(payload(1), payload(0));
    await url.fill("https://example.org/page?a=1&b=2");
    const reason = page.locator("#submissionReason");
    await reason.fill("測試原因");
    for (const reply of [
      (route) => route.abort(),
      (route) => route.fulfill({ json: { ok: false } }),
      (route) => route.fulfill({ body: "<html>login</html>" }),
    ]) {
      respond = reply;
      await button.click();
      await status(failure);
      assert.equal(await dialog.isVisible(), false);
      assert.equal(await reason.inputValue(), "測試原因");
      assert.ok(await button.isEnabled());
    }
    respond = (route) => route.fulfill({ json: { ok: true, id: payload(-1).id } });
    await button.click();
    await status(success);
    assert.ok(await dialog.isVisible());
    assert.deepEqual(await dialog.locator("dd").allTextContents(), [
      "[TEST] 育伴", "https://example.org/page?a=1&b=2", "測試原因",
    ]);
    assert.equal(requests.length, 6);
    assert.notEqual(payload(2).id, payload(0).id);
    assert.equal(payload(2).reason, "測試原因");
    assert.equal(payload(2).url, "https://example.org/page?a=1&b=2");
    for (const i of [3, 4, 5]) assert.deepEqual(payload(i), payload(2));
    assert.equal(page.url(), pageUrl);
    assert.equal(page.context().pages().length, 1);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.equal(await title.inputValue(), "");
    await dialog.getByRole("button", { name: "我知道了" }).click();
    await dialog.waitFor({ state: "hidden" });
    assert.ok(await button.evaluate((el) => el === document.activeElement));

    const longUrl = "https://example.org/" + "a".repeat(250);
    await title.fill("<b>第二筆</b>");
    await url.fill(longUrl);
    await button.click();
    await dialog.waitFor();
    assert.deepEqual(await dialog.locator("dd").allTextContents(), ["<b>第二筆</b>", longUrl, "未填寫"]);
    assert.ok(await dialog.locator("dl").evaluate((el) => el.scrollWidth <= el.clientWidth));
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });

    const resource = require("../website/data/sample-resources.json")[0];
    await page.goto(new URL("resource.html?id=" + resource.id, pageUrl).href);
    await page.locator('#reportResource[href*="resourceId"]').click();
    await form.evaluate((el, value) => el.dataset.endpoint = value, endpoint);
    assert.equal(await title.inputValue(), resource.title);
    assert.equal(await url.inputValue(), resource.url);
    const send = page.getByRole("button", { name: "送出回報" });
    await send.click();
    await status("請選擇問題類型。");
    await page.selectOption("#issueType", "連結失效");
    await reason.fill("失效");
    respond = (route) => route.fulfill({ json: { ok: true, id: payload(-1).reportId } });
    await reason.press("Tab");
    await page.keyboard.press("Enter");
    await status(failure);
    const sent = payload(-1);
    assert.equal(sent.kind, "report");
    assert.equal(sent.resourceId, resource.id);
    assert.equal(sent.issueType, "連結失效");
    assert.ok(sent.reportId && !("id" in sent));
    assert.equal(await reason.inputValue(), "失效");
    assert.equal(await page.locator("dialog").isVisible(), false);
    respond = (route) => route.fulfill({ json: { ok: true, kind: "report", id: sent.reportId } });
    await send.click();
    await status("已收到你的回報，謝謝你！");
    assert.deepEqual(payload(-1), sent);
  });
}
