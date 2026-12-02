"use strict";

const HOMEPAGE = "https://www.shfe.com.cn/";
const LIST_ROOT = new URL("publicnotice/notice/", HOMEPAGE);
const NOTICE_PATH = /^\/publicnotice\/notice\/(\d{6})\/t(\d{8})_(\d+)\.html$/;
const LIST_PAGES = 8;
const MAX_DETAILS = 12;
const FETCH_TIMEOUT_MS = 8000;
const MAX_BYTES = 1_000_000;
const CACHE_MS = 60 * 60 * 1000;
const archiveCache = new Map();
const detailCache = new Map();

const SILVER = /白\s*银|沪\s*银|(?<![a-z0-9])AG\d{2}(?:0[1-9]|1[0-2])(?:[CP]\d+)?(?![a-z0-9])|(?<![a-z0-9])AG\s*(?:合约|期货|期权)/i;
const NONFERROUS = /有色金属|(?:铸造铝合金|氧化铝|国际铜|铜|铝|锌|铅|镍|锡)(?=\s*(?:[、，,（(]|等|期货|期权|品种|合约|交割|库存|套保))|(?<![a-z0-9])(?:CU|BC|AL|AD|AO|ZN|PB|NI|SN)\d{2}(?:0[1-9]|1[0-2])(?:[CP]\d+)?(?![a-z0-9])/i;
const GENERIC = /(?:调整|拓展|优化|实施|修订).{0,24}(?:套利指令|交易限额|套期保值|套保持仓|手续费|保证金|涨跌停板)|风险提示/;
const RISK = /保证金|涨跌停板|风险提示|交易限额|交易限仓|持仓限额|限制开仓/;

function plainText(html) {
  const entities = { amp: "&", lt: "<", gt: ">", apos: "'", quot: '"', nbsp: " " };
  return html.replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>|<[^>]+>/gi, " ")
    .replace(/&(?:(amp|lt|gt|apos|quot|nbsp);|#(\d{1,7}(?!\d)|x[\da-f]{1,6}(?![\da-f]));?)/gi, (entity, name, code) => {
      if (!code) return entities[name.toLowerCase()];
      const point = code[0].toLowerCase() === "x" ? Number.parseInt(code.slice(1), 16) : Number(code);
      return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : entity;
    })
    .replace(/\s+/g, " ").trim();
}

function validDay(value) {
  if (!/^\d{4}-\d\d-\d\d$/.test(value)) return false;
  const stamp = Date.parse(value + "T00:00:00Z");
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0, 10) === value;
}

function listRows(html, pageUrl) {
  const rows = [];
  const rowPattern = /<div\b[^>]*\bclass=["']info_item_title["'][^>]*>\s*<a\b[^>]*\bhref=(["'])([^"']+)\1[^>]*>([\s\S]*?)<\/a>\s*<\/div>\s*<div\b[^>]*\bclass=["']info_item_date["'][^>]*>([\s\S]*?)<\/div>/gi;
  for (const [, , href, rawTitle, rawDate] of html.matchAll(rowPattern)) {
    const title = plainText(rawTitle);
    const date = plainText(rawDate);
    let url;
    try { url = new URL(href, pageUrl); }
    catch { continue; }
    const match = NOTICE_PATH.exec(url.pathname);
    if (url.origin !== LIST_ROOT.origin || url.username || url.password || url.search || url.hash ||
        !match || !validDay(date) || match[1] !== date.slice(0, 7).replace("-", "") ||
        !title || title.length > 300) continue;
    rows.push({ id: match[3], url: url.href, title, date });
  }
  if (!rows.length) throw new Error("找不到带发布时间的官方公告行");
  return rows;
}

