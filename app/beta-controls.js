import {supabase,invokeAuthenticated} from './supabase-client.js?v=20261201-3';
import {betaSource,saveBetaSource} from './beta-connection.js';
const banner=document.createElement('aside');banner.className='beta-banner';
banner.textContent='PRIVATE BETA — Invited accounts only. Your real MealDaddy records stay with your account. No card or paid enrollment is required.';
document.body.prepend(banner);document.title=`BETA — ${document.title}`;
if('serviceWorker' in navigator)for(const registration of await navigator.serviceWorker.getRegistrations())await registration.unregister();
for(const control of document.querySelectorAll('[data-plan]')){control.disabled=true;control.title='Complimentary private beta: no checkout or payment required.';}
const {data:{session}}=await supabase.auth.getSession();
if(session && document.querySelector('#quick-entry')){
 const section=document.createElement('section');section.className='beta-panel beta-connection-panel';section.setAttribute('aria-labelledby','beta-connection-title');
 section.innerHTML='<h2 id="beta-connection-title">Beta AI connection</h2><p>OpenAI uses your existing MealDaddy allowance. Steve covers sponsored Claude or Gemini usage. Personal BYOK is a separate choice and your provider may charge you. Switching never happens automatically.</p><label for="beta-source">Use for AI requests</label><select id="beta-source"><option value="">Choose a connection</option><option value="hosted_openai">OpenAI — existing MealDaddy allowance</option><option value="sponsor_anthropic">Claude — paid by MealDaddy</option><option value="sponsor_gemini">Gemini — paid by MealDaddy</option><option value="personal">My own API key — my provider bills me</option></select><p id="beta-connection-status" role="status"></p>';
 document.querySelector('#provider-settings')?.before(section);
 const plans=document.querySelector('#plan-options'),note=document.querySelector('#trial-note');
 const review=document.createElement('button');review.type='button';review.className='button button-quiet';review.textContent='Review plans';review.setAttribute('aria-controls','plan-options');review.setAttribute('aria-expanded','false');
 plans.hidden=true;note.hidden=true;plans.before(review);
 review.addEventListener('click',()=>{const expanded=review.getAttribute('aria-expanded')!=='true';review.setAttribute('aria-expanded',String(expanded));review.textContent=expanded?'Hide plans':'Review plans';plans.hidden=!expanded;});
 const select=section.querySelector('select'),status=section.querySelector('[role="status"]');select.value=betaSource(session.user.id)||'';
 const {data,error}=await invokeAuthenticated('beta-access',{body:{action:'status'}});
 function showStatus(){const own=select.value==='personal';document.querySelector('#provider-settings').hidden=!own;status.textContent=error?error.message:select.value==='hosted_openai'?(data?.providers?.openai?'OpenAI selected. Your existing MealDaddy membership and AI cost limits apply.':'OpenAI is not configured. No other provider will be used.'):own?'Use the provider settings below to connect your personal key.':select.value?(data?.providers?.[select.value==='sponsor_anthropic'?'anthropic':'gemini']?'Selected. Usage remains subject to the sponsor allowance.':'Selected provider is waiting for its sponsor API credentials. Choose another connection or contact Steve before requesting an estimate.'):'Choose a connection before requesting AI analysis. Your meal draft will be kept until you are ready.';}
 select.addEventListener('change',()=>{
  try{
   saveBetaSource(session.user.id,select.value);showStatus();
   // Refresh recovery controls only. Selecting a provider never sends a backlog of requests.
   window.dispatchEvent(new CustomEvent('mealdaddy:beta-connection-changed',{detail:{source:betaSource(session.user.id)}}));
  }catch(error){select.value=betaSource(session.user.id)||'';status.textContent=error.message;}
 });showStatus();
 // Membership loading may change visibility after this module has mounted.
 new MutationObserver(()=>{const panel=document.querySelector('#provider-settings');const expected=select.value!=='personal';if(panel.hidden!==expected)panel.hidden=expected;}).observe(document.querySelector('#provider-settings'),{attributes:true,attributeFilter:['hidden']});
}
