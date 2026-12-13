import test from 'node:test';
import assert from 'node:assert/strict';
import { createProjectStore } from '../../viewer/src/projects/project-store.js';
import { createProjectApi, ProjectApiError } from '../../viewer/src/projects/project-api.js';

const document = (projectId = 'default', name = 'House') => ({
  schemaVersion: 2, projectId, name,
  layout: { version: 1, walls: [], rooms: [], surfaces: [] },
  bindings: [], weather: {}, energy: {}, assets: [],
});
const envelope = (doc = document(), draftRevision = 1, publishedRevision = 0) => ({
  document: structuredClone(doc), draftRevision, publishedRevision,
});
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function fixture(t, overrides = {}) {
  const records = new Map();
  const storage = {
    getItem: key => records.get(key) ?? null,
    setItem: (key, value) => records.set(key, value),
  };
  const calls = [];
  let saved = envelope();
  const api = {
    async get(id) { return envelope(document(id), saved.draftRevision, saved.publishedRevision); },
    async create(doc) { saved = envelope(doc); return saved; },
    async saveDraft(id, doc, revision) {
      calls.push({ type: 'save', id, doc, revision });
      saved = envelope(doc, revision + 1, saved.publishedRevision);
      return saved;
    },
    async publish(id, revisions) {
      calls.push({ type: 'publish', id, revisions });
      saved = { ...saved, publishedRevision: saved.draftRevision };
      return saved;
    },
    async discard(id, revisions) {
      calls.push({ type: 'discard', id, revisions });
      saved = envelope(document(id), saved.draftRevision + 1, saved.publishedRevision);
      return saved;
    },
    ...overrides,
  };
  const store = createProjectStore({ api, storage, debounceMs: 60_000 });
  t.after(() => store.dispose());
  return { store, calls, records, storage, api };
}

test('store saves drafts without publishing and publishes only after a flush', async t => {
  const { store, calls } = fixture(t);
  await store.load('default');
  store.update(document('default', 'Renamed'));
  await store.publish();
  assert.deepEqual(calls.map(c => c.type), ['save', 'publish']);
  assert.deepEqual(calls[1].revisions, { draftRevision: 2, publishedRevision: 0 });
  assert.equal(store.state.status, 'saved');
  assert.equal(store.state.dirty, false);
  assert.equal(store.state.document.name, 'Renamed');
});

test('store serializes saves and never overwrites newer local edits with older responses', async t => {
  const pending = deferred();
  const { store, calls, api } = fixture(t);
  const normalSave = api.saveDraft;
  api.saveDraft = async (...args) => {
    if (args[2] === 1) {
      calls.push({ type: 'pending', doc: args[1] });
      return pending.promise;
    }
    return normalSave(...args);
  };
  await store.load('default');
  store.update(document('default', 'First'));
  const firstFlush = store.flush();
  store.update(document('default', 'Second'));
  const secondFlush = store.flush();
  assert.equal(calls.length, 1);
  pending.resolve(envelope(document('default', 'First'), 2));
  await Promise.all([firstFlush, secondFlush]);
  assert.equal(store.document.name, 'Second');
  assert.equal(store.state.draftRevision, 3);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].revision, 2);
});

test('failed save preserves local recovery and blocks unsafe project switching', async t => {
  const failure = new ProjectApiError('No connection');
  const { store, storage } = fixture(t, { saveDraft: async () => { throw failure; } });
  await store.load('default');
  store.update(document('default', 'Offline edits'));
  await assert.rejects(store.flush(), failure);
  assert.equal(store.state.status, 'offline');
  assert.equal(store.state.dirty, true);
  await assert.rejects(store.load('different'), failure);
  assert.equal(store.document.projectId, 'default');
  const next = createProjectStore({ api: { get: async () => envelope() }, storage });
  t.after(() => next.dispose());
  await next.load('default');
  assert.equal(next.state.recovery.document.name, 'Offline edits');
  assert.equal(next.getRecovery('default').document.name, 'Offline edits');
  next.recover('default');
  assert.equal(next.document.name, 'Offline edits');
});

test('store conflict remains explicit, preserves edits, and supports save-as-copy', async t => {
  const failure = new ProjectApiError('Conflict', { status: 412 });
  const { store, calls } = fixture(t, { saveDraft: async () => { throw failure; } });
  await store.load('default');
  store.update(document('default', 'My edits'));
  await assert.rejects(store.flush(), failure);
  store.update(document('default', 'More edits'));
  assert.equal(store.state.status, 'conflict');
  await assert.rejects(store.publish(), failure);
  assert.equal(calls.length, 0);
  await store.saveAsCopy({ projectId: 'copy' });
  assert.equal(store.document.projectId, 'copy');
  assert.equal(store.document.name, 'More edits (copy)');
  assert.equal(store.state.dirty, false);
});

test('reloading conflicts retains unsaved recovery and rejects stale recovery revision', async t => {
  let revision = 1;
  const { store } = fixture(t, {
    get: async () => envelope(document(), revision),
    saveDraft: async () => { const error = new Error('conflict'); error.status = 412; throw error; },
  });
  await store.load('default');
  store.update(document('default', 'Unsaved'));
  await assert.rejects(store.flush());
  revision = 2;
  await store.load('default');
  assert.equal(store.document.name, 'House');
  assert.equal(store.getRecovery('default').document.name, 'Unsaved');
  assert.throws(() => store.recover('default'), /different revision/);
});

test('publish locks edits while a save is in flight', async t => {
  const pending = deferred();
  const { store } = fixture(t, { saveDraft: async () => pending.promise });
  await store.load('default');
  store.update(document());
  const publishing = store.publish();
  assert.throws(() => store.update(document('default', 'Race')), /operation is in progress/);
  pending.resolve(envelope(document(), 2));
  await publishing;
});

