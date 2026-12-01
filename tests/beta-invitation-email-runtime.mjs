import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import vm from 'node:vm';
import {BETA_INVITATION_SIGN_IN_URL,betaInvitationEmailReadiness,betaInvitationPreview,betaInvitationPayload,sendBetaInvitation} from '../supabase/functions/_shared/beta-invitation-email.mjs';
import {welcomeServiceKey} from '../supabase/functions/_shared/welcome-authorization.mjs';

const settings = {enabled: true, processorReady: true, schedulerReady: true, from: 'welcome@mail.mealdaddy.ai',
  signInUrl: BETA_INVITATION_SIGN_IN_URL, templateVersion: 4, template: {subject: 'Beta invitation', body: 'Welcome. Sign in: {{signInUrl}}'}};
const environment = {ENABLE_BETA_INVITATION_EMAIL: 'true', RESEND_API_KEY: 'synthetic-provider-key',
  WELCOME_FROM: settings.from, WELCOME_SENDER_VERIFIED: 'true', SUPABASE_SERVICE_ROLE_KEY: 'synthetic-service-key',
  SUPABASE_URL: 'https://dkirmzthyynogkkaacmj.supabase.co'};
const env = values => ({get: name => values[name]});
assert.equal(betaInvitationEmailReadiness(env(environment), settings).ready, true);
for (const changes of [{enabled: false}, {processorReady: false}, {schedulerReady: false}, {signInUrl: 'https://www.mealdaddy.ai/app/auth.html'}]) {
  assert.equal(betaInvitationEmailReadiness(env(environment), {...settings, ...changes}).ready, false);
}
for (const changes of [{ENABLE_BETA_INVITATION_EMAIL: 'false'}, {RESEND_API_KEY: ''}, {WELCOME_FROM: 'someone@example.invalid'}, {WELCOME_SENDER_VERIFIED: 'false'}]) {
  assert.equal(betaInvitationEmailReadiness(env({...environment, ...changes}), settings).ready, false);
}
assert.equal(betaInvitationEmailReadiness(env(environment), {...settings, schedulerReady: false}, {requireScheduler: false}).ready, true);
assert.doesNotMatch(JSON.stringify(betaInvitationEmailReadiness(env(environment), settings)), /synthetic-provider-key/);
assert.equal(betaInvitationPreview(settings).text, `Welcome. Sign in: ${BETA_INVITATION_SIGN_IN_URL}`);
assert.throws(() => betaInvitationPreview({...settings, signInUrl: 'https://www.mealdaddy.ai/app/auth.html'}));

const deliveryId = '00000000-0000-4000-8000-00000000bd01';
const leaseToken = '00000000-0000-4000-8000-00000000bd02';
function frozenDelivery(recipient = 'delivered@resend.dev') {
  const rendered = betaInvitationPreview(settings);
  return {id: deliveryId, invitation_email: recipient, recipient, lease_token: leaseToken, attempts: 1,
    template_snapshot: {...settings.template}, template_version: settings.templateVersion,
    from_email: settings.from, sign_in_url: settings.signInUrl,
    payload: {from: rendered.from, to: [recipient], subject: rendered.subject, text: rendered.text}};
}
const frozen = frozenDelivery();
assert.equal(betaInvitationPayload(frozen), frozen.payload, 'Sending must reuse the frozen object.');
for (const altered of [
  {...frozen, recipient: 'other@example.invalid'},
  {...frozen, payload: {...frozen.payload, text: 'A newer template'}},
  {...frozen, payload: {...frozen.payload, bcc: ['other@example.invalid']}},
  {...frozen, sign_in_url: 'https://www.mealdaddy.ai/app/auth.html'}
]) assert.throws(() => betaInvitationPayload(altered));

const providerCalls = [];
const fakeFetch = async (url, options) => {providerCalls.push({url, options}); return Response.json({id: 'synthetic-provider-message'});};
await sendBetaInvitation({delivery: frozen, key: 'synthetic-provider-key', fetchImpl: fakeFetch});
await sendBetaInvitation({delivery: {...frozen, attempts: 2}, key: 'synthetic-provider-key', fetchImpl: fakeFetch});
assert.equal(providerCalls.length, 2);
assert.equal(providerCalls[0].url, 'https://api.resend.com/emails');
assert.equal(providerCalls[0].options.redirect, 'error');
assert.equal(providerCalls[0].options.headers['Idempotency-Key'], `mealdaddy-beta-invitation/${deliveryId}`);
assert.equal(providerCalls[0].options.headers['Idempotency-Key'], providerCalls[1].options.headers['Idempotency-Key']);
assert.equal(providerCalls[0].options.body, providerCalls[1].options.body);
for (const status of [400, 401, 403, 422, 429, 409, 500, 503]) {
  await assert.rejects(sendBetaInvitation({delivery: frozen, key: 'synthetic-provider-key', fetchImpl: async () => new Response('', {status})}), error =>
    error.code === `PROVIDER_${status}` && error.permanent === [400, 401, 403, 422].includes(status) && error.uncertain === (status === 409 || status >= 500));
}
await assert.rejects(sendBetaInvitation({delivery: frozen, key: 'synthetic-provider-key', fetchImpl: async () => {throw new Error('Synthetic connection loss');}}), error => error.uncertain === true && error.code === 'DELIVERY_UNCERTAIN');
await assert.rejects(sendBetaInvitation({delivery: frozen, key: 'synthetic-provider-key', fetchImpl: async () => Response.json({})}), error => error.uncertain === true && error.code === 'PROVIDER_RESPONSE_INVALID');

