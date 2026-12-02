"use strict";

const { fetchRssItems, beijingDateTime } = require("./rss.cjs");

// TMX Newsfile publishes this issuer-specific feed for public consumption.
const SATO_PRESS_RSS = "https://feeds.newsfilecorp.com/company/8298";
const NEWSFILE_ORIGINS = new Set(["https://www.newsfilecorp.com", "https://www.tmxnewsfile.com"]);
const RELEASE_PATH = /^\/release\/(\d{1,12})(?:\/[a-z0-9.-]{1,380})?\/?$/i;

function parseReleaseLink(value) {
  let url;
  try { url = new URL(value); }
  catch { throw new Error("TMX Newsfile RSS 条目缺少有效原文链接"); }
  const match = RELEASE_PATH.exec(url.pathname);
  if (!NEWSFILE_ORIGINS.has(url.origin) || url.username || url.password || !match) {
    throw new Error("TMX Newsfile RSS 条目的来源链接无效");
  }
  return { releaseId: match[1], url: url.origin + url.pathname };
}

function classify(title) {
  if (/\b(?:financial results|quarter\b.{0,35}\bresults|annual report)\b/i.test(title)) {
    return { topic: "earnings", importance: "high" };
  }
  if (/\b(?:cease trade|delisting|insolvency|defaults?|going concern)\b/i.test(title)) {
    return { topic: "risk", importance: "high" };
  }
  if (/\b(?:annual general|shareholder meeting|voting results|board of directors)\b/i.test(title)) {
    return { topic: "governance", importance: "normal" };
  }
  return { topic: "operations", importance: "normal" };
}

function toEvent({ title, time, link, guid }) {
  const { releaseId, url } = parseReleaseLink(link);
  if (parseReleaseLink(guid).releaseId !== releaseId) {
    throw new Error("TMX Newsfile RSS 条目的链接与公告编号不符");
  }
  return {
    id: `sato-newsfile-${releaseId}`,
    title,
    summary: "SATO Technologies 通过 TMX Newsfile 发布的公司公告。",
    sourceId: "sato",
    securities: [{ market: "TSXV", symbol: "SATO" }],
    targets: [],
    sectors: [],
    ...classify(title),
    timestamp: new Date(time).toISOString(),
    displayTime: `${beijingDateTime(time)} 北京时间 · TMX Newsfile`,
    url,
  };
}

async function fetchSatoNews(symbol, fetchImpl = fetch) {
  if (symbol !== "SATO") throw new TypeError("SATO 公司公告仅支持 TSXV:SATO");
  const items = await fetchRssItems(SATO_PRESS_RSS, "TMX Newsfile", fetchImpl);
  const events = new Map();
  for (const item of items) {
    const event = toEvent(item);
    if (!events.has(event.id)) events.set(event.id, event);
  }
  return [...events.values()].sort((first, second) => second.timestamp.localeCompare(first.timestamp));
}

module.exports = { fetchSatoNews };
