"use strict";

const origins={
 shfe:["EXCHANGE","shfe.com.cn"],shfe_notice:["EXCHANGE","shfe.com.cn"],
 "cn-nbs-statistics":["STATISTICS","stats.gov.cn"],
 "gov-policy":["AUTHORITY","gov.cn"],"gd-policy":["AUTHORITY","gd.gov.cn"],
 "cn-miit-policy":["AUTHORITY","miit.gov.cn"],"cn-ndrc-policy":["AUTHORITY","ndrc.gov.cn"],
 "cn-mofcom-policy":["AUTHORITY","mofcom.gov.cn"],"cn-gacc-trade":["AUTHORITY","customs.gov.cn"],
 cninfo:["ISSUER","cninfo.com.cn"],"cn-cninfo-issuer":["ISSUER","cninfo.com.cn"],
 sse:["ISSUER","sse.com.cn"],"cn-sse-disclosure":["ISSUER","sse.com.cn"]
};
const marketRule=/保证金|涨跌停板|交易限额|持仓限额|交易手续费|交割规则|交割仓库|交割品牌|交割品级|交割品注册|标准仓单|风险控制|风险管理|交易时间|合约修订|合约规则/;
const silver=/白银|沪银|银锭|银矿|矿产银|产银|副产银|再生银|银精矿|(?:^|[^a-z0-9])AG(?:\d{4})?(?=$|[^a-z0-9])/i;
const pv=/光伏|太阳能电池|TOPCon|异质结|钙钛矿|背接触|HJT/i;
const pvTechnology=/单位银耗|单瓦银耗|每瓦银耗|银浆(?:用量|消耗|减量|降低)|(?:降低|减少)(?:单位|单瓦)?银(?:耗|浆用量)|无银金属化|低银(?:浆|化)|无银浆|铜电镀|电镀铜|银包铜|铜浆|无银(?:接触|栅线)|少银(?:栅线|金属化)|节银/;
const pvOutput=/(?:光伏电池|太阳能电池|光伏组件|光伏产品|电池片|电池组件)[^。；\n]{0,36}(?:产量|实际产出|排产)|(?:产量|实际产出|合计生产)[^。；\n]{0,16}(?:光伏电池|太阳能电池|光伏组件|电池片)/;
const pvInstalled=/(?:光伏|太阳能发电)[^。；\n]{0,28}(?:新增装机|新增并网容量|实际并网|累计装机)|(?:新增装机|新增并网容量|实际并网)[^。；\n]{0,24}(?:光伏|太阳能发电)/;
const pvOperations=/光伏(?:业务板块|电池|组件|产品|工厂|制造|产线|项目生产)|太阳能电池(?:产业|产线|工厂|制造)/;
const productionUnits=/子公司|生产线|产线|工厂|生产基地|生产(?:线|单元|单位|车间)/;
const actualStop=/仍[处于]{1,2}停产|停产状态|因[^。；，]{1,22}而?停产|[日起](?:后)?停产|已经?停产|已正式停产/;
const number=/\d[\d,.，．]*\s*(?:个?百分点|%|片|块|万吨|千克|公斤|吨|千瓦|万千瓦|兆瓦|吉瓦|GW|MW|kg|mg)/i;
const mineAction=/复产|恢复生产|停产|暂停生产|停工|减产|扩产|产量|投产|采矿许可|采矿许可证|恢复采选|回收|产能/;
const policyAction=/出口管制|出口许可|出口配额|进出口关税|贸易限制|进口许可|进口关税|出口退税|储备采购|国家储备|产业目录|矿产资源规划|采矿许可|排放限值|生产许可|出台|发布实施/;
const explorationRenewal=/探矿权(?:的)?延续(?:登记|手续)|完成[^。；]{0,120}探矿权[^。；]{0,45}延续(?:登记|工作)/;
const negative=/不涉及|并未|尚未发生|未发生|没有(?:发生|实施|停产|投产|改变|变化)|未停产|无停产|不含白银|无白银业务|未涉及白银/;
const weak=/澄清|市场传闻|网传|投资者(?:关系|问答|调研)|股价异常波动|风险提示(?:公告)?|机构观点|操盘|操作建议|市场行情|涨停(?:板|股)|预测股价|股票评级/;
const reprint=/^(?:转发|转载|转引|国际财经)|据(?:外媒|路透|彭博|财联社|新华社|证券时报)(?:报[道导]|消息)|来源[：:]\s*(?:外媒|路透|彭博|财联社|证券时报)/;
const invalidStates=new Set(["BLOCKED","DENIED","REVOKED","RESTRICTED","WITHDRAWN","INVALIDATED","NEEDS_REVERIFICATION"]);

