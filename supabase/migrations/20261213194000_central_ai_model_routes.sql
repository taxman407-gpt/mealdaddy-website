create table if not exists public.ai_model_routes (
 environment text not null check (environment in ('production','beta')),
 feature text not null check (feature in ('default','meal_estimate','meal_planning','menu_photo','restaurant_search','restaurant_recommendation','recipe_recreation','analyze_saved_food','adjust_leftovers','summarize_feedback')),
 model text check (model is null or (length(model) between 1 and 120 and model ~ '^[A-Za-z0-9][A-Za-z0-9._:-]*$')),
 updated_at timestamptz not null default now(),
 updated_by uuid,
 primary key (environment,feature),
 check (feature <> 'default' or model is not null)
);
alter table public.ai_model_routes enable row level security;
revoke all on table public.ai_model_routes from public,anon,authenticated;
grant select,insert,update,delete on table public.ai_model_routes to service_role;
insert into public.ai_model_routes(environment,feature,model)
values ('production','default','gpt-5.6-luna'),('beta','default','gpt-5.6-luna')
on conflict (environment,feature) do nothing;
notify pgrst, 'reload schema';
