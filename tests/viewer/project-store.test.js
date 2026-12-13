import test from 'node:test';
import assert from 'node:assert/strict';
import { createProjectStore } from '../../viewer/src/projects/project-store.js';
import { migrateProject } from '../../shared/project-document.js';

const key = 'mylowpolyhouse.project-recovery.v2';
const document = (projectId = 'house', name = 'House') => migrateProject({
  version: 1, walls: [], rooms: [], surfaces: [],
}, { projectId, name });
const envelope = (doc = document(), draftRevision = 1, publishedRevision = 0) => ({
  document: structuredClone(doc), draftRevision, publishedRevision,
});
const pause = () => new Promise(resolve => setTimeout(resolve, 25));
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function fixture(t, overrides = {}, options = {}) {
  const records = new Map();
  const calls = [];
  const storage = {
    getItem: name => records.get(name) ?? null,
    setItem: (name, value) => records.set(name, value),
  };
  let saved = envelope();
  const api = {
    async list() {
      calls.push(['list']);
      return { projects: [] };
    },
    async load(id, options) {
      calls.push(['load', id, options]);
      return envelope(document(id), saved.draftRevision, saved.publishedRevision);
    },
    async create(doc) {
      calls.push(['create', doc]);
      return saved = envelope(doc);
    },
    async save(id, doc, revision) {
      calls.push(['save', id, doc, revision]);
      return saved = envelope(doc, revision + 1, saved.publishedRevision);
    },
    async publish(id, revisions) {
      calls.push(['publish', id, revisions]);
      return saved = envelope(saved.document, revisions.draftRevision, revisions.draftRevision);
    },
    async discard(id, revisions) {
      calls.push(['discard', id, revisions]);
      return saved = envelope(document(id, 'Published'), revisions.draftRevision + 1, revisions.publishedRevision);
    },
    ...overrides,
  };
  const store = createProjectStore({ api, storage, debounceMs: 60_000, ...options });
  t.after(() => store.dispose());
  return {
    store, api, calls, storage, records,
    recovery: (id = 'house') => JSON.parse(records.get(`${key}:${id}`)),
  };
}

test('first run confirms an empty backend without creating a project or browser recovery', async t => {
  const { store, calls, records } = fixture(t);
  const recovery = JSON.stringify({ layout: { userData: true } });
  records.set('house-model.editor.v1', recovery);
  const state = await store.initialize();
  assert.equal(state.status, 'empty');
  assert.equal(store.document, null);
  assert.equal(state.dirty, false);
  assert.deepEqual(calls, [['list']]);
  assert.deepEqual([...records], [['house-model.editor.v1', recovery]]);
});

test('explicit example adoption creates only a draft and requires a separate publish', async t => {
  const { store, calls } = fixture(t);
  await store.initialize();
  await store.create(document('example-copy', 'Example house'));
  await store.flush();
  assert.deepEqual(calls.map(call => call[0]), ['list', 'create']);
  assert.equal(store.state.publishedRevision, 0);
  assert.equal(store.state.dirty, false);
  await store.publish();
  assert.deepEqual(calls.map(call => call[0]), ['list', 'create', 'publish']);
  assert.equal(store.state.publishedRevision, 1);
});

test('existing projects take precedence over a demo, including non-default and unpublished projects', async t => {
  for (const [projects, selectedId, published] of [
    [[{ projectId: 'existing', publishedRevision: 2 }], 'existing', true],
    [[{ projectId: 'draft-only', publishedRevision: 0 }], 'draft-only', false],
    [[{ projectId: 'other', publishedRevision: 3 }, { projectId: 'default', publishedRevision: 1 }], 'default', true],
  ]) {
    const calls = [];
    const { store } = fixture(t, {
      list: async () => ({ projects }),
      load: async (id, options) => {
        calls.push([id, options]);
        return envelope(document(id, 'Existing project'), 4, projects.find(project => project.projectId === id).publishedRevision);
      },
    });
    const state = await store.initialize();
    assert.equal(state.document.projectId, selectedId);
    assert.equal(state.document.name, 'Existing project');
    assert.equal(state.published, published);
    assert.deepEqual(calls, [[selectedId, { published }]]);
  }
});

