"use strict";
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const {stripTypeScriptTypes}=require("node:module");
const test=require("node:test");
const assert=require("node:assert/strict");

const root=__dirname;
const read=file=>fs.readFileSync(path.join(root,file),"utf8");
const json=file=>JSON.parse(read(file));
const entry="entry/src/main/";
const action="com.infosearchplatform.silverreminder.OPEN_ALERT";
const sample="b50588a1-ca02-40bd-bf62-0e4d235641a1";

test("manifest restricts alert action to its private ability and includes home page assets",()=>{
 const {app}=json("AppScope/app.json5"),{module}=json(entry+"module.json5");
 const [main,click]=module.abilities;
 assert.equal(app.bundleName,"com.infosearchplatform.silverreminder");
 assert.equal(main.name,module.mainElement);
 assert.equal(main.exported,true);
 assert.ok(!main.skills.some(skill=>skill.actions.includes(action)));
 assert.equal(click.exported,false);
 assert.equal(click.launchType,"singleton");
 assert.deepEqual(click.skills,[{actions:[action]}]);
 assert.equal(module.requestPermissions,undefined);
 for(const ability of module.abilities)assert.ok(read(path.join(entry,ability.srcEntry)).includes("pages/Index"));
 assert.deepEqual(json(entry+"resources/base/profile/main_pages.json").src,["pages/Index"]);
 for(const media of ["AppScope/resources",entry+"resources"]){
  const png=fs.readFileSync(path.join(root,media,"base/media/app_icon.png"));
  assert.equal(png.subarray(1,4).toString(),"PNG");
  assert.equal(png.readUInt32BE(16),192);
 }
 const landing=read(entry+"ets/pages/Index.ets");
 assert.match(landing,/requestEnableNotification\(this\.context\(\)\)/);
 assert.match(landing,/\.enabled\(this\.notificationAllowed && !this\.busy\)/);
 assert.match(landing,/this\.subscription !== 'PUSH_ALLOWED' \|\| !this\.notificationAllowed/);
 assert.match(landing,/showAlertDialog\([\s\S]*?暂不开启[\s\S]*?允许推送/);
 assert.match(landing,/取消订阅/);
 assert.match(landing,/关闭手机推送/);
 assert.match(landing,/ShareOption\.LOCALDEVICE/);
 assert.doesNotMatch(landing,/console\.|hilog|\bfetch\b/);
});

test("phone subscription defaults to off and keeps consent and revocation distinct",async()=>{
 const source=stripTypeScriptTypes(read(entry+"ets/state/AlertState.ets").replace(/^import[^\n]*\n/gm,"").replace(/^export /gm,""));
 let stored;
 let flushes=0;
 const preferences={getPreferences:async()=>({
  get:async (_key,fallback)=>stored??fallback,
  put:async (_key,value)=>{stored=value;},
  flush:async ()=>{flushes++;}
 })};
 const api=vm.runInNewContext(source+"\n({readAlertSubscription,saveAlertSubscription})",{preferences});
 assert.equal(await api.readAlertSubscription({}),"NOT_SUBSCRIBED");
 stored="unknown_state";
 assert.equal(await api.readAlertSubscription({}),"NOT_SUBSCRIBED");
 for(const value of ["SUBSCRIBED","PUSH_ALLOWED","PUSH_REVOKE_PENDING","REVOKE_PENDING","NOT_SUBSCRIBED"]){
  await api.saveAlertSubscription({},value);
  assert.equal(await api.readAlertSubscription({}),value);
 }
 assert.equal(flushes,5);
});

test("notification click ignores malformed and wrong-action payloads and stores only the accepted receipt",async()=>{
 const file=entry+"ets/state/AlertState.ets";
 const source=stripTypeScriptTypes(read(file).replace(/^import[^\n]*\n/gm,"").replace(/^export /gm,""));
 const values=new Map(),ui=new Map();
 let flushes=0;
 const fakeStore={
  get:async (key,fallback)=>values.get(key)??fallback,
  put:async (key,value)=>values.set(key,value),
  flush:async ()=>{flushes++;}
 };
 const api=vm.runInNewContext(source+"\n({recordOpenedAlert,readOpenedAlert})",{
  preferences:{getPreferences:async()=>fakeStore},
  AppStorage:{setOrCreate:(key,value)=>ui.set(key,value)}
 });
 for(const want of [
  {action:"wrong",parameters:{notificationId:sample,kind:"LIVE"}},
  {action,parameters:{notificationId:"bad",kind:"LIVE"}},
  {action,parameters:{notificationId:sample,kind:"unknown"}},
  {action}
 ])await api.recordOpenedAlert({},want);
 assert.equal(flushes,0);
 assert.equal(await api.readOpenedAlert({}),"");
 await api.recordOpenedAlert({},{action,parameters:{notificationId:sample,kind:"TEST",body:"leave local"}});
 assert.equal(flushes,1);
 const result=await api.readOpenedAlert({});
 assert.equal(result,ui.get("silverLastOpened"));
 const [id,kind,at]=result.split("|");
 assert.equal(id,sample);
 assert.equal(kind,"TEST");
 assert.ok(Number.isFinite(Date.parse(at)));
 assert.ok(!result.includes("leave local"));
});
