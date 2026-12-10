"use strict";

// Only trusted host inputs (authorized evidence and a single Knowledge Service
// edition) reach these functions. Neither identifiers nor known-at values come from the browser.
const UNKNOWN="UNKNOWN";
const MAX_NODES=45, MAX_EDGES=50, MAX_PATHS=50;
const grades={
 DIRECT_STRUCTURE:"DIRECT_EVIDENCE",STATISTICAL_OBSERVATION:"STATISTICAL_OBSERVATION",
 DOCUMENTED_EVENT:"HISTORICAL_DOCUMENT",MECHANISM_HYPOTHESIS:"MECHANISM_HYPOTHESIS"
};
const priority=["DIRECT_EVIDENCE","HISTORICAL_DOCUMENT","STATISTICAL_OBSERVATION","MECHANISM_HYPOTHESIS","TO_VERIFY"];
const labels={DIRECT_EVIDENCE:"结构依据",HISTORICAL_DOCUMENT:"历史文书",STATISTICAL_OBSERVATION:"样本相关",
 MECHANISM_HYPOTHESIS:"条件机制假设",TO_VERIFY:"待核关系"};
const blocked=new Set(["WITHDRAWN","INVALIDATED","NEEDS_REVERIFICATION","BLOCKED","REVOKED","DENIED","RESTRICTED"]);
const genericAliases=new Set(["供给","需求","库存","中国","美国","墨西哥","秘鲁","shfe","oi","银","silver","黄金"]);
const list=x=>Array.isArray(x)?x:[];
const norm=x=>typeof x==="string"?x.normalize("NFKC").trim().toLowerCase().replace(/\s+/g," "):"";
const known=x=>typeof x==="string"&&x.trim()&&x!=="UNKNOWN";
function evidenceOf(event){
 if([event.evidence_state,event.permission_status,event.current_status].some(s=>blocked.has(s)))return [];
 return list(event.evidence).filter(e=>e&&known(e.evidence_version_id)&&known(e.locator)&&/^https:\/\//i.test(e.source_url??"")&&
  ![e.state,e.verification_status,e.permission_status].some(s=>blocked.has(s))&&e.permitted!==false);
}
function directMatches(event,nodes){
 const evidence=evidenceOf(event),direct=new Map(),candidates=new Map(),unresolved=[];
 if(!evidence.length)return {direct:[],candidates:[],unresolved:["缺少当前可读且有定位的事件证据。"]};
 if(event.open_fact)return {direct:[],candidates:[],unresolved:["官方统计已核验，等待适用该指标和辖区的知识节点。"]};
 const byId=new Map(nodes.map(n=>[n.id,n]));
 const source=evidence[0],names=new Map();
 for(const node of nodes)for(const term of new Set([node.name,...list(node.aliases)].map(norm).filter(Boolean))){
  if(!names.has(term))names.set(term,[]);
  names.get(term).push(node);
 }
 function add(node,basis,reason,candidate=false){
  const map=candidate?candidates:direct;
  if(!node||map.has(node.id))return;
  map.set(node.id,{node_id:node.id,name:node.name,domain:node.domain,basis,reason,
   evidence_version_id:source.evidence_version_id,source_url:source.source_url,locator:source.locator});
 }
 const keys=new Set(list(event.series_keys));
 const datasetIds=list(event.dataset_ids).length?event.dataset_ids:[event.dataset_id].filter(Boolean);
 // Dataset membership alone is insufficient: one source can cover several unrelated indicators.
 for(const n of nodes)for(const dataset of datasetIds){
  const series=list(n.series?.[dataset]).filter(s=>keys.has(s));
  if(series.length)add(n,"BOUND_SERIES","来源资料 "+dataset+" 的具体指标 "+series.join("、")+" 与节点的观测口径一致。");
 }
 function exact(term,basis){
  const matches=names.get(norm(term))??[];
  if(!matches.length)return false;
  const ambiguous=matches.length!==1||genericAliases.has(norm(term));
  for(const n of matches)add(n,basis,ambiguous?"“"+term+"”过于宽泛或具有多个解释，需核对身份。":"原文涉及的“"+term+"”与已登记名称或别名一致。",ambiguous);
  return !ambiguous;
 }
 for(const entity of list(event.entities)){
  const name=entity?.name;if(!known(name))continue;
  const bound=byId.get(entity.candidate_id);
  if(entity.candidate_id&&(!bound||![bound.name,...list(bound.aliases)].some(alias=>norm(alias)===norm(name)))){
   unresolved.push(name+"（原始身份键与目录不一致）");continue;
  }
  if(bound&&[bound.name,...list(bound.aliases)].some(alias=>norm(alias)===norm(name))){
   add(bound,"BOUND_ENTITY","来源实体“"+name+"”与既有身份键及名称同时匹配。");continue;
  }
  if(!exact(name,"EXACT_ENTITY"))unresolved.push(name);
 }
 for(const term of list(event.reference_terms).filter(known)){
  if(exact(term,"EXACT_TERM"))continue;
  // Partial lexical overlap is review-only; it cannot initiate graph traversal or a subscription hit.
  const folded=norm(term);
  if(folded.length<4)continue;
  for(const [alias,matching] of names){
   if(alias.length<4||genericAliases.has(alias)||!(folded.includes(alias)||alias.includes(folded)))continue;
   for(const node of matching)add(node,"LEXICAL_CANDIDATE","术语“"+term+"”与“"+alias+"”部分重合，身份需人工核对。",true);
  }
 }
 for(const id of direct.keys())candidates.delete(id);
 return {direct:[...direct.values()],candidates:[...candidates.values()].slice(0,12),unresolved:[...new Set(unresolved)]};
}

