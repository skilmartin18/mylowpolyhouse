import assert from 'node:assert/strict';
import test from 'node:test';
import { createProjectApi, ProjectApiError } from '../../viewer/src/projects/project-api.js';
import { migrateProject } from '../../shared/project-document.js';

const document = () => migrateProject({ version: 1, walls: [], rooms: [], surfaces: [] });

test('project client API sends raw document, revision headers and memory-only token for private reads', async () => {
  const calls = [];
  const api = createProjectApi({
    baseUrl: '/host/',
    token: 'editor-only',
    fetchImpl: async (url, options) => {
      calls.push({ url, ...options });
      return Response.json({ document: document(), draftRevision: 1, publishedRevision: 0 });
    },
  });
  await api.create(document());
  await api.load('default');
  await api.save('default', document(), 4);
  await api.publish('default', { draftRevision: 5, publishedRevision: 2 });
  await api.discard('default', { draftRevision: 5, publishedRevision: 2 });
  assert.equal(calls[0].url, '/host/api/projects');
  assert.equal(JSON.parse(calls[0].body).schemaVersion, 2);
  assert.equal(calls[1].headers.Authorization, 'Bearer editor-only');
  assert.equal(calls[2].headers['If-Match'], '"4"');
  assert.equal(JSON.parse(calls[2].body).projectId, 'default');
  api.setToken('');
  await api.load('default', { published: true });
  assert.equal(calls.at(-1).headers.Authorization, undefined);
  assert.ok(calls.at(-1).url.endsWith('/published'));
});

test('project client surfaces structured conflict information and explicit network errors', async () => {
  const api = createProjectApi({ fetchImpl: async () => Response.json({
    error: { code: 'revision_conflict', message: 'Conflict', draftRevision: 7, publishedRevision: 4 },
  }, { status: 412 }) });
  await assert.rejects(api.save('default', document(), 1), error =>
    error instanceof ProjectApiError && error.status === 412 && error.details.draftRevision === 7);
  const offline = createProjectApi({ fetchImpl: async () => { throw new TypeError('Network unavailable'); } });
  await assert.rejects(offline.load('default'), /Could not reach project server/);
});

test('asset upload uses raw bytes and returns canonical manifest metadata, without unsafe custom headers', async () => {
  const requests = [];
  const id = `sha256-${'a'.repeat(64)}`;
  const api = createProjectApi({
    baseUrl: 'https://example.test/house',
    fetchImpl: async (url, options) => {
      requests.push({ url, options });
      return Response.json({ asset: { id, mediaType: 'image/png', size: 8 } });
    },
  });
  const bytes = new Uint8Array(8);
  const asset = await api.uploadAsset(bytes, { mediaType: 'image/png', name: 'floor plan.png' });
  assert.equal(asset.id, id);
  assert.equal(asset.name, 'floor plan.png');
  assert.equal(requests[0].options.body, bytes);
  assert.deepEqual(requests[0].options.headers, { 'Content-Type': 'image/png' });
  assert.equal(api.assetUrl(id), `https://example.test/house/api/assets/${id}`);
});

test('explicit draft and published readers retain the shared API contract', async () => {
  const requests = [];
  const api = createProjectApi({
    fetchImpl: async (url, options) => {
      requests.push({ url, options });
      return Response.json({ document: document(), draftRevision: 3, publishedRevision: 2 });
    },
  });
  assert.equal((await api.readDraft('default')).draftRevision, 3);
  assert.equal((await api.readPublished('default')).publishedRevision, 2);
  assert.equal(requests[0].url, '/api/projects/default/draft');
  assert.equal(requests[1].url, '/api/projects/default/published');
  assert.equal(api.save, api.saveDraft);
  assert.equal(api.putDraft, api.saveDraft);
  assert.equal(api.get, api.load);
  assert.equal(api.getDraft, api.readDraft);
  assert.equal(api.getPublished, api.readPublished);
});

test('JSON base64 uploads return asset descriptors through both supported call forms', async () => {
  const requests = [];
  const id = `sha256-${'b'.repeat(64)}`;
  const api = createProjectApi({
    fetchImpl: async (url, options) => {
      requests.push({ url, options });
      return Response.json({ asset: { id, mediaType: 'image/png', size: 8 } });
    },
  });
  const input = { data: 'iVBORw0KGgo=', mediaType: 'image/png', name: 'plan.png' };
  assert.equal((await api.uploadAsset(input)).id, id);
  assert.equal((await api.uploadAssetBase64(input.data, { mediaType: input.mediaType, name: input.name })).id, id);
  for (const { options } of requests) {
    assert.equal(options.headers['Content-Type'], 'application/json');
    assert.deepEqual(JSON.parse(options.body), input);
  }
});
