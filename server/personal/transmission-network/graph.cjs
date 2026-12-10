"use strict";

const types=new Set(["STRUCTURAL","CAUSAL_MECHANISM","STATISTICAL_ASSOCIATION","EVENT_ASSOCIATION"]);
const directions=new Set(["POSITIVE","NEGATIVE","CONDITIONAL","NON_MONOTONIC","UNKNOWN"]);
const states=new Set(["DIRECTLY_SUPPORTED","EMPIRICALLY_SUPPORTED","THEORY_SUPPORTED","HYPOTHESIS","DISPUTED","UNKNOWN"]);
const coverage=new Set(["COVERED","PARTIAL","STALE","MISSING","CONFLICTED","UNAVAILABLE"]);
const lagUnits=new Set(["MINUTES","HOURS","DAYS","WEEKS","MONTHS","QUARTERS","YEARS","UNKNOWN"]);
const limits={max_depth:12,max_paths:24,max_expansions:260};
const unique=items=>new Set(items).size===items.length;
const ok=(condition,label)=>{if(!condition)throw new Error("Invalid transmission catalog: "+label);};
const words=x=>typeof x==="string"&&x.trim().length>0;
const date=x=>x==null||(/^\d{4}-\d\d-\d\d$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x);
const associative=m=>m.type==="STATISTICAL_ASSOCIATION"||m.type==="EVENT_ASSOCIATION";
const ends=(m,direction)=>direction==="upstream"?[m.outputs,m.inputs]:[m.inputs,m.outputs];

function validate(bundle){
 const {nodes,domains,mechanisms,chains,requirements,evidenceIds}=bundle;
 for(const rows of [nodes,domains,mechanisms,chains,requirements])ok(unique(rows.map(x=>x.id))&&rows.every(x=>words(x.id)),"duplicate or missing identifiers");
 const nodeIds=new Set(nodes.map(x=>x.id)),domainIds=new Set(domains.map(x=>x.id)),reqIds=new Set(requirements.map(x=>x.id));
 const chainIds=new Set(chains.map(x=>x.id)),byModel=new Map(mechanisms.map(m=>[m.id,m]));
 const refs=(ids,label)=>ok(Array.isArray(ids)&&unique(ids)&&ids.every(id=>evidenceIds.has(id)),label);
 for(const r of requirements){
  ok(nodeIds.has(r.node_id)&&coverage.has(r.status),"requirement "+r.id);
  ok(["metric","unit","geography","period","frequency","historical_coverage","freshness","collection_status","gap"].every(k=>words(r[k])),r.id+" data fields");
  ok([r.preferred_sources,r.alternative_sources].every(xs=>Array.isArray(xs)&&xs.every(words)),r.id+" sources");
  ok(r.series==null||Array.isArray(r.series)&&r.series.every(words),r.id+" series");
  refs(r.evidence_refs,r.id+" evidence");
 }
 for(const m of mechanisms){
  ok(words(m.name)&&words(m.description)&&domainIds.has(m.domain)&&types.has(m.type)&&directions.has(m.direction)&&states.has(m.evidence_status),m.id+" classification");
  for(const side of [m.inputs,m.outputs]){
   ok(Array.isArray(side)&&side.length&&unique(side.map(x=>x.node_id))&&side.every(x=>nodeIds.has(x.node_id)&&words(x.role)&&
    (x.direction==null||directions.has(x.direction))),m.id+" roles");
  }
  ok(m.conditions?.length&&m.conditions.every(c=>["REQUIRED","OPTIONAL","THRESHOLD"].includes(c.kind)&&words(c.text)),m.id+" conditions");
  ok(date(m.valid_from)&&date(m.valid_to)&&(!m.valid_from||!m.valid_to||m.valid_from<=m.valid_to),m.id+" validity");
  const l=m.lag;
  ok(l&&lagUnits.has(l.unit)&&words(l.conditions),m.id+" lag");
  ok([l.min,l.max].every(v=>v==null||Number.isFinite(v)&&v>=0)&&(l.min==null||l.max==null||l.min<=l.max),m.id+" lag range");
  if(l.min!=null||l.max!=null)ok(l.unit!=="UNKNOWN"&&l.evidence_refs?.length,m.id+" quantified lag without evidence");
  refs(l.evidence_refs,m.id+" lag evidence");
  refs(m.evidence_refs,m.id+" support");
  refs(m.counter_evidence_refs,m.id+" counter evidence");
  ok(m.countervailing_factors?.length&&m.countervailing_factors.every(words)&&Array.isArray(m.unresolved)&&m.unresolved.every(words),m.id+" limits");
  ok(m.data_requirements?.length&&unique(m.data_requirements)&&m.data_requirements.every(id=>reqIds.has(id)),m.id+" data requirements");
 }
 for(const c of chains){
  const seq=c.steps?.map(id=>byModel.get(id));
  ok(words(c.name)&&words(c.description)&&domainIds.has(c.domain)&&seq?.length>=(c.standalone?1:2)&&
   seq.length<=(c.standalone?1:limits.max_depth)&&seq.every(Boolean)&&unique(c.steps),c.id+" chain");
  for(let i=0;i+1<seq.length;i++){
   ok(!associative(seq[i])&&seq[i].outputs.some(o=>seq[i+1].inputs.some(n=>n.node_id===o.node_id)),c.id+" disconnected or statistical transitivity at "+i);
  }
  const participants=new Set(seq.flatMap(m=>[...m.inputs,...m.outputs].map(n=>n.node_id)));
  ok((c.starts??[]).every(id=>participants.has(id)),c.id+" menu anchors");
  ok(Array.isArray(c.counterpaths)&&unique(c.counterpaths)&&c.counterpaths.every(id=>id!==c.id&&chainIds.has(id)),c.id+" counterpaths");
 }
 return bundle;
}

function traverse(mechanisms,focus,direction,depth){
 const cap=depth==="full"?limits.max_depth:depth,index=new Map(),paths=[];
 for(const m of mechanisms)for(const {node_id} of ends(m,direction)[0]){
  if(!index.has(node_id))index.set(node_id,[]);
  index.get(node_id).push(m);
 }
 const queue=[{nodes:[focus],steps:[]}];let expansions=0,truncated=false;
 // Breadth-first keeps short, useful branches available even in a dense candidate graph.
 for(let cursor=0;cursor<queue.length&&paths.length<limits.max_paths;cursor++){
  const path=queue[cursor],last=path.nodes.at(-1);
  for(const m of index.get(last)??[]){
   if(path.steps.includes(m.id))continue;
   for(const {node_id} of ends(m,direction)[1]){
    if(++expansions>limits.max_expansions||paths.length===limits.max_paths){truncated=true;break;}
    const next={nodes:[...path.nodes,node_id],steps:[...path.steps,m.id]};
    const linkOnly=associative(m);
    const feedback=!linkOnly&&path.nodes.includes(node_id);
    const terminal=linkOnly?"ASSOCIATION":feedback?"FEEDBACK":next.steps.length===cap?"DEPTH_LIMIT":
     !index.has(node_id)?"LEAF":null;
    // Every step remains a hyperedge. Traversal only identifies a pivot, never assumes other inputs.
    paths.push({...next,terminal,caution:feedback?"反馈仅展开一次。":linkOnly?"只表示关联，不能沿此关联继续推断经济传导。":
     "沿线其余必要输入和条件仍需单独核验。"});
    if(!terminal)queue.push(next);
   }
   if(truncated)break;
  }
  if(truncated)break;
 }
 return {paths,limits:{...limits,truncated}};
}

module.exports={validate,traverse};
