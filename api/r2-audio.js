import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { MAX_AUDIO_BYTES, R2_AUDIO_PATH, audioTypes } from '../src/lib/r2Audio.js';

const fail = (status, message) => Object.assign(new Error(message), { status });

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST.' });
  const authorization = req.headers.authorization;
  if (!/^Bearer \S+$/.test(authorization ?? '')) return res.status(401).json({ error: 'Sign in again.' });

  const { action, path, size, expiresIn } = req.body ?? {};
  const match = typeof path === 'string' && R2_AUDIO_PATH.exec(path);
  if (!match || !['read', 'upload', 'finish', 'delete'].includes(action)) {
    return res.status(400).json({ error: 'Invalid audio request.' });
  }
  const [, teamId, migrated, objectId, extension] = match;
  if (migrated && (action === 'upload' || action === 'finish')) {
    return res.status(400).json({ error: 'Migrated audio only supports playback and removal.' });
  }
  const { R2_ACCOUNT_ID, R2_BUCKET_NAME, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY,
    VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY, SUPABASE_SERVICE_ROLE_KEY } = process.env;
  if (![R2_ACCOUNT_ID, R2_BUCKET_NAME, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY,
    VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY, SUPABASE_SERVICE_ROLE_KEY].every(Boolean)) {
    return res.status(503).json({ error: 'Preview audio storage is not configured.' });
  }

  async function supabase(route, options = {}, admin = false) {
    const key = admin ? SUPABASE_SERVICE_ROLE_KEY : VITE_SUPABASE_PUBLISHABLE_KEY;
    const response = await fetch(new URL(route, VITE_SUPABASE_URL), {
      ...options,
      headers: { apikey: key, Authorization: admin ? `Bearer ${key}` : authorization,
        'Content-Type': 'application/json', ...options.headers },
    });
    if (!response.ok) {
      if (response.status === 401) throw fail(401, 'Sign in again.');
      if (response.status === 403) throw fail(403, 'Your team role does not allow this action.');
      throw new Error('Supabase audio request failed.');
    }
    return response.status === 204 ? null : response.json();
  }

  const rpc = (name, args) => supabase('/rest/v1/rpc/' + name, {
    method: 'POST', body: JSON.stringify(args),
  });
  const songQuery = new URLSearchParams({
    select: 'id,r2_audio_ready', team_id: `eq.${teamId}`, scope: 'eq.team',
    storage_path: `eq.${path}`,
    [migrated ? 'id' : 'legacy_id']: `eq.${objectId}`,
  });
  const songRoute = `/rest/v1/songs?${songQuery}`;

  try {
    // Verify the JWT with Auth before accessing any team or shared-library data.
    const user = await supabase('/auth/v1/user');
    if (!user?.id) throw fail(401, 'Sign in again.');
    const [song] = await supabase(songRoute);
    if (action === 'read') {
      const allowed = song?.r2_audio_ready ||
        (!song && await rpc('can_copy_shared_team_audio', { object_name: path }));
      if (!allowed) throw fail(404, 'This audio is unavailable.');
    } else {
      if (!song || !await rpc('can_edit_team', { p_team: teamId })) {
        throw fail(403, 'Your team role does not allow this action.');
      }
      if (action === 'upload' && song.r2_audio_ready) throw fail(409, 'This track already has audio.');
      if (['upload', 'finish'].includes(action) &&
          (!Number.isInteger(size) || size < 1 || size > MAX_AUDIO_BYTES)) {
        throw fail(400, 'Select an audio file up to 50 MB.');
      }
    }

    const client = new S3Client({
      endpoint: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      region: 'auto',
      credentials: { accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY },
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
    const object = { Bucket: R2_BUCKET_NAME, Key: path };
    const contentType = audioTypes[extension];

    if (action === 'read') {
      const ttl = Number.isInteger(expiresIn) ? Math.min(3600, Math.max(60, expiresIn)) : 3600;
      return res.json({ url: await getSignedUrl(client, new GetObjectCommand(object), { expiresIn: ttl }) });
    }
    if (action === 'upload') {
      const command = new PutObjectCommand({
        ...object, ContentType: contentType, ContentLength: size, IfNoneMatch: '*',
      });
      const url = await getSignedUrl(client, command, {
        expiresIn: 300, signableHeaders: new Set(['content-type', 'content-length', 'if-none-match']),
      });
      return res.json({ url });
    }
    if (action === 'finish') {
      const stored = await client.send(new HeadObjectCommand(object));
      if (stored.ContentLength !== size || stored.ContentType !== contentType) {
        throw fail(409, 'The stored file did not match the upload.');
      }
      songQuery.set('id', `eq.${song.id}`);
      const updated = await supabase(`/rest/v1/songs?${songQuery}`, {
        method: 'PATCH', headers: { Prefer: 'return=representation' },
        body: JSON.stringify({ r2_audio_ready: true }),
      }, true);
      if (updated?.length !== 1) throw fail(409, 'The song was removed during upload.');
      return res.json({ ready: true });
    }

    songQuery.set('id', `eq.${song.id}`);
    const deleted = await supabase(`/rest/v1/songs?${songQuery}`, {
      method: 'DELETE', headers: { Prefer: 'return=representation' },
    });
    if (deleted?.length !== 1) throw fail(409, 'The song was not removed.');
    try {
      await client.send(new DeleteObjectCommand(object));
      return res.json({ removed: true, cleanupError: null });
    } catch {
      return res.json({ removed: true, cleanupError: 'The song was removed, but its R2 file needs cleanup.' });
    }
  } catch (error) {
    const status = error.status || 502;
    return res.status(status).json({ error: error.status ? error.message : 'Audio storage could not complete the request. Try again.' });
  }
}
