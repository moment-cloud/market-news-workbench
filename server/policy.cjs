"use strict";

const sources = {
  "gd-policy": {
    label: "广东省政务服务和数据管理局",
    list: "https://zfsg.gd.gov.cn/zwgk/gggs/index.html",
    articlePath: /^\/zwgk\/gggs\/content\/post_(\d+)\.html$/,
    start: /<div\b[^>]*\bclass=["']zw["'][^>]*>/i,
    end: /<div\b[^>]*\bclass=["'](?:fj|footer)["'][^>]*>/i,
    dateField: "PubDate",
  },
  "gov-policy": {
    label: "中国政府网",
    list: "https://www.gov.cn/yaowen/liebiao/YAOWENLIEBIAO.json",
    articlePath: /^\/(?:yaowen\/(?:liebiao|xiangqing)\/\d{6}|zhengce\/(?:content\/\d{6}|\d{4}-\d\d\/\d\d))\/content_(\d+)\.htm$/,
    start: /<div\b[^>]*\bid=["']UCAP-CONTENT["'][^>]*>/i,
    end: /<div\b[^>]*\bclass=["'](?:editor|pageInfo\b[^"']*|footer_wrap)["'][^>]*>/i,
    dateField: "firstpublishedtime",
  },
};
const CACHE_MS = 45_000;
const FETCH_TIMEOUT_MS = 8000;
const MAX_BYTES = 2_000_000;
const MAX_ARTICLES = 12;
const cache = new Map();
const entities = { amp: "&", lt: "<", gt: ">", apos: "'", quot: '"', nbsp: " " };
const chipWords = /半导体|集成电路|先进封[测装]|(?:算力|国产|人工智能|AI|高性能|高端|光通信|光传感)芯片/iu;
const aiChipWords = /算力芯片|智算芯片|人工智能芯片|AI\s*芯片/iu;
const marketWords = /资本市场.{0,35}(?:投融资|稳市|稳定|平稳健康发展)|国家队.{0,12}稳市|中央汇金.{0,25}平准基金|中长期资金.{0,16}入市|稳住股市/u;
const policyTitles = /半导体|集成电路|先进封[测装]|芯片|算力|人工智能|数字广东|数据中心|国务院常务会议|资本市场|股市|证券市场|证监会|金融监管|国家队稳市|中央汇金/u;

function plainText(fragment) {
  return fragment
    .replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>|<[^>]+>/gi, " ")
    .replace(/&(amp|lt|gt|apos|quot|nbsp|#\d{1,7}|#x[\da-f]{1,6});/gi, (entity, code) => {
      if (code[0] !== "#") return entities[code.toLowerCase()];
      const point = code[1].toLowerCase() === "x" ? Number.parseInt(code.slice(2), 16) : Number(code.slice(1));
      return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : entity;
    })
    .replace(/\s+/g, " ").trim();
}

function asDate(value) {
  if (typeof value !== "string") return null;
  const match = /^(\d{4}-\d\d-\d\d)(?:[ T-](\d\d:\d\d)(?::(\d\d))?)?$/.exec(value.trim());
  if (!match) return null;
  const [, day, clock, seconds = "00"] = match;
  const candidate = Date.parse(`${day}T${clock || "00:00"}:${seconds}Z`);
  if (!Number.isFinite(candidate) || new Date(candidate).toISOString().slice(0, 10) !== day) return null;
  return {
    timestamp: new Date(candidate - 8 * 60 * 60 * 1000).toISOString(),
    display: clock ? `${day} ${clock} 北京时间` : day,
  };
}

function parseList(text, sourceId) {
  if (sourceId === "gov-policy") {
    const array = JSON.parse(text);
    if (!Array.isArray(array) || !array.length) throw new Error("要闻列表结构无效");
    return array.slice(0, 120).map((row) => ({ title: row?.TITLE, link: row?.URL, date: row?.DOCRELPUBTIME }));
  }
  const list = /<ul\b[^>]*\bclass=["']newList["'][^>]*>([\s\S]*?)<\/ul>/i.exec(text)?.[1];
  if (!list) throw new Error("未找到通知公告列表");
  const items = [];
  for (const [, item] of list.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)) {
    const anchor = /<a\b[^>]*\bhref=(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/i.exec(item);
    const time = /<div\b[^>]*\bclass=["']time["'][^>]*>([\s\S]*?)<\/div>/i.exec(item);
    if (anchor && time) items.push({ title: anchor[3], link: anchor[2], date: plainText(time[1]) });
  }
  return items;
}

function getCandidates(rows, source) {
  const candidates = new Map();
  const origin = new URL(source.list).origin;
  for (const { title: rawTitle, date, link } of rows) {
    if (typeof link !== "string" || typeof rawTitle !== "string" || !asDate(date)) continue;
    const title = plainText(rawTitle);
    if (!title || title.length > 500) continue;
    let url;
    try { url = new URL(link, source.list); }
    catch { continue; }
    const id = source.articlePath.exec(url.pathname)?.[1];
    if (!id || url.origin !== origin || url.username || url.password || url.search || url.hash) continue;
    candidates.set(id, { id, title, date, url: url.href });
  }
  if (!candidates.size) throw new Error("没有可核验的同源公告链接与发布时间");
  return [...candidates.values()].filter(({ title }) => policyTitles.test(title)).slice(0, MAX_ARTICLES);
}

function toEvent(html, row, source, sourceId) {
  const start = source.start.exec(html);
  const content = start ? html.slice(start.index + start[0].length) : "";
  const end = source.end.exec(content);
  if (!end) throw new Error("正文结构无效");
  const body = plainText(content.slice(0, end.index));
  if (!body) throw new Error("正文为空");

  const subject = row.title + " " + body;
  const sectors = [];
  if (sourceId === "gd-policy" && chipWords.test(subject)) {
    sectors.push("semiconductors");
    if (aiChipWords.test(subject)) sectors.push("ai-chips");
  }
  if (sourceId === "gov-policy" && marketWords.test(subject)) sectors.push("a-share-market");
  if (!sectors.length) return null;

  const dateTag = [...html.matchAll(/<meta\b[^>]*>/gi)].find(([tag]) =>
    new RegExp(`\\bname=["']${source.dateField}["']`, "i").test(tag)
  )?.[0];
  const date = asDate(dateTag?.match(/\bcontent=(["'])(.*?)\1/i)?.[2]) || asDate(row.date);
  const market = sectors.includes("a-share-market");
  const notes = [];
  if (sectors.includes("semiconductors")) {
    notes.push("涉及半导体或集成电路");
    if (/鼓励.{0,24}优先使用国产算力芯片/.test(body)) notes.push("文件鼓励优先采用国产算力芯片");
  }
  if (market) {
    notes.push(
      /国家队.{0,12}稳市/.test(body) && /中央汇金.{0,25}平准基金/.test(body)
        ? "涉及国家队稳市部署和中央汇金的类平准基金功能"
        : "涉及资本市场政策"
    );
  }
  return {
    id: `${sourceId}-${row.id}`, sourceId, title: row.title, url: row.url,
    timestamp: date.timestamp, displayTime: `${date.display} · ${source.label}`,
    summary: notes.join("，") + "。具体措施见原文。",
    importance: /规划|方案|常务会议|国务院令|决定|意见|发布|印发/u.test(row.title) ? "high" : "normal",
    topic: market ? "market" : "industry",
    securities: [], targets: [], sectors,
  };
}

async function readText(url, fetchImpl, accept) {
  const response = await fetchImpl(url, {
    headers: { Accept: accept },
    redirect: "error",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  if (!response.body) throw new Error("响应体为空");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    if (bytes > MAX_BYTES) throw new Error("响应超出大小限制");
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}

async function collect(sourceId, fetchImpl) {
  const source = sources[sourceId];
  try {
    const feed = await readText(source.list, fetchImpl, sourceId === "gov-policy" ? "application/json" : "text/html");
    const rows = getCandidates(parseList(feed, sourceId), source);
    const events = [];
    const failures = [];
    // Query the latest relevant articles in small batches to avoid flooding the upstream.
    for (let offset = 0; offset < rows.length; offset += 2) {
      const results = await Promise.allSettled(rows.slice(offset, offset + 2).map(async (row) =>
        toEvent(await readText(row.url, fetchImpl, "text/html"), row, source, sourceId)
      ));
      for (const result of results) {
        if (result.status === "rejected") failures.push(result.reason);
        else if (result.value) events.push(result.value);
      }
    }
    if (failures.length && failures.length === rows.length) throw failures[0];
    const warning = failures.length
      ? `${failures.length} 条政策详情未读取。原因示例：${String(failures[0]?.message || "页面暂不可用").slice(0, 100)}`
      : "";
    return { events: events.sort((a, b) => b.timestamp.localeCompare(a.timestamp)), warning };
  } catch (error) {
    throw new Error(`${source.label}公开栏目读取失败：${error?.message || "来源暂不可用"}`, { cause: error });
  }
}

function fetchPolicyAnnouncements(sourceId, fetchImpl = fetch) {
  if (!Object.hasOwn(sources, sourceId)) throw new TypeError("不支持的政策来源");
  if (fetchImpl !== fetch) return collect(sourceId, fetchImpl);
  const recent = cache.get(sourceId);
  if (recent && recent.expires > Date.now()) return recent.promise;
  const current = { expires: Infinity, promise: collect(sourceId, fetchImpl) };
  cache.set(sourceId, current);
  current.promise.then(
    () => { current.expires = Date.now() + CACHE_MS; },
    () => { cache.delete(sourceId); }
  );
  return current.promise;
}

module.exports = { fetchPolicyAnnouncements };
