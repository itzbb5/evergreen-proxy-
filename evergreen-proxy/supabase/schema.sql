create table if not exists public.evergreen_game_saves (
  user_id uuid primary key references auth.users (id) on delete cascade,
  save_data jsonb not null default '{}'::jsonb
    check (jsonb_typeof(save_data) = 'object' and pg_column_size(save_data) <= 250000),
  updated_at timestamptz not null default now()
);

alter table public.evergreen_game_saves enable row level security;

drop policy if exists "Users can read their own Evergreen saves"
  on public.evergreen_game_saves;
create policy "Users can read their own Evergreen saves"
  on public.evergreen_game_saves for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can create their own Evergreen saves"
  on public.evergreen_game_saves;
create policy "Users can create their own Evergreen saves"
  on public.evergreen_game_saves for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update their own Evergreen saves"
  on public.evergreen_game_saves;
create policy "Users can update their own Evergreen saves"
  on public.evergreen_game_saves for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

grant select, insert, update on public.evergreen_game_saves to authenticated;
