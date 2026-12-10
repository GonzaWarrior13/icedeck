begin;

-- Payment Preview uses the simulated plan for UI access. These RPCs expose
-- shared setlist metadata only to destination team editors and return no audio URLs.
create function public.list_plus_setlists(p_team_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  result jsonb;
begin
  if not public.can_edit_team(p_team_id) then
    raise exception 'You cannot add setlists to this team' using errcode = '42501';
  end if;

  with shared as materialized (
    select id from public.list_shared_team_songs()
  ), ready as (
    select local.shared_source_song_id
    from public.songs local
    left join storage.objects audio on audio.bucket_id = 'icedeck-audio' and audio.name = local.storage_path
    where local.team_id = p_team_id and local.scope = 'team'
      and (local.r2_audio_ready or audio.name is not null)
  ), templates as (
    select playlist.id, playlist.name, copied.id is not null as installed,
      jsonb_agg(jsonb_build_object(
        'id', song.id, 'title', song.title, 'artist', song.artist,
        'duration', song.duration, 'start_point', song.start_point,
        'ready', ready.shared_source_song_id is not null,
        'importable', shared.id is not null
      ) order by item.position) as tracks
    from public.shared_library_source source
    join public.playlists playlist on playlist.team_id = source.team_id and playlist.scope = 'team'
    join public.playlist_items item on item.playlist_id = playlist.id
    join public.songs song on song.id = item.song_id and song.team_id = source.team_id and song.scope = 'team'
    left join shared on shared.id = song.id
    left join ready on ready.shared_source_song_id = song.id
    left join public.playlists copied on copied.team_id = p_team_id and copied.shared_source_playlist_id = playlist.id
    where source.team_id <> p_team_id
    group by playlist.id, playlist.name, copied.id
  )
  select coalesce(jsonb_agg(to_jsonb(templates) order by name, id), '[]'::jsonb)
  into result from templates;

  return result;
end;
$$;

create function public.copy_plus_setlist(p_team_id uuid, p_setlist_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  source_team uuid;
  source_name text;
  destination_id uuid;
  local_song_ids uuid[];
  ready_count integer;
begin
  if not public.can_edit_team(p_team_id) then
    raise exception 'You cannot add setlists to this team' using errcode = '42501';
  end if;

  select playlist.name into source_name
  from public.shared_library_source source
  join public.playlists playlist on playlist.team_id = source.team_id and playlist.scope = 'team'
  where playlist.id = p_setlist_id and source.team_id <> p_team_id;
  if not found then
    raise exception 'This setlist is unavailable' using errcode = '22023';
  end if;

  if exists (select 1 from public.playlists
    where team_id = p_team_id and shared_source_playlist_id = p_setlist_id) then
    return jsonb_build_object('added', 0, 'skipped', 0);
  end if;

  select array_agg(local_song.id order by item.position),
    count(*) filter (where local_song.r2_audio_ready or local_audio.name is not null)
  into local_song_ids, ready_count
  from public.playlist_items item
  left join public.songs local_song on local_song.team_id = p_team_id
    and local_song.scope = 'team' and local_song.shared_source_song_id = item.song_id
  left join storage.objects local_audio on local_audio.bucket_id = 'icedeck-audio'
    and local_audio.name = local_song.storage_path
  where item.playlist_id = p_setlist_id;

  if coalesce(cardinality(local_song_ids), 0) = 0 then
    raise exception 'This setlist is unavailable' using errcode = '22023';
  end if;
  if ready_count <> cardinality(local_song_ids) then
    return jsonb_build_object('added', 0, 'skipped', 1);
  end if;

  insert into public.playlists (team_id, scope, name, shared_source_playlist_id)
  values (p_team_id, 'team', source_name, p_setlist_id)
  on conflict on constraint playlists_team_shared_source_unique do nothing
  returning id into destination_id;

  if destination_id is null then
    return jsonb_build_object('added', 0, 'skipped', 0);
  end if;

  insert into public.playlist_items (playlist_id, song_id, position)
  select destination_id, track_id, (ordinality - 1)::integer
  from unnest(local_song_ids) with ordinality as tracks(track_id, ordinality);

  return jsonb_build_object('added', 1, 'skipped', 0);
end;
$$;

revoke all on function public.list_plus_setlists(uuid), public.copy_plus_setlist(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.list_plus_setlists(uuid), public.copy_plus_setlist(uuid, uuid)
  to authenticated;

commit;