function approvedOrigin(sourceId,url){
 if(!Object.hasOwn(origins,sourceId??"")||typeof url!=="string")return null;
 const [kind,domain]=origins[sourceId];
 try{
  const parsed=new URL(url);
  const host=parsed.hostname;
  const issuerMirror=["sse","cn-sse-disclosure"].includes(sourceId)&&host==="static.cninfo.com.cn"&&
   /^\/finalpage\/\d{4}-\d\d-\d\d\/\d+\.pdf$/i.test(parsed.pathname);
  if(parsed.protocol!=="https:"||parsed.username||parsed.password||parsed.port||!issuerMirror&&host!==domain&&!host.endsWith("."+domain))return null;
  return kind;
 }catch{return null;}
}

function clean(value,length){
 return typeof value==="string"?value.normalize("NFKC").trim().slice(0,length):"";
}

function stage(sentence,{defaultStage="ANNOUNCED"}={}){
 if(/征求意见|意见征询|征求公众/.test(sentence))return "CONSULTATION";
 if(/尚未|未(?:获批|批准|投产|实施|正式量产)|待(?:审批|批准|审核|验收|定稿|量产|实施)|试运行|中试|测试阶段|研发阶段|实验室/.test(sentence))return "UNDER_REVIEW";
 if(/拟(?:修订|调整|新增|启动|建设|扩产|投产|实施|开发|将)|计划|意向|预计|有望|草案/.test(sentence))return "PROPOSED";
 if(/已施行|已经生效|现已实施|已正式实施/.test(sentence))return "EFFECTIVE";
 if(/废止|撤销/.test(sentence))return "REPEALED";
 if(/调整|修订|修改/.test(sentence)&&defaultStage==="ISSUED")return "AMENDED";
 if(/已(?:经)?(?:全线|全面)?(?:投产|复产|恢复生产|量产|并网)|实际产量|实际完成|同比(?:增长|下降)|完成投产/.test(sentence))return "REPORTED";
 return defaultStage;
}

