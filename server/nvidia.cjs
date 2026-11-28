"use strict";

const { createHash } = require("node:crypto");

const NVIDIA_PRESS_RSS = "https://nvidianews.nvidia.com/cats/press_release.xml";
const ARTICLE_ORIGIN = "https://nvidianews.nvidia.com";
const ARTICLE_PATH = /^\/news\/[a-z0-9][a-z0-9-]{0,399}\/?$/i;
const FETCH_TIMEOUT_MS = 8000;
const MAX_FEED_BYTES = 2_000_000;
const ENTITIES = { amp: "&", lt: "<", gt: ">", apos: "'", quot: '"' };

function decodeField(value) {
  if (value.startsWith("<![CDATA[")) return value.slice(9, -3).trim();
  return value.replace(/&(amp|lt|gt|apos|quot|#\d{1,7}|#x[0-9a-fA-F]{1,6});/g, (entity, name) => {
    if (name[0] !== "#") return ENTITIES[name];
    const codePoint = name[1] === "x" ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
    if (codePoint === 0 || codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff)) return entity;
    return String.fromCodePoint(codePoint);
  }).trim();
}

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

function toEvent(xml) {
  // Read only RSS metadata. Treat comments and CDATA from article bodies as opaque.
  const fieldPattern = /<!--[^]*?-->|<!\[CDATA\[[^]*?\]\]>|<(title|link|pubDate)\s*>(<!\[CDATA\[[^]*?\]\]>|[^<]*)<\/\1\s*>/g;
  const fields = new Map();
  for (const [, name, value] of xml.matchAll(fieldPattern)) {
    if (!name) continue;
    if (fields.has(name)) throw new Error("NVIDIA RSS 条目含重复字段");
    fields.set(name, decodeField(value));
  }
  const title = fields.get("title")?.replace(/\s+/g, " ").trim();
  const publishedAt = fields.get("pubDate") || "";
  const timestamp = /(?: GMT| UTC| [+-]\d{4})$/.test(publishedAt) ? Date.parse(publishedAt) : NaN;
  let article;
  try { article = new URL(fields.get("link")); }
  catch { throw new Error("NVIDIA RSS 条目缺少有效原文链接"); }
  if (!title || title.length > 500 || !Number.isFinite(timestamp) || article.origin !== ARTICLE_ORIGIN || article.username ||
      article.password || !ARTICLE_PATH.test(article.pathname)) {
    throw new Error("NVIDIA RSS 条目的标题、发布时间或来源链接无效");
  }

  const url = ARTICLE_ORIGIN + article.pathname.replace(/\/$/, "");
  const id = createHash("sha256").update(url).digest("hex");
  const beijingTime = new Date(timestamp + 8 * 60 * 60 * 1000).toISOString().slice(0, 16).replace("T", " ");
  return {
    id: `nvidia-${id}`,
    title,
    summary: "NVIDIA 新闻室发布的公司资讯。",
    sourceId: "nvidia",
    securities: [{ market: "NASDAQ", symbol: "NVDA" }],
    targets: [],
    sectors: [],
    ...classify(title),
    timestamp: new Date(timestamp).toISOString(),
    displayTime: `${beijingTime} 北京时间 · NVIDIA 新闻室`,
    url,
  };
}

function parseNvidiaFeed(xml) {
  if (!/^(?:\s*<\?xml\s+[^>]*\?>)?\s*<rss\b[^>]*>\s*<channel\s*>/.test(xml) ||
      !/<\/channel\s*>\s*<\/rss\s*>\s*$/.test(xml) || /<!DOCTYPE/i.test(xml)) {
    throw new Error("NVIDIA RSS 响应格式不符");
  }

  const events = new Map();
  const itemPattern = /<!--[^]*?-->|<!\[CDATA\[[^]*?\]\]>|<(\/?)item\s*>/g;
  let itemStart = null;
  for (const token of xml.matchAll(itemPattern)) {
    const closing = token[1];
    if (closing === undefined) continue;
    if (!closing && itemStart === null) {
      itemStart = token.index + token[0].length;
    } else if (closing && itemStart !== null) {
      const event = toEvent(xml.slice(itemStart, token.index));
      if (!events.has(event.id)) events.set(event.id, event);
      itemStart = null;
    } else {
      throw new Error("NVIDIA RSS 条目起止标记不完整");
    }
  }
  if (itemStart !== null || !events.size) throw new Error("NVIDIA RSS 未返回可识别的新闻条目");
  return [...events.values()].sort((first, second) => second.timestamp.localeCompare(first.timestamp));
}

async function readResponse(response) {
  if (!response.body) throw new Error("NVIDIA RSS 响应体为空");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    if (bytes > MAX_FEED_BYTES) throw new Error("NVIDIA RSS 响应体超出可处理范围");
    chunks.push(decoder.decode(chunk, { stream: true }));
  }
  chunks.push(decoder.decode());
  return chunks.join("");
}

async function fetchNvidiaNews(symbol, fetchImpl = fetch) {
  if (symbol !== "NVDA") throw new TypeError("NVIDIA 新闻室仅支持 NASDAQ:NVDA");

  let response;
  try {
    response = await fetchImpl(NVIDIA_PRESS_RSS, {
      headers: { Accept: "application/rss+xml, text/xml;q=0.9, application/xml;q=0.8" },
      redirect: "error",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch (error) {
    throw new Error("无法访问 NVIDIA 新闻室 RSS", { cause: error });
  }
  if (!response.ok) throw new Error(`NVIDIA 新闻室 RSS 不可用（HTTP ${response.status}）`);
  return parseNvidiaFeed(await readResponse(response));
}

module.exports = { fetchNvidiaNews };
