import { migrateProject, validateProject } from '../../../shared/project-document.js';

const clone = value => value === null ? null : structuredClone(value);
const conflict = error => {
  const status = error?.status ?? error?.statusCode;
  if ([412, 428].includes(status)) return true;
  return status === 409 && (!error.code || [
    'revision_conflict', 'revision_required', 'project_exists', 'REQUEST_FAILED', 'OFFLINE',
  ].includes(error.code));
};

export function createProjectStore({
  api, onChange, storage, storageKey = 'mylowpolyhouse.project-recovery.v2', debounceMs = 300,
} = {}) {
  if (!api) throw new Error('Project API is required');
  const listeners = new Set(onChange ? [onChange] : []);
  let state = {
    document: null, status: 'idle', draftRevision: null, publishedRevision: null,
    error: null, dirty: false, published: false, recovery: null,
  };
  let generation = 0;
  let editVersion = 0;
  let timer = null;
  let saving = null;
  let operation = null;
  let locked = false;
  let loading = false;
  let disposed = false;

  const snapshot = () => ({ ...state, document: clone(state.document), recovery: clone(state.recovery) });
  function notify(patch = {}) {
    state = { ...state, ...patch };
    for (const listener of listeners) listener(snapshot());
  }
  function ensureActive() {
    if (disposed) throw new Error('Project store has been disposed');
  }
  function cancelTimer() {
    clearTimeout(timer);
    timer = null;
  }
  function cache() {
    if (storage && state.document) storage.setItem(`${storageKey}:${state.document.projectId}`, JSON.stringify({
      document: state.document, draftRevision: state.draftRevision, publishedRevision: state.publishedRevision,
      dirty: state.dirty, updatedAt: new Date().toISOString(),
    }));
  }
  function cacheSafely() {
    try {
      cache();
    } catch (error) {
      notify({ error, status: 'recovery-error' });
      throw error;
    }
  }
  function setFailure(error) {
    notify({ error, status: conflict(error) ? 'conflict' : (error.code === 'OFFLINE' || error instanceof TypeError ? 'offline' : 'error') });
  }
  function checkEnvelope(envelope, projectId) {
    validateProject(envelope.document);
    if (projectId !== undefined && envelope.document.projectId !== projectId) throw new Error('Project server returned a different project');
    if (!Number.isSafeInteger(envelope.draftRevision) || envelope.draftRevision < 1 ||
      !(envelope.publishedRevision === null || (Number.isSafeInteger(envelope.publishedRevision) && envelope.publishedRevision >= 0))) {
      throw new Error('Project server returned invalid revisions');
    }
  }
  function schedule() {
    cancelTimer();
    const session = generation;
    timer = setTimeout(() => {
      timer = null;
      if (disposed || session !== generation || operation || locked || !state.dirty) return;
      // Autosave reports failures through state; explicit flush still rejects.
      flush().catch(() => {});
    }, debounceMs);
  }

  function update(document) {
    ensureActive();
    if (state.published) throw new Error('Load the draft before editing');
    if (operation || locked) throw new Error('A project operation is in progress');
    document = migrateProject(document);
    if (state.document && state.document.projectId !== document.projectId) throw new Error('Use load or create to switch projects');
    editVersion++;
    const hasConflict = state.status === 'conflict';
    notify({ document: clone(document), dirty: true, error: hasConflict ? state.error : null, status: hasConflict ? 'conflict' : 'unsaved' });
    cacheSafely();
    if (!hasConflict) schedule();
    return snapshot();
  }

  async function flush(internal = false) {
    ensureActive();
    cancelTimer();
    if (operation || (locked && !internal)) throw new Error('A project operation is in progress');
    if (saving) {
      await saving;
      if (disposed || (locked && !internal)) return snapshot();
      return state.dirty ? flush(internal) : snapshot();
    }
    if (state.status === 'conflict') throw state.error;
    if (!state.dirty || !state.document) return snapshot();
    if (state.draftRevision === null) throw new Error('Create or load a server project before saving');
    const session = generation;
    const version = editVersion;
    const document = clone(state.document);
    const revision = state.draftRevision;
    notify({ status: 'saving', error: null });
    let response;
    try {
      response = (api.save ?? api.saveDraft).call(api, document.projectId, document, revision);
    } catch (error) {
      response = Promise.reject(error);
    }
    saving = (async () => {
      try {
        const envelope = await response;
        checkEnvelope(envelope, document.projectId);
        if (session !== generation || disposed) return;
        notify({
          draftRevision: envelope.draftRevision, publishedRevision: envelope.publishedRevision,
          dirty: version !== editVersion, status: version === editVersion ? 'saved' : 'unsaved', error: null, recovery: null,
        });
        cacheSafely();
      } catch (error) {
        if (session === generation && !disposed) setFailure(error);
        throw error;
      } finally {
        saving = null;
      }
    })();
    await saving;
    if (!disposed && state.dirty && session === generation && (!locked || internal)) return flush(internal);
    return snapshot();
  }

  async function switchProject(request, { published = false, projectId } = {}) {
    ensureActive();
    if ((operation || locked) && !loading) throw new Error('A project operation is in progress');
    cancelTimer();
    locked = true;
    let session = generation;
    let requestStarted = false;
    try {
      // Reload may resolve a conflict, but the unsaved recovery is retained.
      if (state.dirty && !(state.status === 'conflict' && !published && state.document?.projectId === projectId)) await flush(true);
      if (disposed) return snapshot();
      session = ++generation;
      loading = true;
      notify({ status: 'loading', error: null });
      operation = request;
      requestStarted = true;
      const envelope = await request();
      checkEnvelope(envelope, projectId);
      if (session !== generation || disposed) return snapshot();
      const rawRecovery = !published && storage?.getItem(`${storageKey}:${envelope.document.projectId}`);
      const recovery = rawRecovery ? JSON.parse(rawRecovery) : null;
      if (recovery) validateProject(recovery.document);
      notify({ ...envelope, document: clone(envelope.document), status: 'saved', dirty: false, published,
        recovery: recovery?.dirty ? recovery : null, error: null });
      if (!published && !recovery?.dirty) cacheSafely();
      return snapshot();
    } catch (error) {
      if (session !== generation || disposed) return snapshot();
      if (requestStarted && !published && (error.code === 'OFFLINE' || error instanceof TypeError)) {
        const raw = storage?.getItem(`${storageKey}:${projectId}`);
        if (raw) {
          try {
            const recovery = JSON.parse(raw);
            checkEnvelope(recovery, projectId);
            notify({
              document: clone(recovery.document), draftRevision: recovery.draftRevision,
              publishedRevision: recovery.publishedRevision, dirty: Boolean(recovery.dirty),
              published: false, recovery,
            });
          } catch (recoveryError) {
            setFailure(recoveryError);
            throw recoveryError;
          }
        }
      }
      if (!disposed && generation === session) setFailure(error);
      throw error;
    } finally {
      if (session === generation) {
        operation = null;
        locked = false;
        loading = false;
      }
    }
  }

  async function revisionOperation(method) {
    ensureActive();
    if (!state.document || state.published) throw new Error('Load an editable project first');
    if (operation || locked) throw new Error('A project operation is in progress');
    cancelTimer();
    locked = true;
    const session = generation;
    try {
      if (method === 'publish') await flush(true);
      else if (saving) await saving;
    } catch (error) {
      locked = false;
      throw error;
    }
    if (disposed || generation !== session) {
      locked = false;
      return snapshot();
    }
    const id = state.document.projectId;
    const request = () => api[method](id, { draftRevision: state.draftRevision, publishedRevision: state.publishedRevision });
    operation = request;
    notify({ status: method === 'publish' ? 'publishing' : 'discarding', error: null });
    try {
      const envelope = await request();
      checkEnvelope(envelope, id);
      if (disposed || generation !== session) return snapshot();
      notify({ ...envelope, document: clone(envelope.document), status: 'saved', dirty: false, error: null, recovery: null });
      cacheSafely();
      return snapshot();
    } catch (error) {
      if (!disposed && generation === session) setFailure(error);
      throw error;
    } finally {
      operation = null;
      locked = false;
    }
  }

  return {
    get state() { return snapshot(); },
    get document() { return clone(state.document); },
    async initialize(projectId) {
      ensureActive();
      if (state.document || operation || locked) throw new Error('A project is already loaded or loading');
      locked = true;
      notify({ status: 'loading', error: null });
      let selected;
      try {
        const { projects } = await api.list();
        if (disposed) return snapshot();
        if (!Array.isArray(projects) || projects.some(project =>
          !project || typeof project.projectId !== 'string' || !project.projectId ||
          !Number.isSafeInteger(project.publishedRevision) || project.publishedRevision < 0)) {
          throw new Error('Project server returned an invalid project list');
        }
        selected = projectId ? projects.find(project => project.projectId === projectId)
          : projects.find(project => project.projectId === 'default')
            ?? projects.find(project => project.publishedRevision > 0) ?? projects[0];
        if (!selected && projectId) throw Object.assign(new Error('Requested project not found'), { status: 404 });
        if (!selected) {
          notify({ status: 'empty', error: null });
          return snapshot();
        }
      } catch (error) {
        if (!disposed) setFailure(error);
        throw error;
      } finally {
        locked = false;
      }
      if (disposed) return snapshot();
      return this.load(selected.projectId, { published: selected.publishedRevision > 0 });
    },
    update,
    load: (id, { published = false } = {}) => switchProject(
      () => (api.load ?? api.get).call(api, id, { published }), { published, projectId: id }),
    create: document => {
      validateProject(document);
      return switchProject(() => api.create(document), { projectId: document.projectId });
    },
    flush: () => flush(),
    async configureMonitoring(settings) {
      ensureActive();
      if (!state.document) throw new Error('Load a project before configuring monitoring');
      if (operation || locked) throw new Error('A project operation is in progress');
      const session = generation;
      const applied = await api.configureMonitoring(state.document.projectId, settings);
      if (disposed || generation !== session) return snapshot();
      const document = { ...state.document, ...applied };
      validateProject(document);
      notify({ document });
      if (!state.published) cacheSafely();
      return snapshot();
    },
    publish: () => revisionOperation('publish'),
    discard: () => revisionOperation('discard'),
    subscribe(listener) {
      ensureActive();
      listeners.add(listener);
      listener(snapshot());
      return () => listeners.delete(listener);
    },
    getRecovery(id) {
      const raw = storage?.getItem(`${storageKey}:${id}`);
      if (!raw) return null;
      const entry = JSON.parse(raw);
      validateProject(entry.document);
      if (entry.document.projectId !== id) throw new Error('Recovery project ID mismatch');
      return entry.dirty ? entry : null;
    },
    recover(id) {
      ensureActive();
      if (state.document?.projectId !== id || state.published) throw new Error('Load the draft before recovering local edits');
      const recovery = this.getRecovery(id);
      if (!recovery) throw new Error('No local recovery exists');
      if (recovery.draftRevision !== state.draftRevision) {
        const error = new Error('Recovery was based on a different revision; save it as a copy');
        error.status = 412;
        notify({ status: 'conflict', error });
        throw error;
      }
      return update(recovery.document);
    },
    async saveAsCopy({ projectId, name } = {}) {
      ensureActive();
      if (!state.document) throw new Error('No project loaded');
      if (!projectId || projectId === state.document.projectId) throw new Error('A new project ID is required');
      const source = state.dirty ? state.document : (state.recovery?.document ?? state.document);
      const document = migrateProject({ ...clone(source), projectId, name: name ?? `${source.name} (copy)` });
      // Keep the conflicted original cached until the copy is durably created.
      if (operation || saving || locked) throw new Error('A project operation is in progress');
      cancelTimer();
      locked = true;
      const session = generation;
      notify({ status: 'copying', error: null });
      try {
        const envelope = await api.create(document);
        checkEnvelope(envelope, projectId);
        if (disposed || generation !== session) return snapshot();
        generation++;
        notify({ ...envelope, document: clone(envelope.document), status: 'saved', dirty: false, published: false, error: null, recovery: null });
        cacheSafely();
        return snapshot();
      } catch (error) {
        if (!disposed) setFailure(error);
        throw error;
      } finally {
        locked = false;
      }
    },
    dispose() {
      cancelTimer();
      disposed = true;
      generation++;
      listeners.clear();
    },
  };
}
