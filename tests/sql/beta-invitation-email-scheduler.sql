-- Isolated integration fixture: no keys, HTTP, queue inserts, or delivery activation.
begin;
set local statement_timeout = '15s';
do $$
declare metadata jsonb; initial_settings jsonb; initial_deliveries bigint; proof_time timestamptz; rejected boolean;
begin
  select to_jsonb(s) into initial_settings from public.beta_invitation_email_settings s where id;
  select count(*) into initial_deliveries from public.beta_invitation_email_deliveries;
  update app_private.beta_invitation_email_scheduler_state set last_run_id=null,last_run_attempt=null,
    last_run_at=null,last_health_at=null,last_health_verified=false,last_run_status=null where id;
  metadata := public.beta_invitation_email_scheduler_status();
  if metadata->>'kind'<>'github_actions' or metadata->>'configured'<>'false' or metadata->>'freshnessSeconds'<>'1800' then
    raise exception 'Scheduler must start unverified with a 30-minute proof window';
  end if;
  if has_function_privilege('anon','public.report_beta_invitation_email_scheduler_run(text,integer,boolean,text)','EXECUTE')
    or has_function_privilege('authenticated','public.report_beta_invitation_email_scheduler_run(text,integer,boolean,text)','EXECUTE')
    or has_function_privilege('anon','public.beta_invitation_email_scheduler_status()','EXECUTE')
    or has_function_privilege('authenticated','public.beta_invitation_email_scheduler_status()','EXECUTE')
    or has_table_privilege('service_role','app_private.beta_invitation_email_scheduler_state','UPDATE') then
    raise exception 'Scheduler evidence is exposed to untrusted writers/readers';
  end if;

  execute 'set local role anon';
  rejected := false;
  begin perform public.report_beta_invitation_email_scheduler_run('1234567890',1,true,'checked');
  exception when insufficient_privilege then rejected:=true; end;
  execute 'reset role';
  if not rejected then raise exception 'Anonymous caller forged scheduler health'; end if;
  execute 'set local role authenticated';
  rejected := false;
  begin perform public.report_beta_invitation_email_scheduler_run('1234567890',1,true,'checked');
  exception when insufficient_privilege then rejected:=true; end;
  execute 'reset role';
  if not rejected then raise exception 'Authenticated user forged scheduler health'; end if;

  execute 'set local role service_role';
  rejected := false;
  begin perform public.report_beta_invitation_email_scheduler_run('1234567890',1,true,'processed');
  exception when raise_exception then rejected:=true; end;
  if not rejected then raise exception 'A processing result created health without an initial proof'; end if;
  metadata := public.report_beta_invitation_email_scheduler_run('1234567890',1,true,'checked');
  if metadata->>'configured'<>'true' or metadata->>'runUrl'<>'https://github.com/taxman407-gpt/mealdaddy-website/actions/runs/1234567890' then
    raise exception 'Service-authenticated healthy attempt was not recorded';
  end if;
  rejected := false;
  begin update app_private.beta_invitation_email_scheduler_state set last_health_at=now()+interval '1 hour' where id;
  exception when insufficient_privilege then rejected:=true; end;
  if not rejected then raise exception 'Runner can directly forge a future proof timestamp'; end if;
  rejected := false;
  begin perform public.report_beta_invitation_email_scheduler_run('../another-service',1,true,'checked');
  exception when raise_exception then rejected:=true; end;
  if not rejected then raise exception 'Invalid run identity was accepted'; end if;
  execute 'reset role';

  proof_time := now()-interval '5 minutes';
  update app_private.beta_invitation_email_scheduler_state set last_health_at=proof_time where id;
  perform public.report_beta_invitation_email_scheduler_run('1234567890',1,true,'processed');
  perform public.report_beta_invitation_email_scheduler_run('1234567890',1,true,'paused');
  perform public.report_beta_invitation_email_scheduler_run('1234567890',1,true,'processing_error');
  if (select last_health_at from app_private.beta_invitation_email_scheduler_state where id) is distinct from proof_time then
    raise exception 'Outcome reports extended the original health proof';
  end if;
  update app_private.beta_invitation_email_scheduler_state set last_health_at=now()-interval '30 minutes' where id;
  if public.beta_invitation_email_scheduler_status()->>'configured'<>'true' then raise exception 'Exact freshness boundary rejected'; end if;
  update app_private.beta_invitation_email_scheduler_state set last_health_at=now()-interval '30 minutes 1 second' where id;
  if public.beta_invitation_email_scheduler_status()->>'configured'<>'false' then raise exception 'Stale scheduler proof was accepted'; end if;
  update app_private.beta_invitation_email_scheduler_state set last_health_at=now()+interval '1 second' where id;
  if public.beta_invitation_email_scheduler_status()->>'configured'<>'false' then raise exception 'Future scheduler proof was accepted'; end if;
  perform public.report_beta_invitation_email_scheduler_run('1234567890',2,true,'paused');
  if public.beta_invitation_email_scheduler_status()->>'configured'<>'true' then raise exception 'New paused health check did not establish readiness'; end if;
  perform public.report_beta_invitation_email_scheduler_run('1234567890',3,false,'health_failed');
  if public.beta_invitation_email_scheduler_status()->>'configured'<>'false' then raise exception 'Failed processor health left scheduler ready'; end if;

  if (select to_jsonb(s) from public.beta_invitation_email_settings s where id) is distinct from initial_settings
    or (select count(*) from public.beta_invitation_email_deliveries)<>initial_deliveries then
    raise exception 'Scheduler reporting changed delivery settings or recipient scope';
  end if;
end;
$$;
rollback;