function bounds(raw){
 if(typeof raw!=="string")return null;
 const quarter=/^(\d{4})-Q([1-4])$/.exec(raw);
 if(quarter)return [Date.UTC(+quarter[1],3*(+quarter[2]-1)),Date.UTC(+quarter[1],3*(+quarter[2]))-1];
 const period=/^(?:FY)?(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(raw);
 if(period){
  const y=+period[1],m=period[2]?+period[2]-1:0,d=period[3]?+period[3]:1;
  const t=Date.UTC(y,m,d);
  if(new Date(t).getUTCFullYear()!==y||new Date(t).getUTCMonth()!==m||new Date(t).getUTCDate()!==d)return null;
  return [t,period[3]?t+86400000-1:period[2]?Date.UTC(y,m+1)-1:Date.UTC(y+1,0)-1];
 }
 if(!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d\d:\d\d)$/.test(raw))return null;
 const n=Date.parse(raw);return Number.isFinite(n)?[n,n]:null;
}
function applicability(valid,event){
 if(!valid||(!valid.start&&!valid.end))return "UNKNOWN";
 // An undated project implementation has no known effective time. Its dated
 // announcement nevertheless cannot rely on a relationship valid only years later.
 const range=bounds(event.effective_time)??observedPublication(event);
 if(!range)return "UNKNOWN";
 const start=valid.start?bounds(valid.start)?.[0]:-Infinity,end=valid.end?bounds(valid.end)?.[0]:Infinity;
 if(start===undefined||end===undefined)return "UNKNOWN";
 if(range[1]<start||range[0]>=end)return "OUTSIDE";
 return range[0]>=start&&range[1]<end?"WITHIN":"UNKNOWN";
}
function edgeView(item,event){
 const e=item.edge;
 if(blocked.has(e.status))return null;
 const windowEnd=bounds(e.statistics?.observation_end);
 const occurrence=bounds(event.effective_time)??observedPublication(event);
 // A retrospective measurement may use observations collected after the event.
 // Keep its window explicit and never present it as a contemporaneous finding.
 const statisticalTiming=windowEnd&&occurrence?windowEnd[1]>occurrence[1]?"LATER_OBSERVATIONS":"WINDOW_ALREADY_ENDED":"UNKNOWN";
 const evidence=[];
 for(const d of list(item.datasets)){
  if(d.state!=="VALID"||!d.url||!d.locator||!d.evidence_version_id)continue;
  evidence.push({url:d.url,locator:d.locator,version_id:d.evidence_version_id,role:"DATASET_REFERENCE",state:d.state});
 }
 for(const s of list(e.source_links)){
  if(!s.url||!s.locator||!s.version_id||s.role==="CANDIDATE_SOURCE"||blocked.has(s.withdrawal_status)||blocked.has(s.permission_status))continue;
  evidence.push({url:s.url,locator:s.locator,version_id:s.version_id,role:s.role,state:s.withdrawal_status??"SOURCE_LOCATOR"});
 }
 const grade=grades[e.status]??"TO_VERIFY";
 return {id:e.id,source:e.source,target:e.target,label:e.label,kind:e.kind,relation_type:e.relation_type,direction:e.direction,
  grade:!evidence.length&&["DIRECT_EVIDENCE","STATISTICAL_OBSERVATION","HISTORICAL_DOCUMENT"].includes(grade)?"TO_VERIFY":grade,
  status:e.status,review_status:e.review_status,valid_time:e.valid_time??null,time_status:applicability(e.valid_time,event),
  time_basis:bounds(event.effective_time)?"EFFECTIVE_TIME":observedPublication(event)?"PUBLICATION_WINDOW":"UNKNOWN",
  mechanism:e.mechanism,conditions:e.conditions,lag:e.lag,evidence,statistics:e.statistics?{method:e.statistics.method,n:e.statistics.n,coefficient:e.statistics.coefficient,window:e.statistics.window,timing:statisticalTiming}:null};
}
async function boundedPaths(event,matches,query,overview){
 const nodes=new Map(overview.nodes.map(n=>[n.id,n]));
 const pathRows=[],cache=new Map(),visited=new Set(),excluded=[],starts=new Set(matches.map(m=>m.node_id));
 let truncated=false;
 const raw=async q=>{
  const r=await query(q);if(r.version!==overview.version)throw Error("Market version changed during event analysis");
  return r;
 };
 const keep=new Set(starts);
 for(const root of matches.slice(0,MAX_NODES)){
  const graph=await raw({action:"graph",node_id:root.node_id,depth:2});truncated||=graph.truncated===true;
  const adjacent=new Map();
  for(const edge of graph.edges){
   if(!adjacent.has(edge.source))adjacent.set(edge.source,[]);
   adjacent.get(edge.source).push([edge,edge.target,"FORWARD"]);
   if(edge.direction==="SYMMETRIC"){
    if(!adjacent.has(edge.target))adjacent.set(edge.target,[]);
    adjacent.get(edge.target).push([edge,edge.source,"SYMMETRIC"]);
   }
  }
  let queue=[{ids:[root.node_id],edges:[]}];
  for(let depth=1;depth<=2;depth++){
   const next=[];
   for(const entry of queue)for(const [summaryEdge,target,orientation] of adjacent.get(entry.ids.at(-1))??[]){
    if(entry.ids.includes(target)||!nodes.has(target))continue;
    if(!cache.has(summaryEdge.id)){
     if(cache.size>=MAX_EDGES){truncated=true;continue;}
     cache.set(summaryEdge.id,edgeView(await raw({action:"edge",id:summaryEdge.id}),event));
    }
    const edge=cache.get(summaryEdge.id);
    if(!edge||edge.time_status==="OUTSIDE"){
     excluded.push({id:summaryEdge.id,source:summaryEdge.source,target:summaryEdge.target,label:summaryEdge.label,
      status:edge?"OUTSIDE_VALID_TIME":"EVIDENCE_UNAVAILABLE",valid_time:edge?.valid_time??null,time_basis:edge?.time_basis??"UNKNOWN"});continue;
    }
    if((!keep.has(target)&&keep.size>=MAX_NODES)||pathRows.length>=MAX_PATHS){truncated=true;continue;}
    const ids=[...entry.ids,target],chain=[...entry.edges,{...edge,traversal:edge.direction==="SYMMETRIC"?"SYMMETRIC":orientation}];
    const key=JSON.stringify([root.node_id,...chain.map(l=>l.id)]);if(visited.has(key))continue;
    visited.add(key);keep.add(target);
    const grade=priority[Math.max(...chain.map(l=>priority.indexOf(l.grade)))];
    const time_status=chain.every(l=>l.time_status==="WITHIN")?"WITHIN":"UNKNOWN";
    const node=nodes.get(target);
    pathRows.push({event_id:event.event_id,evidence_version_id:root.evidence_version_id,start_id:root.node_id,
     target_id:target,target_name:node.name,target_domain:node.domain,nodes:ids,edges:chain,depth,grade,time_status,
     reason:chain.map(l=>l.label+"（"+labels[l.grade]+"）").join(" → "),effect_direction:UNKNOWN,effect_magnitude:UNKNOWN});
    if(depth===1)next.push({ids,edges:chain});
   }
   queue=next;
  }
 }
 return {paths:pathRows,excluded_paths:[...new Map(excluded.map(v=>[v.id,v])).values()],truncated};
}

