import {trackedAiCall} from "../supabase/functions/_shared/processing-metrics.mjs";
import { validatedMealPhotoPaths } from "../supabase/functions/_shared/meal-photo-paths.mjs";
import {createSponsoredBetaConnection} from "../supabase/functions/_shared/beta-sponsored-provider.mjs";
import {sealByokCredentials, openByokCredentials} from "../supabase/functions/_shared/byok-cloud-vault.mjs";
import { lifetimeAccess } from "../supabase/functions/_shared/membership-policy.mjs";
import { byokRequestsEnabled, validateByok, callByokProvider } from "../supabase/functions/_shared/byok-provider.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import vm from "node:vm";
import { webcrypto } from "node:crypto";
import { gatePhotoComponents } from "../supabase/functions/_shared/photo-review.mjs";
import { applyComponentTotals } from "../supabase/functions/_shared/nutrition-reconciliation.mjs";
import * as contract from "../supabase/functions/_shared/estimate-edit-contract.mjs";

const source = stripTypeScriptTypes(readFileSync(new URL('../supabase/functions/estimate-entry/index.ts', import.meta.url), 'utf8').replace(/^import .*;\n/gm, ''), { mode: 'strip' });
// Enforce the separately deployed RPC contract. An unconditional reservation mock
// previously let out-of-range BYOK/sponsor budget requests appear successful.
const reservationSql = readFileSync(new URL('../supabase/migrations/20261004220000_recipe_recreation_beta.sql', import.meta.url), 'utf8');
const maximumMonthlyAllowance = Number(reservationSql.match(/requested_monthly_limit_micros\s*>\s*(\d+)/)?.[1]);
const minimumReservation = Number(reservationSql.match(/requested_reserved_micros\s*<\s*(\d+)/)?.[1]);
assert.equal(maximumMonthlyAllowance, 3_000_000);
assert.equal(minimumReservation, 1);
const owner = '00000000-0000-4000-8000-000000000001';
const baseNutrients = Object.fromEntries(contract.nutrientFields.map((field) => [field, 0]));
function component(name, calories, extras = {}) { return { ...baseNutrients, name, calories, evidence_type: 'description_estimate', confidence: 'medium', inflammation_score: 3, inflammation_impact: 'neutral', inflammation_note: 'Test estimate.', ...extras }; }
function answer(components) { return { ...baseNutrients, components, entry_description: 'Synthetic meal', photo_quality: { suitable: true, reason: '' }, photo_description: '', description_reconciliation_note: '', label_detected: false, label_food: {}, inflammation_score: 3, inflammation_summary: 'Test estimate.', confidence: 'medium', note: 'Synthetic fixture.' }; }
async function exercise({ description = '1 oz vinaigrette', metadata = {}, kind = 'meal', status = 'pending_estimate', response = answer([component('1 oz vinaigrette', 45)]), providerOutput, providerTruncated = false, providerStatus = 200, stale = false, mfa = true, adult = true, ownRow = true, body = {}, authorization = true, plan = "core", membershipStatus = 'active', grant = null, license = null, enableByok = false, liveDeviceByok, hostedConfigured = true, cloudEnabled = false, cloudRecord = null, masterSecret = "", sponsorEnabled=false, sponsorAllowed=true, monthlyUsed = 0, dailyCalls = 0, inProgress = false, aiEnabled = true } = {}) {
  let handler;
  let providerCalls = 0, photoDownloads = 0, writes = 0, settlements = 0;
  let submitted;
  const reservationRequests = [], settlementRequests = [];
  const row = { id: 'fixture-entry', user_id: ownRow ? owner : 'unrelated-member', description, kind, status, nutrition_estimate: structuredClone(metadata) };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  function builder(table) {
    let patch = null;
    const filters = [];
    const q = {
      select() { return q; },
      insert() { return q; },
      update(value) { patch = value; return q; },
      eq(key, value) { filters.push([key, key === 'nutrition_estimate' ? JSON.parse(value) : value]); return q; },
      is(key, value) { filters.push([key, value]); return q; },
      gte() { return q; },
      then(resolve, reject) { return Promise.resolve(table === 'ai_usage_events' ? { data: monthlyUsed ? [{ estimated_cost_micros: monthlyUsed }] : [], error: null } : { data: null, error: null }).then(resolve, reject); },
      async maybeSingle() {
        if (table === 'byok_cloud_credentials') return {data:cloudRecord,error:null};
        if (table === 'lifetime_licenses') return {data:license,error:null};
        if (table === 'subscriptions') return { data: { plan_key: plan, status: membershipStatus }, error: null };
        if (table === 'complimentary_access_grants') return { data: grant, error: null };
        if (table !== 'ledger_entries') throw new Error('Unexpected table: ' + table);
        if (!filters.every(([key, value]) => same(row[key], value))) return { data: null, error: null };
        if (patch) { Object.assign(row, structuredClone(patch)); writes += 1; return { data: { id: row.id }, error: null }; }
        return { data: structuredClone(row), error: null };
      }
    };
    return q;
  }
  const client = {
    auth: { async getUser() { return { data: { user: { id: owner, email: 'synthetic@example.test' } }, error: null }; } },
    from: builder,
    storage: { from() { return { async download() { photoDownloads += 1; return { data: new Blob(['fixture'], { type: 'image/jpeg' }), error: null }; } }; } },
    async rpc(name, parameters) {
      if (name === 'reserve_beta_sponsored_request') return {data:sponsorAllowed,error:null};
      if (name === 'reserve_ai_usage') {
        reservationRequests.push(parameters);
        let message;
        if (parameters.requested_reserved_micros < minimumReservation || parameters.requested_reserved_micros > 250_000 || parameters.requested_monthly_limit_micros < 1 || parameters.requested_monthly_limit_micros > maximumMonthlyAllowance || parameters.requested_daily_call_limit < 1 || parameters.requested_daily_call_limit > 50) message = 'Invalid AI allowance request';
        else if (!aiEnabled) message = 'AI_PAUSED';
        else if (inProgress) message = 'AI_REQUEST_IN_PROGRESS';
        else if (monthlyUsed + parameters.requested_reserved_micros > parameters.requested_monthly_limit_micros) message = 'AI_MONTHLY_LIMIT';
        else if (dailyCalls >= parameters.requested_daily_call_limit) message = 'AI_DAILY_LIMIT';
        return message ? { data: null, error: { message } } : { data: [{ reservation_id: 'fixture-reservation' }], error: null };
      }
      if (name === 'settle_ai_usage') { settlements += 1; settlementRequests.push(parameters); }
      return { data: true, error: null };
    }
  };
  const context = {
    trackedAiCall, PRIVATE_BETA_DEPLOYMENT:false, validatedMealPhotoPaths, ...contract, applyComponentTotals, gatePhotoComponents, openByokCredentials, byokRequestsEnabled, validateByok, callByokProvider, lifetimeAccess,
    createClient: () => client,
    requireAdultEligibility:async()=>adult?({ok:true}):({ok:false,status:403,error:"Adult confirmation required"}),requireConditionalMfa: async () => mfa ? { ok: true } : { ok: false, status: 403, error: 'MFA required.' },
    Deno: { env: { get(name) { if(name === 'ENABLE_LIVE_BYOK') return liveDeviceByok; if(name === 'ENABLE_BYOK_CLOUD') return cloudEnabled ? 'true' : 'false'; if(name === 'BYOK_VAULT_MASTER_KEY') return masterSecret; if(name === 'ENABLE_BYOK') return enableByok ? 'true' : 'false'; if(name === 'OPENAI_API_KEY' && !hostedConfigured) return undefined; return name === 'SUPABASE_URL' ? 'https://synthetic.example.test' : name === 'SUPABASE_PUBLISHABLE_KEYS' ? '{}' : 'test-value'; } }, serve(fn) { handler = fn; } },
    AbortSignal, crypto: webcrypto, TextEncoder, Uint8Array, Response, Request, Blob, URL, btoa, atob,
    fetch: async (url, options) => {
      assert.ok(['https://api.openai.com/v1/responses','https://api.anthropic.com/v1/messages','https://generativelanguage.googleapis.com/v1beta/models/explicit-sponsored-gemini-model:generateContent'].includes(url));
      providerCalls += 1;
      submitted = JSON.parse(options.body);
      if (providerStatus !== 200) return Response.json({error:"private provider diagnostics"}, {status:providerStatus});
      if (stale) { row.description = 'A newer saved edit'; row.nutrition_estimate = { input_authority: 'edited_text', edit_revision: 'new-revision' }; }
      const text = providerOutput ?? JSON.stringify(response);
      if(url.includes("anthropic")) return Response.json({content:[{type:"text",text}],stop_reason:providerTruncated?'max_tokens':'end_turn',usage:{input_tokens:100,output_tokens:100}});
      if(url.includes("generativelanguage.googleapis.com")) return Response.json({candidates:[{content:{parts:[{text}]},finishReason:providerTruncated?'MAX_TOKENS':'STOP'}],usageMetadata:{promptTokenCount:100,candidatesTokenCount:100}});
      return new Response(JSON.stringify({ usage: { input_tokens: 100, output_tokens: 100 }, output: [{ content: [{ type: 'output_text', text }] }] }), { status: 200 });
    }
  };
  context.createSponsoredBetaConnection = options => createSponsoredBetaConnection({...options,env:name=>({ENABLE_SPONSORED_BETA:String(sponsorEnabled),BETA_ANTHROPIC_API_KEY:"synthetic-sponsor-key",BETA_ANTHROPIC_MODEL:"explicit-sponsored-model",BETA_GEMINI_API_KEY:"synthetic-gemini-sponsor-key",BETA_GEMINI_MODEL:"explicit-sponsored-gemini-model"})[name],fetchImpl:context.fetch});
  context.callByokProvider = (credentials, request) => callByokProvider(credentials, request, context.fetch);
  vm.runInNewContext(source, context);
  const result = await handler(new Request('https://synthetic.example.test/estimate-entry', { method: 'POST', headers: authorization ? { authorization: 'Bearer synthetic-not-a-real-token', 'content-type': 'application/json' } : { 'content-type': 'application/json' }, body: JSON.stringify({ entryId: row.id, ...body }) }));
  const persisted = await client.from('ledger_entries').select('id,status,nutrition_estimate').eq('id',row.id).eq('user_id',owner).maybeSingle();
  return { status: result.status, payload: await result.json(), row, persistedRow: persisted.data, providerCalls, photoDownloads, writes, settlements, submitted, reservationRequests, settlementRequests };
}

