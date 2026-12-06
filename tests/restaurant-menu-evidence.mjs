import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {webMenu, suppliedMenu, matchChoices, checkedGreenfieldMenu, crustReference} from "../supabase/functions/coach-action/menu-evidence.mjs";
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
