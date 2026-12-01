import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import vm from 'node:vm';

const clientSource=readFileSync('app/supabase-client.js','utf8')
 .replace(/^import .*;\n/gm,'').replace(/^export /gm,'');

function clientHarness(replies,{signedIn=true}={}){
 const calls=[];
 let refreshes=0;
 const currentToken='synthetic-current-session';
 const refreshedToken='synthetic-refreshed-session';
 const sdk={
  auth:{
   getSession:async()=>({data:{session:signedIn?{access_token:currentToken,expires_at:Math.floor(Date.now()/1000)+3600}:null},error:null}),
   refreshSession:async()=>{refreshes++;return {data:{session:{access_token:refreshedToken}},error:null};}
  },
  functions:{invoke:async(name,options)=>{calls.push({name,options});return replies.shift();}}
 };
 const context={createClient:()=>sdk,createOptionalDiagnostics:()=>()=>{},initializeEntryFeedback:()=>{},
  observeEstimateRequest:run=>run(),Response,performance:{now:()=>0},console};
 vm.runInNewContext(`${clientSource}\nglobalThis.invokeForTest=invokeAuthenticated;`,context);
 return {invoke:context.invokeForTest,calls,refreshes:()=>refreshes};
}

function rejected(status,payload){
 const context=Response.json(payload,{status});
 return {data:null,error:Object.assign(new Error('Edge Function returned a non-2xx status code'),{name:'FunctionsHttpError',context})};
}

for(const [status,code,message] of [
 [422,'BYOK_REQUIRED','Connect the selected personal API key.'],
 [429,'AI_REQUEST_IN_PROGRESS','Another estimate is already running.'],
 [503,'BETA_PROVIDER_UNAVAILABLE','The selected sponsor provider is not configured.']
]){
 const response=rejected(status,{error:message,code});
 const harness=clientHarness([response]);
 const result=await harness.invoke('estimate-entry',{body:{entryId:'synthetic-entry'}});
 assert.equal(result.error.message,message);
 assert.equal(result.error.status,status);
 assert.equal(result.error.code,code);
 assert.equal(result.error.name,'FunctionsHttpError');
 assert.equal(result.error.context,response.error.context);
 assert.deepEqual(await result.error.context.clone().json(),{error:message,code});
 assert.deepEqual(result.data,{error:message,code});
 assert.equal(harness.calls.length,1);
}

{
 const first=rejected(401,{error:'Expired token.'});
 const second=rejected(422,{error:'Choose the selected connection.',code:'AI_CONNECTION_REQUIRED'});
 const harness=clientHarness([first,second]);
 const result=await harness.invoke('estimate-entry',{body:{entryId:'synthetic-entry'}});
 assert.equal(harness.refreshes(),1);
 assert.equal(harness.calls.length,2);
 assert.equal(harness.calls[1].options.headers.Authorization,'Bearer synthetic-refreshed-session');
 assert.equal(result.error.status,422);
 assert.equal(result.error.code,'AI_CONNECTION_REQUIRED');
 assert.equal(result.error.context,second.error.context);
}
{
 const harness=clientHarness([],{signedIn:false});
 const result=await harness.invoke('estimate-entry',{body:{entryId:'synthetic-entry'}});
 assert.equal(result.error.status,401);
 assert.equal(result.error.code,'AUTH_REQUIRED');
 assert.equal(harness.calls.length,0);
}
{
 const failure={data:null,error:Object.assign(new Error('Transport failed'),{context:new Response('Unavailable',{status:503})})};
 const harness=clientHarness([failure]);
 const result=await harness.invoke('estimate-entry',{body:{entryId:'synthetic-entry'}});
 assert.equal(result,failure);
 assert.equal(result.error.context.status,503);
}

