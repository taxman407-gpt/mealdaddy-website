import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {betaInvitationEmailReadiness,BETA_INVITATION_SIGN_IN_URL} from '../supabase/functions/_shared/beta-invitation-email.mjs';

const endpointSource=stripTypeScriptTypes(readFileSync('supabase/functions/beta-access/index.ts','utf8').replace(/^import .*;\n/gm,''),{mode:'strip'});
const deliveryId='00000000-0000-4000-8000-00000000e101';
const settings={enabled:true,processorReady:true,from:'welcome@mealdaddy.ai',signInUrl:BETA_INVITATION_SIGN_IN_URL,templateVersion:2,template:{subject:'Beta invitation',body:'Welcome {{signInUrl}}',version:2}};
const scheduler={jobInstalled:true,active:true,credentialPresent:true,configured:true,schedule:'* * * * *',lastRunAt:null,lastRunStatus:null};
const delivery={id:deliveryId,status:'pending',attempts:0,queuedAt:'2026-12-01T12:00:00Z',acceptedAt:null};

async function runEndpoint({body={action:'list'},owner=true,authenticated=true,mfa=true,settingsOverride={},schedulerOverride={},schedulerError=false,previewError=false,queueError=false,created=true,status='pending',id=deliveryId,dispatchReject=false,environment={},modernService=false,processorResponse={ok:true,processor:'beta-invitation-email',mode:'status'},processorHttpStatus=200,processorRaw=null}={}){
 let handler;
 const rpcCalls=[],dispatches=[],background=[];
 const currentSettings={...settings,...settingsOverride};
 const client={auth:{getUser:async()=>({data:{user:authenticated?{id:'fixture-owner'}:null},error:null})},rpc:async(name,args)=>{
  rpcCalls.push({name,args});
  if(name==='beta_owner_dashboard')return {data:{invitations:[],emailDelivery:currentSettings},error:null};
  if(name==='beta_invitation_email_configuration')return {data:currentSettings,error:null};
  if(name==='beta_invitation_email_preview')return {data:previewError?null:currentSettings,error:previewError?{}:null};
  if(name==='beta_invitation_email_scheduler_status')return {data:{...scheduler,...schedulerOverride},error:schedulerError?{}:null};
  if(name==='queue_beta_invitation_email')return {data:{email:args.requested_email,plan:args.requested_plan,active:true,created,queued:status==='pending',delivery:{...delivery,id,status}},error:queueError?{}:null};
  if(['manage_beta_invitation','set_beta_sponsor_limits'].includes(name))return {data:true,error:null};
  if(['accept_beta_invitation','beta_access_for_user'].includes(name))return {data:{plan:'core',complimentary:true},error:null};
  throw new Error(`Unexpected RPC ${name}`);
 }};
 const service=modernService?'sb_secret_fixture-service':'fixture-service';
 const env={SUPABASE_URL:'https://project.supabase.co',SUPABASE_SERVICE_ROLE_KEY:service,ENABLE_BETA_INVITATION_EMAIL:'true',RESEND_API_KEY:'fixture-provider-key',WELCOME_FROM:settings.from,WELCOME_SENDER_VERIFIED:'true',...environment};
 vm.runInNewContext(endpointSource,{
  Deno:{env:{get:name=>env[name]},serve:fn=>handler=fn},createClient:()=>client,
  requireOwnerAuthorization:async()=>owner?{ok:true}:{ok:false,status:403,error:'Owner MFA required.'},
  requireConditionalMfa:async()=>mfa?{ok:true}:{ok:false,status:403,error:'MFA required.'},
  betaInvitationEmailReadiness,Response,AbortSignal,
  EdgeRuntime:{waitUntil:promise=>background.push(promise)},
  fetch:async(url,options)=>{dispatches.push({url,options});if(dispatchReject)throw new Error('Fixture network failure');return new Response(processorRaw??JSON.stringify(processorResponse),{status:processorHttpStatus});}
 });
 const response=await handler(new Request('https://project.supabase.co/functions/v1/beta-access',{method:'POST',headers:{authorization:'Bearer fixture-user-token'},body:JSON.stringify(body)}));
 await Promise.all(background);
 return {status:response.status,data:await response.json(),rpcCalls,dispatches};
}