test('an explicit project selection wins over defaults and a missing selection is an error, never a demo', async t => {
  const { store } = fixture(t, { list: async () => ({ projects: [
    { projectId: 'default', publishedRevision: 1 }, { projectId: 'chosen', publishedRevision: 1 },
  ] }) });
  assert.equal((await store.initialize('chosen')).document.projectId, 'chosen');
  const { store: missing, records } = fixture(t);
  await assert.rejects(missing.initialize('missing'), error => error.status === 404);
  assert.equal(missing.state.status, 'error');
  assert.equal(missing.document, null);
  assert.equal(records.size, 0);
});

test('network, server, malformed-list and project-load failures never become first-run demo state', async t => {
  const errors = [
    new TypeError('Network unavailable'),
    Object.assign(new Error('Server error'), { status: 500 }),
    Object.assign(new Error('Unauthorized'), { status: 401 }),
  ];
  for (const error of errors) {
    const { store, records } = fixture(t, { list: async () => { throw error; } });
    await assert.rejects(store.initialize(), error);
    assert.ok(['offline', 'error'].includes(store.state.status));
    assert.equal(store.document, null);
    assert.equal(records.size, 0);
  }
  const { store: malformed } = fixture(t, { list: async () => ({ projects: null }) });
  await assert.rejects(malformed.initialize(), /invalid project list/);
  assert.equal(malformed.state.status, 'error');
  const { store, calls, records } = fixture(t, {
    list: async () => ({ projects: [{ projectId: 'existing', publishedRevision: 1 }] }),
    load: async () => { throw Object.assign(new Error('Publication missing'), { status: 404 }); },
  });
  await assert.rejects(store.initialize(), /Publication missing/);
  assert.equal(store.state.status, 'error');
  assert.equal(records.size, 0);
  assert.equal(calls.length, 0);
});

test('canonical load/save API creates, edits and flushes a draft without publishing', async t => {
  const { store, calls, recovery } = fixture(t);
  await store.create(document());
  store.update({ ...store.document, name: 'Renamed' });
  assert.equal(recovery().dirty, true);
  assert.equal(recovery().document.name, 'Renamed');
  await store.flush();
  assert.deepEqual(calls.map(call => call[0]), ['create', 'save']);
  assert.equal(calls[1][3], 1);
  assert.equal(store.state.draftRevision, 2);
  assert.equal(store.state.publishedRevision, 0);
  assert.equal(store.state.status, 'saved');
  assert.equal(recovery().dirty, false);
});

test('updates migrate legacy layout documents before caching them', async t => {
  const { store, recovery } = fixture(t);
  store.update({ version: 1, walls: [], rooms: [], surfaces: [] });
  assert.equal(store.document.schemaVersion, 2);
  assert.equal(recovery('default').document.schemaVersion, 2);
  await assert.rejects(store.flush(), /Create or load/);
});

test('autosave debounces updates and writes only the newest document', async t => {
  const saved = deferred();
  const calls = [];
  const { store } = fixture(t, {
    save: async (id, doc, revision) => {
      calls.push([id, doc, revision]);
      saved.resolve();
      return envelope(doc, revision + 1);
    },
  }, { debounceMs: 5 });
  await store.load('house');
  store.update(document('house', 'First'));
  store.update(document('house', 'Latest'));
  await saved.promise;
  await store.flush();
  assert.equal(calls.length, 1);
  assert.equal(calls[0][1].name, 'Latest');
});

