import {invokeAuthenticated,requireSession} from './supabase-client.js?v=20261201-3';

if(!await requireSession())throw new Error('Sign in required.');
const root=document.querySelector('#beta-admin-root');
const section=document.createElement('section');
section.className='beta-panel';
root.append(section);
section.innerHTML=`
 <h2>Private beta invitations</h2>
 <p>Approve the email each tester will use to sign in. Choose whether to email an invitation now. Complimentary access requires no card and does not create a paid subscription.</p>
 <p id="beta-email-readiness" role="status" aria-live="polite">Checking invitation email setup…</p>
 <p id="beta-email-template"></p>
 <p><a href="/app/welcome-email.html">Review the active email and saved draft</a>. Invitations use the active beta message. Saving a draft does not change outgoing invitations.</p>
 <form id="beta-invite">
  <label>Tester email<input name="email" type="email" required maxlength="254" autocomplete="off"></label>
  <label>Complimentary access<select name="plan"><option value="byo">BYOK (can use sponsor-paid Claude/Gemini or a personal key)</option><option value="core">Standard (can use sponsor-paid Claude/Gemini)</option></select></label>
  <button type="submit" name="action" value="invite">Approve access only</button>
  <button id="beta-invite-and-email" type="submit" name="action" value="invite_and_email" data-email-send="true" disabled>Approve and email invitation</button>
 </form>
 <p><a href="/app/auth.html">Tester sign-in link</a></p>
 <p id="beta-admin-status" role="status" aria-live="polite"></p>
 <button id="beta-refresh" type="button">Refresh delivery status</button>
 <button id="beta-check-email" type="button">Check email setup</button>
 <div id="beta-invitations"></div>
 <h2>Sponsor usage limits</h2>
 <p>Limits count requests across Claude and Gemini, including failed attempts. They are not dollar caps. Set provider billing caps separately before activation.</p>
 <form id="beta-limits"><div class="beta-settings">
  <label>Per tester per UTC day<input name="userLimit" type="number" min="1" max="1000" required></label>
  <label>Total per UTC day<input name="dailyLimit" type="number" min="1" max="10000" required></label>
  <label>Total beta requests<input name="totalLimit" type="number" min="1" max="100000" required></label>
 </div><label><input name="enabled" type="checkbox"> Enable sponsor-paid requests</label><button type="submit">Save limits</button></form>
 <p id="beta-usage"></p>`;

const status=section.querySelector('#beta-admin-status');
let busy=false;
let emailReady=false;
let readinessMessage='Invitation email setup has not been checked. Refresh delivery status.';

async function request(body){
 const {data,error}=await invokeAuthenticated('beta-access',{body});
 if(error)throw error;
 if(!data?.ok)throw new Error('Beta settings are unavailable. Try refreshing the page.');
 return data.data;
}

function deliveryLabel(delivery){
 if(!delivery)return 'Not sent';
 if(delivery.status==='sent'){
  const date=new Date(delivery.acceptedAt);
  return 'Submitted to email provider'+(delivery.acceptedAt&&Number.isFinite(date.getTime())?` — ${date.toLocaleString()}`:'');
 }
 return {
  pending:'Queued — waiting to be sent',
  sending:'Sending — confirmation pending',
  failed:'Failed — review needed before another send',
  review_required:'Review required — delivery is not confirmed',
  canceled:'Canceled'
 }[delivery.status]||'Status unavailable';
}

function syncControls(){
 section.setAttribute('aria-busy',String(busy));
 for(const control of section.querySelectorAll('input,select,button'))control.disabled=busy||control.dataset.unavailable==='true'||control.dataset.emailSend==='true'&&!emailReady;
}

function renderInvitation(invitation){
 const row=document.createElement('div');
 row.className='beta-row';
 const summary=document.createElement('span');
 const address=document.createElement('strong');
 address.textContent=invitation.email;
 const access=document.createElement('span');
 access.textContent=`Access: ${invitation.active?'Approved':'Revoked'} · ${invitation.plan==='byo'?'BYOK':'Standard'}`;
 const delivery=document.createElement('span');
 delivery.textContent=`Email: ${deliveryLabel(invitation.delivery)}`;
 summary.append(address,document.createElement('br'),access,document.createElement('br'),delivery);
 const accessButton=document.createElement('button');
 accessButton.type='button';
 accessButton.textContent=invitation.active?'Revoke access':'Restore access only';
 accessButton.onclick=()=>run(async()=>{
  await request({action:invitation.active?'revoke':'invite',email:invitation.email,plan:invitation.plan});
  await load();
  return invitation.active?'Access revoked. An invitation already being sent may still reach the recipient. Check its email status below.':'Access restored. No new invitation was requested.';
 });
 row.append(summary,accessButton);
 if(invitation.active&&!invitation.delivery){
  const send=document.createElement('button');
  send.type='button';
  send.textContent='Send invitation';
  send.dataset.emailSend='true';
  send.dataset.unavailable=String(!emailReady);
  send.onclick=()=>run(()=>sendInvitation(invitation.email,invitation.plan));
  row.append(send);
 }
 return row;
}

