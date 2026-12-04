# December 4 product release

Completed product capabilities are promoted from beta without referral/commission screens or new paid plans. Existing checkout, Stripe webhooks and public marketing remain unchanged. Beta stays on its separate feature branch and Worker.

## Verification

The full selected production regression suite passed locally after product integration, including backend security, conditional MFA, entry replacement, recipe previews, saved-food defaults, password recovery, drafts, portion math and pending-estimate recovery. GitHub Cloudflare build compatibility and meal-edit replacement workflows passed on 387b10d5f8af82f51632581f3a79c654247e5b31.

Isolated synthetic browser review checked Log, Entries, Today, Pick a Plan, Plan and More. Desktop and 390px mobile edit views were inspected. Fixed low-contrast photo fieldset labels, stretched portion controls and ledger action text. Browser save changed one synthetic meal from 300 to 150 calories at 50%, with protein 20g to 10g and fiber 4g to 2g. No customer records were edited and no paid provider call was made for these browser checks. Physical Android Back and end-to-end real-provider acceptance were not performed in this release session.

## Deployment and rollback

Pre-release production source: 1c7a8f82e8271ec4824b1290e8aad4db2c07911a, retained in backup/live-before-20261204-release. Pre-release Cloudflare version: ea7eb341, observed at 100% traffic immediately before release.

Five product APIs are deployed under release-20261204- prefixed names with JWT verification. Existing production API names and beta API names remain unchanged. Restore the previous Cloudflare version to roll back both the frontend and the frontend's original API routing; no destructive database rollback is required. Retain the new endpoints while any open updated clients may still reference them.

No customer accounts or meal history are migrated or deleted. Existing shared tables support the released features. No production pricing, payout, referral activation, or Stripe webhook changes were made.

The synthetic review Worker is for visual checks only; its mock client is never part of the production bundle.