const source = stripTypeScriptTypes(readFileSync('supabase/functions/process-beta-invitation-email/index.ts', 'utf8').replace(/^import .*;\n/gm, ''), {mode: 'strip'});
async function run(options = {}) {
  let handler, sends = 0;
  const calls = [];
  const record = options.delivery || frozenDelivery(options.recipient);
  const admin = {async rpc(name, args) {
    calls.push({name, args});
    if (name === 'beta_invitation_email_configuration') return {data: {...settings, ...options.settings}, error: options.settingsError || null};
    if (name === 'claim_beta_invitation_email') return {data: options.empty ? null : record, error: options.claimError || null};
    if (name === 'authorize_beta_invitation_email_dispatch') return {data: options.authorize !== false, error: options.authorizeError || null};
    if (name === 'beta_invitation_email_delivery_status') return {data: {id: record.id, status: 'canceled'}, error: null};
    if (name === 'complete_beta_invitation_email') {
      if (options.finishThrows) throw new Error('Synthetic database transport failure');
      return {data: options.finishMissing ? null : {id: record.id, status: args.requested_status, providerMessageId: args.requested_provider_message_id}, error: options.finishError || null};
    }
    throw new Error(`Unexpected RPC: ${name}`);
  }};
  vm.runInNewContext(source, {Response, console, createClient: () => admin, welcomeServiceKey,
    BETA_INVITATION_SIGN_IN_URL, betaInvitationEmailReadiness, betaInvitationPayload,
    sendBetaInvitation: async ({delivery}) => {sends++; assert.equal(delivery.payload, record.payload); if (options.sendError) throw options.sendError; return {messageId: 'synthetic-provider-message'};},
    Deno: {env: env({...environment, ...options.environment}), serve: fn => {handler = fn;}}});
  const response = await handler(new Request('https://fixture.invalid/process-beta-invitation-email', {
    method: options.method || 'POST', headers: options.headers || {authorization: options.authorized === false ? 'Bearer ordinary-user' : 'Bearer synthetic-service-key'},
    ...(options.method === 'GET' ? {} : {body: JSON.stringify(options.body || {})})
  }));
  return {status: response.status, body: await response.json(), sends, calls};
}
let result = await run({body: {deliveryId}});
assert.equal(result.status, 200);
assert.equal(result.sends, 1);
assert.equal(result.body.processed, 1);
assert.equal(result.body.delivery.status, 'sent');
assert.deepEqual(result.calls.map(call => call.name), ['beta_invitation_email_configuration', 'claim_beta_invitation_email', 'authorize_beta_invitation_email_dispatch', 'complete_beta_invitation_email']);
assert.equal(result.calls[1].args.requested_delivery_id, deliveryId);
assert.equal(result.calls[2].args.requested_lease_token, leaseToken);
assert.equal(result.calls[3].args.requested_provider_message_id, 'synthetic-provider-message');
result = await run({authorized: false}); assert.equal(result.status, 403); assert.equal(result.calls.length, 0); assert.equal(result.sends, 0);
result = await run({method: 'GET'}); assert.equal(result.status, 405); assert.equal(result.calls.length, 0);
result = await run({environment: {ENABLE_BETA_INVITATION_EMAIL: 'false'}}); assert.equal(result.body.enabled, false); assert.equal(result.calls.length, 0);
result = await run({settings: {enabled: false}}); assert.equal(result.body.enabled, false); assert.equal(result.calls.length, 1); assert.equal(result.sends, 0);
result = await run({headers: {apikey: 'sb_secret_synthetic'}, environment: {SUPABASE_SECRET_KEYS: JSON.stringify({default: 'sb_secret_synthetic'})}}); assert.equal(result.status, 200); assert.equal(result.sends, 1);
for (const enabled of ['true', 'false']) {
  result = await run({body: {action: 'status'}, environment: {ENABLE_BETA_INVITATION_EMAIL: enabled}});
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, {ok: true, processor: 'beta-invitation-email', mode: 'status'});
  assert.equal(result.calls.length, 0, 'Health probing must not query or claim even when a due delivery exists.');
  assert.equal(result.sends, 0);
}
result = await run({authorized: false, body: {action: 'status'}}); assert.equal(result.status, 403); assert.equal(result.calls.length, 0);
for (const enabled of ['true', 'false']) {
  result = await run({body: {action: 'health'}, environment: {ENABLE_BETA_INVITATION_EMAIL: enabled}, settings: {processorReady: false}});
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, {ok: true, health: 'beta-invitation-email', processorAvailable: true, enabled: enabled === 'true'});
  assert.deepEqual(result.calls.map(call => call.name), ['beta_invitation_email_configuration']);
  assert.equal(result.sends, 0);
}
result = await run({body: {action: 'health'}, settings: {enabled: false}}); assert.equal(result.body.enabled, false); assert.equal(result.sends, 0);
result = await run({authorized: false, body: {action: 'health'}}); assert.equal(result.status, 403); assert.equal(result.calls.length, 0);
for (const options of [{settingsError: {message: 'Unavailable'}}, {settings: {templateVersion: null}}, {settings: {signInUrl: 'https://www.mealdaddy.ai/app/auth.html'}}]) {
  result = await run({...options, body: {action: 'health'}});
  assert.equal(result.status, 503); assert.equal(result.sends, 0);
  assert.deepEqual(result.calls.map(call => call.name), ['beta_invitation_email_configuration']);
}
for (const body of [{deliveryId: 'invalid'}, {recipient: 'someone@example.invalid'}, {deliveryId, email: 'someone@example.invalid'}]) {
  result = await run({body}); assert.equal(result.status, 400); assert.equal(result.calls.length, 0); assert.equal(result.sends, 0);
}
result = await run({body: {action: 'status', deliveryId}}); assert.equal(result.status, 400); assert.equal(result.calls.length, 0); assert.equal(result.sends, 0);
result = await run({body: {action: 'health', deliveryId}}); assert.equal(result.status, 400); assert.equal(result.calls.length, 0); assert.equal(result.sends, 0);
for (const options of [{settings: {processorReady: false}}, {environment: {RESEND_API_KEY: ''}}, {environment: {WELCOME_SENDER_VERIFIED: 'false'}}, {settingsError: {message: 'Unavailable'}}]) {
  result = await run(options); assert.equal(result.status, 503); assert.equal(result.sends, 0); assert.equal(result.calls.some(call => call.name === 'claim_beta_invitation_email'), false);
}
result = await run({empty: true}); assert.equal(result.body.processed, 0); assert.equal(result.sends, 0);
result = await run({claimError: {message: 'Unavailable'}}); assert.equal(result.status, 503); assert.equal(result.sends, 0);
result = await run({recipient: 'real-person@example.invalid'}); assert.equal(result.status, 503); assert.equal(result.sends, 0); assert.equal(result.calls.at(-1).args.requested_error_code, 'TEST_RECIPIENT_BLOCKED');
result = await run({delivery: {...frozen, payload: {...frozen.payload, text: 'Changed'}}}); assert.equal(result.sends, 0); assert.equal(result.calls.at(-1).args.requested_error_code, 'INVALID_FROZEN_PAYLOAD');
result = await run({authorize: false}); assert.equal(result.body.processed, 0); assert.equal(result.body.delivery.status, 'canceled'); assert.equal(result.sends, 0);
result = await run({authorizeError: {message: 'Unavailable'}}); assert.equal(result.status, 503); assert.equal(result.sends, 0);
result = await run({sendError: Object.assign(new Error('Synthetic ambiguous provider failure'), {code: 'PROVIDER_503', uncertain: true})});
assert.equal(result.status, 503); assert.equal(result.calls.at(-1).args.requested_uncertain, true); assert.equal(result.calls.at(-1).args.requested_status, 'pending');
result = await run({sendError: Object.assign(new Error('Synthetic definite provider failure'), {code: 'PROVIDER_422', permanent: true})});
assert.equal(result.calls.at(-1).args.requested_status, 'failed');
for (const options of [{finishMissing: true}, {finishError: {message: 'Unavailable'}}, {finishThrows: true}]) {
  result = await run(options); assert.equal(result.status, 503); assert.equal(result.sends, 1);
  assert.equal(result.body.code, 'DELIVERY_RECONCILIATION_REQUIRED');
  assert.equal(result.calls.filter(call => call.name === 'complete_beta_invitation_email').length, 1, 'A known accepted message cannot be downgraded by a second failure update.');
}
console.log('Beta invitation email: independent gates, frozen beta payload, stable idempotency, service-only processor, target-only claim, revoke recheck, bounded-retry outcomes and accepted-message reconciliation passed. No real email was sent.');
