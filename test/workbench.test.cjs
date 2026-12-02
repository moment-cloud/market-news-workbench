"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");
const { setTimeout: wait } = require("node:timers/promises");
const { createDemo, createServer } = require("../server/index.cjs");
const { createRuntime } = require("../server/runtime.cjs");
const { fetchNvidiaNews } = require("../server/nvidia.cjs");
const { fetchSzseAnnouncements } = require("../server/szse.cjs");
const { requestModel, requestSearchPlan } = require("../server/providers.cjs");
const { digestTime } = require("../server/mail-queue.cjs");

const target = [{ market: "NASDAQ", symbol: "NVDA" }];
const scope = {
  rules: [{ name: "公司公告", active: true, sources: ["nvidia"], targets: ["stock:NASDAQ:NVDA"], threshold: "normal" }],
};
const fixtureKey = "test-only-model-credential";
const planFor = async ({ prompt }) => JSON.stringify({ job_ids: JSON.parse(prompt).lookups.map(({ job_id }) => job_id) });
const sample = (id, date) => ({
  id, sourceId: "nvidia", title: "示例公司发布业务更新 " + id, summary: "这是测试用公开资讯。",
  securities: target, sectors: [], targets: [], topic: "operations", importance: "normal",
  timestamp: date + "T14:00:00.000Z", displayTime: date, url: "https://example.com/news/" + id,
});
const policy = (id, sourceId, sectors, date) => ({
  ...sample(id, date), sourceId, title: "测试政策 " + id, securities: [], sectors,
  topic: sourceId === "gov-policy" ? "market" : "industry", importance: "high",
});
const policyRule = (id, sourceId, sectorId) => ({
  id, name: id, active: true, sources: [sourceId], targets: [sectorId], threshold: "high",
});

function scratch(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "news-workbench-"));
  t.after(() => {
    for (const file of fs.readdirSync(folder)) fs.unlinkSync(path.join(folder, file));
    fs.rmdirSync(folder);
  });
  return folder;
}

test("each demo starts on a separate origin with independent state and browser storage", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "news-workbench-demo-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const regularState = path.join(root, "runtime.json");
  const regularContents = JSON.stringify({ agent: { intervalMinutes: 30 }, activeModelId: "reserved-by-normal-instance" });
  fs.writeFileSync(regularState, regularContents);
  const first = createDemo(root);
  const second = createDemo(root);
  await Promise.all([first, second].map(({ start }) => new Promise((resolve) => start(resolve))));
  try {
    const firstOrigin = `http://127.0.0.1:${first.server.address().port}`;
    const secondOrigin = `http://127.0.0.1:${second.server.address().port}`;
    assert.notEqual(firstOrigin, secondOrigin);
    const [firstHtml, secondHtml] = await Promise.all([firstOrigin, secondOrigin].map(async (origin) => (await fetch(origin)).text()));
    const session = /data-demo-session="(demo-[a-z0-9]+)"/i;
    assert.match(firstHtml, session);
    assert.match(secondHtml, session);
    assert.notEqual(firstHtml.match(session)[1], secondHtml.match(session)[1]);
    const body = JSON.stringify({ enabled: false, intervalMinutes: 5 });
    const changeInterval = (origin) => fetch(firstOrigin + "/api/agent/settings", {
      method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body,
    });
    assert.equal((await changeInterval(secondOrigin)).status, 403);
    const saved = await (await changeInterval(firstOrigin)).json();
    assert.equal(saved.mode, "demo");
    assert.equal(saved.agent.intervalMinutes, 5);
    const untouched = await (await fetch(secondOrigin + "/api/runtime")).json();
    assert.equal(untouched.mode, "demo");
    assert.equal(untouched.agent.intervalMinutes, 15);
    assert.deepEqual(untouched.inbox, []);
    assert.deepEqual(untouched.models, []);
    assert.equal(untouched.mail.configured, false);
    assert.equal(fs.readFileSync(regularState, "utf8"), regularContents);
  } finally {
    await Promise.all([first, second].map(({ server }) => new Promise((resolve) => server.close(resolve))));
  }
});

