-- The original quote keeps the undiscounted founding price for seat allocation.
alter table public.lifetime_checkout_quotes
  add column upgrade_subscription_id text,
  add column upgrade_customer_id text,
  add column upgrade_invoice_id text,
  add column upgrade_period_end timestamptz,
  add column upgrade_credit_cents integer not null default 0,
  add constraint valid_monthly_upgrade_quote check (
    (upgrade_subscription_id is null and upgrade_customer_id is null and upgrade_invoice_id is null
      and upgrade_period_end is null and upgrade_credit_cents=0)
    or (kind='purchase' and upgrade_subscription_id is not null and upgrade_customer_id is not null
      and upgrade_period_end is not null and upgrade_credit_cents between 0 and amount_cents-1
      and (upgrade_credit_cents=0 or upgrade_invoice_id is not null))
  );
create index lifetime_upgrade_subscription_idx on public.lifetime_checkout_quotes(upgrade_subscription_id)
  where upgrade_subscription_id is not null;
