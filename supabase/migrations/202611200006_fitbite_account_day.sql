begin;

-- Read the caller's current saved account setting, including after changing devices.
create function public.fitbite_account_timezone() returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select z.name from auth.users u join pg_catalog.pg_timezone_names z
      on z.name = u.raw_user_meta_data->>'timezone'
    where u.id = auth.uid()
  ), 'Asia/Riyadh')
$$;
revoke all on function public.fitbite_account_timezone() from public, anon, authenticated;
grant execute on function public.fitbite_account_timezone() to authenticated;

-- Apply the day boundary to direct PostgREST writes to the linked meal fields too.
create function public.fitbite_guard_plan_meal_day() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if new.plan_id is not null and (
    new.plan_day is distinct from (statement_timestamp() at time zone public.fitbite_account_timezone())::date
    or not exists (
      select 1 from public.meal_plans p
      cross join lateral jsonb_array_elements(p.plan->'days') d(day)
      cross join lateral jsonb_array_elements(d.day->'meals') m(meal)
      where p.id=new.plan_id and p.user_id=new.user_id
        and d.day->>'date'=new.plan_day::text and m.meal->>'slot'=new.plan_slot
    )
  ) then raise exception 'PLAN_MEAL_UNAVAILABLE' using errcode = '22023'; end if;
  return new;
end;
$$;
revoke all on function public.fitbite_guard_plan_meal_day() from public, anon;
grant execute on function public.fitbite_guard_plan_meal_day() to authenticated;
create trigger fitbite_guard_plan_meal_day before insert or update of user_id, plan_id, plan_day, plan_slot
on public.meals for each row execute function public.fitbite_guard_plan_meal_day();

create function public.record_consumed_meal(
  p_id uuid, p_type text, p_timezone text, p_plan_id uuid default null,
  p_slot text default null, p_photo text default null, p_values jsonb default null, p_day date default null
) returns text language plpgsql security invoker set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  today date;
  plan_data jsonb;
  planned jsonb;
  values_to_save jsonb;
  edited_day jsonb;
  day_index integer;
  meal_index integer;
  kind text;
  saved public.meals%rowtype;
  new_meal jsonb;
  new_totals jsonb;
