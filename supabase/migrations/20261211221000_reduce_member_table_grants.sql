-- Member clients do not administer triggers or truncate tables.
do $$
declare
  member_table text;
begin
  foreach member_table in array array[
    'customer_feedback', 'email_contact_preferences', 'ledger_entries', 'profiles',
    'subscription_trial_reservations', 'subscriptions', 'usage_events'
  ] loop
    if to_regclass(format('public.%I', member_table)) is not null then
      execute format('revoke truncate, trigger on table public.%I from public, anon, authenticated', member_table);
    end if;
  end loop;
end
$$;
