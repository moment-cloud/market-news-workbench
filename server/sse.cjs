"use strict";

const SSE_ISSUER_ROOT = "https://www.sse.com.cn/js/common/stocks/new/";
const SSE_DOCUMENT_ORIGIN = "https://star.sse.com.cn";
const FETCH_TIMEOUT_MS = 8000;
const MAX_SCRIPT_LENGTH = 2_000_000;
const SHANGHAI_EQUITY_CODE = /^(?:60[0135]|68[89])\d{3}$/;
const DOCUMENT_PATH = /^\/disclosure\/listedinfo\/announcement\/c\/(?:new\/)?\d{4}-\d{2}-\d{2}\/([A-Za-z0-9_-]+)\.pdf$/i;

function readIssuerRows(script, symbol) {
  // The public company page publishes an assignment-free array of literal records.
  // Read that format as text without loading or executing its JavaScript.
  const shell = new RegExp(String.raw`^(?:\s*//[^\r\n]*)*\s*function\s+get_${symbol}\s*\(\s*\)\s*\{\s*var\s+_t\s*=\s*(?:new\s+Array\s*\(\s*\)|\[\s*\])\s*;([\s\S]*?)\breturn\s+_t\s*;\s*\}\s*;?\s*$`);
  const body = shell.exec(script)?.[1];
  if (body === undefined) throw new Error("上交所公告响应格式不符，未找到标的公告列表");

  const rowPattern = /\s*_t\s*\.\s*push\s*\(\s*\{((?:"(?:\\.|[^"\\])*"|[^"{}])*)\}\s*\)\s*;/gy;
  const rows = [];
  let position = 0;
  for (let row = rowPattern.exec(body); row; row = rowPattern.exec(body)) {
    rows.push(readFields(row[1]));
    position = rowPattern.lastIndex;
  }
  if (body.slice(position).trim()) throw new Error("上交所公告响应包含无法识别的记录");
  return rows;
}

function readFields(body) {
  const fieldPattern = /\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*:\s*("(?:\\.|[^"\\])*"|null)\s*(?:,|$)/gy;
  const fields = new Map();
  let position = 0;
  for (let field = fieldPattern.exec(body); field; field = fieldPattern.exec(body)) {
    if (fields.has(field[1])) throw new Error("上交所公告记录含重复字段");
    try {
      fields.set(field[1], JSON.parse(field[2]));
    } catch {
      throw new Error("上交所公告记录含无法识别的字段值");
    }
    position = fieldPattern.lastIndex;
  }
  if (body.slice(position).trim()) throw new Error("上交所公告记录格式不符");
  return fields;
}

function classify(title, reportType) {
  if (/股票交易.*(?:异常波动|风险提示)|风险警示|终止上市|立案调查|行政处罚|重大风险|债务逾期/.test(title)) {
    return { topic: "risk", importance: "high", label: "监管与风险公告" };
  }
  if (reportType === "定期报告" || /业绩(?:预告|快报|修正)|(?:年度|半年度|第[一二三四]季度)报告(?:摘要|全文)?$/.test(title)) {
    return { topic: "earnings", importance: "high", label: "财报与业绩公告" };
  }
  if (/中标|重大合同|签订.{0,40}(?:合同|协议)|重大资产(?:重组|购买)|重大投资/.test(title)) {
    return { topic: "operations", importance: "high", label: "订单与业务进展公告" };
  }
  return { topic: "governance", importance: "normal", label: "公司公告" };
}

function toEvent(fields, symbol) {
  const title = fields.get("bulletin_title")?.trim();
  const date = fields.get("bulletin_date");
  const path = fields.get("bulletin_file_url");
  const dateValue = /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(`${date}T00:00:00Z`) : NaN;
  if (fields.get("stock_code") !== symbol || !title || typeof path !== "string" ||
      !Number.isFinite(dateValue) || new Date(dateValue).toISOString().slice(0, 10) !== date) {
    throw new Error("上交所公告记录的标的、标题、日期或链接无效");
  }

  // Other attachment types are outside the PDF announcement feed.
  if (!/\.pdf$/i.test(path)) return null;
  const documentId = DOCUMENT_PATH.exec(path)?.[1];
  if (!documentId) throw new Error("上交所公告 PDF 路径格式不符");

  const { topic, importance, label } = classify(title, fields.get("bulletin_large_type"));
  const securityName = fields.get("SECURITY_NAME")?.trim() || symbol;
  return {
    id: `sse-${documentId}`,
    title,
    summary: `${securityName}在上交所披露${label}。`,
    sourceId: "sse",
    securities: [{ market: "SH", symbol }],
    targets: [],
    sectors: [],
    topic,
    importance,
    // The exchange feed supplies a disclosure date; midnight is only the sort key.
    timestamp: `${date}T00:00:00+08:00`,
    displayTime: `${date} · 上交所披露`,
    url: `${SSE_DOCUMENT_ORIGIN}${path}`,
  };
}

async function fetchSseAnnouncements(symbol, fetchImpl = fetch) {
  if (typeof symbol !== "string" || !SHANGHAI_EQUITY_CODE.test(symbol)) {
    throw new TypeError("上交所公告需要六位沪市 A 股证券代码");
  }

  let response;
  let script;
  try {
    response = await fetchImpl(`${SSE_ISSUER_ROOT}${symbol}.js`, {
      redirect: "error",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch (error) {
    throw new Error("无法访问上交所公告来源", { cause: error });
  }
  if (!response.ok) throw new Error(`上交所公告来源不可用（HTTP ${response.status}）`);
  try {
    script = await response.text();
  } catch (error) {
    throw new Error("无法读取上交所公告响应", { cause: error });
  }
  if (typeof script !== "string" || script.length > MAX_SCRIPT_LENGTH) {
    throw new Error("上交所公告响应体超出可处理范围");
  }

  const events = new Map();
  for (const row of readIssuerRows(script, symbol)) {
    const event = toEvent(row, symbol);
    if (event && !events.has(event.id)) events.set(event.id, event);
  }
  return [...events.values()].sort((first, second) => second.timestamp.localeCompare(first.timestamp));
}

module.exports = { fetchSseAnnouncements };
