export const BRIDGE_PROTOCOL = 'mylowpolyhouse-ha';
export const BRIDGE_VERSION = 1;
export const MAX_MESSAGE_BYTES = 1024 * 1024;

export function providerError(code, message) {
  return Object.assign(new Error(message), { code });
}

export function exactOrigin(value) {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.origin !== value) {
    throw providerError('INVALID_ORIGIN', 'An exact HTTP(S) origin is required');
  }
  return url.origin;
}

export function trustedParentOrigin({ parentOrigin, referrer = '', allowedParentOrigins }) {
  const referrerOrigin = referrer ? new URL(referrer).origin : null;
  const origin = exactOrigin(parentOrigin ?? referrerOrigin);
  if (referrerOrigin && referrerOrigin !== origin) {
    throw providerError('PARENT_ORIGIN_MISMATCH', 'Parent origin does not match the document referrer');
  }
  if (!Array.isArray(allowedParentOrigins) ||
      !allowedParentOrigins.map(exactOrigin).includes(origin)) {
    throw providerError('PARENT_ORIGIN_DENIED', 'Parent origin is not allowed by this server');
  }
  return origin;
}

export function envelope(sessionId, type, requestId, payload = {}) {
  return { protocol: BRIDGE_PROTOCOL, version: BRIDGE_VERSION, sessionId, type, requestId, payload };
}

export function isEnvelope(message) {
  if (!message || message.protocol !== BRIDGE_PROTOCOL || message.version !== BRIDGE_VERSION ||
      typeof message.sessionId !== 'string' || !message.sessionId || message.sessionId.length > 128 ||
      typeof message.requestId !== 'string' || !message.requestId || message.requestId.length > 128 ||
      typeof message.type !== 'string' || !message.payload || typeof message.payload !== 'object' ||
      Array.isArray(message.payload)) return false;
  try {
    return JSON.stringify(message).length <= MAX_MESSAGE_BYTES;
  } catch {
    return false;
  }
}

export function validateIds(ids) {
  if (!Array.isArray(ids) || ids.length > 10000 ||
      ids.some(id => typeof id !== 'string' || !/^[a-z_][a-z0-9_]*\.[a-z0-9_]+$/.test(id))) {
    throw providerError('INVALID_ENTITY_IDS', 'Expected an array of Home Assistant entity IDs');
  }
  return [...new Set(ids)];
}

export function filterEntities(entities, filter = {}) {
  if (Array.isArray(filter)) filter = { ids: filter };
  if (typeof filter === 'string') filter = { search: filter };
  const ids = filter.ids ? new Set(validateIds(filter.ids)) : null;
  const domains = filter.domains ? new Set(filter.domains) : null;
  const search = String(filter.search ?? '').toLowerCase();
  return Object.fromEntries(Object.entries(entities).filter(([id, entity]) =>
    (!ids || ids.has(id)) && (!domains || domains.has(id.split('.')[0])) &&
    (!search || `${id} ${entity?.attributes?.friendly_name ?? ''}`.toLowerCase().includes(search))));
}

export function validateService(command) {
  if (!command || !/^[a-z_][a-z0-9_]*$/.test(command.domain ?? '') ||
      !/^[a-z_][a-z0-9_]*$/.test(command.service ?? '') ||
      (command.serviceData !== undefined && (!command.serviceData ||
        typeof command.serviceData !== 'object' || Array.isArray(command.serviceData)))) {
    throw providerError('INVALID_SERVICE', 'Expected domain, service and an object serviceData');
  }
  return { domain: command.domain, service: command.service, serviceData: command.serviceData ?? {} };
}
