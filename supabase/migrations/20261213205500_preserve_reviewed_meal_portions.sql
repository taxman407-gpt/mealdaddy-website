-- Preserve review inputs, never stale top-level nutrition, during member edits.
create or replace function public.invalidate_edited_meal_estimate()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog
as $function$
declare
  replacement jsonb;
  incoming jsonb;
  prior jsonb;
  field text;
  path text;
  paths jsonb;
begin
  if current_user = 'authenticated'
     and new.status::text = 'pending_estimate'
     and (new.description is distinct from old.description
          or new.kind is distinct from old.kind
          or old.status::text is distinct from 'pending_estimate'
          or new.nutrition_estimate is distinct from old.nutrition_estimate)
  then
    incoming := coalesce(new.nutrition_estimate,'{}'::jsonb);
    prior := coalesce(old.nutrition_estimate,'{}'::jsonb);
    replacement := jsonb_build_object('input_authority','edited_text','edit_revision',gen_random_uuid()::text);
    if new.kind::text = 'meal' then
      foreach field in array array['photo_path','after_photo_path'] loop
        path := incoming ->> field;
        if path is not null and starts_with(path,new.user_id::text || '/') and strpos(path,'..') = 0 and length(path) <= 500 then
          replacement := replacement || jsonb_build_object(field,path);
        end if;
      end loop;
      if jsonb_typeof(incoming -> 'photo_paths') = 'array' then
        select coalesce(jsonb_agg(value order by n),'[]'::jsonb) into paths
        from (
          select value,n from jsonb_array_elements_text(incoming -> 'photo_paths') with ordinality as p(value,n)
          where starts_with(value,new.user_id::text || '/') and strpos(value,'..') = 0 and length(value) <= 500
          order by n limit 4
        ) valid_paths;
        replacement := replacement || jsonb_build_object('photo_paths',paths);
      end if;
      if jsonb_typeof(incoming -> 'favorite_origin') = 'object' then
        replacement := replacement || jsonb_build_object('favorite_origin',incoming -> 'favorite_origin');
      end if;
      if jsonb_typeof(incoming -> 'photo_decisions') = 'array' then
        if jsonb_array_length(incoming -> 'photo_decisions') <= 30 then
          replacement := replacement || jsonb_build_object('photo_decisions',incoming -> 'photo_decisions');
        end if;
      end if;
      if incoming -> 'analyze_photos' = 'true'::jsonb then
        replacement := replacement || jsonb_build_object('analyze_photos',true);
      end if;
      foreach field in array array['restaurant','restaurant_address','restaurant_order','substitutions','source_url','source_checked_on'] loop
        if incoming ? field then
          replacement := replacement || jsonb_build_object(field,incoming -> field);
        end if;
      end loop;
      -- A whole-meal percentage edit deliberately replaces the previous portion basis.
      -- Otherwise, a correction of this same meal retains the already-reviewed after-photo inputs.
      if old.kind::text = 'meal'
         and substring(new.description from '^[[:space:]]*([0-9]+(?:[.][0-9]+)?)[[:space:]]*%')
             is not distinct from substring(old.description from '^[[:space:]]*([0-9]+(?:[.][0-9]+)?)[[:space:]]*%')
      then
        if jsonb_typeof(prior -> 'leftover_adjustment') = 'object' then
          replacement := replacement || jsonb_build_object('portion_review_pending',prior -> 'leftover_adjustment');
        elsif jsonb_typeof(prior -> 'portion_review_pending') = 'object' then
          replacement := replacement || jsonb_build_object('portion_review_pending',prior -> 'portion_review_pending');
        end if;
      end if;
    elsif new.kind::text = 'hydration' then
      if jsonb_typeof(incoming -> 'ounces') = 'number' then
        replacement := replacement || jsonb_build_object('ounces',incoming -> 'ounces');
      end if;
    end if;
    new.nutrition_estimate := replacement;
  end if;
  return new;
end;
$function$;
revoke all on function public.invalidate_edited_meal_estimate() from public,anon,authenticated;
drop trigger if exists invalidate_edited_meal_estimate on public.ledger_entries;
create trigger invalidate_edited_meal_estimate
before update of description,kind,status,nutrition_estimate on public.ledger_entries
for each row execute function public.invalidate_edited_meal_estimate();
comment on function public.invalidate_edited_meal_estimate() is 'Member edits invalidate calculated totals while retaining reviewed portion inputs and safe meal metadata; invoker security.';