let r = await exercise();
assert.equal(r.status, 200);
assert.equal(r.row.nutrition_estimate.calories, 45);
assert.equal(r.row.nutrition_estimate.components.length, 1);
assert.equal(r.photoDownloads, 0);
assert.match(r.submitted.input[1].content[0].text, /No image was supplied/);
assert.deepEqual(r.submitted.text.format.schema.components, undefined);
assert.deepEqual(r.submitted.text.format.schema.properties.components.items.properties.evidence_type.enum, ['description_estimate']);
assert.equal(r.row.description, '1 oz vinaigrette');

r = await exercise({ description: '50% salad with chicken, no dressing', metadata: { input_authority: 'edited_text', edit_revision: 'edit-2', photo_path: `${owner}/old-photo.jpg`, calories: 999, components: [component('OLD dressing', 999)] }, response: answer([component('Greens', 100), component('Chicken', 300, { protein_g: 50 })]), body: { itemizeExisting: true } });
assert.equal(r.status, 200);
assert.equal(r.row.nutrition_estimate.calories, 200);
assert.equal(r.row.nutrition_estimate.protein_g, 25);
assert.equal(r.row.nutrition_estimate.components.length, 2);
assert.equal(r.row.nutrition_estimate.edit_revision, 'edit-2');
assert.equal(r.photoDownloads, 0);
assert.ok(!JSON.stringify(r.submitted).includes('OLD dressing'));
assert.ok(!r.submitted.input[1].content[0].text.includes('50%'));
assert.equal(r.row.description, '50% salad with chicken, no dressing');

