import assert from 'node:assert/strict';
import {runBetaInvitationDelivery} from '../scripts/run-beta-invitation-delivery.mjs';

const id = '00000000-0000-4000-8000-00000000b101';
const otherId = '00000000-0000-4000-8000-00000000b102';
const base = {enabled: true, project: 'dkirmzthyynogkkaacmj', serviceKey: 'sb_secret_synthetic_fixture'};
const workflow = {repository: 'taxman407-gpt/mealdaddy-website', ref: 'refs/heads/main', runId: '1234567890', runAttempt: 1};
let calls = [];
const reply = value => Response.json(value);
const health = (enabled = true) => reply({ok: true, health: 'beta-invitation-email', processorAvailable: true, enabled});
const heartbeat = (healthy = true) => reply({kind: 'github_actions', configured: healthy, healthVerified: healthy});
const accepted = (deliveryId = id) => reply({ok: true, processed: 1,
  delivery: {id: deliveryId, status: 'sent', providerMessageId: 'synthetic-provider-receipt'}});
const mock = results => async (url, options) => {
  calls.push({url, options, body: JSON.parse(options.body)});
  const result = results.shift();
  if (result instanceof Error) throw result;
  assert.ok(result, 'Unexpected extra HTTP request');
  return result;
};
for (const enabled of [undefined, false, 'true']) {
  assert.deepEqual(await runBetaInvitationDelivery({enabled, fetchImpl: () => {throw Error('Disabled runner must not fetch');}}),
    {enabled: false, processed: 0, accepted: 0});
}
for (const patch of [{project: 'https://attacker.invalid'}, {serviceKey: ''}, {serviceKey: 'key\r\nInjected: value'},
  {limit: 0}, {limit: 6}, {limit: 1.5}, {deliveryId: ''}, {deliveryId: 'recipient@example.invalid'},
  {workflow: {...workflow, repository: 'another/repository'}}, {workflow: {...workflow, ref: 'refs/heads/feature/test'}},
  {workflow: {...workflow, runId: '../secrets'}}, {workflow: {...workflow, runAttempt: 0}}]) {
  calls = [];
  await assert.rejects(runBetaInvitationDelivery({...base, ...patch, fetchImpl: mock([])}));
  assert.equal(calls.length, 0);
}

calls = [];
let result = await runBetaInvitationDelivery({...base, deliveryId: id, fetchImpl: mock([health(), accepted()])});
assert.deepEqual(result, {enabled: true, processed: 1, accepted: 1, batchLimitReached: false});
assert.equal(calls.length, 2, 'One read-only health probe and one exact target; never a backlog drain');
assert.deepEqual(calls[0].body, {action: 'health'});
assert.deepEqual(calls[1].body, {deliveryId: id});
assert.equal(calls[1].url, 'https://dkirmzthyynogkkaacmj.supabase.co/functions/v1/process-beta-invitation-email');
assert.equal(calls[1].options.headers.apikey, base.serviceKey);
assert.equal(calls[1].options.headers.authorization, undefined);
assert.equal(calls[1].options.redirect, 'error');
assert.equal('delivered' in result, false);

// A paused system can verify its automatic scheduler without sending anything.
for (const serviceKey of [base.serviceKey, 'synthetic-legacy-service-key']) {
  calls = [];
  result = await runBetaInvitationDelivery({...base, serviceKey, workflow, fetchImpl: mock([health(false), heartbeat()])});
  assert.deepEqual(result, {enabled: false, processed: 0, accepted: 0});
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].body, {action: 'health'});
  assert.match(calls[1].url, /\/rest\/v1\/rpc\/report_beta_invitation_email_scheduler_run$/);
  assert.deepEqual(calls[1].body, {requested_run_id: workflow.runId, requested_run_attempt: 1,
    requested_health_verified: true, requested_status: 'paused'});
  assert.equal(calls[1].options.headers.apikey, serviceKey, 'REST always requires apikey, including legacy JWT keys');
  assert.equal(calls[1].options.headers.authorization, serviceKey.startsWith('sb_secret_') ? undefined : `Bearer ${serviceKey}`);
}

calls = [];
result = await runBetaInvitationDelivery({...base, workflow, deliveryId: id,
  fetchImpl: mock([health(), heartbeat(), accepted(), heartbeat()])});
assert.equal(result.accepted, 1);
assert.deepEqual(calls.map(call => call.body.action || call.body.requested_status || call.body.deliveryId),
  ['health', 'checked', id, 'processed'], 'Positive heartbeat must follow the processor health proof and precede sending');

calls = [];
const distinct = Array.from({length: 5}, (_, index) => accepted(`00000000-0000-4000-8000-00000000b10${index}`));
result = await runBetaInvitationDelivery({...base, fetchImpl: mock([health(), ...distinct])});
assert.equal(result.accepted, 5);
assert.equal(result.batchLimitReached, true);
assert.equal(calls.length, 6, 'At most five existing queue rows are processed after the probe');

for (const failedHealth of [new Response('private details', {status: 503}), reply({ok: true, enabled: false}),
  reply({ok: true, health: 'other-service', processorAvailable: true, enabled: true}), new Error(base.serviceKey)]) {
  calls = [];
  await assert.rejects(runBetaInvitationDelivery({...base, workflow, fetchImpl: mock([failedHealth, heartbeat(false)])}),
    error => !error.message.includes(base.serviceKey) && !error.message.includes('private details'));
  assert.equal(calls.length, 2);
  assert.equal(calls[1].body.requested_health_verified, false);
  assert.equal(calls[1].body.requested_status, 'health_failed');
  assert.equal(calls.filter(call => call.body.requested_health_verified === true).length, 0);
}
calls = [];
await assert.rejects(runBetaInvitationDelivery({...base, workflow,
  fetchImpl: mock([health(), new Response('private details', {status: 503})])}));
assert.equal(calls.length, 2, 'A failed heartbeat stops before any queue processing');

for (const failure of [new Error(base.serviceKey), new Response('private provider payload', {status: 503}),
  new Response('invalid'), reply({ok: false}), reply({ok: true, processed: 999}),
  reply({ok: true, processed: 1}), accepted(otherId),
  reply({ok: true, processed: 1, delivery: {id, status: 'delivered', providerMessageId: 'synthetic'}})]) {
  calls = [];
  await assert.rejects(runBetaInvitationDelivery({...base, workflow, deliveryId: id,
    fetchImpl: mock([health(), heartbeat(), failure, heartbeat()])}),
    error => !error.message.includes(base.serviceKey) && !error.message.includes('private provider payload'));
  assert.equal(calls.length, 4);
  assert.equal(calls[3].body.requested_status, 'processing_error');
  assert.equal(calls.filter(call => call.body.deliveryId === id).length, 1, 'Uncertain sends must not be immediately retried');
}
calls = [];
await assert.rejects(runBetaInvitationDelivery({...base, fetchImpl: mock([health(), accepted(), accepted()])}));
assert.equal(calls.length, 3, 'Repeated provider receipts must not be counted as distinct invitations');
calls = [];
result = await runBetaInvitationDelivery({...base, workflow,
  fetchImpl: mock([health(), heartbeat(), reply({ok: true, processed: 0}), heartbeat()])});
assert.equal(result.accepted, 0);
assert.equal(calls[3].body.requested_status, 'empty');
console.log('Beta invitation scheduler: authenticated health-before-heartbeat, paused verification, service headers, default-off bounds, exact recipients, no uncertain retry and provider acceptance semantics passed.');
