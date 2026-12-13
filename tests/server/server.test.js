import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm, writeFile, readFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAppServer } from '../../server/index.js';
import { createProjectRepository } from '../../server/project-repository.js';
import { createDefaultLayout } from '../../viewer/src/editor/editor-state.js';
import { migrateProject } from '../../shared/project-document.js';
import { createProjectApi } from '../../viewer/src/projects/project-api.js';

async function startTempServer(options = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'house-model-test-'));
  if (options.legacy) await writeFile(join(dataDir, 'layout.json'), JSON.stringify(options.legacy));
  const server = createAppServer({ dataDir, editorToken: 'test-editor', ...options });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const api = createProjectApi({ baseUrl, token: 'test-editor' });
  return {
    baseUrl, dataDir, api,
    async close() {
      await new Promise(resolve => server.close(resolve));
      await rm(dataDir, { recursive: true, force: true });
    },
  };
}
const project = id => migrateProject({ version: 1, walls: [], rooms: [], surfaces: [] }, { projectId: id });
const revisions = envelope => ({ draftRevision: envelope.draftRevision, publishedRevision: envelope.publishedRevision });

test('static viewer compresses text, caches hashed assets and revalidates HTML', async () => {
  const distDir = await mkdtemp(join(tmpdir(), 'house-static-test-'));
  const script = 'console.log("little house");\n'.repeat(1000);
  await mkdir(join(distDir, 'assets'));
  await writeFile(join(distDir, 'assets', 'index-abcdefgh.js'), script);
  await writeFile(join(distDir, 'index.html'), '<html>house</html>');
  const srv = await startTempServer({ distDir });
  try {
    const response = await fetch(`${srv.baseUrl}/assets/index-abcdefgh.js`, { headers: { 'Accept-Encoding': 'gzip' } });
    assert.equal(response.headers.get('content-encoding'), 'gzip');
    assert.equal(response.headers.get('vary'), 'Accept-Encoding');
    assert.match(response.headers.get('cache-control'), /immutable/);
    assert.ok(Number(response.headers.get('content-length')) < script.length / 4);
    assert.equal(await response.text(), script);
    for (const encoding of ['identity', 'gzip;q=0']) {
      const plain = await fetch(`${srv.baseUrl}/assets/index-abcdefgh.js`, { headers: { 'Accept-Encoding': encoding } });
      assert.equal(plain.headers.get('content-encoding'), null);
      assert.equal(await plain.text(), script);
    }
    const html = await fetch(srv.baseUrl);
    assert.equal(html.headers.get('cache-control'), 'no-cache');
    assert.equal(await html.text(), '<html>house</html>');
    const health = await fetch(`${srv.baseUrl}/api/health`);
    assert.equal(health.headers.get('cache-control'), 'no-store');
  } finally {
    await srv.close();
    await rm(distDir, { recursive: true, force: true });
  }
});

test('health publishes only configured exact bridge parent origins and rejects unsafe configuration', async () => {
  const srv = await startTempServer({ allowedParentOrigins: ['https://ha.example', 'https://ha.example', 'http://home.local:8123'] });
  try {
    const health = await fetch(`${srv.baseUrl}/api/health`).then(response => response.json());
    assert.deepEqual(health.allowedParentOrigins, ['https://ha.example', 'http://home.local:8123']);
  } finally { await srv.close(); }
  for (const origin of ['*', 'https://ha.example/path', 'https://ha.example/', 'https://user:pass@ha.example', 'file:///tmp/ha']) {
    assert.throws(() => createAppServer({ allowedParentOrigins: [origin] }));
  }
  const closed = await startTempServer({ allowedParentOrigins: [] });
  try {
    assert.deepEqual((await closed.api.health()).allowedParentOrigins, []);
  } finally { await closed.close(); }
});

