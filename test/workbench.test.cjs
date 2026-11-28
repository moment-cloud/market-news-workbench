"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { setTimeout: wait } = require("node:timers/promises");
const { createServer } = require("../server/index.cjs");
const { createRuntime } = require("../server/runtime.cjs");
const { fetchNvidiaNews } = require("../server/nvidia.cjs");
const { requestModel } = require("../server/providers.cjs");

const target = [{ market: "NASDAQ", symbol: "NVDA" }];
const scope = {
  rules: [{ name: "公司公告", active: true, sources: ["nvidia"], targets: ["stock:NASDAQ:NVDA"], threshold: "normal" }],
};
const fixtureKey = "test-only-model-credential";
const sample = (id, date) => ({
  id, sourceId: "nvidia", title: "示例公司发布业务更新 " + id, summary: "这是测试用公开资讯。",
  securities: target, sectors: [], targets: [], topic: "operations", importance: "normal",
  timestamp: date + "T14:00:00.000Z", displayTime: date, url: "https://example.com/news/" + id,
});

function scratch(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "news-workbench-"));
  t.after(() => {
    for (const file of fs.readdirSync(folder)) fs.unlinkSync(path.join(folder, file));
    fs.rmdirSync(folder);
  });
  return folder;
}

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

test("the scheduler persists its interval and cursor and isolates model and source errors", async (t) => {
  const stateDir = scratch(t);
  let rows = [sample("initial", "2026-11-22")];
  let outage = false;
  const options = {
    stateDir,
    env: { NEWS_AGENT_MODEL_PROVIDER: "zhipu", NEWS_AGENT_MODEL_ID: "test-model", NEWS_AGENT_MODEL_API_KEY: fixtureKey },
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

    runtime.close();
    outage = true;
    runtime = createRuntime(options);
    await waitForCheck(runtime);
    assert.equal(runtime.status().agent.sourceHealth.nvidia.succeeded, 0);
    assert.equal(runtime.status().agent.sourceHealth.nvidia.lastSuccess, successAt);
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