const sendBody={action:'invite_and_email',email:'tester@example.invalid',plan:'core'};
for(const denied of [{owner:false},{authenticated:false}]){
 const result=await runEndpoint({...denied,body:sendBody});
 assert.equal(result.status,denied.authenticated===false?401:403);
 assert.equal(result.rpcCalls.length,0);
 assert.equal(result.dispatches.length,0);
}
for(const blocked of [
 {settingsOverride:{enabled:false}},
 {settingsOverride:{processorReady:false}},
 {schedulerOverride:{configured:false,active:false}},
 {schedulerError:true},
 {previewError:true},
 {environment:{ENABLE_BETA_INVITATION_EMAIL:'false'}},
 {environment:{RESEND_API_KEY:''}},
 {environment:{WELCOME_SENDER_VERIFIED:'false'}},
 {environment:{WELCOME_FROM:'different@example.invalid'}}
]){
 const result=await runEndpoint({...blocked,body:sendBody});
 assert.equal(result.status,503);
 assert.equal(result.data.code,'INVITATION_DELIVERY_NOT_READY');
 assert.equal(result.rpcCalls.some(call=>call.name==='queue_beta_invitation_email'),false);
 assert.equal(result.rpcCalls.some(call=>call.name==='manage_beta_invitation'),false);
 assert.equal(result.dispatches.length,0);
}
let result=await runEndpoint({body:sendBody});
assert.equal(result.status,200);
assert.equal(result.data.data.delivery.status,'pending','A queue response must not claim provider acceptance.');
assert.equal(result.dispatches.length,1);
assert.equal(result.dispatches[0].url,'https://project.supabase.co/functions/v1/process-beta-invitation-email');
assert.deepEqual(JSON.parse(result.dispatches[0].options.body),{deliveryId});
assert.equal(result.dispatches[0].options.redirect,'error');
assert.ok(result.dispatches[0].options.signal instanceof AbortSignal);
assert.equal(result.dispatches[0].options.headers.authorization,'Bearer fixture-service');
assert.doesNotMatch(JSON.stringify(result.data),/fixture-service|fixture-provider-key/);
assert.equal(result.rpcCalls.find(call=>call.name==='queue_beta_invitation_email').args.requested_actor,'fixture-owner');
result=await runEndpoint({body:sendBody,modernService:true});
assert.equal(result.dispatches[0].options.headers.apikey,'sb_secret_fixture-service');
assert.equal(result.dispatches[0].options.headers.authorization,undefined);
for(const replay of [{created:false},{status:'sent'},{id:undefined},{id:'invalid'},{queueError:true}]){
 result=await runEndpoint({body:sendBody,...replay,...(Object.hasOwn(replay,'id')&&replay.id===undefined?{id:null}:{})});
 assert.equal(result.dispatches.length,0,'No duplicate, invalid-target, or failed-queue dispatch.');
}
result=await runEndpoint({body:sendBody,dispatchReject:true});
assert.equal(result.status,200);
assert.equal(result.data.data.delivery.status,'pending','Dispatch uncertainty must preserve the durable queued result.');
for(const action of [
 {action:'invite',email:sendBody.email,plan:'core'},
 {action:'revoke',email:sendBody.email,plan:'core'},
 {action:'limits',enabled:false,userLimit:5,dailyLimit:50,totalLimit:500},
 {action:'list'}
]){
 result=await runEndpoint({body:action});
 assert.equal(result.status,200);
 assert.equal(result.rpcCalls.some(call=>call.name==='queue_beta_invitation_email'),false);
 assert.equal(result.dispatches.length,0);
}
result=await runEndpoint({schedulerOverride:{configured:false,active:false}});
assert.equal(result.data.data.emailDelivery.ready,false);
assert.equal(result.data.data.emailDelivery.scheduler.active,false);
assert.equal(result.data.data.emailDelivery.processorReady,true);
assert.equal((await runEndpoint({body:null})).status,400);
assert.equal((await runEndpoint({body:{...sendBody,plan:'invalid'}})).status,422);
assert.equal((await runEndpoint({body:{action:'accept'},mfa:false})).status,403);