const analyses={
 exchange:{sector:"policy",objects:"白银期货交易或交割规则",node_ids:["futures-liquidity"],reference_terms:["期货流动性与冲击成本"],
  reason:"白银期货合约被列入交易、风控或交割规定。",why:"规定会改变适用合约的交易成本或可交割条件，实际流动性需观察。",
  conditions:["按公告核对适用合约、生效日期以及修订前后的规则。"],counterfactors:["成交、持仓及可用库存变化可能减弱或抵消规则影响。"],mechanism_ids:[]},
 inventory:{sector:"inventory",objects:"白银库存或仓单发布",node_ids:["regional-availability"],reference_terms:["区域现货可得性"],
  reason:"官方披露对白银仓单或库存提供可定位的观察。",why:"仓单与库存可提供交割侧线索，实际区域可用量取决于范围及锁定状态。",
  conditions:["同仓库、同品级、同统计日核对数值及注册状态。"],counterfactors:["仓单注册变化可能与套保和库存转移有关。"],mechanism_ids:[]},
 material:{sector:"demand",objects:"光伏电池金属化工艺",node_ids:["pv-technology"],reference_terms:["光伏节银技术及采用阶段"],
  reason:"原件报告了与光伏电池金属化投入有关的工艺或材料。",why:"材料和工艺可能改变每瓦用银量，经商业采用后才能进入工业用银核算。",
  conditions:["核实实际电池量产采用率、同工艺口径的每瓦用银量、良率和性能。"],counterfactors:["产量增长或工艺组合变化可能抵消单位银耗下降。"],mechanism_ids:["pv-adoption","pv-product"]},
 output:{sector:"demand",objects:"光伏产品生产规模",node_ids:["pv-output"],reference_terms:["光伏产品产量"],
  reason:"原件给出可定位的光伏实际产量记录或变化。",why:"同口径光伏电池制造量与每瓦银耗共同决定光伏用银；组件与电池统计口径必须区分。",
  conditions:["只使用实际发生金属化的电池产量，核对技术组合和每瓦银耗。"],counterfactors:["单位用银下降、替代和出口库存可抵消规模变化。"],mechanism_ids:["pv-product","industrial-components"]},
 disruption:{sector:"demand",objects:"光伏生产单元停产状态",node_ids:["pv-output"],reference_terms:["光伏产品产量"],
  reason:"发行人披露其光伏生产单元停产。",why:"实际生产减少可以通过电池金属化投入影响该主体用银，影响范围取决于原工艺和订单去向。",
  conditions:["核对停产单位是否生产发生金属化用银的电池、实际产量及同工艺每瓦用银量。"],
  counterfactors:["订单转至同类厂商、消化既有库存或使用低银工艺，均可抵消市场总量影响。"],mechanism_ids:["pv-product","industrial-components"]},
 "pv-input-disruption":{sector:"demand",objects:"光伏玻璃生产线关停决定",node_ids:["pv-economics"],reference_terms:["光伏组件及系统经济性"],
  reason:"原件披露发行人已决定关停相关光伏玻璃生产线。",
  why:"光伏玻璃供应若形成瓶颈，可能影响组件成本和交付，之后才有可能改变电池排产与金属化用银。原件没有下游产量或银耗变化证据。",
  conditions:["核对关停执行、同规格玻璃供应、组件交付和实际电池排产，并验证同口径用银。"],
  counterfactors:["同业替代供货、既有库存或其他产线有余量时，玻璃关停未必传导到组件或电池生产。"],mechanism_ids:[]},
 installed:{sector:"demand",objects:"光伏实际装机（或并网）规模",node_ids:["pv-installations"],reference_terms:["光伏实际装机"],
  reason:"原件给出光伏实际装机或并网变化。",why:"装机对用银的关联须经制造排产与原料采购，装机数据本身只记录已经安装的项目。",
  conditions:["核对装机对应批次的电池制造时间、产地与库存消化。"],counterfactors:["既有库存和进口组件可能满足装机，制造端暂无同期新增银耗。"],mechanism_ids:["pv-scale-production","pv-product"]},
 production:{sector:"supply",objects:"矿产银、伴生银或再生银供给",node_ids:["mine-output","N22"],reference_terms:["单矿白银实测产量"],
  reason:"银供给与经营动作在原件同一条证据中得到明确关联。",why:"运营和产量变化可能影响矿产银供应，同单位和同口径报告的变化才进入总供给核算。",
  conditions:["核对实际产量、商业化时间、品位和回收率。项目产能须与实际产量分开。"],counterfactors:["替代矿源、再生银和库存释放可能抵消当前供给变动。"],mechanism_ids:["mine-aggregation","mine-total"]},
 recycle:{sector:"supply",objects:"再生银供给",node_ids:["recycling"],reference_terms:["再生银供给"],
  reason:"原件将已报告的回收或处理动作与银明确关联。",why:"银的实际回收量可进入再生供给核算，处理吨数或名义产能的范围需要核对。",
  conditions:["核对回收材料、银含量、处理量和实际回收率。"],counterfactors:["原料获取、工艺限额或其他再生供应变动可抵消新增量。"],mechanism_ids:["scrap-supply","mine-total"]},
 exploration:{sector:"policy",objects:"银矿勘查权延续登记",node_ids:["mine-regulation"],reference_terms:["矿业监管、税费与许可"],
  reason:"发行人披露原有银矿探矿权的延续登记已经完成。",why:"勘查许可影响银矿资源调查的延续性，实际供应须经过资源核实、采矿审批及后续开发。",
  conditions:["在独立的可定位文件中核对资源核实、采矿权、建设及实际投产。"],
  counterfactors:["勘查结果、品位、技术经济性和后续审批可令项目延期或无法开发。"],mechanism_ids:["regulation-investment"]},
 official:{sector:"policy",objects:"白银产业或贸易规则",node_ids:["trade-restrictions"],reference_terms:["进出口限制与地缘风险"],
  reason:"官方原件将白银列为规则适用对象。",why:"许可、关税和贸易限制需要通过实际执行与跨境交付核对区域供给。",
  conditions:["核对实施时间、适用产品或税号、豁免及已经执行的交付记录。"],counterfactors:["已有许可、库存和替代供应可能改变实际结果。"],mechanism_ids:["policy-cost"]}
};

