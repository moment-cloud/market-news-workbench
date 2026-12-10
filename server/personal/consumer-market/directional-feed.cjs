"use strict";

const bullish="POTENTIALLY_BULLISH",bearish="POTENTIALLY_BEARISH";
const isDirectional=value=>value===bullish||value===bearish;
const nonFacts=/是否|预计|预期|预测|可能|拟议|计划|候选|若|如果|尚未|否认|没有|未见|并未|传闻|押注|展望|呼吁|担忧|\b(?:not|may|might|could|would|expected|expectations?|forecast|outlook|preview|proposals?|planned|plans?|if|rumours?|rumors?|bets?|odds|concerns?|fear)\b/iu;
const growth=/增加|上升|上涨|攀升|走强|扩大|增长|攀高|飙升|回升|增产|\b(?:rose|rises?|rising|climbed|climbs?|jumped|jumps?|strengthened|strengthens?|increased?|increases|higher)\b/iu;
const contraction=/减少|下降|下滑|下跌|走弱|萎缩|收缩|减产|下挫|回落|\b(?:fell|falls?|falling|dropped|drops?|slid|slides?|declined?|declines|decreased?|decreases|weakened|weakens?|lower)\b/iu;
const comparisonPrefix=/^(?:\s+|同比|环比|较(?:上年|去年|上月|前期|上季)|已经?|实际|继续|显著|大幅|小幅|小计|has |have |is |was |were |actually |sharply |slightly |reportedly |unexpectedly |unexpected )*/iu;
const stable=/持平|维持不变|未变|\b(?:unchanged|flat|stable)\b/iu;

const drivers=[
 {
  subject:/白银(?:矿产)?(?:实际|可用|可交付)?(?:产量|供应|供给)|银矿(?:实际)?产量|\bsilver (?:mine )?(?:output|production|supply)\b/iu,
  up:bearish,down:bullish,ids:["mine-aggregation","mine-total","balance-accounting","balance-price"],horizon:"数周至数月",
  reason:{up:"报道指向银供给增加。新增产量进入可交付市场时，供应增加对白银形成压力。",
   down:"报道指向银供给减少。减量持续且未被回收或库存释放补足时，可交付供给趋紧。"}
 },
 {
  subject:/白银(?:工业|实物|投资)?需求|工业用银需求|\b(?:industrial |physical |investment )?silver demand\b/iu,
  up:bullish,down:bearish,ids:["industrial-components","aggregate-demand","balance-accounting","balance-price"],horizon:"数周至数月",
  reason:{up:"报道指向用银需求增加。若采购实际发生且供应跟不上，供需会趋紧。",
   down:"报道指向用银需求下降。若采购下降且供应未同步收缩，白银需求端承压。"}
 },
 {
  subject:/美国(?:十年期|\s*10\s*年期)?(?:实际利率|实际收益率)|\b(?:U\.?S\.? |Treasury |10[- ]year )?real yields?\b|\b(?:U\.?S\.? |10[- ]year )?TIPS yields?\b/iu,
  up:bearish,down:bullish,ids:["opportunity-cost","investment-response","investment-price"],horizon:"短线",
  reason:{up:"报道指出实际利率上升。较高的实际收益提高持有无息白银的机会成本。",
   down:"报道指出实际利率下降。较低的实际收益降低持有无息白银的机会成本。"}
 },
 {
  subject:/美元指数|\b(?:U\.?S\.? dollar index|DXY)\b/iu,
  up:bearish,down:bullish,ids:["currency-channel","buyer-fx","investment-price"],horizon:"短线",
  reason:{up:"报道指出美元指数走强。若买方相对美元的双边汇率也走弱，本币购银成本会上升。",
   down:"报道指出美元指数走弱。若买方相对美元的双边汇率也走强，本币购银成本会下降。"}
 }
];

function authorizedModels(theory){
 if(!theory?.edition||!Array.isArray(theory.models))return new Set();
 return new Set(theory.models.filter(model=>model.theory_evidence?.length&&
  !["UNKNOWN","DISPUTED","HYPOTHESIS","WITHDRAWN"].includes(model.active_evidence_status)).map(model=>model.id));
}

