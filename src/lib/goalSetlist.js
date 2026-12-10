// Keep this conservative: “Goal” / “Goals” / “Goal Song(s)” only.
const GOAL_NAMES = /^(?:goals?|goal songs?)$/;
const normalize = name => String(name ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

export function resolveGoalSetlist(preference, playlists, ready) {
  if (preference === 'off') return { id: null, source: 'off', candidates: [] };
  if (!ready) return { id: null, source: 'pending', candidates: [] };
  if (preference && playlists.some(playlist => playlist.id === preference)) {
    return { id: preference, source: 'manual', candidates: [] };
  }
  const candidates = playlists.filter(playlist => playlist.id && GOAL_NAMES.test(normalize(playlist.name)));
  if (candidates.length === 1) return { id: candidates[0].id, source: 'automatic', candidates };
  return { id: null, source: candidates.length > 1 ? 'ambiguous' : 'missing', candidates };
}