test('concurrent flushes serialize and coalesce queued edits using the returned revision', async t => {
  const pending = deferred();
  const saves = [];
  const { store } = fixture(t, {
    save(id, doc, revision) {
      saves.push([doc.name, revision]);
      return saves.length === 1 ? pending.promise : envelope(doc, revision + 1);
    },
  });
  await store.load('house');
  store.update(document('house', 'First'));
  const first = store.flush();
  store.update(document('house', 'Obsolete'));
  const second = store.flush();
  store.update(document('house', 'Newest'));
  const third = store.flush();
  assert.deepEqual(saves, [['First', 1]]);
  pending.resolve(envelope(document('house', 'First'), 2));
  await Promise.all([first, second, third]);
  assert.deepEqual(saves, [['First', 1], ['Newest', 2]]);
  assert.equal(store.document.name, 'Newest');
  assert.equal(store.state.draftRevision, 3);
  assert.equal(store.state.dirty, false);
});

test('failure during a save keeps newer edits in memory and recovery and retries only the newest', async t => {
  const pending = deferred();
  const { store, api, recovery } = fixture(t, { save: () => pending.promise });
  await store.load('house');
  store.update(document('house', 'Sent'));
  const flushing = store.flush();
  store.update(document('house', 'Newer'));
  const error = Object.assign(new Error('Offline'), { code: 'OFFLINE' });
  pending.reject(error);
  await assert.rejects(flushing, error);
  assert.equal(store.state.status, 'offline');
  assert.equal(store.state.draftRevision, 1);
  assert.equal(store.document.name, 'Newer');
  assert.equal(recovery().document.name, 'Newer');
  assert.equal(recovery().dirty, true);
  api.save = async (id, doc, revision) => {
    assert.equal(doc.name, 'Newer');
    assert.equal(revision, 1);
    return envelope(doc, 2);
  };
  await store.flush();
  assert.equal(store.state.dirty, false);
});

test('synchronous save errors do not leave a permanently rejected in-flight request', async t => {
  const error = new Error('Synchronous failure');
  const { store, api } = fixture(t, { save() { throw error; } });
  await store.load('house');
  store.update(document('house', 'Retry'));
  await assert.rejects(store.flush(), error);
  api.save = (id, doc) => envelope(doc, 2);
  await store.flush();
  assert.equal(store.state.status, 'saved');
});

test('conflicts retain recovery and stop queued saves, publishing and project switching', async t => {
  const error = Object.assign(new Error('Revision conflict'), { status: 412 });
  let saves = 0;
  const { store, calls, recovery } = fixture(t, {
    save: async () => { saves++; throw error; },
  }, { debounceMs: 5 });
  await store.load('house');
  store.update(document('house', 'Mine'));
  await assert.rejects(store.flush(), error);
  store.update(document('house', 'Still mine'));
  await assert.rejects(store.load('other'), error);
  await assert.rejects(store.load('house', { published: true }), error);
  await assert.rejects(store.publish(), error);
  await pause();
  assert.equal(saves, 1);
  assert.equal(calls.length, 1);
  assert.equal(store.state.status, 'conflict');
  assert.equal(store.document.name, 'Still mine');
  assert.equal(recovery().document.name, 'Still mine');
});

test('switching flushes pending edits before issuing the next load', async t => {
  const pending = deferred();
  const { store, calls } = fixture(t, { save: () => pending.promise });
  await store.load('house');
  store.update(document('house', 'Keep'));
  const switching = store.load('other');
  assert.equal(calls.length, 1);
  assert.throws(() => store.update(document('house', 'Too late')), /operation/);
  pending.resolve(envelope(document('house', 'Keep'), 2));
  await switching;
  assert.equal(calls[1][1], 'other');
  assert.equal(store.document.projectId, 'other');
});

