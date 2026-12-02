"use strict";

const endpoint = "https://mcp.jin10.com/mcp";
const articleOrigin = "https://flash.jin10.com";
const supportedVersions = ["2025-11-25", "2025-06-18", "2025-03-26"];
const clientInfo = { name: "market-news-workbench", version: "0.1.0" };
const timeoutMs = 12_000;
const maxBytes = 512_000;
const pageSize = 30;
const marketWords = /A[\s-]?股|沪深(?:北)?(?:两市|三市|股市|交易所|市场)|沪指|上证(?:指数|综指)|深成指|深证指数|创业板指|科创(?:50|综指)|北证50|中证(?:全指|A\d+|300|500|1000)|融资保证金|中央汇金.{0,20}(?:稳市|增持ETF)|(?:证券|股市|资本市场).{0,16}(?:稳市|稳定|平准基金)/iu;

class Jin10Error extends Error {
  constructor(message, code = "format-error") {
    super(message);
    this.code = code;
  }
}

const messages = new Map([
  [401, ["金十 MCP 令牌认证失败，请检查令牌是否有效。", "unauthorized"]],
  [403, ["当前金十账号无权调用 MCP 快讯。", "forbidden"]],
  [429, ["金十 MCP 调用达到频率或额度限制。", "rate-limited"]],
]);

function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseMessage(text) {
  try { return JSON.parse(text); }
  catch { throw new Jin10Error("金十 MCP 返回了无效 JSON。"); }
}

async function readRpc(response, id) {
  const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (!response.body || (type !== "application/json" && type !== "text/event-stream")) {
    throw new Jin10Error("金十 MCP 响应类型无效。");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let pending = "";
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) throw new Jin10Error("金十 MCP 响应超过处理上限。");
      pending += decoder.decode(value, { stream: true });
      if (type === "application/json") continue;

      let boundary;
      while ((boundary = /\r?\n\r?\n/.exec(pending))) {
        const frame = pending.slice(0, boundary.index);
        pending = pending.slice(boundary.index + boundary[0].length);
        const data = frame.split(/\r?\n/).filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).replace(/^ /, "")).join("\n");
        if (!data) continue;
        const message = parseMessage(data);
        if (message?.id === id) return message;
      }
    }
    if (type === "application/json") return parseMessage(pending + decoder.decode());
    throw new Jin10Error("金十 MCP 事件流没有返回本次请求的结果。");
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function createSession(token, fetchImpl, signal) {
  let requestId = 0;
  let sessionId = "";
  let version = "";

  async function call(method, params, notification = false) {
    const id = notification ? undefined : ++requestId;
    const headers = {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    };
    if (sessionId) headers["Mcp-Session-Id"] = sessionId;
    if (version) headers["MCP-Protocol-Version"] = version;
    const response = await fetchImpl(endpoint, {
      method: "POST", headers, signal, redirect: "manual",
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
    });
    if (!response.ok || notification) {
      if (response.body) void response.body.cancel().catch(() => {});
      if (!response.ok) {
        if (messages.has(response.status)) throw new Jin10Error(...messages.get(response.status));
        if (response.status >= 300 && response.status < 400) throw new Jin10Error("金十 MCP 返回了重定向。");
        throw new Jin10Error("金十 MCP 请求未成功。", "unavailable");
      }
      if (response.status !== 202) throw new Jin10Error("金十 MCP 初始化通知没有得到有效确认。");
      return;
    }
    if (method === "initialize") {
      const candidate = response.headers.get("mcp-session-id");
      if (candidate && !/^[\x21-\x7e]{1,256}$/.test(candidate)) throw new Jin10Error("金十 MCP 会话标识无效。");
      sessionId = candidate || "";
    }
    const message = await readRpc(response, id);
    if (message?.jsonrpc !== "2.0" || message.id !== id || message.error || !object(message.result)) {
      throw new Jin10Error("金十 MCP 返回的请求结果无效。");
    }
    return message.result;
  }

  async function initialize() {
    const result = await call("initialize", { protocolVersion: supportedVersions[0], capabilities: {}, clientInfo });
    if (!supportedVersions.includes(result.protocolVersion) || !object(result.capabilities?.tools)) {
      throw new Jin10Error("金十 MCP 没有提供兼容的工具会话。");
    }
    version = result.protocolVersion;
    await call("notifications/initialized", undefined, true);
  }

  async function close() {
    if (!sessionId || !version) return;
    try {
      const response = await fetchImpl(endpoint, {
        method: "DELETE", redirect: "manual", signal: AbortSignal.timeout(2000),
        headers: { Authorization: "Bearer " + token, "Mcp-Session-Id": sessionId, "MCP-Protocol-Version": version },
      });
      if (response.body) void response.body.cancel().catch(() => {});
    } catch { /* The remote server can expire the session. */ }
  }

  return { call, initialize, close };
}

