import assert from 'node:assert/strict';
import { mealPhotoPaths, withAfterPhoto, photoMetadata } from '../app/meal-photos.js';
import { validatedMealPhotoPaths } from '../supabase/functions/_shared/meal-photo-paths.mjs';

const before = 'tester/before.jpg';
const other = 'tester/another-angle.jpg';
const after = 'tester/leftovers.jpg';
const photos = { photo_path: before, photo_paths: [before, after, other] };
const prior = { calories: 240, carbs_g: 24, ...photos };
const estimate = { ...prior, calories: 120, carbs_g: 12,
  leftover_adjustment: { overall_percent_eaten: 50, original_estimate: prior },
  saved_portion_basis: { percentage: 100, estimate: prior } };
const attached = withAfterPhoto(estimate, after);

for (const snapshot of [attached, attached.leftover_adjustment.original_estimate, attached.saved_portion_basis.estimate]) {
  assert.equal(snapshot.after_photo_path, after);
  assert.deepEqual(mealPhotoPaths(snapshot), [before, other]);
  assert.deepEqual(validatedMealPhotoPaths(snapshot, 'tester'), [before, other]);
  assert.deepEqual(photoMetadata(snapshot), { photo_path: before, photo_paths: [before, other], after_photo_path: after });
}
assert.deepEqual(mealPhotoPaths(prior), [before, after, other], 'Legacy additional photos keep their role until explicitly designated.');
assert.equal(attached.carbs_g, 12);
assert.equal(attached.leftover_adjustment.original_estimate.carbs_g, 24);
const afterOnly = withAfterPhoto({ calories: 120 }, after);
assert.deepEqual(validatedMealPhotoPaths(afterOnly, 'tester'), []);
assert.deepEqual(photoMetadata(afterOnly), {after_photo_path: after});
assert.throws(() => validatedMealPhotoPaths({...photos, after_photo_path: 'other/private.jpg'}, 'tester'));
assert.throws(() => validatedMealPhotoPaths({...photos, after_photo_path: 'tester/../other/private.jpg'}, 'tester'));
console.log('After-photo roles survive edits and undo, retain nutrition, and are excluded from original-meal image inputs.');

import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';

const source = readFileSync('supabase/functions/adjust-leftovers/index.ts', 'utf8').replace(/^import .*;\n/gm, '');
const script = new vm.Script(stripTypeScriptTypes(source, { mode: 'strip' }));
async function compare({ requested = after, missingBefore = false, legacy = false } = {}) {
  const downloads = [], removed = [];
  let handler, providerInput;
  const row = { id: 'meal', kind: 'meal', status: 'estimated', description: 'Pizza slices',
    nutrition_estimate: legacy ? prior : attached };
  const query = {select() {return this;}, eq() {return this;}, maybeSingle: async () => ({ data: row })};
  const admin = {
    auth: { getUser: async () => ({data:{user:{id:'tester'}}}) },
    from: () => query,
    storage: { from: () => ({
      download: async path => {
        downloads.push(path);
        return missingBefore && path !== requested ? { error: 'missing' } : {data: new Blob([path], {type:'image/jpeg'})};
      },
      remove: async paths => {removed.push(...paths); return {};}
    }) },
    rpc: async () => ({data:[{reservation_id:'test'}]})
  };
  script.runInNewContext({
    Deno:{ env:{get:()=>'fixture'}, serve: fn => {handler = fn;} }, crypto:webcrypto, Response, TextEncoder, btoa,
    createClient:()=>admin, requireAdultEligibility:async()=>({ok:true}), requireConditionalMfa:async()=>({ok:true}),
    resolveAiConnection:async()=>({membership:{status:'active'},modelFor:()=> 'test',monthlyLimit:x=>x,cost:()=>1}),
    trackedAiCall:async ({request}) => {
      providerInput = request.input[1].content;
      return Response.json({output:[{content:[{type:'output_text',text:JSON.stringify({overall_percent_eaten:50})}]}]});
    }
  });
  const response = await handler(new Request('https://example.test/compare', {method:'POST',headers:{authorization:'Bearer synthetic'},
    body:JSON.stringify({entryId:'meal',photoPath:requested})}));
  return {status:response.status, body:await response.json(), downloads, removed, providerInput};
}
const comparison = await compare();
assert.equal(comparison.status, 200);
assert.deepEqual(comparison.downloads, [after, before]);
assert.deepEqual(comparison.removed, []);
assert.equal(comparison.body.comparedWithOriginal,true);
const pictures = Array.from(comparison.providerInput).filter(x => x.type === 'input_image');
assert.deepEqual(pictures.map(x => Buffer.from(x.image_url.split(',')[1], 'base64').toString()), [before, after]);
const stale = await compare({requested:other});
assert.equal(stale.status,409);
assert.deepEqual(stale.downloads,[]);
const unavailable = await compare({missingBefore:true});
assert.equal(unavailable.status,422);
assert.equal(unavailable.providerInput,undefined);
const temporary = 'tester/leftover-scan-old-client.jpg';
const oldClient = await compare({requested:temporary, legacy:true});
assert.equal(oldClient.status,200);
assert.deepEqual(oldClient.removed,[temporary]);
console.log('Before/after comparison sends the correct two images, keeps the saved after photo, and cleans up legacy temporary uploads.');

