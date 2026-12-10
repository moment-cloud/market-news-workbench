"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {classifyDomestic,domesticImpact}=require("./domestic-relevance.cjs");

// Synthetic disclosures use source-shaped URLs only to exercise host validation.
// These unit tests never fetch them.
const issuer={
 source_id:"sse",
 source_url:"https://static.cninfo.com.cn/finalpage/2099-02-06/0000000001.PDF#page=1",
 title:"示例公告：股票停牌及风险提示",
 locator:"示例公告题名",
 publisher:"测试甲光伏股份有限公司"
};
const dated={
 ...issuer,
 original_evidence:{
  text:"公司的光伏电池生产单元自2099年2月4日起停产，检测期间将维持停产状态。",
  locator:"示例公告第1页 生产状态"
 }
};

test("synthetic issuer disclosure recognizes dated PV disruption separately from equity suspension",()=>{
 const r=classifyDomestic(dated);
 assert.equal(r.relevant,true);
 assert.equal(r.reason_code,"CONDITIONAL_INDIRECT");
 assert.equal(r.event_type,"OPERATIONAL_DISRUPTION");
 assert.equal(r.stage,"SUSPENDED");
 assert.equal(r.occurrence_date,"2099-02-04");
 assert.equal(r.published_at,undefined);
 assert.equal(r.direct_silver_mention,false);
 assert.equal(r.evidence_locator,dated.original_evidence.locator);
 assert.equal(r.event_location,"UNKNOWN");
 assert.equal(r.source_location,"CN");
 assert.equal(classifyDomestic(issuer).relevant,false);
});

test("conditional analysis needs the exact persisted original and exposes factors without a conclusion about price",()=>{
 const r=classifyDomestic(dated);
 const ref={evidence_version_id:"fixture",source_url:r.source_url,locator:r.evidence_locator};
 const e={source_id:"sse",event_id:"test-event",event_version_id:"test-version",evidence:[ref]};
 const impact=domesticImpact(e,r);
 assert.equal(impact.direction,"INSUFFICIENT_EVIDENCE");
 assert.deepEqual(impact.mechanism_ids,["pv-product","industrial-components"]);
 assert.match(impact.conditions[0],/每瓦用银量/);
 assert.match(impact.counterfactors[0],/订单/);
 assert.equal(impact.fact_evidence[0].evidence_version_id,"fixture");
 assert.equal(domesticImpact({...e,evidence:[{...ref,locator:"另页"}]},r),null);
 assert.equal(domesticImpact({...e,evidence:[{...ref,state:"WITHDRAWN"}]},r),null);
 assert.equal(domesticImpact({...e,source_id:"unknown"},r),null);
});

test("silver exchange rule targets a named contract and leaves the rule-stage distinction",()=>{
 const base={source_id:"shfe_notice",source_url:"https://www.shfe.com.cn/notice/example.html",locator:"公告标题"};
 const rule=classifyDomestic({...base,title:"关于调整AG2612期货合约交易保证金比例的通知"});
 assert.equal(rule.relevant,true);
 assert.equal(rule.stage,"AMENDED");
 assert.equal(rule.reason_code,"DIRECT");
 assert.equal(classifyDomestic({...base,title:"关于调整铜期货交易手续费的通知"}).relevant,false);
 assert.equal(classifyDomestic({...base,title:"对白银期货合约修订征求意见"}).stage,"CONSULTATION");
});

test("production data must identify a physical PV variable in a located record",()=>{
 const base={source_id:"cn-nbs-statistics",source_url:"https://www.stats.gov.cn/sj/example.html",locator:"发布页标题"};
 assert.equal(classifyDomestic({...base,title:"制造业生产稳定增长",summary:"太阳能电池产量同比上升7%"}).relevant,false);
 const r=classifyDomestic({...base,title:"制造业生产稳定增长",original_evidence:{text:"太阳能电池产量同比增长7%。",locator:"表2 七行"}});
 assert.equal(r.relevant,true);
 assert.equal(r.category,"output");
 assert.equal(r.stage,"REPORTED");
 assert.equal(classifyDomestic({...base,title:"规划太阳能电池产量达36GW"}).relevant,false);
 assert.equal(classifyDomestic({...base,title:"集成电路产量同比增长12%"}).relevant,false);
});

