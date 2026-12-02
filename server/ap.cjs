"use strict";

const { beijingDateTime } = require("./rss.cjs");

const endpoint = "https://api.ap.org/media/v/content/search";
const pageSize = 30;
const maxBytes = 512_000;
const articleOrigins = new Set(["https://apnews.com", "https://www.apnews.com"]);
const articlePath = /^\/(?:[a-f\d]{32}|article\/(?:[a-z\d-]{1,320}-)?[a-f\d]{32})\/?$/i;
const chipWords = /\b(?:semiconductors?|chipmakers?|chip[- ]making|ai chips?|computer chips?|advanced chips?|silicon chips?|integrated circuits?)\b|半导体|集成电路|(?:AI|算力)芯片/iu;
const chipActivity = /\bchip (?:trade|sales?|exports?|output|shortages?)\b/iu;
const chipContext = /\b(?:Nvidia|TSMC|AMD|Intel|Micron|Broadcom|Samsung|export controls?|advanced computing)\b/iu;
const marketWords = /\b(?:A[- ]shares?|mainland Chin(?:ese|a) stocks?|Chinese stocks?|China(?:['’]s)? stock markets?|Chinese stock markets?|Shanghai (?:Composite|stock exchange)|Shenzhen (?:Component|stock exchange)|CSI ?300)\b|A[\s-]?股|沪深(?:两市|股市)|上证指数/iu;
const query = [
  "type:text AND source:ap AND versioncreated:[now-3d TO *] AND",
  '(semiconductor OR semiconductors OR chipmaker OR chipmakers OR "AI chips" OR "computer chips" OR "advanced chips"',
  'OR "chip sales" OR "chip exports" OR "integrated circuits" OR "Chinese stocks" OR "China stock market"',
  'OR "Chinese stock market" OR "Shanghai Composite" OR "Shenzhen Component" OR "CSI 300" OR "A shares")',
].join(" ");
const fields = "altids.itemid,type,headline,title,versioncreated,pubstatus,signals,editorialtypes,ednote,embargoed,expires,usageterms,links,subject";

class ApError extends Error {
  constructor(message, code = "format-error") {
    super(message);
    this.code = code;
  }
}

const httpErrors = new Map([
  [401, ["AP Media API 密钥认证失败。", "unauthorized"]],
  [403, ["当前 AP 账号无权查询已授权的新闻。", "forbidden"]],
  [429, ["AP Media API 调用达到频率或额度限制。", "rate-limited"]],
]);

function parseTime(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return NaN;
  const day = value.slice(0, 10);
  const calendar = new Date(day);
  if (!Number.isFinite(calendar.valueOf()) || calendar.toISOString().slice(0, 10) !== day) return NaN;
  return Date.parse(value);
}

function publicLink(links) {
  if (!Array.isArray(links)) return "";
  for (const link of links) {
    if (link?.rel !== "canonical" || typeof link.href !== "string" || link.href.length > 600) continue;
    let url;
    try { url = new URL(link.href); }
    catch { continue; }
    if (articleOrigins.has(url.origin) && !url.username && !url.password && articlePath.test(url.pathname)) {
      return url.origin + url.pathname.replace(/\/$/, "");
    }
  }
  return "";
}

function normalizeItem(item, token, now) {
  const id = item?.altids?.itemid;
  if (typeof id !== "string" || !/^[a-f\d]{32}$/i.test(id) || item.type !== "text" ||
      item.pubstatus !== "usable" || !Array.isArray(item.signals) || !item.signals.includes("newscontent")) return null;
  if (item.signals.some((value) => typeof value === "string" && /^test$/i.test(value))) return null;

  const timestamp = parseTime(item.versioncreated);
  const embargoed = item.embargoed ? parseTime(item.embargoed) : now;
  const expires = item.expires ? parseTime(item.expires) : Infinity;
  if (!Number.isFinite(timestamp) || !(embargoed <= now && expires > now)) return null;
  if (Array.isArray(item.editorialtypes) && item.editorialtypes.some((value) =>
    typeof value === "string" && /hold.?for.?release|kill|withhold|withdraw|advisory|disregard/i.test(value))) return null;
  const notes = Array.isArray(item.usageterms) ? [item.ednote, ...item.usageterms] : [item.ednote];
  if (notes.some((value) => typeof value === "string" &&
      /not for (?:publication|distribution)|do not (?:publish|distribute)|embargo/i.test(value))) return null;

  const headline = typeof item.headline === "string" ? item.headline.trim() : "";
  const title = (headline || (typeof item.title === "string" ? item.title : "")).replace(/\s+/gu, " ").trim();
  const url = publicLink(item.links);
  if (!title || title.length > 500 || !url || [id, title, url].some((value) => value.includes(token))) return null;
  const subject = Array.isArray(item.subject) ? item.subject.slice(0, 30)
    .map((term) => typeof term?.name === "string" ? term.name.slice(0, 160) : "").join(" ") : "";
  const metadata = title + " " + subject;
  const sectors = [];
  if (marketWords.test(metadata)) sectors.push("a-share-market");
  if (chipWords.test(metadata) || (chipActivity.test(metadata) && chipContext.test(metadata))) sectors.push("semiconductors");

  return {
    id: "ap-" + id.toLowerCase(),
    sourceId: "ap",
    title,
    summary: "美联社资讯，具体内容见原文。",
    timestamp: new Date(timestamp).toISOString(),
    displayTime: beijingDateTime(timestamp) + " 北京时间 · 美联社",
    url,
    topic: sectors.includes("a-share-market") ? "market" : "industry",
    importance: "normal",
    sectors,
    securities: [],
    targets: [],
  };
}

async function readJson(response) {
  if (!response.body || !/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type") || "")) {
    if (response.body) void response.body.cancel().catch(() => {});
    throw new ApError("AP Media API 响应类型无效。");
  }
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "";
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    if (bytes > maxBytes) throw new ApError("AP Media API 响应超过处理上限。");
    try { text += decoder.decode(chunk, { stream: true }); }
    catch { throw new ApError("AP Media API 返回了无效文本。"); }
  }
  try { return JSON.parse(text + decoder.decode()); }
  catch { throw new ApError("AP Media API 返回了无效 JSON。"); }
}

async function fetchApNews(token, fetchImpl = fetch) {
  if (typeof token !== "string" || !/^[\x21-\x7e]{8,1024}$/.test(token)) {
    throw new ApError("请提供有效格式的 AP Media API 密钥。", "invalid-token");
  }
  const request = new URL(endpoint);
  request.search = new URLSearchParams({
    q: query, sort: "versioncreated:desc", page_size: String(pageSize),
    include: fields, exclude: "*", in_my_plan: "true",
  }).toString();

  const signal = AbortSignal.timeout(10_000);
  try {
    const response = await fetchImpl(request.href, {
      method: "GET", headers: { "x-api-key": token, Accept: "application/json" }, redirect: "manual", signal,
    });
    if (!response.ok) {
      if (response.body) void response.body.cancel().catch(() => {});
      if (httpErrors.has(response.status)) throw new ApError(...httpErrors.get(response.status));
      if (response.status >= 300 && response.status < 400) throw new ApError("AP Media API 返回了重定向。");
      throw new ApError("AP Media API 请求未成功。", "unavailable");
    }
    const result = await readJson(response);
    if (result?.method !== "/content/search.GET" || result.error || !Array.isArray(result.data?.items)) {
      throw new ApError("AP Media API 未返回可识别的资讯列表。");
    }
    if (result.api_mode !== "live") {
      throw new ApError("AP Media API 未返回正式环境的资讯，请核对账号的 Live 权限。", "not-live");
    }

    const data = result.data;
    const valid = new Map();
    const now = Date.now();
    for (const { item } of data.items.slice(0, pageSize).filter((entry) => entry && typeof entry === "object")) {
      const event = normalizeItem(item, token, now);
      if (event && !valid.has(event.id)) valid.set(event.id, event);
    }
    const events = [...valid.values()].filter((event) => event.sectors.length)
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    const limited = data.items.length > pageSize || Boolean(data.next_page) || data.total_items > data.items.length;
    const warning = !valid.size ? "AP 近三天的查询未返回带原文链接的可用资讯。" :
      limited ? "AP 本轮只检查近三天的最新一页资讯。" : "";
    return { events, warning, sourceCount: valid.size };
  } catch (error) {
    if (error instanceof ApError) throw error;
    throw new ApError(signal.aborted ? "AP Media API 请求超时。" : "无法完成 AP Media API 请求。", "unavailable");
  }
}

module.exports = { fetchApNews };