r = await exercise({ stale: true });
assert.equal(r.status, 409);
assert.equal(r.payload.code, 'ENTRY_CHANGED');
assert.equal(r.writes, 0);
assert.equal(r.row.description, 'A newer saved edit');
assert.equal(r.settlements, 1);

r = await exercise({ response: { ...answer([component('Invented salad', 100, { evidence_type: 'photo_estimate' })]), photo_description: 'Salad is visible.' } });
assert.equal(r.status, 502);
assert.equal(r.writes, 0);
assert.equal(r.row.status, 'pending_estimate');

r = await exercise({ status: 'estimated', metadata: { calories: 123, source: 'saved_food' } });
assert.equal(r.status, 200);
assert.equal(r.payload.alreadyEstimated, true);
assert.equal(r.payload.estimate.calories, 123);
assert.equal(r.providerCalls, 0);

r = await exercise({ description: 'Meal photo', metadata: { photo_path: `${owner}/photo.jpg` }, response: { ...answer([component('Visible meal', 400, { evidence_type: 'photo_estimate' })]), photo_description: 'A meal is visible.', entry_description: 'Visible meal' } });
assert.equal(r.status, 200);
assert.equal(r.photoDownloads, 1);
assert.equal(r.row.description, 'Meal photo');
assert.equal(r.row.nutrition_estimate.calories, 0);
assert.equal(r.row.nutrition_estimate.photo_review[0].name, 'Visible meal');
assert.equal(r.submitted.input[1].content[1].type, 'input_image');

