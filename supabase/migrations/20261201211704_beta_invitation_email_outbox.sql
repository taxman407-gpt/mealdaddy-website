-- Separate from verified-account welcomes. No trigger, backfill, or activation.
create table public.beta_invitation_email_settings (
  id boolean primary key default true check (id),
  enabled boolean not null default false,
  processor_ready boolean not null default false,
  from_email text not null default 'welcome@mail.mealdaddy.ai'
    check (from_email !~ '[[:space:]]' and from_email ~ '^[^@]+@[^@]+\.[^@]+$' and length(from_email) <= 254),
  sign_in_url text not null default 'https://mealdaddy-october-test.taxman407.workers.dev/app/auth.html'
    check (sign_in_url = 'https://mealdaddy-october-test.taxman407.workers.dev/app/auth.html'),
  updated_at timestamptz not null default now()
);
insert into public.beta_invitation_email_settings(id) values (true);

create table public.beta_invitation_email_deliveries (
  id uuid primary key default gen_random_uuid(),
  invitation_email text not null unique references app_private.beta_invitations(email) on delete restrict,
  recipient text not null check (recipient = invitation_email),
  queued_by uuid references auth.users(id) on delete set null,
  status text not null default 'pending' check (status in ('pending','sending','sent','failed','review_required','canceled')),
  template_version integer not null check (template_version > 0),
  template_snapshot jsonb not null,
  from_email text not null,
  sign_in_url text not null check (sign_in_url = 'https://mealdaddy-october-test.taxman407.workers.dev/app/auth.html'),
  payload jsonb not null,
  attempts integer not null default 0 check (attempts between 0 and 6),
  first_attempt_at timestamptz,
  next_attempt_at timestamptz not null default now(),
  lease_token uuid,
  lease_until timestamptz,
  dispatch_started_at timestamptz,
  delivery_uncertain boolean not null default false,
  provider_message_id text,
  last_error_code text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index beta_invitation_email_due on public.beta_invitation_email_deliveries(status,next_attempt_at,created_at);
alter table public.beta_invitation_email_settings enable row level security;
alter table public.beta_invitation_email_deliveries enable row level security;
revoke all on public.beta_invitation_email_settings, public.beta_invitation_email_deliveries from public, anon, authenticated;
grant select, update on public.beta_invitation_email_settings to service_role;
grant select, insert, update on public.beta_invitation_email_deliveries to service_role;

create function app_private.freeze_beta_invitation_email() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if new.id is distinct from old.id or new.invitation_email is distinct from old.invitation_email
    or new.recipient is distinct from old.recipient or new.template_version is distinct from old.template_version
    or new.template_snapshot is distinct from old.template_snapshot or new.from_email is distinct from old.from_email
    or new.sign_in_url is distinct from old.sign_in_url or new.payload is distinct from old.payload
    or new.created_at is distinct from old.created_at then
    raise exception 'Invitation email payload is immutable';
  end if;
  return new;
end $$;
revoke all on function app_private.freeze_beta_invitation_email() from public, anon, authenticated, service_role;
create trigger freeze_beta_invitation_email before update on public.beta_invitation_email_deliveries
for each row execute function app_private.freeze_beta_invitation_email();

create function public.beta_invitation_email_configuration() returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('enabled',s.enabled,'processorReady',s.processor_ready,'from',s.from_email,
    'signInUrl',s.sign_in_url,'templateVersion',t.active_version)
  from public.beta_invitation_email_settings s left join public.welcome_email_templates t on t.channel='beta' where s.id;
$$;

create function public.beta_invitation_email_preview(requested_actor uuid) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare result jsonb;
begin
  if not exists(select 1 from public.owner_accounts where user_id=requested_actor) then raise exception 'Owner required'; end if;
  select public.beta_invitation_email_configuration() || jsonb_build_object('template',
    jsonb_build_object('subject',active_subject,'body',active_body,'version',active_version))
    into result from public.welcome_email_templates where channel='beta';
  return result;
end $$;

create function public.beta_invitation_email_delivery_status(requested_delivery_id uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('id',id,'status',status,'attempts',attempts,'queuedAt',created_at,
    'nextAttemptAt',case when status='pending' then next_attempt_at else null end,
    'acceptedAt',sent_at,'lastErrorCode',last_error_code,'providerMessageId',provider_message_id)
  from public.beta_invitation_email_deliveries where id=requested_delivery_id;
$$;

-- Approve-only and revoke retain their original behavior. Restore/plan changes never queue mail.
create or replace function public.manage_beta_invitation(requested_actor uuid,requested_email text,requested_plan text,requested_active boolean)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare target uuid; normalized text := lower(trim(requested_email));
begin
  if normalized is null or normalized !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    or length(normalized)>254 or requested_plan is null or requested_plan not in ('core','byo')
    or requested_active is null then raise exception 'Invalid invitation'; end if;
  if not exists(select 1 from public.owner_accounts where user_id=requested_actor) then raise exception 'Owner required'; end if;
  perform pg_advisory_xact_lock(hashtextextended('beta-invite:'||normalized,0));
  insert into app_private.beta_invitations(email,plan_key,active,invited_by) values(normalized,requested_plan,requested_active,requested_actor)
  on conflict(email) do update set plan_key=excluded.plan_key,active=excluded.active,invited_by=excluded.invited_by;
  select id into target from app_private.beta_verified_identity(null,normalized);
  if target is not null then
    if requested_active then
      insert into public.complimentary_access_grants(user_id,access_type,status,plan_key,granted_by)
        values(target,'beta','active',requested_plan,requested_actor)
      on conflict(user_id) do update set status='active',plan_key=excluded.plan_key,revoked_at=null,updated_at=now()
        where complimentary_access_grants.access_type='beta';
    else
      update public.complimentary_access_grants set status='revoked',revoked_at=now(),updated_at=now() where user_id=target and access_type='beta';
    end if;
  end if;
  if not requested_active then
    -- A network request already started cannot be recalled. Keep its outcome uncertain,
    -- retaining the lease token so a late provider acceptance can still be reconciled.
    update public.beta_invitation_email_deliveries set
      status=case when dispatch_started_at is null then 'canceled' else 'review_required' end,
      last_error_code=case when dispatch_started_at is null then 'INVITATION_REVOKED' else 'REVOKED_AFTER_DISPATCH_STARTED' end,
      delivery_uncertain=delivery_uncertain or dispatch_started_at is not null,
      lease_until=case when dispatch_started_at is null then null else lease_until end,
      lease_token=case when dispatch_started_at is null then null else lease_token end,updated_at=now()
    where invitation_email=normalized and status in ('pending','sending');
  end if;
  insert into app_private.beta_access_audit(actor_id,email,action) values(requested_actor,normalized,case when requested_active then 'invite_'||requested_plan else 'revoke' end);
  return true;
end $$;

create function public.queue_beta_invitation_email(requested_actor uuid,requested_email text,requested_plan text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare normalized text := lower(trim(requested_email)); settings public.beta_invitation_email_settings%rowtype;
  template public.welcome_email_templates%rowtype; delivery public.beta_invitation_email_deliveries%rowtype;
  invitation app_private.beta_invitations%rowtype;
begin
  if normalized is null or normalized !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    or length(normalized)>254 or requested_plan is null or requested_plan not in ('core','byo') then raise exception 'Invalid invitation'; end if;
  if not exists(select 1 from public.owner_accounts where user_id=requested_actor) then raise exception 'Owner required'; end if;
  perform pg_advisory_xact_lock(hashtextextended('beta-invite:'||normalized,0));
  select * into delivery from public.beta_invitation_email_deliveries where invitation_email=normalized;
  if found then
    select * into invitation from app_private.beta_invitations where email=normalized;
    return jsonb_build_object('email',normalized,'plan',invitation.plan_key,'active',invitation.active,'created',false,
      'queued',delivery.status='pending','delivery',public.beta_invitation_email_delivery_status(delivery.id));
  end if;
  select * into settings from public.beta_invitation_email_settings where id for share;
  if not found or not settings.enabled or not settings.processor_ready then raise exception 'Invitation email is not enabled'; end if;
  select * into template from public.welcome_email_templates where channel='beta' for share;
  if not found or length(btrim(template.active_subject)) not between 1 and 160 or template.active_subject ~ '[[:cntrl:]]'
    or length(btrim(template.active_body)) not between 1 and 10000 or position('{{signInUrl}}' in template.active_body)=0
    or replace(template.active_body,'{{signInUrl}}','') ~ '\{\{|\}\}'
    or regexp_replace(template.active_body,E'[\n\r\t]','','g') ~ '[[:cntrl:]]' then
    raise exception 'Active beta invitation template is invalid';
  end if;
  perform public.manage_beta_invitation(requested_actor,normalized,requested_plan,true);
  insert into public.beta_invitation_email_deliveries(invitation_email,recipient,queued_by,template_version,
    template_snapshot,from_email,sign_in_url,payload)
  values(normalized,normalized,requested_actor,template.active_version,
    jsonb_build_object('subject',btrim(template.active_subject),'body',btrim(template.active_body)),settings.from_email,settings.sign_in_url,
    jsonb_build_object('from',settings.from_email,'to',jsonb_build_array(normalized),'subject',btrim(template.active_subject),
      'text',replace(btrim(template.active_body),'{{signInUrl}}',settings.sign_in_url))) returning * into delivery;
  insert into app_private.beta_access_audit(actor_id,email,action) values(requested_actor,normalized,'invitation_email_queued');
  return jsonb_build_object('email',normalized,'plan',requested_plan,'active',true,'created',true,'queued',true,
    'delivery',public.beta_invitation_email_delivery_status(delivery.id));
end $$;

create or replace function public.beta_owner_dashboard() returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'invitations',coalesce((select jsonb_agg(jsonb_build_object('email',i.email,'plan',i.plan_key,'active',i.active,'createdAt',i.created_at,
      'delivery',public.beta_invitation_email_delivery_status(d.id)) order by i.created_at desc)
      from app_private.beta_invitations i left join public.beta_invitation_email_deliveries d on d.invitation_email=i.email),'[]'::jsonb),
    'emailDelivery',public.beta_invitation_email_configuration(),
    'limits',(select to_jsonb(s) from app_private.beta_sponsor_settings s where singleton),
    'usage',jsonb_build_object('total',(select count(*) from app_private.beta_sponsor_requests),
      'today',(select count(*) from app_private.beta_sponsor_requests where created_at>=date_trunc('day',now() at time zone 'UTC') at time zone 'UTC')));
$$;

create function public.claim_beta_invitation_email(requested_delivery_id uuid default null) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare candidate record; delivery public.beta_invitation_email_deliveries%rowtype;
begin
  if not exists(select 1 from public.beta_invitation_email_settings where id and enabled and processor_ready) then return null; end if;
  for candidate in select id,invitation_email from public.beta_invitation_email_deliveries
    where status in ('pending','sending') and next_attempt_at<=now() and (lease_until is null or lease_until<now())
      and (requested_delivery_id is null or id=requested_delivery_id)
    order by created_at,id limit 25
  loop
    -- Same lock order as approve/revoke prevents a row-lock/advisory-lock deadlock.
    if not pg_try_advisory_xact_lock(hashtextextended('beta-invite:'||candidate.invitation_email,0)) then continue; end if;
    select * into delivery from public.beta_invitation_email_deliveries where id=candidate.id
      and status in ('pending','sending') and next_attempt_at<=now() and (lease_until is null or lease_until<now()) for update skip locked;
    if not found then continue; end if;
    if not exists(select 1 from app_private.beta_invitations where email=delivery.invitation_email and active) then
      update public.beta_invitation_email_deliveries set
        status=case when dispatch_started_at is null then 'canceled' else 'review_required' end,
        last_error_code=case when dispatch_started_at is null then 'INVITATION_REVOKED' else 'REVOKED_AFTER_DISPATCH_STARTED' end,
        delivery_uncertain=delivery_uncertain or dispatch_started_at is not null,lease_until=null,updated_at=now() where id=delivery.id;
      continue;
    end if;
    if delivery.attempts>=6 or delivery.first_attempt_at<=now()-interval '23 hours' then
      update public.beta_invitation_email_deliveries set status='review_required',last_error_code='RETRY_WINDOW_EXHAUSTED',lease_until=null,updated_at=now() where id=delivery.id;
      continue;
    end if;
    update public.beta_invitation_email_deliveries set status='sending',attempts=attempts+1,
      first_attempt_at=coalesce(first_attempt_at,now()),lease_token=gen_random_uuid(),lease_until=now()+interval '5 minutes',
      delivery_uncertain=delivery_uncertain or (status='sending' and dispatch_started_at is not null),updated_at=now()
      where id=delivery.id returning * into delivery;
    return to_jsonb(delivery);
  end loop;
  return null;
end $$;

create function public.authorize_beta_invitation_email_dispatch(requested_delivery_id uuid,requested_lease_token uuid) returns boolean
language plpgsql security invoker set search_path = '' as $$
declare delivery public.beta_invitation_email_deliveries%rowtype; target_email text;
begin
  select invitation_email into target_email from public.beta_invitation_email_deliveries where id=requested_delivery_id;
  if not found then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('beta-invite:'||target_email,0));
  select * into delivery from public.beta_invitation_email_deliveries where id=requested_delivery_id
    and status='sending' and lease_token=requested_lease_token and lease_until>now() for update;
  if not found then return false; end if;
  if not exists(select 1 from public.beta_invitation_email_settings where id and enabled and processor_ready) then
    update public.beta_invitation_email_deliveries set status='pending',lease_until=null,lease_token=null,
      last_error_code='DELIVERY_PAUSED',updated_at=now() where id=delivery.id;
    return false;
  end if;
  if not exists(select 1 from app_private.beta_invitations where email=delivery.invitation_email and active) then
    update public.beta_invitation_email_deliveries set status=case when dispatch_started_at is null then 'canceled' else 'review_required' end,
      last_error_code='INVITATION_REVOKED',lease_until=null,updated_at=now() where id=delivery.id;
    return false;
  end if;
  if delivery.first_attempt_at<=now()-interval '23 hours' then
    update public.beta_invitation_email_deliveries set status='review_required',last_error_code='RETRY_WINDOW_EXHAUSTED',lease_until=null,updated_at=now() where id=delivery.id;
    return false;
  end if;
  update public.beta_invitation_email_deliveries set dispatch_started_at=coalesce(dispatch_started_at,now()),updated_at=now() where id=delivery.id;
  return true;
end $$;

create function public.complete_beta_invitation_email(requested_delivery_id uuid,requested_lease_token uuid,requested_status text,
  requested_provider_message_id text default null,requested_error_code text default null,requested_uncertain boolean default false)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare delivery public.beta_invitation_email_deliveries%rowtype; target_email text; next_status text; uncertain boolean;
begin
  if requested_status is null or requested_status not in ('sent','pending','failed') or requested_uncertain is null
    or (requested_error_code is not null and requested_error_code !~ '^[A-Z0-9_]{1,80}$') then raise exception 'Invalid delivery outcome'; end if;
  select invitation_email into target_email from public.beta_invitation_email_deliveries where id=requested_delivery_id;
  if not found then return null; end if;
  perform pg_advisory_xact_lock(hashtextextended('beta-invite:'||target_email,0));
  select * into delivery from public.beta_invitation_email_deliveries where id=requested_delivery_id
    and lease_token=requested_lease_token and status in ('sending','review_required') for update;
  if not found then return null; end if;
  if requested_status='sent' then
    if delivery.dispatch_started_at is null or requested_provider_message_id is null or length(requested_provider_message_id) not between 1 and 200 then
      raise exception 'Provider acceptance receipt required';
    end if;
    update public.beta_invitation_email_deliveries set status='sent',provider_message_id=requested_provider_message_id,
      sent_at=now(),lease_until=null,lease_token=null,last_error_code=null,delivery_uncertain=false,updated_at=now() where id=delivery.id;
  else
    uncertain := delivery.delivery_uncertain or requested_uncertain;
    next_status := requested_status;
    if delivery.status='review_required' or not exists(select 1 from app_private.beta_invitations where email=target_email and active) then
      next_status := case when delivery.dispatch_started_at is null then 'canceled' else 'review_required' end;
    elsif delivery.attempts>=6 or delivery.first_attempt_at<=now()-interval '23 hours' or (requested_status='failed' and uncertain) then
      next_status := 'review_required';
    end if;
    update public.beta_invitation_email_deliveries set status=next_status,delivery_uncertain=uncertain,
      next_attempt_at=case when next_status='pending' then now()+least(interval '1 hour',interval '1 minute'*power(2,greatest(attempts-1,0))) else next_attempt_at end,
      lease_until=null,lease_token=null,last_error_code=case when delivery.status='review_required' then delivery.last_error_code else requested_error_code end,
      updated_at=now() where id=delivery.id;
  end if;
  return public.beta_invitation_email_delivery_status(delivery.id);
end $$;

revoke all on function public.beta_invitation_email_configuration(),public.beta_invitation_email_preview(uuid),
  public.beta_invitation_email_delivery_status(uuid),public.queue_beta_invitation_email(uuid,text,text),
  public.claim_beta_invitation_email(uuid),public.authorize_beta_invitation_email_dispatch(uuid,uuid),
  public.complete_beta_invitation_email(uuid,uuid,text,text,text,boolean) from public,anon,authenticated;
grant execute on function public.beta_invitation_email_configuration(),public.beta_invitation_email_preview(uuid),
  public.beta_invitation_email_delivery_status(uuid),public.queue_beta_invitation_email(uuid,text,text),
  public.claim_beta_invitation_email(uuid),public.authorize_beta_invitation_email_dispatch(uuid,uuid),
  public.complete_beta_invitation_email(uuid,uuid,text,text,text,boolean) to service_role;
-- Existing owner/approval function grants remain service-only after CREATE OR REPLACE.
