-- Upgrade the installed Founding offers to one adjustable pool. The existing
-- transaction lock serializes both purchase types, expirations and fulfillment.
select pg_advisory_xact_lock(197023, 2000);

alter table app_private.founding_license_policy
  add column capacity integer not null default 2000 check (capacity > 0);

do $$
begin
  if (select count(*) from app_private.founding_license_slots where state in ('held','purchased')) > 2000 then
    raise exception 'Existing commitments exceed the proposed shared founding limit';
  end if;
end $$;

update app_private.founding_license_policy
set sales_closed = sales_closed or core_sales_closed or
      (select count(*) from app_private.founding_license_slots where state = 'purchased') >= capacity,
    core_sales_closed = sales_closed or core_sales_closed or
      (select count(*) from app_private.founding_license_slots where state = 'purchased') >= capacity
where singleton;

create or replace function app_private.hold_founding_license()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  policy app_private.founding_license_policy%rowtype;
  founding_price integer;
  regular_price integer;
begin
  if tg_op = 'UPDATE' then
    if (new.checkout_session_id, new.user_id, new.plan_key, new.kind, new.amount_cents, new.price_id)
       is distinct from (old.checkout_session_id, old.user_id, old.plan_key, old.kind, old.amount_cents, old.price_id) then
      raise exception 'IMMUTABLE_FOUNDING_QUOTE';
    end if;
    return new;
  end if;
  if new.kind <> 'purchase' then return new; end if;
  perform pg_advisory_xact_lock(197023, 2000);
  select * into strict policy from app_private.founding_license_policy where singleton for update;
  -- A retry of an existing checkout must never consume a second slot.
  if exists (select 1 from public.lifetime_checkout_quotes q where q.checkout_session_id = new.checkout_session_id) then
    return new;
  end if;
  founding_price := case new.plan_key when 'core' then 35000 when 'byo' then 25000 end;
  regular_price := case new.plan_key when 'core' then 39500 when 'byo' then 29500 end;
  if policy.sales_closed then
    if new.amount_cents is distinct from regular_price then raise exception 'REGULAR_LIFETIME_PRICE_REQUIRED'; end if;
    return new;
  end if;
  if new.amount_cents is distinct from founding_price then raise exception 'FOUNDING_LIFETIME_PRICE_REQUIRED'; end if;
  if (select count(*) from app_private.founding_license_slots where state in ('held','purchased')) >= policy.capacity then
    raise exception 'FOUNDING_LICENSES_RESERVED' using errcode='23514';
  end if;
  insert into app_private.founding_license_slots(checkout_session_id, state, plan_key)
    values (new.checkout_session_id, 'held', new.plan_key);
  return new;
end $$;

create or replace function app_private.update_founding_purchase()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if new.kind <> 'purchase' then return new; end if;
  perform pg_advisory_xact_lock(197023, 2000);
  update app_private.founding_license_slots
     set state = case when new.status='refunded' then 'refunded' else 'purchased' end
   where checkout_session_id = new.checkout_session_id and plan_key = new.plan_key
     and (state in ('held','purchased') or (state='refunded' and new.status='refunded'));
  if not found then
    if exists (select 1 from public.lifetime_checkout_quotes q where q.checkout_session_id=new.checkout_session_id
      and q.plan_key=new.plan_key and q.kind='purchase'
      and q.amount_cents=case new.plan_key when 'core' then 39500 when 'byo' then 29500 end) then return new; end if;
    raise exception 'FOUNDING_RESERVATION_REQUIRED';
  end if;
  update app_private.founding_license_policy set sales_closed=true, core_sales_closed=true
    where singleton and not sales_closed and
      (select count(*) from app_private.founding_license_slots where state='purchased') >= capacity;
  return new;
end $$;

create or replace function app_private.release_founding_checkout()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if new.status in ('expired','failed') then
    perform pg_advisory_xact_lock(197023, 2000);
    update app_private.founding_license_slots set state='released'
      where checkout_session_id=new.checkout_session_id and state='held';
  end if;
  return new;
end $$;

-- Keep the old per-plan response shape for pricing callers. Both keys describe
-- the same pool. Paid purchases drive the public counter; holds reserve capacity.
create or replace function public.founding_license_availability()
returns jsonb language sql stable security invoker set search_path = '' as $$
  with purchases as (
    select count(*) as sold from app_private.founding_license_slots where state='purchased'
  ), pool as (
    select jsonb_build_object('capacity', p.capacity, 'counterVisible', p.counter_visible,
      'remaining', case when p.sales_closed then 0 else greatest(0, p.capacity - purchases.sold) end,
      'soldOut', p.sales_closed, 'nearLimit', purchases.sold >= ceil(p.capacity * 0.9)) as state
      from app_private.founding_license_policy p cross join purchases where singleton
  )
  select state || jsonb_build_object('scope','shared','plans',jsonb_build_object('core',state,'byo',state)) from pool;
$$;

-- An authorized future expansion can set capacity to the new total and reset
-- sales_closed and core_sales_closed together. Refunds alone never reopen a sellout.
