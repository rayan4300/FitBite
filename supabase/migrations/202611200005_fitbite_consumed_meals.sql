begin;
set local lock_timeout = '5s';

-- Read-only checks before changing the hosted schema.
do $$
begin
  if to_regclass('public.meals') is null or to_regclass('public.meal_plans') is null then
    raise exception 'FitBite requires migrations 001 and 002 before 005';
  end if;
  if not exists (
    select 1 from pg_constraint where conrelid='public.meals'::regclass
      and contype='p' and pg_get_constraintdef(oid)='PRIMARY KEY (user_id, id)'
  ) or not exists (
    select 1 from pg_constraint where conrelid='public.meal_plans'::regclass
      and contype='p' and pg_get_constraintdef(oid)='PRIMARY KEY (id)'
  ) then
    raise exception 'Unexpected FitBite primary keys';
  end if;
  if exists (
    select 1 from (values
      ('meals','user_id','uuid'), ('meals','id','uuid'), ('meals','name','text'),
      ('meals','grams','integer'), ('meals','eaten_at','timestamp with time zone'),
      ('meals','source','text'), ('meals','calories','integer'), ('meals','protein','integer'),
      ('meals','carbs','integer'), ('meals','fat','integer'),
      ('meal_plans','id','uuid'), ('meal_plans','user_id','uuid'),
      ('meal_plans','plan','jsonb'), ('meal_plans','revision','integer')
    ) as expected(table_name,column_name,data_type)
    where not exists (
      select 1 from information_schema.columns c
      where c.table_schema='public' and c.table_name=expected.table_name
        and c.column_name=expected.column_name and c.data_type=expected.data_type and c.is_nullable='NO'
    )
  ) then
    raise exception 'Unexpected FitBite columns, missing migration 003, or migration 005 already applied';
  end if;
  if to_regprocedure('auth.uid()') is null or exists (
    select 1 from pg_class where oid in ('public.meals'::regclass,'public.meal_plans'::regclass)
      and not relrowsecurity
  ) or not has_table_privilege('authenticated','public.meals','SELECT')
    or not has_table_privilege('authenticated','public.meals','INSERT')
    or not has_table_privilege('authenticated','public.meal_plans','SELECT')
    or not has_column_privilege('authenticated','public.meal_plans','plan','UPDATE')
    or not has_column_privilege('authenticated','public.meal_plans','revision','UPDATE') then
    raise exception 'Missing FitBite authorization prerequisites';
  end if;
  if exists (
    select 1 from (values
      ('meals','own_meals','ALL',true,true),
      ('meal_plans','meal_plans_read_own','SELECT',true,false),
      ('meal_plans','meal_plans_insert_own','INSERT',false,true),
      ('meal_plans','meal_plans_update_own','UPDATE',true,true),
      ('meal_plans','meal_plans_delete_own','DELETE',true,false)
    ) as expected(tablename,policyname,cmd,has_using,has_check)
    where not exists (
      select 1 from pg_policies p
      where p.schemaname='public' and p.tablename=expected.tablename and p.policyname=expected.policyname
        and p.cmd=expected.cmd and p.permissive='PERMISSIVE' and p.roles=array['authenticated']::name[]
        and regexp_replace(p.qual, '[()[:space:]]', '', 'g')
          is not distinct from case when expected.has_using then 'SELECTauth.uidASuid=user_id' end
        and regexp_replace(p.with_check, '[()[:space:]]', '', 'g')
          is not distinct from case when expected.has_check then 'SELECTauth.uidASuid=user_id' end
    )
  ) or (select count(*) from pg_policies where schemaname='public' and tablename in ('meals','meal_plans')) <> 5
    or exists (select 1 from pg_roles where rolname='authenticated' and (rolbypassrls or rolsuper)) then
    raise exception 'Unexpected FitBite ownership policies or missing migration 004';
  end if;
end
$$;

alter table public.meals
  alter column calories type numeric(11,1),
  alter column protein type numeric(11,1),
  alter column carbs type numeric(11,1),
  alter column fat type numeric(11,1),
  add column meal_type text check (meal_type in ('breakfast','lunch','dinner','snack')),
  add column plan_id uuid,
  add column plan_day date,
  add column plan_slot text check (plan_slot in ('breakfast','morningSnack','lunch','eveningSnack','dinner')),
  add column components jsonb not null default '[]' check (jsonb_typeof(components) = 'array'),
  add column analysis jsonb,
  add constraint valid_meal_link check ((plan_id is null and plan_day is null and plan_slot is null)
    or (plan_id is not null and plan_day is not null and plan_slot is not null)),
  add constraint consumed_plan_slot unique (user_id, plan_id, plan_day, plan_slot);

-- Store originals separately so dashboards never download images with meal totals.
create table public.meal_images (
  user_id uuid not null,
  meal_id uuid not null,
  data_url text not null check (char_length(data_url) <= 13981050 and data_url ~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$'),
  primary key (user_id, meal_id),
  foreign key (user_id, meal_id) references public.meals(user_id, id) on delete cascade
);
alter table public.meal_images enable row level security;
revoke all on public.meal_images from public, anon, authenticated;
grant select, insert on public.meal_images to authenticated;
create policy own_meal_images on public.meal_images for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create function public.record_consumed_meal(
  p_id uuid, p_type text, p_timezone text, p_plan_id uuid default null,
  p_slot text default null, p_photo text default null, p_values jsonb default null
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
    or p_timezone is null or (p_plan_id is null) <> (p_slot is null)
    or (p_photo is not null) <> (p_values is not null)
    or (p_photo is not null and jsonb_typeof(p_values) is distinct from 'object') then
    raise exception 'MEAL_INPUT_INVALID' using errcode = '22023';
  end if;
  today := (statement_timestamp() at time zone p_timezone)::date;
  -- Serialize retries of the same request, including unlinked photos.
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text || ':' || p_id::text, 0));
  select * into saved from public.meals where user_id=owner_id and id=p_id;
  if found then
    if saved.meal_type is distinct from p_type or saved.plan_id is distinct from p_plan_id
      or saved.plan_slot is distinct from p_slot or (select data_url from public.meal_images
        where user_id=owner_id and meal_id=p_id) is distinct from p_photo
      or (p_photo is not null and (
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
      if p_photo is not null then raise exception 'MEAL_ALREADY_RECORDED' using errcode = '23505'; end if;
      return 'already_recorded';
    end if;
  elsif p_photo is null then
    raise exception 'MEAL_INPUT_MISSING' using errcode = 'P0001';
  end if;
  if p_photo is null then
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
    if planned is not null then
      new_meal := jsonb_build_object('slot',p_slot,'name',values_to_save->>'name',
        'ingredients',coalesce(values_to_save->'components','[]'::jsonb),
        'grams',saved.grams,
        'nutrition',jsonb_build_object('calories',saved.calories,'protein',saved.protein,'carbs',saved.carbs,'fat',saved.fat),
        'fromPhoto',true);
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
revoke all on function public.record_consumed_meal(uuid,text,text,uuid,text,text,jsonb) from public, anon;
grant execute on function public.record_consumed_meal(uuid,text,text,uuid,text,text,jsonb) to authenticated;
commit;

