"use strict";

const discoveryLimitMs=300000,requestLimitMs=30000,windowsLimitMs=60000;
const verifiedFacts=new Set(["VERIFIED_FACT","VERIFIED_PUBLICATION_ONLY"]);
const time=value=>value instanceof Date?+value:
 typeof value==="string"&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value)?Date.parse(value):NaN;
const elapsed=(start,end)=>Number.isFinite(start)&&Number.isFinite(end)&&end>=start?end-start:null;

const receiptQuery=`SELECT h.source_id,h.event_id,h.event_version_id,h.published_at,h.first_seen_at,h.persisted_at,h.fast_completed_at,
 j.title,j.proof->>'original_url' source_url,j.proof->>'published_at' proof_publication,j.inbox_committed_at,j.displayed_at,
 j.fast->'decision'->'market_impact'->>'level' impact,j.fast->'decision'->'market_impact'->>'reason' impact_reason,
 s.disposition,s.decision->>'reason' alert_reason,s.decision->>'evidence_status' evidence_status,
 s.decision->'fed_original'->>'observed_at' original_verified_at,
 n.channel,n.requested_at,n.accepted_at,n.os_visible_at,n.clicked_at,n.failure_code
 FROM personal_event_live_handoffs h
 JOIN personal_automation_settings cfg ON cfg.scope_id=$1 AND cfg.owner_id=$2 AND h.first_seen_at>=cfg.activated_at
 LEFT JOIN personal_automation_inbox j ON j.scope_id=cfg.scope_id AND j.owner_id=cfg.owner_id AND j.observer=h.observer
  AND j.system_id=h.system_id AND j.origin_version=h.origin_version AND j.source_id=h.source_id
  AND j.event_id=h.event_id AND j.event_version_id=h.event_version_id AND j.proof->>'source_version_id'=h.source_version_id::text
  AND j.proof->>'evidence_version_id'=h.evidence_version_id::text
 LEFT JOIN personal_automation_alert_state s ON s.scope_id=j.scope_id AND s.owner_id=j.owner_id AND s.event_version_id=h.event_version_id
  AND s.event_id=h.event_id AND s.observer=h.observer AND s.system_id=h.system_id AND s.origin_version=h.origin_version
 LEFT JOIN personal_automation_alert_attempts n ON n.scope_id=s.scope_id AND n.owner_id=s.owner_id
  AND n.event_version_id=s.event_version_id AND n.attempt_kind='INITIAL'
 WHERE h.observer<>'QA' AND h.cohort='PROSPECTIVE' AND h.source_id<>'datacite_usgs'
 ORDER BY h.first_seen_at DESC,h.event_version_id`;

function forwardProof(rows,{since,now=Date.now()}={}){
 const proof={status:"AWAITING_REAL_MAJOR_EVENT",since,discovery_limit_ms:discoveryLimitMs,
  discovery_to_request_limit_ms:requestLimitMs,discovery_to_windows_limit_ms:windowsLimitMs,
  counts:{prospective:0,major:0,native_requests:0,native_observations:0,verified:0},example:null};
 if(!rows)return {...proof,status:"RECEIPTS_UNAVAILABLE"};
 const sets=Object.fromEntries(Object.keys(proof.counts).map(key=>[key,new Set()]));
 let best=-1;
 for(const row of rows){
  const seen=time(row.first_seen_at);
  if(!Number.isFinite(seen)||seen>now)continue;
  sets.prospective.add(row.event_id);
  const major=row.impact==="MAJOR_POTENTIAL";
  if(major)sets.major.add(row.event_id);
  const native=row.channel==="WINDOWS_NATIVE";
  const requested=time(row.requested_at),shown=time(row.os_visible_at),clicked=time(row.clicked_at);
  const nativeRequested=native&&Number.isFinite(requested)&&requested<=now;
  if(nativeRequested)sets.native_requests.add(row.event_id);
  const shows=nativeRequested&&elapsed(requested,shown)!==null&&shown<=now;
  const clicks=nativeRequested&&elapsed(requested,clicked)!==null&&clicked<=now;
  const witness=shows&&(!clicks||shown<=clicked)?"OS_VISIBLE":clicks?"NATIVE_CLICK":null;
  if(witness)sets.native_observations.add(row.event_id);
  const observedAt=witness==="OS_VISIBLE"?shown:witness==="NATIVE_CLICK"?clicked:NaN;
  const release=time(row.published_at),persisted=time(row.persisted_at),fast=time(row.fast_completed_at),inbox=time(row.inbox_committed_at);
  const exact=Number.isFinite(release)&&release===time(row.proof_publication);
  const discovery=exact?elapsed(release,seen):null;
  const toRequest=elapsed(seen,requested),toWindows=elapsed(seen,observedAt);
  const timing=[release,seen,persisted,fast,inbox,requested,observedAt];
  const original=time(row.original_verified_at);
  const ordered=timing.every((instant,i)=>Number.isFinite(instant)&&(!i||timing[i-1]<=instant))&&
   (row.original_verified_at==null||Number.isFinite(original)&&seen<=original&&original<=requested);
  const passed=major&&witness&&row.disposition==="NATIVE_QUEUED"&&verifiedFacts.has(row.evidence_status)&&ordered&&
   discovery!==null&&discovery<=discoveryLimitMs&&toRequest!==null&&toRequest<=requestLimitMs&&
   toWindows!==null&&toWindows<=windowsLimitMs;
  if(passed)sets.verified.add(row.event_id);
  const rank=passed?2:major?1:0;
  if(rank>best){
   best=rank;
   proof.example={title:row.title,source_id:row.source_id,source_url:row.source_url,event_id:row.event_id,event_version_id:row.event_version_id,
    published_at:exact?row.published_at:null,first_seen_at:row.first_seen_at,persisted_at:row.persisted_at,
    fast_completed_at:row.fast_completed_at,original_verified_at:Number.isFinite(original)?row.original_verified_at:null,
    inbox_committed_at:row.inbox_committed_at,displayed_at:row.displayed_at,
    requested_at:row.requested_at,accepted_at:row.accepted_at,os_visible_at:shows?row.os_visible_at:null,
    native_clicked_at:clicks?row.clicked_at:null,witness,discovery_ms:discovery,discovery_to_request_ms:toRequest,
    discovery_to_windows_ms:toWindows,publication_to_windows_ms:exact&&witness?elapsed(release,observedAt):null,
    gate:passed?null:!major?row.impact_reason??"MAJOR_IMPACT_NOT_RECORDED":
     row.failure_code??(row.disposition!=="NATIVE_QUEUED"?row.alert_reason??"ALERT_NOT_QUEUED":
      !exact?"EXACT_PUBLICATION_TIME_NOT_RECORDED":discovery>discoveryLimitMs?"DISCOVERY_OVER_FIVE_MINUTES":
      toRequest>requestLimitMs?"DISCOVERY_TO_REQUEST_OVER_THIRTY_SECONDS":!witness?"WINDOWS_VISIBILITY_NOT_RECORDED":
      toWindows>windowsLimitMs?"DISCOVERY_TO_WINDOWS_OVER_SIXTY_SECONDS":"CHAIN_NOT_VERIFIED")};
  }
 }
 for(const key of Object.keys(sets))proof.counts[key]=sets[key].size;
 if(proof.counts.verified)proof.status="VERIFIED";
 else if(proof.counts.major)proof.status="AWAITING_TIMELY_WINDOWS_EVIDENCE";
 return proof;
}

module.exports={receiptQuery,forwardProof};
