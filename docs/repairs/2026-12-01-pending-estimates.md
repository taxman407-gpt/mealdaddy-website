# Pending nutrition estimate repair — December 1, 2026

## Confirmed defects

The meal estimator requested an external-provider monthly reservation limit of 1,000,000,000 micros. The deployed `reserve_ai_usage` RPC permits at most 3,000,000 and requires a reservation of at least 1 micro. Personal-key and sponsored meal estimates therefore failed before contacting their selected provider.

The browser also had three independent failure paths:

- A failed local draft deletion or ledger refresh after a successful insert could prevent the estimator request from starting.
- AI-dependent edits and photo corrections could replace saved nutrition with a pending row before checking whether the selected connection was available.
- Quick Log could show a successful calculation before confirming that usable nutrition had been saved to the account's ledger.

These reproducible defects do not establish the exact historical cause of every unfinished entry. Old pending rows have no durable failure history. A pending row is unfinished work, not an active background job.

## Corrected behavior

The estimator now uses the existing permitted reservation cap. External requests reserve 1 micro and settle at zero hosted cost. Hosted and trial budgets, daily limits, concurrency limits, authentication, entry ownership, and stale-edit protection are unchanged.

AI-dependent edits check the selected connection before uploading or replacing the entry. Portion-only edits using saved nutrition and plain-water edits remain available without an AI connection. After a committed save, local draft cleanup and display refresh failures do not interrupt the calculation. A verified saved result reconciles the loaded ledger and pending count even if a full refresh fails.

Quick Log shows completion only after an account-scoped read confirms an `estimated` row with usable nutrition. A timeout or accounting failure can still be recognized as successful if the result was saved. An HTTP success without a saved result remains visibly unfinished. Recovery is explicit and bounded; there is no automatic provider switch, background retry, or duplicate meal creation.

## Remaining funding limitation

The current reservation RPC applies a shared monthly gate to externally funded requests as well as hosted requests. An account already at 3,000,000 micros of hosted usage cannot reserve the required additional 1 micro for an external request. The estimator now reports that restriction explicitly instead of returning an unexplained reservation error.

A funding-aware accounting migration belongs to the deferred BYOK work. The shared external-limit helper used by saved-food analysis, leftovers, coaching, and recipe recreation also needs that separate review; this focused repair changes only the meal estimator.

## Deployment and verification

The reviewed estimator package was deployed as `beta-estimate-entry` version 10 with JWT verification enabled. All 13 deployed source files match the prepared package; only the estimator entrypoint differs from version 9. Production function names were not deployed.

The runtime test harness now enforces the deployed reservation contract instead of accepting every reservation. It covers personal OpenAI, Claude and Gemini, sponsored Claude and Gemini, zero hosted-cost settlement, monthly boundaries, and no provider call or ledger write when allowance, concurrency, daily or pause gates reject a request. These are simulated provider tests, not evidence of live Claude or Gemini credentials or availability.

The frontend regression checks exercise the actual save/edit handlers, post-save cleanup and refresh failures, missing connections, persisted-result verification, duplicate request identities, and the feedback lifecycle. All 93 repository test files pass, as do the standard build, private-beta build, and whitespace checks. App/client/feedback asset versions are updated together, with a regression assertion that the logger and request observer share the same feedback module instance. Deployed frontend verification is recorded with the release pull request.