test("official RSS adapter accepts NVDA and keeps the publisher's URL and time", async () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
    <rss version="2.0"><channel><title>NVIDIA Press Releases</title>
      <item><title>NVIDIA Announces Financial Results &amp; Update</title>
        <link>https://nvidianews.nvidia.com/news/test-financial-results</link>
        <pubDate>Mon, 23 Nov 2026 13:55:00 GMT</pubDate>
      </item>
    </channel></rss>`;
  const load = async (url) => {
    assert.equal(url, "https://nvidianews.nvidia.com/cats/press_release.xml");
    return new Response(xml, { headers: { "Content-Type": "text/xml" } });
  };
  await assert.rejects(fetchNvidiaNews("MSFT", load));
  const [entry] = await fetchNvidiaNews("NVDA", load);
  assert.equal(entry.sourceId, "nvidia");
  assert.deepEqual(entry.securities, target);
  assert.equal(entry.topic, "earnings");
  assert.equal(entry.timestamp, "2026-11-23T13:55:00.000Z");
  assert.equal(entry.title, "NVIDIA Announces Financial Results & Update");
  assert.equal(entry.url, "https://nvidianews.nvidia.com/news/test-financial-results");
});

test("the HTTP workflow saves originals, enriches via the activated model, and deduplicates", async (t) => {
  const stateDir = scratch(t);
  const records = [sample("id-one", "2026-11-22"), sample("id-two", "2026-11-23")];
  const calls = [];
  const { server, start } = createServer({
    port: 0, stateDir, env: {}, fetchPressReleases: async () => records,
    planSearch: planFor,
    encrypt: () => "test-ciphertext", decrypt: () => fixtureKey,
    callModel: async (request) => {
      calls.push(request);
      return request.instructions ? '{"summary":"公司发布业务进展。","verify":"请核对是否披露项目规模。"}' : "连接成功";
    },
  });
  await new Promise((resolve) => start(resolve));
  try {
    const base = "http://127.0.0.1:" + server.address().port;
    const post = async (route, payload, origin = base) => {
      const response = await fetch(base + route, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: origin },
        body: JSON.stringify(payload),
      });
      return { status: response.status, body: await response.json() };
    };
    assert.equal((await post("/api/agent/scan", scope, "https://example.com")).status, 403);
    assert.equal((await fetch(base + "/markets/commodities/silver/index.html")).status, 404);
    const retiredDirectory = await fetch(base + "/sources/index.html", { redirect: "manual" });
    assert.equal(retiredDirectory.headers.get("location"), "/#sources");
    assert.equal((await post("/api/agent/scan", {
      rules: [{ ...scope.rules[0], targets: ["stock:SH:600162"] }],
    })).status, 400);
    const saved = await post("/api/models", { provider: "OpenAI", model: "test-model", key: fixtureKey });
    assert.equal(saved.status, 200);
    const { id } = saved.body.models[0];
    assert.equal((await post("/api/models/activate", { id })).status, 400);
    assert.equal((await post("/api/models/test", { id })).status, 200);
    assert.equal((await post("/api/models/activate", { id })).status, 200);
    const checked = await post("/api/agent/scan", scope);
    assert.equal(checked.status, 200);
    assert.equal(checked.body.inbox.length, 2);
    assert.equal(checked.body.inbox[0].id, "id-two");
    assert.equal(checked.body.inbox[0].analysisVerify, "请核对是否披露项目规模。");
    assert.equal(checked.body.inbox[0].searchModel, "test-model");
    assert.equal(checked.body.agent.lastSearch.successfulJobs, 1);
    assert.deepEqual(checked.body.inbox[0].hits, ["公司公告"]);
    assert.equal(checked.body.agent.sourceHealth.nvidia.succeeded, 1);
    assert.equal((await post("/api/agent/scan", scope)).body.inbox.length, 2);
    assert.equal(calls.length, 3);
    assert.match(calls[1].prompt, /NASDAQ:NVDA/);
    assert.doesNotMatch(calls[1].prompt, /example\.com|test-only-model-credential/);
    assert.doesNotMatch(JSON.stringify(checked.body), /test-only-model-credential|test-ciphertext/);
    assert.doesNotMatch(fs.readFileSync(path.join(stateDir, "runtime.json"), "utf8"), /test-only-model-credential/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

async function waitForCheck(runtime) {
  const deadline = Date.now() + 5000;
  do {
    await wait(25);
    const state = runtime.status().agent;
    if (state.lastScan && !state.running && Date.parse(state.nextScan) > Date.now() + 5000) return;
  } while (Date.now() < deadline);
  assert.fail("The scheduled scan did not finish");
}

test("paused subscriptions can query the available history without enabling collection", async (t) => {
  const records = Array.from({ length: 26 }, (_, index) => sample("result-" + (index + 1), "2026-11-" + String(index + 1).padStart(2, "0")));
  const runtime = createRuntime({ stateDir: scratch(t), env: {}, fetchPressReleases: async () => records });
  t.after(runtime.close);
  const paused = { rules: [{ ...scope.rules[0], active: false }], allowPaused: true };
  await runtime.scanNow(paused);
  assert.deepEqual(runtime.status().inbox.map(({ id }) => id), records.toReversed().map(({ id }) => id));
  assert.equal(runtime.status().agent.enabled, false);
  assert.equal(runtime.status().agent.configuredRules, 0);
  assert.ok(runtime.status().agent.lastScan);
  assert.equal(runtime.status().agent.lastAutomaticScan, "");
  await assert.rejects(runtime.scanNow({ rules: paused.rules }), /请启用订阅/);
});

test("runtime streams collection state changes over a same-origin connection", async (t) => {
  const { server, start } = createServer({ port: 0, stateDir: scratch(t), env: {} });
  await new Promise((resolve) => start(resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  const abort = new AbortController();
  try {
    assert.equal((await fetch(base + "/api/runtime/events", { headers: { Origin: "https://example.com" } })).status, 403);
    const stream = await fetch(base + "/api/runtime/events", { signal: abort.signal });
    assert.match(stream.headers.get("content-type"), /text\/event-stream/);
    const reader = stream.body.getReader();
    assert.match(Buffer.from((await reader.read()).value).toString(), /event: changed/);
    const response = await fetch(base + "/api/agent/settings", {
      method: "POST", headers: { "Content-Type": "application/json", Origin: base },
      body: JSON.stringify({ enabled: false, intervalMinutes: 5 }),
    });
    assert.equal((await response.json()).agent.intervalMinutes, 5);
    assert.match(Buffer.from((await reader.read()).value).toString(), /event: changed/);
    await reader.cancel();
  } finally {
    abort.abort();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("policy jobs deduplicate source fetches and match only the selected policy sectors", async (t) => {
  const stateDir = scratch(t);
  const touched = [];
  const provincial = policy("province", "gd-policy", ["semiconductors", "ai-chips"], "2026-11-26");
  const council = policy("council", "gov-policy", ["a-share-market"], "2026-11-27");
  const runtime = createRuntime({
    stateDir, env: {}, fetchPolicies: async (id) => {
      touched.push(id);
      return id === "gd-policy"
        ? { events: [provincial, policy("other", id, ["nonferrous"], "2026-11-28")], warning: "一条政策详情暂时不可读" }
        : { events: [council], warning: "" };
    },
  });
  t.after(runtime.close);
  await assert.rejects(runtime.scanNow({ rules: [policyRule("仅个股", "gd-policy", "stock:SH:603986")] }), /覆盖该标的或板块/);
  const rules = [
    policyRule("半导体", "gd-policy", "semiconductors"),
    policyRule("AI 芯片", "gd-policy", "ai-chips"),
    policyRule("A 股市场", "gov-policy", "a-share-market"),
  ];
  await runtime.scanNow({ rules });
  assert.deepEqual(touched, ["gd-policy", "gov-policy"]);
  const status = runtime.status();
  assert.equal(status.agent.lastSearch.status, "source-only");
  assert.deepEqual(status.inbox.map(({ id, hits }) => [id, hits]), [["council", ["A 股市场"]], ["province", ["半导体", "AI 芯片"]]]);
  assert.equal(status.agent.sourceHealth["gd-policy"].records, 1);
  assert.match(status.agent.sourceHealth["gd-policy"].error, /暂时不可读/);
  assert.deepEqual(status.inbox[0].event.securities, []);
});

test("a new policy in a scheduled scan can notify once across restarts", async (t) => {
  const stateDir = scratch(t);
  const source = "gov-policy";
  const makeEvent = (id, date) => policy(id, source, ["a-share-market"], date);
  let records = [makeEvent("existing", "2026-11-26")];
  const delivered = [];
  const options = {
    stateDir, env: {}, fetchPolicies: async () => ({ events: records, warning: "" }),
    encrypt: () => "fixture-cipher", decrypt: () => fixtureKey,
    sendMail: async (_, __, message) => { delivered.push(message); },
  };
  let runtime = createRuntime(options);
  try {
    runtime.saveMail({ host: "smtp.example.com", port: 465, username: "sender@example.com", recipient: "reader@example.com", password: fixtureKey });
    runtime.updateAgent({ enabled: true, intervalMinutes: 5,
      rules: [{ ...policyRule("A 股市场", source, "a-share-market"), channels: ["email"], cadence: "instant" }] });
    await waitForCheck(runtime);
    assert.equal(delivered.length, 0);
    runtime.close();
    records = [makeEvent("market-update", "2026-11-27"), ...records];
    runtime = createRuntime(options);
    await waitForCheck(runtime);
    const deadline = Date.now() + 2000;
    while (!delivered.length && Date.now() < deadline) await wait(25);
    assert.equal(delivered.length, 1);
    assert.match(delivered[0].text, /market-update/);
    assert.doesNotMatch(delivered[0].text, /existing/);
    runtime.close();
    runtime = createRuntime(options);
    await waitForCheck(runtime);
    assert.equal(delivered.length, 1);
  } finally {
    runtime.close();
  }
});

test("source setup requires explicit consent and successful proofs before SEC and Jin10 can collect", async (t) => {
  const stateDir = scratch(t);
  let secReads = 0;
  let tokenReads = 0;
  const runtime = createRuntime({
    stateDir, env: {}, encrypt: () => "sample-source-cipher", decrypt: () => "fixture-only-token",
    fetchSec: async (request) => {
      secReads++;
      assert.equal(request.contact, "example@example.com");
      return [{ ...sample("filed", "2026-11-30"), sourceId: "sec" }];
    },
    fetchJin10: async (token) => {
      tokenReads++;
      assert.equal(token, "fixture-only-token");
      return { sourceCount: 1, warning: "", events: [policy("flash", "jin10", ["a-share-market"], "2026-11-30")] };
    },
  });
  t.after(runtime.close);
  const scopeSec = { rules: [{ ...scope.rules[0], sources: ["sec"] }] };
  const scopeJin = { rules: [policyRule("市场快讯", "jin10", "a-share-market")] };
  await assert.rejects(runtime.scanNow(scopeSec), /覆盖该标的或板块/);
  await assert.rejects(runtime.scanNow(scopeJin), /覆盖该标的或板块/);
  assert.throws(() => runtime.saveSourceAccess({ sourceId: "sec", contact: "example@example.com" }), /确认/);
  runtime.saveSourceAccess({ sourceId: "sec", contact: "example@example.com", allowContact: true });
  runtime.saveSourceAccess({ sourceId: "jin10", token: "fixture-only-token" });
  await assert.rejects(runtime.probeSourceAccess({ sourceId: "jin10" }), /确认/);
  assert.equal(tokenReads, 0);
  assert.equal(secReads, 0);
  runtime.saveSourceAccess({ sourceId: "jin10", allowLocalUse: true });
  await runtime.probeSourceAccess({ sourceId: "sec" });
  await runtime.probeSourceAccess({ sourceId: "jin10" });
  await runtime.scanNow({ rules: [...scopeSec.rules, ...scopeJin.rules] });
  const result = runtime.status();
  assert.equal(result.sourceAccess.sec.available, true);
  assert.equal(result.sourceAccess.jin10.available, true);
  assert.equal(result.inbox.find(({ id }) => id === "flash").analysisStatus, "local-only");
  assert.doesNotMatch(JSON.stringify(result), /example@example\.com|sample-source-cipher|fixture-only-token/);
});

test("CME announces only the clearing theme and is removed without being archived", async (t) => {
  const stateDir = scratch(t);
  const notice = policy("cme-only-fixture", "cme", ["cme-notices"], "2026-12-02");
  let present = true;
  const runtime = createRuntime({ stateDir, env: {}, fetchMetals: async () => {
    if (!present) throw new Error("fixture feed unavailable");
    return { events: [notice], warning: "" };
  } });
  t.after(runtime.close);
  await assert.rejects(runtime.scanNow({ rules: [policyRule("白银", "cme", "comex-si")] }), /覆盖该标的或板块/);
  const rules = [policyRule("清算", "cme", "cme-notices")];
  await runtime.scanNow({ rules });
  assert.equal(runtime.status().inbox[0].id, notice.id);
  assert.doesNotMatch(fs.readFileSync(path.join(stateDir, "runtime.json"), "utf8"), /cme-only-fixture/);
  present = false;
  await runtime.scanNow({ rules });
  assert.equal(runtime.status().inbox.length, 0);
  assert.match(runtime.status().agent.sourceHealth.cme.error, /fixture feed unavailable/);
});

test("email only sends a test on request and sends new background matches once across restarts", async (t) => {
  const stateDir = scratch(t);
  const smtp = { host: "smtp.example.com", port: 465, username: "sender@example.com", recipient: "receiver@example.com" };
  const rules = { rules: [{ ...scope.rules[0], id: "confirmed-rule", channels: ["site", "email"], cadence: "instant" }] };
  const messages = [];
  let records = [sample("initial", "2026-11-22")];
  const options = {
    stateDir, env: {}, encrypt: () => "fixture-cipher", decrypt: () => fixtureKey,
    fetchPressReleases: async () => records,
    sendMail: async ({ recipient }, password, message) => {
      assert.equal(password, fixtureKey);
      assert.equal(recipient, smtp.recipient);
      messages.push(message);
    },
  };
  let runtime = createRuntime(options);
  try {
    runtime.updateAgent({ ...scope, enabled: true, intervalMinutes: 5 });
    runtime.saveMail({ ...smtp, password: fixtureKey, subscriptions: rules });
    assert.equal(runtime.status().mail.lastTestAt, "");
    assert.equal(messages.length, 0);
    await runtime.testMail();
    assert.ok(runtime.status().mail.lastTestAt);
    assert.match(messages[0].subject, /测试邮件/);
    await waitForCheck(runtime);
    assert.equal(messages.length, 1);
    assert.equal(runtime.status().mail.pending, 0);
    assert.doesNotMatch(JSON.stringify(runtime.status()), /fixture-cipher|test-only-model-credential/);
    assert.doesNotMatch(fs.readFileSync(path.join(stateDir, "runtime.json"), "utf8"), /test-only-model-credential/);

    runtime.close();
    records = [sample("new-match", "2026-11-23"), ...records];
    runtime = createRuntime(options);
    await waitForCheck(runtime);
    const deadline = Date.now() + 2000;
    while (!runtime.status().mail.sent && Date.now() < deadline) await wait(25);
    assert.equal(runtime.status().mail.sent, 1);
    assert.equal(messages.length, 2);
    assert.match(messages[1].text, /https:\/\/example\.com\/news\/new-match/);
    assert.doesNotMatch(messages[1].text, /initial/);

    runtime.close();
    runtime = createRuntime(options);
    await waitForCheck(runtime);
    assert.equal(messages.length, 2);
    runtime.syncRules({ rules: [] });
    assert.equal(runtime.status().agent.enabled, false);
    assert.equal(runtime.status().agent.configuredRules, 0);
  } finally {
    runtime.close();
  }
});

test("daily email digest uses the next 20:00 Beijing time", () => {
  assert.equal(new Date(digestTime(Date.parse("2026-11-28T11:59:59Z"))).toISOString(), "2026-11-28T12:00:00.000Z");
  assert.equal(new Date(digestTime(Date.parse("2026-11-28T12:00:00Z"))).toISOString(), "2026-11-29T12:00:00.000Z");
});

test("the scheduler persists its interval and cursor and isolates model and source errors", async (t) => {
  const stateDir = scratch(t);
  let rows = [sample("initial", "2026-11-22")];
  let outage = false;
  const options = {
    stateDir,
    env: { NEWS_AGENT_MODEL_PROVIDER: "zhipu", NEWS_AGENT_MODEL_ID: "test-model", NEWS_AGENT_MODEL_API_KEY: fixtureKey },
    planSearch: planFor,
    fetchPressReleases: async () => {
      if (outage) throw new Error("模拟来源中断");
      return rows;
    },
    callModel: async () => "invalid JSON",
  };
  let runtime = createRuntime(options);
  try {
    runtime.updateAgent({ ...scope, enabled: true, intervalMinutes: 5 });
    await waitForCheck(runtime);
    assert.equal(runtime.status().agent.intervalMinutes, 5);
    assert.equal(runtime.status().inbox[0].analysisStatus, "failed");
    const successAt = runtime.status().agent.sourceHealth.nvidia.lastSuccess;
    assert.ok(runtime.status().agent.lastAutomaticScan);

    runtime.close();
    outage = true;
    runtime = createRuntime(options);
    await waitForCheck(runtime);
    assert.equal(runtime.status().agent.sourceHealth.nvidia.succeeded, 0);
    assert.equal(runtime.status().agent.sourceHealth.nvidia.lastSuccess, successAt);
    assert.match(runtime.status().agent.lastAutomaticError, /模拟来源中断/);
    assert.equal(runtime.status().inbox.length, 1);

    runtime.close();
    outage = false;
    rows = [sample("new", "2026-11-23"), ...rows];
    runtime = createRuntime(options);
    await waitForCheck(runtime);
    assert.deepEqual(runtime.status().inbox.map(({ id }) => id), ["new", "initial"]);
    assert.equal(runtime.status().agent.sourceHealth.nvidia.succeeded, 1);
    assert.doesNotMatch(fs.readFileSync(path.join(stateDir, "runtime.json"), "utf8"), /test-only-model-credential/);
  } finally {
    runtime.close();
  }
});

test("official model transports keep instructions separate from source data", async () => {
  for (const provider of ["OpenAI", "智谱"]) {
    const payload = {
      provider, model: "test-model", key: fixtureKey,
      prompt: "来源资料", instructions: "请使用约定的摘要格式",
    };
    const result = await requestModel(payload, async (url, options) => {
      const body = JSON.parse(options.body);
      assert.equal(options.redirect, "manual");
      assert.equal(options.headers.Authorization, "Bearer " + fixtureKey);
      if (provider === "OpenAI") {
        assert.equal(url, "https://api.openai.com/v1/responses");
        assert.equal(body.instructions, payload.instructions);
        assert.equal(body.input, payload.prompt);
        assert.equal(body.store, false);
        return Response.json({ output_text: "成功" });
      }
      assert.equal(url, "https://open.bigmodel.cn/api/paas/v4/chat/completions");
      assert.deepEqual(body.messages, [
        { role: "system", content: payload.instructions },
        { role: "user", content: payload.prompt },
      ]);
      return Response.json({ choices: [{ message: { content: "成功" } }] });
    });
    assert.equal(result, "成功");
  }
});

test("a Shenzhen-only subscription uses the model's tool call and rejects unrelated results", async (t) => {
  const stateDir = scratch(t);
  const original = sample("sz-exact", "2026-11-28");
  original.sourceId = "cninfo";
  original.securities = [{ market: "SZ", symbol: "000158" }];
  let validPlan = true;
  let retrievals = 0;
  const runtime = createRuntime({
    stateDir,
    env: { NEWS_AGENT_MODEL_PROVIDER: "zhipu", NEWS_AGENT_MODEL_ID: "glm-5.3-flash", NEWS_AGENT_MODEL_API_KEY: fixtureKey },
    planSearch: async (request) => {
      assert.equal(request.tool.name, "search_public_disclosures");
      assert.equal(JSON.parse(request.prompt).lookups[0].security_code, "000158.SZ");
      assert.equal(request.model, "glm-5.3-flash");
      return validPlan ? planFor(request) : '{"job_ids":["600162"]}';
    },
    fetchShenzhenAnnouncements: async (symbol) => {
      assert.equal(symbol, "000158");
      retrievals++;
      return [
        original,
        { ...original, id: "sz-other", securities: [{ market: "SH", symbol: "600162" }] },
      ];
    },
    fetchAnnouncements: async () => assert.fail("The Shanghai adapter is outside this scope"),
    callModel: async () => '{"summary":"公司发布公告。","verify":"请查阅官方原文。"}',
  });
  try {
    const scope = { rules: [{
      id: "sz-fixture", active: true, name: "常山北明", sources: ["cninfo", "sse"], targets: ["stock:SZ:000158"],
    }] };
    await runtime.scanNow(scope);
    assert.equal(retrievals, 1);
    assert.equal(runtime.status().agent.lastSearch.status, "model");
    assert.equal(runtime.status().agent.lastSearch.successfulJobs, 1);
    assert.deepEqual(runtime.status().inbox.map(({ id }) => id), ["sz-exact"]);
    assert.equal(runtime.status().inbox[0].searchModel, "glm-5.3-flash");
    validPlan = false;
    await runtime.scanNow(scope);
    assert.equal(retrievals, 2);
    assert.equal(runtime.status().agent.lastSearch.status, "fallback");
    assert.equal(runtime.status().agent.lastSearch.successfulJobs, 0);
    assert.deepEqual(runtime.status().inbox.map(({ id }) => id), ["sz-exact"]);
  } finally { runtime.close(); }
});

test("native tool transports require actual tool calls and reject invented search results", async () => {
  const tool = { name: "search_public_disclosures", description: "Search the specified scopes", parameters: {
    type: "object", properties: { job_ids: { type: "array", items: { type: "string" } } },
    required: ["job_ids"], additionalProperties: false,
  } };
  const args = '{"job_ids":["cninfo:000158.SZ"]}';
  for (const provider of ["OpenAI", "智谱"]) {
    const request = { provider, model: "test-model", key: fixtureKey, prompt: "检索 000158.SZ", tool };
    const returned = await requestSearchPlan(request, async (_url, init) => {
      const sent = JSON.parse(init.body);
      if (provider === "OpenAI") {
        assert.equal(sent.tools[0].name, tool.name);
        return Response.json({ output: [{ type: "function_call", name: tool.name, arguments: args }] });
      }
      assert.equal(sent.tool_choice, "auto");
      assert.equal(sent.tools[0].function.name, tool.name);
      return Response.json({ choices: [{ message: { tool_calls: [{
        id: "call_test", type: "function", function: { name: tool.name, arguments: args },
      }] } }] });
    });
    assert.equal(returned, args);
    await assert.rejects(requestSearchPlan(request, async () => Response.json(
      provider === "OpenAI" ? { output_text: args } : { choices: [{ message: { content: args } }] }
    )), /工具/);
  }
});

test("CNINFO uses the exact issuer and keeps its disclosure date and official PDF", async () => {
  const issuer = "gssz0000158";
  const metadata = {
    secCode: "000158", secName: "常山北明", orgId: issuer, announcementTitle: "重大诉讼公告",
    announcementTime: Date.parse("2026-11-28T00:00:00+08:00"),
    announcementId: "1225692483", adjunctUrl: "finalpage/2026-11-28/1225692483.PDF",
  };
  let calls = 0;
  const records = await fetchSzseAnnouncements("000158", async (url, options) => {
    calls++;
    if (calls === 1) {
      assert.equal(new URL(url).pathname, "/new/information/topSearch/query");
      assert.equal(options.body.get("keyWord"), "000158");
      return Response.json([{ code: "000158", category: "A股", orgId: issuer }]);
    }
    assert.equal(new URL(url).pathname, "/new/hisAnnouncement/query");
    assert.equal(options.body.get("stock"), "000158," + issuer);
    assert.equal(options.body.has("searchkey"), false);
    return Response.json({ hasMore: false, announcements: [
      { ...metadata, orgId: "unknown" },
      { ...metadata, secCode: "600162" },
      { ...metadata, adjunctUrl: "https://example.com/finalpage/2026-11-28/1225692483.PDF" },
      metadata, metadata,
    ] });
  }, Date.parse("2026-11-28T09:00:00+08:00"));
  assert.equal(calls, 2);
  assert.equal(records.length, 1);
  assert.deepEqual(records[0].securities, [{ market: "SZ", symbol: "000158" }]);
  assert.equal(records[0].displayTime, "2026-11-28 · 巨潮资讯披露");
  assert.equal(records[0].topic, "risk");
  assert.equal(records[0].url, "https://static.cninfo.com.cn/finalpage/2026-11-28/1225692483.PDF");
});

test("new browser storage has no preloaded subscriptions and existing subscriptions are kept", () => {
  let value = null;
  const window = {
    localStorage: { getItem: () => value, setItem: (_name, next) => { value = next; } },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../assets/monitor-core.js"), "utf8"), { window });
  const store = window.monitorCore.createStore();
  assert.equal(store.load().rules.length, 0);
  value = JSON.stringify({ rules: [{ id: "saved", name: "用户已有订阅", targets: ["stock:SZ:000001"], sources: ["cninfo"] }] });
  assert.equal(store.load().rules[0].name, "用户已有订阅");
  assert.equal(store.load().rules[0].targets[0], "stock:SZ:000001");
});

test("model evidence exposes the provider's returned model separately from the requested one", async (t) => {
  const stateDir = scratch(t);
  const runtime = createRuntime({
    stateDir,
    env: {},
    encrypt: () => "test-ciphertext",
    decrypt: () => fixtureKey,
    callModel: (request) => requestModel(request, async (endpoint, init) => {
      assert.equal(endpoint, "https://open.bigmodel.cn/api/paas/v4/chat/completions");
      assert.equal(JSON.parse(init.body).model, "glm-5.3-flash");
      return Response.json({
        model: "returned-version", request_id: "request-for-test",
        choices: [{ message: { content: "连接成功" } }],
      });
    }),
  });
  try {
    runtime.saveModel({ provider: "智谱", model: "glm-5.3-flash", key: fixtureKey });
    await runtime.testModel({ id: runtime.status().models[0].id });
    const result = runtime.status();
    const evidence = result.modelReceipts.test;
    assert.equal(evidence.provider, "智谱");
    assert.equal(evidence.requestedModel, "glm-5.3-flash");
    assert.equal(evidence.returnedModel, "returned-version");
    assert.equal(evidence.requestId, "request-for-test");
    assert.equal(evidence.requestIdSource, "body.request_id");
    assert.doesNotMatch(JSON.stringify(result), /test-only-model-credential|test-ciphertext/);
  } finally { runtime.close(); }
});
