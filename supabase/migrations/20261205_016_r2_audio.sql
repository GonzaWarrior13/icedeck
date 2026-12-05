begin;

alter table public.songs add column r2_audio_ready boolean not null default false;
grant update (r2_audio_ready) on public.songs to service_role;
grant select (id, team_id, scope, storage_path, legacy_id, r2_audio_ready)
  on public.songs to service_role;

create or replace function public.list_shared_team_songs()
returns table (id uuid, title text, artist text, duration numeric, storage_path text)
language sql stable security definer set search_path = ''
as $$
  select s.id, s.title, s.artist, s.duration, s.storage_path
  from public.shared_library_source source
  join public.songs s on s.team_id = source.team_id and s.scope = 'team'
  left join storage.objects o on o.bucket_id = 'icedeck-audio' and o.name = s.storage_path
  where (s.r2_audio_ready or o.name is not null)
    and s.storage_path like source.team_id::text || '/%'
    and lower(s.storage_path) ~ '\.(mp3|m4a|mp4|wav|ogg)$'
    and exists (
      select 1 from public.team_memberships m where m.user_id = (select auth.uid())
    )
  order by s.title, s.id;
$$;

create or replace function public.can_copy_shared_team_audio(object_name text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.team_memberships m
    where m.user_id = (select auth.uid()) and m.role in ('owner', 'admin', 'dj')
  ) and exists (
    select 1 from public.shared_library_source source
    join public.songs s on s.team_id = source.team_id and s.scope = 'team'
    where s.storage_path = object_name and object_name like source.team_id::text || '/%'
      and lower(object_name) ~ '\.(mp3|m4a|mp4|wav|ogg)$'
      and (object_name not like source.team_id::text || '/r2/%' or s.r2_audio_ready)
  );
$$;

create or replace function public.copy_shared_library_setlists(p_team_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  source_team uuid;
  source_list record;
  destination_id uuid;
  local_song_ids uuid[];
  ready_count integer;
  added integer := 0;
  skipped integer := 0;
begin
  if not public.can_edit_team(p_team_id) then
    raise exception 'You cannot add setlists to this team' using errcode = '42501';
  end if;
  select team_id into source_team from public.shared_library_source;
  if source_team is null or source_team = p_team_id then
    return jsonb_build_object('added', 0, 'skipped', 0);
  end if;

  for source_list in
    select id, name from public.playlists
    where team_id = source_team and scope = 'team'
    order by id
  loop
    if exists (select 1 from public.playlists
      where team_id = p_team_id and shared_source_playlist_id = source_list.id) then
      continue;
    end if;

    select array_agg(local_song.id order by item.position), count(*) filter (where local_song.r2_audio_ready or local_audio.name is not null)
    into local_song_ids, ready_count
    from public.playlist_items item
    left join public.songs local_song on local_song.team_id = p_team_id
      and local_song.scope = 'team' and local_song.shared_source_song_id = item.song_id
    left join storage.objects local_audio on local_audio.bucket_id = 'icedeck-audio'
      and local_audio.name = local_song.storage_path
    where item.playlist_id = source_list.id;

    if coalesce(cardinality(local_song_ids), 0) = 0 then continue; end if;
    if ready_count <> cardinality(local_song_ids) then
      skipped := skipped + 1;
      continue;
    end if;

    insert into public.playlists (team_id, scope, name, shared_source_playlist_id)
    values (p_team_id, 'team', source_list.name, source_list.id)
    on conflict on constraint playlists_team_shared_source_unique do nothing
    returning id into destination_id;
    if destination_id is null then continue; end if;

    insert into public.playlist_items (playlist_id, song_id, position)
    select destination_id, track_id, (ordinality - 1)::integer
    from unnest(local_song_ids) with ordinality as tracks(track_id, ordinality);
    added := added + 1;
  end loop;

  return jsonb_build_object('added', added, 'skipped', skipped);
end;
$$;

commit;
