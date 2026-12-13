import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { createProjectRepository } from '../../server/project-repository.js';
import { migrateProject } from '../../shared/project-document.js';

const legacy = () => ({ version: 1, walls: [], rooms: [], surfaces: [] });
const document = (projectId = 'default', name = 'Test house') => migrateProject(legacy(), { projectId, name });
const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const assetId = bytes => `sha256-${digest(bytes)}`;
const rejectsWith = (promise, statusCode, code) => assert.rejects(promise,
  error => error.statusCode === statusCode && (!code || error.code === code));

async function fixture(t, options = {}) {
  const dataDir = resolve(`.project-repository-test-${randomUUID()}`);
  await mkdir(dataDir);
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  return { dataDir, repository: createProjectRepository({ dataDir, ...options }) };
}

test('absent legacy data does not silently initialize a default project', async t => {
  const { dataDir, repository } = await fixture(t);
  assert.deepEqual(await repository.list(), { projects: [] });
  await rejectsWith(repository.get('default'), 404, 'project_not_found');
  assert.deepEqual(await readdir(join(dataDir, 'projects')), []);
  const health = await repository.health();
  assert.equal(health.projectCount, 0);
  assert.equal(health.publishedRevision, 0);
});

test('legacy layout migrates once to atomic draft and published revision one under concurrent initialization', async t => {
  const { dataDir, repository } = await fixture(t);
  const layout = legacy();
  await writeFile(join(dataDir, 'layout.json'), JSON.stringify(layout));
  const second = createProjectRepository({ dataDir });
  const [draft, published, listed] = await Promise.all([
    repository.get('default'), second.get('default', { published: true }), repository.list(),
  ]);
  assert.deepEqual(draft, published);
  assert.equal(draft.document.schemaVersion, 2);
  assert.equal(draft.draftRevision, 1);
  assert.equal(draft.publishedRevision, 1);
  assert.equal(listed.projects.length, 1);
  assert.deepEqual(JSON.parse(await readFile(join(dataDir, 'layout.json'), 'utf8')), layout);
  await repository.saveDraft('default', { ...draft.document, name: 'Edited' }, 1);
  assert.equal((await createProjectRepository({ dataDir }).get('default')).document.name, 'Edited');
  assert.equal((await repository.health()).publishedRevision, 1);
});

test('malformed legacy storage is surfaced, not silently replaced', async t => {
  const { dataDir, repository } = await fixture(t);
  await writeFile(join(dataDir, 'layout.json'), '{');
  await assert.rejects(repository.list(), SyntaxError);
  assert.deepEqual(await readdir(join(dataDir, 'projects')), []);
  await writeFile(join(dataDir, 'layout.json'), JSON.stringify(legacy()));
  assert.equal((await repository.get('default')).publishedRevision, 1);
});

test('create, save, publish and discard keep private draft and published documents separate and durable', async t => {
  const { dataDir, repository } = await fixture(t);
  const created = await repository.create(document());
  assert.equal(created.draftRevision, 1);
  assert.equal(created.publishedRevision, 0);
  await rejectsWith(repository.get('default', { published: true }), 404, 'not_published');
  const saved = await repository.saveDraft('default', { ...created.document, name: 'First publication' }, 1);
  assert.equal(saved.draftRevision, 2);
  assert.equal(saved.publishedRevision, 0);
  const published = await repository.publish('default', { draftRevision: 2, publishedRevision: 0 });
  assert.equal(published.publishedRevision, 2);
  const edited = await repository.saveDraft('default', { ...published.document, name: 'Private draft' }, 2);
  assert.equal(edited.draftRevision, 3);
  assert.equal((await repository.get('default', { published: true })).document.name, 'First publication');
  const discarded = await repository.discard('default', { draftRevision: 3, publishedRevision: 2 });
  assert.equal(discarded.document.name, 'First publication');
  assert.equal(discarded.draftRevision, 4);
  assert.equal(discarded.publishedRevision, 2);
  const restarted = createProjectRepository({ dataDir });
  assert.deepEqual(await restarted.get('default'), discarded);
  assert.equal((await restarted.get('default', { published: true })).document.name, 'First publication');
  const { projects } = await repository.list();
  assert.deepEqual(Object.keys(projects[0]).sort(), ['draftRevision', 'name', 'projectId', 'publishedRevision', 'updatedAt']);
  assert.equal((await repository.health()).projectCount, 1);
});

