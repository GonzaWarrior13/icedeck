import { userFacingError } from '@/lib/userFacingError';
import React, { useState, useCallback, useRef, lazy, Suspense } from 'react';
import { base44 } from '@/api/base44Client';
import { deleteTeamSong, getFreshPreviewToken, getSelectedTeamId, listTeamSongIds, updateTeamSong } from '@/api/supabaseClient';
import { useQueryClient } from '@tanstack/react-query';
import { useDj } from '@/lib/DjContext';
import { SONGS_KEY, PLAYLISTS_KEY, useSongs, updateMigrationSong, addMigrationSong, removeMigrationSong } from '@/hooks/useDjData';
import SongUploader from '@/components/dj/SongUploader';
import SongLibrary from '@/components/dj/SongLibrary';
import SharedTeamLibrary from '@/components/dj/SharedTeamLibrary';
import Queue from '@/components/dj/Queue';
import Player from '@/components/dj/Player';
import TagFilter from '@/components/dj/TagFilter';
import QuickAccess from '@/components/dj/QuickAccess';
import NormalizeButton from '@/components/dj/NormalizeButton';
import PullToRefresh from '@/components/dj/PullToRefresh';
import { Button } from '@/components/ui/button';
import ConfirmDialog from '@/components/dj/ConfirmDialog';

// The waveform editor is heavy: it only loads when a track is opened for cueing.
const StartPointEditor = lazy(() => import('@/components/dj/StartPointEditor'));