test('drafts stay unpublished and legacy GET stays published until explicit publication', async () => {
  const srv = await startTempServer();
  try {
    assert.equal((await fetch(`${srv.baseUrl}/api/layout`)).status, 204);
    let envelope = await srv.api.create(project('default'));
    assert.equal(envelope.draftRevision, 1);
    assert.equal(envelope.publishedRevision, 0);
    assert.equal((await srv.api.list()).projects[0].projectId, 'default');
    assert.equal((await fetch(`${srv.baseUrl}/api/projects/default/published`)).status, 404);
    envelope = await srv.api.publish('default', revisions(envelope));
    const changed = structuredClone(envelope.document);
    changed.name = 'Unpublished';
    changed.layout.underlay = { width: 18, rotation: 0.3 };
    const saved = await srv.api.save('default', changed, envelope.draftRevision);
    assert.equal(saved.draftRevision, 2);
    assert.equal(saved.publishedRevision, 1);
    assert.equal((await srv.api.load('default', { published: true })).document.name, 'My house');
    assert.deepEqual(await (await fetch(`${srv.baseUrl}/api/layout`)).json(), envelope.document.layout);
    const discarded = await srv.api.discard('default', revisions(saved));
    assert.equal(discarded.draftRevision, 3);
    assert.equal(discarded.document.name, 'My house');
    assert.ok((await srv.api.revisions('default')).revisions.some(entry => entry.action === 'discard'));
    const legacyPut = await fetch(`${srv.baseUrl}/api/layout`, {
      method: 'PUT', headers: { Authorization: 'Bearer test-editor' }, body: '{}',
    });
    assert.equal(legacyPut.status, 410);
    assert.equal((await (await fetch(`${srv.baseUrl}/api/health`)).json()).publishedRevision, 1);
  } finally { await srv.close(); }
});

test('migration copies layout into draft and published once; restart never promotes draft', async () => {
  const layout = createDefaultLayout();
  const srv = await startTempServer({ legacy: layout });
  try {
    const baseline = await srv.api.load('default');
    assert.equal(baseline.draftRevision, 1);
    assert.equal(baseline.publishedRevision, 1);
    assert.equal(baseline.document.layout.walls.length, layout.walls.length);
    baseline.document.name = 'Draft';
    await srv.api.save('default', baseline.document, 1);
    const restarted = createProjectRepository({ dataDir: srv.dataDir });
    assert.equal((await restarted.load('default')).document.name, 'Draft');
    assert.equal((await restarted.load('default', { published: true })).document.name, 'My house');
    assert.deepEqual(JSON.parse(await readFile(join(srv.dataDir, 'layout.json'), 'utf8')), layout);
  } finally { await srv.close(); }
});

test('anyone can edit, upload, publish and discard without an editor token; HA access stays separate', async () => {
  for (const editorToken of ['', 'old-editor-token']) {
    const srv = await startTempServer({ editorToken, haProxyToken: 'device-access-only', allowInsecureDevelopment: false });
    const api = createProjectApi({ baseUrl: srv.baseUrl });
    try {
      let state = await api.create(project('default'));
      assert.equal((await api.list()).projects.length, 1);
      state = await api.save('default', { ...state.document, name: 'Anyone can edit' }, state.draftRevision);
      assert.equal((await api.load('default')).document.name, 'Anyone can edit');
      assert.ok((await api.revisions('default')).revisions.length);
      const asset = await api.uploadAsset({ data: 'iVBORw0KGgo=', mediaType: 'image/png', name: 'plan.png' });
      assert.equal((await api.getAsset(asset.id)).byteLength, 8);
      state = await api.publish('default', revisions(state));
      assert.equal((await api.load('default', { published: true })).document.name, 'Anyone can edit');
      state = await api.save('default', { ...state.document, name: 'Unpublished' }, state.draftRevision);
      assert.equal((await api.discard('default', revisions(state))).document.name, 'Anyone can edit');
      assert.equal((await fetch(`${srv.baseUrl}/api/location`, {
        method: 'PUT', body: JSON.stringify({ lat: -35, lon: 138.6 }),
      })).status, 200);
      assert.equal((await fetch(`${srv.baseUrl}/api/layout`, { method: 'PUT', body: '{}' })).status, 410);
      for (const path of ['/api/ha/config', '/api/ha/service']) {
        const response = await fetch(`${srv.baseUrl}${path}`, { method: path.endsWith('config') ? 'PUT' : 'POST', body: '{}' });
        assert.equal(response.status, 401);
        if (path.endsWith('config')) {
          const error = await response.json();
          assert.equal(error.code, 'HA_PROXY_UNAUTHORIZED');
          assert.match(error.error, /before contacting Home Assistant/);
          assert.match(error.error, /separate from your Home Assistant access token/);
        }
      }
      assert.equal((await fetch(`${srv.baseUrl}/api/ha/status`)).status, 401);
    } finally { await srv.close(); }
  }
});

