import assert from "node:assert/strict";
import { hostedModel, SAFE_HOSTED_MODEL, validModelId } from "../supabase/functions/_shared/hosted-model.mjs";
const rows = [
 {environment:"production",feature:"default",model:"prod-model"},
 {environment:"beta",feature:"default",model:"beta-model"},
 {environment:"beta",feature:"menu_photo",model:"beta-vision"}
];
function client(data, error = null) {return {from(name) { assert.equal(name,"ai_model_routes"); return {select(){return this},eq(k,v){assert.equal(k,"environment");this.env=v;return this},in(k,features){assert.equal(k,"feature");return Promise.resolve({data:data.filter(r=>r.environment===this.env&&features.includes(r.feature)),error})}}}}}
assert.equal(await hostedModel(client(rows),"production","menu_photo"),"prod-model");
assert.equal(await hostedModel(client(rows),"beta","menu_photo"),"beta-vision");
assert.equal(await hostedModel(client(rows),"beta","meal_estimate"),"beta-model");
assert.equal(await hostedModel(client([],true),"beta","menu_photo"),SAFE_HOSTED_MODEL);
assert.equal(await hostedModel(client([]),"production","default"),SAFE_HOSTED_MODEL);
assert.equal(validModelId("gpt-5.6-luna"),true);
assert.equal(validModelId("https://bad.example"),false);
await assert.rejects(hostedModel(client(rows),"invalid","default"));
console.log("Hosted model routes: environment isolation, feature overrides, default inheritance, outage recovery, validation passed.");
