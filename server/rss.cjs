"use strict";

const FETCH_TIMEOUT_MS = 8_000;
const MAX_FEED_BYTES = 2_000_000;
const XML_ENTITIES = { amp: "&", lt: "<", gt: ">", apos: "'", quot: '"' };

function decodeField(value) {
  if (value.startsWith("<![CDATA[")) return value.slice(9, -3).trim();
  return value.replace(/&(amp|lt|gt|apos|quot|#\d{1,7}|#x[0-9a-fA-F]{1,6});/g, (entity, name) => {
    if (name[0] !== "#") return XML_ENTITIES[name];
    const codePoint = name[1] === "x" ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
    if (codePoint === 0 || codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff)) return entity;
    return String.fromCodePoint(codePoint);
  }).trim();
}

function readItem(xml, sourceName) {
  // Treat comments and article-body CDATA as opaque, and keep only RSS metadata.
  const fieldPattern = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<(title|link|guid|pubDate)(?:\s[^<>]*)?>(<!\[CDATA\[[\s\S]*?\]\]>|[^<]*)<\/\1\s*>/g;
  const fields = new Map();
  for (const [, name, value] of xml.matchAll(fieldPattern)) {
    if (!name) continue;
    if (fields.has(name)) throw new Error(`${sourceName} RSS 条目含重复字段`);
    fields.set(name, decodeField(value));
  }
  const title = fields.get("title")?.replace(/\s+/g, " ").trim();
  const publishedAt = fields.get("pubDate") || "";
  const time = /(?: GMT| UTC| [+-]\d{4})$/.test(publishedAt) ? Date.parse(publishedAt) : NaN;
  if (!title || title.length > 500 || !Number.isFinite(time)) {
    throw new Error(`${sourceName} RSS 条目的标题或发布时间无效`);
  }
  return { title, time, link: fields.get("link"), guid: fields.get("guid") };
}

function parseFeed(xml, sourceName) {
  if (!/^(?:\s*<\?xml\s+[^>]*\?>)?\s*<rss\b[^>]*>\s*<channel\s*>/.test(xml) ||
      !/<\/channel\s*>\s*<\/rss\s*>\s*$/.test(xml) || /<!DOCTYPE/i.test(xml)) {
    throw new Error(`${sourceName} RSS 响应格式不符`);
  }

  const items = [];
  const itemPattern = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<(\/?)item(?:\s[^<>]*)?>/g;
  let itemStart = null;
  for (const token of xml.matchAll(itemPattern)) {
    const closing = token[1];
    if (closing === undefined) continue;
    if (!closing && itemStart === null) {
      itemStart = token.index + token[0].length;
    } else if (closing && itemStart !== null) {
      items.push(readItem(xml.slice(itemStart, token.index), sourceName));
      itemStart = null;
    } else {
      throw new Error(`${sourceName} RSS 条目起止标记不完整`);
    }
  }
  if (itemStart !== null || !items.length) throw new Error(`${sourceName} RSS 未返回可识别的新闻条目`);
  return items;
}

async function readResponse(response, sourceName) {
  if (!response.body) throw new Error(`${sourceName} RSS 响应体为空`);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    if (bytes > MAX_FEED_BYTES) throw new Error(`${sourceName} RSS 响应体超出可处理范围`);
    chunks.push(decoder.decode(chunk, { stream: true }));
  }
  chunks.push(decoder.decode());
  return chunks.join("");
}

async function fetchRssItems(feedUrl, sourceName, fetchImpl) {
  let response;
  try {
    response = await fetchImpl(feedUrl, {
      headers: { Accept: "application/rss+xml, text/xml;q=0.9, application/xml;q=0.8" },
      redirect: "error",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch (error) {
    throw new Error(`无法访问 ${sourceName} RSS`, { cause: error });
  }
  if (!response.ok) throw new Error(`${sourceName} RSS 不可用（HTTP ${response.status}）`);
  return parseFeed(await readResponse(response, sourceName), sourceName);
}

function beijingDateTime(time) {
  return new Date(time + 8 * 60 * 60 * 1000).toISOString().slice(0, 16).replace("T", " ");
}

module.exports = { fetchRssItems, beijingDateTime };
