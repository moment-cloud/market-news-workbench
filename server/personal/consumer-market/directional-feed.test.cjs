"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { directionalBias, directionalFeed } = require("./directional-feed.cjs");

const bullish = "POTENTIALLY_BULLISH";
const bearish = "POTENTIALLY_BEARISH";
const theory = {
 edition: "synthetic-theory-v1",
 models: [
  "investment-price", "fed-nominal", "mine-aggregation", "mine-total",
  "balance-accounting", "balance-price", "industrial-components", "aggregate-demand",
  "opportunity-cost", "investment-response", "currency-channel", "buyer-fx"
 ].map(id => ({ id, theory_evidence: ["synthetic-evidence"], active_evidence_status: "THEORY_SUPPORTED" }))
};

// All events, text, URLs and times are test fixtures; no provider is contacted.
const media = title => ({
 kind: "SOURCE_LEAD",
 title,
 publication: { utc_timestamp: "2099-03-05T03:00:00.000Z" },
 source: { authority: "PUBLISHER_METADATA", id: "synthetic-publisher", url: "https://example.test/news/1" }
});
const policy = {
 kind: "NEWS",
 id: "synthetic-policy-event",
 title: "示例政策利率调整",
 source: { id: "synthetic-official-source" },
 related_reporting: [{ source: { id: "synthetic-report" } }],
 knowledge: { relations: [{ id: "investment-price" }, { id: "fed-nominal" }] },
 impact: {
  direction: bearish,
  bias: { direction: bearish, reason: "示例加息提高持有无息资产的机会成本。", horizon: "短线" },
  fact_evidence: [{ id: "synthetic-original" }]
 }
};

test("official direction requires matching evidence and an available theory edition", () => {
 const bias = directionalBias(policy, theory);
 assert.equal(bias.direction, bearish);
 assert.equal(bias.basis, "VERIFIED_MECHANISM");
 assert.equal(bias.knowledge_version, theory.edition);
 assert.deepEqual(bias.mechanism_ids, ["investment-price", "fed-nominal"]);
 assert.equal(directionalBias({ ...policy, impact: { ...policy.impact, fact_evidence: [] } }, theory), null);
 assert.equal(directionalBias({ ...policy, impact: { ...policy.impact, direction: bullish } }, theory), null);
 assert.equal(directionalBias(policy, { ...theory, edition: null }), null);
});

test("reported changes derive direction with low confidence", () => {
 for (const [title, sign] of [
  ["Silver mine supply falls during the test period", bullish],
  ["白银产量环比回升", bearish],
  ["Industrial silver demand rose in the test period", bullish],
  ["白银工业需求减少", bearish],
  ["US 10-year real yields fell in the test scenario", bullish],
  ["美元指数显著走强", bearish]
 ]) {
  const bias = directionalBias(media(title), theory);
  assert.equal(bias?.direction, sign, title);
  assert.equal(bias.basis, "REPORTED_CHANGE");
  assert.equal(bias.confidence, "LOW");
  assert.ok(bias.mechanism_ids.length > 1);
 }
});

test("forecasts, conditions, conflicts and unrelated headlines remain pending", () => {
 for (const title of [
  "Silver Price Forecast: XAG/USD ahead of a test report",
  "白银产量预计下降",
  "Silver supply unchanged",
  "Silver mine production was reported as copper demand rose",
  "Silver supply rises, industrial silver demand rises",
  "Silver demand grows if the test buyer signs",
  "US CPI rises to 3%",
  "白银市规模工业产值上涨"
 ]) {
  assert.equal(directionalBias(media(title), theory), null, title);
 }
 assert.equal(directionalBias({ ...media("Silver mine supply falls"), publication: { precision: "DAY" } }, theory), null);
});

test("a hypothetical outlook from the expected publisher is conditional", () => {
 const report = {
  ...media("Silver Market Set for a Deficit in the Test Period"),
  source: {
   id: "silver-institute",
   authority: "PUBLISHER_METADATA",
   url: "https://silverinstitute.org/synthetic-market-outlook-fixture/"
  }
 };
 const bias = directionalBias(report, theory);
 assert.equal(bias.direction, bullish);
 assert.equal(bias.basis, "CONDITIONAL_MECHANISM");
 assert.equal(bias.confidence, "LOW");
 assert.equal(directionalBias({ ...report, source: { ...report.source, id: "synthetic-publisher" } }, theory), null);
});

test("the feed retains merged reporting and keeps tracked series separate", () => {
 const report = media("Industrial silver demand rose in the test period");
 const result = directionalFeed({
  items: [policy, report, media("XAG/USD gains"), { kind: "DATA_TOPIC" }],
  topics: [{ id: "synthetic-yield" }]
 }, theory);
 assert.deepEqual(result.items.map(row => row.directional_bias.direction), [bearish, bullish]);
 assert.equal(result.items[0].related_reporting[0].source.id, "synthetic-report");
 assert.deepEqual(result.topics, [{ id: "synthetic-yield" }]);
 assert.equal(result.counts.pending_direction, 1);
 assert.equal(result.counts.source_leads, 1);
});
