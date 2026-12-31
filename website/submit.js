const ISSUE_URL = "https://github.com/gitmaruneko/yuban/issues/new";

function setReportMode(params) {
  document.querySelector("#reportDetails").hidden = false;
  document.querySelector("#submissionReason").required = true;
  document.querySelector("#privacyNote").textContent =
    "GitHub Issue 是公開頁面。請勿提交任何可識別個人身分、醫療或家庭隱私的內容。";
  document.querySelector("#breadcrumbLabel").textContent = "回報資源問題";
  document.querySelector("#pageTitle").textContent = "回報連結或內容問題";
  document.querySelector("#pageDescription").textContent =
    "告訴我們失效連結、內容更新或分類問題。送出後會前往 GitHub 建立公開回報。";
  document.querySelector("#reasonLabel").textContent = "發現什麼問題？ ＊";
  document.querySelector("#submissionReason").placeholder =
    "例如：連結失效、內容已改版、摘要與原文不符，或適用年齡需要調整。";
  document.querySelector("#submitButton").textContent = "前往 GitHub 送出回報";
  document.querySelector("#resourceTitle").value = params.get("title") || "";
  document.querySelector("#resourceUrl").value = params.get("url") || "";
  document.title = "回報資源問題｜育伴 YuBan";
}

function buildReportIssue(formData) {
  const title = formData.get("title").trim();
  const resourceUrl = formData.get("url").trim();
  const age = formData.get("age");
  const type = formData.get("type");
  const reason = formData.get("reason").trim();

  const issueTitle = `[資源回報] ${title}`;
  const body = [
    "## 問題資源",
    "",
    `- 資源名稱：${title}`,
    `- 原始網址：${resourceUrl}`,
    `- 適用年齡：${age}`,
    `- 內容類型：${type}`,
    "",
    "## 問題說明",
    "",
    reason,
    "",
    "---",
    "由育伴 MVP 網站表單產生。請勿在公開 Issue 留下個人敏感資訊。",
  ].join("\n");

  const issueParams = new URLSearchParams({ title: issueTitle, body });
  return `${ISSUE_URL}?${issueParams.toString()}`;
}

function validResourceUrl(value) {
  if (!/^https?:\/\/[^/]/i.test(value) || /[\\\s]/.test(value)) return false;
  try {
    const parsed = new URL(value);
    return Boolean(parsed.hostname) && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

function fieldError(field) {
  const value = field.value.trim();
  if (!value) {
    return { title: "請填寫資源名稱。", url: "請填寫資源網址。", reason: "請填寫問題說明。" }[field.name];
  }
  if (field.name === "url" && !validResourceUrl(value)) {
    return "請輸入有效的 http 或 https 網址。";
  }
  return "";
}

function showError(field, message) {
  const hint = document.getElementById(field.id + "Error");
  hint.textContent = message;
  hint.hidden = !message;
  field.setAttribute("aria-invalid", String(Boolean(message)));
}

async function sendRecommendation(endpoint, data) {
  const receiver = new URL(endpoint);
  if (receiver.origin !== "https://script.google.com" || !/^\/macros\/s\/[\w-]+\/exec$/.test(receiver.pathname)) {
    throw new Error("Missing Apps Script deployment");
  }

  const response = await fetch(receiver, {
    method: "POST",
    headers: { Accept: "application/json" },
    body: new URLSearchParams(data),
    credentials: "omit",
    signal: AbortSignal.timeout(30000),
  });
  const receipt = response.ok && await response.json();
  if (receipt.ok !== true || receipt.id !== data.id) {
    throw new Error("Submission not confirmed");
  }
}

(function initializeSubmissionForm() {
  const params = new URLSearchParams(window.location.search);
  const isReport = params.get("mode") === "report";
  if (isReport) setReportMode(params);

  const form = document.querySelector("#submissionForm");
  const status = document.querySelector("#formStatus");
  const button = document.querySelector("#submitButton");
  const dialog = document.querySelector("#receipt");
  dialog.querySelector("button").addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => button.focus());
  let pending;
  const required = form.querySelectorAll("[required]");

  form.addEventListener("input", ({ target }) => {
    if (target.required) showError(target, "");
    if (!button.disabled) status.textContent = "";
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (button.disabled) return;
    status.textContent = "";
    status.classList.remove("is-error");
    required.forEach((field) => showError(field, fieldError(field)));
    const invalid = form.querySelector('[aria-invalid="true"]');
    if (invalid) {
      invalid.focus();
      return;
    }

    const data = new FormData(form);
    if (isReport) {
      status.textContent = "正在前往 GitHub，你仍可在送出前修改內容。";
      window.location.assign(buildReportIssue(data));
      return;
    }

    const fields = {
      title: data.get("title").trim(),
      url: data.get("url").trim(),
      reason: data.get("reason").trim().replace(/\r\n?/g, "\n"),
    };
    for (const control of form.elements) control.disabled = true;
    status.textContent = "送出中…";
    try {
      if (!pending || Object.keys(fields).some((key) => pending[key] !== fields[key])) {
        pending = { ...fields, id: crypto.randomUUID() };
      }
      await sendRecommendation(form.dataset.endpoint, pending);
    } catch {
      status.classList.add("is-error");
      status.textContent = "目前無法送出，請稍後再試。";
      return;
    } finally {
      for (const control of form.elements) control.disabled = false;
    }

    pending = null;
    form.reset();
    status.textContent = "";
    dialog.querySelector("#receiptName").textContent = fields.title;
    dialog.querySelector("#receiptUrl").textContent = fields.url;
    dialog.querySelector("#receiptReason").textContent = fields.reason || "未填寫";
    dialog.showModal();
  });
  button.disabled = false;
})();