test("unrelated, research-only material and inauthentic sources cannot become accepted events",()=>{
 assert.equal(classifyDomestic({...issuer,title:"关于光伏概念股近期停牌的公告"}).relevant,false);
 const untrustedUrl=dated.source_url.replace(".com.cn/",".com.cn.evil.invalid/");
 assert.equal(classifyDomestic({...dated,source_url:untrustedUrl}).reason_code,"SOURCE_ORIGINAL_REQUIRED");
 assert.equal(classifyDomestic({...dated,reprint:true}).reason_code,"SOURCE_ORIGINAL_REQUIRED");
 assert.equal(classifyDomestic({...dated,permission_status:"BLOCKED"}).reason_code,"SOURCE_USE_DENIED");
 assert.equal(classifyDomestic({...issuer,title:"市场传闻公司银矿停产不实"}).relevant,false);
 assert.equal(classifyDomestic({...issuer,title:"旗下光伏生产单元尚未停产"}).relevant,false);
});

test("plan and physically realized silver supply or PV technology remain separate",()=>{
 const mine=classifyDomestic({...issuer,title:"关于白银矿山拟扩产的公告"});
 assert.equal(mine.relevant,true);
 assert.equal(mine.stage,"PROPOSED");
 const material=classifyDomestic({...issuer,title:"光伏电池铜电镀工艺尚未量产"});
 assert.equal(material.relevant,true);
 assert.equal(material.stage,"UNDER_REVIEW");
 assert.equal(material.reason_code,"CONDITIONAL_INDIRECT");
});

test("certified silver exploration renewal only establishes the completed administrative step",()=>{
 const base={
  source_id:"cninfo",
  source_url:"https://static.cninfo.com.cn/finalpage/2099-02-07/0000000002.PDF#page=1",
  title:"示例公告：子公司完成探矿权延续登记",
  locator:"示例公告第1页标题",
  publisher:"测试甲资源股份有限公司"
 };
 const project="示例试验岭银多金属矿普查";
 const holder="示例乙矿业有限责任公司";
 const proof={locator:"示例公告第1页 勘查项目及矿种",text:
  `控股子公司${holder}完成了${project}探矿权延续登记。\n`+
  `勘查项目名称   ${project}\n勘查矿种  银矿\n面积 2.8 平方公里。`};
 const positive=classifyDomestic({...base,original_evidence:proof});
 assert.equal(positive.relevant,true);
 assert.equal(positive.subject,holder);
 assert.equal(positive.object,project);
 assert.equal(positive.operating_stage,"PROSPECTING");
 assert.equal(positive.stage,"COMPLETED");
 assert.equal(positive.occurrence_date,null);
 const ref={evidence_version_id:"exploration-proof",source_url:base.source_url,locator:proof.locator};
 const impact=domesticImpact({...base,event_id:"123",evidence:[ref]},positive);
 assert.match(impact.why_it_matters,/资源核实、采矿审批/);
 assert.deepEqual(impact.mechanism_ids,["regulation-investment"]);
 assert.equal(impact.direction,"INSUFFICIENT_EVIDENCE");
 assert.equal(classifyDomestic({...base,original_evidence:{...proof,text:proof.text.replace(/\s+/g,"")}}).relevant,true);
 assert.equal(classifyDomestic({...base,original_evidence:{...proof,text:proof.text.replace("勘查矿种  银矿","勘查矿种  铜矿")+
  "另有一宗银矿采矿权，生产规模为66万吨/年。"}}).reason_code,"NO_BOUND_SILVER_EXPLORATION_PERMIT");
 assert.equal(classifyDomestic({...base,original_evidence:{...proof,text:proof.text.replace("完成了","尚未完成")}}).relevant,false);
 assert.equal(classifyDomestic({...base,original_evidence:{...proof,text:proof.text.replace(project,"模拟区铜铅锌银矿普查")}}).relevant,false);
});

test("recognizes an issuer's same-period market-scale claim without treating capacity or projections as production",()=>{
 const source_url="https://static.cninfo.com.cn/finalpage/2099-02-08/0000000003.PDF";
 const locator="示例 PDF 第 2 页 · 银矿停产公告";
 const input={title:"关于银矿停产的公告",source_id:"cninfo",source_url,locator,publisher:"测试发行人"};
 const classify=text=>classifyDomestic({...input,original_evidence:{text,locator}},{originalOnly:true});
 const result=classify("本次停产已导致全国同期矿产银实际产量减少6.5%");
 assert.equal(result.stage,"IMPLEMENTED");
 assert.deepEqual(result.reported_market_scale,{scope:"NATIONAL",direction:"DECREASE",percent:6.5});
 assert.equal(classify("预计本次停产将导致全国同期矿产银产量减少6.5%").reported_market_scale,undefined);
 assert.equal(classify("本次停产涉及白银项目产能，约占本公司银矿产能的6.5%").reported_market_scale,undefined);
});