function observedPublication(event){
 return bounds(event.published_time)??bounds(event.published_at)??bounds(event.publication_expression);
}
function periodIndex(period){
 const match=/^(\d{4})-Q([1-4])$/.exec(period);
 return match?4*Number(match[1])+Number(match[2])-1:null;
}
const quarterName=n=>Math.floor(n/4)+"-Q"+(n%4+1);
function comparableTime(prior,current,asKnownAt){
 const at=Date.parse(asKnownAt),seen=Date.parse(prior.first_seen_at);
 if(!Number.isFinite(at)||!Number.isFinite(seen)||seen>at)return false;
 const persisted=Date.parse(prior.persisted_at);
 if(Number.isFinite(persisted)&&persisted>at)return false;
 const a=observedPublication(prior),b=observedPublication(current);
 if(!a||!b||a[0]>at)return false;
 if(prior.source_url===current.source_url&&a[0]===b[0])return true;
 return a[1]<b[0];
}
function historyFor(event,history,asKnownAt,comparisonCells=[]){
 if(!evidenceOf(event).length)return {kind:"UNAVAILABLE",similar:[],note:"当前事件证据不可用。"};
 const before=history.filter(r=>r.event_id!==event.event_id&&r.dataset_id===event.dataset_id&&
  (event.dataset_id!=null||r.source_id===event.source_id)&&evidenceOf(r).length&&comparableTime(r,event,asKnownAt));
 const sorted=before.sort((a,b)=>observedPublication(b)[0]-observedPublication(a)[0]||
  Number(b.event_version_number??0)-Number(a.event_version_number??0));
 const similar=[];
 for(const prior of sorted){
  if(similar.some(s=>s.event_id===prior.event_id))continue;
  const ev=evidenceOf(prior)[0];similar.push({event_id:prior.event_id,event_version_id:prior.event_version_id,title:prior.title,
   period:prior.period,source_url:ev.source_url,locator:ev.locator,evidence_version_id:ev.evidence_version_id});
  if(similar.length>=4)break;
 }
 if(event.dataset_id!=="hecla-lucky-friday"||periodIndex(event.period)===null)
  return {kind:"PRIOR_DISCLOSURES",similar,note:similar.length?"同组较早公开且获准回放的资料。":"未定位可比的更早披露。"};
 const q=periodIndex(event.period),rows=new Map();
 function point(r){
  const m=list(r.magnitude).find(v=>typeof v.value==="number"&&Number.isFinite(v.value)&&
   /ounces?|troy oz|^(oz|金衡盎司|盎司)$/i.test(v.unit));
  if(!m||!list(r.series_keys).includes("silver_production")||periodIndex(r.period)===null||
    !r.entities?.some(x=>x.candidate_id==="offline:mine:us-id-mullan:luckyfridaymine"||norm(x.name)==="lucky friday mine"))return null;
  const ev=evidenceOf(r)[0];if(!ev)return null;
  return {period:r.period,value:m.value,unit:m.unit,evidence_version_id:ev.evidence_version_id,event_version_id:r.event_version_id,
   source_url:ev.source_url,locator:ev.locator,origin:r.extraction_type??r.observed_fields?.extraction_type??m.origin??"DIRECT"};
 }
 const current=point(event);
 const unitOf=p=>/^(?:troy oz|oz|ounces?|金衡盎司|盎司)$/i.test(p?.unit??"")?"troy_ounces":null;
 for(const r of sorted){
  const p=point(r);if(!p||!current||unitOf(p)!==unitOf(current)||periodIndex(r.period)>=q||rows.has(r.period))continue;
  rows.set(r.period,p);
 }
 if(current)rows.set(event.period,current);
 const compare=period=>{
  const p=rows.get(period);if(!p)return {period,value:null,delta:null,percent:null,status:"UNKNOWN"};
  return {...p,delta:current.value-p.value,percent:p.value===0?null:Math.round((current.value-p.value)/p.value*10000)/100,status:"COMPARABLE"};
 };
 const window=Array.from({length:4},(_,i)=>quarterName(q-3+i)),missing=window.filter(s=>!rows.has(s));
 let withEstimate=null;
 if(current&&missing.length===1&&missing[0].endsWith("-Q4")){
  const year=missing[0].slice(0,4);
  const candidates=comparisonCells.filter(c=>c.year===year&&comparableTime(c,event,asKnownAt));
  const annual=candidates.filter(c=>c.kind==="YEAR"),nine=candidates.filter(c=>c.kind==="YTD");
  if(annual.length===1&&nine.length===1&&annual[0].unit===nine[0].unit&&unitOf(annual[0])===unitOf(current)&&annual[0].value>=nine[0].value){
   const estimated=annual[0].value-nine[0].value;
   const sum=window.reduce((total,p)=>total+(p===missing[0]?estimated:rows.get(p).value),0);
   withEstimate={periods:window,estimated_period:missing[0],estimated_value:estimated,unit:current.unit,value:sum,
    origin:"DERIVED",formula:"FY - 9M",components:[annual[0],nine[0]],
    evidence_version_ids:[annual[0].evidence_version_id,nine[0].evidence_version_id,...window.filter(p=>rows.has(p)).map(p=>rows.get(p).evidence_version_id)]};
  }
 }
 const note="仅比较同矿、同指标和单位的已披露季度。滚动四季要求四个连续季度；各项保留原件和口径。";
 return {kind:"QUARTERLY_PRODUCTION",similar,previous_quarter:compare(quarterName(q-1)),prior_year_quarter:compare(quarterName(q-4)),
  rolling_four_with_estimate:withEstimate,
  rolling_four:{periods:window,missing_periods:missing,value:missing.length?null:window.reduce((s,p)=>s+rows.get(p).value,0),
   unit:current?.unit??UNKNOWN,origin:"DERIVED",status:missing.length?"UNKNOWN":"CALCULATED",
   evidence_version_ids:window.flatMap(p=>rows.has(p)?[rows.get(p).evidence_version_id]:[])},
  trend:[...rows.values()].sort((a,b)=>periodIndex(a.period)-periodIndex(b.period)).slice(-8),note};
}

