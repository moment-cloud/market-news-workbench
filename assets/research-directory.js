"use strict";

const sources = window.researchSources;
const directory = document.querySelector("#source-list");
const search = document.querySelector("#source-search");
const prioritySelect = document.querySelector("#source-priority");
const count = document.querySelector("#result-count");
const categoryButtons = [...document.querySelectorAll("button[data-category]")];
const copyDialog = document.querySelector("#copy-dialog");
const copyAddress = document.querySelector("#copy-address");
const copyOpen = document.querySelector("#copy-open");
const directLinks = true;

const categoryColors = {
  公告: "blue",
  专业资讯: "purple",
  股吧社区: "green",
  大型社媒: "gold",
};
const priorityColors = {
  优先试采: "priority-primary",
  并行对照: "priority-parallel",
  备选: "priority-backup",
  后续评估: "priority-later",
};

let category = "";

function element(tag, className, label) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (label) node.textContent = label;
  return node;
}

function copyButton(label, url, copyFirst = false) {
  const copy = element("button", "copy-link", copyFirst ? label + " · 复制网址" : "复制网址");
  copy.type = "button";
  copy.setAttribute("aria-label", "复制网址 · " + label);
  copy.addEventListener("click", async () => {
    copyAddress.value = url;
    copyOpen.href = url;
    copyDialog.showModal();
    copyAddress.focus();
    copyAddress.select();
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      // The selected URL remains available when clipboard access is limited.
    }
  });
  return copy;
}

function addCopyControl(anchor) {
  const tools = element("span", "link-tools");
  const copyFirst = !directLinks && anchor.hasAttribute("data-copy-only");
  const copy = copyButton(anchor.textContent, anchor.href, copyFirst);
  anchor.replaceWith(tools);
  if (!copyFirst) tools.append(anchor);
  tools.append(copy);
}

function appendSourceLink(container, link) {
  if (!directLinks && link.copyFirst) {
    container.append(copyButton(link.label, link.url, true));
    return;
  }
  const anchor = element("a", "", link.label);
  anchor.href = link.url;
  anchor.target = "_blank";
  anchor.rel = "noopener noreferrer";
  container.append(anchor);
  addCopyControl(anchor);
}

for (const anchor of document.querySelectorAll("a[data-copyable]")) addCopyControl(anchor);

function sourceEntry(source) {
  const row = element("details", "source");
  row.id = "source-" + source.id;

  const header = element("summary");
  const title = element("span", "source-title");
  const symbol = element("span", "source-symbol " + categoryColors[source.category], source.symbol);
  symbol.setAttribute("aria-hidden", "true");
  const titleText = element("span");
  titleText.append(element("span", "source-name", source.name), element("span", "source-category", source.category));
  title.append(symbol, titleText);
  const arrow = element("span", "source-chevron");
  arrow.setAttribute("aria-hidden", "true");
  header.append(
    title,
    element("span", "source-summary", source.summary),
    element("span", "source-priority pill " + priorityColors[source.priority], source.priority),
    arrow,
  );

  const body = element("div", "source-body");
  const description = element("dl");
  description.append(
    element("dt", "", "核验发现"), element("dd", "", source.evidence),
    element("dt", "", "待确认项"), element("dd", "", source.verify),
  );
  const links = element("ul", "source-links");
  links.setAttribute("aria-label", "核验依据");
  for (const link of source.links) {
    const item = element("li");
    appendSourceLink(item, link);
    links.append(item);
  }
  body.append(description, links);
  if (source.accessLink) {
    const access = element("details", "source-access");
    access.append(element("summary", "", "数据服务入口"));
    if (!directLinks) {
      access.append(element("p", "", "这个入口在内置浏览器中曾连接中断。可复制网址到常用浏览器打开。"));
    }
    appendSourceLink(access, source.accessLink);
    body.append(access);
  }
  row.append(header, body);

  const searchText = [source.name, source.category, source.summary, source.evidence, source.verify, source.accessLink?.label,
    ...source.links.map(link => link.label)].join(" ").normalize("NFKC").toLowerCase();
  return { source, row, searchText };
}

const records = Array.isArray(sources) ? sources.map(sourceEntry) : [];
const empty = element("p", "empty", records.length
  ? "没有找到匹配的平台。可以更换关键词或筛选条件。"
  : "来源目录加载失败，请刷新页面。");
directory.append(...records.map(record => record.row), empty);

function applyFilters() {
  const keywords = search.value.trim().normalize("NFKC").toLowerCase().split(/\s+/u).filter(Boolean);
  const priority = prioritySelect.value;
  let matches = 0;
  for (const { source, row, searchText } of records) {
    const visible = (!category || source.category === category)
      && (!priority || source.priority === priority)
      && keywords.every(keyword => searchText.includes(keyword));
    row.hidden = !visible;
    if (visible) matches += 1;
  }
  empty.hidden = matches > 0;
  count.textContent = matches + " / " + records.length + " 个候选平台";
}

function setCategory(value) {
  category = value;
  for (const button of categoryButtons) {
    button.setAttribute("aria-pressed", String(button.dataset.category === value));
  }
}

function revealSource(id) {
  const record = records.find(({ source }) => source.id === id);
  if (!record) return null;
  if (record.row.hidden) {
    search.value = "";
    prioritySelect.value = "";
    setCategory("");
    applyFilters();
  }
  record.row.open = true;
  return record.row;
}

for (const button of categoryButtons) {
  button.addEventListener("click", () => {
    setCategory(button.dataset.category);
    applyFilters();
  });
}
search.addEventListener("input", applyFilters);
prioritySelect.addEventListener("change", applyFilters);

for (const link of document.querySelectorAll("[data-source-link]")) {
  link.addEventListener("click", () => revealSource(link.dataset.sourceLink));
}

function openLinkedSource() {
  if (!location.hash.startsWith("#source-")) return;
  const row = revealSource(location.hash.slice(8));
  if (row) requestAnimationFrame(() => row.scrollIntoView({ block: "start" }));
}
window.addEventListener("hashchange", openLinkedSource);
applyFilters();
openLinkedSource();