test('discarding before first publication resets the draft to empty without publishing and retains recovery', async t => {
  const { dataDir, repository } = await fixture(t);
  const original = migrateProject({
    version: 1, walls: [], rooms: [{ id: 'room-1', name: 'Unpublished room', at: [0, 0] }], surfaces: [],
  }, { projectId: 'new-house', name: 'New house' });
  await repository.create(original);
  const discarded = await repository.discard('new-house', { draftRevision: 1, publishedRevision: 0 });
  assert.equal(discarded.document.name, 'New house');
  assert.equal(discarded.document.projectId, 'new-house');
  assert.equal(discarded.document.layout.scratch, true);
  assert.deepEqual(discarded.document.layout.rooms, []);
  assert.deepEqual(discarded.document.bindings, []);
  assert.deepEqual(discarded.document.assets, []);
  assert.equal(discarded.publishedRevision, 0);
  assert.equal(discarded.draftRevision, 2);
  await rejectsWith(repository.get('new-house', { published: true }), 404, 'not_published');
  const restarted = createProjectRepository({ dataDir });
  assert.deepEqual(await restarted.get('new-house'), discarded);
  const record = JSON.parse(await readFile(join(dataDir, 'projects', 'new-house.json'), 'utf8'));
  assert.deepEqual(record.history[0].document, original);
  assert.equal(record.history[0].action, 'discard');
});

test('repository validates strict v2 documents, matching route IDs and path boundaries', async t => {
  const { repository } = await fixture(t);
  await rejectsWith(repository.create(legacy()), 400, 'invalid_document');
  await repository.create(document());
  await rejectsWith(repository.create(document()), 409, 'project_exists');
  await rejectsWith(repository.saveDraft('default', document('other'), 1), 400, 'project_id_mismatch');
  await rejectsWith(repository.create({ ...document(), unexpected: true }), 400, 'invalid_document');
  for (const id of ['../../viewer/layout', '/absolute', 'a/b', '.', '..', '', 'x'.repeat(97), 'a%2fb', null, 123]) {
    await rejectsWith(repository.get(id), 400);
    await rejectsWith(repository.saveDraft(id, document(), 1), 400);
    await rejectsWith(repository.publish(id), 400);
    await rejectsWith(repository.discard(id), 400);
    await rejectsWith(repository.revisions(id), 400);
    await rejectsWith(repository.getAsset(id), 400);
  }
  await rejectsWith(repository.getAsset('A'.repeat(64)), 400, 'invalid_asset');
  await rejectsWith(repository.getAsset('a'.repeat(64)), 400, 'invalid_asset');
  const longest = { ...document(), projectId: 'x'.repeat(96) };
  await repository.create(longest);
  assert.equal((await repository.get(longest.projectId)).document.projectId, longest.projectId);
});

test('missing preconditions use 428 and stale preconditions use 412 with current revisions', async t => {
  const { repository } = await fixture(t);
  const created = await repository.create(document());
  for (const operation of [
    () => repository.saveDraft('default', created.document),
    () => repository.publish('default', { draftRevision: 1 }),
    () => repository.publish('default', { publishedRevision: 0 }),
    () => repository.discard('default', {}),
  ]) {
    await assert.rejects(operation(), error => error.statusCode === 428 &&
      error.details.draftRevision === 1 && error.details.publishedRevision === 0);
  }
  await repository.saveDraft('default', { ...created.document, name: 'New draft' }, 1);
  for (const operation of [
    () => repository.saveDraft('default', created.document, 1),
    () => repository.publish('default', { draftRevision: 1, publishedRevision: 0 }),
    () => repository.publish('default', { draftRevision: 2, publishedRevision: 1 }),
    () => repository.discard('default', { draftRevision: 1, publishedRevision: 0 }),
  ]) {
    await assert.rejects(operation(), error => error.statusCode === 412 &&
      error.code === 'revision_conflict' && error.details.draftRevision === 2 && error.details.publishedRevision === 0);
  }
});

