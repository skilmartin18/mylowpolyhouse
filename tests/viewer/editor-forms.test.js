import assert from 'node:assert/strict';
import test from 'node:test';
import { parseLotPolygon } from '../../viewer/src/editor/editor-forms.js';
import { fetchHaConfig } from '../../viewer/src/lib/api-client.js';

test('optional parcel coordinates parse exactly without silently omitting invalid input', () => {
  assert.equal(parseLotPolygon('  '), null);
  assert.deepEqual(parseLotPolygon('-10, -18\n10 -18\n12,18\n-10,18'), [[-10, -18], [10, -18], [12, 18], [-10, 18]]);
  for (const text of ['0,0\n1,1', '0,0\nwrong\n1,1', '0,0\n1,2,3\n4,5', '0,0\n1,Infinity\n4,5']) {
    assert.throws(() => parseLotPolygon(text), /Parcel line|at least three/);
  }
});

test('unreadable Home Assistant configuration is not presented as an unconfigured connection', async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async () => new Response('', { status: 503 });
  await assert.rejects(fetchHaConfig(), /HTTP 503/);
  globalThis.fetch = async () => { throw new Error('Network unavailable'); };
  await assert.rejects(fetchHaConfig(), /Network unavailable/);
  globalThis.fetch = async () => Response.json({ configured: false, url: '' });
  assert.deepEqual(await fetchHaConfig(), { configured: false, url: '' });
});
