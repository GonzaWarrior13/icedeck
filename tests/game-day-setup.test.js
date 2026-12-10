import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveGoalSetlist } from '../src/lib/goalSetlist.js';
import { audioDuration, optionalAudioAnalysis } from '../src/lib/audioUploadMetadata.js';

test('names are matched conservatively, without replacing a manual choice', () => {
  const goal = { id: 'g', name: ' Goal  Songs ' };
  const warmup = { id: 'w', name: 'Warmup' };
  const second = { id: 'g2', name: 'GOALS' };
  assert.equal(resolveGoalSetlist(null, [goal], true).id, 'g');
  assert.equal(resolveGoalSetlist('w', [goal, warmup, second], true).source, 'manual');
  assert.equal(resolveGoalSetlist('w', [goal], true).id, 'g');
  assert.equal(resolveGoalSetlist(null, [goal, second], true).source, 'ambiguous');
  assert.equal(resolveGoalSetlist(null, [{ id: 'x', name: 'Goal horn sounds' }], true).source, 'missing');
  assert.equal(resolveGoalSetlist(null, [goal], false).source, 'pending');
  assert.equal(resolveGoalSetlist('off', [goal], true).id, null);
});

test('a stalled audio element is released and does not block upload preparation', async () => {
  class FakeAudio extends EventTarget {
    removeAttribute() {}
    load() { this.cleaned = true; }
  }
  const stalled = new FakeAudio();
  assert.equal(await audioDuration('blob:stalled', 5, () => stalled), 0);
  assert.equal(stalled.cleaned, true);
  const good = new FakeAudio();
  good.duration = 15;
  const reading = audioDuration('blob:good', 1000, () => good);
  good.dispatchEvent(new Event('loadedmetadata'));
  assert.equal(await reading, 15);
});

test('loudness analysis is optional on timeout or failure', async () => {
  assert.equal(await optionalAudioAnalysis(() => new Promise(() => {}), 5), null);
  assert.equal(await optionalAudioAnalysis(() => { throw new Error('failed'); }), null);
  assert.equal(await optionalAudioAnalysis(() => -18), -18);
});