test('HA proxy development opt-in remains restricted to loopback and matching origins', async () => {
  const dev = await startTempServer({ editorToken: '', allowInsecureDevelopment: true });
  try {
    assert.equal((await fetch(`${dev.baseUrl}/api/ha/status`)).status, 200);
    const hostileOrigin = await fetch(`${dev.baseUrl}/api/ha/status`, { headers: { Origin: 'https://untrusted.example' } });
    assert.equal(hostileOrigin.status, 401);
    const configRequest = {
      method: 'PUT',
      headers: { Origin: dev.baseUrl, 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'http://homeassistant.local:8123' }),
    };
    const localConfig = await fetch(`${dev.baseUrl}/api/ha/config`, configRequest);
    assert.equal(localConfig.status, 400);
    assert.match((await localConfig.json()).error, /Both Home Assistant URL and Long-Lived Access Token are required/);
    const hostileConfig = await fetch(`${dev.baseUrl}/api/ha/config`, {
      ...configRequest, headers: { ...configRequest.headers, Origin: 'https://untrusted.example' },
    });
    assert.equal(hostileConfig.status, 401);
    assert.equal((await hostileConfig.json()).code, 'HA_PROXY_UNAUTHORIZED');
    await assert.rejects(readFile(join(dev.dataDir, 'ha-config.json')), { code: 'ENOENT' });
  }
  finally { await dev.close(); }
});

test('revision preconditions serialize competing saves and stale publication/discard', async () => {
  const srv = await startTempServer();
  try {
    const baseline = await srv.api.create(project('race'));
    const outcomes = await Promise.allSettled([
      srv.api.save('race', { ...baseline.document, name: 'A' }, 1),
      srv.api.save('race', { ...baseline.document, name: 'B' }, 1),
    ]);
    assert.equal(outcomes.filter(result => result.status === 'fulfilled').length, 1);
    const conflict = outcomes.find(result => result.status === 'rejected').reason;
    assert.equal(conflict.status, 412);
    assert.equal(conflict.details.draftRevision, 2);
    await assert.rejects(srv.api.publish('race', revisions(baseline)), error => error.status === 412);
    await assert.rejects(srv.api.discard('race', revisions(baseline)), error => error.status === 412);
    const missing = await fetch(`${srv.baseUrl}/api/projects/race/draft`, {
      method: 'PUT', headers: { Authorization: 'Bearer test-editor', 'Content-Type': 'application/json' },
      body: JSON.stringify(baseline.document),
    });
    assert.equal(missing.status, 428);
    const loaded = await srv.api.load('race');
    assert.equal(loaded.draftRevision, 2);
    const response = await fetch(`${srv.baseUrl}/api/projects/race/draft`, { headers: { Authorization: 'Bearer test-editor' } });
    assert.equal(response.headers.get('etag'), '"2"');
    assert.ok(response.headers.get('access-control-allow-headers').includes('If-Match'));
  } finally { await srv.close(); }
});

