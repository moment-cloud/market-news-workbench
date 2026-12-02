"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { fetchSecFilings } = require("../server/sec.cjs");

const stock = { market: "NASDAQ", symbol: "NVDA", contact: "example@example.com" };

test("SEC uses the declared contact, exact exchange and CIK, and retains the accepted time and primary document", async () => {
  const urls = [];
  const fetchImpl = async (url, options) => {
    urls.push(url);
    assert.equal(options.headers["User-Agent"], "MarketNewsWorkbench example@example.com");
    assert.equal(options.redirect, "error");
    if (urls.length === 1) return Response.json({ fields: ["cik", "name", "ticker", "exchange"], data: [
      [1045810, "NVIDIA CORPORATION", "NVDA", "Nasdaq"], [99, "Other Company", "NVDA", "NYSE"],
    ] });
    return Response.json({ cik: 1045810, filings: { recent: {
      accessionNumber: ["0001045810-26-000100", "0001045810-26-000101", "0001045810-26-000102"], form: ["8-K", "4", "10-Q"],
      filingDate: ["2026-11-28", "2026-11-28", "2026-11-26"], acceptanceDateTime: ["2026-11-28T16:16:00.000Z", "", ""],
      primaryDocument: ["nvda-20261128.htm", "ownership.xml", "https://example.com/private.html"],
    } } });
  };
  const records = await fetchSecFilings(stock, fetchImpl);
  assert.equal(urls[1], "https://data.sec.gov/submissions/CIK0001045810.json");
  assert.equal(records.length, 1);
  assert.equal(records[0].timestamp, "2026-11-28T16:16:00.000Z");
  assert.equal(records[0].url, "https://www.sec.gov/Archives/edgar/data/1045810/000104581026000100/nvda-20261128.htm");
  assert.deepEqual(records[0].securities, [{ market: "NASDAQ", symbol: "NVDA" }]);
});

test("SEC rejects missing contact and reports access restrictions without using another endpoint", async () => {
  let count = 0;
  const denied = async () => { count++; return new Response("denied", { status: 403 }); };
  await assert.rejects(fetchSecFilings({ ...stock, contact: "" }, denied), /联系邮箱/);
  assert.equal(count, 0);
  await assert.rejects(fetchSecFilings(stock, denied), /HTTP 403/);
  assert.equal(count, 1);
});
