alter table public.lifetime_licenses
  add column maintenance_subscription_id text unique,
  add column maintenance_customer_id text,
  add column maintenance_renewal_status text,
  add column maintenance_cancel_at_period_end boolean not null default false;

-- The reservation trigger already holds this same pool lock through commit.
create function app_private.prevent_duplicate_founding_checkout()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if new.kind <> 'purchase' then return new; end if;
  perform pg_advisory_xact_lock(197023,2000);
  if exists (select 1 from public.lifetime_checkout_quotes where checkout_session_id=new.checkout_session_id) then return new; end if;
  if new.amount_cents is distinct from (case new.plan_key when 'core' then 35000 when 'byo' then 25000 end)
     or (select sales_closed from app_private.founding_license_policy where singleton) then
    raise exception 'FOUNDING_SALES_CLOSED';
  end if;
  if exists (select 1 from public.lifetime_licenses where user_id=new.user_id)
     or exists (select 1 from public.lifetime_checkout_quotes q join app_private.founding_license_slots s using(checkout_session_id)
                where q.user_id=new.user_id and s.state in ('held','purchased')) then
    raise exception 'ALREADY_RESERVED';
  end if;
  return new;
end $$;
create trigger prevent_duplicate_founding_checkout before insert on public.lifetime_checkout_quotes
for each row execute function app_private.prevent_duplicate_founding_checkout();

create function public.record_founding_renewal(p_subscription text,p_invoice text,p_intent text,p_amount bigint,
  p_paid_at timestamptz,p_start timestamptz,p_end timestamptz)
returns void language plpgsql security invoker set search_path='' as $$
declare lic public.lifetime_licenses%rowtype;
begin
  select * into strict lic from public.lifetime_licenses where maintenance_subscription_id=p_subscription for update;
  if exists(select 1 from public.lifetime_payments where checkout_session_id=p_invoice and user_id=lic.user_id and payment_intent_id=p_intent) then return; end if;
  if lic.status <> 'paid' or p_amount is distinct from (case lic.plan_key when 'core' then 6000 else 4200 end)
    or p_start::date < (lic.purchased_at + interval '3 years')::date or p_end <= p_start then
    raise exception 'INVALID_RENEWAL';
  end if;
  insert into public.lifetime_payments(checkout_session_id,payment_intent_id,user_id,plan_key,kind,amount_cents,paid_at,prior_access_through,access_through)
    values(p_invoice,p_intent,lic.user_id,lic.plan_key,'maintenance',p_amount,p_paid_at,lic.maintenance_paid_through,p_end);
  update public.lifetime_licenses set maintenance_paid_through=greatest(maintenance_paid_through,p_end),updated_at=now() where user_id=lic.user_id;
end $$;
revoke all on function public.record_founding_renewal(text,text,text,bigint,timestamptz,timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function public.record_founding_renewal(text,text,text,bigint,timestamptz,timestamptz,timestamptz) to service_role;

alter table public.stripe_checkout_sessions add column is_founding boolean not null default false;
create function app_private.guard_founding_checkout_overlap()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if new.status <> 'open' then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended(new.user_id::text,1402));
  if exists(select 1 from public.stripe_checkout_sessions s where s.user_id=new.user_id
    and s.checkout_session_id<>new.checkout_session_id and s.status='open' and (s.is_founding or new.is_founding)) then
    raise exception 'ALREADY_RESERVED';
  end if;
  return new;
end $$;
create trigger guard_founding_checkout_overlap before insert on public.stripe_checkout_sessions
for each row execute function app_private.guard_founding_checkout_overlap();
