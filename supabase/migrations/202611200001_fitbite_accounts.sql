begin;

create table public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  age integer not null check (age between 18 and 120),
  height numeric not null check (height between 100 and 250),
  weight numeric not null check (weight between 30 and 350),
  sex text not null check (sex in ('male', 'female')),
  activity numeric not null check (activity in (1.2, 1.375, 1.55, 1.725, 1.9)),
  goal text not null check (goal in ('maintain', 'lose', 'gain')),
  preferences text not null check (char_length(preferences) <= 200),
  allergies text not null check (char_length(allergies) <= 200)
);

create table public.nutrition_targets (
  user_id uuid primary key references public.profiles(user_id) on delete cascade,
  calories integer not null check (calories >= 1000),
  protein integer not null check (protein >= 0),
  carbs integer not null check (carbs >= 0),
  fat integer not null check (fat >= 0)
);

create table public.meals (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  grams integer not null check (grams between 1 and 5000),
  eaten_at timestamptz not null,
  source text not null check (source in ('demo', 'verified')),
  calories integer not null check (calories >= 0),
  protein integer not null check (protein >= 0),
  carbs integer not null check (carbs >= 0),
  fat integer not null check (fat >= 0),
  primary key (user_id, id)
);

create index meals_user_date on public.meals (user_id, eaten_at desc, id desc);

alter table public.profiles enable row level security;
alter table public.nutrition_targets enable row level security;
alter table public.meals enable row level security;

revoke all on public.profiles, public.nutrition_targets, public.meals from anon, public, authenticated;
grant select, insert, update, delete on public.profiles, public.nutrition_targets, public.meals to authenticated;

create policy own_profile on public.profiles for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create policy own_targets on public.nutrition_targets for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create policy own_meals on public.meals for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create function public.save_nutrition_profile(p_profile jsonb, p_target jsonb)
returns void language plpgsql security invoker set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
begin
  if owner_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  insert into public.profiles (user_id, age, height, weight, sex, activity, goal, preferences, allergies)
  values (owner_id, (p_profile->>'age')::integer, (p_profile->>'height')::numeric,
    (p_profile->>'weight')::numeric, p_profile->>'sex', (p_profile->>'activity')::numeric,
    p_profile->>'goal', p_profile->>'preferences', p_profile->>'allergies')
  on conflict (user_id) do update set age = excluded.age, height = excluded.height,
    weight = excluded.weight, sex = excluded.sex, activity = excluded.activity,
    goal = excluded.goal, preferences = excluded.preferences, allergies = excluded.allergies;

  insert into public.nutrition_targets (user_id, calories, protein, carbs, fat)
  values (owner_id, (p_target->>'calories')::integer, (p_target->>'protein')::integer,
    (p_target->>'carbs')::integer, (p_target->>'fat')::integer)
  on conflict (user_id) do update set calories = excluded.calories, protein = excluded.protein,
    carbs = excluded.carbs, fat = excluded.fat;
end;
$$;

revoke all on function public.save_nutrition_profile(jsonb, jsonb) from public, anon;
grant execute on function public.save_nutrition_profile(jsonb, jsonb) to authenticated;

commit;
