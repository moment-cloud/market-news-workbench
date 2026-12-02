"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { fetchSatoNews } = require("../server/sato.cjs");

const origin = "https://www.newsfilecorp.com";

function item({ id, title, date, slug = "", guid = `${origin}/release/${id}`, link = `${guid}${slug}` }) {
  return `<item xml:lang="en">
    <title>${title}</title>
    <link>${link}</link>
    <guid isPermaLink="true">${guid}</guid>
    <pubDate>${date}</pubDate>
    <description><![CDATA[Example body <item>not an announcement</item>]]></description>
  </item>`;
}

function feed(...rows) {
  return async (url, options) => {
    assert.equal(url, "https://feeds.newsfilecorp.com/company/8298");
    assert.equal(options.redirect, "error");
    return new Response(`<rss version="2.0"><channel>${rows.join("")}</channel></rss>`);
  };
}

test("SATO issuer RSS retains only announced metadata and matches TSXV:SATO", async () => {
  const earnings = item({
    id: "325981", title: "Example Corp. Reports Third Quarter Results &amp; Operations", slug: "/official-release",
    date: "Wed, 25 Nov 2026 16:24:00 -0500",
  });
  const operations = item({
    id: "325183", title: "Example Corp. Activates NVIDIA GPUs", date: "Mon, 23 Nov 2026 08:00:00 -0500",
  });

  const rows = await fetchSatoNews("SATO", feed(operations, earnings, earnings));
  assert.equal(rows.length, 2);
  assert.equal(rows[0].id, "sato-newsfile-325981");
  assert.equal(rows[0].title, "Example Corp. Reports Third Quarter Results & Operations");
  assert.equal(rows[0].url, `${origin}/release/325981/official-release`);
  assert.equal(rows[0].timestamp, "2026-11-25T21:24:00.000Z");
  assert.match(rows[0].displayTime, /^2026-11-26 05:24 北京时间/);
  assert.equal(rows[0].topic, "earnings");
  assert.equal(rows[0].importance, "high");
  for (const row of rows) {
    assert.equal(row.sourceId, "sato");
    assert.deepEqual(row.securities, [{ market: "TSXV", symbol: "SATO" }]);
    assert.deepEqual(row.sectors, []);
    assert.doesNotMatch(JSON.stringify(row), /Example body/);
  }
});

test("SATO issuer RSS rejects other symbols and mismatched or foreign release URLs", async () => {
  await assert.rejects(fetchSatoNews("CCPUF", feed()), /TSXV:SATO/);
  const values = { id: "325981", title: "Example issuer report", date: "Wed, 25 Nov 2026 16:24:00 -0500" };
  await assert.rejects(fetchSatoNews("SATO", feed(item({ ...values, link: `${origin}/release/111` }))), /公告编号不符/);
  await assert.rejects(fetchSatoNews("SATO", feed(item({ ...values, link: "https://example.com/release/325981" }))), /来源链接无效/);
});
