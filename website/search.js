import { helpfulButton, refreshFeedback } from "./helpful.mjs?v=20261231-5";
import {
  filterResources,
  getVisibleResources,
  normalizeResource,
  RESULTS_PAGE_SIZE,
  searchResources,
  TAIWAN_REGIONS,
} from "./search-utils.mjs";

const RESOURCE_DATA_URL = "data/sample-resources.json";
const SUPPORT_CONFIG_URL = "data/support-config.json";
const FUSE_MODULE_URL = "https://cdn.jsdelivr.net/npm/fuse.js@7.5.0/dist/fuse.min.mjs";

const collator = new Intl.Collator("zh-Hant");
let FuseSearch = null;

function createElement(tagName, className, text) {
  const element = document.createElement(tagName);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function getStatus(resource) {
  const verified = resource.ai_summary_status === "verified";
  return {
    label: verified ? "人工核實" : "AI 整理・待人工核實",
    className: verified ? "verified" : "draft",
  };
}

function appendMetaItem(list, label, value) {
  const item = createElement("div", "resource-meta-item");
  item.append(createElement("dt", "", label), createElement("dd", "", value));
  list.append(item);
}

function resourceTitle(resource) {
  const title = createElement("h3", "resource-title");
  const link = createElement("a", "", resource.title);
  if (/^https?:\/\//i.test(resource.url)) {
    link.href = resource.url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.setAttribute("aria-label", resource.title + "（另開新分頁）");
  }
  title.append(link);
  return title;
}

function resourceActions(resource) {
  const actions = createElement("div", "resource-actions");
  const detailLink = createElement("a", "detail-link", "查看詳情");
  detailLink.href = `resource.html?id=${encodeURIComponent(resource.id)}`;
  detailLink.setAttribute("aria-label", `查看詳情：「${resource.title}」`);
  actions.append(detailLink, helpfulButton(resource, { compact: true }));
  return actions;
}

function renderResourceCard(resource) {
  const article = createElement("article", "resource-card");
  const top = createElement("div", "resource-card-top");
  const topic = createElement("span", "topic-label", resource.topic_group);
  const status = getStatus(resource);
  const statusBadge = createElement("span", `status-badge ${status.className}`, status.label);
  top.append(topic, statusBadge);

  const title = resourceTitle(resource);
  const summary = createElement("p", "resource-summary", resource.summary);
  const meta = createElement("dl", "resource-meta");
  appendMetaItem(meta, "適用", resource.age_label);
  appendMetaItem(meta, "來源", resource.source.name);
  appendMetaItem(meta, "形式", resource.type_label);

  const tags = createElement("ul", "tag-list");
  tags.setAttribute("aria-label", "關鍵標籤");
  resource.tags.slice(0, 4).forEach((tag) => {
    tags.append(createElement("li", "", tag));
  });

  const footer = createElement("div", "resource-card-footer");
  const sourceType = createElement("span", "source-type", resource.source.type);
  footer.append(sourceType, resourceActions(resource));

  article.append(top, title, summary, meta, tags, footer);
  return article;
}

function renderResourceListItem(resource) {
  const article = createElement("article", "resource-list-item");
  const status = getStatus(resource);
  const title = resourceTitle(resource);
  const summary = createElement("p", "resource-summary", resource.summary);
  const meta = createElement("dl", "resource-list-meta");
  appendMetaItem(meta, "適用", resource.age_label);
  appendMetaItem(meta, "主題", resource.topic);
  appendMetaItem(meta, "來源", resource.source.name);
  const statusItem = createElement("div", "resource-meta-item");
  statusItem.append(
    createElement("dt", "visually-hidden", "核實狀態"),
    createElement("dd", `status-badge ${status.className}`, status.label),
  );
  meta.append(statusItem);
  article.append(title, summary, meta, resourceActions(resource));
  return article;
}

function populateSelect(select, values) {
  [...new Set(values)].sort(collator.compare).forEach((value) => {
    const option = createElement("option", "", value);
    option.value = value;
    select.append(option);
  });
}

function getValues(resources, field) {
  return resources.flatMap((resource) => resource[field] || []);
}

async function initializeSupport() {
  const section = document.querySelector("#supportSection");
  try {
    const response = await fetch(SUPPORT_CONFIG_URL);
    if (!response.ok) throw new Error(`Support config request failed: ${response.status}`);
    const config = await response.json();
    const provider = config.providers?.find(
      (item) => item.enabled && item.type === "qr_code" && item.qr_code_url,
    );
    if (!config.enabled || !provider) return;

    document.querySelector("#supportMessage").textContent = config.message;
    document.querySelector("#supportQr").src = provider.qr_code_url;
    document.querySelector("#supportProvider").textContent = `使用${provider.name}掃描贊助`;
    section.hidden = false;
  } catch (error) {
    console.error(error);
  }
}

initializeSupport();

function debounce(callback, delay) {
  let timeoutId;
  return (...args) => {
    window.clearTimeout(timeoutId);
    timeoutId = window.setTimeout(() => callback(...args), delay);
  };
}

async function loadResources() {
  const response = await fetch(RESOURCE_DATA_URL);
  if (!response.ok) throw new Error(`Resource request failed: ${response.status}`);
  const resources = await response.json();
  if (!Array.isArray(resources)) throw new Error("Resource data is not an array");
  return resources.map(normalizeResource);
}

async function loadSearchEngine() {
  try {
    const fuseModule = await import(FUSE_MODULE_URL);
    FuseSearch = fuseModule.default;
  } catch (error) {
    console.warn("Fuse.js could not be loaded; using basic keyword matching.", error);
  }
}

(async function initializeSearch() {
  const form = document.querySelector("#searchForm");
  const queryInput = document.querySelector("#q");
  const topicSelect = document.querySelector("#topic-filter");
  const sourceSelect = document.querySelector("#source-filter");
  const typeSelect = document.querySelector("#type-filter");
  const regionSelect = document.querySelector("#region-filter");
  const categorySelect = document.querySelector("#category-filter");
  const originSelect = document.querySelector("#origin-filter");
  const languageSelect = document.querySelector("#language-filter");
  const resetButton = document.querySelector("#resetFilters");
  const moreFilters = document.querySelector("#moreFilters");
  const filterCount = document.querySelector("#filterCount");
  const resultsGrid = document.querySelector("#resultsGrid");
  const resultsSummary = document.querySelector("#resultsSummary");
  const loadError = document.querySelector("#loadError");
  const searchEngineNote = document.querySelector("#searchEngineNote");
  const loadMoreWrap = document.querySelector("#loadMoreWrap");
  const loadMoreButton = document.querySelector("#loadMore");
  const viewButtons = [...document.querySelectorAll("[data-view]")];
  let viewMode = "list";
  let visibleCount = RESULTS_PAGE_SIZE;

  let resources;
  try {
    resources = await loadResources();
  } catch (error) {
    console.error(error);
    resultsGrid.replaceChildren();
    resultsGrid.setAttribute("aria-busy", "false");
    resultsGrid.hidden = true;
    loadError.hidden = false;
    resultsSummary.textContent = "資源載入失敗";
    return;
  }

  loadSearchEngine().then(() => {
    if (FuseSearch) {
      searchEngineNote.textContent = "支援錯字與近似詞搜尋";
      renderResults();
    }
  });

  populateSelect(topicSelect, resources.map((resource) => resource.topic));
  populateSelect(sourceSelect, resources.map((resource) => resource.source.type));
  populateSelect(typeSelect, resources.map((resource) => resource.type));
  populateSelect(regionSelect, ["全國", ...TAIWAN_REGIONS, ...getValues(resources, "regions")]);
  populateSelect(categorySelect, getValues(resources, "resource_categories"));
  populateSelect(originSelect, resources.map((resource) => resource.origin_region));
  populateSelect(languageSelect, getValues(resources, "languages"));

  document.querySelector("#resourceCount").textContent = resources.length;
  document.querySelector("#sourceTypeCount").textContent = new Set(
    resources.map((resource) => resource.source.type),
  ).size;
  document.querySelector("#verifiedRate").textContent = Math.round(
    (resources.filter((resource) => resource.ai_summary_status === "verified").length /
      resources.length) *
      100,
  );
  searchEngineNote.textContent = "使用基本關鍵字搜尋";

  const initialParams = new URLSearchParams(window.location.search);
  queryInput.value = initialParams.get("q") || "";
  topicSelect.value = initialParams.get("topic") || "";
  sourceSelect.value = initialParams.get("source") || "";
  typeSelect.value = initialParams.get("type") || "";
  regionSelect.value = initialParams.get("region") || "";
  categorySelect.value = initialParams.get("category") || "";
  originSelect.value = initialParams.get("origin") || "";
  languageSelect.value = initialParams.get("language") || "";
  const requestedAge = initialParams.get("age") || "";
  const ageRadio = form.querySelector(`input[name="age"][value="${CSS.escape(requestedAge)}"]`);
  if (ageRadio) ageRadio.checked = true;
  if (
    topicSelect.value ||
    sourceSelect.value ||
    typeSelect.value ||
    regionSelect.value ||
    categorySelect.value ||
    originSelect.value ||
    languageSelect.value
  ) moreFilters.open = true;

  function getState() {
    return {
      query: queryInput.value.trim(),
      age: new FormData(form).get("age") || "",
      topic: topicSelect.value,
      source: sourceSelect.value,
      type: typeSelect.value,
      region: regionSelect.value,
      category: categorySelect.value,
      origin: originSelect.value,
      language: languageSelect.value,
    };
  }

  function updateUrl(state) {
    const params = new URLSearchParams();
    if (state.query) params.set("q", state.query);
    if (state.age) params.set("age", state.age);
    if (state.topic) params.set("topic", state.topic);
    if (state.source) params.set("source", state.source);
    if (state.type) params.set("type", state.type);
    if (state.region) params.set("region", state.region);
    if (state.category) params.set("category", state.category);
    if (state.origin) params.set("origin", state.origin);
    if (state.language) params.set("language", state.language);
    const queryString = params.toString();
    const nextUrl = `${window.location.pathname}${queryString ? `?${queryString}` : ""}#explore`;
    window.history.replaceState(null, "", nextUrl);
  }

  function renderResults(resetVisibleCount = false) {
    if (resetVisibleCount) visibleCount = RESULTS_PAGE_SIZE;
    const state = getState();
    const filtered = filterResources(resources, state);
    const results = searchResources(filtered, state.query, FuseSearch);
    const visibleResults = getVisibleResources(results, visibleCount);

    resultsGrid.replaceChildren();
    if (results.length) {
      resultsGrid.classList.toggle("is-list", viewMode === "list");
      resultsGrid.classList.toggle("is-cards", viewMode === "cards");
      visibleResults.forEach((resource) =>
        resultsGrid.append(
          viewMode === "list" ? renderResourceListItem(resource) : renderResourceCard(resource),
        ),
      );
      refreshFeedback();
      resultsSummary.textContent = state.query
        ? `顯示 ${visibleResults.length} / ${results.length} 筆與「${state.query}」相關的資源`
        : `顯示 ${visibleResults.length} / ${results.length} 筆資源`;
      loadMoreWrap.hidden = visibleResults.length >= results.length;
    } else {
      const emptyState = createElement("div", "empty-state");
      emptyState.append(
        createElement("p", "empty-symbol", "沒有符合條件的資源"),
        createElement("p", "", "試著縮短關鍵字，或清除部分篩選條件。"),
      );
      const clearButton = createElement("button", "button secondary", "清除搜尋條件");
      clearButton.type = "button";
      clearButton.addEventListener("click", resetAll);
      emptyState.append(clearButton);
      resultsGrid.append(emptyState);
      resultsSummary.textContent = "找不到符合條件的資源";
      loadMoreWrap.hidden = true;
    }

    resultsGrid.setAttribute("aria-busy", "false");
    const advancedCount = [
      state.topic,
      state.source,
      state.type,
      state.region,
      state.category,
      state.origin,
      state.language,
    ].filter(Boolean).length;
    filterCount.textContent = advancedCount;
    filterCount.hidden = advancedCount === 0;
    updateUrl(state);
  }

  function resetAll() {
    form.reset();
    moreFilters.open = false;
    renderResults(true);
    queryInput.focus();
  }

  const renderAfterTyping = debounce(renderResults, 180);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    renderResults(true);
  });
  queryInput.addEventListener("input", () => renderAfterTyping(true));
  form.querySelectorAll('input[name="age"]').forEach((radio) => {
    radio.addEventListener("change", () => renderResults(true));
  });
  [
    topicSelect,
    sourceSelect,
    typeSelect,
    regionSelect,
    categorySelect,
    originSelect,
    languageSelect,
  ].forEach((select) => {
    select.addEventListener("change", () => renderResults(true));
  });
  resetButton.addEventListener("click", resetAll);
  loadMoreButton.addEventListener("click", () => {
    visibleCount += RESULTS_PAGE_SIZE;
    renderResults();
  });
  viewButtons.forEach((button) => {
    button.addEventListener("click", () => {
      viewMode = button.dataset.view;
      viewButtons.forEach((item) => {
        const active = item === button;
        item.classList.toggle("is-active", active);
        item.setAttribute("aria-pressed", String(active));
      });
      renderResults();
    });
  });

  renderResults(true);
})();
