import {pathToFileURL} from 'node:url';

const repository = 'taxman407-gpt/mealdaddy-website';
const projects = new Set(['egbieqvbwniaxgqjzqkp', 'dkirmzthyynogkkaacmj']);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Processes only existing explicit queue records. It never approves, enqueues, resets,
// or enables mail. The GitHub workflow and this script have no npm dependencies.
export async function runBetaInvitationDelivery({enabled = false, project, serviceKey,
  deliveryId, limit = 5, workflow, fetchImpl = fetch} = {}) {
  if (enabled !== true) return {enabled: false, processed: 0, accepted: 0};
  if (!projects.has(project) || typeof serviceKey !== 'string' || !serviceKey.trim() || /[\r\n]/.test(serviceKey)) {
    throw Error('Beta invitation runner configuration is incomplete.');
  }
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 5) throw Error('Beta invitation batch must contain 1–5 requests.');
  if (deliveryId !== undefined && (typeof deliveryId !== 'string' || !uuid.test(deliveryId))) throw Error('Use a valid invitation delivery ID.');
  if (workflow && (workflow.repository !== repository || workflow.ref !== 'refs/heads/main' ||
      !/^[1-9][0-9]{0,19}$/.test(workflow.runId || '') || !Number.isInteger(workflow.runAttempt) ||
      workflow.runAttempt < 1 || workflow.runAttempt > 1000)) throw Error('Unexpected invitation scheduler workflow context.');

  const origin = `https://${project}.supabase.co`;
  const processorUrl = `${origin}/functions/v1/process-beta-invitation-email`;
  const headers = {'content-type': 'application/json', ...(serviceKey.startsWith('sb_secret_')
    ? {apikey: serviceKey} : {authorization: `Bearer ${serviceKey}`})};
  const post = async (url, body, requestHeaders = headers) => {
    let response;
    try { response = await fetchImpl(url, {method: 'POST', redirect: 'error', headers: requestHeaders,
      body: JSON.stringify(body), signal: AbortSignal.timeout(30000)}); }
    catch { throw Error('Invitation worker request outcome is uncertain; no immediate retry was made.'); }
    if (!response.ok) throw Error(`Invitation worker returned HTTP ${response.status}; no immediate retry was made.`);
    try { return await response.json(); } catch { throw Error('Invitation worker returned an invalid response.'); }
  };
  const report = async (healthVerified, status) => {
    if (!workflow) return;
    const result = await post(`${origin}/rest/v1/rpc/report_beta_invitation_email_scheduler_run`, {
      requested_run_id: workflow.runId, requested_run_attempt: workflow.runAttempt,
      requested_health_verified: healthVerified, requested_status: status
    }, {...headers, apikey: serviceKey});
    if (result?.kind !== 'github_actions' || result.healthVerified !== healthVerified ||
        result.configured !== healthVerified) throw Error('Invitation scheduler report was not confirmed.');
  };
  let health;
  try {
    health = await post(processorUrl, {action: 'health'});
    if (health?.ok !== true || health.health !== 'beta-invitation-email' || health.processorAvailable !== true ||
        typeof health.enabled !== 'boolean') throw Error('Invitation processor health was not confirmed.');
  } catch {
    try { await report(false, 'health_failed'); } catch { /* No positive heartbeat or provider attempt follows a failed probe. */ }
    throw Error('Invitation processor health was not confirmed; no queued mail was processed.');
  }
  // Record only after the actual service-authenticated, schema-checking health response.
  // A failed heartbeat stops before processing, so UI readiness cannot outrun proof.
  await report(true, health.enabled ? 'checked' : 'paused');
  if (!health.enabled) return {enabled: false, processed: 0, accepted: 0};

  let processed = 0;
  const seen = new Set();
  const requests = deliveryId === undefined ? limit : 1;
  try {
    for (let i = 0; i < requests; i++) {
      const result = await post(processorUrl, deliveryId === undefined ? {} : {deliveryId});
      if (result?.ok !== true) throw Error('Invitation worker did not confirm success.');
      if (result.enabled === false) { await report(true, 'paused'); return {enabled: false, processed, accepted: processed}; }
      if (result.processed === 0) { await report(true, 'empty'); return {enabled: true, processed, accepted: processed}; }
      if (result.processed !== 1 || result.delivery?.status !== 'sent' ||
          typeof result.delivery?.providerMessageId !== 'string' || !result.delivery.providerMessageId ||
          !uuid.test(result.delivery?.id || '') || seen.has(result.delivery.id) ||
          (deliveryId !== undefined && result.delivery.id !== deliveryId)) {
        throw Error('Invitation worker did not confirm the expected provider acceptance.');
      }
      seen.add(result.delivery.id);
      processed++;
    }
  } catch (error) {
    try { await report(true, 'processing_error'); } catch { /* Preserve the sanitized original failure. */ }
    throw error;
  }
  await report(true, 'processed');
  return {enabled: true, processed, accepted: processed, batchLimitReached: deliveryId === undefined};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(JSON.stringify(await runBetaInvitationDelivery({
      enabled: process.env.BETA_INVITATION_RUNNER_ENABLED === 'true',
      project: process.env.BETA_INVITATION_PROJECT_REF,
      serviceKey: process.env.BETA_INVITATION_SERVICE_KEY,
      deliveryId: process.env.BETA_INVITATION_DELIVERY_ID,
      ...(process.env.GITHUB_ACTIONS === 'true' ? {workflow: {
        repository: process.env.GITHUB_REPOSITORY, ref: process.env.GITHUB_REF,
        runId: process.env.GITHUB_RUN_ID, runAttempt: Number(process.env.GITHUB_RUN_ATTEMPT)
      }} : {})
    })));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
