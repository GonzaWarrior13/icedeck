import { userFacingError } from '@/lib/userFacingError';
import React, { useState, useRef } from 'react';
import { base44 } from '@/api/base44Client';
import { uploadTeamMp3, MAX_MP3_BYTES, SUPPORTED_AUDIO, getFreshPreviewToken, getSelectedTeamId } from '@/api/supabaseClient';
import { Loader2, UploadCloud } from 'lucide-react';
import { audioDuration, optionalAudioAnalysis } from '@/lib/audioUploadMetadata';
import { analyzeLoudness, referenceDb, volumeForDb } from '@/lib/audio';

export default function SongUploader({ onUploaded, useSupabase = false, trackMetadata }) {
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const inputRef = useRef(null);

  const handleFiles = async (files) => {
    const list = Array.from(files);
    if (!list.length) return;
    setUploading(true);
    setError('');
    if (useSupabase) {
      const teamId = getSelectedTeamId();
      const problems = [];
      try {
        for (const file of list) {
          if (!teamId || teamId !== getSelectedTeamId()) break;
          const ext = file.name.split('.').pop().toLowerCase();
          if (!SUPPORTED_AUDIO[ext] || file.size > MAX_MP3_BYTES || !file.size) {
            problems.push(`${file.name}: Choose a nonempty MP3, M4A, MP4, WAV, or OGG file up to 50 MB.`);
            continue;
          }
          try {
            setProgress(`Preparing ${file.name}…`);
            const localUrl = URL.createObjectURL(file);
            let duration, loudness;
            try {
              [duration, loudness] = await Promise.all([
                audioDuration(localUrl),
                file.size <= 20 * 1024 * 1024
                  ? optionalAudioAnalysis(() => analyzeLoudness(localUrl))
                  : null,
              ]);
            } finally { URL.revokeObjectURL(localUrl); }

            const token = await getFreshPreviewToken();
            if (teamId !== getSelectedTeamId()) break;
            setProgress(`Uploading ${file.name}…`);
            const created = await uploadTeamMp3(token, file, {
              title: trackMetadata?.title,
              artist: trackMetadata?.artist,
              duration,
              ...(Number.isFinite(loudness) ? { loudness_db: Math.round(loudness * 10) / 10 } : {}),
            });
            if (teamId !== getSelectedTeamId()) break;
            onUploaded?.(created);
          } catch (err) {
            const message = userFacingError(err, err.code === 'audio_upload_incomplete'
              ? 'The track was added, but its audio may be missing. Check the library before uploading it again.'
              : 'Couldn’t upload this track. Check the file and your connection, then try again.');
            problems.push(`${file.name}: ${message}`);
            if ([401, 403].includes(err.status)) break;
          }
        }
        if (problems.length) {
          setError(problems[0] + (problems.length > 1 ? ` (${problems.length} files had problems.)` : ''));
        }
      }
      finally {
        setUploading(false);
        setProgress('');
        if (inputRef.current) inputRef.current.value = '';
      }
      return;
    }
    try {
      // The library's own levels decide where a new track sits, so it drops in matched.
      const refs = [];
      try {
        const existing = await base44.entities.Song.filter({ loudness_db: { $exists: true } });
        existing.forEach((s) => {
          if (typeof s.loudness_db === 'number') refs.push(s.loudness_db);
        });
      } catch {
        /* level the track on its own if the library cannot be read */
      }
      for (const file of list) {
        setProgress(`Uploading ${file.name}…`);
        const { file_url } = await base44.integrations.Core.UploadFile({ file });
        const dur = await new Promise((res) => {
          const a = new Audio(file_url);
          a.addEventListener('loadedmetadata', () => res(a.duration || 0), { once: true });
          a.addEventListener('error', () => res(0), { once: true });
        });
        setProgress(`Leveling ${file.name}…`);
        let loudness = null;
        try {
          loudness = await analyzeLoudness(file_url);
        } catch {
          loudness = null;
        }
        const volume = volumeForDb(loudness, referenceDb(refs));
        if (loudness != null) refs.push(loudness);
        const created = await base44.entities.Song.create({
          title: file.name.replace(/\.[^.]+$/, ''),
          artist: 'Unknown',
          duration: Math.round(dur),
          file_url,
          source: 'local',
          start_point: 0,
          volume,
          tags: [],
          ...(loudness != null ? { loudness_db: Math.round(loudness * 10) / 10 } : {}),
        });
        onUploaded?.(created);
      }
    } catch {
      setError('Couldn’t upload the track. Check the file and your connection, then try again.');
    } finally {
      setUploading(false);
      setProgress('');
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  return (
    <div className="flex flex-col gap-1">
    <label className="flex items-center gap-1.5 min-h-9 px-2.5 rounded-[10px] bg-foreground text-background hover:bg-foreground/90 transition cursor-pointer text-[13px] font-semibold md:min-h-10 md:gap-2 md:px-4 md:text-sm">
      <UploadCloud className="w-3.5 h-3.5 md:w-4 md:h-4" />
      <span className="max-w-[132px] truncate md:max-w-none">
        {uploading ? (
          progress
        ) : trackMetadata ? 'Choose audio file' : (
          <>
            <span className="md:hidden">Upload</span>
            <span className="hidden md:inline">Upload tracks</span>
          </>
        )}
      </span>
      {uploading && <Loader2 className="w-3.5 h-3.5 md:w-4 md:h-4 animate-spin ml-0.5" />}
      <input
        ref={inputRef}
        type="file"
        accept="audio/*,video/mp4,.mp3,.mp4,.m4a,.wav,.ogg"
        multiple={!trackMetadata}
        disabled={uploading}
        aria-label={trackMetadata ? `Choose audio file for ${trackMetadata.title}` : 'Upload audio tracks'}
        className="hidden"
        onChange={(e) => handleFiles(e.target.files)}
      />
    </label>
    {error && <span role="alert" className="max-w-64 text-xs text-destructive">{error}</span>}
    </div>
  );
}