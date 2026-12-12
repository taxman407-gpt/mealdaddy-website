import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import vm from "node:vm";
import * as evidence from "../supabase/functions/coach-action/menu-evidence.mjs";

const source = readFileSync(new URL("../supabase/functions/coach-action/index.ts", import.meta.url), "utf8");
const code = stripTypeScriptTypes(source.replace(/^import .*;\n/gm, ""));
const branch = {name:"Taco Bell", address:"1552 North State St, Greenfield, IN 46140",
  url:"https://locations.tacobell.com/in/greenfield/1552-north-state-st.html"};
const storeUrl = "https://www.tacobell.com/food";
const page = `<h1>Taco Bell</h1><address>1552 North State St Greenfield, IN (Indiana) 46140</address>
  <a href="${storeUrl}?store=003384">Start your order</a>
  <a href="${storeUrl}/deals-and-combos/cantina-chicken-bowl?store=003384">Cantina Chicken Bowl</a>
  <a href="${storeUrl}/tacos?store=003384">Tacos</a>
  <a href="${storeUrl}/specialties/other-item?store=000999">Other Item</a>`;
assert.deepEqual(evidence.webMenu(page,branch,"46140 Taco Bell").map(item=>item.name), ["Cantina Chicken Bowl"]);
assert.deepEqual(evidence.webMenu(page,{...branch,address:"1017 W Main St, Greenfield, IN 46140"},"46140 Taco Bell"),[]);
assert.deepEqual(evidence.webMenu(page + '<a href="https://www.tacobell.com/food?store=000999">Other store</a>',branch,"46140 Taco Bell"),[]);

const dish = {item_id:0,reference_serving:"one bowl",servings_numerator:1,servings_denominator:1,substitutions:[],
  why:"Test option", calories:400,protein_g:25,carbs_g:30,net_carbs_g:25,fat_g:15,fiber_g:5,confidence:"medium"};
const model = "gpt-5.6-luna";
function response(text, extra=[]) {
  return Response.json({output:[...extra,{content:[{type:"output_text",text:JSON.stringify(text)}]}],usage:{input_tokens:100,output_tokens:60}});
}
async function exercise(input) {
  let handler;
  const calls = [];
  const database = {
    auth:{getUser:async()=>({data:{user:{id:"member"}}})},
    storage:{from:()=>({download:async()=>({data:new Blob(["menu fixture"],{type:"image/jpeg"})})})},
    from() {
      const query = {select:()=>query,eq:()=>query,gte:async()=>({data:[]}),maybeSingle:async()=>({data:null})};
      return query;
    },
    async rpc(name) {
      return {data:name==="reserve_ai_usage"?[{reservation_id:"fixture"}]:null};
    }
  };
  const ai = {provider:"openai",byok:false,assertCapabilities(){},modelFor:m=>m,cost:n=>n,monthlyLimit:n=>n,
    async call(body) {
      calls.push(body);
      // Mirror the provider failure observed at lunch if any stage requests the retired model.
      if (body.model !== model) return Response.json({error:{code:"model_not_found"}},{status:404});
      assert.equal(body.reasoning.effort,"low");
      if (body.tools?.length) return response({branches:[branch]},[{type:"web_search_call",action:{sources:[{url:branch.url}]}}]);
      if (body.input[1].content.some(part=>part.type==="input_image")) return response({restaurant:"Taco Bell",items:["Printed Taco"]});
      return response({options:[dish]});
    }};
  vm.runInNewContext(code,{
    Deno:{serve:fn=>{handler=fn;},env:{get:name=>name.endsWith("_KEYS")?undefined:"fixture"}},
    createClient:()=>database,requireConditionalMfa:async()=>({ok:true}),requireAdultEligibility:async()=>({ok:true}),
    resolveAiConnection:async()=>ai, trackedAiCall:({request,call})=>call(request),
    readMenu:async url=>url===branch.url?page:"",...evidence,
    Response,Request,Uint8Array,btoa,URL,console
  });
  const reply = await handler(new Request("https://fixture.invalid",{method:"POST",headers:{authorization:"Bearer fixture"},
    body:JSON.stringify({mode:"restaurant",context:"46140 Taco Bell",...input})}));
  const data = await reply.json();
  assert.equal(reply.status,200,JSON.stringify(data));
  return {calls,option:data.restaurantPlan.options[0]};
}
const online = await exercise({});
assert.equal(online.option.title,"Cantina Chicken Bowl");
assert.equal(online.option.source_url,branch.url);
assert.equal(online.calls.length,2);
const pasted = await exercise({menuText:"Printed Taco"});
assert.equal(pasted.option.title,"Printed Taco");
assert.equal(pasted.calls.length,1);
const photo = await exercise({photoPath:"member/coach-menu.jpg"});
assert.equal(photo.option.title,"Printed Taco");
assert.ok(photo.calls.every(call=>!call.tools?.length));
console.log("Taco Bell branch lookup, pasted menu and menu photo passed with a simulated provider.");
