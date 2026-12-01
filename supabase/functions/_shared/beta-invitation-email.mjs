import {renderWelcomeTemplate} from './welcome-template.mjs';

export const BETA_INVITATION_SIGN_IN_URL = 'https://mealdaddy-october-test.taxman407.workers.dev/app/auth.html';
const validAddress = value => typeof value === 'string' && value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && !/[\r\n]/.test(value);
const validSettings = settings => validAddress(settings?.from) && settings?.signInUrl === BETA_INVITATION_SIGN_IN_URL;

// No secret values leave this function. Scheduler readiness is derived by the owner API.
export function betaInvitationEmailReadiness(env, settings, {requireScheduler = true} = {}) {
  const enabled = settings?.enabled === true;
  const featureEnabled = env.get('ENABLE_BETA_INVITATION_EMAIL') === 'true';
  const providerConfigured = Boolean(env.get('RESEND_API_KEY'));
  const senderVerified = env.get('WELCOME_SENDER_VERIFIED') === 'true' && env.get('WELCOME_FROM') === settings?.from;
  const processorReady = settings?.processorReady === true;
  const schedulerReady = settings?.schedulerReady === true;
  const configured = providerConfigured && senderVerified && validSettings(settings);
  const ready = enabled && featureEnabled && configured && processorReady && (!requireScheduler || schedulerReady);
  const message = !featureEnabled || !enabled ? 'Invitation email is paused. Access can still be approved without email.'
    : !configured ? 'Verified invitation email delivery is not configured. Access can still be approved without email.'
    : !processorReady ? 'The invitation email processor has not been verified.'
    : requireScheduler && !schedulerReady ? 'The invitation email retry scheduler is not ready.'
    : 'Invitation email is ready. Each request will show its sending status.';
  return {enabled, featureEnabled, providerConfigured, senderVerified, processorReady, schedulerReady, configured, ready, message};
}

export function betaInvitationPreview(settings) {
  if (!validSettings(settings)) throw new Error('BETA_INVITATION_SETTINGS_INVALID');
  return {from: settings.from, signInUrl: settings.signInUrl, templateVersion: settings.templateVersion,
    ...renderWelcomeTemplate(settings.template, settings.signInUrl)};
}

// Use the payload frozen by the queue transaction, never the current template or sender.
export function betaInvitationPayload(delivery) {
  if (!delivery?.id || !validAddress(delivery.recipient) || delivery.recipient !== delivery.invitation_email) throw new Error('BETA_INVITATION_RECIPIENT_INVALID');
  const expected = betaInvitationPreview({from: delivery.from_email, signInUrl: delivery.sign_in_url,
    templateVersion: delivery.template_version, template: delivery.template_snapshot});
  const payload = delivery.payload;
  if (!payload || Object.keys(payload).sort().join(',') !== 'from,subject,text,to' || payload.from !== expected.from ||
      !Array.isArray(payload.to) || payload.to.length !== 1 || payload.to[0] !== delivery.recipient ||
      payload.subject !== expected.subject || payload.text !== expected.text) throw new Error('BETA_INVITATION_PAYLOAD_INVALID');
  return payload;
}

export async function sendBetaInvitation({delivery, key, fetchImpl = fetch}) {
  if (!key) throw Object.assign(new Error('Invitation delivery is not configured.'), {code: 'PROVIDER_NOT_CONFIGURED', permanent: true});
  const payload = betaInvitationPayload(delivery);
  let response;
  try {
    response = await fetchImpl('https://api.resend.com/emails', {method: 'POST', redirect: 'error',
      headers: {authorization: `Bearer ${key}`, 'content-type': 'application/json', 'Idempotency-Key': `mealdaddy-beta-invitation/${delivery.id}`},
      body: JSON.stringify(payload), signal: AbortSignal.timeout(20000)});
  } catch { throw Object.assign(new Error('Invitation delivery outcome is uncertain.'), {code: 'DELIVERY_UNCERTAIN', uncertain: true}); }
  if (!response.ok) throw Object.assign(new Error('Invitation provider rejected the request.'), {
    code: `PROVIDER_${response.status}`, permanent: [400, 401, 403, 404, 422].includes(response.status), uncertain: response.status === 409 || response.status >= 500
  });
  let data;
  try { data = await response.json(); } catch { /* An accepted request with no receipt is uncertain. */ }
  if (typeof data?.id !== 'string' || !data.id || data.id.length > 200) throw Object.assign(new Error('Invitation provider receipt is unavailable.'), {code: 'PROVIDER_RESPONSE_INVALID', uncertain: true});
  return {messageId: data.id};
}
