"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { fetchMetalsFeed } = require("../server/metals-feeds.cjs");

const rssDate = "Thu, 19 Nov 2026 09:10:00 -0600";
const silverUrl = "https://silverinstitute.org/silver-market-research/";
const cmeLink = "https://www.cmegroup.com/notices/clearing/2026/11/26-123.html?utm_medium=rss";

function item(title, link, date = rssDate) {
  return `<item><title>${title}</title><link>${link}</link><pubDate>${date}</pubDate></item>`;
}

function mockFeed(expectedUrl, ...entries) {
  return async (url, options) => {
    assert.equal(url, expectedUrl);
    assert.equal(options.redirect, "error");
    return new Response(`<rss version="2.0"><channel>${entries.join("")}</channel></rss>`);
  };
}

test("Silver Institute accepts official global silver research metadata and warns about invalid originals", async () => {
  const { events, warning } = await fetchMetalsFeed("silver-institute", mockFeed(
    "https://silverinstitute.org/category/press-releases/feed/",
    item("Silver market supply outlook", silverUrl),
    item("Silver market supply outlook", silverUrl.slice(0, -1)),
    item("Silver conference opens next month", "https://silverinstitute.org/conference/"),
    item("Silver market demand forecast", "https://example.test/article/"),
    item("Silver Investment Trends", "https://silverinstitute.org/investment-trends/", "Tue, 17 Nov 2026 23:20:00 +0000"),
    item("Silver and non-ferrous metals production", "https://silverinstitute.org/non-ferrous-metals-production/", "Wed, 18 Nov 2026 11:00:00 +0000"),
  ));

  assert.equal(events.length, 3);
  assert.equal(events[0].url, silverUrl);
  assert.equal(events[0].timestamp, "2026-11-19T15:10:00.000Z");
  assert.equal(events[0].importance, "high");
  assert.deepEqual(events[0].securities, []);
  assert.deepEqual(events[0].targets, ["xag-usd"]);
  assert.deepEqual(events[0].sectors, []);
  assert.deepEqual(events[1].sectors, ["nonferrous"]);
  assert.equal(events[2].importance, "normal");
  assert.match(warning, /1 条相关消息/);
});

test("CME Clearing preserves the sourced title and native RSS time under the clearing notice theme only", async () => {
  const { events, warning } = await fetchMetalsFeed("cme", mockFeed(
    "https://feeds.feedburner.com/ClearingAdvisories",
    item("Silver &amp; Gold:  Product Notice — Effective March 2", cmeLink + "&amp;utm_campaign=distribution"),
    item("Earlier clearing notice", "https://www.cmegroup.com/notices/clearing/2026/26-122.html", "Tue, 17 Nov 2026 21:30:00 +0000"),
    item("Unverified original", "https://www.cmegroup.com.example.test/notices/clearing/2026/26-121.html"),
  ));

  assert.equal(events.length, 2);
  assert.equal(events[0].title, "Silver & Gold:  Product Notice — Effective March 2");
  assert.equal(events[0].url, cmeLink + "&utm_campaign=distribution");
  assert.equal(events[0].displayTime, rssDate + " · CME Group RSS 标注时间");
  assert.equal(events[0].timestamp, "2026-11-19T15:10:00.000Z");
  assert.match(events[0].attribution, /© CME Group Inc\./);
  assert.equal(Object.hasOwn(events[0], "summary"), false);
  assert.deepEqual(events[0].securities, []);
  assert.deepEqual(events[0].targets, []);
  assert.deepEqual(events[0].sectors, ["cme-notices"]);
  assert.match(warning, /1 条相关消息/);
});

test("source outage and invalid RSS surface as errors", async () => {
  await assert.rejects(fetchMetalsFeed("cme", async () => new Response("", { status: 503 })), /CME Group RSS.+503/);
  await assert.rejects(fetchMetalsFeed("silver-institute", async () => new Response("<html></html>")), /白银协会 RSS 响应格式不符/);
});
