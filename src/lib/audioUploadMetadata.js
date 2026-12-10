// A browser decoder can stall on damaged files or unsupported codecs.
export function audioDuration(url, timeoutMs = 5000, createAudio = () => new Audio()) {
  return new Promise(resolve => {
    let audio;
    let settled = false;
    let timeout;
    const done = duration => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (audio) {
        audio.removeEventListener('loadedmetadata', onLoaded);
        audio.removeEventListener('error', onError);
        try { audio.removeAttribute('src'); audio.load(); } catch { /* cleanup only */ }
      }
      resolve(duration);
    };
    const onLoaded = () => done(Number.isFinite(audio.duration) ? audio.duration : 0);
    const onError = () => done(0);
    try {
      audio = createAudio();
      audio.preload = 'metadata';
      audio.addEventListener('loadedmetadata', onLoaded);
      audio.addEventListener('error', onError);
      timeout = setTimeout(onError, timeoutMs);
      audio.src = url;
    } catch {
      done(0);
    }
  });
}

export async function optionalAudioAnalysis(analyze, timeoutMs = 8000) {
  let timeout;
  try {
    return await Promise.race([
      Promise.resolve().then(analyze),
      new Promise(resolve => { timeout = setTimeout(() => resolve(null), timeoutMs); }),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}
