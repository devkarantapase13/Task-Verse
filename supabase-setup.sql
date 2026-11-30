
create table if not exists public.taskverse_data (
  user_id uuid primary key references auth.users (id) on delete cascade,
  tasks jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.taskverse_data enable row level security;

 drop policy if exists "Users can read their own Taskverse data" on public.taskverse_data;
create policy "Users can read their own Taskverse data"
  on public.taskverse_data for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can create their own Taskverse data" on public.taskverse_data;
create policy "Users can create their own Taskverse data"
  on public.taskverse_data for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update their own Taskverse data" on public.taskverse_data;
create policy "Users can update their own Taskverse data"
  on public.taskverse_data for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

grant select, insert, update on public.taskverse_data to authenticated;
