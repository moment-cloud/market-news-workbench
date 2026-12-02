"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { fetchJin10Flash } = require("../server/jin10.cjs");

const endpoint = "https://mcp.jin10.com/mcp";
const testToken = "fixture.jin10-token";
const flashId = "20261202090801003456";
const sample = {
  id: flashId,
  title: "",
  content: "A 股市场发生新变化。该快讯正文应当留在响应处理范围内。",
  time: "2026-12-02T09:08:01+08:00",
  url: "https://flash.jin10.com/detail/" + flashId,
};

function payload(items, more = false) {
  return { status: 200, data: { items, next_offset: more ? "1796173681000" : null, has_more: more } };
}

function mockService({
  schema = { type: "object", properties: { limit: { type: "integer", minimum: 1, maximum: 12 } } },
  outcome = { structuredContent: payload([sample]) },
  sse = false,
  paged = false,
  session = false,
} = {}) {
  const requests = [];
  const notices = [];
  async function fetchImpl(url, init) {
    assert.equal(url, endpoint);
    assert.equal(init.redirect, "manual");
    assert.equal(init.headers.Authorization, "Bearer " + testToken);
    assert.ok(init.signal instanceof AbortSignal);
    if (init.method === "DELETE") {
      assert.equal(init.headers["Mcp-Session-Id"], "fixture-session");
      notices.push("closed");
      return new Response(null, { status: 204 });
    }
    assert.equal(init.method, "POST");
    assert.equal(init.headers.Accept, "application/json, text/event-stream");
    const request = JSON.parse(init.body);
    requests.push(request);
    let result;
    switch (request.method) {
      case "initialize":
        assert.equal(request.params.protocolVersion, "2025-11-25");
        return Response.json({
          jsonrpc: "2.0", id: request.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} } },
        }, session ? { headers: { "Mcp-Session-Id": "fixture-session" } } : {});
      case "notifications/initialized":
        assert.equal(request.id, undefined);
        assert.equal(init.headers["MCP-Protocol-Version"], "2025-06-18");
        if (session) assert.equal(init.headers["Mcp-Session-Id"], "fixture-session");
        return new Response(null, { status: 202 });
      case "tools/list":
        result = paged && request.params.cursor === undefined
          ? { tools: [{ name: "list_news" }], nextCursor: "second-page" }
          : { tools: [{ name: "list_flash", inputSchema: schema }] };
        break;
      case "tools/call":
        assert.equal(request.params.name, "list_flash");
        result = outcome;
        break;
      default:
        assert.fail("Unexpected MCP method");
    }
    const message = { jsonrpc: "2.0", id: request.id, result };
    if (!sse) return Response.json(message);
    const notification = { jsonrpc: "2.0", method: "notifications/message" };
    const data = "data: " + JSON.stringify(notification) + "\r\n\r\n" +
      "event: message\r\ndata: " + JSON.stringify(message) + "\r\n\r\n";
    return new Response(data, { headers: { "Content-Type": "text/event-stream; charset=utf-8" } });
  }
  return { fetchImpl, requests, notices };
}

test("golden MCP flow negotiates and cleans up the session, retaining only market metadata", async () => {
  const other = {
    ...sample, id: "123", url: "https://flash.jin10.com/detail/123", content: "美元与欧洲央行资讯",
  };
  const malicious = { ...sample, id: "901", url: "https://example.com/detail/901" };
  const invalidDate = { ...sample, id: "902", url: "https://flash.jin10.com/detail/902", time: "2026-02-31T09:08:01+08:00" };
  const outcome = { structuredContent: payload([sample, sample, other, malicious, invalidDate], true) };
  const mock = mockService({ outcome, sse: true, paged: true, session: true });
  const output = await fetchJin10Flash(testToken, mock.fetchImpl);
  assert.equal(output.sourceCount, 2);
  assert.equal(output.events.length, 1);
  assert.match(output.warning, /最新一页/);
  assert.deepEqual(mock.requests.map(({ method }) => method),
    ["initialize", "notifications/initialized", "tools/list", "tools/list", "tools/call"]);
  assert.equal(mock.requests.at(-2).params.cursor, "second-page");
  assert.deepEqual(mock.requests.at(-1).params.arguments, { limit: 12 });
  assert.deepEqual(mock.notices, ["closed"]);
  const [event] = output.events;
  assert.equal(event.id, "jin10-" + flashId);
  assert.equal(event.sourceId, "jin10");
  assert.deepEqual(event.sectors, ["a-share-market"]);
  assert.deepEqual(event.targets, []);
  assert.deepEqual(event.securities, []);
  assert.equal(event.title, "金十快讯 · A 股市场");
  assert.equal(event.timestamp, "2026-12-02T01:08:01.000Z");
  assert.equal(event.url, sample.url);
  assert.ok(!JSON.stringify(output).includes(sample.content));
});

test("extracts a tool text result and withholds events outside the market scope", async () => {
  const other = { ...sample, content: "欧洲央行发布声明。", title: "欧洲央行发布声明" };
  const outcome = { content: [{ type: "text", text: JSON.stringify(payload([other])) }] };
  const { fetchImpl } = mockService({ outcome });
  assert.deepEqual(await fetchJin10Flash(testToken, fetchImpl), {
    events: [], warning: "", sourceCount: 1,
  });
});

test("fails closed on empty or invalid tool records and unexpected required arguments", async () => {
  for (const outcome of [
    {}, { structuredContent: payload([]) }, { structuredContent: payload([{ ...sample, url: "http://flash.jin10.com/detail/" + flashId }]) },
  ]) {
    await assert.rejects(fetchJin10Flash(testToken, mockService({ outcome }).fetchImpl), { code: "format-error" });
  }
  const { fetchImpl, requests } = mockService({
    schema: { type: "object", properties: { unsupported: { type: "string" } }, required: ["unsupported"] },
  });
  await assert.rejects(fetchJin10Flash(testToken, fetchImpl), { code: "format-error" });
  assert.equal(requests.at(-1).method, "tools/list");
});

test("401 and redirects stop at the fixed endpoint without disclosing remote errors or tokens", async () => {
  for (const [status, code] of [[401, "unauthorized"], [403, "forbidden"], [429, "rate-limited"], [302, "format-error"]]) {
    let calls = 0;
    const denyingFetch = async (url, init) => {
      calls += 1;
      assert.equal(url, endpoint);
      assert.equal(init.redirect, "manual");
      return new Response("private vendor response " + testToken, {
        status,
        headers: { "WWW-Authenticate": 'Bearer resource_metadata="http://localhost:8080/"', Location: "https://other.example/" },
      });
    };
    await assert.rejects(fetchJin10Flash(testToken, denyingFetch), (error) =>
      error.code === code && !error.message.includes(testToken) && !error.message.includes("private vendor response"));
    assert.equal(calls, 1);
  }
});
