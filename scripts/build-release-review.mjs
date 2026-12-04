import fs from 'node:fs';
fs.cpSync('dist','dist-review',{recursive:true});
fs.writeFileSync('dist-review/app/register-sw.js','// Disabled in isolated visual review.');
fs.writeFileSync('dist-review/app/supabase-client.js',`
import {initializeEntryFeedback} from './entry-reliability.js?v=20261204-release-1';
const user={id:'00000000-0000-4000-8000-000000000001',email:'synthetic-review@example.invalid'};
const nutrient={calories:300,protein_g:20,carbs_g:20,net_carbs_g:16,fat_g:15,fiber_g:4,hydration_ounces:0,confidence:'high',source:'manual',components:[{name:'Synthetic review meal',calories:300,protein_g:20,carbs_g:20,net_carbs_g:16,fat_g:15,fiber_g:4}]};
let entries=[{id:'00000000-0000-4000-8000-000000000002',user_id:user.id,kind:'meal',description:'Synthetic review meal',meal_label:'Lunch',occurred_at:new Date().toISOString(),status:'estimated',nutrition_estimate:nutrient}];
function query(table){let single=false, filters=[],patch=null,insert=null;const q={select(){return q},eq(k,v){filters.push([k,v]);return q},is(){return q},gte(){return q},lte(){return q},lt(){return q},gt(){return q},order(){return q},range(){return q},limit(){return q},in(){return q},update(p){patch=p;return q},insert(p){insert=p;return q},delete(){return q},upsert(){return q},maybeSingle(){single=true;return q},single(){single=true;return q},catch(handler){return Promise.resolve(q).catch(handler)},then(resolve){let data=[];
if(table==='profiles')data=[{user_id:user.id,diet_style:'Low Carb',onboarding_completed_at:new Date().toISOString(),onboarding_data:{preferred_name:'Review',calorie_goal:1600,protein_goal:100,net_carb_goal:40,fiber_goal:30,water_goal:100}}];
if(table==='subscriptions')data=[{plan_key:'core',status:'active'}];
if(table==='ledger_entries'){if(insert){const row={...insert,id:crypto.randomUUID()};entries.push(row);data=[row];}else{data=entries.filter(e=>filters.every(([k,v])=>e[k]===v||(e[k]&&typeof e[k]==='object'&&JSON.stringify(e[k])===v)));if(patch)data=data.map(e=>Object.assign(e,patch));}}
if(table==='adult_eligibility')data=[{confirmed_adult:true,policy_version:1}];
return Promise.resolve({data:single?(data[0]||null):data,error:null,count:data.length}).then(resolve);}};return q;}
export const supabase={from:query,auth:{onAuthStateChange(){return {data:{subscription:{unsubscribe(){}}}};},async signOut(){}},storage:{from(){return {async createSignedUrl(){return {data:null,error:null};},async remove(){return {error:null};}};}}};
export async function requireSession(){document.body.classList.remove('auth-loading');initializeEntryFeedback();return{user};}
export async function invokeAuthenticated(name,options={}){if(name==='estimate-entry'){const row=entries.find(e=>e.id===options.body.entryId);if(row){row.status='estimated';row.nutrition_estimate={...nutrient};}return{data:{ok:true,estimate:nutrient},error:null};}return{data:{ok:true},error:null};}
`);
console.log('Prepared synthetic local review: no account data, AI calls, billing, or external API connection.');
