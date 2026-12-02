"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { fetchShfeNotices } = require("../server/shfe.cjs");

const home = "https://www.shfe.com.cn/";
const list = home + "publicnotice/notice/";
const metal = list + "202611/t20261126_834231.html";
const silver = list + "202608/t20260821_833060.html";
const unrelated = list + "202611/t20261126_834290.html";
const foreign = "https://other.example/publicnotice/notice/202611/t20261126_834999.html";

function line(url, title, date) {
  return '<div class="info_item_title"><a href="' + url + '">' + title + '</a></div><div class="info_item_date">' + date + "</div>";
}

function article(date, title, body) {
  return '<h1 class="title">' + title + '</h1><span>发布日期： ' + date +
    '</span><div class="notice_contain"><p>' + body + '</p></div><div class="share">白银</div>';
}

test("matches actual notice contents and publishes permitted SHFE homepage links", async () => {
  const metalRow = line("./202611/t20261126_834231.html", "关于进一步拓展套利指令适用范围的通知", "2026-11-26");
  const silverRow = line(silver, "关于调整白银、铜品种套保持仓额度自动转化标准的通知", "2026-08-21");
  const noiseRow = line(unrelated, "关于调整交易限额的通知", "2026-11-26");
  const outsideRow = line(foreign, "白银期货保证金通知", "2026-11-26");
  const fetchImpl = async (url, options) => {
    assert.equal(options.redirect, "error");
    if (url === list) return new Response(metalRow + noiseRow + outsideRow);
    if (url.startsWith(list + "index_")) return new Response(silverRow);
    if (url === metal) return new Response(article("2026-11-26", "关于进一步拓展套利指令适用范围的通知", "上期发〔2026〕412号。本次适用于铸造铝合金期货。"));
    if (url === unrelated) return new Response(article("2026-11-26", "关于调整交易限额的通知", "涉及会员 Example AG，调整瓦楞原纸期货交易限额。"));
    assert.equal(url, silver);
    return new Response(article("2026-08-21", "关于调整白银、铜品种套保持仓额度自动转化标准的通知", "上期发〔2026〕298号。涉及白银和铜期货。"));
  };
  const { events, warning } = await fetchShfeNotices(fetchImpl);
  assert.equal(warning, "");
  assert.deepEqual(events.map(({ id }) => id), ["shfe-834231", "shfe-833060"]);
  assert.equal(events[0].timestamp, "2026-11-26T00:00:00+08:00");
  assert.equal(events[0].displayTime, "2026-11-26 · 上海期货交易所");
  assert.deepEqual(events[0].targets, []);
  assert.deepEqual(events[0].sectors, ["nonferrous"]);
  assert.deepEqual(events[1].targets, ["shfe-ag"]);
  assert.match(events[1].summary, /上期发〔2026〕298号/);
  assert.ok(events.every(({ url }) => url === home));
});

test("recognizes the silver contract code and keeps good articles when details are unavailable", async () => {
  const fetchImpl = async (url) => {
    if (url === list) return new Response(
      line(metal, "关于调整部分合约保证金的通知", "2026-11-26") +
      line(unrelated, "关于调整白银期货保证金的通知", "2026-11-26")
    );
    if (url.startsWith(list + "index_")) return new Response("temporarily unavailable", { status: 503 });
    if (url === unrelated) return new Response("<html>unexpected article format</html>");
    return new Response(article("2026-11-26", "关于调整部分合约保证金的通知", "调整AG2701期货合约。"));
  };
  const { events, warning } = await fetchShfeNotices(fetchImpl);
  assert.equal(events.length, 1);
  assert.deepEqual(events[0].targets, ["shfe-ag"]);
  assert.deepEqual(events[0].sectors, []);
  assert.equal(events[0].topic, "risk");
  assert.match(warning, /第 2 页未读取：HTTP 503/);
  assert.match(warning, /详情未全部读取/);
});

test("exposes a total official list outage instead of returning misleading zero results", async () => {
  await assert.rejects(
    fetchShfeNotices(async () => new Response("", { status: 503 })),
    /上期所公开公告读取失败：HTTP 503/
  );
});
