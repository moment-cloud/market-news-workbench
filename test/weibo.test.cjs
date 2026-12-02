"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { fetchWeiboPosts } = require("../server/weibo.cjs");

const fixture = "mock-weibo-account-token";

test("Weibo invokes only the authorized official search and returns public metadata without post bodies", async () => {
  const run = async (command, args, options) => {
    assert.equal(command, process.execPath);
    assert.deepEqual(args.slice(1), ["search", "statuses/limited", "--q", "半导体", "--output", "json"]);
    assert.ok(args[0].endsWith("@weibo-ai/weibo-cli/dist/index.js") || /@weibo-ai\\weibo-cli\\dist\\index\.js$/.test(args[0]));
    assert.equal(options.env.WEIBO_CLI_TOKEN, fixture);
    assert.ok(!args.includes(fixture));
    const first = { idstr: "123456789", created_at: "2026-12-02T14:00:00+08:00", visible: { type: 0 }, text: "半导体 全球产业帖子正文" };
    return { stdout: JSON.stringify({ data: { statuses: [first, { ...first, idstr: "456789123", visible: { type: 1 } }] } }) };
  };
  const result = await fetchWeiboPosts(fixture, run);
  assert.equal(result.sourceCount, 1);
  assert.equal(result.events[0].url, "https://weibo.com/detail/123456789");
  assert.deepEqual(result.events[0].sectors, ["semiconductors"]);
  assert.doesNotMatch(JSON.stringify(result), /全球产业帖子正文|mock-weibo-account-token/);
});

test("Weibo credential and entitlement failures expose a safe message", async () => {
  const forbidden = async () => { throw Object.assign(new Error(fixture), { stderr: "403 no credit " + fixture }); };
  await assert.rejects(fetchWeiboPosts(fixture, forbidden), (error) => /积分/.test(error.message) && !error.message.includes(fixture));
  await assert.rejects(fetchWeiboPosts(fixture, async () => ({ stdout: "{}" })), /格式未通过/);
});
