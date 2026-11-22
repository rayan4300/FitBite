begin;

create table public.meal_plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  plan jsonb not null check (
    jsonb_typeof(plan) = 'object'
    and jsonb_typeof(plan->'mode') = 'string'
    and plan ? 'mode'
    and plan->>'mode' in ('remaining', 'daily', 'weekly')
    and plan ? 'days'
    and case when jsonb_typeof(plan->'days') = 'array'
      then jsonb_array_length(plan->'days') = case when plan->>'mode' = 'weekly' then 7 else 1 end
      else false end
  )
);
create index meal_plans_user_created on public.meal_plans(user_id, created_at desc, id desc);
alter table public.meal_plans enable row level security;
revoke all on public.meal_plans from public, anon, authenticated;
grant select, insert on public.meal_plans to authenticated;
create policy meal_plans_read_own on public.meal_plans for select to authenticated
  using ((select auth.uid()) = user_id);
create policy meal_plans_insert_own on public.meal_plans for insert to authenticated
  with check ((select auth.uid()) = user_id);

commit;