test('a failed switch flush cannot replace current edits with the target recovery', async t => {
  const error = Object.assign(new Error('Offline'), { code: 'OFFLINE' });
  const { store, records, calls } = fixture(t, { save: async () => { throw error; } });
  records.set(`${key}:other`, JSON.stringify({
    ...envelope(document('other', 'Target recovery')), dirty: true,
  }));
  await store.load('house');
  store.update(document('house', 'Keep current'));
  await assert.rejects(store.load('other'), error);
  assert.equal(store.document.projectId, 'house');
  assert.equal(store.document.name, 'Keep current');
  assert.equal(store.state.dirty, true);
  assert.equal(calls.length, 1);
});

test('superseded load successes and failures cannot clobber the latest project', async t => {
  const old = deferred();
  const failing = deferred();
  const { store, api } = fixture(t, { load: () => old.promise });
  const first = store.load('old');
  api.load = () => failing.promise;
  const second = store.load('failing');
  api.load = async id => envelope(document(id));
  await store.load('latest');
  store.update(document('latest', 'Latest edits'));
  old.resolve(envelope(document('old')));
  failing.reject(new Error('Stale failure'));
  await Promise.all([first, second]);
  assert.equal(store.document.projectId, 'latest');
  assert.equal(store.document.name, 'Latest edits');
  assert.equal(store.state.status, 'unsaved');
  assert.equal(store.state.error, null);
});

test('network load errors leave the current durable project intact', async t => {
  const { store, api } = fixture(t);
  await store.load('house');
  api.load = async () => { throw Object.assign(new Error('Unauthorized'), { status: 401 }); };
  await assert.rejects(store.load('other'), /Unauthorized/);
  assert.equal(store.document.projectId, 'house');
  assert.equal(store.state.status, 'error');
});

test('a reopened store exposes recovery without silently overwriting the server draft', async t => {
  const { store, api, storage, recovery } = fixture(t);
  await store.load('house');
  store.update(document('house', 'Local edits'));
  store.dispose();
  const reopened = createProjectStore({ api, storage, debounceMs: 60_000 });
  t.after(() => reopened.dispose());
  await reopened.load('house');
  assert.equal(reopened.document.name, 'House');
  assert.equal(reopened.state.recovery.document.name, 'Local edits');
  assert.equal(recovery().document.name, 'Local edits');
  reopened.recover('house');
  assert.equal(reopened.document.name, 'Local edits');
  await reopened.flush();
  assert.equal(recovery().dirty, false);
});

test('offline reopen restores draft recovery but never substitutes it for a published load', async t => {
  const { store, storage } = fixture(t);
  await store.load('house');
  store.update(document('house', 'Recovered'));
  const error = Object.assign(new Error('Offline'), { code: 'OFFLINE' });
  for (const published of [false, true]) {
    const reopened = createProjectStore({ api: { load: async () => { throw error; } }, storage });
    t.after(() => reopened.dispose());
    await assert.rejects(reopened.load('house', { published }), error);
    assert.equal(reopened.document?.name ?? null, published ? null : 'Recovered');
    assert.equal(reopened.state.status, 'offline');
  }
});

test('published loads are read-only and never overwrite dirty draft recovery or autosave', async t => {
  const { store, calls, records } = fixture(t, {}, { debounceMs: 5 });
  records.set(`${key}:house`, JSON.stringify({ ...envelope(document('house', 'Local')), dirty: true }));
  const cached = records.get(`${key}:house`);
  await store.load('house', { published: true });
  assert.equal(store.state.published, true);
  assert.throws(() => store.update(document()), /Load the draft/);
  await assert.rejects(store.publish(), /editable project/);
  await assert.rejects(store.discard(), /editable project/);
  await store.flush();
  await pause();
  assert.deepEqual(calls, [['load', 'house', { published: true }]]);
  assert.equal(records.get(`${key}:house`), cached);
});

test('publish drains edits and sends both current revision preconditions', async t => {
  const { store, calls } = fixture(t);
  await store.load('house');
  store.update(document('house', 'Publish me'));
  await store.publish();
  assert.deepEqual(calls.map(call => call[0]), ['load', 'save', 'publish']);
  assert.deepEqual(calls[2][2], { draftRevision: 2, publishedRevision: 0 });
  assert.equal(store.state.publishedRevision, 2);
  assert.equal(store.document.name, 'Publish me');
});