r = await exercise({ description: '3 eggs', metadata: { photo_path: `${owner}/photo.jpg` }, response: { ...answer([component('3 eggs', 210, { confirmation_required: false }), component('Sweet tea', 180, { evidence_type: 'photo_estimate', confirmation_required: true })]), photo_description: 'Eggs and a possible drink.', entry_description: 'Eggs and sweet tea' } });
assert.equal(r.status, 200);
assert.equal(r.row.description, '3 eggs');
assert.equal(r.row.nutrition_estimate.calories, 210);
assert.equal(r.row.nutrition_estimate.photo_review[0].name, 'Sweet tea');
r = await exercise({ description: '3 eggs; Diet Dr Pepper, 2 oz', metadata: { input_authority: 'edited_text', edit_revision: 'reviewed', photo_path: `${owner}/photo.jpg` }, response: answer([component('3 eggs', 210), component('Diet Dr Pepper, 2 oz', 0)]) });
assert.equal(r.photoDownloads, 0);
assert.equal(r.row.nutrition_estimate.calories, 210);
assert.equal(r.row.description, '3 eggs; Diet Dr Pepper, 2 oz');

r = await exercise({ description: 'Meal photo', metadata: { photo_path: `${owner}/blurred.jpg` }, response: { ...answer([component('Unknown food', 400)]), photo_quality: { suitable: false, reason: 'Retake this blurred photo in brighter light.' } } });
assert.equal(r.status, 422);
assert.equal(r.payload.code, 'PHOTO_UNSUITABLE');
assert.equal(r.writes, 0);
assert.equal(r.settlements, 1);

r = await exercise({plan:'byo',enableByok:true,hostedConfigured:false,body:{byok:{provider:'openai',model:'explicit-test-model',key:'synthetic-key-no-secret'}}});
assert.equal(r.status,200);
assert.equal(r.row.nutrition_estimate.ai_provider,'openai');
assert.equal(r.row.nutrition_estimate.ai_model,'explicit-test-model');
assert.equal(r.row.nutrition_estimate.ai_billing,'user_provider_account');
assert(!JSON.stringify(r.row).includes('synthetic-key-no-secret'));
r = await exercise({plan:'byo',enableByok:true});
assert.equal(r.status,422);assert.equal(r.providerCalls,0);
r = await exercise({plan:'byo',enableByok:false,body:{byok:{provider:'openai',model:'explicit-test-model',key:'synthetic-key-no-secret'}}});
assert.equal(r.status,503);assert.equal(r.providerCalls,0);
r = await exercise({plan:'byo',enableByok:true,body:{byok:{provider:'best_value',model:'explicit-test-model',key:'synthetic-key-no-secret'}}});
assert.equal(r.status,400);assert.equal(r.providerCalls,0);

for (const config of [{ mfa: false }, { ownRow: false }, { authorization: false }]) {
  r = await exercise(config);
  assert.equal(r.status, !config.authorization && config.authorization !== undefined ? 401 : config.mfa === false ? 403 : 404);
  assert.equal(r.providerCalls, 0);
  assert.equal(r.writes, 0);
}
console.log('Estimator runtime: nine isolated replacement, image-evidence, portion, concurrency, idempotency, and security scenarios passed.');

