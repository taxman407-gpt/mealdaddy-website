# Beta invitation email delivery

This path sends only an owner's explicit beta invitation. It is separate from verified-registration welcome emails. Approving access, saving a draft, restoring access, or opening the invitation list does not send email.

## Release components and current activation boundary

The automatic scheduler is a GitHub Actions workflow. [PR #15](https://github.com/taxman407-gpt/mealdaddy-website/pull/15) merged into `main` as commit [`1c7a8f82e8271ec4824b1290e8aad4db2c07911a`](https://github.com/taxman407-gpt/mealdaddy-website/commit/1c7a8f82e8271ec4824b1290e8aad4db2c07911a). It adds only:

- `.github/workflows/beta-invitation-delivery.yml`
- `scripts/run-beta-invitation-delivery.mjs`

That narrow merge does not move beta frontend features into production. The runner has no npm dependencies. The workflow remains off unless the repository variable `BETA_INVITATION_EMAIL_SCHEDULER_ENABLED` is exactly `true`, and it requires a protected environment secret. Merging the workflow does not enable delivery or queue recipients.

The beta release supplies the invitation outbox, service-only processor, owner controls, and scheduler-health metadata migration. Its invitation settings begin with `enabled=false` and `processor_ready=false`. Existing `welcome_email_settings`, live welcome templates, and verified-registration sending remain separate and unchanged by invitation activation.

## What the owner sees

**Approve access only** grants beta access and reports that no email was requested. **Approve and email invitation** approves that address and queues a single invitation. An existing approved address without a delivery record has an explicit **Send invitation** action. Refresh is read-only. Existing accepted, failed, canceled, or uncertain records are not automatically reset or resent.

The queue freezes the recipient, approved sender, beta sign-in URL, active beta template, and rendered message. A unique invitation address and stable per-delivery Resend idempotency key prevent repeated button clicks from creating new invitation messages. Draft copy is separate from the active beta copy used by new records.

After a newly created pending delivery, `beta-access` makes a bounded background call for that exact delivery UUID. The automatic workflow retries independently of the owner's browser. The processor claims at most one existing queued delivery per call, with a five-minute lease, bounded retry/backoff, and a 23-hour idempotency window.

**Provider acceptance is not inbox delivery.** Database status `sent` records Resend acceptance and its message ID. The UI displays “Submitted to email provider.” A provider delivery event or the recipient's actual inbox is separate evidence. Queue creation, HTTP 200, and a successful workflow do not by themselves establish inbox delivery.

## Scheduler behavior and proof

The workflow is restricted to this repository's `main` branch. Its schedule is every five minutes, offset from the hour (`2-57/5 * * * *`). GitHub schedules can be delayed; concurrency prevents overlapping workflow runs. A run is bounded to five minutes.

Each enabled run follows this order:

1. Send a service-authenticated `POST {"action":"health"}` to the beta invitation processor. Require its exact proof marker, successful configuration/schema check, and a boolean enabled state.
2. Record the result through the service-only `report_beta_invitation_email_scheduler_run` RPC. A failed health probe records no positive readiness, and a failed report stops before queue processing.
3. When email is paused, stop after health/reporting. This verifies scheduler credentials and the deployed processor without sending anything.
4. When enabled, process at most five existing due deliveries sequentially. Stop on an empty/disabled queue or an error. Do not immediately retry an ambiguous send; the outbox controls retry timing.

The workflow never approves an address, inserts an outbox record, changes sending flags, resets a delivery, or reads provider credentials. Its only secret is a server API credential for the selected Supabase project. Provider credentials stay in the Edge Function runtime.

The owner API reads `beta_invitation_email_scheduler_status()`. It returns the scheduler kind, `configured`, `healthVerified`, `lastRunAt`, `lastHealthAt`, `lastRunStatus`, a GitHub run URL, and a 1,800-second freshness window. `configured` requires a successful processor health report no older than 30 minutes. The database supplies timestamps; later outcome reports for the same run do not extend the original health proof. Missing, failed, future-dated, or stale proof fails the send preflight while approve-only remains available.

A recent proof establishes that the authenticated workflow reached the processor. It does not establish sender-domain verification, provider acceptance, or inbox delivery. If the workflow stops, readiness expires after at most 30 minutes; inspect the linked run and outbox status when diagnosing delays.

## Secure setup after account sign-in

Installing or merging this code does not authorize a bulk send. Keep the invitation outbox empty while verifying setup, and use one explicitly approved recipient for the first delivery test.

### 1. Confirm the sender

In Resend, confirm the sending domain and intended From address. This implementation's initial sender setting is `welcome@mail.mealdaddy.ai`; reconcile it with the verified sender before enabling delivery. An outgoing From address does not establish that an incoming mailbox exists. Domain ownership, outgoing sender verification, and incoming mailbox/forwarding configuration are separate checks.

Enter provider configuration directly into the **shared MealDaddy** Supabase project's Edge Function Secrets:

- `RESEND_API_KEY`
- `WELCOME_FROM`, exactly matching the invitation settings' sender
- `WELCOME_SENDER_VERIFIED=true`, only after verifying the sending identity
- `ENABLE_BETA_INVITATION_EMAIL=false` during preparation

Do not change `ENABLE_WELCOME_EMAIL` or live welcome settings as part of this beta invitation setup. Do not copy secrets into chat, source code, SQL history, shell history, URLs, or the MealDaddy browser application.

### 2. Verify the processor while sending is paused

The shared project is `egbieqvbwniaxgqjzqkp`. The processor is `process-beta-invitation-email`; its application-level service authorization rejects unauthorized requests before health checks or sending logic. Gateway JWT verification is disabled for this processor so modern secret API keys can reach that authorization check. User-facing `beta-access` retains JWT verification.

An authorized health probe has this identity:

```json
{"ok":true,"health":"beta-invitation-email","processorAvailable":true,"enabled":false}
```

It checks the configuration/schema without claiming a delivery or contacting Resend. Missing, malformed, or failed configuration is a blocker. Set `processor_ready=true` only after verifying the correct deployed processor. This marker alone does not enable email.

### 3. Configure the GitHub environment

In the repository's GitHub settings, create or use the environment **`beta-invitation-email-production`**. Restrict its deployment branch to `main`. Store the shared project's server API key as the environment secret **`BETA_INVITATION_SERVICE_KEY`**. Use either a configured modern secret key (`sb_secret_...`) or the project's legacy service-role key; a publishable/anonymous key is not sufficient.

Copy the key directly between the project's API key settings and the GitHub environment secret form. Do not enter it in source or a command line. No Vault credential is required for this design. Required environment reviewers, if configured, must approve each scheduled job before it runs; do not describe an awaiting-approval job as operating automatically.

The workflow fixes the project reference to `egbieqvbwniaxgqjzqkp`. Its runner sends modern keys in `apikey`. For a legacy key, it sends bearer authorization and also supplies `apikey` for the REST heartbeat RPC. Both calls use fixed Supabase endpoints, block redirects, time out, and avoid logging credentials, recipients, message bodies, or raw provider responses.

Leave `BETA_INVITATION_EMAIL_SCHEDULER_ENABLED` absent or `false` until the environment secret, processor deployment, and metadata migration are ready.

### 4. Verify the automatic path without sending

With `ENABLE_BETA_INVITATION_EMAIL=false` and database invitation `enabled=false`, set the repository variable **`BETA_INVITATION_EMAIL_SCHEDULER_ENABLED=true`**. Trigger **Beta invitation email delivery** manually from `main`, or wait for its schedule.

A successful paused run verifies service authorization, the processor's schema check, and the heartbeat RPC. It reports zero processed/accepted invitations and leaves sending paused. Confirm the service-only scheduler-status RPC reports recent health metadata and that the invitation outbox remains empty. The owner screen continues to show paused sending until activation. A manual workflow run proves the runner can execute; inspect a scheduled run as well before relying on automatic retries.

If the Supabase, Resend, or GitHub dashboard session is unavailable, secure setup remains unfinished. Read-only readiness metadata cannot reveal or recover a credential.

### 5. Enable only the approved test

Review the active beta template and the one approved recipient. Do not activate a newer draft implicitly while configuring transport. With authorization for the test and verified provider configuration, enable the beta-only server flag and database invitation setting. An empty queue still sends nothing.

Use the explicit invitation action for the approved address. Inspect the delivery row, Resend acceptance ID, actual email content, and provider/inbox delivery evidence. Verify repeated submission does not create a second invitation. Do not queue the historical invitation list as a side effect of activation.

## Pausing and reconciliation

Set `BETA_INVITATION_EMAIL_SCHEDULER_ENABLED=false` to stop new scheduled jobs. Disable the beta invitation server/database gates to stop queued sending promptly; a fresh heartbeat can remain visible until its 30-minute window expires. A provider request already in progress cannot be recalled.

Keep queue rows, timestamps, and provider receipt IDs. Do not reset accepted or uncertain deliveries to resend after the idempotency window. Review the provider record first. A revoked invitation prevents future dispatch where possible; a message already submitted may still arrive.

## Tests and deployment verification

`node tests/beta-invitation-scheduler.mjs` uses synthetic HTTP responses. It covers:

- Default-off behavior, fixed destinations, and expected repository/branch context.
- Actual processor health before positive reporting, including paused operation.
- Failed probes, failed reports, both service-key header forms, and safe errors.
- Exactly one explicit target or at most five distinct queued deliveries.
- No immediate retry after uncertainty and no inference of inbox delivery.

`tests/sql/beta-invitation-email-scheduler.sql` is a transaction/rollback fixture for the isolated project. It uses no credentials, HTTP, recipient inserts, or sending activation. It checks actual anonymous/authenticated-role denial, service-only reporting, protected server timestamps, fresh/stale/future proof, same-run outcome updates, and unchanged outbox/settings.

Run the complete SQL file through its final `ROLLBACK`. Then verify the installed status has no positive test heartbeat and that delivery settings/outbox counts remain unchanged. Local mocks and rollback fixtures are not evidence of real-inbox delivery.

December 1 verification: the replacement heartbeat migration was applied to the isolated project, the SQL fixture passed and rolled back, and the metadata returned to null run/health timestamps with `configured=false`. Invitation delivery stayed off with zero queued records. The same heartbeat migration was then applied to the shared project. These checks did not add a credential, activate the workflow, or send email.

## Retired isolated experiment

The earlier Supabase Cron/`pg_net` approach was rejected during isolated testing: the hosted extension's schema/table privileges could not be reduced using the supported project role. No scheduler credential was added and no HTTP request was queued or sent. The final scheduler migration does not install those extensions or use Vault.

The isolated experiment remains inactive, without a scheduler credential, and with no queued HTTP requests. It is not used by the final design. No experimental Cron installer or unnecessary cleanup migration is published for production. The fresh installation chain uses only the GitHub heartbeat migration; do not activate or restore the rejected service-key-in-HTTP-queue design.

## References

- [Merged scheduler PR #15](https://github.com/taxman407-gpt/mealdaddy-website/pull/15)
- [GitHub: Scheduled workflow rules and delays](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)
- [GitHub: Deployment environments and protection rules](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments)
- [GitHub: Using secrets in Actions](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets)
- [Supabase: API keys](https://supabase.com/docs/guides/getting-started/api-keys)
- [Supabase: Background task limits](https://supabase.com/docs/guides/functions/background-tasks)
