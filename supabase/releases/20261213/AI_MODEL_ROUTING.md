# Central hosted model routing — 2026-12-13

The migration creates a service-role-only table with a default model per environment and optional feature overrides. Each hosted request reads the route at runtime. The safe default is gpt-5.6-luna; user-selected BYOK and sponsor-paid connections retain their model and provider. Do not switch customer funding sources. Test image input, reasoning settings, structured outputs, search tools, actual provider access and cost accounting before approving a new hosted model; the current helper does not perform automatic provider failover.

Deployment on 2026-12-13: live project production release endpoints, beta aliases and legacy aliases migrated; isolated beta hosted-capable functions migrated. For shared-project beta packages compile PRIVATE_BETA_DEPLOYMENT=true or explicitly pin routing environment to beta. Never infer environment from a client parameter. Keep authenticated/JWT checks and prior access gates unchanged. The December 11 release manifest pins pre-routing function versions and must be re-reviewed/rebased before deployment to avoid reverting the model configuration.

Initial default: gpt-5.6-luna in both environments. No public frontend release was promoted with this backend update. Owner UI integration and a signed-in end-to-end verification are separate acceptance checks.
