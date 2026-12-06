import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { resolveAiConnection } from '../supabase/functions/_shared/ai-connection.mjs';

const source = fs.readFileSync(new URL('../app/app.js', import.meta.url), 'utf8');
const controls = new Map();
const savedPreferences = new Map();
const state = { membershipPlan: 'core' };
let connection;
let sent;
function control(id) {
  if (!controls.has(id)) controls.set(id, { value: '', focus() { this.focused = true; }, addEventListener(name, fn) { this[name] = fn; } });
  return controls.get(id);
}
const context = vm.createContext({
  state, $: control, hasAdditionalByok: true, personalRouteKey: 'member-choice',
  membershipLoading: null, loadMembership: async () => {},
  localStorage: {
    getItem: key => savedPreferences.get(key),
    setItem: (key, value) => savedPreferences.set(key, value),
    removeItem: key => savedPreferences.delete(key),
  },
  byokVault: {
    read: async () => connection,
    save: async value => { connection = value; },
    remove: async () => { connection = null; },
  },
  invokeAuthenticated: async (name, options) => { sent = options.body; return { name }; },
});
vm.runInContext(source.slice(source.indexOf('function personalRouteSelected()'), source.indexOf('function hasUsableSavedEstimate(')), context);
const request = () => vm.runInContext("invokeMemberAi('estimate-entry', {body:{entryId:'sample'}})", context);
await request();
assert.equal(sent.byok, undefined);

const grant = { access_type: 'beta', status: 'active', plan_key: 'byo' };
const records = { subscriptions: { plan_key: 'core', status: 'active' }, complimentary_access_grants: grant };
const admin = { from(table) { return { select() { return this; }, eq() { return this; }, async maybeSingle() { return { data: records[table] }; } }; } };
for (const provider of ['openai', 'anthropic', 'gemini']) {
  control('#byok-provider').value = provider;
  control('#byok-model').value = 'chosen-model';
  control('#byok-key').value = 'synthetic-member-key';
  await control('#byok-settings-form').submit({ preventDefault() {}, currentTarget: { querySelector() { return {}; } } });
  assert.equal(control('#byok-key').value, '');
  assert.equal(control('#byok-settings-form').hidden, true);
  assert.equal(control('#byok-status').focused, true);
  assert.match(control('#byok-status').textContent, /API key saved for this tab/);
  assert.ok(control('#byok-status').textContent.includes('chosen-model'));
  assert.ok(!control('#byok-status').textContent.includes('synthetic-member-key'));
  await control('#byok-edit').click();
  assert.equal(control('#byok-settings-form').hidden, false);
  await request();
  assert.equal(sent.byok.provider, provider);
  const route = await resolveAiConnection({ admin, userId: 'fixture', byokInput: sent.byok, env: name => name === 'ENABLE_LIVE_BYOK' ? 'true' : undefined });
  assert.equal(route.provider, provider);
  assert.equal(route.modelFor('hosted-default'), 'chosen-model');
  assert.equal(route.cost(50_000), 0);
  assert.equal(route.monthlyLimit(500_000), 3_000_000);
}
await control('#byok-hosted').click();
assert.equal(control('#byok-reuse').hidden, false);
await control('#byok-reuse').click();
assert.equal(control('#byok-entries').hidden, false);
assert.match(control('#byok-status').textContent, /Google Gemini is selected/);
await control('#byok-edit').click();
control('#byok-model').value = 'Invalid ID';
await control('#byok-settings-form').submit({ preventDefault() {}, currentTarget: { querySelector() { return {}; } } });
assert.equal(control('#byok-settings-form').hidden, false);
assert.equal(control('#byok-error').hidden, false);
assert.match(control('#byok-error').textContent, /model ID/);
await control('#byok-remove').click();
sent = null;
assert.equal((await request()).error.code, 'AI_CONNECTION_REQUIRED');
assert.equal(sent, null);
await control('#byok-hosted').click();
await request();
assert.equal(sent.byok, undefined);
assert.equal((await resolveAiConnection({ admin, userId: 'fixture', hostedKey: 'hosted-fixture' })).plan, 'core');
console.log('Live BYOK controls deliver the chosen personal route and model, preserve explicit Standard selection, and stop when a selected key is missing.');
