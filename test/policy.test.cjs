"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { fetchPolicyAnnouncements } = require("../server/policy.cjs");

const gdList = "https://zfsg.gd.gov.cn/zwgk/gggs/index.html";
const gdArticle = "https://zfsg.gd.gov.cn/zwgk/gggs/content/post_4976840.html";
const govList = "https://www.gov.cn/yaowen/liebiao/YAOWENLIEBIAO.json";
const govArticle = "https://www.gov.cn/yaowen/liebiao/202611/content_7087445.htm";

function testSource(pages) {
  return async (url, options) => {
    assert.equal(options.redirect, "error");
    assert.ok(pages.has(url), `unexpected fetch of ${url}`);
    return new Response(pages.get(url));
  };
}

test("reads the Guangdong list, validates origin and detects chip policy in the article body", async () => {
  const pages = new Map([
    [gdList, `<ul class="newList">
      <li><a href="//zfsg.gd.gov.cn/zwgk/gggs/content/post_4976840.html">广东省关于印发《广东省算力发展“十五五”规划》的通知</a><div class="time">2026-11-26 14:00:00</div></li>
      <li><a href="https://other.example/zwgk/gggs/content/post_123.html">集成电路政策</a><div class="time">2026-11-26</div></li>
      <li><a href="/zwgk/gggs/content/post_598821.html">关于照片的公示</a><div class="time">2026-11-26</div></li>
    </ul>`],
    [gdArticle, '<meta name="PubDate" content="2026-11-26 14:00"><div class="zw"><p>鼓励算力中心优先使用国产算力芯片。</p></div><div class="fj"></div>'],
  ]);
  const { events, warning } = await fetchPolicyAnnouncements("gd-policy", testSource(pages));
  assert.equal(warning, "");
  assert.equal(events.length, 1);
  const [event] = events;
  assert.equal(event.id, "gd-policy-4976840");
  assert.equal(event.url, gdArticle);
  assert.equal(event.timestamp, "2026-11-26T06:00:00.000Z");
  assert.equal(event.displayTime, "2026-11-26 14:00 北京时间 · 广东省政务服务和数据管理局");
  assert.deepEqual(event.sectors, ["semiconductors", "ai-chips"]);
  assert.deepEqual(event.securities, []);
  assert.equal(event.topic, "industry");
  assert.equal(event.importance, "high");
  assert.match(event.summary, /国产算力芯片/);
});

test("reads State Council market policy without treating footer mentions as sector matches", async () => {
  const unrelated = "https://www.gov.cn/yaowen/liebiao/202611/content_7087446.htm";
  const pages = new Map([
    [govList, JSON.stringify([
      { TITLE: "李强主持召开国务院常务会议", DOCRELPUBTIME: "2026-11-27", URL: govArticle },
      { TITLE: "李强主持召开国务院常务会议", DOCRELPUBTIME: "2026-11-27", URL: unrelated },
    ])],
    [govArticle, `<meta name="firstpublishedtime" content="2026-11-27-12:25:00">
      <div class="pages_content" id="UCAP-CONTENT"><p>完善资本市场稳市机制，加力发挥“国家队”稳市作用，优化中央汇金公司的类“平准基金”功能。会议还研究了半导体发展。</p></div>
      <div class="editor">半导体</div>`],
    [unrelated, '<div id="UCAP-CONTENT"><p>听取生态工作汇报。</p></div><div class="editor">资本市场稳市</div>'],
  ]);
  const { events, warning } = await fetchPolicyAnnouncements("gov-policy", testSource(pages));
  assert.equal(warning, "");
  assert.equal(events.length, 1);
  const [event] = events;
  assert.equal(event.url, govArticle);
  assert.equal(event.timestamp, "2026-11-27T04:25:00.000Z");
  assert.deepEqual(event.sectors, ["a-share-market"]);
  assert.equal(event.topic, "market");
  assert.equal(event.importance, "high");
  assert.match(event.summary, /中央汇金/);
});

test("a failed policy article reports a warning without suppressing successful matches", async () => {
  const badArticle = "https://www.gov.cn/yaowen/liebiao/202611/content_7087446.htm";
  const list = JSON.stringify([
    { TITLE: "国务院常务会议资本市场事项甲", DOCRELPUBTIME: "2026-11-27", URL: govArticle },
    { TITLE: "国务院常务会议资本市场事项乙", DOCRELPUBTIME: "2026-11-27", URL: badArticle },
  ]);
  const read = async (url) => {
    if (url === govList) return new Response(list);
    if (url === badArticle) return new Response("<html>网页暂不可用</html>");
    return new Response('<div id="UCAP-CONTENT"><p>研究深化资本市场投融资改革。</p></div><div class="editor"></div>');
  };
  const { events, warning } = await fetchPolicyAnnouncements("gov-policy", read);
  assert.deepEqual(events.map(({ url }) => url), [govArticle]);
  assert.match(warning, /^1 条政策详情未读取.*正文结构无效/);
  await assert.rejects(
    fetchPolicyAnnouncements("gov-policy", (url) => url === govList ? read(url) : read(badArticle)),
    /中国政府网公开栏目读取失败：正文结构无效/
  );
});

test("reports source outages and changed list formats for monitoring", async () => {
  await assert.rejects(
    fetchPolicyAnnouncements("gov-policy", async () => new Response("", { status: 503 })),
    /中国政府网公开栏目读取失败：HTTP 503/
  );
  await assert.rejects(
    fetchPolicyAnnouncements("gd-policy", async () => new Response("<html>网页暂不可用</html>")),
    /未找到通知公告列表/
  );
});
