import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { copyPlusSetlist, copySharedTeamSong, getFreshPreviewToken, getPlusSetlistCatalogAudio, getSelectedTeamId, listPlusSetlists, MAX_MP3_BYTES, uploadTeamMp3 } from '@/api/supabaseClient';
import { Button } from '@/components/ui/button';
import { addMigrationSong, PLAYLISTS_KEY, SONGS_KEY } from '@/hooks/useDjData';
import { findSetlistMatches, readMp3Duration, readSetlistAudio } from '@/lib/plusSetlistAudio';
import { userFacingError } from '@/lib/userFacingError';
import PlusAudioWarning from './PlusAudioWarning';

export default function PlusSetlists({ teamId }) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ['plus-setlists', teamId], queryFn: () => listPlusSetlists(teamId), retry: false,
  });
  const [selectedId, setSelectedId] = useState('');
  const setlist = query.data?.find(({ id }) => id === selectedId);
  const tracks = [...new Map((setlist?.tracks ?? []).map(track => [track.id, track])).values()];
  const missing = tracks.filter(track => !track.ready);
  const catalog = useQuery({
    queryKey: ['plus-setlist-catalog', teamId, selectedId],
    queryFn: () => getPlusSetlistCatalogAudio(teamId, selectedId),
    enabled: Boolean(setlist && !setlist.installed && missing.length),
    retry: false,
  });
  const catalogTracks = new Map((catalog.data ?? []).map(track => [track.id, track]));
  const catalogCount = missing.filter(track => catalogTracks.has(track.id)).length;
  const [files, setFiles] = useState([]);
  const [matches, setMatches] = useState({});
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState('');
  const lock = useRef(false);

  function checkTeam() {
    if (getSelectedTeamId() !== teamId) throw new Error('Your active team changed. Open Plus setlists again.');
  }

  async function chooseAudio(event) {
    const input = event.target.files[0];
    event.target.value = '';
    if (!input || lock.current) return;
    lock.current = true;
    setWorking(true);
    setFiles([]);
    setMatches({});
    setMessage('Reading audio files…');
    try {
      const entries = await readSetlistAudio(input, MAX_MP3_BYTES);
      checkTeam();
      setFiles(entries);
      setMatches(findSetlistMatches(missing.filter(track => track.importable && !catalogTracks.has(track.id)), entries));
      setMessage('Review the matches and choose the recording for any unmatched track.');
    } catch (error) {
      setMessage(userFacingError(error, 'Could not read this ZIP or MP3.'));
    } finally {
      lock.current = false;
      setWorking(false);
    }
  }

  async function uploadMatchedFile(track, file) {
    const duration = await readMp3Duration(file);
    const start = Number(track.start_point ?? 0);
    if (!Number.isFinite(start) || start < 0 || start >= duration ||
        (track.duration > 0 && Math.abs(duration - track.duration) > 3)) {
      throw new Error('This recording has a different length. Choose the version used for the setlist.');
    }
    const token = await getFreshPreviewToken();
    checkTeam();
    return uploadTeamMp3(token, file, {
      title: track.title, artist: track.artist, duration,
      start_point: start, shared_source_song_id: track.id,
    });
  }

  async function importAudio(fromCatalog = false) {
    if (lock.current || !setlist) return;
    lock.current = true;
    setWorking(true);
    const failures = [];
    try {
      checkTeam();
      const approved = fromCatalog
        ? new Map((await getPlusSetlistCatalogAudio(teamId, setlist.id)).map(track => [track.id, track]))
        : null;
      for (const track of missing) {
        checkTeam();
        const entry = files[matches[track.id]];
        const supplied = approved?.get(track.id);
        if (fromCatalog ? !supplied : !entry || !track.importable) continue;
        setMessage('Adding ' + track.title + '…');
        try {
          const song = supplied ? await copySharedTeamSong(supplied, teamId) : await uploadMatchedFile(track, entry.file);
          checkTeam();
          addMigrationSong(song);
          client.setQueryData(SONGS_KEY, (songs = []) => [song, ...songs.filter(item => item.id !== song.id)]);
        } catch (error) {
          checkTeam();
          const explanation = error.code === '23505' || error.code === 'audio_upload_incomplete'
            ? 'A matching library entry already exists. If it has no audio, remove that entry and try again.'
            : userFacingError(error, 'Could not upload this recording.');
          failures.push(track.title + ' — ' + explanation);
        }
      }
      const result = await copyPlusSetlist(teamId, setlist.id);
      await query.refetch();
      if (result.added) await client.invalidateQueries({ queryKey: PLAYLISTS_KEY });
      setMessage(failures.length ? failures.join('\n') : result.skipped
        ? 'Audio saved. Upload the remaining tracks to finish this setlist.'
        : 'Setlist ready. Find it in your team’s setlists.');
    } catch (error) {
      setMessage(userFacingError(error, 'Could not finish the setlist. Try again.'));
    } finally {
      lock.current = false;
      setWorking(false);
    }
  }

  return (
    <section className="space-y-3 border-b pb-4">
      <h3 className="font-semibold">Plus setlists</h3>
      {query.isPending && <p role="status">Loading setlists…</p>}
      {query.isError && <Button variant="outline" onClick={() => query.refetch()}>Couldn’t load setlists. Retry</Button>}
      {query.isSuccess && !query.data.length && <p className="text-sm">No Plus setlists are available for this team.</p>}
      {!!query.data?.length && (
        <label className="block text-sm">
          Choose a Plus setlist
          <select className="mt-1 w-full rounded-md border bg-card p-2" value={selectedId} disabled={working}
            onChange={event => { setSelectedId(event.target.value); setFiles([]); setMatches({}); setMessage(''); }}>
            <option value="">Select a setlist</option>
            {query.data.map(item => <option key={item.id} value={item.id}>{item.name}{item.installed ? ' (added)' : ''}</option>)}
          </select>
        </label>
      )}
      {setlist?.installed && <p className="text-sm">This setlist is in your team library.</p>}
      {setlist && !setlist.installed && (
        <>
          {catalog.isFetching && missing.length > 0 && <p role="status" className="text-sm">Checking catalog audio…</p>}
          {catalogCount > 0 && (
            <Button type="button" disabled={working} onClick={() => importAudio(true)}>
              {catalogCount === missing.length ? 'Add setlist with audio' : 'Add available catalog audio'}
            </Button>
          )}
          {missing.length > catalogCount && !catalog.isPending && <>
            <PlusAudioWarning />
            <label className="block text-sm font-semibold">
              Upload ZIP or MP3
              <input className="mt-1 block w-full text-sm" type="file" accept=".zip,.mp3" disabled={working} onChange={chooseAudio} />
            </label>
            <ul className="space-y-2 text-sm" aria-label="Tracks still needed">
              {missing.filter(track => !catalogTracks.has(track.id)).map(track => (
                <li key={track.id} className="rounded-md border p-2">
                  <span className="font-medium">{track.title}</span>{track.artist && <span> · {track.artist}</span>}
                  {!track.importable ? <p className="text-muted-foreground">This track is unavailable in the source setlist.</p>
                    : files.length > 0 && (
                      <select aria-label={'Choose MP3 for ' + track.title}
                        className="mt-1 block w-full rounded-md border bg-card p-2"
                        value={matches[track.id] ?? ''} disabled={working}
                        onChange={event => {
                          const value = event.target.value;
                          setMatches(previous => ({ ...previous, [track.id]: value === '' ? undefined : Number(value) }));
                        }}>
                        <option value="">No file selected</option>
                        {files.map((entry, index) => (
                          <option key={index} value={index} disabled={matches[track.id] !== index && Object.values(matches).includes(index)}>
                            {entry.name}
                          </option>
                        ))}
                      </select>
                    )}
                </li>
              ))}
            </ul>
          </>}
          {(!missing.length || (files.length > 0 && catalogCount < missing.length)) && (
            <Button type="button" disabled={working || (missing.length > 0 && !missing.some(track => track.importable && files[matches[track.id]]))}
              onClick={() => importAudio()}>
              {missing.length ? 'Add selected audio' : 'Add setlist'}
            </Button>
          )}
        </>
      )}
      {message && <p role="status" className="whitespace-pre-line break-words text-sm">{message}</p>}
    </section>
  );
}
