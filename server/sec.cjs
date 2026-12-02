"use strict";

const directoryUrl = "https://www.sec.gov/files/company_tickers_exchange.json";
const submissionsOrigin = "https://data.sec.gov";
const exchangeNames = new Map([["Nasdaq", "NASDAQ"], ["NYSE", "NYSE"], ["NYSE American", "NYSEAMERICAN"]]);
const formNames = new Map([
  ["8-K", ["重大事项报告", "operations"]], ["6-K", ["外国发行人动态报告", "operations"]],
  ["10-K", ["年度报告", "earnings"]], ["10-Q", ["季度报告", "earnings"]],
  ["20-F", ["外国发行人年度报告", "earnings"]], ["40-F", ["加拿大发行人年度报告", "earnings"]],
  ["S-1", ["证券注册文件", "governance"]], ["F-1", ["外国发行人证券注册文件", "governance"]],
  ["DEF 14A", ["股东大会委托书", "governance"]], ["SC 13D", ["持股权益披露", "governance"]],
  ["SCHEDULE 13D", ["持股权益披露", "governance"]],
]);
let directoryCache;
let nextRequestAt = 0;

function validSecContact(value) {
  return typeof value === "string" && value.length <= 160 &&
    /^[A-Z0-9.!%_+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i.test(value);
}

async function getJson(url, contact, fetchImpl) {
  if (fetchImpl === fetch) {
    const now = Date.now();
    const scheduled = Math.max(now, nextRequestAt);
    nextRequestAt = scheduled + 200;
    if (scheduled > now) await new Promise((resolve) => setTimeout(resolve, scheduled - now));
  }
  const response = await fetchImpl(url, {
    headers: { Accept: "application/json", "User-Agent": `MarketNewsWorkbench ${contact}` },
    redirect: "error", signal: AbortSignal.timeout(9000),
  });
  if (!response.ok) {
    if ([403, 429].includes(response.status)) throw new Error(`SEC 拒绝或限制本次查询（HTTP ${response.status}）。请核对联系邮箱和访问频率。`);
    throw new Error(`SEC 公开数据读取失败（HTTP ${response.status}）。`);
  }
  return response.json();
}

async function issuerDirectory(contact, fetchImpl) {
  const now = Date.now();
  if (fetchImpl === fetch && directoryCache?.expires > now) return directoryCache.issuers;
  const body = await getJson(directoryUrl, contact, fetchImpl);
  const fields = body?.fields;
  if (!Array.isArray(fields) || !Array.isArray(body.data)) throw new Error("SEC 公司名录格式已变化。");
  const indexes = ["cik", "name", "ticker", "exchange"].map((name) => fields.indexOf(name));
  if (indexes.includes(-1)) throw new Error("SEC 公司名录缺少证券字段。");
  const issuers = new Map();
  for (const row of body.data) {
    if (!Array.isArray(row)) continue;
    const [cik, name, ticker, exchange] = indexes.map((index) => row[index]);
    const market = exchangeNames.get(exchange);
    if (market && /^[A-Z0-9.-]{1,12}$/.test(ticker) && /^[1-9]\d{0,9}$/.test(cik) && typeof name === "string") {
      const key = `${market}:${ticker}`;
      if (issuers.has(key) && issuers.get(key)?.cik !== Number(cik)) issuers.set(key, null);
      else issuers.set(key, { cik: Number(cik), name: name.trim().slice(0, 180) });
    }
  }
  if (!issuers.size) throw new Error("SEC 公司名录未返回可识别的美股记录。");
  if (fetchImpl === fetch) directoryCache = { expires: now + 24 * 60 * 60 * 1000, issuers };
  return issuers;
}

async function fetchSecFilings({ symbol, market, contact }, fetchImpl = fetch) {
  if (!validSecContact(contact)) throw new Error("请先在来源状态填写用于 SEC 公平访问的联系邮箱。");
  if (!["NASDAQ", "NYSE", "NYSEAMERICAN"].includes(market) || !/^[A-Z0-9.-]{1,12}$/.test(symbol)) throw new Error("SEC 需要受支持的美股交易所和代码。");
  const issuer = (await issuerDirectory(contact, fetchImpl)).get(`${market}:${symbol}`);
  if (!issuer) throw new Error("SEC 未确认该交易所与证券代码的唯一公司编号。");
  const padded = String(issuer.cik).padStart(10, "0");
  const submission = await getJson(`${submissionsOrigin}/submissions/CIK${padded}.json`, contact, fetchImpl);
  const recent = submission?.filings?.recent;
  if (Number(submission?.cik) !== issuer.cik || !recent || !Array.isArray(recent.accessionNumber) ||
      !["form", "primaryDocument", "acceptanceDateTime", "filingDate"].every((key) => Array.isArray(recent[key]))) {
    throw new Error("SEC 申报结果的公司编号或响应格式不符。");
  }
  const events = [];
  for (const [index, accession] of recent.accessionNumber.slice(0, 80).entries()) {
    const form = recent.form[index];
    const type = typeof form === "string" && formNames.get(form.replace(/\/A$/, ""));
    const document = recent.primaryDocument[index];
    const filingDate = recent.filingDate[index];
    const acceptance = recent.acceptanceDateTime[index];
    if (!type || !/^\d{10}-\d\d-\d{6}$/.test(accession) ||
        !/^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,150}\.(?:html?|txt)$/i.test(document) ||
        !/^\d{4}-\d\d-\d\d$/.test(filingDate) || !Number.isFinite(Date.parse(filingDate))) continue;
    const accepted = typeof acceptance === "string" && /(?:Z|[+-]\d\d:\d\d)$/.test(acceptance) ? Date.parse(acceptance) : NaN;
    const timestamp = Number.isFinite(accepted) ? new Date(accepted).toISOString() : `${filingDate}T00:00:00.000Z`;
    const published = Number.isFinite(accepted)
      ? new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", dateStyle: "short", timeStyle: "short" }).format(accepted) + " 北京时间 · SEC 接收"
      : `${filingDate} · SEC 申报日期`;
    events.push({ id: `sec-${issuer.cik}-${accession}`, sourceId: "sec", title: `${issuer.name} · ${form} ${type[0]}`,
      summary: `该公司向 SEC 提交 ${form} 文件。详情见披露原文。`, topic: type[1], importance: ["earnings", "operations"].includes(type[1]) ? "high" : "normal",
      timestamp, displayTime: published, url: `https://www.sec.gov/Archives/edgar/data/${issuer.cik}/${accession.replace(/-/g, "")}/${document}`,
      securities: [{ market, symbol }], sectors: [], targets: [] });
  }
  return events;
}

module.exports = { fetchSecFilings, validSecContact };
