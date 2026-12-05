export const MAX_AUDIO_BYTES = 50 * 1024 * 1024;
export const audioTypes = { mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'video/mp4', wav: 'audio/wav', ogg: 'audio/ogg' };
const uuid = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
export const R2_AUDIO_PATH = new RegExp(`^(${uuid})/r2/(migrated/)?(${uuid})\\.(mp3|m4a|mp4|wav|ogg)$`);
