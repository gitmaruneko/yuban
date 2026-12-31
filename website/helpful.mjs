// Local development stays offline unless a test explicitly supplies an endpoint.
const endpoint = "";
const productionApi = "https://yuban-helpful.yubanstudio.workers.dev";
const stagingApi = "https://yuban-helpful-staging.yubanstudio.workers.dev";

function feedbackOrigin() {
  if (location.origin === "https://yubanstudio.com") return productionApi;
  if (location.origin === "https://gitmaruneko.github.io" &&
      location.pathname.startsWith("/yuban-preview/")) return stagingApi;
  return endpoint;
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

function thumbIcon() {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", [
    "M3 10h3v11H3a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1Z",
    "M9 10c2-2 3-4 3.5-7a1.2 1.2 0 0 1 1.6-1c2.5.8 2.2 4 1.3 7H20",
    "a2 2 0 0 1 2 2.5l-1.8 7.2a3 3 0 0 1-3 2.3H9Z",
  ].join(" "));
  svg.append(path);
  return svg;
}

function setLabel(button, value, voted = false) {
  const full = "👍 有幫助 " + value + (voted ? " · 已投票" : "");
  if (button.classList.contains("helpful-compact")) {
    button.querySelector("span").textContent = value;
    button.setAttribute("aria-label", full);
  } else {
    button.textContent = full;
  }
}

function display(button, row) {
  button.removeAttribute("aria-disabled");
  if (row) {
    button.setAttribute("aria-pressed", String(row.voted));
    setLabel(button, row.total, row.voted);
  } else {
    button.removeAttribute("aria-pressed");
    setLabel(button, "· 重新查詢");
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

export function helpfulButton(resource, { compact = false } = {}) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "helpful";
  if (compact) {
    button.classList.add("helpful-compact");
    button.append(thumbIcon(), document.createElement("span"));
  }
  button.dataset.helpful = resource.id;
  button.title = "「" + resource.title + "」匿名回饋，再按一次可取消";
  button.setAttribute("aria-description", button.title);
  button.disabled = !api;
  setLabel(button, api ? "…" : "· 暫停使用");
  button.setAttribute("aria-disabled", "true");
  button.addEventListener("click", () => {
    if (pending.has(resource.id)) return;
    button.setAttribute("aria-live", "polite");
    const pressed = button.getAttribute("aria-pressed");
    button.setAttribute("aria-disabled", "true");
    setLabel(button, "…");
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