export default function Library({ migrationReadOnly = false, canEdit = true, canClearLibrary = false }) {
  const allowEdits = !migrationReadOnly || canEdit;
  const dj = useDj();
  const queryClient = useQueryClient();
  const { data: songs = [], isLoading: loading, isError: libraryError, refetch } = useSongs();
  const [filter, setFilter] = useState('');
  const [activeTag, setActiveTag] = useState('All');
  const [editorSong, setEditorSong] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  const [clearTeam, setClearTeam] = useState(null);
  const [clearBusy, setClearBusy] = useState(false);
  const [clearStatus, setClearStatus] = useState('');
  const clearLock = useRef(false);

  async function clearLibrary() {
    const teamId = clearTeam;
    if (!canClearLibrary || !teamId || clearLock.current) return;
    clearLock.current = true;
    setClearTeam(null);
    setClearBusy(true);
    setDeleteError('');
    setClearStatus('Checking team library…');
    let removed = 0;
    let failed = 0;
    let cleanup = 0;
    try {
      const ids = await listTeamSongIds(teamId);
      if (getSelectedTeamId() !== teamId) return;
      dj.stopGoal(0);
      dj.clearQueue();
      for (const [index, id] of ids.entries()) {
        if (getSelectedTeamId() !== teamId) return;
        setClearStatus(`Clearing library · ${index + 1} of ${ids.length}`);
        try {
          const result = await deleteTeamSong(id, teamId);
          removed++;
          if (result.cleanupError) cleanup++;
        } catch {
          failed++;
        }
        if (getSelectedTeamId() !== teamId) return;
      }
      setClearStatus(
        `${removed} tracks removed.` +
        (failed ? ` ${failed} could not be removed. You can retry the remaining tracks.` : '') +
        (cleanup ? ` ${cleanup} audio files need storage cleanup.` : ''),
      );
    } catch (error) {
      if (getSelectedTeamId() === teamId) {
        setClearStatus('');
        setDeleteError(userFacingError(error, 'Could not clear the library. Try again.'));
      }
    } finally {
      clearLock.current = false;
      if (getSelectedTeamId() === teamId) {
        setClearBusy(false);
        dj.refreshHotkeys();
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: SONGS_KEY }),
          queryClient.invalidateQueries({ queryKey: PLAYLISTS_KEY }),
          queryClient.invalidateQueries({ queryKey: ['plus-setlists', teamId] }),
        ]);
      }
    }
  }

  const refresh = useCallback(() => refetch(), [refetch]);

  const allTags = ['All', ...Array.from(new Set(songs.flatMap((s) => s.tags || [])))];

  const filtered = songs.filter((s) => {
    const matchText = !filter || (s.title + ' ' + (s.artist || '')).toLowerCase().includes(filter.toLowerCase());
    const matchTag = activeTag === 'All' || (s.tags || []).includes(activeTag);
    return matchText && matchTag;
  });

  const handleUploaded = (song) => {
    if (migrationReadOnly) addMigrationSong(song);
    queryClient.setQueryData(SONGS_KEY, (prev = []) => [song, ...prev]);
  };

  const handleUpdated = (updated) => {
    if (migrationReadOnly) updateMigrationSong(updated);
    queryClient.setQueryData(SONGS_KEY, (prev = []) => prev.map((s) => (s.id === updated.id ? { ...s, ...updated } : s)));
    setEditorSong(null);
  };

  const handleDelete = (song) => { setDeleteError(''); setDeleteTarget(song); };

  const confirmDelete = async () => {
    const song = deleteTarget;
    if (!song || deleteBusy || !allowEdits) return;
    if (migrationReadOnly) {
      setDeleteBusy(true);
      setDeleteError('');
      try {
        const result = await deleteTeamSong(song.id);
        removeMigrationSong(song.id);
        queryClient.setQueryData(SONGS_KEY, (prev = []) => prev.filter(s => s.id !== song.id));
        queryClient.setQueryData(PLAYLISTS_KEY, (prev = []) => prev.map(pl => ({
          ...pl, song_ids: (pl.song_ids || []).filter(id => id !== song.id),
        })));
        if (dj.queue.some(queued => queued.id === song.id)) dj.clearQueue();
        dj.refreshHotkeys();
        setDeleteTarget(null);
        if (result.cleanupError) {
          setDeleteError('Track removed. Its audio file is still stored. Ask a team admin to remove it.');
        }
      } catch (err) {
        setDeleteError(userFacingError(err, 'Couldn’t delete the track. Refresh your library and try again.'));
      } finally {
        setDeleteBusy(false);
      }
      return;
    }
    setDeleteTarget(null);
    const previous = queryClient.getQueryData(SONGS_KEY) || [];
    // Original Base44 operation unchanged.
    queryClient.setQueryData(SONGS_KEY, previous.filter((s) => s.id !== song.id));
    try {
      await base44.entities.Song.delete(song.id);
    } catch {
      queryClient.setQueryData(SONGS_KEY, previous);
    }
  };

  const toggleTag = async (song, tag) => {
    const tags = song.tags || [];
    const newTags = tags.includes(tag) ? tags.filter((t) => t !== tag) : [...tags, tag];
    const previous = queryClient.getQueryData(SONGS_KEY) || [];
    queryClient.setQueryData(SONGS_KEY, previous.map((s) => (s.id === song.id ? { ...s, tags: newTags } : s)));
    try {
      if (migrationReadOnly) {
        const updated = await updateTeamSong(await getFreshPreviewToken(), song.id, { tags: newTags });
        if (!Array.isArray(updated) || updated.length !== 1) throw new Error('Could not update this song');
        updateMigrationSong(updated[0]);
      } else {
        await base44.entities.Song.update(song.id, { tags: newTags });
      }
    } catch (error) {
      queryClient.setQueryData(SONGS_KEY, previous);
      setDeleteError(userFacingError(error, 'Couldn’t update Quick Access. Try again.'));
    }
  };

  const quickSongs = songs.filter((s) => (s.tags || []).includes('quick')).slice(0, 8);
  const currentSongId = dj.currentSong?.id;

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <PullToRefresh
        onRefresh={refresh}
        className="flex-1 min-h-0"
        contentClassName="px-4 md:px-8 pt-4 pb-6 md:py-8 space-y-5 md:space-y-7"
      >
        <header className="space-y-3 md:flex md:flex-wrap md:items-end md:justify-between md:gap-4 md:space-y-0">
          <div className="min-w-0">
            <div className="flex items-baseline gap-2.5">
              <h1 className="font-display text-[44px] md:text-[56px] font-semibold leading-[0.95] tracking-[-0.01em]">Library</h1>
              <span className="type-data mb-2 rounded-[6px] border border-border bg-card px-2 py-0.5 text-muted-foreground">
                {songs.length} tracks
              </span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {migrationReadOnly && (
              <SharedTeamLibrary canEdit={allowEdits && !clearBusy} teamSongs={songs} />
            )}
            {allowEdits && !clearBusy && <SongUploader onUploaded={handleUploaded} useSupabase={migrationReadOnly} />}
            {allowEdits && !clearBusy && <NormalizeButton useSupabase={migrationReadOnly} />}
            {canClearLibrary && (
              <Button type="button" variant="outline" className="text-destructive" disabled={clearBusy || deleteBusy || loading}
                onClick={() => setClearTeam(getSelectedTeamId())}>Clear library</Button>
            )}
          </div>
        </header>

        {clearStatus && <p role="status" className="text-sm">{clearStatus}</p>}
        {deleteError && <p role="alert" className="text-sm text-destructive">{deleteError}</p>}
        <QuickAccess songs={quickSongs} onPlay={dj.playNow} />

        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_336px] gap-6 lg:gap-7">
          <section className="min-w-0 space-y-4 md:space-y-5">
            <TagFilter
              filter={filter}
              setFilter={setFilter}
              tags={allTags}
              activeTag={activeTag}
              setActiveTag={setActiveTag}
            />
            {libraryError && <p role="alert" className="text-sm text-destructive">Couldn’t load the library. Refresh the page to try again.</p>}
            {(!libraryError || songs.length > 0) && <SongLibrary
              songs={filtered}
              filtered={Boolean(filter.trim()) || activeTag !== 'All'}
              canUpload={allowEdits}
              loading={loading}
              currentSongId={currentSongId}
              onPlay={dj.playNow}
              onAddQueue={dj.addToQueue}
              onEdit={allowEdits ? setEditorSong : undefined}
              onDelete={allowEdits && !clearBusy ? handleDelete : undefined}
              onToggleQuick={allowEdits ? (s) => toggleTag(s, 'quick') : undefined}
            />}
          </section>
          <section className="lg:sticky lg:top-6">
            <div className="flex h-[280px] flex-col overflow-hidden rounded-[10px] border border-border bg-card md:h-[380px] lg:h-[calc(100vh-8rem)]">
              <Queue />
            </div>
          </section>
        </div>
      </PullToRefresh>

      <Player />

      {allowEdits && editorSong && (
        <Suspense fallback={null}>
          <StartPointEditor
            song={editorSong}
            useSupabase={migrationReadOnly}
            onClose={() => setEditorSong(null)}
            onSave={handleUpdated}
          />
        </Suspense>
      )}

      <ConfirmDialog
        open={!!clearTeam}
        title="Clear this team’s library?"
        description="This permanently removes every track and its audio from this team. It also removes those tracks from your setlists."
        confirmLabel="Delete all tracks"
        onCancel={() => setClearTeam(null)}
        onConfirm={clearLibrary}
      />
      <ConfirmDialog
        open={!!deleteTarget}
        title="Delete track?"
        description={deleteTarget ? `This removes “${deleteTarget.title}” from your library and setlists and deletes its audio file.` : ''}
        onCancel={() => { if (!deleteBusy) setDeleteTarget(null); }}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
