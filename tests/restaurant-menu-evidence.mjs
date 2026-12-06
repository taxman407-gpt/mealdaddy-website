import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {webMenu, suppliedMenu, matchChoices, checkedGreenfieldMenu, greenfieldMenuForRequest, pizzaFocusedRequest, pizzaMenuItems, crustReference} from "../supabase/functions/coach-action/menu-evidence.mjs";
import {mealPhotoControls} from "../app/meal-photos.js";

const branch = {name:"Pizza King",address:"237 W Main St, Greenfield, IN 46140",url:"https://example.com/greenfield/menu"};
const menu = `<title>Pizza King Menu</title><h1>Pizza King</h1><address>237 West Main Street, Greenfield, IN 46140</address>
<script type="application/ld+json">{"@type":"Menu","hasMenuItem":[{"@type":"MenuItem","name":"Chef&#39;s Salad"}]}</script>
<span class="item-title">Side Salad</span><p>Other restaurants nearby serve imaginary pasta.</p>`;
const items = webMenu(menu, branch, "46140 Pizza King");
assert.deepEqual(items.map(i=>i.name),["Chef's Salad","Side Salad"]);
assert.deepEqual(webMenu(menu, {...branch,address:"238 W Main St, Greenfield, IN 46140"}, "46140 Pizza King"),[]);
assert.deepEqual(webMenu(menu, branch, "46141 Pizza King"),[]);
assert.deepEqual(webMenu(menu, branch, "46140 Another Restaurant"),[]);
assert.deepEqual(webMenu("<title>Pizza King</title><p>237 West Main Street, Greenfield, IN 46140</p>",branch,"46140 Pizza King"),[]);
assert.deepEqual(matchChoices([{item_id:99,title:"Made up pizza"}],items),[]);
const options = matchChoices([{item_id:1,title:"Imaginary pizza", order:"Imaginary pizza"}, {item_id:1},{item_id:99}],items);
assert.equal(options.length,1);
assert.equal(options[0].title,"Side Salad");
assert.equal(options[0].order,"Side Salad");
assert.equal(options[0].source_url,branch.url);
assert.deepEqual(suppliedMenu(["Printed soup","Printed soup"],"Cafe","photo").map(i=>i.name),["Printed soup"]);

const html = readFileSync(new URL("../app/app.html",import.meta.url),"utf8");
for (const input of html.matchAll(/<input[^>]+type="file"[^>]*>/g)) {
  if (input[0].includes('capture=')) continue;
  const id=input[0].match(/id="([^"]+)"/)[1];
  assert.ok(html.includes('data-camera-for="'+id+'"'),'Missing camera for '+id);
}
const edit=mealPhotoControls({});
assert.match(edit,/name="meal_photos"[^>]+capture="environment"/);
assert.match(edit,/name="meal_photos"[^>]+multiple/);
console.log("Greenfield branch, actual menu names, missing evidence, partial options and photo controls passed.");

const gf = checkedGreenfieldMenu("46140 Pizza King", Date.parse("2026-12-06T18:00Z"));
const crust = gf.findIndex(x=>x.name.includes("Cauliflower Crust"));
assert.ok(crust >= 0);
assert.equal(matchChoices([{item_id:crust,portion:"1 pizza"}],gf)[0].carbs_unverified,true);
assert.match(crustReference("46140 Pizza King",gf).text,/72 g net per whole bare crust/);
assert.deepEqual(checkedGreenfieldMenu("46140 Pizza King",Date.parse("2026-12-14")),[]);
assert.deepEqual(checkedGreenfieldMenu("Pizza King Delphi",Date.parse("2026-12-06")),[]);

const now = Date.parse("2026-12-06T18:00Z");
assert.ok(greenfieldMenuForRequest("Pizza King", [gf[0]], now).some(i => i.name.includes("Cauliflower Crust")));
assert.deepEqual(greenfieldMenuForRequest("46140 Pizza King", [gf[1]], now), [gf[1]]);
assert.deepEqual(greenfieldMenuForRequest("Pizza King", [gf[0]], Date.parse("2026-12-14")), [gf[0]]);
const base = { calories: 800, protein_g: 32, carbs_g: 64, net_carbs_g: 56, fat_g: 38, fiber_g: 8 };
const half = { ...base, item_id: 0, reference_serving: "one 10-inch pizza with cheese and sauce",
  servings_numerator: 1, servings_denominator: 2, substitutions: [] };
const [estimated] = matchChoices([half], items, 28);
assert.equal(estimated.serving, "Half of one 10-inch pizza with cheese and sauce");
for (const [key,value] of Object.entries(base)) assert.equal(estimated[key], value / 2);
assert.deepEqual(matchChoices([half], items, 27), []);
assert.deepEqual(matchChoices([{...half, servings_denominator: 0}], items), []);
const perSlice = [{ ...items[0], name: "Pizza", nutrition: { ...base, calories: 110, carbs_g: 13,
  net_carbs_g: 12, fiber_g: 1, serving: "1/6 of a pizza" } }];
const [threeSlices] = matchChoices([{...half, servings_numerator: 3, servings_denominator: 1}], perSlice, 36);
assert.equal(threeSlices.serving, "3 × 1/6 of a pizza");
assert.equal(threeSlices.net_carbs_g, 36);
assert.equal(threeSlices.evidence_type, "restaurant_published");
const [whole] = matchChoices([{...half, servings_denominator: 1}], items, null);
assert.equal(whole.net_carbs_g, 56);
const [quarter] = matchChoices([{...half, servings_denominator: 4}], items, 14);
assert.equal(quarter.net_carbs_g, 14);
const [modified] = matchChoices([{...half, substitutions: ["Ask about light sauce"]}], perSlice);
assert.equal(modified.net_carbs_g, 28);
assert.equal(modified.evidence_type, "restaurant_estimate");
const [uncertain] = matchChoices([{...half, item_id: crust}], gf, 25);
assert.equal(uncertain.carbs_unverified, true);
assert.match(uncertain.why, /unconfirmed/);

assert.equal(pizzaFocusedRequest("46140 Pizza King", gf), false);
assert.equal(pizzaFocusedRequest("46140 Pizza King. Is there any pizza, or a portion of a pizza, that fits my preferences?", gf), true);
assert.equal(pizzaFocusedRequest("46140 Pizza King. Any pizza or a salad that fits?", gf), false);
const pizzas = pizzaMenuItems(gf);
assert.ok(pizzas.some(i=>i.name==="Royal Feast") && pizzas.some(i=>i.name.includes("Cauliflower Crust")));
assert.ok(!pizzas.some(i=>i.name.includes("Salad")));
assert.deepEqual(matchChoices([{...half,item_id:crust}],gf,0),[]);