test('immutable SHA256 assets validate type, bytes and publication completeness', async () => {
  const srv = await startTempServer();
  try {
    const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0]);
    const asset = await srv.api.uploadAsset(bytes, { mediaType: 'image/png', name: 'plan.png' });
    const assetId = asset.id;
    assert.match(asset.id, /^sha256-[a-f0-9]{64}$/);
    assert.equal(asset.size, bytes.length);
    assert.equal((await srv.api.uploadAsset(bytes, { mediaType: 'image/png' })).id, asset.id);
    assert.deepEqual(Buffer.from(await srv.api.getAsset(asset.id)), bytes);
    await assert.rejects(srv.api.uploadAsset(bytes, { mediaType: 'image/jpeg' }), error => error.status === 415);
    const jsonUpload = await fetch(`${srv.baseUrl}/api/assets`, {
      method: 'POST', headers: { Authorization: 'Bearer test-editor', 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: bytes.toString('base64'), mediaType: 'image/png' }),
    });
    assert.equal(jsonUpload.status, 201);
    const document = project('assets');
    document.assets.push(asset);
    const created = await srv.api.create(document);
    await srv.api.publish('assets', revisions(created));
    document.assets[0].id = `sha256-${'0'.repeat(64)}`;
    document.assets[0].sha256 = '0'.repeat(64);
    document.assets[0].url = `/api/assets/${document.assets[0].id}`;
    const saved = await srv.api.save('assets', document, 1);
    await assert.rejects(srv.api.publish('assets', revisions(saved)), error => error.status === 422);
    assert.equal((await srv.api.load('assets', { published: true })).document.assets[0].id, assetId);
    await writeFile(join(srv.dataDir, 'assets', assetId), Buffer.from('corrupt'));
    await assert.rejects(srv.api.getAsset(assetId), error => error.status === 422);
  } finally { await srv.close(); }
});

test('storage failures and interrupted temporary writes preserve durable publication; corrupt originals are not replaced', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'house-model-repository-'));
  try {
    const repo = createProjectRepository({ dataDir, revisionLimit: 2 });
    let envelope = await repo.create(project('crash'));
    envelope = await repo.publish('crash', revisions(envelope));
    for (let i = 0; i < 4; i++) envelope = await repo.save('crash', { ...envelope.document, name: `Edit ${i}` }, envelope.draftRevision);
    assert.equal((await repo.revisions('crash')).revisions.length, 2);
    await writeFile(join(dataDir, 'projects', 'crash.json.interrupted.tmp'), '{"draft":');
    await mkdir(join(dataDir, 'projects', 'blocked.json'));
    await assert.rejects(repo.create(project('blocked')));
    const restarted = createProjectRepository({ dataDir });
    assert.equal((await restarted.load('crash', { published: true })).document.name, 'My house');
    assert.equal((await restarted.load('crash')).document.name, 'Edit 3');
    await writeFile(join(dataDir, 'projects', 'default.json'), '{"invalid":');
    await writeFile(join(dataDir, 'layout.json'), JSON.stringify(project('old').layout));
    await assert.rejects(createProjectRepository({ dataDir }).load('default'), SyntaxError);
    assert.equal(await readFile(join(dataDir, 'projects', 'default.json'), 'utf8'), '{"invalid":');
  } finally { await rm(dataDir, { recursive: true, force: true }); }
});

test('location and HA card remain compatible under authorized writes', async () => {
  const srv = await startTempServer();
  try {
    const locPut = await fetch(`${srv.baseUrl}/api/location`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-editor' },
      body: JSON.stringify({ lat: -35, lon: 138.6 }),
    });
    assert.equal(locPut.status, 200);
    assert.deepEqual(await (await fetch(`${srv.baseUrl}/api/location`)).json(), { lat: -35, lon: 138.6 });
    const card = await fetch(`${srv.baseUrl}/ha/house-model-bridge-card.js`);
    assert.equal(card.status, 200);
    assert.equal(card.headers.get('access-control-allow-origin'), '*');
    const brandedCard = await fetch(`${srv.baseUrl}/ha/mylowpolyhouse-bridge-card.js`);
    assert.equal(brandedCard.status, 200);
    assert.equal(await brandedCard.text(), await card.text());
    const haSave = await fetch(`${srv.baseUrl}/api/ha/config`, {
      method: 'PUT', headers: { Authorization: 'Bearer test-editor', 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'http://homeassistant.local:8123/', token: 'test-ha-secret' }),
    });
    assert.equal(haSave.status, 200);
    const cfg = await (await fetch(`${srv.baseUrl}/api/ha/config`)).json();
    assert.equal(cfg.configured, true);
    assert.equal(cfg.token, undefined);
  } finally { await srv.close(); }
});

