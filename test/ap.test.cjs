"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { fetchApNews } = require("../server/ap.cjs");

const key = "fixture-ap.key";
const itemId = "96c741a2dede4aa9ace4feebea1a0e03";
const item = {
  altids: { itemid: itemId },
  type: "text",
  headline: "Chinese stocks steady as semiconductor firms gain",
  versioncreated: "2026-12-02T03:15:45Z",
  pubstatus: "usable",
  signals: ["NewsroomReady", "APWhollyOwned", "newscontent"],
  links: [{ href: "https://apnews.com/article/chinese-stocks-semiconductors-" + itemId, rel: "canonical" }],
  body: "A private licensed article body, not passed through.",
};

function result(items, data = {}) {
  return Response.json({
    method: "/content/search.GET",
    api_mode: "live",
    data: { items: items.map((entry) => ({ item: entry })), ...data },
  });
}

test("queries the official AP text search for one recent metadata page and normalizes two factual topics", async () => {
  let calls = 0;
  const fetchImpl = async (value, init) => {
    calls += 1;
    const url = new URL(value);
    assert.equal(url.origin + url.pathname, "https://api.ap.org/media/v/content/search");
    assert.equal(url.searchParams.get("in_my_plan"), "true");
    assert.equal(url.searchParams.get("page_size"), "30");
    assert.equal(url.searchParams.get("sort"), "versioncreated:desc");
    assert.match(url.searchParams.get("q"), /type:text AND source:ap AND versioncreated:\[now-3d TO \*\]/);
    assert.match(url.searchParams.get("include"), /links/);
    assert.doesNotMatch(value, /fixture-ap/);
    assert.deepEqual(init.headers, { "x-api-key": key, Accept: "application/json" });
    assert.equal(init.method, "GET");
    assert.equal(init.redirect, "manual");
    return result([item, item], { next_page: "https://outside.example/hold" });
  };
  const found = await fetchApNews(key, fetchImpl);
  assert.equal(calls, 1);
  assert.equal(found.sourceCount, 1);
  assert.match(found.warning, /最新一页/);
  assert.deepEqual(found.events, [{
    id: "ap-" + itemId,
    sourceId: "ap",
    title: item.headline,
    summary: "美联社资讯，具体内容见原文。",
    timestamp: "2026-12-02T03:15:45.000Z",
    displayTime: "2026-12-02 11:15 北京时间 · 美联社",
    url: item.links[0].href,
    topic: "market",
    importance: "normal",
    sectors: ["a-share-market", "semiconductors"],
    securities: [],
    targets: [],
  }]);
  assert.ok(!JSON.stringify(found).includes(item.body));
});

test("withholds nonpublishable or unavailable originals and does not fabricate links", async () => {
  const candidates = [
    { ...item, pubstatus: "canceled" },
    { ...item, editorialtypes: ["HoldForRelease"] },
    { ...item, embargoed: "2099-01-01T00:00:00Z" },
    { ...item, expires: "2020-01-01T00:00:00Z" },
    { ...item, signals: ["NewsroomReady"] },
    { ...item, signals: ["newscontent", "Test"] },
    { ...item, usageterms: ["Do not distribute"] },
    { ...item, links: [{ href: "https://api.ap.org/media/v/content/" + itemId, rel: "canonical" }] },
    { ...item, links: [{ href: "https://apnews.com/hub/business", rel: "canonical" }] },
    { ...item, versioncreated: "2026-02-31T03:15:45Z" },
    { ...item, headline: item.headline + " " + key },
  ];
  const found = await fetchApNews(key, async () => result(candidates));
  assert.deepEqual(found.events, []);
  assert.equal(found.sourceCount, 0);
  assert.match(found.warning, /未返回/);
});

test("distinguishes an empty confirmed search from a malformed or unrelated 200 response", async () => {
  const empty = await fetchApNews(key, async () => result([]));
  assert.equal(empty.sourceCount, 0);
  const unrelated = await fetchApNews(key, async () => result([{ ...item, headline: "U.S. retail sales rise" }]));
  assert.equal(unrelated.sourceCount, 1);
  assert.deepEqual(unrelated.events, []);
  const chips = await fetchApNews(key, async () => result([{ ...item, headline: "Questions about Nvidia chip sales to China" }]));
  assert.deepEqual(chips.events[0].sectors, ["semiconductors"]);
  const snacks = await fetchApNews(key, async () => result([{ ...item, headline: "Potato chip sales grow" }]));
  assert.deepEqual(snacks.events, []);
  await assert.rejects(fetchApNews(key, async () => Response.json({ data: { items: [] } })), { code: "format-error" });
  await assert.rejects(fetchApNews(key, async () => Response.json({ method: "/content/search.GET", api_mode: "sandbox", data: { items: [{ item }] } })), { code: "not-live" });
  await assert.rejects(fetchApNews(key, async () => new Response("AP sign-in webpage")), { code: "format-error" });
});

test("sanitizes authentication, entitlement, quota, and network errors", async () => {
  for (const [status, code] of [[401, "unauthorized"], [403, "forbidden"], [429, "rate-limited"], [302, "format-error"]]) {
    let calls = 0;
    await assert.rejects(fetchApNews(key, async () => {
      calls += 1;
      return new Response("Private vendor details " + key, { status, headers: { Location: "https://outside.example/" } });
    }), (error) => error.code === code && !error.message.includes(key) && !error.message.includes("Private vendor details"));
    assert.equal(calls, 1);
  }
  await assert.rejects(fetchApNews(key, async () => { throw new Error("leaked " + key); }),
    (error) => error.code === "unavailable" && !error.message.includes(key));
});
