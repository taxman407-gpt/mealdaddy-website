import {createClient} from 'npm:@supabase/supabase-js@2.54.0';
import {welcomeServiceKey} from '../_shared/welcome-authorization.mjs';
import {BETA_INVITATION_SIGN_IN_URL,betaInvitationEmailReadiness,betaInvitationPayload,sendBetaInvitation} from '../_shared/beta-invitation-email.mjs';

Deno.serve(async request => {
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), {status,
    headers: {'content-type': 'application/json', 'cache-control': 'no-store'}});
  if (request.method !== 'POST') return json({error: 'Method not allowed.'}, 405);
  const service = welcomeServiceKey(request.headers, Deno.env);
  if (!service) return json({error: 'Service authorization required.'}, 403);
  let body;
  try { body = await request.json(); } catch { return json({error: 'Invalid request.'}, 400); }
  // A server-authenticated deployment probe must remain read-only even after activation.
  if (body?.action === 'status' && Object.keys(body).length === 1) return json({ok: true, processor: 'beta-invitation-email', mode: 'status'});
  const healthRequest = body?.action === 'health' && Object.keys(body).length === 1;
  if (!healthRequest && (!body || Array.isArray(body) || typeof body !== 'object' || Object.keys(body).some(key => key !== 'deliveryId') ||
      (body.deliveryId !== undefined && (typeof body.deliveryId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.deliveryId))))) {
    return json({error: 'Use an optional invitation delivery ID.'}, 400);
  }
  if (!healthRequest && Deno.env.get('ENABLE_BETA_INVITATION_EMAIL') !== 'true') return json({ok: true, enabled: false, processed: 0});
  const url = Deno.env.get('SUPABASE_URL');
  if (!url) return json({error: 'Invitation delivery is not configured.'}, 503);
  // Keep the existing legacy database credential with this pinned SDK. Modern
  // service callers are authenticated separately above through their apikey.
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || service);
  const configuration = await admin.rpc('beta_invitation_email_configuration');
  if (configuration.error || !configuration.data) return json({error: 'Invitation delivery settings could not be checked.'}, 503);
  const settings = configuration.data;
  if (healthRequest) {
    if (typeof settings.enabled !== 'boolean' || typeof settings.processorReady !== 'boolean' ||
        typeof settings.from !== 'string' || !settings.from || settings.signInUrl !== BETA_INVITATION_SIGN_IN_URL ||
        !Number.isSafeInteger(settings.templateVersion) || settings.templateVersion < 1) {
      return json({error: 'Invitation delivery schema is incomplete.'}, 503);
    }
    return json({ok: true, health: 'beta-invitation-email', processorAvailable: true,
      enabled: settings.enabled && Deno.env.get('ENABLE_BETA_INVITATION_EMAIL') === 'true'});
  }
  if (!settings.enabled) return json({ok: true, enabled: false, processed: 0});
  const readiness = betaInvitationEmailReadiness(Deno.env, settings, {requireScheduler: false});
  if (!readiness.ready) return json({error: readiness.message, code: 'INVITATION_DELIVERY_NOT_READY'}, 503);
  const claimed = await admin.rpc('claim_beta_invitation_email', {requested_delivery_id: body.deliveryId || null});
  if (claimed.error) return json({error: 'Invitation queue claim failed.'}, 503);
  const delivery = claimed.data;
  if (!delivery) return json({ok: true, processed: 0});
  const finish = (status: string, messageId: string | null = null, errorCode: string | null = null, uncertain = false) =>
    admin.rpc('complete_beta_invitation_email', {requested_delivery_id: delivery.id, requested_lease_token: delivery.lease_token,
      requested_status: status, requested_provider_message_id: messageId, requested_error_code: errorCode, requested_uncertain: uncertain});
  let providerAccepted = false;
  try {
    // An isolated project may only reach Resend's documented test recipient.
    if (url.includes('dkirmzthyynogkkaacmj') && delivery.recipient !== 'delivered@resend.dev') {
      throw Object.assign(new Error('Test recipient blocked.'), {permanent: true, code: 'TEST_RECIPIENT_BLOCKED'});
    }
    betaInvitationPayload(delivery);
    const frozenReadiness = betaInvitationEmailReadiness(Deno.env,
      {...settings, from: delivery.from_email, signInUrl: delivery.sign_in_url}, {requireScheduler: false});
    if (!frozenReadiness.ready) throw Object.assign(new Error('Frozen sender is not verified.'), {permanent: true, code: 'SENDER_SNAPSHOT_NOT_VERIFIED'});
    const authorized = await admin.rpc('authorize_beta_invitation_email_dispatch', {
      requested_delivery_id: delivery.id, requested_lease_token: delivery.lease_token
    });
    if (authorized.error) throw Object.assign(new Error('Dispatch authorization could not be checked.'), {code: 'DISPATCH_CHECK_FAILED'});
    if (authorized.data !== true) {
      const current = await admin.rpc('beta_invitation_email_delivery_status', {requested_delivery_id: delivery.id});
      return json({ok: true, processed: 0, delivery: current.data || {id: delivery.id}});
    }
    // Revoke after this check cannot recall an already-started HTTP request. The
    // queue records that ambiguity and still reconciles a later provider receipt.
    const result = await sendBetaInvitation({delivery, key: Deno.env.get('RESEND_API_KEY')});
    providerAccepted = true;
    const saved = await finish('sent', result.messageId);
    if (saved.error || saved.data?.status !== 'sent' || saved.data?.providerMessageId !== result.messageId) return json({error: 'Provider accepted the invitation; queue reconciliation is required. Retrying preserves the idempotency key.', code: 'DELIVERY_RECONCILIATION_REQUIRED', deliveryId: delivery.id}, 503);
    return json({ok: true, processed: 1, delivery: saved.data});
  } catch (error) {
    if (providerAccepted) return json({error: 'Provider accepted the invitation; queue reconciliation is required. Retrying preserves the idempotency key.', code: 'DELIVERY_RECONCILIATION_REQUIRED', deliveryId: delivery.id}, 503);
    const permanent = error.permanent === true || /^BETA_INVITATION_/.test(error.message || '');
    const code = error.code || (permanent ? 'INVALID_FROZEN_PAYLOAD' : 'DELIVERY_UNCERTAIN');
    const saved = await finish(permanent ? 'failed' : 'pending', null, code, error.uncertain === true);
    return json({ok: false, status: saved.data?.status || 'review_required', deliveryId: delivery.id,
      code, ...(saved.error || !saved.data ? {error: 'Invitation queue reconciliation is required.'} : {})}, 503);
  }
});
