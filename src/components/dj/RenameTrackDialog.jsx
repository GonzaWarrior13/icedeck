import { useRef, useState } from 'react';
import { getFreshPreviewToken, getSelectedTeamId, updateTeamSong } from '@/api/supabaseClient';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { userFacingError } from '@/lib/userFacingError';

export default function RenameTrackDialog({ song, onClose, onSaved }) {
  const [title, setTitle] = useState(song.title ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const saving = useRef(false);
  const trimmed = title.trim();
  async function save(event) {
    event.preventDefault();
    if (!trimmed || trimmed.length > 250 || saving.current || trimmed === song.title) return;
    const teamId = getSelectedTeamId();
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      const token = await getFreshPreviewToken();
      if (!teamId || getSelectedTeamId() !== teamId) throw new Error('Team changed');
      const rows = await updateTeamSong(token, song.id, { title: trimmed });
      if (!Array.isArray(rows) || rows.length !== 1) throw new Error('No track was renamed.');
      if (getSelectedTeamId() === teamId) onSaved({ id: song.id, title: rows[0].title });
    } catch (error) {
      setError(userFacingError(error, 'Couldn’t rename this track. Refresh the library and try again.'));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  return (
    <Dialog open onOpenChange={open => { if (!open && !saving.current) onClose(); }}>
      <DialogContent onKeyDown={event => event.stopPropagation()}>
        <DialogTitle>Rename track</DialogTitle>
        <DialogDescription>This changes the display title, not the audio or cue points.</DialogDescription>
        <form className="space-y-4" onSubmit={save}>
          <div className="space-y-2">
            <Label htmlFor="rename-track-title">Track title</Label>
            <Input id="rename-track-title" autoFocus value={title} maxLength={250}
              disabled={busy} required onChange={event => setTitle(event.target.value)} />
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={!trimmed || trimmed === song.title || busy}>{busy ? 'Saving…' : 'Save title'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
