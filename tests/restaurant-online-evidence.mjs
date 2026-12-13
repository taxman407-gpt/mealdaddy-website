import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import vm from "node:vm";
import * as evidence from "../supabase/functions/coach-action/menu-evidence.mjs";
import * as research from "../supabase/functions/_shared/restaurant-public-research.mjs";

const coach = readFileSync(new URL("../supabase/functions/coach-action/index.ts",import.meta.url),"utf8");
const estimate = readFileSync(new URL("../supabase/functions/estimate-entry/index.ts",import.meta.url),"utf8");
const code = stripTypeScriptTypes(coach.replace(/^import .*;\n/gm,""));
const branch={name:"Fixture Grill",address:"100 Main St, Greenfield, IN 46140",url:"https://example.com/greenfield/menu"};
const nutritionUrl="https://example.com/nutrition";
const page='<h1>Fixture Grill</h1><address>100 Main St, Greenfield, IN 46140</address><div class="menu-item-name">Printed Taco</div><div class="menu-item-name">Online Only Dish</div>';
const dish={item_id:0,reference_serving:"one order",servings_numerator:1,servings_denominator:1,substitutions:[],why:"Fixture recommendation",calories:200,protein_g:12,carbs_g:16,net_carbs_g:14,fat_g:10,fiber_g:2,confidence:"medium"};
const facts=[{restaurant:"Fixture Grill",item:"Printed Taco",serving:"one taco",details:"Reference serving has 200 calories.",url:nutritionUrl}];
const output=(data,extra=[])=>Response.json({output:[...extra,{content:[{type:"output_text",text:JSON.stringify(data)}]}],usage:{input_tokens:100,output_tokens:60}});
const searchCall={type:"web_search_call",status:"completed",action:{sources:[{url:branch.url},{url:nutritionUrl}]}};
async function exercise(input, {unsupported=false,searchUnavailable=false,privateBeta=false}={}) {
 let handler;const calls=[];
 const database={
  auth:{getUser:async()=>({data:{user:{id:"member"}}})},
  storage:{from:()=>({download:async()=>({data:new Blob(["menu fixture"],{type:"image/jpeg"})})})},
  from(){const query={select:()=>query,eq:()=>query,gte:async()=>({data:[]}),maybeSingle:async()=>({data:null})};return query;},
  async rpc(name){return {data:name==="reserve_ai_usage"?[{reservation_id:"fixture"}]:null};}
 };
 const ai={provider:unsupported?"anthropic":"openai",byok:unsupported,assertCapabilities(o){if(unsupported&&o?.webSearch)throw Error("Unsupported");},modelFor:m=>m,cost:n=>n,monthlyLimit:n=>n,
  async call(body){
   calls.push(body);
   if(body.tools?.length){
    assert.equal(body.tool_choice,"required");
    assert.equal(body.tools[0].type,"web_search");
    if(searchUnavailable)return Response.json({error:"Unavailable"},{status:503});
    return output({branches:[branch],facts},[searchCall]);
   }
   if(body.input[1].content.some(p=>p.type==="input_image"))return output({restaurant:"Fixture Grill",items:["Printed Taco"]});
   return output({options:[dish]});
  }
 };
 vm.runInNewContext(code,{
  ...evidence,...research,PRIVATE_BETA_DEPLOYMENT:privateBeta,
  Deno:{serve:fn=>{handler=fn;},env:{get:name=>name.endsWith("_KEYS")?undefined:"fixture"}},
  createClient:()=>database,requireConditionalMfa:async()=>({ok:true}),requireAdultEligibility:async()=>({ok:true}),
  hostedModel:async()=>"gpt-5.6-luna",resolveAiConnection:async()=>ai,trackedAiCall:({request,call})=>call(request),
  readMenu:async url=>url===branch.url?page:"",Response,Request,Uint8Array,btoa,URL,console
 });
 const reply=await handler(new Request("https://fixture.invalid",{method:"POST",headers:{authorization:"Bearer fixture"},body:JSON.stringify({mode:"restaurant",context:"46140 Fixture Grill",...input})}));
 const data=await reply.json();
 assert.equal(reply.status,200,JSON.stringify(data));
 return {calls,data};
}
for(const privateBeta of [false,true]){
 for(const input of [{},{menuText:"Printed Taco"},{photoPath:"member/coach-menu.jpg"}]){
  const {calls,data}=await exercise(input,{privateBeta});
  assert.equal(calls.filter(c=>c.tools?.some(t=>t.type==="web_search")).length,1,"Every restaurant input must research the menu");
  assert.equal(data.onlineResearchStatus,"sources_found");
  assert.equal(data.restaurantPlan.options[0].title,"Printed Taco");
  assert.equal(data.nutritionReference.url,nutritionUrl);
  if(input.photoPath)assert.ok(calls.some(c=>c.input[1].content.some(p=>p.type==="input_image")),"Menu photos must also be transcribed");
 }
}
const fallback=await exercise({menuText:"Printed Taco"},{searchUnavailable:true});
assert.equal(fallback.data.onlineResearchStatus,"unavailable");
assert.equal(fallback.data.restaurantPlan.options[0].title,"Printed Taco");
const unsupported=await exercise({menuText:"Printed Taco"},{unsupported:true});
assert.equal(unsupported.data.onlineResearchStatus,"unsupported");
assert.equal(unsupported.calls.filter(c=>c.tools?.length).length,0,"Do not switch a BYOK user's provider");
const parsed=research.parseRestaurantResearch({output:[searchCall,{content:[{type:"output_text",text:JSON.stringify({facts:[...facts,{...facts[0],url:"https://fake.example/guess"}]})}]}]});
assert.equal(parsed.facts.length,1);
assert.equal(research.parseRestaurantResearch({output:[]}).status,"not_searched");
assert.ok(research.restaurantResearchHint({kind:"meal",description:"Chicken fajitas from Chuy's restaurant in Noblesville; one tortilla eaten"}));
assert.ok(research.restaurantResearchHint({kind:"meal",description:"Steak",nutrition_estimate:{restaurant:"Fixture Grill"}}));
assert.equal(research.restaurantResearchHint({kind:"meal",description:"Two eggs and coffee"}),"");
assert.ok(estimate.includes("restaurantResearchHint(entry)"));
assert.ok(estimate.includes("searchRestaurantPublic({"));
assert.ok(estimate.includes("applyReviewedPortions(estimate, reviewedPortions)"));
assert.ok(estimate.includes("one tortilla eaten is one tortilla"));
assert.ok(estimate.indexOf("applyRestaurantResearch(estimate, publicResearch)")<estimate.indexOf("const { data: updatedEntry, error: updateError } = await unchangedEntryUpdate"));
console.log("Restaurant search regression: online, menu photo, pasted text, beta, unavailable provider, source validation and named meal estimation.");