function researchTopics(event,nodes){
 const ev=evidenceOf(event)[0];
 if(!ev||event.source_id!=="fed-policy"||event.event_type!=="MONETARY_POLICY_PUBLICATION"||
    !["FOMC_STATEMENT","MEETING_MINUTES","IMPLEMENTATION_NOTE"].includes(event.object))return [];
 // The feed establishes publication and document type. A rate change requires evidence in the statement.
 const policy=nodes.find(n=>n.id==="fed-policy");
 if(!policy)return [];
 return [{node_id:policy.id,name:policy.name,domain:policy.domain,basis:"DOCUMENT_TOPIC",
  evidence_version_id:ev.evidence_version_id,source_url:ev.source_url,locator:ev.locator,
  reason:"联储 RSS 标题识别出货币政策文书，可从政策利率查阅研究背景。该标题未给出利率决定。"}];
}
async function analyze(event,{query,overview,history=[],comparisonCells=[],asKnownAt=new Date().toISOString()}){
 const matches=directMatches(event,overview.nodes);
 const topics=researchTopics(event,overview.nodes).filter(t=>!matches.direct.some(m=>m.node_id===t.node_id));
 const graph=await boundedPaths(event,[...matches.direct,...topics],query,overview);
 const topicIds=new Set(topics.map(t=>t.node_id));
 const topic_paths=graph.paths.filter(p=>topicIds.has(p.start_id));
 graph.paths=graph.paths.filter(p=>!topicIds.has(p.start_id));
 const comparison=historyFor(event,history,asKnownAt,comparisonCells);
 const uncertainties=[...list(event.uncertainty)];
 if(matches.candidates.length)uncertainties.push("部分术语只有相似性，已列入身份复核。");
 for(const p of graph.excluded_paths.filter(p=>p.status==="OUTSIDE_VALID_TIME").slice(0,3))
  uncertainties.push("“"+p.label+"”的候选有效期不涵盖这次披露，未用该边延伸影响范围。");
 if(graph.paths.some(p=>p.time_status==="UNKNOWN"))uncertainties.push("部分候选关系的有效期尚未确定。");
 if(graph.paths.some(p=>p.edges.some(e=>e.statistics?.timing==="LATER_OBSERVATIONS")))
  uncertainties.push("样本相关使用了事件发生后的观测，只用于本次回顾。");
 if(graph.paths.length)uncertainties.push("路径仅列研究条件，事件的市场影响方向和幅度均待独立证据。");
 if(!matches.direct.length)uncertainties.push("没有可核实的直接节点命中。");
 return {event_id:event.event_id,event_version_id:event.event_version_id,network_version:overview.version,as_known_at:asKnownAt,
  analysis_mode:"CURRENT_NETWORK_RETROSPECTIVE",...matches,...graph,topics,topic_paths,history:comparison,uncertainties:[...new Set(uncertainties)],
  attention:matches.direct.length?"可沿"+matches.direct.map(n=>n.name).join("、")+"检查原始事实与相邻市场因素的联系。":"保留原始证据，等待形成可核实的节点匹配。"};
}

