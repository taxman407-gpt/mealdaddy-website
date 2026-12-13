import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import {normalizeRestaurantPlan} from "../app/restaurant-plan.js";
const html=readFileSync("app/app.html","utf8"), js=readFileSync("app/app.js","utf8"), sw=readFileSync("app/service-worker.js","utf8");
const coach=html.slice(html.indexOf('<form id="coach-action-form"'),html.indexOf('<section class="quick-log-card"'));
assert.ok(coach.includes('id="coach-photo-input"'));
assert.ok(coach.includes('id="restaurant-menu-text"'));
assert.ok(!coach.includes("restaurant-meal-photo"));
assert.ok(!js.includes("restaurant-meal-photo"));
assert.ok(!js.includes("data-log-restaurant-option"));
assert.ok(html.includes('id="restaurant-entry-guidance"'));
assert.ok(html.includes('id="photo-input"'));
assert.ok(html.includes('id="leftover-photo-input"'));
assert.ok(js.includes("mealPhotoControls(estimate)"));
assert.ok(js.includes("Choose meal"));
assert.ok(sw.includes("./app.js?v="+html.match(/\.\/app\.js\?v=([^"]+)/)[1]));
assert.ok(sw.includes("./restaurant-plan.js?v="+js.match(/\.\/restaurant-plan\.js\?v=([^"]+)/)[1]));
const choices=Array.from({length:6},(_,i)=>({title:"Dish "+i}));
assert.equal(normalizeRestaurantPlan({options:choices}).options.map(o=>o.label).join(","),"A,B,C,D,E");
assert.equal(normalizeRestaurantPlan({options:choices.slice(0,4)}).options.length,4);
assert.equal(normalizeRestaurantPlan({options:choices.slice(0,2)}).options.length,2);
const start=js.indexOf("  const reviewButton = event.target.closest('[data-review-restaurant-option]');");
const end=js.indexOf("\n});",start);
assert.ok(start>=0&&end>start);
const review=js.slice(start,end);
assert.ok(!review.includes("supabase")&&!review.includes(".insert("));
function exercise(existing="",photo=null,busy=false,index="4") {
 const elements={"#quick-entry":{value:existing},"#meal-label":{value:"Breakfast"},"#coach-action-form":{hidden:false},"#restaurant-entry-guidance":{focus(){ctx.focused=true}}};
 const state={restaurantPlan:{options:choices.slice(0,5)},photo};
 const ctx={$:id=>elements[id],state,quickLogSubmitting:busy,restaurantQuickContext:null,
  restaurantOptionToLedgerEntry:(_plan,opt)=>({description:opt.title,nutrition_estimate:{restaurant:"Fixture Grill",restaurant_order:opt.title}}),
  photoMetadata:n=>n,defaultMealLabel:()=>"Lunch",resetQuickEntryDate(){ctx.reset=true},
  showAppView(v){ctx.view=v},saveQuickDraft(){ctx.saved=true},toast(v){ctx.toastText=v},
  event:{target:{closest:()=>({dataset:{reviewRestaurantOption:index}})}}};
 vm.runInNewContext("(function(){"+review+"})()",ctx);
 return {ctx,elements};
}
const good=exercise();
assert.equal(good.elements["#quick-entry"].value,"Dish 4");
assert.equal(good.elements["#meal-label"].value,"Lunch");
assert.equal(good.ctx.restaurantQuickContext.restaurant_order,"Dish 4");
assert.equal(good.ctx.view,"log");
assert.ok(good.ctx.saved&&good.ctx.focused&&good.ctx.reset);
for(const input of [["Existing draft",null,false],["",{},false],["",null,true],["",null,false,"99"]]){
 const blocked=exercise(...input);
 assert.equal(blocked.elements["#quick-entry"].value,input[0]);
 assert.equal(blocked.ctx.view,undefined);
 assert.equal(blocked.ctx.saved,undefined);
}
console.log("Three to five choices; selected order opens a protected meal draft; meal-photo controls remain in Log and Edit.");
