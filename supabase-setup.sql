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

-- Photos are stored separately so stale event saves cannot erase them.
create table if not exists public.player_photos (
  player_id text primary key,
  photo text not null,
  updated_at timestamptz not null default now()
);

alter table public.player_photos enable row level security;
grant select, insert, update, delete on public.player_photos to anon, authenticated;

drop policy if exists "Public can read player photos" on public.player_photos;
create policy "Public can read player photos"
on public.player_photos for select to anon, authenticated using (true);

drop policy if exists "Public can create player photos" on public.player_photos;
create policy "Public can create player photos"
on public.player_photos for insert to anon, authenticated with check (true);

drop policy if exists "Public can update player photos" on public.player_photos;
create policy "Public can update player photos"
on public.player_photos for update to anon, authenticated using (true) with check (true);

drop policy if exists "Public can delete player photos" on public.player_photos;
create policy "Public can delete player photos"
on public.player_photos for delete to anon, authenticated using (true);
