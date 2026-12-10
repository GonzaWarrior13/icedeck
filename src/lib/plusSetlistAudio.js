const archiveLimit = 512 * 1024 * 1024;

export async function readSetlistAudio(input, maxTrackBytes) {
  if (/\.mp3$/i.test(input.name)) {
    if (!input.size || input.size > maxTrackBytes) throw new Error('Choose an MP3 smaller than 50 MB.');
    return [{ name: input.name, file: input }];
  }
  if (!/\.zip$/i.test(input.name) || input.size > archiveLimit) {
    throw new Error('Choose a ZIP smaller than 512 MB, or a single MP3.');
  }

  const { unzipSync } = await import('fflate');
  let total = 0;
  const files = unzipSync(new Uint8Array(await input.arrayBuffer()), {
    filter({ name, originalSize }) {
      if (!/\.mp3$/i.test(name) || /(^|\/)__MACOSX\//i.test(name) || !originalSize) return false;
      if (originalSize > maxTrackBytes) return false;
      total += originalSize;
      if (total > archiveLimit) throw new Error('This ZIP expands past 512 MB. Upload it in smaller batches.');
      return true;
    },
  });
  const entries = Object.entries(files).map(([path, bytes]) => {
    const name = path.split(/[\\/]/).at(-1);
    return { name: path.replace(/^\.\//, ''), file: new File([bytes], name, { type: 'audio/mpeg' }) };
  });
  if (!entries.length) throw new Error('No usable MP3s found in this ZIP.');
  return entries;
}

function normalizeTitle(value) {
  return value.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '')
    .replace(/\((?:official (?:music )?video|official audio|lyrics?)\)|\[(?:official (?:music )?video|official audio|lyrics?)\]/gi, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export function findSetlistMatches(tracks, files) {
  const names = files.map(({ file }) => normalizeTitle(file.name.replace(/\.mp3$/i, '')));
  const matches = {};
  const used = new Map();
  for (const track of tracks) {
    const title = normalizeTitle(track.title);
    const artist = track.artist ? normalizeTitle(track.artist) : '';
    const candidates = names.flatMap((name, index) =>
      name === title || (artist && (name === artist + ' ' + title || name === title + ' ' + artist)) ? [index] : []);
    if (candidates.length !== 1) continue;
    const index = candidates[0];
    used.set(index, (used.get(index) ?? 0) + 1);
    matches[track.id] = index;
  }
  return Object.fromEntries(Object.entries(matches).filter(([, index]) => used.get(index) === 1));
}

export function readMp3Duration(file) {
  const source = URL.createObjectURL(file);
  return new Promise((resolve, reject) => {
    const audio = new Audio();
    const finish = (duration) => {
      clearTimeout(timeout);
      audio.onloadedmetadata = null;
      audio.onerror = null;
      audio.removeAttribute('src');
      audio.load();
      URL.revokeObjectURL(source);
      if (Number.isFinite(duration) && duration > 0) resolve(duration);
      else reject(new Error('Could not read the MP3.'));
    };
    const timeout = setTimeout(() => finish(0), 10000);
    audio.onloadedmetadata = () => finish(audio.duration);
    audio.onerror = () => finish(0);
    audio.preload = 'metadata';
    audio.src = source;
  });
}