// An older pizza review could contain 50% overall and 0% for its only item.
const appSource = readFileSync('app/app.js', 'utf8');
const start = appSource.indexOf('$("#leftover-review-form").addEventListener("submit",');
const end = appSource.indexOf('$("#ledger-list").addEventListener("click",', start);
let applyReview, stored;
const pizza = { id:'pizza', description:'Two pizza slices', nutrition_estimate:{
  calories:700, net_carbs_g:36, components:[{name:'Pizza', calories:700, net_carbs_g:36}]
}};
const ui = selector => selector === '#leftover-review-form'
  ? {addEventListener(_event, fn) {applyReview = fn;}}
  : {value:'50',textContent:'',disabled:false};
const update = {update(change){stored=change.nutrition_estimate;return this;},eq(){return this;},select(){return this;},maybeSingle:async()=>({data:{id:'pizza'}})};
vm.runInNewContext(appSource.slice(start,end), {
  $:ui, state:{leftoverEntryId:'pizza',leftoverAnalysis:{confidence:'medium'}}, leftoverSaving:false,
  entryById:()=>pizza, originalEstimateForAdjustment:e=>structuredClone(e), clampPercent:Number,
  roundNutrition:x=>Math.round(x*10)/10, leftoverNutritionFields:['calories','net_carbs_g'],
  document:{querySelectorAll:()=>[{value:'0',dataset:{leftoverComponent:'0'}}]},
  supabase:{from:()=>update},user:{id:'test'},closeLeftoverAdjustment(){},removeSavedDraft(){},refreshLedgerAfterSave(){},toast(){}
});
await applyReview({preventDefault(){},currentTarget:{querySelector:()=>({disabled:false})}});
assert.equal(stored.leftover_adjustment.component_percentages[0].percent_eaten,50);
assert.equal(stored.calories,350);
assert.equal(stored.net_carbs_g,18);
assert.equal(stored.components[0].calories,350);
assert.equal(pizza.nutrition_estimate.calories,700);
console.log('A reviewed 50% single-item pizza scales both the item and total once, even with an older 0% item draft.');

const renderStart = appSource.indexOf('function renderLeftoverReview(');
const renderEnd = appSource.indexOf('$("#leftover-overall-percent").addEventListener', renderStart);
for (const [proposed, confidence, expected] of [[null, 'low', ''], [0, 'low', ''], [0, 'high', 0], [50, 'medium', 50]]) {
  const fields = new Map();
  const getField = selector => {
    if (!fields.has(selector)) fields.set(selector, { focus(){} });
    return fields.get(selector);
  };
  const context = { $:getField, originalEstimateForAdjustment:x=>x, clampPercent:Number,
    leftoverPercentEntered:false, entry:{nutrition_estimate:{}}, analysis:{overall_percent_eaten:proposed, confidence} };
  vm.runInNewContext(appSource.slice(renderStart,renderEnd)+'\nrenderLeftoverReview(entry,analysis);',context);
  assert.equal(getField('#leftover-overall-percent').value, expected);
}
console.log('Indeterminate comparisons require a portion; a confident estimate that nothing was eaten preserves a real zero.');

const compareDraft = vm.runInNewContext('('+appSource.match(/^function matchesPortionDraft\([^]*?^}/m)[0]+')');
const snapshot = JSON.stringify({calories:700, components:[{name:'Pizza',carbs_g:36}],after_photo_path:after});
assert.equal(compareDraft(snapshot,{after_photo_path:after,components:[{carbs_g:36,name:'Pizza'}],calories:700}),true);
assert.equal(compareDraft(snapshot,{after_photo_path:other,components:[{carbs_g:36,name:'Pizza'}],calories:700}),false);
assert.equal(compareDraft('invalid',{}),false);
console.log('Reopening a photo review tolerates JSONB key order while still detecting a different meal or image.');