begin
  if owner_id is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_id is null or p_type is null or p_type not in ('breakfast','lunch','dinner','snack')
    or (p_plan_id is null) <> (p_slot is null) or (p_plan_id is null) <> (p_day is null)
    or (p_photo is not null and p_values is null)
    or (p_values is not null and jsonb_typeof(p_values) is distinct from 'object') then
    raise exception 'MEAL_INPUT_INVALID' using errcode = '22023';
  end if;
  today := (statement_timestamp() at time zone public.fitbite_account_timezone())::date;
  if p_plan_id is not null and p_day is distinct from today then
    raise exception 'PLAN_MEAL_UNAVAILABLE' using errcode = '22023';
  end if;
  -- Serialize retries of the same request, including unlinked photos.
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text || ':' || p_id::text, 0));
  select * into saved from public.meals where user_id=owner_id and id=p_id;
  if found then
    if saved.meal_type is distinct from p_type or saved.plan_id is distinct from p_plan_id
      or saved.plan_slot is distinct from p_slot or (select data_url from public.meal_images
        where user_id=owner_id and meal_id=p_id) is distinct from p_photo
      or (p_values is not null and (
        saved.name is distinct from p_values->>'name' or saved.grams is distinct from (p_values->>'grams')::integer
        or saved.calories is distinct from round((p_values->>'calories')::numeric,1)
        or saved.protein is distinct from round((p_values->>'protein')::numeric,1)
        or saved.carbs is distinct from round((p_values->>'carbs')::numeric,1)
        or saved.fat is distinct from round((p_values->>'fat')::numeric,1)
        or saved.components is distinct from coalesce(p_values->'components','[]'::jsonb)
        or saved.analysis is distinct from p_values->'analysis'
      )) then
      raise exception 'MEAL_ID_CONFLICT' using errcode = '23505';
    end if;
    return 'already_recorded';
  end if;
  if p_plan_id is not null then
    select plan into plan_data from public.meal_plans where id=p_plan_id and user_id=owner_id for update;
    select value, (ordinality-1)::integer into edited_day, day_index
      from jsonb_array_elements(plan_data->'days') with ordinality where value->>'date'=today::text;
    select value, (ordinality-1)::integer into planned, meal_index
      from jsonb_array_elements(edited_day->'meals') with ordinality where value->>'slot'=p_slot;
    if planned is null then raise exception 'PLAN_MEAL_UNAVAILABLE' using errcode = 'P0001'; end if;
    kind := case when p_slot in ('morningSnack','eveningSnack') then 'snack' else p_slot end;
    if p_type is distinct from kind then raise exception 'MEAL_TYPE_MISMATCH' using errcode = 'P0001'; end if;
    if exists(select 1 from public.meals where user_id=owner_id and plan_id=p_plan_id and plan_day=today and plan_slot=p_slot) then
      if p_values is not null then raise exception 'MEAL_ALREADY_RECORDED' using errcode = '23505'; end if;
      return 'already_recorded';
    end if;
  elsif p_values is null then
    raise exception 'MEAL_INPUT_MISSING' using errcode = 'P0001';
  end if;
  if p_values is null then
    values_to_save := (planned->'nutrition') || jsonb_build_object('name',planned->>'name','components',planned->'ingredients',
      'grams',coalesce((planned->>'grams')::integer, (select sum((value->>'grams')::integer) from jsonb_array_elements(planned->'ingredients'))));
  else
    if exists (
      select 1 from (values ('grams'),('calories'),('protein'),('carbs'),('fat')) n(metric)
      where jsonb_typeof(p_values->n.metric) is distinct from 'number'
    ) then raise exception 'MEAL_INPUT_INVALID' using errcode = '22023'; end if;
    values_to_save := p_values;
  end if;
  insert into public.meals(user_id,id,name,grams,eaten_at,source,meal_type,plan_id,plan_day,plan_slot,components,analysis,calories,protein,carbs,fat)
  values(owner_id,p_id,values_to_save->>'name',(values_to_save->>'grams')::integer, statement_timestamp(),'verified',p_type,p_plan_id,
    case when p_plan_id is not null then today end,p_slot,coalesce(values_to_save->'components','[]'::jsonb),values_to_save->'analysis',
    (values_to_save->>'calories')::numeric,(values_to_save->>'protein')::numeric,(values_to_save->>'carbs')::numeric,(values_to_save->>'fat')::numeric)
  returning * into saved;
  if p_photo is not null then
    insert into public.meal_images (user_id,meal_id,data_url) values(owner_id,p_id,p_photo);
  end if;
  if p_values is not null then
    if planned is not null then
      new_meal := jsonb_build_object('slot',p_slot,'name',values_to_save->>'name',
        'ingredients',coalesce(values_to_save->'components','[]'::jsonb),
        'grams',saved.grams,
        'nutrition',jsonb_build_object('calories',saved.calories,'protein',saved.protein,'carbs',saved.carbs,'fat',saved.fat),
        'fromPhoto',p_photo is not null);
      edited_day := jsonb_set(edited_day,array['meals',meal_index::text],new_meal);
      if exists (
        select 1 from jsonb_array_elements(edited_day->'meals') m(meal)
        cross join (values ('calories'),('protein'),('carbs'),('fat')) n(metric)
        where jsonb_typeof(m.meal->'nutrition'->n.metric) is distinct from 'number'
      ) then raise exception 'PLAN_NUTRITION_INVALID' using errcode = '22023'; end if;
      select jsonb_build_object('calories',sum((value->'nutrition'->>'calories')::numeric),
        'protein',sum((value->'nutrition'->>'protein')::numeric),'carbs',sum((value->'nutrition'->>'carbs')::numeric),
        'fat',sum((value->'nutrition'->>'fat')::numeric)) into new_totals from jsonb_array_elements(edited_day->'meals');
      edited_day := jsonb_set(edited_day,'{totals}',new_totals);
      plan_data := jsonb_set(plan_data,array['days',day_index::text],edited_day);
      if exists (
        select 1 from jsonb_array_elements(plan_data->'days') d(day)
        cross join (values ('calories'),('protein'),('carbs'),('fat')) n(metric)
        where jsonb_typeof(d.day->'totals'->n.metric) is distinct from 'number'
      ) then raise exception 'PLAN_NUTRITION_INVALID' using errcode = '22023'; end if;
      select jsonb_build_object('calories',sum((value->'totals'->>'calories')::numeric),
        'protein',sum((value->'totals'->>'protein')::numeric),'carbs',sum((value->'totals'->>'carbs')::numeric),
        'fat',sum((value->'totals'->>'fat')::numeric)) into new_totals from jsonb_array_elements(plan_data->'days');
      plan_data := jsonb_set(jsonb_set(plan_data,'{totals}',new_totals),'{lastEdit}',jsonb_build_object('date',today,'slot',p_slot));
      update public.meal_plans set plan=plan_data, revision=revision+1 where id=p_plan_id and user_id=owner_id;
    end if;
  end if;
  return 'recorded';
end;
$$;
drop function public.record_consumed_meal(uuid,text,text,uuid,text,text,jsonb);
revoke all on function public.record_consumed_meal(uuid,text,text,uuid,text,text,jsonb,date) from public, anon;
grant execute on function public.record_consumed_meal(uuid,text,text,uuid,text,text,jsonb,date) to authenticated;
commit;