function latestArguments(schema) {
  if (!object(schema) || schema.type !== "object" || (schema.properties !== undefined && !object(schema.properties))) {
    throw new Jin10Error("金十快讯工具缺少可识别的输入定义。");
  }
  const args = {};
  const limit = schema.properties?.limit;
  if (object(limit) && ["integer", "number"].includes(limit.type)) {
    const minimum = Math.max(1, Number.isSafeInteger(limit.minimum) ? limit.minimum : 1);
    const maximum = Math.min(pageSize, Number.isSafeInteger(limit.maximum) ? limit.maximum : pageSize);
    if (minimum <= maximum && (!limit.enum || limit.enum.includes(maximum))) args.limit = maximum;
  }
  if (schema.required !== undefined &&
      (!Array.isArray(schema.required) || schema.required.some((name) => !Object.hasOwn(args, name)))) {
    throw new Jin10Error("金十快讯工具要求当前不支持的输入。");
  }
  return args;
}

async function findListingTool(call) {
  let cursor;
  for (let page = 0; page < 2; page += 1) {
    const list = await call("tools/list", cursor === undefined ? {} : { cursor });
    if (!Array.isArray(list.tools)) break;
    const tool = list.tools.find((entry) => entry?.name === "list_flash");
    if (tool) return tool;
    if (typeof list.nextCursor !== "string" || list.nextCursor.length > 512 || list.nextCursor === cursor) break;
    cursor = list.nextCursor;
  }
  throw new Jin10Error("当前金十账号未返回官方快讯列表工具。", "tool-unavailable");
}

function extractFlash(result) {
  if (result.isError) throw new Jin10Error("金十快讯工具调用未成功。", "unavailable");
  let value = result.structuredContent;
  if (value === undefined && Array.isArray(result.content)) {
    const parts = result.content.filter((entry) => entry?.type === "text");
    if (parts.length === 1 && typeof parts[0].text === "string") value = parseMessage(parts[0].text);
  }
  if (value?.status !== 200 || !Array.isArray(value?.data?.items) || !value.data.items.length) {
    throw new Jin10Error("金十快讯没有返回可验证的列表记录。");
  }
  return value.data;
}

function safeItem(row, token) {
  if (typeof row?.id !== "string" || !/^\d{1,30}$/.test(row.id) || typeof row.url !== "string" ||
      row.url !== articleOrigin + "/detail/" + row.id || row.url.includes(token) ||
      typeof row.time !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(row.time)) {
    return null;
  }
  const timestamp = Date.parse(row.time);
  const day = row.time.slice(0, 10);
  const calendarDate = Date.parse(day);
  if (!Number.isFinite(timestamp) || !Number.isFinite(calendarDate) ||
      new Date(calendarDate).toISOString().slice(0, 10) !== day) return null;
  const title = typeof row.title === "string" ? row.title.replace(/\s+/g, " ").trim() : "";
  const content = typeof row.content === "string" ? row.content.slice(0, 10_000) : "";
  if (!title && !content.trim()) return null;
  return {
    id: row.id, url: row.url, timestamp,
    title: !title.includes(token) ? title.slice(0, 150).toWellFormed() : "",
    matches: marketWords.test(title.slice(0, 1000)) || marketWords.test(content),
  };
}

function normalizePage(page, token) {
  const valid = new Map();
  for (const row of page.items) {
    const item = safeItem(row, token);
    if (item && !valid.has(item.id)) valid.set(item.id, item);
    if (valid.size >= pageSize) break;
  }
  if (!valid.size) throw new Jin10Error("金十快讯没有返回同源且可核验的记录。");

  const events = [...valid.values()].filter((item) => item.matches)
    .sort((a, b) => b.timestamp - a.timestamp)
    .map((item) => ({
      id: "jin10-" + item.id,
      sourceId: "jin10",
      title: item.title || "金十快讯 · A 股市场",
      summary: "金十数据快讯，涉及 A 股市场。",
      timestamp: new Date(item.timestamp).toISOString(),
      displayTime: new Date(item.timestamp + 28_800_000).toISOString().slice(0, 16).replace("T", " ") + " 北京时间 · 金十数据",
      url: item.url,
      topic: "market",
      importance: "normal",
      sectors: ["a-share-market"],
      securities: [],
      targets: [],
    }));
  const warning = page.has_more === true || page.items.length > pageSize ? "金十快讯本轮检查了最新一页。" : "";
  return { events, warning, sourceCount: valid.size };
}

async function fetchJin10Flash(token, fetchImpl = fetch) {
  if (typeof token !== "string" || !/^[A-Za-z0-9._~+/-]{8,1024}={0,2}$/.test(token)) {
    throw new Jin10Error("请提供有效格式的金十 MCP 令牌。", "invalid-token");
  }
  const signal = AbortSignal.timeout(timeoutMs);
  const session = createSession(token, fetchImpl, signal);
  try {
    await session.initialize();
    const tool = await findListingTool(session.call);
    const result = await session.call("tools/call", { name: "list_flash", arguments: latestArguments(tool.inputSchema) });
    return normalizePage(extractFlash(result), token);
  } catch (error) {
    if (error instanceof Jin10Error) throw error;
    throw new Jin10Error(signal.aborted ? "金十 MCP 请求超时。" : "无法完成金十 MCP 请求。", "unavailable");
  } finally {
    await session.close();
  }
}

module.exports = { fetchJin10Flash };
