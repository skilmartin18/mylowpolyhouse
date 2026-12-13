import { ProjectError } from './project-repository.js';

async function readBytes(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new ProjectError(413, 'payload_too_large', `Request exceeds ${limit} bytes`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function jsonBody(req) {
  try { return JSON.parse((await readBytes(req, 10 * 1024 * 1024)).toString('utf8')); }
  catch (error) { if (error instanceof SyntaxError) throw new ProjectError(400, 'invalid_json', 'Invalid JSON body'); throw error; }
}

export function createProjectRoutes({ repository, sendJson }) {
  return async function projectRoutes(req, res, pathname) {
    if (!(pathname === '/api/projects' || pathname.startsWith('/api/projects/') ||
      pathname === '/api/assets' || pathname.startsWith('/api/assets/'))) return false;
    try {
      let payload;
      if (pathname === '/api/projects') {
        if (req.method === 'GET') payload = await repository.list();
        else if (req.method === 'POST') {
          const body = await jsonBody(req);
          payload = await repository.create(body?.document ?? body);
        }
      } else if (pathname === '/api/assets' && req.method === 'POST') {
        const type = req.headers['content-type']?.split(';')[0];
        if (type === 'application/json') {
          const body = await jsonBody(req);
          if (typeof body?.data !== 'string' || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(body.data)) {
            throw new ProjectError(400, 'invalid_asset_data', 'Expected base64 data, mediaType and optional name');
          }
          payload = { asset: await repository.uploadAsset(Buffer.from(body.data, 'base64'), body) };
        } else payload = { asset: await repository.uploadAsset(await readBytes(req, repository.limits.maxAssetBytes), { mediaType: type }) };
      } else if (pathname.startsWith('/api/assets/') && req.method === 'GET') {
        const asset = await repository.readAsset(pathname.slice('/api/assets/'.length));
        res.writeHead(200, { 'Content-Type': asset.mediaType, 'Content-Length': asset.size,
          'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff',
          'Access-Control-Allow-Origin': '*', ETag: `"${asset.id}"` });
        res.end(asset.bytes);
        return true;
      } else {
        const match = /^\/api\/projects\/([^/]+)\/(draft|published|publish|discard-draft|revisions|monitoring)$/.exec(pathname);
        if (match) {
          const [, id, action] = match;
          if (req.method === 'GET' && (action === 'draft' || action === 'published')) payload = await repository.load(id, { published: action === 'published' });
          if (req.method === 'GET' && action === 'revisions') payload = await repository.revisions(id);
          if (req.method === 'PUT' && action === 'monitoring') payload = await repository.configureMonitoring(id, await jsonBody(req));
          if (req.method === 'PUT' && action === 'draft') {
            const header = req.headers['if-match'];
            if (!header) throw new ProjectError(428, 'revision_required', 'If-Match: "<draftRevision>" required');
            if (!/^"[1-9][0-9]*"$/.test(header)) throw new ProjectError(400, 'invalid_revision', 'If-Match must be a quoted integer revision');
            const revision = Number(header.slice(1, -1));
            if (!Number.isSafeInteger(revision)) throw new ProjectError(400, 'invalid_revision', 'If-Match revision is outside the supported integer range');
            const body = await jsonBody(req);
            payload = await repository.save(id, body?.document ?? body, revision);
          }
          if (req.method === 'POST' && action === 'publish') payload = await repository.publish(id, await jsonBody(req));
          if (req.method === 'POST' && action === 'discard-draft') payload = await repository.discard(id, await jsonBody(req));
          if (payload?.document) res.setHeader('ETag', `"${action === 'published' ? payload.publishedRevision : payload.draftRevision}"`);
        }
      }
      if (!payload) throw new ProjectError(405, 'method_not_allowed', 'Unsupported project route or method');
      if (payload.document && !res.hasHeader('ETag')) res.setHeader('ETag', `"${payload.draftRevision}"`);
      sendJson(res, req.method === 'POST' && (pathname === '/api/projects' || pathname === '/api/assets') ? 201 : 200, payload);
    } catch (error) {
      if (error instanceof ProjectError) sendJson(res, error.statusCode, { error: { code: error.code, message: error.message, ...error.details } });
      else {
        console.error('Project persistence operation failed:', error);
        sendJson(res, 500, { error: { code: 'persistence_failed', message: 'Project storage failed; local changes have not been saved' } });
      }
    }
    return true;
  };
}