const masterSecret = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
const cloudRecord = await sealByokCredentials(owner, {provider:"openai",model:"synthetic-model",key:"synthetic-key-never-persist"}, masterSecret);
r = await exercise({plan:"byo",enableByok:true,cloudEnabled:true,cloudRecord,masterSecret,hostedConfigured:false,body:{byok:{storage:"cloud"}}});
assert.equal(r.status,200);
assert.equal(r.providerCalls,1);
assert.equal(r.submitted.model,"synthetic-model");
assert.ok(!JSON.stringify(r.row).includes("synthetic-key-never-persist"));
for (const options of [{cloudEnabled:false},{cloudRecord:null},{masterSecret:btoa("x".repeat(32))}]) {
 r = await exercise({plan:"byo",enableByok:true,cloudEnabled:true,cloudRecord,masterSecret,hostedConfigured:false,body:{byok:{storage:"cloud"}},...options});
 assert.ok([422,503].includes(r.status));
 assert.equal(r.providerCalls,0);
 assert.equal(r.writes,0);
}
console.log("Cloud estimator: selected encrypted key, missing/disabled/wrong-key rejection, no hosted fallback or key persistence passed.");

for(const [provider,model] of [['anthropic','explicit-sponsored-model'],['gemini','explicit-sponsored-gemini-model']]) {
 r = await exercise({description:'Synthetic chicken and vegetables',response:answer([component('Chicken',240,{protein_g:40}),component('Vegetables',60,{protein_g:2,fiber_g:4})]),hostedConfigured:false,sponsorEnabled:true,body:{byok:{storage:'beta_sponsor',provider}}});
 assert.equal(r.status,200);assert.equal(r.payload.ok,true);assert.equal(r.providerCalls,1);
 assert.equal(r.writes,1);assert.equal(r.row.status,'estimated');
 assert.equal(r.row.nutrition_estimate.calories,300);
 assert.equal(r.row.nutrition_estimate.protein_g,42);
 assert.equal(r.row.nutrition_estimate.fiber_g,4);
 assert.equal(r.row.nutrition_estimate.ai_billing,'beta_sponsor');
 assert.equal(r.row.nutrition_estimate.ai_provider,provider);
 assert.equal(r.row.nutrition_estimate.ai_model,model);
 assert.equal(r.payload.remainingBudgetMicros,null);
 assert.notEqual(r.persistedRow,r.row);
 assert.equal(r.persistedRow.status,'estimated');
 assert.deepEqual(r.persistedRow.nutrition_estimate,r.row.nutrition_estimate);
 assert.ok(!JSON.stringify(r.persistedRow).includes('synthetic-sponsor-key'));
 assert.ok(!JSON.stringify(r.persistedRow).includes('synthetic-gemini-sponsor-key'));
 if(provider==='gemini') {
  assert.equal(r.submitted.generationConfig.responseMimeType,'application/json');
  assert.ok(r.submitted.generationConfig.responseJsonSchema.required.includes('protein_g'));
  assert.equal(r.submitted.contents[0].role,'user');
 }
 for(const failure of [{providerOutput:'{"calories":',providerTruncated:true},{providerOutput:''}]) {
  const metadata={input_authority:'edited_text',edit_revision:'retry-fixture'};
  const failed=await exercise({...failure,metadata,hostedConfigured:false,sponsorEnabled:true,body:{byok:{storage:'beta_sponsor',provider}}});
  assert.equal(failed.providerCalls,1);assert.equal(failed.status,502);
  assert.notEqual(failed.payload.ok,true);assert.equal(failed.writes,0);
  assert.equal(failed.persistedRow.status,'pending_estimate');
  assert.deepEqual(failed.persistedRow.nutrition_estimate,metadata);
 }
}
for(const options of [{sponsorEnabled:false},{sponsorAllowed:false},{body:{byok:{storage:'beta_sponsor',provider:'anthropic',key:'personal-key'}}}]){
 r = await exercise({hostedConfigured:false,sponsorEnabled:true,body:{byok:{storage:'beta_sponsor',provider:'anthropic'}},...options});
 assert.ok(r.status>=400);assert.equal(r.providerCalls,0);assert.equal(r.writes,0);
}
console.log('Sponsored estimator: Claude/Gemini persisted results, fresh reads, sponsor billing, truncated/empty output rejection, no key persistence, disabled/denied/ambiguous funding blocked.');