function reject(reason_code){return {relevant:false,reason_code};}

function silverExploration(text){
 const projectField=/勘查(?:项目名称|区块名称)\s*[:：]?\s*/g;
 const terms=/统一社会信用代码|探矿权人地址|勘查矿种|项目面积|勘查面积|面积|有效期限|有效期|地理位置|勘查阶段|证号/;
 const fields=[...text.matchAll(projectField)];
 for(const [i,found] of fields.entries()){
  const start=found.index+found[0].length;
  const next=fields[i+1]?.index??text.length;
  const slice=text.slice(start,Math.min(start+360,next));
  const project=slice.split(terms)[0].replace(/[\s|]+$/g,"").replace(/\s+/g,"");
  if(!/^[\p{Script=Han}\d·-]{4,76}银(?:多金属)?矿(?:普查|详查|勘探|勘查)?$/u.test(project))continue;
  const field=/勘查矿种\s*[:：|]?\s*/.exec(slice);
  const mineral=field?slice.slice(field.index+field[0].length).split(terms)[0].split(/[\r\n|。；，]/)[0].trim():null;
  if(mineral!=="银矿")continue;
  const prefix=text.slice(0,found.index).replace(/\s+/g,"");
  const narrative=prefix.split(/[。；]/).find(sentence=>sentence.includes(project)&&sentence.includes("完成")&&
   sentence.includes("探矿权")&&sentence.includes("延续")&&!/拟完成|计划完成|预计完成|尚未完成|未完成/.test(sentence));
  if(!narrative)continue;
  const holder=/(?:控股|全资)?子公司([\p{Script=Han}]{4,42}?(?:有限责任公司|股份有限公司|有限公司))/u.exec(narrative)?.[1]??null;
  return {project,holder};
 }
 return null;
}

function match(kind,text,{allowInputWatch}){
 if(negative.test(text))return null;
 if(kind==="ISSUER"&&pvOperations.test(text)&&productionUnits.test(text)&&actualStop.test(text)&&
   !/拟停产|预计停产|计划停产|尚未停产/.test(text))
  return ["disruption","OPERATIONAL_DISRUPTION","披露光伏生产单元停产","SUSPENDED"];
 if(weak.test(text))return null;
 if(allowInputWatch&&kind==="ISSUER"&&/光伏玻璃/.test(text)&&/生产线|产线/.test(text)&&
    /(?:决定|确认)(?:已)?关停/.test(text)&&!/拟关停|预计关停|可能关停|讨论关停|考虑关停|尚未关停/.test(text)){
  return ["pv-input-disruption","OPERATIONAL_DISRUPTION","披露光伏玻璃产线关停决定","ANNOUNCED"];
 }
 const silverMention=silver.test(text);
 if(kind==="EXCHANGE"&&silverMention){
  if(marketRule.test(text))return ["exchange","POLICY_CHANGE","发布白银合约规定","ISSUED"];
  if(/库存周报|库存日报|仓单日报|库存报告|仓单汇总|库存(?:数据|报告|变化)|白银仓单/.test(text))
   return ["inventory","INVENTORY_RELEASE","披露白银库存或仓单","ANNOUNCED"];
 }
 if(["AUTHORITY","ISSUER","STATISTICS"].includes(kind)){
  if(pv.test(text)&&pvTechnology.test(text))
   return ["material","INDUSTRIAL_TECHNOLOGY_PROPOSAL","披露光伏金属化方案","ANNOUNCED"];
  if(pvOutput.test(text)&&number.test(text)&&!/产能|计划|预计|在建|年产|争取|目标|规划/.test(text))
   return ["output","INDUSTRIAL_OUTPUT_RELEASE","公布光伏实际产量","REPORTED"];
  if(pvInstalled.test(text)&&number.test(text)&&!/计划|预计|争取|目标|规划/.test(text))
   return ["installed","INDUSTRIAL_OUTPUT_RELEASE","公布光伏实际装机","REPORTED"];
 }
 if(kind==="AUTHORITY"&&silverMention&&policyAction.test(text)){
  if(!/出口|进口|关税|边境|贸易/.test(text))return null;
  return ["official",/出口管制|出口配额/.test(text)?"EXPORT_RESTRICTION":"POLICY_CHANGE","公布白银贸易规定","ISSUED"];
 }
 if(["AUTHORITY","ISSUER","STATISTICS"].includes(kind)&&silverMention&&mineAction.test(text)&&
    /矿山|矿业|矿产银|副产银|银矿|采选|冶炼|再生银|废银|废料/.test(text)){
  const recycling=/再生银|废银/.test(text)&&/回收|冶炼|产量|产能/.test(text);
  const operating=/停产|暂停生产|停工/.test(text)?"OPERATIONAL_DISRUPTION":/复产|恢复生产|恢复采选/.test(text)?"OPERATIONAL_RECOVERY":
   /投产|扩产|产能/.test(text)?"MINE_EXPANSION":"MINE_PRODUCTION_RELEASE";
  return [recycling?"recycle":"production",operating,"披露银供给相关经营动作","ANNOUNCED"];
 }
 return null;
}

