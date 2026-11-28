"use strict";

const SEARCH_URL = "https://www.cninfo.com.cn/new/hisAnnouncement/query";
const ISSUER_URL = "https://www.cninfo.com.cn/new/information/topSearch/query";
const DOCUMENT_ORIGIN = "https://static.cninfo.com.cn";
const SHENZHEN_EQUITY = /^(?:00[0-3]|30[01])\d{3}$/;
const DOCUMENT_PATH = /^\/finalpage\/(\d{4}-\d{2}-\d{2})\/(\d+)\.pdf$/i;
const DAY_MS = 86_400_000;
const BEIJING_OFFSET = 8 * 60 * 60 * 1000;
const PAGE_SIZE = 30;
const MAX_PAGES = 3;
const MAX_RESPONSE = 2_000_000;
const issuerCache = new Map();

function localTime(milliseconds) {
  return new Date(milliseconds + BEIJING_OFFSET).toISOString();
}

function classify(title) {
  if (/重大诉讼|股票交易.*(?:异常波动|风险提示)|风险警示|终止上市|立案调查|行政处罚|重大风险|债务逾期|股份质押/.test(title)) {
    return { topic: "risk", importance: "high" };
  }
  if (/业绩(?:预告|快报|修正)|(?:年度|半年度|[一二三四]季度)报告(?:摘要|全文)?$/.test(title)) {
    return { topic: "earnings", importance: "high" };
  }
  if (/中标|重大合同|签订.{0,40}(?:合同|协议)|重大资产(?:重组|购买)|重大投资/.test(title)) {
    return { topic: "operations", importance: "high" };
  }
  return { topic: "governance", importance: "normal" };
}

function toEvent(record, symbol, organization, firstDate, lastDate) {
  if (record?.secCode !== symbol || record.orgId !== organization) return null;
  const title = typeof record.announcementTitle === "string" ? record.announcementTitle.trim() : "";
  const issuer = typeof record.secName === "string" ? record.secName.trim() : "";
  const published = record.announcementTime;
  if (!title || title.length > 500 || !issuer || issuer.length > 80 ||
      !Number.isSafeInteger(published) || Math.abs(published) > 8_640_000_000_000_000 - BEIJING_OFFSET) return null;
  const time = localTime(published);
  const day = time.slice(0, 10);
  if (day < firstDate || day > lastDate) return null;

  let original;
  try { original = new URL(record.adjunctUrl, DOCUMENT_ORIGIN + "/"); }
  catch { return null; }
  const match = DOCUMENT_PATH.exec(original.pathname);
  if (original.origin !== DOCUMENT_ORIGIN || original.username || original.password ||
      original.search || original.hash || !match || match[2] !== String(record.announcementId)) return null;

  const clock = time.slice(11, 16);
  const publicationLabel = clock === "00:00" ? day : day + " " + clock + " 北京时间";
  return {
    id: "cninfo-" + match[2],
    title: title.startsWith(issuer + "：") ? title : issuer + "：" + title,
    summary: issuer + "在巨潮资讯披露公司公告。",
    sourceId: "cninfo",
    securities: [{ market: "SZ", symbol }],
    targets: [],
    sectors: [],
    ...classify(title),
    timestamp: new Date(published).toISOString(),
    displayTime: publicationLabel + " · 巨潮资讯披露",
    url: original.href,
  };
}

async function postJson(url, fields, signal, fetchImpl) {
  let response;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers: { Accept: "application/json" },
      body: new URLSearchParams(fields),
      redirect: "error",
      signal,
    });
  } catch (error) {
    throw new Error("无法访问巨潮资讯公开公告。", { cause: error });
  }
  if (!response.ok) throw new Error("巨潮资讯公开公告不可用（HTTP " + response.status + "）。");
  try {
    const raw = await response.text();
    if (raw.length > MAX_RESPONSE) throw new Error("Response too large");
    return JSON.parse(raw);
  } catch (error) {
    throw new Error("巨潮资讯公开公告响应格式不符。", { cause: error });
  }
}

async function resolveIssuer(symbol, signal, fetchImpl) {
  // Use the publisher's current identifier, since issuer IDs do not share one numeric format.
  const cached = fetchImpl === fetch ? issuerCache.get(symbol) : null;
  if (cached && Date.now() < cached.expires) return cached.organization;
  const issuers = await postJson(ISSUER_URL, { keyWord: symbol, maxNum: "10" }, signal, fetchImpl);
  if (!Array.isArray(issuers)) throw new Error("巨潮资讯证券查询响应格式不符。");
  const ids = new Set(issuers.filter((issuer) => issuer?.code === symbol && issuer.category === "A股" &&
    typeof issuer.orgId === "string" && /^[a-z0-9_-]{1,40}$/i.test(issuer.orgId)).map((issuer) => issuer.orgId));
  if (ids.size !== 1) throw new Error("巨潮资讯未能确认该深市证券的公司编号。");
  const [organization] = ids;
  if (fetchImpl === fetch) issuerCache.set(symbol, { organization, expires: Date.now() + DAY_MS });
  return organization;
}

async function fetchSzseAnnouncements(symbol, fetchImpl = fetch, now = Date.now()) {
  if (typeof symbol !== "string" || !SHENZHEN_EQUITY.test(symbol)) {
    throw new TypeError("巨潮资讯深市公告需要六位深市 A 股证券代码。");
  }
  const firstDate = localTime(now - 89 * DAY_MS).slice(0, 10);
  const lastDate = localTime(now).slice(0, 10);
  const signal = AbortSignal.timeout(12_000);
  const organization = await resolveIssuer(symbol, signal, fetchImpl);
  const events = new Map();
  let matchingPublisherRows = 0;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const body = await postJson(SEARCH_URL, {
      pageNum: String(page), pageSize: String(PAGE_SIZE), column: "szse", tabName: "fulltext",
      plate: "sz", stock: symbol + "," + organization, seDate: firstDate + "~" + lastDate,
    }, signal, fetchImpl);
    const rows = body?.announcements === null && body.totalRecordNum === 0 ? [] : body?.announcements;
    if (!Array.isArray(rows) || typeof body.hasMore !== "boolean") throw new Error("巨潮资讯公开公告响应格式不符。");
    for (const record of rows) {
      if (record?.secCode !== symbol) continue;
      matchingPublisherRows += 1;
      const event = toEvent(record, symbol, organization, firstDate, lastDate);
      if (event) events.set(event.id, event);
    }
    if (!body.hasMore) break;
  }
  if (!events.size && matchingPublisherRows) throw new Error("巨潮资讯返回了匹配证券，但其公告原文或时间未通过核验。");
  return [...events.values()].sort((first, second) => second.timestamp.localeCompare(first.timestamp));
}

module.exports = { fetchSzseAnnouncements };