// Explicit photo review analyzes all attached views once, retaining the restaurant context.
const photos = [`${owner}/front.jpg`, `${owner}/side.jpg`];
r = await exercise({description:'50% grilled chicken, no sauce', metadata:{input_authority:'edited_text', analyze_photos:true, photo_path:photos[0], photo_paths:photos, restaurant:'Fixture Cafe', substitutions:['no sauce']}, response:answer([component('Chicken',400,{protein_g:60,evidence_type:'photo_estimate',confirmation_required:false})])});
assert.equal(r.status,200);
assert.equal(r.photoDownloads,2);
assert.equal(r.submitted.input[1].content.filter(item=>item.type==='input_image').length,2);
assert.equal(r.row.nutrition_estimate.calories,200);
assert.equal(r.row.nutrition_estimate.protein_g,30);
assert.deepEqual(r.row.nutrition_estimate.photo_paths,photos);
assert.equal(r.row.nutrition_estimate.restaurant,'Fixture Cafe');
assert.deepEqual(r.row.nutrition_estimate.substitutions,['no sauce']);
assert.equal(r.row.nutrition_estimate.analyze_photos,undefined);
assert.equal(r.writes,1);
assert.match(JSON.stringify(r.submitted),/count them once/);
r = await exercise({metadata:{input_authority:'edited_text',photo_paths:photos}});
assert.equal(r.photoDownloads,0);
assert.deepEqual(r.row.nutrition_estimate.photo_paths,photos);
for(const paths of [['other-user/private.jpg'],Array.from({length:5},(_,i)=>`${owner}/${i}.jpg`),[`${owner}/../private.jpg`]]) {
 r=await exercise({metadata:{photo_paths:paths,analyze_photos:true}});
 assert.equal(r.status,400); assert.equal(r.photoDownloads,0); assert.equal(r.providerCalls,0); assert.equal(r.writes,0);
}
console.log('Multiple meal photos: private paths, four-photo cap, one meal/portion, text-only edits and restaurant context passed.');

const ageDenied = await exercise({adult:false});
assert.equal(ageDenied.status,403);
assert.equal(ageDenied.providerCalls,0);

// The real reservation contract must allow each selected external route without
// charging hosted usage, while retaining the current shared-account boundary.
const personalConnection = { provider: 'openai', model: 'explicit-test-model', key: 'synthetic-key-no-secret' };
const externalConnections = [
  personalConnection,
  { provider: 'anthropic', model: 'explicit-sponsored-model', key: 'synthetic-key-no-secret' },
  { provider: 'gemini', model: 'explicit-sponsored-gemini-model', key: 'synthetic-key-no-secret' },
  { storage: 'beta_sponsor', provider: 'anthropic' },
  { storage: 'beta_sponsor', provider: 'gemini' }
];
const externalOptions = { plan: 'byo', enableByok: true, hostedConfigured: false, sponsorEnabled: true };
for (const byok of externalConnections) {
  r = await exercise({ ...externalOptions, body: { byok } });
  assert.equal(r.status, 200, `${byok.storage || 'personal'}/${byok.provider}: ${JSON.stringify(r.payload)}`);
  assert.equal(r.providerCalls, 1);
  assert.equal(r.reservationRequests[0].requested_monthly_limit_micros, maximumMonthlyAllowance);
  assert.equal(r.reservationRequests[0].requested_reserved_micros, minimumReservation);
  assert.equal(r.reservationRequests[0].requested_daily_call_limit, 50);
  assert.equal(r.settlementRequests[0].requested_actual_cost_micros, 0);
  assert.equal(r.settlementRequests[0].requested_provider, byok.provider);
  assert.equal(r.payload.remainingBudgetMicros, null);
}
for (const byok of [personalConnection, { storage: 'beta_sponsor', provider: 'anthropic' }]) {
  r = await exercise({ ...externalOptions, body: { byok }, monthlyUsed: maximumMonthlyAllowance - minimumReservation });
  assert.equal(r.status, 200);
  assert.equal(r.settlementRequests[0].requested_actual_cost_micros, 0);
  for (const [gate, status, errorPattern] of [
    [{ monthlyUsed: maximumMonthlyAllowance }, 429, /shared AI allowance/],
    [{ inProgress: true }, 429, /already running/],
    [{ dailyCalls: 50 }, 429, /request limit/],
    [{ aiEnabled: false }, 503, /temporarily paused/]
  ]) {
    const metadata = { input_authority: 'edited_text', edit_revision: 'allowance-gate-fixture' };
    r = await exercise({ ...externalOptions, body: { byok }, metadata, ...gate });
    assert.equal(r.status, status);
    assert.match(r.payload.error, errorPattern);
    assert.equal(r.providerCalls, 0);
    assert.equal(r.writes, 0);
    assert.equal(r.settlements, 0);
    assert.equal(r.row.status, 'pending_estimate');
    assert.deepEqual(r.row.nutrition_estimate, metadata);
    if (gate.monthlyUsed) assert.equal(r.payload.code, 'AI_ACCOUNT_ALLOWANCE_REACHED');
  }
}
// Hosted caps and reservation cost are unchanged, including the trial boundary.
for (const [membershipStatus, allowance, dailyLimit] of [['active', 3_000_000, 50], ['trialing', 500_000, 30]]) {
  r = await exercise({ membershipStatus, monthlyUsed: allowance - 100_000 });
  assert.equal(r.status, 200);
  assert.equal(r.reservationRequests[0].requested_monthly_limit_micros, allowance);
  assert.equal(r.reservationRequests[0].requested_reserved_micros, 100_000);
  assert.equal(r.reservationRequests[0].requested_daily_call_limit, dailyLimit);
  assert.equal(r.settlementRequests[0].requested_actual_cost_micros, 700);
  r = await exercise({ membershipStatus, monthlyUsed: allowance - 100_000 + 1 });
  assert.equal(r.status, 429);
  assert.match(r.payload.error, /Core AI allowance/);
  assert.equal(r.providerCalls, 0);
  assert.equal(r.writes, 0);
  assert.equal(r.settlements, 0);
}
console.log('Estimator allowance contract: personal OpenAI/Claude/Gemini and sponsor routes fit RPC limits, settle at zero hosted cost, preserve hosted/trial caps and daily/concurrency/pause gates, and explicitly report the residual shared-cap edge.');

