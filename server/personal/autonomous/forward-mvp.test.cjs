"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {forwardProof,receiptQuery}=require("./forward-mvp.cjs");
const at=Date.parse("2026-12-10T11:30:00+08:00");
const mark=(seconds)=>new Date(at+seconds*1000).toISOString();
const proof={event_id:"one",published_at:mark(0),proof_publication:mark(0),first_seen_at:mark(190),persisted_at:mark(191),
 fast_completed_at:mark(192),inbox_committed_at:mark(193),requested_at:mark(195),accepted_at:mark(195),os_visible_at:mark(200),
 impact:"MAJOR_POTENTIAL",channel:"WINDOWS_NATIVE",disposition:"NATIVE_QUEUED",evidence_status:"VERIFIED_FACT"};
const review=rows=>forwardProof(rows,{since:mark(-10),now:at+1000000});

test("natural major exact publication and a timely verified native display qualify",()=>{
 const result=review([proof]);
 assert.equal(result.status,"VERIFIED");
 assert.equal(result.counts.verified,1);
 assert.equal(result.example.witness,"OS_VISIBLE");
 assert.equal(result.example.discovery_ms,190000);
 assert.equal(result.example.discovery_to_request_ms,5000);
 assert.equal(result.example.discovery_to_windows_ms,10000);
 assert.equal(result.example.publication_to_windows_ms,200000);
});

test("explicit native click can prove receipt, but a shell callback, browser acceptance or a web click cannot",()=>{
 for(const row of [
  {...proof,os_visible_at:null,shell_show_callback_at:mark(196)},
  {...proof,channel:"BROWSER_FALLBACK",os_visible_at:null,clicked_at:mark(199)},
  {...proof,channel:null},
 ])assert.equal(review([row]).counts.verified,0);
 const result=review([{...proof,os_visible_at:null,clicked_at:mark(205)}]);
 assert.equal(result.counts.verified,1);
 assert.equal(result.example.witness,"NATIVE_CLICK");
 assert.equal(result.example.os_visible_at,null);
});

test("missing clock, late discovery, identifier-only state and inconsistent timestamps remain pending",()=>{
 assert.equal(review([]).status,"AWAITING_REAL_MAJOR_EVENT");
 assert.equal(review(null).status,"RECEIPTS_UNAVAILABLE");
 assert.equal(review([{...proof,proof_publication:mark(20)}]).example.gate,"EXACT_PUBLICATION_TIME_NOT_RECORDED");
 assert.equal(review([{...proof,first_seen_at:mark(310)}]).example.gate,"DISCOVERY_OVER_FIVE_MINUTES");
 assert.equal(review([{...proof,fast_completed_at:mark(188)}]).counts.verified,0);
 assert.equal(review([{...proof,evidence_status:null}]).counts.verified,0);
 assert.equal(review([{...proof,requested_at:null}]).counts.native_observations,0);
});

test("a late request or native display cannot pass, even with a fast initial discovery",()=>{
 const lateRequest=review([{...proof,requested_at:mark(221),accepted_at:mark(222),os_visible_at:mark(225)}]);
 assert.equal(lateRequest.counts.native_observations,1);
 assert.equal(lateRequest.counts.verified,0);
 assert.equal(lateRequest.example.gate,"DISCOVERY_TO_REQUEST_OVER_THIRTY_SECONDS");
 const lateClick=review([{...proof,os_visible_at:null,clicked_at:mark(790)}]);
 assert.equal(lateClick.counts.verified,0);
 assert.equal(lateClick.example.discovery_to_windows_ms,600000);
 assert.equal(lateClick.example.gate,"DISCOVERY_TO_WINDOWS_OVER_SIXTY_SECONDS");
 const earlyClick=review([{...proof,os_visible_at:mark(252),clicked_at:mark(250)}]);
 assert.equal(earlyClick.counts.verified,1);
 assert.equal(earlyClick.example.witness,"NATIVE_CLICK");
 assert.equal(earlyClick.example.discovery_to_windows_ms,60000);
});

test("the receipt query excludes QA, revisions, and noninitial attempts and binds the exact proof",()=>{
 assert.match(receiptQuery,/h\.observer<>'QA' AND h\.cohort='PROSPECTIVE'/);
 assert.match(receiptQuery,/n\.attempt_kind='INITIAL'/);
 assert.match(receiptQuery,/j\.proof->>'evidence_version_id'=h\.evidence_version_id::text/);
 assert.doesNotMatch(receiptQuery,/\b(?:UPDATE|DELETE|INSERT)\b/i);
});
