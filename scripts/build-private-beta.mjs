import {cpSync,readFileSync,writeFileSync,rmSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
const out='dist-beta';
rmSync(out,{recursive:true,force:true});cpSync('dist',out,{recursive:true});
const read=file=>readFileSync(`${out}/app/${file}`,'utf8');
const write=(file,text)=>writeFileSync(`${out}/app/${file}`,text);
for(const file of ['beta-controls.js','beta-connection.js','beta-admin.js','beta.css'])cpSync(`app/${file}`,`${out}/app/${file}`);
let client=read('supabase-client.js');
client="import {betaFunding} from './beta-connection.js';\n"+client;
client=client.replace('  // Mount only when the Quick Log form exists.',`  const beta = await invokeAuthenticated('beta-access', {body:{action:'accept'}});
  if (beta.error || !beta.data?.ok) {
    document.body.replaceChildren();
    const panel=document.createElement('main');panel.className='beta-panel';
    const title=document.createElement('h1');title.textContent='Private beta access';
    const message=document.createElement('p');message.textContent=beta.error?.message||'An approved beta invitation is required.';
    const link=document.createElement('a');link.href='./auth.html';link.textContent='Use a different account';link.onclick=async event=>{event.preventDefault();await supabase.auth.signOut({scope:'local'});location.assign('./auth.html');};
    panel.append(title,message,link);document.body.append(panel);return null;
  }
  data.session.betaPlan=beta.data.plan;
  // Mount only when the Quick Log form exists.`);
client=client.replace('  const invokeWithToken =',`  const aiNames=new Set(['estimate-entry','coach-action','analyze-saved-food','adjust-leftovers','recipe-recreation']);
  const allowed=new Set([...aiNames,'beta-access','owner-access-status','manage-family-access','summarize-feedback','manage-referrals','manage-byok','owner-conversion-report','manage-welcome-template']);
  if(!allowed.has(functionName))return {data:null,error:new Error('Payments and account deletion are disabled during the private beta. No charge was made.')};
  if(aiNames.has(functionName)){
    try{
      const funding=betaFunding(session.user.id);
      if(funding)options={...options,body:{...options.body,byok:funding}};
    }catch(error){return {data:null,error};}
  }
  functionName=functionName==='beta-access'?functionName:'beta-'+functionName;
  const invokeWithToken =`);
write('supabase-client.js',client);
let app=read('app.js');
app="import {prepareBetaFunding} from './beta-connection.js';\n"+app;
const connectionPreflight='  const requiresPersonalKey = state.membershipPlan === "byo";';
if(!app.includes(connectionPreflight))throw new Error('Beta AI connection preflight is missing from app.js.');
app=app.replace(connectionPreflight,`  const funding = await prepareBetaFunding(user.id, () => invokeAuthenticated('beta-access', { body: { action: 'status' } }));
  if (funding) return funding;
  const requiresPersonalKey = true;`);
app=app.replace('async function loadMembership() {',`async function loadMembership() {
  if(session.betaPlan){
    state.membershipPlan=session.betaPlan;state.membershipStatus='active';state.membershipAccess='beta';
    $('#estimate-membership-prompt').hidden=true;$('#subscription').hidden=false;$('#plan-options').hidden=true;$('#trial-note').hidden=true;
    $('#subscription-title').textContent='Complimentary Private Beta';
    $('#subscription-copy').textContent='Your invited access is free. No card or paid subscription is required. Use Review plans to compare membership options; purchases are disabled.';
    $('#billing-status').textContent='Complimentary beta access active';return;
  }`);
write('app.js',app);
// Render the billing restriction even if account initialization has not finished.
let account=read('account.html');
account=account.replace('id="billing-actions"','id="billing-actions" hidden');
account=account.replace('id="manage-billing" type="button"','id="manage-billing" type="button" disabled');
account=account.replace('id="cancel-membership" type="button"','id="cancel-membership" type="button" disabled');
account=account.replace('<p class="account-explainer" id="membership-explainer">','<p class="account-status" role="status">Billing &amp; invoices are unavailable on this test site. Beta access is complimentary; use the live MealDaddy site to manage an existing paid membership.</p><p class="account-explainer" id="membership-explainer">');
write('account.html',account);

write('auth.html',read('auth.html').replace('Sign in to open your daily ledger, profile, and plans.','Use your regular MealDaddy login. New testers must use the email Steve approved.').replace('Creating an account does not require payment information. Stripe is used only if you later choose a paid membership.','Private beta access is complimentary. No payment information is required; checkout is disabled.').replace('href="../"','href="https://www.mealdaddy.ai/"'));

// Testers can preview lifetime upgrades without entering any billing flow.
for (const file of ['app.html', 'index.html']) {
 const html=read(file).replace(/(<article[^>]+id="(?:standard-lifetime-offer|founding-offer)"[^>]*>)([\s\S]*?)(<\/article>)/g,
  (_,opening,body,closing)=>opening+body.replace(/<(?:a|button) class="button [^"]+"[^>]*>[^<]*<\/(?:a|button)>/,
   '<a class="button button-primary full-button" href="./test-lab.html#lifetime-upgrade">Try a simulated upgrade</a>')+closing);
 write(file,html);
}
// No synthetic inventory in the real beta, and no calls to production billing endpoints.
write('founding-license.js',read('founding-license.js').replace("supabase.functions.invoke('founding-availability'", "supabase.functions.invoke('beta-founding-availability'"));
write('register-sw.js','// Service workers are disabled for the private beta.\n');
write('service-worker.js',"self.addEventListener('install',()=>self.skipWaiting());self.addEventListener('activate',event=>event.waitUntil(self.registration.unregister()));\n");
function prepare(directory){for(const item of readdirSync(directory,{withFileTypes:true})){
 const path=join(directory,item.name);if(item.isDirectory()){prepare(path);continue;}
 if(!/\.(html|js|mjs|json)$/.test(path))continue;
 let text=readFileSync(path,'utf8');
 if(item.name.endsWith('.html'))text=text.replace('</head>','<link rel="stylesheet" href="/app/beta.css"><script type="module" src="/app/beta-controls.js"></script></head>');
 if(text.includes('sb_secret_')||text.includes('dkirmzthyynogkkaacmj'))throw new Error(`Unexpected credential or sample endpoint in ${path}`);
 writeFileSync(path,text);
}}
prepare(out);
// Retain the separate browser-only sample lab; its fictional records never reach the shared database.
for(const file of ['test-lab.html','test-lab.js','test-lab.css'])cpSync(`app/${file}`,`${out}/app/${file}`);
const fixtures=readFileSync('supabase/test-functions/estimate-entry/fixtures.mjs','utf8').replace('../../functions/_shared/estimate-edit-contract.mjs','./test-estimate-contract.mjs').replace('../../functions/_shared/nutrition-reconciliation.mjs','./test-nutrition-reconciliation.mjs');
write('test-fixtures.mjs',fixtures);
cpSync('supabase/functions/_shared/estimate-edit-contract.mjs',`${out}/app/test-estimate-contract.mjs`);
cpSync('supabase/functions/_shared/nutrition-reconciliation.mjs',`${out}/app/test-nutrition-reconciliation.mjs`);
let owner=read('feedback-insights.html');owner=owner.replace('</main>','<div id="beta-admin-root"></div></main>').replace('</body>','<script type="module" src="./beta-admin.js?v=20261201-1"></script></body>');write('feedback-insights.html',owner);
writeFileSync(`${out}/beta-build.json`,JSON.stringify({environment:'private-beta',accounts:'shared',billing:'disabled',apiNamespace:'beta-',credentials:'server-only'}));
console.log('Prepared private beta: shared accounts, invitation gate, beta API namespace, no checkout or sample inventory.');