for (const grant of [null, {plan_key:'byo',status:'revoked',access_type:'beta'}]) {
  const result = await exercise({plan:'core', grant, enableByok:true, body:{byok:personalConnection}});
  assert.equal(result.status,403); assert.equal(result.providerCalls,0);
}
const dualGrant = {plan_key:'byo',status:'active',access_type:'beta'};
for (const [body,expected] of [[{},'hosted_allowance'],[{byok:personalConnection},'user_provider_account']]) {
  const result = await exercise({plan:'core',grant:dualGrant,enableByok:true,body});
  assert.equal(result.status,200); assert.equal(result.row.nutrition_estimate.ai_billing,expected);
}
console.log('An active BYOK grant can explicitly select personal billing alongside Standard.');

const anthropicDevice = {provider:'anthropic', model:'explicit-test-model', key:'synthetic-key-no-secret'};
const liveDeviceOptions = {liveDeviceByok:'true', hostedConfigured:false, plan:'core', grant:dualGrant};
r = await exercise({...liveDeviceOptions, body:{byok:anthropicDevice}});
assert.equal(r.status,200);
assert.equal(r.row.nutrition_estimate.ai_billing,'user_provider_account');
assert.equal(r.row.nutrition_estimate.ai_provider,'anthropic');
assert.equal(r.settlementRequests[0].requested_actual_cost_micros,0);
for (const [changes, expected] of [
  [{grant:null, body:{byok:anthropicDevice}},403],
  [{enableByok:true,liveDeviceByok:'false',body:{byok:anthropicDevice}},503],
  [{cloudEnabled:true,body:{byok:{storage:'cloud'}}},503]
]) {
  r = await exercise({...liveDeviceOptions,...changes});
  assert.equal(r.status,expected);
  assert.equal(r.providerCalls,0);
}
const onlyLive = name => name === 'ENABLE_LIVE_BYOK' ? 'true' : undefined;
assert.equal(byokRequestsEnabled(onlyLive,{privateBeta:true}),false);
assert.equal(byokRequestsEnabled(onlyLive,{privateBeta:false,storage:'cloud'}),false);
console.log('Live device keys use the production switch, preserve membership and cloud/beta gates, and settle at zero Standard usage.');

r = await exercise({...liveDeviceOptions, body:{byok:anthropicDevice}, providerStatus:401});
assert.equal(r.status,422);
assert.equal(r.payload.code,'BYOK_AUTHENTICATION_FAILED');
assert.match(r.payload.error,/Anthropic could not authenticate your API key/);
assert.ok(!r.payload.error.includes('private provider diagnostics'));
assert.equal(r.providerCalls,1);
assert.equal(r.writes,0);
assert.equal(r.settlements,0);

const lifetimeEstimate = await exercise({membershipStatus:'canceled',license:{plan_key:'core',status:'paid',purchased_at:'2026-01-01T00:00:00Z',maintenance_paid_through:'2099-01-01T00:00:00Z'}});
assert.equal(lifetimeEstimate.status,200);
