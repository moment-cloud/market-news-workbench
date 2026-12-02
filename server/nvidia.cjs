"use strict";

const { createHash } = require("node:crypto");
const { fetchRssItems, beijingDateTime } = require("./rss.cjs");

const NVIDIA_PRESS_RSS = "https://nvidianews.nvidia.com/cats/press_release.xml";
const ARTICLE_ORIGIN = "https://nvidianews.nvidia.com";
const ARTICLE_PATH = /^\/news\/[a-z0-9][a-z0-9-]{0,399}\/?$/i;

function classify(title) {
  if (/\b(?:financial results|quarterly results|earnings results|annual report)\b/i.test(title)) {
    return { topic: "earnings", importance: "high" };
  }
  if (/\b(?:investigation|export restrictions?|regulatory action|data breach|security incident)\b/i.test(title)) {
    return { topic: "risk", importance: "high" };
  }
  if (/\b(?:appoints?|reinstates?|resigns?|steps down|succession)\b/i.test(title) && /\b(?:CEO|president|director|board)\b/i.test(title)) {
    return { topic: "governance", importance: "high" };
  }
  if (/\b(?:partner(?:s|ship)?|collaboration|launch(?:es)?|introduces?|unveils?|buildout)\b/i.test(title)) {
    return { topic: "operations", importance: "normal" };
  }
  return { topic: "industry", importance: "normal" };
}

function toEvent({ title, time, link }) {
  let article;
  try { article = new URL(link); }
  catch { throw new Error("NVIDIA RSS 条目缺少有效原文链接"); }
  if (article.origin !== ARTICLE_ORIGIN || article.username || article.password || !ARTICLE_PATH.test(article.pathname)) {
    throw new Error("NVIDIA RSS 条目的来源链接无效");
  }

  const url = ARTICLE_ORIGIN + article.pathname.replace(/\/$/, "");
  const id = createHash("sha256").update(url).digest("hex");
  return {
    id: `nvidia-${id}`,
    title,
    summary: "NVIDIA 新闻室发布的公司资讯。",
    sourceId: "nvidia",
    securities: [{ market: "NASDAQ", symbol: "NVDA" }],
    targets: [],
    sectors: [],
    ...classify(title),
    timestamp: new Date(time).toISOString(),
    displayTime: `${beijingDateTime(time)} 北京时间 · NVIDIA 新闻室`,
    url,
  };
}

async function fetchNvidiaNews(symbol, fetchImpl = fetch) {
  if (symbol !== "NVDA") throw new TypeError("NVIDIA 新闻室仅支持 NASDAQ:NVDA");
  const items = await fetchRssItems(NVIDIA_PRESS_RSS, "NVIDIA 新闻室", fetchImpl);
  const events = new Map();
  for (const item of items) {
    const event = toEvent(item);
    if (!events.has(event.id)) events.set(event.id, event);
  }
  return [...events.values()].sort((first, second) => second.timestamp.localeCompare(first.timestamp));
}

module.exports = { fetchNvidiaNews };
