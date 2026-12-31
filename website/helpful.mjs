// Local development stays offline unless a test explicitly supplies an endpoint.
const endpoint = "";
const productionApi = "https://yuban-helpful.yubanstudio.workers.dev";
const stagingApi = "https://yuban-helpful-staging.yubanstudio.workers.dev";

function feedbackOrigin() {
  if (location.origin !== "https://gitmaruneko.github.io") return endpoint;
  if (location.pathname.startsWith("/yuban-preview/")) return stagingApi;
  if (location.pathname.startsWith("/yuban/")) return productionApi;
  return "";
}

const api = feedbackOrigin();
const storageKey = "yuban.helpful.browser.v1:" + api;
const pending = new Map();

function browserId() {
  let id = localStorage.getItem(storageKey);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(storageKey, id);
  }
  return id;
}

async function request(ids, voted) {
  const reading = voted === undefined;
  const payload = reading ? { ids } : { id: ids[0], voted };
  const response = await fetch(api + (reading ? "/counts" : "/vote"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "omit",
    referrerPolicy: "no-referrer",
    redirect: "error",
    signal: AbortSignal.timeout(8000),
    body: JSON.stringify({ browser: browserId(), ...payload }),
  });
  if (!response.ok) throw new Error("Feedback unavailable");
  const rows = await response.json();
  if (!Array.isArray(rows) || rows.length !== ids.length ||
      rows.some(row => !ids.includes(row.id) || !Number.isSafeInteger(row.total) ||
        row.total < Number(row.voted) || typeof row.voted !== "boolean" ||
        (!reading && row.voted !== voted))) throw new Error("Invalid feedback");
  const result = new Map(rows.map(row => [row.id, row]));
  if (result.size !== ids.length) throw new Error("Duplicate feedback");
  return result;
}

function display(button, row) {
  button.removeAttribute("aria-disabled");
  if (row) {
    button.setAttribute("aria-pressed", String(row.voted));
    button.textContent = "👍 有幫助 " + row.total + (row.voted ? " · 已投票" : "");
  } else {
    button.removeAttribute("aria-pressed");
    button.textContent = "👍 有幫助 · 重新查詢";
  }
}

// Associate each resource with its latest request, even across view changes.
async function update(ids, voted) {
  const operation = request(ids, voted);
  for (const id of ids) pending.set(id, operation);
  const rows = await operation.catch(() => null);
  const current = new Set(ids.filter(id => pending.get(id) === operation));
  for (const id of current) pending.delete(id);
  for (const button of document.querySelectorAll("[data-helpful]")) {
    const id = button.dataset.helpful;
    if (current.has(id)) display(button, rows?.get(id));
  }
}

export function helpfulButton(resource) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "helpful";
  button.dataset.helpful = resource.id;
  button.title = "「" + resource.title + "」匿名回饋，再按一次可取消";
  button.setAttribute("aria-description", button.title);
  button.disabled = !api;
  button.textContent = api ? "👍 有幫助 …" : "👍 有幫助 · 暫停使用";
  button.setAttribute("aria-disabled", "true");
  button.addEventListener("click", () => {
    if (pending.has(resource.id)) return;
    button.setAttribute("aria-live", "polite");
    const pressed = button.getAttribute("aria-pressed");
    button.setAttribute("aria-disabled", "true");
    button.textContent = "👍 有幫助 …";
    update([resource.id], pressed === null ? undefined : pressed !== "true");
  });
  return button;
}

export function refreshFeedback() {
  if (!api) return;
  const ids = Array.from(document.querySelectorAll("[data-helpful]"), b => b.dataset.helpful)
    .filter(id => !pending.has(id));
  for (let i = 0; i < ids.length; i += 100) update(ids.slice(i, i + 100));
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refreshFeedback();
});
window.addEventListener("pageshow", event => {
  if (event.persisted) refreshFeedback();
});