function existingBias(row,models,edition){
 const impact=row.impact;
 if(!impact?.fact_evidence?.length)return null;
 const ids=(row.knowledge?.relations??[]).map(rel=>rel.id).filter(id=>models.has(id));
 if(!ids.length)return null;
 const declared=impact.bias;
 const established=isDirectional(impact.direction);
 if(established&&isDirectional(declared?.direction)&&declared.direction!==impact.direction)return null;
 const direction=established?impact.direction:declared?.direction;
 if(!isDirectional(direction))return null;
 const reason=declared?.reason??impact.headline??impact.conclusion;
 if(typeof reason!=="string"||!reason.trim())return null;
 const horizon=declared?.horizon??impact.horizons?.[0]?.label??null;
 return {direction,reason,horizon,confidence:established?"HIGH":"MEDIUM",
  basis:established?"VERIFIED_MECHANISM":"CONDITIONAL_MECHANISM",knowledge_version:edition,mechanism_ids:ids};
}

function sectorOutlook(row,models,edition){
 if(row.source.id!=="silver-institute"||!/^https:\/\/silverinstitute\.org\/[a-z0-9-]+\/$/i.test(row.source.url??"")||
  !/\bsilver market\b/i.test(row.title)||!/\b(?:set for|forecasts?|projects?)\b/i.test(row.title)||
  /\b(?:narrows?|widens?|shrinks?|revises?|last year)\b/i.test(row.title))return null;
 const tight=/\bdeficit\b/i.test(row.title),loose=/\bsurplus\b/i.test(row.title);
 const mechanism_ids=["balance-accounting","balance-price"];
 if(tight===loose||!mechanism_ids.every(id=>models.has(id)))return null;
 return {direction:tight?bullish:bearish,confidence:"LOW",basis:"CONDITIONAL_MECHANISM",
  reason:tight?"白银协会预计出现供需缺口。若缺口兑现且可用库存未填补，白银获得供需支撑。":
   "白银协会预计供给超过需求。若过剩兑现且可供交割，白银面临供给压力。",
  horizon:"数月",knowledge_version:edition,mechanism_ids};
}

function reportedBias(row,models,edition){
 if(row.kind!=="SOURCE_LEAD"||row.source?.authority!=="PUBLISHER_METADATA"||
  !row.publication?.utc_timestamp||typeof row.title!=="string")return null;
 const outlook=sectorOutlook(row,models,edition);
 if(outlook)return outlook;
 if(nonFacts.test(row.title)||stable.test(row.title))return null;
 const observed=[];
 for(const driver of drivers){
  const term=driver.subject.exec(row.title);
  if(!term)continue;
  // A movement needs to be stated against the same economic variable.
  const after=row.title.slice(term.index+term[0].length).split(/[。！？;；,:，：]/u)[0];
  const before=row.title.slice(0,term.index).split(/[。！？;；,:，：]/u).at(-1);
  const verb=after.replace(comparisonPrefix,"").slice(0,35);
  const modifier=before.trim().split(/\s+/u).at(-1)??"";
  const atStart=pattern=>pattern.exec(verb)?.index===0;
  const up=atStart(growth)||/^(?:rising|higher|increased)$/iu.test(modifier);
  const down=atStart(contraction)||/^(?:falling|lower|decreased|reduced)$/iu.test(modifier);
  if(up===down)continue;
  observed.push({driver,flag:up?"up":"down",direction:up?driver.up:driver.down});
 }
 if(!observed.length||new Set(observed.map(row=>row.direction)).size!==1)return null;
 const {driver,flag,direction}=observed.find(({driver})=>driver.ids.every(id=>models.has(id)))??{};
 if(!driver)return null;
 return {direction,reason:driver.reason[flag],horizon:driver.horizon,confidence:"LOW",
  basis:"REPORTED_CHANGE",knowledge_version:edition,mechanism_ids:driver.ids};
}

function directionalBias(row,theory){
 const models=authorizedModels(theory);
 return existingBias(row,models,theory?.edition)??reportedBias(row,models,theory?.edition);
}

function directionalFeed(feed,theory){
 const models=authorizedModels(theory);
 const items=[];
 let pending=0;
 for(const row of feed.items){
  if(row.kind==="DATA_TOPIC")continue;
  const directional_bias=existingBias(row,models,theory?.edition)??reportedBias(row,models,theory?.edition);
  if(directional_bias)items.push({...row,directional_bias});
  else pending++;
 }
 const counts={...feed.counts,items:items.length,news:items.length,topic_updates:0,pending_direction:pending,
  source_leads:items.filter(row=>row.kind==="SOURCE_LEAD").length};
 return {...feed,items,counts};
}

module.exports={directionalBias,directionalFeed};