// An issuer's exact same-period ratio is an attributed observation; do not
// infer market scale from capacity, output at a single site, or company shares.
function scopedMineChange(text){
 if(/拟|计划|预计|假设|预测|可能|尚未|占比约|不涉及|尚不确定/u.test(text))return null;
 const match=/(?:本次|此次)(?:停产|减产|复产|恢复生产)(?:已造成|已导致|已使)(全国|全球)同期矿产银(?:实际)?产量(下降|减少|上升|增加)\s*(\d{1,2}(?:\.\d{1,3})?)\s*%/u.exec(text);
 if(!match)return null;
 const percent=Number(match[3]);
 return percent>0?{scope:match[1]==="全国"?"NATIONAL":"GLOBAL",
  direction:/下降|减少/.test(match[2])?"DECREASE":"INCREASE",percent}:null;
}

function classifyDomestic(record,{originalOnly=false,allowInputWatch=false}={}){
 if(!record||typeof record!=="object")return reject("INVALID_RECORD");
 if(invalidStates.has(record.permission_status)||record.permitted===false)return reject("SOURCE_USE_DENIED");
 if(record.reprint===true||record.is_reprint===true)return reject("SOURCE_ORIGINAL_REQUIRED");
 const title=clean(record.title,500),url=record.source_url??record.url,kind=approvedOrigin(record.source_id,url);
 if(!kind||!title)return reject("SOURCE_ORIGINAL_REQUIRED");
 if(reprint.test(title))return reject("SOURCE_ORIGINAL_REQUIRED");
 const locator=clean(record.locator??record.evidence_locator,1400);
 if(!locator)return reject("MISSING_EVIDENCE_LOCATOR");
 const evidence=record.original_evidence;
 const bodyLocator=clean(evidence?.locator,1400);
 const original=bodyLocator?clean(evidence?.text,4500):"";
 if(kind==="ISSUER"&&explorationRenewal.test(title)){
  const identity=silverExploration(original);
  if(!identity)return reject("NO_BOUND_SILVER_EXPLORATION_PERMIT");
  return {relevant:true,reason_code:"DIRECT",category:"exploration",source_id:record.source_id,source_url:url,
   evidence_locator:bodyLocator,evidence_scope:"SOURCE_PASSAGE",source_location:"CN",
   event_location:clean(record.event_location,160)||"UNKNOWN",impact_market:"SILVER",commodity:"白银",
   subject:identity.holder??(clean(record.subject??record.publisher??record.source_name,180)||"UNKNOWN"),
   action:"披露完成银矿探矿权延续登记",object:identity.project,event_type:"MINING_PERMITS",stage:"COMPLETED",
   operating_stage:"PROSPECTING",occurrence_date:null,sector:analyses.exploration.sector,
   reference_terms:[...analyses.exploration.reference_terms],node_ids:[...analyses.exploration.node_ids],
   analysis_status:"CONDITIONAL",technical_direction:"UNKNOWN",direct_silver_mention:true};
 }
 const passages=original.replace(/([^。；\n])\r?\n(?=[^。；\n])/g,"$1").split(/[。；\r\n]+/).slice(0,45);
 const contexts=[...(originalOnly?[]:[{text:title,locator,scope:"SOURCE_TITLE"}]),...passages
  .filter(text=>text.length>0&&!reprint.test(text)).map(text=>({text,locator:bodyLocator,scope:"SOURCE_PASSAGE"}))];
 // Negated mentions and unrelated items are never rescued by document-wide keyword overlap.
 for(const context of contexts){
  const hit=match(kind,context.text,{allowInputWatch});
  if(!hit)continue;
  const [category,event_type,action,defaultStage]=hit,definition=analyses[category];
  const reportedScale=kind==="ISSUER"&&context.scope==="SOURCE_PASSAGE"&&category==="production"?
   scopedMineChange(context.text):null;
  const type=reportedScale?"IMPLEMENTED":category==="pv-input-disruption"||defaultStage==="SUSPENDED"?defaultStage:stage(context.text,{defaultStage});
  const relevant=category==="exchange"||category==="inventory"||category==="official"||category==="production"||category==="recycle"?"DIRECT":"CONDITIONAL_INDIRECT";
  const occurrence=category==="disruption"?/自\s*(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日\s*起/.exec(context.text):null;
  const possibleDay=occurrence&&`${occurrence[1]}-${occurrence[2].padStart(2,"0")}-${occurrence[3].padStart(2,"0")}`;
  const knownDay=possibleDay&&Number.isFinite(Date.parse(possibleDay))&&new Date(possibleDay).toISOString().startsWith(possibleDay)?possibleDay:null;
  return {relevant:true,reason_code:relevant,category,source_id:record.source_id,source_url:url,
   evidence_locator:context.locator,evidence_scope:context.scope,source_location:"CN",
   event_location:clean(record.event_location,160)||(["EXCHANGE","STATISTICS"].includes(kind)?"CN":"UNKNOWN"),
   impact_market:"SILVER",commodity:relevant==="DIRECT"?"白银":"UNKNOWN",
   subject:clean(record.subject??record.publisher??record.source_name,180)||"UNKNOWN",
   action,object:definition.objects,event_type,stage:type,sector:definition.sector,occurrence_date:knownDay,
   reference_terms:[...definition.reference_terms],node_ids:[...definition.node_ids],
   analysis_status:"CONDITIONAL",technical_direction:"UNKNOWN",direct_silver_mention:silver.test(context.text),
   ...(reportedScale?{reported_market_scale:reportedScale}:{})};
 }
 return reject(negative.test(title)?"NEGATED_CHANGE":weak.test(title)?"NON_PRIMARY_EVENT":"NO_SUPPORTED_SILVER_VARIABLE");
}

function domesticImpact(event,classification){
 if(!classification?.relevant||!Object.hasOwn(analyses,classification.category??""))return null;
 const evidence=(event?.evidence??[]).filter(ref=>ref.evidence_version_id&&ref.locator===classification.evidence_locator&&
   (ref.source_url??ref.url)===classification.source_url&&ref.permitted!==false&&
   ![ref.state,ref.verification_status,ref.permission_status].some(s=>invalidStates.has(s)));
 if(!evidence.length||event.source_id!==classification.source_id||!approvedOrigin(event.source_id,classification.source_url))return null;
 if([event.state,event.permission_status,event.evidence_state].some(s=>invalidStates.has(s)))return null;
 const {reason,why,sector,conditions,counterfactors,mechanism_ids}=analyses[classification.category];
 const confirmed=["IMPLEMENTED","EFFECTIVE","COMPLETED","REPORTED","SUSPENDED"].includes(event.stage);
 const bias=classification.category==="disruption"&&confirmed?{direction:"POTENTIALLY_BEARISH",horizon:"产业需求",
  reason:"光伏生产单元停产，相关电池排产若减少，会压低用银需求。"}:
  classification.category==="exploration"?{direction:"NEUTRAL",horizon:"当前",
   reason:"续期的是勘查权，商业产量尚未增加。"}:
  classification.category==="pv-input-disruption"?{direction:"INSUFFICIENT_EVIDENCE",horizon:"短线",
   reason:"本次关停的是玻璃产线，向电池排产和用银的影响仍需核对。"}:
  classification.reported_market_scale&&confirmed?{direction:classification.reported_market_scale.direction==="DECREASE"?
   "POTENTIALLY_BULLISH":"POTENTIALLY_BEARISH",horizon:"供给渠道",
   reason:classification.reported_market_scale.direction==="DECREASE"?"原件报告矿产银产量减少，边际供给收紧。":"原件报告矿产银产量增加，边际供给扩大。"}:null;
 const headline=reason;
 const dimensionLabels={supply:"供给端",demand:"需求端",inventory:"库存与资金",macro:"宏观金融",cross:"关联市场与替代",policy:"政策与地缘政治",price:"市场影响",follow_up:"待核事项"};
 const dimensions=Object.entries(dimensionLabels).map(([id,label])=>({id,label,direction:"UNKNOWN",
  summary:id===sector?why:id==="price"?headline:id==="follow_up"?conditions[0]:"暂无可定位的变量变化证据。",
  evidence:id===sector||id==="price"?evidence:[]}));
 return {direction:"INSUFFICIENT_EVIDENCE",direction_label:"待核传导",bias,headline,conclusion:headline,why_it_matters:why,
  assessment_scope:"CONDITIONAL_MARKET_FORMATION",observed_scope:[classification.object],
  event_id:event.event_id,event_version_id:event.event_version_id,analysis_status:classification.analysis_status,
  conditions:[...conditions],counterfactors:[...counterfactors],watch:[...conditions],monitor:[...conditions],
  horizons:[{code:"UNKNOWN",label:"尚未确定",reason:"等待执行、产量或成交与库存等后续证据。"}],
  magnitude:{level:"UNKNOWN",reason:"尚无同口径市场规模和实际传导证据。",observations:[]},
  dimensions,paths:[],mechanism_ids:[...mechanism_ids],fact_evidence:evidence,mechanism_evidence:[],counter_evidence:[]};
}

function fromSourceMetadata(meta,source){
 const category=meta?.domestic_category;
 if(!Object.hasOwn(analyses,category??"")||!approvedOrigin(source.source_id,source.original_url))return null;
 const basis=analyses[category];
 const reportedScale=meta.domestic_market_scale;
 const verifiedScale=category==="production"&&meta.domestic_relevance==="DIRECT"&&meta.domestic_stage==="IMPLEMENTED"&&
  ["NATIONAL","GLOBAL"].includes(reportedScale?.scope)&&["DECREASE","INCREASE"].includes(reportedScale?.direction)&&
  Number.isFinite(reportedScale?.percent)&&reportedScale.percent>0&&reportedScale.percent<100;
 return {relevant:true,category,reason_code:meta.domestic_relevance,source_id:source.source_id,source_url:source.original_url,
  evidence_locator:source.locator,evidence_scope:"SOURCE_PASSAGE",source_location:"CN",event_location:meta.domestic_event_location??"UNKNOWN",
  impact_market:"SILVER",commodity:meta.domestic_relevance==="DIRECT"?"白银":"UNKNOWN",subject:meta.domestic_subject,
  action:meta.domestic_action,object:basis.objects,event_type:meta.domestic_event_type,stage:meta.domestic_stage,
  occurrence_date:meta.domestic_occurrence_date??null,operating_stage:meta.domestic_operating_stage??null,
  reference_terms:[...basis.reference_terms],node_ids:[...basis.node_ids],sector:basis.sector,analysis_status:"CONDITIONAL",
  ...(verifiedScale?{reported_market_scale:reportedScale}:{})};
}

module.exports={classifyDomestic,domesticImpact,fromSourceMetadata};
