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

-- Keep a private rolling history so an accidentally overwritten event can be restored.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists private.app_state_history (
  history_id bigint generated always as identity primary key,
  app_state_id text not null,
  data jsonb not null,
  source_updated_at timestamptz not null,
  archived_at timestamptz not null default now()
);
revoke all on private.app_state_history from public, anon, authenticated;

create or replace function private.archive_app_state_before_update()
returns trigger language plpgsql security definer
set search_path = pg_catalog, private
as $$
begin
  if old.data is distinct from new.data then
    insert into private.app_state_history (app_state_id, data, source_updated_at)
    values (old.id, old.data, old.updated_at);
    delete from private.app_state_history
    where history_id in (
      select history_id from private.app_state_history
      where app_state_id = old.id
      order by archived_at desc, history_id desc offset 100
    );
  end if;
  return new;
end;
$$;
revoke all on function private.archive_app_state_before_update() from public, anon, authenticated;

drop trigger if exists archive_app_state_before_update on public.app_state;
create trigger archive_app_state_before_update
before update on public.app_state
for each row execute function private.archive_app_state_before_update();

insert into private.app_state_history (app_state_id, data, source_updated_at)
select id, data, updated_at from public.app_state
where id = 'global'
  and not exists (
    select 1 from private.app_state_history where app_state_id = 'global'
  );

-- Atomically retain events that exist in cloud but are absent from a stale device.
create or replace function public.merge_app_state(
  p_data jsonb,
  p_deleted_event_ids text[] default '{}'::text[]
)
returns timestamptz language plpgsql security invoker
set search_path = pg_catalog, public
as $$
declare
  v_merged_events jsonb;
  v_updated_at timestamptz := clock_timestamp();
begin
  select coalesce(jsonb_agg(event_data order by source_order, event_order), '[]'::jsonb)
  into v_merged_events
  from (
    select event_data, 0 as source_order, event_order
    from jsonb_array_elements(coalesce(p_data->'events', '[]'::jsonb))
      with ordinality as local_event(event_data, event_order)
    union all
    select cloud_event.event_data, 1 as source_order, cloud_event.event_order
    from public.app_state current_state
    cross join lateral jsonb_array_elements(coalesce(current_state.data->'events', '[]'::jsonb))
      with ordinality as cloud_event(event_data, event_order)
    where current_state.id = 'global'
      and not ((cloud_event.event_data->>'id') = any(coalesce(p_deleted_event_ids, '{}'::text[])))
      and not exists (
        select 1 from jsonb_array_elements(coalesce(p_data->'events', '[]'::jsonb)) local_event
        where local_event->>'id' = cloud_event.event_data->>'id'
      )
  ) merged;

  update public.app_state
  set data = jsonb_set(p_data, '{events}', v_merged_events, true), updated_at = v_updated_at
  where id = 'global';
  if not found then
    insert into public.app_state (id, data, updated_at)
    values ('global', jsonb_set(p_data, '{events}', v_merged_events, true), v_updated_at);
  end if;
  return v_updated_at;
end;
$$;
grant execute on function public.merge_app_state(jsonb, text[]) to anon, authenticated;
