-- Run only against the isolated project. Every fixture/change is rolled back.
begin;
insert into auth.users(id,email,email_confirmed_at) values
  ('00000000-0000-4000-8000-00000000be01','beta-email-qa-owner@example.invalid',now()),
  ('00000000-0000-4000-8000-00000000be02','beta-email-qa-registered@example.invalid',now());
insert into public.owner_accounts(user_id) values ('00000000-0000-4000-8000-00000000be01');
set local role service_role;
do $$
declare owner_id uuid := '00000000-0000-4000-8000-00000000be01'; r jsonb; again jsonb; claimed jsonb;
  outcome jsonb; frozen jsonb; delivery_id uuid; token uuid; caught boolean; i integer; live_count bigint;
begin
  select count(*) into live_count from public.welcome_email_deliveries;
  update public.beta_invitation_email_settings set enabled=false,processor_ready=false where id;
  caught := false;
  begin perform public.queue_beta_invitation_email(owner_id,'beta-email-qa-disabled@example.invalid','core');
  exception when others then caught := true; end;
  if not caught or exists(select 1 from app_private.beta_invitations where email='beta-email-qa-disabled@example.invalid') then
    raise exception 'Disabled queue changed approval or created email';
  end if;
  if public.claim_beta_invitation_email() is not null then raise exception 'Disabled processor claimed mail'; end if;
  perform public.manage_beta_invitation(owner_id,'beta-email-qa-approve-only@example.invalid','core',true);
  perform public.manage_beta_invitation(owner_id,'beta-email-qa-approve-only@example.invalid','byo',true);
  if exists(select 1 from public.beta_invitation_email_deliveries where invitation_email='beta-email-qa-approve-only@example.invalid') then
    raise exception 'Approve-only or plan change queued email';
  end if;
  update public.beta_invitation_email_settings set enabled=true,processor_ready=true where id;
  update public.welcome_email_templates set active_subject='Frozen beta invitation',active_body=E'Welcome to the beta.\n\nSign in: {{signInUrl}}',active_version=19 where channel='beta';

  -- Invalid owner cannot mutate invitation/access or queue state.
  caught := false;
  begin perform public.queue_beta_invitation_email('00000000-0000-4000-8000-00000000be02','beta-email-qa-unauthorized@example.invalid','core');
  exception when others then caught := true; end;
  if not caught or exists(select 1 from app_private.beta_invitations where email='beta-email-qa-unauthorized@example.invalid') then raise exception 'Non-owner queued invitation'; end if;

  -- Deliberately fail the INSERT after approval, proving the whole RPC rolls back.
  update public.welcome_email_templates set active_version=0 where channel='beta';
  caught := false;
  begin perform public.queue_beta_invitation_email(owner_id,'beta-email-qa-atomic@example.invalid','core');
  exception when check_violation then caught := true; end;
  if not caught or exists(select 1 from app_private.beta_invitations where email='beta-email-qa-atomic@example.invalid') then raise exception 'Partial approval survived failed queue insert'; end if;
  update public.welcome_email_templates set active_version=19 where channel='beta';

  -- No auth account is required. Duplicate owner clicks reuse one immutable event.
  r := public.queue_beta_invitation_email(owner_id,' BETA-EMAIL-QA-NEW@example.invalid ','core');
  delivery_id := (r->'delivery'->>'id')::uuid;
  if (r->>'created')::boolean is not true or r->'delivery'->>'status'<>'pending' then raise exception 'Initial invitation was not queued'; end if;
  again := public.queue_beta_invitation_email(owner_id,'beta-email-qa-new@example.invalid','byo');
  if (again->>'created')::boolean is not false or again->'delivery'->>'id'<>delivery_id::text or again->>'plan'<>'core' then raise exception 'Repeated send changed event or plan'; end if;
  select payload into frozen from public.beta_invitation_email_deliveries where id=delivery_id;
  if frozen->>'from'<>'welcome@mail.mealdaddy.ai' or frozen->'to'->>0<>'beta-email-qa-new@example.invalid'
    or frozen->>'subject'<>'Frozen beta invitation'
    or position('https://mealdaddy-october-test.taxman407.workers.dev/app/auth.html' in frozen->>'text')=0 then raise exception 'Wrong frozen beta email payload'; end if;
  update public.welcome_email_templates set active_subject='New active version',active_body='Changed. {{signInUrl}}',active_version=20 where channel='beta';
  if (select payload from public.beta_invitation_email_deliveries where id=delivery_id)<>frozen then raise exception 'Template publication changed queued mail'; end if;
  caught := false;
  begin update public.beta_invitation_email_deliveries set payload=jsonb_set(payload,'{subject}','"Changed"') where id=delivery_id;
  exception when others then caught := true; end;
  if not caught then raise exception 'Frozen payload was mutable'; end if;

  -- Lease excludes another worker; stale receipts cannot mutate this delivery.
  claimed := public.claim_beta_invitation_email(delivery_id); token := (claimed->>'lease_token')::uuid;
  if (claimed->>'attempts')::integer<>1 or public.claim_beta_invitation_email(delivery_id) is not null then raise exception 'Concurrent worker reused lease'; end if;
  if public.complete_beta_invitation_email(delivery_id,gen_random_uuid(),'failed',null,'PROVIDER_422',false) is not null then raise exception 'Stale lease changed delivery'; end if;
  if public.authorize_beta_invitation_email_dispatch(delivery_id,token) is not true then raise exception 'Valid dispatch denied'; end if;
  outcome := public.complete_beta_invitation_email(delivery_id,token,'pending',null,'PROVIDER_503',true);
  if outcome->>'status'<>'pending' or public.claim_beta_invitation_email(delivery_id) is not null then raise exception 'Retry ignored backoff'; end if;
  update public.beta_invitation_email_deliveries set next_attempt_at=now()-interval '1 minute' where id=delivery_id;
  claimed := public.claim_beta_invitation_email(delivery_id); token := (claimed->>'lease_token')::uuid;
  if claimed->'payload'<>frozen then raise exception 'Retry changed payload'; end if;
  perform public.authorize_beta_invitation_email_dispatch(delivery_id,token);
  outcome := public.complete_beta_invitation_email(delivery_id,token,'failed',null,'PROVIDER_401',false);
  if outcome->>'status'<>'review_required' then raise exception 'Prior ambiguous outcome was mislabeled as definite failure'; end if;

  -- Revoke before dispatch cancels; restoring access does not enqueue or reset mail.
  r := public.queue_beta_invitation_email(owner_id,'beta-email-qa-revoke@example.invalid','core');
  delivery_id := (r->'delivery'->>'id')::uuid;
  claimed := public.claim_beta_invitation_email(delivery_id); token := (claimed->>'lease_token')::uuid;
  perform public.manage_beta_invitation(owner_id,'beta-email-qa-revoke@example.invalid','core',false);
  if public.beta_invitation_email_delivery_status(delivery_id)->>'status'<>'canceled' or public.authorize_beta_invitation_email_dispatch(delivery_id,token) then raise exception 'Revoked invitation could dispatch'; end if;
  perform public.manage_beta_invitation(owner_id,'beta-email-qa-revoke@example.invalid','byo',true);
  again := public.queue_beta_invitation_email(owner_id,'beta-email-qa-revoke@example.invalid','byo');
  if again->'delivery'->>'status'<>'canceled' or (again->>'created')::boolean then raise exception 'Restore resent canceled invitation'; end if;

  -- Revoke after network dispatch is ambiguous, but a late accepted receipt is retained.
  r := public.queue_beta_invitation_email(owner_id,'beta-email-qa-inflight@example.invalid','core');
  delivery_id := (r->'delivery'->>'id')::uuid;
  claimed := public.claim_beta_invitation_email(delivery_id); token := (claimed->>'lease_token')::uuid;
  perform public.authorize_beta_invitation_email_dispatch(delivery_id,token);
  perform public.manage_beta_invitation(owner_id,'beta-email-qa-inflight@example.invalid','core',false);
  if public.beta_invitation_email_delivery_status(delivery_id)->>'status'<>'review_required' then raise exception 'In-flight mail falsely marked canceled'; end if;
  outcome := public.complete_beta_invitation_email(delivery_id,token,'sent','synthetic-provider-receipt',null,false);
  if outcome->>'status'<>'sent' or outcome->>'providerMessageId'<>'synthetic-provider-receipt' or outcome->>'acceptedAt' is null then raise exception 'Late provider receipt lost'; end if;

  -- Six attempts and 23 hours bound retries inside Resend's idempotency lifetime.
  r := public.queue_beta_invitation_email(owner_id,'beta-email-qa-retry@example.invalid','core'); delivery_id := (r->'delivery'->>'id')::uuid;
  for i in 1..6 loop
    update public.beta_invitation_email_deliveries set next_attempt_at=now()-interval '1 minute' where id=delivery_id;
    claimed := public.claim_beta_invitation_email(delivery_id); token := (claimed->>'lease_token')::uuid;
    if (claimed->>'attempts')::integer<>i then raise exception 'Wrong retry attempt'; end if;
    perform public.authorize_beta_invitation_email_dispatch(delivery_id,token);
    outcome := public.complete_beta_invitation_email(delivery_id,token,'pending',null,'DELIVERY_UNCERTAIN',true);
  end loop;
  if outcome->>'status'<>'review_required' or public.claim_beta_invitation_email(delivery_id) is not null then raise exception 'Unbounded retry'; end if;
  r := public.queue_beta_invitation_email(owner_id,'beta-email-qa-window@example.invalid','core'); delivery_id := (r->'delivery'->>'id')::uuid;
  update public.beta_invitation_email_deliveries set first_attempt_at=now()-interval '24 hours' where id=delivery_id;
  claimed := public.claim_beta_invitation_email(delivery_id);
  outcome := public.beta_invitation_email_delivery_status(delivery_id);
  if claimed is not null or outcome->>'status'<>'review_required' then raise exception 'Expired idempotency window retried'; end if;

  -- Existing registered recipients still receive the correct beta access grant.
  r := public.queue_beta_invitation_email(owner_id,'beta-email-qa-registered@example.invalid','byo');
  if not exists(select 1 from public.complimentary_access_grants where user_id='00000000-0000-4000-8000-00000000be02' and status='active' and plan_key='byo' and access_type='beta') then raise exception 'Approval did not grant beta access'; end if;
  if (select count(*) from public.welcome_email_deliveries)<>live_count then raise exception 'Invitation queue touched live welcomes'; end if;
  if has_table_privilege('authenticated','public.beta_invitation_email_deliveries','SELECT')
    or has_table_privilege('anon','public.beta_invitation_email_settings','UPDATE')
    or has_function_privilege('authenticated','public.queue_beta_invitation_email(uuid,text,text)','EXECUTE')
    or has_function_privilege('anon','public.authorize_beta_invitation_email_dispatch(uuid,uuid)','EXECUTE') then raise exception 'Client role can access invitation delivery'; end if;
end $$;
reset role;
rollback;
select 'Beta invitation email SQL acceptance passed; fixture transaction rolled back.' as result,
  (select count(*) from app_private.beta_invitations where email like 'beta-email-qa-%') as remaining_fixture_invitations,
  (select count(*) from public.beta_invitation_email_deliveries where invitation_email like 'beta-email-qa-%') as remaining_fixture_deliveries;
