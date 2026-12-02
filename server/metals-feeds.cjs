"use strict";

const { fetchRssItems, beijingDateTime } = require("./rss.cjs");

const SILVER_ORIGIN = "https://silverinstitute.org";
const SILVER_RSS = SILVER_ORIGIN + "/category/press-releases/feed/";
const SILVER_ARTICLE = /^\/([a-z0-9][a-z0-9-]{0,399})\/?$/;
const SILVER_MARKET = /\b(?:markets?|supply|demand|investment|prices?|deficits?|surplus|production|mining|fabrication|industrial|liquidity|ratio)\b/i;
const SILVER_REPORT = /\b(?:supply|demand|deficits?|surplus|outlook|forecast)\b/i;
const NONFERROUS = /\b(?:non[- ]?ferrous|base) metals\b/i;
const CME_RSS = "https://feeds.feedburner.com/ClearingAdvisories";
const CME_ORIGIN = "https://www.cmegroup.com";
const CME_ARTICLE = /^\/notices\/clearing\/(\d{4})\/(?:\d{2}\/)?(\d{2})-(\d{1,8})\.html$/;

function officialUrl(value, expectedOrigin) {
  try {
    const url = new URL(value);
    return url.href === value && url.origin === expectedOrigin && !url.username && !url.password && !url.hash ? url : null;
  } catch {
    return null;
  }
}

function silverScope(title) {
  if (!/\bsilver\b/i.test(title) || !SILVER_MARKET.test(title)) return null;
  return {
    targets: ["xag-usd"],
    sectors: NONFERROUS.test(title) ? ["nonferrous"] : [],
    topic: "industry",
    importance: SILVER_REPORT.test(title) ? "high" : "normal",
    summary: "白银协会发布的白银行业研究或市场资讯。",
  };
}

function silverLink(value) {
  const url = officialUrl(value, SILVER_ORIGIN);
  const path = url && SILVER_ARTICLE.exec(url.pathname);
  if (!path || url.search) return null;
  return { id: `silver-institute-${path[1]}`, url: value };
}

function cmeLink(value) {
  const url = officialUrl(value, CME_ORIGIN);
  const path = url && CME_ARTICLE.exec(url.pathname);
  if (!path || !path[1].endsWith(path[2])) return null;
  return { id: `cme-clearing-${path[1]}-${path[3]}`, url: value };
}

const FEEDS = new Map([
  ["silver-institute", {
    url: SILVER_RSS, name: "白银协会", scope: silverScope, link: silverLink,
    timeLabel: "白银协会发布",
  }],
  ["cme", {
    url: CME_RSS, name: "CME Group", link: cmeLink,
    scope: () => ({ targets: [], sectors: ["cme-notices"], topic: "industry", importance: "normal" }),
    timeLabel: "CME Group RSS 标注时间",
    attribution: "来源 cmegroup.com · © CME Group Inc.",
    preserveTitle: true,
  }],
]);

async function fetchMetalsFeed(sourceId, fetchImpl = fetch) {
  const feed = FEEDS.get(sourceId);
  if (!feed) throw new TypeError("未知的贵金属或清算公告 RSS 来源");
  const items = await fetchRssItems(feed.url, feed.name, fetchImpl, { preserveTitle: feed.preserveTitle });
  const events = new Map();
  let invalidLinks = 0;
  for (const item of items) {
    const scope = feed.scope(item.title);
    if (!scope) continue;
    const link = feed.link(item.link);
    if (!link) {
      invalidLinks += 1;
      continue;
    }
    if (events.has(link.id)) continue;
    // Some CME RSS dates are effective dates. Keep the upstream time and its attribution visible.
    const sourceTime = item.publishedAt || `${beijingDateTime(item.time)} 北京时间`;
    events.set(link.id, {
      ...link,
      ...scope,
      sourceId,
      title: item.title,
      securities: [],
      timestamp: new Date(item.time).toISOString(),
      displayTime: `${sourceTime} · ${feed.timeLabel}`,
      ...(feed.attribution && { attribution: feed.attribution }),
    });
  }

  return {
    events: [...events.values()].sort((first, second) => second.timestamp.localeCompare(first.timestamp)),
    warning: invalidLinks ? `${feed.name} RSS 有 ${invalidLinks} 条相关消息的链接未通过来源校验。` : "",
  };
}

module.exports = { fetchMetalsFeed };
