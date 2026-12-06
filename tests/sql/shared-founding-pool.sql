-- Disposable database fixture. Load the production patch where indicated.
begin;
create schema app_private;
create table app_private.founding_license_policy(singleton boolean primary key, sales_closed boolean, core_sales_closed boolean, counter_visible boolean);
insert into app_private.founding_license_policy values(true,false,false,true);
create table app_private.founding_license_slots(checkout_session_id text primary key, state text, plan_key text);
create table public.lifetime_checkout_quotes(checkout_session_id text primary key, user_id text default 'test', plan_key text, kind text, amount_cents int, price_id text default 'price');
create table public.lifetime_payments(checkout_session_id text primary key, plan_key text, kind text, status text);
create table public.stripe_checkout_sessions(checkout_session_id text primary key, status text);
\ir ../../supabase/patches/shared_founding_license_pool.sql
create trigger reserve before insert or update on public.lifetime_checkout_quotes for each row execute function app_private.hold_founding_license();
create trigger reconcile after insert or update on public.lifetime_payments for each row execute function app_private.update_founding_purchase();
create trigger release_slot after update on public.stripe_checkout_sessions for each row execute function app_private.release_founding_checkout();

insert into app_private.founding_license_slots select 'earlier-'||i,'purchased',case when i%2=0 then 'byo' else 'core' end from generate_series(1,1999)i;
insert into public.lifetime_checkout_quotes(checkout_session_id,plan_key,kind,amount_cents) values ('hold','byo','purchase',25000);
insert into public.lifetime_checkout_quotes(checkout_session_id,plan_key,kind,amount_cents) values ('hold','byo','purchase',25000) on conflict(checkout_session_id) do update set amount_cents=excluded.amount_cents;
do $$ declare v jsonb := public.founding_license_availability(); begin
 if (v->>'remaining')::int <> 1 or v#>'{plans,core}' <> v#>'{plans,byo}' then raise exception 'Counters are not shared'; end if;
 begin
   insert into public.lifetime_checkout_quotes(checkout_session_id,plan_key,kind,amount_cents) values ('over','core','purchase',35000);
   raise exception 'A second plan oversold the pool';
 exception when check_violation then null; end;
end $$;
insert into public.stripe_checkout_sessions values('hold','open');
update public.stripe_checkout_sessions set status='expired' where checkout_session_id='hold';
insert into public.lifetime_checkout_quotes(checkout_session_id,plan_key,kind,amount_cents) values ('last','core','purchase',35000);
insert into public.lifetime_payments values ('last','core','purchase','paid');
update public.lifetime_payments set status='paid' where checkout_session_id='last';
do $$ declare v jsonb := public.founding_license_availability(); begin
 if (v->>'remaining')::int<>0 or not (v#>>'{plans,core,soldOut}')::boolean or not (v#>>'{plans,byo,soldOut}')::boolean then raise exception 'Shared sellout was not enforced'; end if;
end $$;
insert into public.lifetime_checkout_quotes(checkout_session_id,plan_key,kind,amount_cents) values ('regular','byo','purchase',29500),('renew','core','maintenance',6000);
insert into public.lifetime_payments values ('regular','byo','purchase','paid'),('renew','core','maintenance','paid');
update public.lifetime_payments set status='refunded' where checkout_session_id='last';
do $$ begin
 if not (public.founding_license_availability()->>'soldOut')::boolean then raise exception 'Refund reopened a closed pool'; end if;
 if exists(select 1 from app_private.founding_license_slots where checkout_session_id in ('regular','renew')) then raise exception 'Non-founding payments counted'; end if;
end $$;
update app_private.founding_license_policy set capacity=2100, sales_closed=false, core_sales_closed=false where singleton;
insert into public.lifetime_checkout_quotes(checkout_session_id,plan_key,kind,amount_cents) values ('expanded','byo','purchase',25000);
do $$ begin
 if (public.founding_license_availability()->>'capacity')::int<>2100 then raise exception 'Expansion unavailable'; end if;
end $$;
rollback;