const checkBody={action:'check_email_delivery'};
for(const denied of [{owner:false},{authenticated:false}]){
 result=await runEndpoint({...denied,body:checkBody});
 assert.equal(result.status,denied.authenticated===false?401:403);
 assert.equal(result.rpcCalls.length,0);
 assert.equal(result.dispatches.length,0);
}
result=await runEndpoint({body:{...checkBody,deliveryId},settingsOverride:{enabled:false,processorReady:false},environment:{ENABLE_BETA_INVITATION_EMAIL:'false',RESEND_API_KEY:''}});
assert.equal(result.status,200,'Processor availability can be checked with sending disabled and no provider key.');
assert.equal(result.data.data.processorHealthy,true);
assert.equal(result.data.data.readiness.ready,false);
assert.match(result.data.data.message,/service is available.*incomplete or paused/);
assert.match(result.data.data.message,/does not send an email or verify provider delivery/);
assert.deepEqual(result.rpcCalls.map(call=>call.name).sort(),['beta_invitation_email_configuration','beta_invitation_email_scheduler_status']);
assert.equal(result.dispatches.length,1);
assert.deepEqual(JSON.parse(result.dispatches[0].options.body),{action:'status'},'A health probe cannot forward a delivery ID or drain the queue.');
assert.equal(result.dispatches[0].options.headers.authorization,'Bearer fixture-service');
assert.equal(result.dispatches[0].options.redirect,'error');
assert.ok(result.dispatches[0].options.signal instanceof AbortSignal);
assert.doesNotMatch(JSON.stringify(result.data),/fixture-service|fixture-provider-key/);
for(const badResponse of [
 {processorHttpStatus:503},
 {processorResponse:{ok:true,processor:'other-processor',mode:'status'}},
 {processorResponse:{ok:true,processor:'beta-invitation-email',mode:'send'}},
 {processorResponse:{ok:false,processor:'beta-invitation-email',mode:'status'}},
 {processorResponse:null},
 {processorRaw:'not-json'},
 {dispatchReject:true}
]){
 result=await runEndpoint({body:checkBody,...badResponse});
 assert.equal(result.status,503);
 assert.equal(result.data.code,'INVITATION_PROCESSOR_UNAVAILABLE');
 assert.equal(result.data.data?.processorHealthy,undefined);
 assert.equal(result.rpcCalls.length,0,'An invalid health response must not touch queue or settings.');
}
result=await runEndpoint({body:checkBody,modernService:true});
assert.equal(result.dispatches[0].options.headers.apikey,'sb_secret_fixture-service');
assert.equal(result.dispatches[0].options.headers.authorization,undefined);