test('publish waits for an in-flight save and newer queued edits before publishing', async t => {
  const pending = deferred();
  const saves = [];
  const { store, api, calls } = fixture(t);
  const normalSave = api.save;
  api.save = (id, doc, revision) => {
    saves.push(doc.name);
    return saves.length === 1 ? pending.promise : normalSave(id, doc, revision);
  };
  await store.load('house');
  store.update(document('house', 'First'));
  const flushing = store.flush();
  store.update(document('house', 'Final'));
  const publishing = store.publish();
  assert.throws(() => store.update(document('house', 'Race')), /operation/);
  pending.resolve(envelope(document('house', 'First'), 2));
  await Promise.all([flushing, publishing]);
  assert.deepEqual(saves, ['First', 'Final']);
  assert.deepEqual(calls.at(-1), ['publish', 'house', { draftRevision: 3, publishedRevision: 0 }]);
  assert.equal(store.state.publishedRevision, 3);
});

test('failed publish retains the saved draft and can be retried without another save', async t => {
  const error = Object.assign(new Error('Not authorized'), { status: 401 });
  const { store, api, calls } = fixture(t);
  const publish = api.publish;
  api.publish = async () => { throw error; };
  await store.load('house');
  store.update(document('house', 'Safe draft'));
  await assert.rejects(store.publish(), error);
  assert.equal(store.document.name, 'Safe draft');
  assert.equal(store.state.draftRevision, 2);
  assert.equal(store.state.publishedRevision, 0);
  api.publish = publish;
  await store.publish();
  assert.equal(calls.filter(call => call[0] === 'save').length, 1);
  assert.equal(store.state.publishedRevision, 2);
});

test('publication asset errors are actionable errors, not sticky revision conflicts', async t => {
  for (const code of ['missing_asset', 'undeclared_asset', 'asset_mismatch']) {
    const error = Object.assign(new Error('Fix project assets'), { status: 409, code });
    const { store, api } = fixture(t);
    const publish = api.publish;
    await store.load('house');
    api.publish = async () => { throw error; };
    await assert.rejects(store.publish(), error);
    assert.equal(store.state.status, 'error');
    assert.equal(store.state.error, error);
    api.publish = publish;
    await store.publish();
    assert.equal(store.state.status, 'saved');
  }
});

test('explicit revision and project-exists conflicts retain conflict classification', async t => {
  for (const code of ['revision_conflict', 'project_exists']) {
    const error = Object.assign(new Error('Conflict'), { status: 409, code });
    const { store } = fixture(t, { publish: async () => { throw error; } });
    await store.load('house');
    await assert.rejects(store.publish(), error);
    assert.equal(store.state.status, 'conflict');
  }
});

test('discard cancels pending autosave rather than persisting the discarded document', async t => {
  const { store, calls, recovery } = fixture(t, {}, { debounceMs: 5 });
  await store.load('house');
  store.update(document('house', 'Unwanted'));
  await store.discard();
  await pause();
  assert.deepEqual(calls.map(call => call[0]), ['load', 'discard']);
  assert.deepEqual(calls[1][2], { draftRevision: 1, publishedRevision: 0 });
  assert.equal(store.document.name, 'Published');
  assert.equal(recovery().dirty, false);
});

test('discard waits for a sent save but drops obsolete unsent edits and queued timers', async t => {
  const pending = deferred();
  let saves = 0;
  const { store, calls } = fixture(t, {
    save: () => { saves++; return pending.promise; },
  }, { debounceMs: 5 });
  await store.load('house');
  store.update(document('house', 'Already sent'));
  const flushing = store.flush();
  store.update(document('house', 'Never send'));
  const discarding = store.discard();
  pending.resolve(envelope(document('house', 'Already sent'), 2));
  await Promise.all([flushing, discarding]);
  await pause();
  assert.equal(saves, 1);
  assert.deepEqual(calls.at(-1), ['discard', 'house', { draftRevision: 2, publishedRevision: 0 }]);
  assert.equal(store.document.name, 'Published');
});

