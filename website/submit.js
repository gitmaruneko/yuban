function setReportMode(params) {
  document.querySelector("#reportDetails").hidden = false;
  document.querySelector("#submissionReason").required = true;
  document.querySelector("#privacyNote").textContent =
    "回報僅供管理者檢視。請勿填寫姓名、Email 或孩子個資。請勿提交任何可識別個人身分、醫療或家庭隱私的內容。";
  document.querySelector("#breadcrumbLabel").textContent = "回報資源問題";
  document.querySelector("#pageTitle").textContent = "回報問題";
  document.querySelector("#pageDescription").textContent =
    "告訴我們失效連結、內容更新或分類問題。無須登入即可送出回報。";
  document.querySelector("#reasonLabel").textContent = "補充說明 ＊";
  document.querySelector("#submissionReason").placeholder =
    "例如：連結失效、內容已改版、摘要與原文不符，或適用年齡需要調整。";
  document.querySelector("#submitButton").textContent = "送出回報";
  document.querySelector("#resourceTitle").value = params.get("title") || "";
  document.querySelector("#resourceUrl").value = params.get("url") || "";
  document.querySelector("#issueType").required = true;
  document.querySelector("#receiptTitle small").textContent = "待處理";
  document.querySelector("#receiptMessage").textContent = "已收到你的回報，謝謝你！";
  document.querySelector("#receiptReasonLabel").textContent = "補充說明";
  document.title = "回報資源問題｜育伴 YuBan";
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
    return { issueType: "請選擇問題類型。", title: "請填寫資源名稱。", url: "請填寫資源網址。", reason: "請填寫問題說明。" }[field.name];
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

async function sendSubmission(endpoint, data) {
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
  if (receipt.ok !== true || receipt.id !== (data.reportId || data.id) || (data.kind && receipt.kind !== data.kind)) {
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
    const fields = {
      title: data.get("title").trim(),
      url: data.get("url").trim(),
      reason: data.get("reason").trim().replace(/\r\n?/g, "\n"),
    };
    if (isReport) {
      fields.kind = "report";
      const unchanged = fields.title === params.get("title") && fields.url === params.get("url");
      fields.resourceId = unchanged ? params.get("resourceId") || "" : "";
      fields.issueType = data.get("issueType");
    }
    for (const control of form.elements) control.disabled = true;
    status.textContent = "送出中…";
    try {
      if (!pending || Object.keys(fields).some((key) => pending[key] !== fields[key])) {
        // A legacy receiver requires id. Never send it for a report.
        pending = { ...fields, [isReport ? "reportId" : "id"]: crypto.randomUUID() };
      }
      await sendSubmission(form.dataset.endpoint, pending);
    } catch {
      status.classList.add("is-error");
      status.textContent = "目前無法送出，請稍後再試。";
      return;
    } finally {
      for (const control of form.elements) control.disabled = false;
    }

    pending = null;
    form.reset();
    if (isReport) setReportMode(params);
    status.textContent = "";
    dialog.querySelector("#receiptName").textContent = fields.title;
    dialog.querySelector("#receiptUrl").textContent = fields.url;
    dialog.querySelector("#receiptReason").textContent = fields.reason || "未填寫";
    dialog.showModal();
  });
  button.disabled = false;
})();