test('discard does not autosave unwanted edits and uses both revision preconditions', async t => {
  const { store, calls } = fixture(t);
  await store.load('default');
  store.update(document('default', 'Unwanted'));
  await store.discard();
  assert.deepEqual(calls.map(c => c.type), ['discard']);
  assert.deepEqual(calls[0].revisions, { draftRevision: 1, publishedRevision: 0 });
  assert.equal(store.document.name, 'House');
  assert.equal(store.state.dirty, false);
});

test('published store is read-only and subscription snapshots cannot mutate live state', async t => {
  const { store } = fixture(t);
  await store.load('default', { published: true });
  let events = 0;
  const unsubscribe = store.subscribe(state => { events++; if (state.document) state.document.name = 'Corrupted'; });
  assert.equal(store.document.name, 'House');
  assert.equal(events, 1);
  assert.throws(() => store.update(document()), /Load the draft/);
  unsubscribe();
  await store.load('default');
  assert.equal(events, 1);
});

test('recovery storage failures are explicit while edits remain in memory', async t => {
  const store = createProjectStore({
    api: { get: async () => envelope() },
    storage: { getItem: () => null, setItem: () => { throw new Error('Quota exceeded'); } },
  });
  t.after(() => store.dispose());
  await assert.rejects(store.load('default'), /Quota/);
  assert.throws(() => store.update(document('default', 'Still here')), /Quota/);
  assert.equal(store.document.name, 'Still here');
  assert.equal(store.state.dirty, true);
});

test('project API uses authenticated reads, draft preconditions and memory-only token replacement', async () => {
  const requests = [];
  const api = createProjectApi({
    baseUrl: 'https://example.test/', token: 'initial',
    fetchImpl: async (url, options) => {
      requests.push({ url, ...options });
      return { ok: true, json: async () => envelope() };
    },
  });
  await api.get('default');
  api.setToken('next');
  await api.saveDraft('default', document(), 7);
  assert.equal(requests[0].headers.Authorization, 'Bearer initial');
  assert.equal(requests[1].headers.Authorization, 'Bearer next');
  assert.equal(requests[1].headers['If-Match'], '"7"');
  assert.equal(JSON.parse(requests[1].body).schemaVersion, 2);
  assert.ok(!requests[1].body.includes('next'));
  api.setToken('');
  await api.list();
  assert.equal(requests[2].headers.Authorization, undefined);
});

test('project API exposes structured conflict and network failures', async () => {
  const api = createProjectApi({
    fetchImpl: async () => ({
      ok: false, status: 412,
      json: async () => ({ error: { code: 'revision_conflict', message: 'Changed', draftRevision: 8 } }),
    }),
  });
  await assert.rejects(api.get('default'), error => error.status === 412 && error.code === 'revision_conflict' && error.details.draftRevision === 8);
  const offline = createProjectApi({ fetchImpl: async () => { throw new TypeError('network'); } });
  await assert.rejects(offline.list(), error => error.code === 'OFFLINE');
});

test('superseded project loads never replace the latest project or surface obsolete failures', async t => {
  const first = deferred();
  const second = deferred();
  const { store } = fixture(t, { get: id => id === 'first' ? first.promise : second.promise });
  const firstLoad = store.load('first');
  const secondLoad = store.load('second');
  second.resolve(envelope(document('second')));
  await secondLoad;
  first.reject(new Error('Obsolete request failed'));
  await firstLoad;
  assert.equal(store.document.projectId, 'second');
  assert.equal(store.state.status, 'saved');
  store.update(document('second', 'Editable'));
});

test('store normalizes optional undefined editor extension fields without dropping other settings', async t => {
  const { store } = fixture(t);
  await store.load('default');
  const doc = document();
  doc.layout.settings = { optional: undefined, preserved: 'yes' };
  store.update(doc);
  await store.flush();
  assert.deepEqual(store.document.layout.settings, { preserved: 'yes' });
});

test('offline reopen retains local edits with an explicit error and never exposes them as published', async t => {
  const { store, storage } = fixture(t);
  await store.load('default');
  store.update(document('default', 'Local edits'));
  const offline = new ProjectApiError('Offline');
  const reopened = createProjectStore({ api: { get: async () => { throw offline; } }, storage, debounceMs: 60_000 });
  t.after(() => reopened.dispose());
  await assert.rejects(reopened.load('default'), offline);
  assert.equal(reopened.document.name, 'Local edits');
  assert.equal(reopened.state.status, 'offline');
  assert.equal(reopened.state.dirty, true);
  assert.equal(reopened.state.error, offline);
  reopened.update(document('default', 'More local edits'));
  const preview = createProjectStore({ api: { get: async () => { throw offline; } }, storage });
  t.after(() => preview.dispose());
  await assert.rejects(preview.load('default', { published: true }), offline);
  assert.equal(preview.document, null);
});

test('save-as-copy after a conflict reload copies retained recovery, not the newer server document', async t => {
  let revision = 1;
  const { store } = fixture(t, {
    get: async () => envelope(document(), revision),
    saveDraft: async () => { const error = new Error('conflict'); error.status = 412; throw error; },
  });
  await store.load('default');
  assert.equal(store.getRecovery('default'), null);
  store.update(document('default', 'Recovered work'));
  await assert.rejects(store.flush());
  revision = 2;
  await store.load('default');
  assert.throws(() => store.recover('default'), /different revision/);
  await assert.rejects(store.publish(), /different revision/);
  await store.saveAsCopy({ projectId: 'recovered' });
  assert.equal(store.document.name, 'Recovered work (copy)');
  assert.equal(store.state.recovery, null);
  assert.equal(store.getRecovery('recovered'), null);
  assert.equal(store.getRecovery('default').document.name, 'Recovered work');
});