async function load(){
 emailReady=false;
 section.querySelector('#beta-invite-and-email').dataset.unavailable='true';
 readinessMessage='Delivery status could not be checked. Refresh before emailing an invitation.';
 let data;
 try{data=await request({action:'list'});}
 catch(error){section.querySelector('#beta-email-readiness').textContent=readinessMessage;throw error;}
 emailReady=data.emailDelivery?.ready===true;
 readinessMessage=data.emailDelivery?.message||'Sending setup is incomplete. Access can still be approved without email.';
 section.querySelector('#beta-email-readiness').textContent=readinessMessage;
 section.querySelector('#beta-invite-and-email').dataset.unavailable=String(!emailReady);
 section.querySelector('#beta-email-template').textContent=data.emailDelivery?.templateVersion
  ?`Active beta message: version ${data.emailDelivery.templateVersion}.`
  :'The active beta message is not available yet.';
 const list=section.querySelector('#beta-invitations');
 list.replaceChildren(...data.invitations.map(renderInvitation));
 const form=section.querySelector('#beta-limits');
 for(const [field,key] of [['userLimit','daily_user_requests'],['dailyLimit','daily_global_requests'],['totalLimit','total_requests']])form.elements[field].value=data.limits[key];
 form.elements.enabled.checked=data.limits.enabled;
 section.querySelector('#beta-usage').textContent=`${data.usage.today} requests today; ${data.usage.total} total. Sponsor spending is ${data.limits.enabled?'enabled':'disabled'}.`;
 syncControls();
}

async function sendInvitation(email,plan){
 if(!emailReady)throw new Error(readinessMessage);
 const result=await request({action:'invite_and_email',email,plan});
 const message=result.created
  ?'Access approved and invitation queued. Refresh delivery status to check progress.'
  :`No additional invitation was created. Email: ${deliveryLabel(result.delivery)}.`;
 try{await load();}catch{return `${message} Delivery status could not be refreshed. Use Refresh delivery status before trying again.`;}
 return message;
}

async function run(action){
 if(busy)return;
 busy=true;
 syncControls();
 status.textContent='Working…';
 try{status.textContent=await action()||'Updated.';}
 catch(error){status.textContent=error.message||'The request could not be completed. Refresh delivery status before trying again.';}
 finally{busy=false;syncControls();}
}

section.querySelector('#beta-invite').onsubmit=event=>{
 event.preventDefault();
 const form=event.currentTarget;
 const action=event.submitter?.value==='invite_and_email'?'invite_and_email':'invite';
 return run(async()=>{
  if(action==='invite_and_email'){
   const message=await sendInvitation(form.elements.email.value,form.elements.plan.value);
   form.reset();
   return message;
  }
  await request({action:'invite',email:form.elements.email.value,plan:form.elements.plan.value});
  form.reset();
  await load();
  return 'Access approved. No email was sent. Use Send invitation when you want to email this tester.';
 });
};
section.querySelector('#beta-limits').onsubmit=event=>{
 event.preventDefault();
 const form=event.currentTarget;
 return run(async()=>{
  await request({action:'limits',enabled:form.elements.enabled.checked,...Object.fromEntries(['userLimit','dailyLimit','totalLimit'].map(key=>[key,Number(form.elements[key].value)]))});
  await load();
  return 'Sponsor usage limits saved. No email was sent.';
 });
};
section.querySelector('#beta-refresh').onclick=()=>run(async()=>{await load();return 'Invitation and delivery status refreshed.';});
section.querySelector('#beta-check-email').onclick=()=>run(async()=>{
 try{
  const result=await request({action:'check_email_delivery'});
  if(result?.processorHealthy!==true)throw new Error('Email delivery service could not be verified. No email was requested.');
  if(result.readiness?.ready!==true){
   emailReady=false;
   readinessMessage=result.readiness?.message||'Sending setup is incomplete. Refresh delivery status after setup is finished.';
   section.querySelector('#beta-email-readiness').textContent=readinessMessage;
  }
  return result.message;
 }catch(error){
  emailReady=false;
  readinessMessage='Email delivery service could not be verified. Sending setup is incomplete.';
  section.querySelector('#beta-email-readiness').textContent=readinessMessage;
  throw error;
 }
});
section.querySelector('#beta-invite-and-email').dataset.unavailable='true';
await run(async()=>{await load();return 'Invitation and delivery status loaded.';});
