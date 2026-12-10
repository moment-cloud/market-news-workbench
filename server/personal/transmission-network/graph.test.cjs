"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const {validate,traverse}=require("./graph.cjs");
const endpoint=id=>({node_id:id,role:"input/output",direction:"POSITIVE"});
const model=(id,inputs,outputs,type="CAUSAL_MECHANISM")=>({id,name:id,domain:"market",description:"Case",
 type,direction:"CONDITIONAL",inputs:inputs.map(endpoint),outputs:outputs.map(endpoint),
 conditions:[{kind:"REQUIRED",text:"Match the inventory scope."},{kind:"THRESHOLD",text:"The spread covers shipping."}],
 lag:{min:null,max:null,unit:"UNKNOWN",conditions:"After a reporting period",evidence_refs:[]},
 countervailing_factors:["Accounting lag"],evidence_refs:["reference"],counter_evidence_refs:[],data_requirements:["req"],
 evidence_status:"THEORY_SUPPORTED",unresolved:[]});
const formula=model("joint",["a","b"],["c","d"]),cycle=model("loop",["c"],["a"]),
 association=model("assoc",["d"],["e"],"STATISTICAL_ASSOCIATION"),invalidContinuation=model("after",["e"],["f"]);
const catalog={nodes:["a","b","c","d","e","f"].map(id=>({id})),domains:[{id:"market"}],
 mechanisms:[formula,cycle,association,invalidContinuation],chains:[{id:"feedback",name:"Case",domain:"market",description:"Scope",
 steps:["joint","loop"],counterpaths:[]}],requirements:[{id:"req",node_id:"a",metric:"activity",unit:"units",geography:"world",
 period:"calendar",frequency:"monthly",historical_coverage:"unknown",freshness:"monthly",collection_status:"existing",
 gap:"coverage missing",preferred_sources:["A"],alternative_sources:[],status:"PARTIAL",evidence_refs:["reference"]}],evidenceIds:new Set(["reference"])};
test("hyperedge supports two required inputs, two outputs and typed conditions",()=>{
 assert.equal(validate(catalog),catalog);
 const walks=traverse(catalog.mechanisms,"c","upstream",1);
 assert.deepEqual(walks.paths.map(r=>r.nodes),[["c","a"],["c","b"]]);
 assert.deepEqual(walks.paths.map(r=>r.steps),[["joint"],["joint"]]);
});
test("feedback is bounded and passive statistical association is always terminal",()=>{
 const {paths}=traverse(catalog.mechanisms,"a","downstream","full");
 assert.ok(paths.some(p=>p.terminal==="FEEDBACK"&&p.steps.join("/")==="joint/loop"));
 assert.ok(paths.some(p=>p.terminal==="ASSOCIATION"));
 assert.ok(paths.every(p=>!p.steps.includes("after")));
 const returnsToInput=model("association-return",["c"],["a"],"STATISTICAL_ASSOCIATION");
 const byAssociation=traverse([formula,returnsToInput],"a","downstream","full").paths.find(p=>p.steps.includes(returnsToInput.id));
 assert.equal(byAssociation.terminal,"ASSOCIATION");
 const broken={...catalog,chains:[{...catalog.chains[0],steps:["joint","assoc","after"]}]};
 assert.throws(()=>validate(broken),/statistical transitivity/);
 const disconnected={...catalog,chains:[{...catalog.chains[0],steps:["joint","after"]}]};
 assert.throws(()=>validate(disconnected),/disconnected/);
});
test("quantified lag requires a dated basis and graph traversal is capped",()=>{
 const bad={...formula,lag:{...formula.lag,min:2,max:4,unit:"DAYS"}};
 assert.throws(()=>validate({...catalog,mechanisms:[bad,...catalog.mechanisms.slice(1)]}),/without evidence/);
 const many=Array.from({length:200},(_,i)=>model("m"+i,["a"],["b"]));
 const result=traverse(many,"a","downstream","full");
 assert.equal(result.paths.length,24);assert.equal(result.limits.truncated,true);
});