// Minimal DOM model executes the actual owner module and its event handlers.
class Element{
 constructor(tag){this.tagName=tag.toLowerCase();this.children=[];this.dataset={};this.attributes={};this._text='';this.value='';this.disabled=false;this.checked=false;}
 append(...children){this.children.push(...children);}
 replaceChildren(...children){this._text='';this.children=[...children];}
 set textContent(value){this._text=String(value);this.children=[];}
 get textContent(){return this._text+this.children.map(child=>child.textContent).join('');}
 setAttribute(name,value){this.attributes[name]=String(value);if(name.startsWith('data-'))this.dataset[name.slice(5).replace(/-([a-z])/g,(_,letter)=>letter.toUpperCase())]=String(value);else if(name==='disabled')this.disabled=true;else{this[name]=String(value);if(name==='value')this.defaultValue=String(value);}}
 querySelectorAll(selector){const selectors=selector.split(',').map(value=>value.trim());const all=[];const visit=node=>{for(const child of node.children){if(selectors.some(part=>part.startsWith('#')?child.id===part.slice(1):child.tagName===part))all.push(child);visit(child);}};visit(this);return all;}
 querySelector(selector){return this.querySelectorAll(selector)[0]||null;}
 get elements(){return Object.fromEntries(this.querySelectorAll('input,select,button').filter(control=>control.name).map(control=>[control.name,control]));}
 reset(){for(const control of this.querySelectorAll('input,select')){control.value=control.tagName==='select'?control.querySelector('option')?.value||'':control.defaultValue||'';control.checked=false;}}
 set innerHTML(value){
  this.children=[];
  const stack=[this];
  for(const token of value.matchAll(/<\/?([a-z][a-z0-9]*)\b([^>]*)>|([^<]+)/gi)){
   if(token[3]){const text=new Element('#text');text.textContent=token[3];stack.at(-1).append(text);continue;}
   if(token[0].startsWith('</')){stack.pop();continue;}
   const node=new Element(token[1]);
   for(const attribute of token[2].matchAll(/([a-z][a-z0-9-]*)(?:="([^"]*)")?/gi))node.setAttribute(attribute[1],attribute[2]??'');
   stack.at(-1).append(node);
   if(!['input','br'].includes(node.tagName))stack.push(node);
  }
  for(const select of this.querySelectorAll('select'))select.value=select.querySelector('option')?.value||'';
 }
}

const uiSource=readFileSync('app/beta-admin.js','utf8').replace(/^import .*;\n/gm,'');
async function runUi({ready=true,invitationStatus=null,active=true,holdSend=null,refreshFailsAfterWrite=false,healthFailure=false,healthReady=ready}={}){
 const root=new Element('div');root.id='beta-admin-root';
 const calls=[];
 let writes=0;
 const dashboard={invitations:[{email:'tester@example.invalid',plan:'core',active,delivery:invitationStatus?{...delivery,status:invitationStatus,acceptedAt:invitationStatus==='sent'?'2026-12-01T12:01:00Z':null}:null}],emailDelivery:{ready,message:ready?'Invitation email is ready.':'Sending setup is incomplete. Access can still be approved without email.',templateVersion:2},limits:{daily_user_requests:5,daily_global_requests:50,total_requests:500,enabled:false},usage:{today:0,total:0}};
 const document={createElement:tag=>new Element(tag),querySelector:selector=>selector==='#beta-admin-root'?root:root.querySelector(selector)};
 await vm.runInNewContext(`(async()=>{${uiSource}\n})()`,{document,requireSession:async()=>({user:{id:'fixture-owner'}}),invokeAuthenticated:async(name,{body})=>{
  assert.equal(name,'beta-access');calls.push({...body});
  if(body.action==='list'){
   if(refreshFailsAfterWrite&&writes)return {error:new Error('Fixture refresh failed.')};
   return {data:{ok:true,data:structuredClone(dashboard)}};
  }
  if(body.action==='check_email_delivery')return healthFailure?{error:new Error('Email delivery service could not be verified.')}:{data:{ok:true,data:{processorHealthy:true,readiness:healthReady===null?null:{ready:healthReady,message:healthReady?'Invitation email is ready.':'Sending setup is incomplete.'},message:'Email delivery service is available. This check does not send an email or verify provider delivery.'}}};
  writes++;
  const invitation=dashboard.invitations[0];
  if(body.action==='invite_and_email'){
   if(holdSend)await holdSend;
   const created=!invitation.delivery;
   invitation.delivery??={...delivery};
   if(created)invitation.active=true;
   return {data:{ok:true,data:{created,delivery:structuredClone(invitation.delivery)}}};
  }
  if(body.action==='invite')invitation.active=true;
  if(body.action==='revoke')invitation.active=false;
  return {data:{ok:true,data:true}};
 }});
 const section=root.children[0];
 const form=section.querySelector('#beta-invite');
 form.elements.email.value='tester@example.invalid';
 const submit=(action)=>form.onsubmit({preventDefault(){},currentTarget:form,...(action?{submitter:{value:action}}:{})});
 return {section,form,calls,submit,dashboard};
}

let ui=await runUi({ready:false});
assert.deepEqual(ui.calls.map(call=>call.action),['list'],'Loading the roster cannot send invitations.');
assert.equal(ui.section.querySelector('#beta-invite-and-email').disabled,true);
assert.equal(ui.section.querySelectorAll('button').find(button=>button.textContent==='Approve access only').disabled,false);
await ui.submit('invite_and_email');
assert.equal(ui.calls.length,1,'Disabled readiness also blocks a synthetic submit.');
assert.match(ui.section.querySelector('#beta-admin-status').textContent,/setup is incomplete/);
await ui.submit();
assert.deepEqual(ui.calls.map(call=>call.action),['list','invite','list'],'Enter/default submit must approve only.');
assert.match(ui.section.querySelector('#beta-admin-status').textContent,/No email was sent/);

ui=await runUi();
await ui.section.querySelectorAll('button').find(button=>button.textContent==='Send invitation').onclick();
assert.deepEqual(ui.calls.map(call=>call.action),['list','invite_and_email','list']);
assert.match(ui.section.querySelector('#beta-invitations').textContent,/Email: Queued/);
assert.match(ui.section.querySelector('#beta-admin-status').textContent,/invitation queued/);
assert.equal(ui.section.querySelectorAll('button').some(button=>button.textContent==='Send invitation'),false);
await ui.section.querySelector('#beta-refresh').onclick();
assert.equal(ui.calls.filter(call=>call.action==='invite_and_email').length,1,'Refresh is read-only.');

let release;
const held=new Promise(resolve=>release=resolve);
ui=await runUi({holdSend:held});
const first=ui.submit('invite_and_email');
assert.ok(ui.section.querySelectorAll('input,select,button').every(control=>control.disabled),'Freeze all controls while submitting.');
await ui.submit('invite_and_email');
release();await first;
assert.equal(ui.calls.filter(call=>call.action==='invite_and_email').length,1,'An overlapping click must not submit twice.');
assert.equal(ui.form.elements.email.value,'');

for(const [state,label] of [['pending','Queued'],['sending','Sending'],['sent','Submitted to email provider'],['failed','Failed'],['review_required','Review required'],['canceled','Canceled']]){
 ui=await runUi({invitationStatus:state});
 assert.ok(ui.section.querySelector('#beta-invitations').textContent.includes(`Email: ${label}`));
 assert.equal(ui.section.querySelectorAll('button').some(button=>button.textContent==='Send invitation'),false,'Existing deliveries cannot be silently reset.');
 assert.doesNotMatch(ui.section.querySelector('#beta-invitations').textContent,/delivered/i);
}
ui=await runUi({active:false});
await ui.section.querySelectorAll('button').find(button=>button.textContent==='Restore access only').onclick();
assert.deepEqual(ui.calls.map(call=>call.action),['list','invite','list']);
await ui.section.querySelectorAll('button').find(button=>button.textContent==='Revoke access').onclick();
assert.equal(ui.calls.at(-2).action,'revoke');
assert.match(ui.section.querySelector('#beta-admin-status').textContent,/already being sent may still reach/);
const limits=ui.section.querySelector('#beta-limits');
await limits.onsubmit({preventDefault(){},currentTarget:limits});
assert.equal(ui.calls.at(-2).action,'limits');
assert.equal(ui.calls.some(call=>call.action==='invite_and_email'),false);
ui=await runUi({active:false,invitationStatus:'canceled'});
await ui.submit('invite_and_email');
assert.equal(ui.dashboard.invitations[0].active,false,'An existing delivery replay must not restore access.');
assert.match(ui.section.querySelector('#beta-admin-status').textContent,/No additional invitation was created/);
assert.doesNotMatch(ui.section.querySelector('#beta-admin-status').textContent,/Access approved/);
assert.match(ui.section.querySelector('#beta-invitations').textContent,/Access: Revoked/);
ui=await runUi({refreshFailsAfterWrite:true});
await ui.submit('invite_and_email');
assert.match(ui.section.querySelector('#beta-admin-status').textContent,/invitation queued.*could not be refreshed/s);
assert.equal(ui.section.querySelector('#beta-invite-and-email').disabled,true);
assert.ok(ui.section.querySelectorAll('button').filter(button=>button.textContent==='Send invitation').every(button=>button.disabled));
assert.equal(ui.calls.some(call=>['publish','save_draft'].includes(call.action)),false);
ui=await runUi({ready:false,healthReady:true});
assert.deepEqual(ui.calls.map(call=>call.action),['list'],'Setup probes run only on an explicit button click.');
await ui.section.querySelector('#beta-check-email').onclick();
assert.deepEqual(ui.calls.map(call=>call.action),['list','check_email_delivery']);
assert.match(ui.section.querySelector('#beta-admin-status').textContent,/service is available/);
assert.equal(ui.section.querySelector('#beta-invite-and-email').disabled,true,'A successful health check must not enable sending.');
assert.equal(ui.dashboard.invitations[0].delivery,null);
ui=await runUi({healthFailure:true});
await ui.section.querySelector('#beta-check-email').onclick();
assert.match(ui.section.querySelector('#beta-admin-status').textContent,/could not be verified/);
assert.equal(ui.section.querySelector('#beta-invite-and-email').disabled,true);
assert.ok(ui.section.querySelectorAll('button').filter(button=>button.textContent==='Send invitation').every(button=>button.disabled),'A failed health check must disable per-recipient send controls too.');
assert.equal(ui.calls.some(call=>call.action==='invite_and_email'),false);
for(const healthReady of [false,null]){
 ui=await runUi({ready:true,healthReady});
 assert.equal(ui.section.querySelector('#beta-invite-and-email').disabled,false);
 assert.ok(ui.section.querySelectorAll('button').filter(button=>button.textContent==='Send invitation').every(button=>!button.disabled));
 await ui.section.querySelector('#beta-check-email').onclick();
 assert.equal(ui.section.querySelector('#beta-invite-and-email').disabled,true,'Service availability without readiness must invalidate the prior ready state.');
 assert.ok(ui.section.querySelectorAll('button').filter(button=>button.textContent==='Send invitation').every(button=>button.disabled));
 assert.match(ui.section.querySelector('#beta-email-readiness').textContent,/setup is incomplete/);
 assert.deepEqual(ui.calls.map(call=>call.action),['list','check_email_delivery']);
 assert.equal(ui.dashboard.invitations[0].delivery,null);
 await ui.section.querySelector('#beta-refresh').onclick();
 assert.equal(ui.section.querySelector('#beta-invite-and-email').disabled,false,'Only a fresh ready list response can restore send controls.');
 assert.ok(ui.section.querySelectorAll('button').filter(button=>button.textContent==='Send invitation').every(button=>!button.disabled));
 assert.deepEqual(ui.calls.map(call=>call.action),['list','check_email_delivery','list']);
}

console.log('Beta invitation admin runtime: explicit sends, readiness, owner/MFA, isolated dispatch, replay safety, truthful statuses, locked UI, and read-only health checks passed.');
