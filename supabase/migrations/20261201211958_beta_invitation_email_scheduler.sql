-- GitHub records service-authenticated processor health; no credentials or HTTP in SQL.
-- Default-off workflow deployment and its protected secret are separate setup steps.
create table app_private.beta_invitation_email_scheduler_state (
  id boolean primary key default true check (id),
  last_run_id text,
  last_run_attempt integer,
  last_run_at timestamptz,
  last_health_at timestamptz,
  last_health_verified boolean not null default false,
  last_run_status text
);
insert into app_private.beta_invitation_email_scheduler_state(id) values (true);
alter table app_private.beta_invitation_email_scheduler_state enable row level security;
revoke all on app_private.beta_invitation_email_scheduler_state from public, anon, authenticated, service_role;

create or replace function public.beta_invitation_email_scheduler_status()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'kind','github_actions',
    'configured',coalesce(last_health_verified and last_health_at >= now()-interval '30 minutes' and last_health_at <= now(),false),
    'healthVerified',last_health_verified,
    'freshnessSeconds',1800,
    'lastRunAt',last_run_at,
    'lastHealthAt',last_health_at,
    'lastRunStatus',last_run_status,
    'runUrl',case when last_run_id is not null then
      'https://github.com/taxman407-gpt/mealdaddy-website/actions/runs/' || last_run_id else null end
  ) from app_private.beta_invitation_email_scheduler_state where id;
$$;
revoke all on function public.beta_invitation_email_scheduler_status() from public, anon, authenticated;
grant execute on function public.beta_invitation_email_scheduler_status() to service_role;

-- Only the trusted service-authenticated runner may attest its observed health result.
-- The server supplies time; callers cannot forge a future freshness timestamp.
create function public.report_beta_invitation_email_scheduler_run(
  requested_run_id text, requested_run_attempt integer,
  requested_health_verified boolean, requested_status text
) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if requested_run_id is null or requested_run_id !~ '^[1-9][0-9]{0,19}$'
    or requested_run_attempt is null or requested_run_attempt not between 1 and 1000
    or requested_health_verified is null or requested_status is null
    or (requested_health_verified and requested_status not in ('checked','paused','empty','processed','processing_error'))
    or (not requested_health_verified and requested_status <> 'health_failed') then
    raise exception 'Invalid scheduler report';
  end if;
  if requested_health_verified and requested_status not in ('checked','paused') and not exists(
    select 1 from app_private.beta_invitation_email_scheduler_state where id
      and last_run_id=requested_run_id and last_run_attempt=requested_run_attempt and last_health_verified and last_health_at is not null
  ) then raise exception 'Scheduler health must be recorded before processing results'; end if;
  update app_private.beta_invitation_email_scheduler_state set
    last_health_at=case when requested_health_verified and
      (requested_status='checked' or (requested_status='paused' and
        (last_run_id is distinct from requested_run_id or last_run_attempt is distinct from requested_run_attempt or not last_health_verified)))
      then now() else last_health_at end,
    last_run_id=requested_run_id,last_run_attempt=requested_run_attempt,last_run_at=now(),
    last_health_verified=requested_health_verified,last_run_status=requested_status where id;
  return public.beta_invitation_email_scheduler_status();
end;
$$;
revoke all on function public.report_beta_invitation_email_scheduler_run(text,integer,boolean,text) from public, anon, authenticated;
grant execute on function public.report_beta_invitation_email_scheduler_run(text,integer,boolean,text) to service_role;
comment on function public.beta_invitation_email_scheduler_status() is
  'Configured requires a service-authenticated runner report after processor health validation within 30 minutes. It does not prove provider acceptance or inbox delivery.';
