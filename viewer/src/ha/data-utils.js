export function finiteNumber(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (typeof value === 'string' && !value.trim()) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function timestamp(value) {
  if (value == null || value === '') return null;
  const ms = typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

export function entityMap(entities) {
  if (entities instanceof Map) return Object.fromEntries(entities);
  if (Array.isArray(entities)) {
    return Object.fromEntries(entities.map(entity => [entity.entity_id ?? entity.entityId ?? entity.id, entity])
      .filter(([id]) => typeof id === 'string'));
  }
  return entities && typeof entities === 'object' ? entities : {};
}

export function entityAvailable(entity) {
  return Boolean(entity) && entity.available !== false
    && entity.availability !== 'unavailable'
    && !['unknown', 'unavailable', '', null, undefined].includes(entity.state);
}

const dateFormatters = new Map();

export function localDate(value, timeZone = 'UTC') {
  if (!dateFormatters.has(timeZone)) {
    dateFormatters.set(timeZone, new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    }));
    if (dateFormatters.size > 32) dateFormatters.delete(dateFormatters.keys().next().value);
  }
  const parts = dateFormatters.get(timeZone).formatToParts(new Date(value));
  const part = type => parts.find(item => item.type === type).value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export function connectionStatus(provider) {
  const status = provider?.getConnectionStatus?.() ?? 'unknown';
  return typeof status === 'string' ? status : status.status ?? status.state ?? 'unknown';
}
