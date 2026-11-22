begin;

alter table public.meal_plans
  add column revision integer not null default 0 check (revision >= 0);

grant update (plan, revision) on public.meal_plans to authenticated;

create policy meal_plans_update_own on public.meal_plans for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

commit;
