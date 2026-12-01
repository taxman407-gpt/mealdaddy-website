import {requireSession,invokeAuthenticated} from './supabase-client.js?v=20261201-3';
const $=s=>document.querySelector(s),status=$('#welcome-status');
let current=null,channel='beta',busy=false,activationUnconfirmed=false;
const text=()=>({subject:$('#welcome-subject').value,body:$('#welcome-body').value});
const dirty=()=>current&&(text().subject!==current.draft_subject||text().body!==current.draft_body);
const inactiveDraft=()=>current&&(current.draft_subject!==current.active_subject||current.draft_body!==current.active_body);
function preview(){
 const draft=text();$('#welcome-preview-subject').textContent=draft.subject;$('#welcome-preview-body').textContent=draft.body.replaceAll('{{signInUrl}}',channel==='beta'?'https://mealdaddy-october-test.taxman407.workers.dev/app/auth.html':'https://www.mealdaddy.ai/app/auth.html');
 $('#welcome-publish').disabled=busy||!current||activationUnconfirmed||(!dirty()&&!inactiveDraft());
 const state=$('#welcome-draft-state');
 state.textContent=activationUnconfirmed?'Activation could not be confirmed. Reload the editor to check which message is active.':dirty()?'You have unsaved changes. Save and activate to use them in future emails.':inactiveDraft()?'Your draft is saved, but it is not the active email. Save and activate to use this version.':'This saved message is active for future emails.';
 state.dataset.state=activationUnconfirmed||dirty()||inactiveDraft()?'pending':'active';
 $('#welcome-active-title').textContent=activationUnconfirmed?'Last known active message':'Current active message';
}
function render(data){current=data.template;channel=data.channel;activationUnconfirmed=false;$('#welcome-subject').value=current.draft_subject;$('#welcome-body').value=current.draft_body;$('#welcome-active-subject').textContent=current.active_subject;$('#welcome-active-body').textContent=current.active_body;$('#welcome-version').textContent=`${channel==='beta'?'Private beta template — separate from production.':'Production template.'} Active version ${current.active_version}. Last edited ${new Date(current.updated_at).toLocaleString()}.`;$('#welcome-controls').hidden=false;preview();}
async function request(body){const {data,error}=await invokeAuthenticated('manage-welcome-template',{body});if(error){let message=error.message;try{message=(await error.context.clone().json()).error||message;}catch{}throw Error(message);}if(!data?.ok)throw Error('Welcome editor unavailable.');return data;}
async function save(activate){
 if(busy||!current)return;
 if(activate&&activationUnconfirmed){status.textContent='Reload the editor to check which message is active before activating again.';return;}
 busy=true;$('#welcome-fields').disabled=true;status.textContent=activate?'Saving and activating your message…':'Saving draft…';
 let publishAttempted=false;
 try{
  if(dirty()){
   render(await request({action:'save_draft',revision:current.revision,template:text()}));
  }
  if(activate&&inactiveDraft()){publishAttempted=true;render(await request({action:'publish',revision:current.revision,template:text()}));}
  status.textContent=activate?'Message saved and active for future emails. No email was sent.':inactiveDraft()?'Draft saved. Use Save and activate when this version is ready to send.':'Draft saved. This version is already active.';
 }catch(error){activationUnconfirmed||=publishAttempted;status.textContent=(activationUnconfirmed?'Activation could not be confirmed. Reload the editor to check the active message; keep a copy of any unsaved edits. ':'')+error.message;}
 finally{busy=false;$('#welcome-fields').disabled=false;preview();}
}
$('#welcome-form').addEventListener('submit',event=>{event.preventDefault();void save(true);});$('#welcome-save-draft').addEventListener('click',()=>void save(false));$('#welcome-restore').addEventListener('click',()=>{if(!current)return;$('#welcome-subject').value=current.active_subject;$('#welcome-body').value=current.active_body;preview();status.textContent='Active message copied into the editor. Save draft to keep this change.';});$('#welcome-subject').addEventListener('input',preview);$('#welcome-body').addEventListener('input',preview);
window.addEventListener('beforeunload',event=>{if(dirty()){event.preventDefault();event.returnValue='';}});
try{if(!await requireSession())throw Error('Sign in to use Owner Tools.');render(await request({action:'view'}));status.textContent='Owner access verified. Edit your draft below.';}catch(error){status.textContent=error.message;}
