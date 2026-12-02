"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { fetchMediaFeed } = require("../server/media-feeds.cjs");

const techmeme = "https://www.techmeme.com";
const fxstreet = "https://www.fxstreet.com";

function item(title, url, date = "Wed, 02 Dec 2026 01:15:03 -0500", guid = url) {
  return `<item><title>${title}</title><link>${url}</link><pubDate>${date}</pubDate>
    <description><![CDATA[Fixture article body <item>and nested text</item>]]></description>
    <guid isPermaLink="false">${guid}</guid></item>`;
}

function feed(expectedUrl, ...items) {
  return async (url, options) => {
    assert.equal(url, expectedUrl);
    assert.equal(options.redirect, "error");
    return new Response(`<rss version="2.0"><channel>${items.join("")}</channel></rss>`);
  };
}

test("Techmeme indexes relevant titles without treating its links as publisher originals", async () => {
  const url = `${techmeme}/261202/p3#a261202p3`;
  const story = item("NVIDIA &amp; partners expand AI accelerator production", url);
  const { events, warning } = await fetchMediaFeed("techmeme", feed(`${techmeme}/feed.xml`, story, story,
    item("The next semiconductor foundry", `${techmeme}/261202/p4`),
    item("NVIDIA files an official comment", `${techmeme}/261202/p5`),
    item("NVDA screen reader adds links to photo app", `${techmeme}/261202/p6`),
    item("A new type of potato chips and smart snack delivery", `${techmeme}/261202/p7`),
    item("AI chips article with a foreign origin", "https://www.techmeme.com.example/261202/p9"),
  ));
  assert.equal(events.length, 3);
  assert.equal(events[0].id, "techmeme-261202-p3");
  assert.equal(events[0].url, url);
  assert.deepEqual(events[0].sectors, ["semiconductors", "ai-chips"]);
  assert.deepEqual(events[0].securities, [{ market: "NASDAQ", symbol: "NVDA" }]);
  assert.equal(events[0].title, "NVIDIA & partners expand AI accelerator production");
  assert.match(events[0].displayTime, /Techmeme 收录$/);
  assert.deepEqual(events[1].sectors, ["semiconductors"]);
  assert.deepEqual(events[1].securities, []);
  assert.deepEqual(events[2].sectors, []);
  assert.match(warning, /1 条相关消息/);
  assert.doesNotMatch(JSON.stringify(events), /Fixture article body/);
});

test("FXStreet identifies XAG/USD and nonferrous metals without inferring contracts", async () => {
  const expectedUrl = "https://xml.fxstreet.com/news/forex-news/index.xml";
  const date = "Wed, 02 Dec 2026 07:34:01 Z";
  const guid = "35d99ddf-7d7e-4612-85a1-ce08d9e43ec0";
  const { events, warning } = await fetchMediaFeed("fxstreet", feed(expectedUrl,
    item("Silver price: XAG/USD trades in a narrow range", `${fxstreet}/news/silver-xag-usd`, date, guid),
    item("Silver price: XAG/USD trades in a narrow range", `${fxstreet}/news/updated-title`, date, guid),
    item("Copper: Tight supply concerns", `${fxstreet}/news/copper-supply`, date),
    item("Silver futures climb on demand", `${fxstreet}/news/silver-futures`, date),
    item("Silver lining for Netflix as stocks lead gains", `${fxstreet}/news/netflix-earnings`, date),
  ));
  assert.equal(events.length, 3);
  assert.equal(warning, "");
  assert.equal(events[0].id, `fxstreet-${guid}`);
  assert.equal(events[0].url, `${fxstreet}/news/silver-xag-usd`);
  assert.equal(events[0].timestamp, "2026-12-02T07:34:01.000Z");
  assert.deepEqual(events[0].targets, ["xag-usd"]);
  assert.deepEqual(events[1].targets, []);
  assert.deepEqual(events[2].targets, []);
  for (const event of events) {
    assert.deepEqual(event.sectors, ["nonferrous"]);
    assert.deepEqual(event.securities, []);
  }
  assert.doesNotMatch(JSON.stringify(events), /Fixture article body|comex-si|shfe-ag/);
});

test("RSS dates still require a valid date and an explicit UTC marker", async () => {
  const expectedUrl = "https://xml.fxstreet.com/news/forex-news/index.xml";
  const url = `${fxstreet}/news/silver-xag-usd`;
  for (const date of ["bad date Z", "Wed, 02 Dec 2026 07:34:01", "Wed, 02 Dec 2026 07:34:01 +9999"]) {
    await assert.rejects(fetchMediaFeed("fxstreet", feed(expectedUrl, item("Spot silver rises", url, date))), /发布时间无效/);
  }
  await assert.rejects(fetchMediaFeed("unknown"), /未知的媒体 RSS/);
});