test('failed discard retains local edits and recovery', async t => {
  const error = Object.assign(new Error('Conflict'), { status: 409 });
  const { store, recovery } = fixture(t, { discard: async () => { throw error; } });
  await store.load('house');
  store.update(document('house', 'Keep after failure'));
  await assert.rejects(store.discard(), error);
  assert.equal(store.document.name, 'Keep after failure');
  assert.equal(store.state.dirty, true);
  assert.equal(store.state.status, 'conflict');
  assert.equal(recovery().document.name, 'Keep after failure');
});

test('input documents and subscription snapshots cannot mutate store data', async t => {
  const { store } = fixture(t);
  await store.load('house');
  const input = document('house', 'Safe');
  store.update(input);
  input.name = 'Mutated input';
  const events = [];
  const unsubscribe = store.subscribe(state => {
    events.push(state.status);
    state.document.name = 'Mutated event';
  });
  store.document.name = 'Mutated getter';
  store.state.document.name = 'Mutated state';
  assert.equal(store.document.name, 'Safe');
  unsubscribe();
  await store.flush();
  assert.deepEqual(events, ['unsaved']);
});

test('credential-bearing documents are rejected and API credentials never enter recovery', async t => {
  const { store, records, api } = fixture(t);
  api.token = 'private-editor-credential';
  await store.load('house');
  assert.throws(() => store.update({ ...store.document, token: api.token }), /credentials|Unexpected/);
  store.update(document('house', 'Safe'));
  await store.flush();
  assert.ok([...records.values()].every(value => !value.includes(api.token)));
});

test('dispose cancels timers and ignores responses and errors from obsolete operations', async t => {
  for (const method of ['load', 'save', 'publish', 'discard']) {
    for (const fails of [false, true]) {
      const pending = deferred();
      const { store, api } = fixture(t);
      if (method !== 'load') await store.load('house');
      if (method === 'save') store.update(document('house', 'Pending'));
      api[method] = () => pending.promise;
      const request = method === 'save' ? store.flush() :
        method === 'load' ? store.load('house') : store[method]();
      // Publication yields while flushing even when no edits are pending.
      if (method === 'publish') await Promise.resolve();
      store.dispose();
      const before = store.state;
      if (fails) pending.reject(new Error('Obsolete'));
      else pending.resolve(envelope(document(), 2));
      await request.catch(() => {});
      assert.deepEqual(store.state, before, `${method}, failure=${fails}`);
      assert.throws(() => store.update(document()), /disposed/);
    }
  }
});

test('dispose prevents operations queued behind a save from issuing obsolete API requests', async t => {
  for (const method of ['load', 'publish', 'discard']) {
    const pending = deferred();
    const { store, calls } = fixture(t, { save: () => pending.promise });
    await store.load('house');
    store.update(document('house', 'Saving'));
    const flushing = store.flush();
    const operation = method === 'load' ? store.load('other') : store[method]();
    store.dispose();
    const before = store.state;
    pending.resolve(envelope(document('house', 'Saving'), 2));
    await Promise.all([flushing, operation]);
    assert.deepEqual(calls.map(call => call[0]), ['load'], method);
    assert.deepEqual(store.state, before, method);
  }
});

test('dispose cancels autosave before the debounce timer fires', async t => {
  const { store, calls } = fixture(t, {}, { debounceMs: 5 });
  await store.load('house');
  store.update(document('house', 'Local'));
  store.dispose();
  await pause();
  assert.deepEqual(calls.map(call => call[0]), ['load']);
});
