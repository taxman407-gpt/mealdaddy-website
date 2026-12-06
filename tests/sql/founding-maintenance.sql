-- Run in an empty disposable database.
begin;
create schema app_private;
create role anon;
create role authenticated;
create role service_role;
create table app_private.founding_license_policy(singleton boolean primary key,sales_closed boolean,core_sales_closed boolean,counter_visible boolean);
insert into app_private.founding_license_policy values(true,false,false,true);
create table app_private.founding_license_slots(checkout_session_id text primary key,state text,plan_key text);
create table public.lifetime_checkout_quotes(checkout_session_id text primary key,user_id text,plan_key text,kind text,amount_cents int,price_id text);
create table public.stripe_checkout_sessions(checkout_session_id text primary key,user_id text,status text);
create table public.lifetime_licenses(user_id text primary key,plan_key text,status text,purchased_at timestamptz,maintenance_paid_through timestamptz,updated_at timestamptz);
create table public.lifetime_payments(checkout_session_id text primary key,payment_intent_id text unique,user_id text,plan_key text,kind text,amount_cents bigint,paid_at timestamptz,prior_access_through timestamptz,access_through timestamptz,status text default 'paid');
\ir ../../supabase/patches/shared_founding_license_pool.sql
\ir ../../supabase/patches/founding_automatic_maintenance.sql
\ir ../../supabase/patches/founding_monthly_upgrade_credit.sql
create trigger reserve before insert or update on public.lifetime_checkout_quotes for each row execute function app_private.hold_founding_license();
create trigger reconcile after insert or update on public.lifetime_payments for each row execute function app_private.update_founding_purchase();
create trigger release_slot after update on public.stripe_checkout_sessions for each row execute function app_private.release_founding_checkout();
insert into app_private.founding_license_slots select 'sold-'||n,'purchased','byo' from generate_series(1,1999)n;
insert into public.stripe_checkout_sessions values('last','tester','open',true);
insert into public.lifetime_checkout_quotes values('last','tester','core','purchase',35000,'price');
do $$ begin
 begin insert into public.stripe_checkout_sessions values('other','tester','open',false); raise 'missed overlap'; exception when others then if sqlerrm <> 'ALREADY_RESERVED' then raise; end if; end;
 begin insert into public.lifetime_checkout_quotes values('over','buyer','byo','purchase',25000,'price'); raise 'oversold'; exception when check_violation then null; end;
end $$;
update public.stripe_checkout_sessions set status='expired' where checkout_session_id='last';
insert into public.stripe_checkout_sessions values('paid','tester','open',true);
insert into public.lifetime_checkout_quotes(checkout_session_id,user_id,plan_key,kind,amount_cents,price_id,upgrade_subscription_id,upgrade_customer_id,upgrade_invoice_id,upgrade_period_end,upgrade_credit_cents)
 values('paid','tester','byo','purchase',25000,'price','sub_old','customer','monthly_invoice','2027-01-01',500);
insert into public.lifetime_payments(checkout_session_id,kind,status,plan_key) values('paid','purchase','paid','byo');
insert into public.lifetime_licenses(user_id,plan_key,status,purchased_at,maintenance_paid_through,maintenance_subscription_id) values('tester','byo','paid','2026-12-06','2029-12-06','sub');
do $$ begin
 if not (public.founding_license_availability()->>'soldOut')::boolean then raise 'pool still open'; end if;
 begin insert into public.lifetime_checkout_quotes values('regular','next','core','purchase',39500,'price'); raise 'regular checkout open'; exception when others then if sqlerrm <> 'FOUNDING_SALES_CLOSED' then raise; end if; end;
 begin perform public.record_founding_renewal('sub','early','pi0',4200,'2028-12-06','2028-12-06','2029-12-06'); raise 'charged early'; exception when others then if sqlerrm <> 'INVALID_RENEWAL' then raise; end if; end;
 perform public.record_founding_renewal('sub','year4','pi1',4200,'2029-12-07','2029-12-06','2030-12-06');
 perform public.record_founding_renewal('sub','year4','pi1',4200,'2029-12-07','2029-12-06','2030-12-06');
 if (select maintenance_paid_through from public.lifetime_licenses where user_id='tester') <> '2030-12-06'::timestamptz then raise 'incorrect paid through date'; end if;
 if (select count(*) from public.lifetime_payments where kind='maintenance')<>1 then raise 'duplicate renewal'; end if;
end $$;
rollback;