const connectionSource=readFileSync('app/beta-connection.js','utf8').replace(/^export /gm,'');
const values=new Map();
const connectionContext={localStorage:{getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)}};
vm.runInNewContext(`${connectionSource}\nglobalThis.connectionForTest={betaSource,saveBetaSource,betaFunding};`,connectionContext);
const {betaSource,saveBetaSource,betaFunding}=connectionContext.connectionForTest;
const owner='synthetic-user';
const required=()=>assert.throws(()=>betaFunding(owner),error=>error.status===422&&error.code==='AI_CONNECTION_REQUIRED'&&/Choose your beta AI connection/.test(error.message));
required();
saveBetaSource(owner,'sponsor_anthropic');
assert.equal(betaFunding(owner).provider,'anthropic');
assert.equal(betaFunding(owner).storage,'beta_sponsor');
saveBetaSource(owner,'sponsor_gemini');
assert.equal(betaFunding(owner).provider,'gemini');
saveBetaSource(owner,'hosted_openai');
assert.equal(betaFunding(owner).provider,'openai');
assert.equal(betaFunding(owner).storage,'beta_hosted');
saveBetaSource(owner,'personal');
assert.equal(betaFunding(owner),null);
saveBetaSource(owner,'');
assert.equal(betaSource(owner),null);
required();
assert.throws(()=>saveBetaSource(owner,'unapproved-provider'),error=>error.code==='AI_CONNECTION_REQUIRED');
assert.equal(betaSource(owner),null);
connectionContext.localStorage.setItem=()=>{throw new Error('Storage blocked');};
assert.throws(()=>saveBetaSource(owner,'sponsor_anthropic'),error=>error.status===503&&error.code==='AI_CONNECTION_STORAGE_UNAVAILABLE');
required();

console.log('AI connection recovery: actionable response status/code/context preserved, token refresh retained, missing sessions blocked, explicit beta sources, cleared choices, and storage failures passed.');

for(const script of ['scripts/build-netlify.mjs','scripts/build-private-beta.mjs']){
 const build=spawnSync(process.execPath,[script],{encoding:'utf8'});
 assert.equal(build.status,0,build.stdout+build.stderr);
}
const builtApp=readFileSync('dist-beta/app/app.js','utf8');
const helperStart=builtApp.indexOf('async function prepareMemberAiConnection() {');
const helperEnd=builtApp.indexOf('const invokeMealEstimate =',helperStart);
assert.ok(helperStart>=0&&helperEnd>helperStart);
const explicitChoices=new Map();
const invocations=[];
const readinessRequests=[];
let readinessResult={data:{ok:true,providers:{openai:true,anthropic:true,gemini:true}},error:null};
let readinessError=null;
let credentials={provider:'anthropic',model:'synthetic-model',key:'synthetic-personal-api-key'};
let vaultReads=0;
const betaContext={
 state:{membershipPlan:'core'},user:{id:owner},
 localStorage:{getItem:key=>explicitChoices.get(key)||null,setItem:(key,value)=>explicitChoices.set(key,value),removeItem:key=>explicitChoices.delete(key)},
 byokVault:{read:async()=>{vaultReads++;return credentials;}},
 invokeAuthenticated:async(name,options)=>{
  if(name==='beta-access'){
   readinessRequests.push({name,options});
   if(readinessError)throw readinessError;
   return readinessResult;
  }
  invocations.push({name,options});return {data:{ok:true},error:null};
 }
};
vm.runInNewContext(`${connectionSource}\n${builtApp.slice(helperStart,helperEnd)}\nglobalThis.memberForTest={prepareMemberAiConnection,invokeMemberAi,saveBetaSource};`,betaContext);
const member=betaContext.memberForTest;
const request=()=>member.invokeMemberAi('estimate-entry',{body:{entryId:'synthetic-entry'}});
let result=await request();
assert.equal(result.error.code,'AI_CONNECTION_REQUIRED');
assert.equal(result.error.status,422);
assert.equal(invocations.length,0);
assert.equal(vaultReads,0);
assert.equal(readinessRequests.length,0,'An absent choice must not make a readiness request.');
for(const [source,provider] of [['sponsor_anthropic','anthropic'],['sponsor_gemini','gemini'],['hosted_openai','openai']]){
 const before=invocations.length;
 const beforeReadiness=readinessRequests.length;
 member.saveBetaSource(owner,source);
 assert.equal(invocations.length,before,'Choosing a provider must not send a request.');
 assert.equal(readinessRequests.length,beforeReadiness);
 result=await request();
 assert.equal(result.error,null);
 assert.equal(invocations.at(-1).options.body.byok.provider,provider);
 assert.equal(vaultReads,0);
 assert.equal(readinessRequests.length,beforeReadiness+1);
 assert.equal(readinessRequests.at(-1).options.body.action,'status');
}