test('concurrent stale saves across repository instances have exactly one winner', async t => {
  const { dataDir, repository } = await fixture(t);
  const created = await repository.create(document());
  const second = createProjectRepository({ dataDir });
  const results = await Promise.allSettled([
    repository.saveDraft('default', { ...created.document, name: 'Writer A' }, 1),
    second.saveDraft('default', { ...created.document, name: 'Writer B' }, 1),
  ]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  const failed = results.find(result => result.status === 'rejected');
  assert.equal(failed.reason.statusCode, 412);
  assert.equal(failed.reason.details.draftRevision, 2);
  assert.equal((await repository.get('default')).draftRevision, 2);
});

test('concurrent publish and save cannot silently overwrite one another', async t => {
  const { repository } = await fixture(t);
  const created = await repository.create(document());
  const saved = await repository.saveDraft('default', { ...created.document, name: 'Saved first' }, 1);
  const results = await Promise.allSettled([
    repository.saveDraft('default', { ...saved.document, name: 'Next draft' }, 2),
    repository.publish('default', { draftRevision: 2, publishedRevision: 0 }),
  ]);
  assert.equal(results[0].status, 'fulfilled');
  assert.equal(results[1].reason.statusCode, 412);
  await rejectsWith(repository.get('default', { published: true }), 404);
});

test('history and project counts are bounded even during concurrent creates', async t => {
  const { dataDir, repository } = await fixture(t, { maxRevisions: 2, maxProjects: 2 });
  let state = await repository.create(document());
  for (let i = 0; i < 4; i++) state = await repository.saveDraft('default', { ...state.document, name: `Edit ${i}` }, state.draftRevision);
  const { revisions } = await repository.revisions('default');
  assert.equal(revisions.length, 2);
  assert.deepEqual(revisions.map(info => info.revision), [4, 3]);
  assert.ok(revisions.every(info => !Object.hasOwn(info, 'document')));
  const persisted = JSON.parse(await readFile(join(dataDir, 'projects/default.json'), 'utf8'));
  assert.equal(persisted.history.length, 2);
  assert.equal(persisted.history[0].document.name, 'Edit 2');
  const results = await Promise.allSettled([
    repository.create(document('second')), repository.create(document('third')),
  ]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(results.find(result => result.status === 'rejected').reason.code, 'project_limit');
  assert.equal((await repository.list()).projects.length, 2);
});

test('injected failures leave previous draft/publication manifest intact and queues recover', async t => {
  let fail = false;
  const { dataDir, repository } = await fixture(t, {
    writeJson: async (path, value, atomicJson) => {
      if (fail) throw Object.assign(new Error('Injected disk failure'), { code: 'EIO' });
      await atomicJson(path, value);
    },
  });
  let state = await repository.create(document());
  state = await repository.publish('default', { draftRevision: 1, publishedRevision: 0 });
  state = await repository.saveDraft('default', { ...state.document, name: 'Not published yet' }, 1);
  const before = await readFile(join(dataDir, 'projects/default.json'), 'utf8');
  fail = true;
  await assert.rejects(repository.publish('default', { draftRevision: 2, publishedRevision: 1 }), /Injected disk failure/);
  assert.equal(await readFile(join(dataDir, 'projects/default.json'), 'utf8'), before);
  assert.equal((await repository.get('default', { published: true })).document.name, 'Test house');
  await assert.rejects(repository.saveDraft('default', { ...state.document, name: 'Failed save' }, 2), /Injected disk failure/);
  await assert.rejects(repository.discard('default', { draftRevision: 2, publishedRevision: 1 }), /Injected disk failure/);
  assert.equal(await readFile(join(dataDir, 'projects/default.json'), 'utf8'), before);
  assert.ok((await readdir(join(dataDir, 'projects'))).every(file => !file.endsWith('.tmp')));
  fail = false;
  await repository.publish('default', { draftRevision: 2, publishedRevision: 1 });
  const restarted = createProjectRepository({ dataDir });
  assert.equal((await restarted.get('default', { published: true })).document.name, 'Not published yet');
});

test('concurrent readers only observe complete old or new published envelopes', async t => {
  const { repository } = await fixture(t);
  let state = await repository.create(document());
  await repository.publish('default', { draftRevision: 1, publishedRevision: 0 });
  state = await repository.saveDraft('default', { ...state.document, name: 'New publication' }, 1);
  const reads = await Promise.all([
    repository.get('default', { published: true }),
    repository.publish('default', { draftRevision: 2, publishedRevision: 1 }),
    repository.get('default', { published: true }),
  ]);
  assert.equal(reads[0].document.name, 'Test house');
  assert.equal(reads[0].publishedRevision, 1);
  assert.equal(reads[2].document.name, 'New publication');
  assert.equal(reads[2].publishedRevision, 2);
});

test('assets use immutable prefixed SHA256 identities, durable metadata and verified magic', async t => {
  const { dataDir, repository } = await fixture(t);
  const asset = await repository.putAsset(png, { contentType: 'image/png', name: 'Floor plan.png' });
  assert.deepEqual(asset, {
    id: assetId(png), sha256: digest(png), size: png.length, contentType: 'image/png',
    name: 'Floor plan.png', url: `/api/assets/${assetId(png)}`,
  });
  const duplicate = await repository.putAsset(png, { contentType: 'image/png', name: 'Other name.png' });
  assert.deepEqual(duplicate, asset);
  const restarted = createProjectRepository({ dataDir });
  assert.deepEqual(await restarted.getAsset(asset.id), { bytes: png, contentType: 'image/png' });
  await rejectsWith(repository.putAsset(png, { contentType: 'image/jpeg' }), 415, 'asset_type_mismatch');
  await rejectsWith(repository.putAsset(Buffer.from('not an image'), { contentType: 'image/png' }), 415);
  await rejectsWith(repository.putAsset(Buffer.alloc(0), { contentType: 'image/png' }), 413);
  await rejectsWith(repository.putAsset('string', { contentType: 'image/png' }), 400);
  await rejectsWith(repository.getAsset(`sha256-${'a'.repeat(64)}`), 404, 'asset_not_found');
});

test('GLB, JPEG and WebP headers are supported while size limits and invalid headers are rejected', async t => {
  const { repository } = await fixture(t, { maxAssetBytes: 16 });
  const glb = Buffer.alloc(12);
  glb.write('glTF'); glb.writeUInt32LE(2, 4); glb.writeUInt32LE(12, 8);
  const webp = Buffer.alloc(12);
  webp.write('RIFF'); webp.writeUInt32LE(4, 4); webp.write('WEBP', 8);
  for (const [bytes, contentType] of [[glb, 'model/gltf-binary'], [Buffer.from([255, 216, 255]), 'image/jpeg'], [webp, 'image/webp']]) {
    const asset = await repository.putAsset(bytes, { contentType });
    assert.equal((await repository.getAsset(asset.id)).contentType, contentType);
  }
  await rejectsWith(repository.putAsset(Buffer.alloc(17), { contentType: 'image/png' }), 413);
  glb.writeUInt32LE(99, 8);
  await rejectsWith(repository.putAsset(glb, { contentType: 'model/gltf-binary' }), 415);
});

test('failed asset metadata writes never expose incoherent assets and uploads can be retried', async t => {
  let fail = true;
  const { dataDir, repository } = await fixture(t, {
    writeJson: async (path, value, atomicJson) => {
      if (fail && path.includes('/assets/')) throw new Error('Metadata failure');
      return atomicJson(path, value);
    },
  });
  await assert.rejects(repository.putAsset(png, { contentType: 'image/png' }), /Metadata failure/);
  await rejectsWith(repository.getAsset(assetId(png)), 404);
  assert.deepEqual(await readdir(join(dataDir, 'assets')), []);
  fail = false;
  const asset = await repository.putAsset(png, { contentType: 'image/png' });
  assert.deepEqual((await repository.getAsset(asset.id)).bytes, png);
});

function documentWithAsset(asset) {
  return {
    ...document(),
    assets: [{ id: asset.id, sha256: asset.sha256, mediaType: asset.contentType, size: asset.size }],
    layout: { ...legacy(), underlay: { assetId: asset.id } },
  };
}

test('publishing verifies all declared assets and layout references, including unused assets', async t => {
  const { repository } = await fixture(t);
  const asset = await repository.putAsset(png, { contentType: 'image/png' });
  const doc = documentWithAsset(asset);
  await repository.create(doc);
  await repository.publish('default', { draftRevision: 1, publishedRevision: 0 });
  const missing = { ...asset, id: `sha256-${'b'.repeat(64)}`, sha256: 'b'.repeat(64) };
  const next = await repository.saveDraft('default', {
    ...doc, assets: [...doc.assets, documentWithAsset(missing).assets[0]],
  }, 1);
  await rejectsWith(repository.publish('default', { draftRevision: next.draftRevision, publishedRevision: 1 }), 422, 'missing_asset');
  assert.equal((await repository.get('default', { published: true })).publishedRevision, 1);
});

test('missing, corrupt and mismatched hosted asset bytes prevent publication without changing revisions', async t => {
  const { dataDir, repository } = await fixture(t);
  const asset = await repository.putAsset(png, { contentType: 'image/png' });
  await repository.create(documentWithAsset(asset));
  const path = join(dataDir, 'assets', asset.id);
  await writeFile(path, 'corrupted');
  await rejectsWith(repository.getAsset(asset.id), 422, 'corrupt_asset');
  await rejectsWith(repository.publish('default', { draftRevision: 1, publishedRevision: 0 }), 422, 'corrupt_asset');
  await rm(path);
  await rejectsWith(repository.publish('default', { draftRevision: 1, publishedRevision: 0 }), 422, 'corrupt_asset');
  await writeFile(path, png);
  const doc = documentWithAsset(asset);
  doc.assets[0].size++;
  await repository.saveDraft('default', doc, 1);
  await rejectsWith(repository.publish('default', { draftRevision: 2, publishedRevision: 0 }), 422, 'asset_mismatch');
  assert.equal((await repository.get('default')).publishedRevision, 0);
});

test('unhosted underlays and local custom model references cannot silently publish', async t => {
  const { repository } = await fixture(t);
  const cases = [
    { ...legacy(), underlay: { assetId: 'c'.repeat(64) } },
    { ...legacy(), models: [{ id: 'm', kind: 'custom-chair', x: 0, z: 0 }] },
    { ...legacy(), models: [{ id: 'm', kind: 'custom', x: 0, z: 0, customAssetId: 'local-chair' }] },
    { ...legacy(), models: [{ id: 'm', kind: 'chair', x: 0, z: 0, assetId: 'd'.repeat(64) }] },
  ];
  await repository.create(document());
  let revision = 1;
  for (const layout of cases) {
    const next = await repository.saveDraft('default', { ...document(), layout }, revision);
    revision = next.draftRevision;
    await rejectsWith(repository.publish('default', { draftRevision: revision, publishedRevision: 0 }), 422);
  }
});

test('caller mutation cannot change persisted draft or asset bytes', async t => {
  const { repository } = await fixture(t);
  const input = document();
  const pending = repository.create(input);
  input.name = 'Changed input';
  const state = await pending;
  state.document.name = 'Changed output';
  assert.equal((await repository.get('default')).document.name, 'Test house');
  const bytes = Buffer.from(png);
  const upload = repository.putAsset(bytes, { contentType: 'image/png' });
  bytes.fill(0);
  const asset = await upload;
  assert.deepEqual((await repository.getAsset(asset.id)).bytes, png);
});

test('null manifests fail closed instead of being mistaken for absent files', async t => {
  const { dataDir, repository } = await fixture(t);
  await repository.create(document());
  const path = join(dataDir, 'projects/default.json');
  await writeFile(path, 'null');
  await assert.rejects(repository.create(document()), /Invalid stored JSON/);
  await assert.rejects(repository.get('default'), /Invalid stored JSON/);
  assert.equal(await readFile(path, 'utf8'), 'null');
});

test('publish and discard reject malformed revision precondition bodies explicitly', async t => {
  const { repository } = await fixture(t);
  await repository.create(document());
  for (const body of [null, [], 123, 'bad']) {
    await rejectsWith(repository.publish('default', body), 400, 'invalid_revision');
    await rejectsWith(repository.discard('default', body), 400, 'invalid_revision');
  }
});

test('byte-only legacy assets remain readable and publishable without sidecar metadata', async t => {
  const { dataDir, repository } = await fixture(t);
  await repository.list();
  const id = assetId(png);
  await writeFile(join(dataDir, 'assets', id), png);
  assert.deepEqual(await repository.getAsset(id), { bytes: png, contentType: 'image/png' });
  const asset = { id, sha256: digest(png), contentType: 'image/png', size: png.length };
  await repository.create(documentWithAsset(asset));
  assert.equal((await repository.publish('default', { draftRevision: 1, publishedRevision: 0 })).publishedRevision, 1);
});