test('HA route module is hooked up with server authorization and does not expose credentials', async () => {
  const srv = await startTempServer();
  try {
    assert.equal((await fetch(`${srv.baseUrl}/api/ha/status`)).status, 401);
    const response = await fetch(`${srv.baseUrl}/api/ha/status`, { headers: { Authorization: 'Bearer test-editor' } });
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.configured, false);
    assert.equal(payload.token, undefined);
  } finally { await srv.close(); }
});

test('invalid input, undeclared references and future documents cannot replace a durable project', async () => {
  const srv = await startTempServer();
  try {
    let envelope = await srv.api.create(project('valid'));
    envelope = await srv.api.publish('valid', revisions(envelope));
    const invalid = { ...envelope.document, schemaVersion: 999 };
    const response = await fetch(`${srv.baseUrl}/api/projects/valid/draft`, {
      method: 'PUT', headers: { Authorization: 'Bearer test-editor', 'If-Match': '"1"', 'Content-Type': 'application/json' },
      body: JSON.stringify(invalid),
    });

    assert.equal(response.status, 400);
    assert.equal((await srv.api.load('valid')).draftRevision, 1);
    const document = envelope.document;
    document.layout.underlay = { assetId: `sha256-${'f'.repeat(64)}`, width: 20 };
    const draft = await srv.api.save('valid', document, 1);
    await assert.rejects(srv.api.publish('valid', revisions(draft)), error => error.status === 422);
    assert.equal((await srv.api.load('valid', { published: true })).document.layout.underlay, undefined);
    assert.equal((await fetch(`${srv.baseUrl}/api/projects/%E0%A4%A/draft`)).status, 400);
    const raw = await fetch(`${srv.baseUrl}/api/assets`, {
      method: 'POST', headers: { Authorization: 'Bearer test-editor', 'Content-Type': 'text/html' }, body: '<script>bad</script>',
    });
    assert.equal(raw.status, 415);
  } finally { await srv.close(); }
});

test('publication readers observe one complete revision while a new project is published', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'house-model-publication-'));
  try {
    const repository = createProjectRepository({ dataDir });
    const initial = await repository.create(project('atomic'));
    await repository.publish('atomic', revisions(initial));
    const changed = structuredClone(initial.document);
    changed.name = 'Published v2';
    changed.weather = { entityId: 'weather.home' };
    changed.energy = { timezone: 'Australia/Adelaide' };
    changed.layout.customSetting = 'v2';
    const draft = await repository.save('atomic', changed, 1);
    const reads = Array.from({ length: 20 }, () => repository.load('atomic', { published: true }));
    const publication = repository.publish('atomic', revisions(draft));
    reads.push(repository.load('atomic', { published: true }));
    await publication;
    reads.push(repository.load('atomic', { published: true }));
    for (const result of await Promise.all(reads)) {
      if (result.publishedRevision === 1) assert.deepEqual(result.document, initial.document);
      else {
        assert.equal(result.publishedRevision, 2);
        assert.deepEqual(result.document, changed);
      }
    }
    assert.deepEqual((await repository.load('atomic', { published: true })).document, changed);
  } finally { await rm(dataDir, { recursive: true, force: true }); }
});

test('interrupted publication commit exposes the prior complete document and retains a recoverable draft', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'house-model-failed-publication-'));
  let failPublication = false;
  try {
    const repository = createProjectRepository({
      dataDir,
      async writeJson(path, value, atomicWrite) {
        if (failPublication && value.publishedRevision === 2) {
          await writeFile(`${path}.interrupted.tmp`, '{"published":');
          throw new Error('Simulated disk write interruption');
        }
        await atomicWrite(path, value);
      },
    });
    const original = await repository.create(project('failure'));
    await repository.publish('failure', revisions(original));
    const changed = await repository.save('failure', { ...original.document, name: 'Pending publication' }, 1);
    failPublication = true;
    await assert.rejects(repository.publish('failure', revisions(changed)), /interruption/);
    const restarted = createProjectRepository({ dataDir });
    assert.equal((await restarted.load('failure', { published: true })).document.name, 'My house');
    assert.equal((await restarted.load('failure')).document.name, 'Pending publication');
    assert.equal((await restarted.load('failure')).draftRevision, 2);
    const republished = await restarted.publish('failure', revisions(changed));
    assert.equal(republished.publishedRevision, 2);
    assert.equal((await restarted.load('failure', { published: true })).document.name, 'Pending publication');
  } finally { await rm(dataDir, { recursive: true, force: true }); }
});