const silverKeys=new Set(["silver","白银","ag"]);
const directSector={supply:["supply","供给","供给端","矿产供给"],demand:["demand","需求","需求端","工业需求"],
 inventory:["inventory","库存","库存与资金"],macro:["macro","宏观","宏观金融"],cross:["cross","关联市场"],policy:["policy","政策"]};
function matchSubscription(event,analysis,rule){
 const miss=reason=>({matched:false,grade:"NONE",reason,node_id:null,depth:null,alert_eligible:false});
 if(rule?.enabled===false)return miss("个人订阅尚未启用。");
 if(!rule||!silverKeys.has(norm(rule.commodity)))return miss("品种不在白银研究范围。");
 if(!evidenceOf(event).length)return miss("缺少获准使用的事件证据。");
 const domains=list(rule.domains),types=list(rule.event_types),ids=list(rule.node_ids),max=rule.max_depth??0;
 if(![0,1,2].includes(max))return miss("关联范围无效。");
 if(types.length&&!types.includes(event.event_type))return miss("事件类型与订阅不符。");
 const explicit=(Array.isArray(event.commodity)?event.commodity:[event.commodity]).some(s=>silverKeys.has(norm(s)));
 const tags=ids.length||domains.length||types.length;
 if(!explicit&&!tags)return miss("原始资料未明确涉及白银，订阅也未限定网络主题。");
 const inScope=(node,domain)=>(!ids.length||ids.includes(node))&&(!domains.length||domains.includes(domain));
 const actionable=known(event.action)&&known(event.event_type);
 const commodity_basis=explicit?"SOURCE_MENTION":"RESEARCH_NETWORK_CONTEXT";
 const onTopic=m=>!m.basis?.endsWith("ENTITY")||directSector[m.domain]?.includes(norm(event.sector));
 for(const m of list(analysis.direct)){
  if(!inScope(m.node_id,m.domain))continue;
  if(!actionable||(!ids.length&&domains.length&&!onTopic(m)))continue;
  const actual=event.cohort==="FORWARD"&&explicit&&event.replay!==true;
  return {matched:true,grade:"DIRECT",commodity_basis,node_basis:m.basis,node_id:m.node_id,depth:0,alert_eligible:actual,reason:
   (explicit?"原件明示白银。":"按白银网络中的订阅主题匹配，原件没有明示白银。")+m.reason};
 }
 if(!actionable)return miss("只有提及，缺少与订阅相关的已识别行动。");
 const options=list(analysis.paths).filter(p=>p.depth<=max&&inScope(p.target_id,p.target_domain)&&p.time_status!=="OUTSIDE")
  .sort((a,b)=>a.depth-b.depth||priority.indexOf(a.grade)-priority.indexOf(b.grade));
 for(const p of options){
  const start=list(analysis.direct).find(m=>m.node_id===p.start_id);
  if(!start||(!ids.length&&domains.length&&!onTopic(start)))continue;
  if(p.grade==="TO_VERIFY"||p.grade==="MECHANISM_HYPOTHESIS"&&!rule.include_hypotheses)continue;
  return {matched:true,grade:p.grade,commodity_basis,node_id:p.target_id,depth:p.depth,alert_eligible:false,
   reason:"经"+p.depth+"跳关联至"+p.target_name+"。"+p.reason+"；适用条件和时间须核对。"};
 }
 if(rule.include_hypotheses&&max>0&&(ids.length||domains.length)){
  for(const p of list(analysis.topic_paths)){
   const topic=list(analysis.topics).find(t=>t.node_id===p.start_id);
   if(!topic||p.depth>max||p.grade==="TO_VERIFY"||!inScope(p.target_id,p.target_domain))continue;
   return {matched:true,grade:p.grade,commodity_basis:"RESEARCH_NETWORK_CONTEXT",node_basis:"DOCUMENT_TOPIC",
    node_id:p.target_id,depth:p.depth,alert_eligible:false,reason:topic.reason+" "+p.reason+"。仅列入已选择的间接主题。"};
  }
 }
 return miss("直接事实及允许深度内的关系未满足所选标签。");
}
module.exports={directMatches,analyze,matchSubscription,historyFor,applicability};
