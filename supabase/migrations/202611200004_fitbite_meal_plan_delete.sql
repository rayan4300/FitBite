begin;

grant delete on public.meal_plans to authenticated;

create policy meal_plans_delete_own on public.meal_plans for delete to authenticated
  using ((select auth.uid()) = user_id);

commit;