test('discard retains the discarded document even when only one recovery revision is configured', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'house-model-discard-recovery-'));
  try {
    const repository = createProjectRepository({ dataDir, revisionLimit: 1 });
    const initial = await repository.create(project('recover'));
    await repository.publish('recover', revisions(initial));
    const draft = await repository.save('recover', { ...initial.document, name: 'Recover this draft' }, 1);
    await repository.discard('recover', revisions(draft));
    const record = JSON.parse(await readFile(join(dataDir, 'projects', 'recover.json'), 'utf8'));
    assert.equal(record.history.length, 1);
    assert.equal(record.history[0].action, 'discard');
    assert.equal(record.history[0].document.name, 'Recover this draft');
    assert.equal(record.draft.name, 'My house');
  } finally { await rm(dataDir, { recursive: true, force: true }); }
});

test('health advertises public editing independently of HA proxy authorization', async () => {
  const server = await startTempServer();
  try {
    const publicHealth = await (await fetch(`${server.baseUrl}/api/health`)).json();
    assert.equal(publicHealth.editorConfigured, true);
    assert.equal(publicHealth.editable, true);
    assert.equal(publicHealth.capabilities.editing, true);
    assert.equal(publicHealth.tokenRequired, false);
    assert.equal(publicHealth.haProxyTokenRequired, true);
    assert.equal(publicHealth.capabilities.editorAuthorizationRequired, false);
    const authenticatedHealth = await server.api.health();
    assert.equal(authenticatedHealth.editorConfigured, true);
    assert.equal(authenticatedHealth.editable, true);
    const encoded = { data: 'iVBORw0KGgo=', mediaType: 'image/png', name: 'plan.png' };
    const asset = await server.api.uploadAsset(encoded);
    assert.equal(asset.mediaType, 'image/png');
    assert.equal(asset.name, 'plan.png');
    assert.equal((await server.api.uploadAssetBase64(encoded.data, encoded)).id, asset.id);
  } finally { await server.close(); }
  const unconfigured = await startTempServer({ editorToken: '', allowInsecureDevelopment: false });
  try {
    const health = await unconfigured.api.health();
    assert.equal(health.editorConfigured, true);
    assert.equal(health.editable, true);
    assert.equal(health.capabilities.editing, true);
    assert.equal(health.haProxyTokenRequired, false);
  } finally { await unconfigured.close(); }
});

test('default bootstrap is visible without promoting a local draft or requiring token verification writes', async () => {
  const server = await startTempServer();
  try {
    assert.deepEqual((await server.api.health()).defaultProject, {
      exists: false, published: false, draftRevision: null, publishedRevision: 0,
    });
    await assert.rejects(server.api.getDraft('default'), error => error.status === 404);
    assert.deepEqual(await server.api.list(), { projects: [] });
    const initial = await server.api.create(project('default'));
    assert.deepEqual((await server.api.health()).defaultProject, {
      exists: true, published: false, draftRevision: 1, publishedRevision: 0,
    });
    server.api.setToken('');
    assert.equal((await server.api.getDraft('default')).draftRevision, 1);
    assert.equal((await server.api.revisions('default')).revisions[0].action, 'create');
    server.api.setToken('incorrect');
    assert.equal((await server.api.getDraft('default')).draftRevision, 1);
    server.api.setToken('test-editor');
    assert.equal((await server.api.getDraft('default')).draftRevision, 1);
    assert.equal((await server.api.revisions('default')).revisions[0].action, 'create');
    await assert.rejects(server.api.getPublished('default'), error => error.status === 404);
    await server.api.publish('default', revisions(initial));
    assert.deepEqual((await server.api.health()).defaultProject, {
      exists: true, published: true, draftRevision: 1, publishedRevision: 1,
    });
  } finally { await server.close(); }
});
