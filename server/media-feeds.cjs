"use strict";

const { fetchRssItems, beijingDateTime } = require("./rss.cjs");

const TECHMEME_RSS = "https://www.techmeme.com/feed.xml";
const FXSTREET_RSS = "https://xml.fxstreet.com/news/forex-news/index.xml";
const TECHMEME_ORIGIN = "https://www.techmeme.com";
const FXSTREET_ORIGIN = "https://www.fxstreet.com";
const TECHMEME_PATH = /^\/(\d{6})\/(p\d+)\/?$/;
const FXSTREET_PATH = /^\/news\/[a-z0-9][a-z0-9-]{0,399}\/?$/i;

const NVIDIA = /\bNVIDIA\b|\bNASDAQ\s*:\s*NVDA\b|\$NVDA\b/i;
const AI_CHIP = /\b(?:AI[- ](?:chips?|accelerators?|GPUs?|processors?)|(?:machine-learning|inference|training) accelerators?)\b/i;
const NVIDIA_AI_PRODUCT = /\b(?:H100|H200|H20|B100|B200|B300|GB200|GB300|Blackwell|Rubin)\b/i;
const SEMICONDUCTOR = /\b(?:semiconductors?|chipmakers?|chipmaking|GPUs?|HBM\d*|(?:chip|processor) (?:exports?|export controls?|sales?|supply chains?|production|manufacturing|design|foundr(?:y|ies))|(?:export|sell|supply|manufacture|design) (?:AI )?chips)\b/i;
const SPOT_SILVER = /\b(?:XAG\s*(?:[/–-]\s*)?USD|spot silver|silver spot)\b/i;
const METALS_MARKET = /\b(?:non[- ]?ferrous metals|base metals)\b|^(?:silver|copper|alumini?um|zinc|nickel|tin|lead)\s*[:：]|\b(?:silver|copper|alumini?um|zinc|nickel|tin|lead)\s+(?:prices?|futures?|inventor(?:y|ies)|suppl(?:y|ies)|demand|smelters?|production|markets?|min(?:e|es|ing)|rallies|surges?|rises?|falls?|drops?)\b/i;

function techmemeScope(title) {
  const nvidia = NVIDIA.test(title);
  const aiChip = AI_CHIP.test(title) || (nvidia && NVIDIA_AI_PRODUCT.test(title));
  const semiconductor = aiChip || SEMICONDUCTOR.test(title) || (nvidia && /\bchips?\b/i.test(title));
  if (!nvidia && !semiconductor) return null;
  const sectors = [];
  if (semiconductor) sectors.push("semiconductors");
  if (aiChip) sectors.push("ai-chips");
  return { sectors, targets: [], securities: nvidia ? [{ market: "NASDAQ", symbol: "NVDA" }] : [] };
}

function fxstreetScope(title) {
  const silver = SPOT_SILVER.test(title);
  if (!silver && !METALS_MARKET.test(title)) return null;
  return { sectors: ["nonferrous"], targets: silver ? ["xag-usd"] : [], securities: [] };
}

function sourceUrl(value, expectedOrigin) {
  try {
    const url = new URL(value);
    return url.origin === expectedOrigin && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

function techmemeLink(item) {
  const url = sourceUrl(item.link, TECHMEME_ORIGIN);
  const match = url && TECHMEME_PATH.exec(url.pathname);
  if (!match) return null;
  const [, day, post] = match;
  const anchor = `#a${day}${post}`;
  if (url.hash && url.hash !== anchor) return null;
  return { url: `${TECHMEME_ORIGIN}/${day}/${post}${url.hash}`, id: `techmeme-${day}-${post}` };
}

function fxstreetLink(item) {
  const url = sourceUrl(item.link, FXSTREET_ORIGIN);
  if (!url || !FXSTREET_PATH.test(url.pathname)) return null;
  const path = url.pathname.replace(/\/$/, "");
  const guid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(item.guid) ? item.guid.toLowerCase() : path.slice(6);
  return { url: FXSTREET_ORIGIN + path, id: `fxstreet-${guid}` };
}

const mediaFeeds = new Map([
  ["techmeme", {
    url: TECHMEME_RSS, name: "Techmeme", topic: "industry", scope: techmemeScope, link: techmemeLink,
    summary: "Techmeme 收录的科技新闻索引，正文和署名以索引指向的媒体为准。", timeLabel: "Techmeme 收录",
  }],
  ["fxstreet", {
    url: FXSTREET_RSS, name: "FXStreet", topic: "market", scope: fxstreetScope, link: fxstreetLink,
    summary: "FXStreet 发布的市场报道。", timeLabel: "FXStreet 发布",
  }],
]);

async function fetchMediaFeed(sourceId, fetchImpl = fetch) {
  const feed = mediaFeeds.get(sourceId);
  if (!feed) throw new TypeError("未知的媒体 RSS 来源");
  const items = await fetchRssItems(feed.url, feed.name, fetchImpl);
  const events = new Map();
  let invalidLinks = 0;
  for (const item of items) {
    const scope = feed.scope(item.title);
    if (!scope) continue;
    const link = feed.link(item);
    if (!link) {
      invalidLinks += 1;
      continue;
    }
    if (events.has(link.id)) continue;
    events.set(link.id, {
      ...link,
      ...scope,
      sourceId,
      title: item.title,
      summary: feed.summary,
      topic: feed.topic,
      importance: "normal",
      timestamp: new Date(item.time).toISOString(),
      displayTime: `${beijingDateTime(item.time)} 北京时间 · ${feed.timeLabel}`,
    });
  }

  return {
    events: [...events.values()].sort((first, second) => second.timestamp.localeCompare(first.timestamp)),
    warning: invalidLinks ? `${feed.name} RSS 有 ${invalidLinks} 条相关消息的链接未通过来源校验。` : "",
  };
}

module.exports = { fetchMediaFeed };