// Known-unconfigured providers and unverifiable status fail before any estimate.
for(const [source,provider,label] of [['sponsor_anthropic','anthropic','Claude'],['sponsor_gemini','gemini','Gemini'],['hosted_openai','openai','OpenAI']]){
 member.saveBetaSource(owner,source);
 const before=invocations.length;
 readinessResult={data:{ok:true,providers:{[provider]:false}},error:null};
 result=await request();
 assert.equal(result.error.status,503);
 assert.equal(result.error.code,'BETA_PROVIDER_UNAVAILABLE');
 assert.match(result.error.message,new RegExp(`${label} is not configured`));
 assert.equal(invocations.length,before,`${label} must not be invoked when unconfigured.`);
 for(const invalid of [
  {data:{ok:true,providers:{}},error:null},
  {data:{ok:true,providers:{[provider]:'true'}},error:null},
  {data:{ok:false,providers:{[provider]:true}},error:null},
  {data:null,error:null},
  {data:{ok:true,providers:{[provider]:true}},error:new Error('Status unavailable')}
 ]){
  readinessResult=invalid;
  result=await request();
  assert.equal(result.error.status,503);
  assert.equal(result.error.code,'BETA_PROVIDER_READINESS_UNAVAILABLE');
  assert.match(result.error.message,new RegExp(`${label} availability could not be verified`));
  assert.equal(invocations.length,before);
 }
 readinessError=new Error('Readiness transport failed');
 result=await request();
 assert.equal(result.error.code,'BETA_PROVIDER_READINESS_UNAVAILABLE');
 assert.equal(invocations.length,before);
 readinessError=null;
}

// Authentication, access and rate-limit guidance must survive the readiness gate.
member.saveBetaSource(owner,'sponsor_anthropic');
for(const status of [401,403,429]){
 const before=invocations.length;
 const failure=Object.assign(new Error('Action required for this connection'),{status,code:'AUTH_OR_ACCESS_REQUIRED'});
 readinessResult={data:null,error:failure};
 result=await request();
 assert.equal(result.error,failure);
 assert.equal(invocations.length,before);
 readinessError=failure;
 result=await request();
 assert.equal(result.error,failure);
 assert.equal(invocations.length,before);
 readinessError=null;
}

member.saveBetaSource(owner,'personal');
const beforePersonalReadiness=readinessRequests.length;
result=await request();
assert.equal(result.error,null);
assert.equal(vaultReads,1);
assert.equal(invocations.at(-1).options.body.byok,credentials,'Core beta must honor an explicit personal-key selection.');
assert.equal(readinessRequests.length,beforePersonalReadiness,'Personal keys do not depend on sponsor readiness.');
credentials=null;
const completedInvocations=invocations.length;
result=await request();
assert.equal(result.error.code,'AI_CONNECTION_REQUIRED');
assert.equal(result.error.status,422);
assert.equal(invocations.length,completedInvocations);
member.saveBetaSource(owner,'');
result=await request();
assert.equal(result.error.code,'AI_CONNECTION_REQUIRED');
assert.equal(invocations.length,completedInvocations);
assert.equal(readinessRequests.length,beforePersonalReadiness);
console.log('Built beta preflight: missing choices, missing keys, unconfigured Claude/Gemini/OpenAI, malformed status, and readiness errors never invoke AI; configured choices route correctly; Core personal-key choice bypasses sponsor readiness; provider changes make no automatic calls.');
