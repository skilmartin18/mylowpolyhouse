import { validateProject } from '../../../shared/project-document.js';

export class ProjectApiError extends Error {
  constructor(message, { status = 0, code = 'OFFLINE', details = null } = {}) {
    super(message);
    this.name = 'ProjectApiError';
    this.status = status;
    this.statusCode = status;
    this.code = code;
    this.details = details;
  }
}

/** Editor credentials remain in this closure, never storage or project data. */
export function createProjectApi({ baseUrl = '', token = '', fetchImpl = globalThis.fetch } = {}) {
  let editorToken = token;
  const root = baseUrl.replace(/\/+$/, '');
  const projectPath = id => `/api/projects/${encodeURIComponent(id)}`;

  async function request(path, { method = 'GET', body, headers = {}, raw = false } = {}) {
    const requestHeaders = { ...headers };
    if (editorToken) requestHeaders.Authorization = `Bearer ${editorToken}`;
    if (body !== undefined && !raw) requestHeaders['Content-Type'] = 'application/json';
    let response;
    try {
      response = await fetchImpl(`${root}${path}`, {
        method, cache: 'no-store', headers: requestHeaders,
        ...(body === undefined ? {} : { body: raw ? body : JSON.stringify(body) }),
      });
    } catch (error) {
      throw new ProjectApiError(`Could not reach project server: ${error.message}`);
    }
    if (!response.ok) {
      const contentType = response.headers ? response.headers.get('content-type') : 'application/json';
      const payload = contentType?.includes('application/json') ? await response.json() : null;
      const error = payload?.error;
      throw new ProjectApiError(typeof error === 'string' ? error : error?.message ?? `HTTP ${response.status}`, {
        status: response.status, code: payload?.code ?? error?.code ?? 'REQUEST_FAILED',
        details: payload?.details ?? error?.details ?? (typeof error === 'object' ? error : null),
      });
    }
    return response.json();
  }

  const load = (id, { published = false } = {}) => request(`${projectPath(id)}/${published ? 'published' : 'draft'}`);
  function saveDraft(id, document, draftRevision) {
    validateProject(document);
    return request(`${projectPath(id)}/draft`, {
      method: 'PUT', body: document, headers: { 'If-Match': `"${draftRevision}"` },
    });
  }
  const getDraft = id => load(id);
  const getPublished = id => load(id, { published: true });

  async function uploadAsset(input, { contentType, mediaType, name = '' } = {}) {
    const encoded = typeof input?.data === 'string';
    const assetName = name || (encoded ? input.name : '') || '';
    const payload = await request('/api/assets', encoded ? {
      method: 'POST',
      body: { data: input.data, mediaType: mediaType ?? contentType ?? input.mediaType, ...(assetName ? { name: assetName } : {}) },
    } : {
      method: 'POST', raw: true, body: input,
      headers: { 'Content-Type': mediaType ?? contentType ?? input?.type ?? 'application/octet-stream' },
    });
    return assetName ? { ...payload.asset, name: assetName } : payload.asset;
  }

  return {
    setToken(value) { editorToken = String(value ?? ''); },
    health: () => request('/api/health'),
    list: () => request('/api/projects'),
    create(document) {
      validateProject(document);
      return request('/api/projects', { method: 'POST', body: document });
    },
    get: load,
    load,
    getDraft,
    getPublished,
    readDraft: getDraft,
    readPublished: getPublished,
    save: saveDraft,
    saveDraft,
    putDraft: saveDraft,
    configureMonitoring: (id, settings) => request(`${projectPath(id)}/monitoring`, { method: 'PUT', body: settings }),
    publish: (id, revisions) => request(`${projectPath(id)}/publish`, { method: 'POST', body: revisions }),
    discard: (id, revisions) => request(`${projectPath(id)}/discard-draft`, { method: 'POST', body: revisions }),
    revisions: id => request(`${projectPath(id)}/revisions`),
    uploadAsset,
    uploadAssetBase64: (data, options = {}) => uploadAsset({ data }, options),
    assetUrl: id => `${root}/api/assets/${encodeURIComponent(id)}`,
    async getAsset(id) {
      let response;
      try {
        response = await fetchImpl(`${root}/api/assets/${encodeURIComponent(id)}`, { cache: 'no-store' });
      } catch (error) {
        throw new ProjectApiError(`Could not reach asset server: ${error.message}`);
      }
      if (!response.ok) throw new ProjectApiError(`Asset unavailable (HTTP ${response.status})`, { status: response.status, code: 'ASSET_UNAVAILABLE' });
      return response.arrayBuffer();
    },
  };
}