function toEvent(html, row) {
  const title = /<h1\b[^>]*\bclass=["']title["'][^>]*>([\s\S]*?)<\/h1>/i.exec(html);
  const posted = /发布日期[：:]\s*(\d{4}-\d\d-\d\d)/.exec(html)?.[1];
  const body = /<div\b[^>]*\bclass=["']notice_contain["'][^>]*>([\s\S]*?)<div\b[^>]*\bclass=["']share["'][^>]*>/i.exec(html);
  if (posted !== row.date || !title || !body) throw new Error("详情标题、发布时间或正文无法核对");
  const officialTitle = plainText(title[1]);
  if (!officialTitle || officialTitle.length > 300) throw new Error("详情标题无效");
  const content = plainText(body[1]);
  if (!content) throw new Error("详情正文为空");
  const subject = officialTitle + " " + content;
  const silver = SILVER.test(subject);
  const nonferrous = NONFERROUS.test(subject);
  if (!silver && !nonferrous) return null;

  const number = /(?:上期发)?\s*〔\s*\d{4}\s*〕\s*\d(?:\s*\d){0,4}\s*号/.exec(content)?.[0].replace(/\s+/g, "");
  const risk = RISK.test(officialTitle);
  const category = silver && nonferrous ? "白银及其他有色金属" : silver ? "白银" : "有色金属";
  return {
    id: "shfe-" + row.id, sourceId: "shfe", title: officialTitle,
    timestamp: row.date + "T00:00:00+08:00",
    displayTime: row.date + " · 上海期货交易所",
    // The exchange directs outgoing links to its homepage. Preserve the exact title and notice number for lookup there.
    url: HOMEPAGE,
    summary: "上海期货交易所发布涉及" + category + "的公告" + (number ? "（" + number + "）" : "") + "。可在上期所官网「公告通知」按标题核对。",
    topic: risk ? "risk" : "industry",
    importance: risk || /(?:调整|拓展).{0,28}(?:手续费|套保持仓|套利指令)/.test(officialTitle) ? "high" : "normal",
    securities: [], targets: silver ? ["shfe-ag"] : [], sectors: nonferrous ? ["nonferrous"] : [],
  };
}

async function readHtml(url, fetchImpl) {
  const response = await fetchImpl(url, {
    headers: { Accept: "text/html" },
    redirect: "error",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error("HTTP " + response.status);
  if (!response.body) throw new Error("响应体为空");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let html = "";
  for await (const part of response.body) {
    bytes += part.byteLength;
    if (bytes > MAX_BYTES) throw new Error("响应超出大小限制");
    html += decoder.decode(part, { stream: true });
  }
  return html + decoder.decode();
}

async function cached(key, entries, fetchImpl, read) {
  if (fetchImpl !== fetch) return read();
  const recent = entries.get(key);
  if (recent && recent.expires > Date.now()) return recent.value;
  const value = await read();
  // Expired cached articles must not accumulate over a long-lived backend.
  for (const [existing, entry] of entries) if (entry.expires <= Date.now()) entries.delete(existing);
  entries.set(key, { value, expires: Date.now() + CACHE_MS });
  return value;
}

async function fetchShfeNotices(fetchImpl = fetch) {
  try {
    const first = listRows(await readHtml(LIST_ROOT.href, fetchImpl), LIST_ROOT);
    const rows = new Map(first.map((row) => [row.id, row]));
    const warnings = [];
    for (let page = 1; page < LIST_PAGES; page += 1) {
      const url = new URL("index_" + page + ".html", LIST_ROOT);
      try {
        const block = await cached(url.href, archiveCache, fetchImpl, async () =>
          listRows(await readHtml(url.href, fetchImpl), url)
        );
        for (const row of block) if (!rows.has(row.id)) rows.set(row.id, row);
      } catch (error) {
        warnings.push("公告第 " + (page + 1) + " 页未读取：" + (error?.message || "暂不可用"));
        break;
      }
    }
    const records = [...rows.values()].filter(({ title }) => SILVER.test(title) || NONFERROUS.test(title) || GENERIC.test(title));
    // Reserve room for specifically titled silver notices even if many broader notices precede them.
    records.sort((a, b) => Number(SILVER.test(b.title)) - Number(SILVER.test(a.title)));
    const selected = records.slice(0, MAX_DETAILS);
    const events = [];
    let failed = 0;
    for (let start = 0; start < selected.length; start += 2) {
      const results = await Promise.allSettled(selected.slice(start, start + 2).map((row) =>
        cached(row.url + "|" + row.date, detailCache, fetchImpl, async () =>
          toEvent(await readHtml(row.url, fetchImpl), row)
        )
      ));
      for (const result of results) {
        if (result.status === "rejected") {
          failed += 1;
          if (failed === 1) warnings.push("公告详情未全部读取：" + (result.reason?.message || "暂不可用"));
        } else if (result.value) events.push(result.value);
      }
    }
    if (failed && failed === selected.length) throw new Error(warnings.at(-1));
    return { events: events.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp)), warning: warnings.join("；").slice(0, 170) };
  } catch (error) {
    throw new Error("上期所公开公告读取失败：" + (error?.message || "来源暂不可用"), { cause: error });
  }
}

module.exports = { fetchShfeNotices };
