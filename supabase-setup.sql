-- EA Exchange Gift shared public state.
-- Anyone with the website URL can read and update this single record.

create table if not exists public.app_state (
  id text primary key check (id = 'global'),
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.app_state enable row level security;

grant usage on schema public to anon, authenticated;
grant select, insert, update on public.app_state to anon, authenticated;

drop policy if exists "Public can read shared gift data" on public.app_state;
create policy "Public can read shared gift data"
on public.app_state for select
to anon, authenticated
using (id = 'global');

drop policy if exists "Public can create shared gift data" on public.app_state;
create policy "Public can create shared gift data"
on public.app_state for insert
to anon, authenticated
with check (id = 'global');

drop policy if exists "Public can update shared gift data" on public.app_state;
create policy "Public can update shared gift data"
on public.app_state for update
to anon, authenticated
using (id = 'global')
with check (id = 'global');
