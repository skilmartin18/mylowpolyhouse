export async function fetchServerHealth(baseUrl = '') {
  try {
    const res = await fetch(`${baseUrl}/api/health`, { cache: 'no-store' });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function fetchServerLayout(baseUrl = '') {
  try {
    const res = await fetch(`${baseUrl}/api/layout`, { cache: 'no-store' });
    if (res.status === 204 || res.status === 404) return null;
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function saveServerLayout(layout, { baseUrl = '', token = '' } = {}) {
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${baseUrl}/api/layout`, {
      method: 'PUT',
      headers,
      body: JSON.stringify(layout),
    });
    if (!res.ok) return { ok: false, status: res.status };
    return await res.json();
  } catch {
    return { ok: false, offline: true };
  }
}

export async function fetchServerLocation(baseUrl = '') {
  try {
    const res = await fetch(`${baseUrl}/api/location`, { cache: 'no-store' });
    if (res.status === 204 || res.status === 404) return null;
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function saveServerLocation({ lat, lon }, { baseUrl = '', token = '' } = {}) {
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${baseUrl}/api/location`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ lat, lon }),
    });
    return { ok: res.ok };
  } catch {
    return { ok: false, offline: true };
  }
}

export async function fetchHaConfig(baseUrl = '') {
  const res = await fetch(`${baseUrl}/api/ha/config`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Could not read Home Assistant configuration (HTTP ${res.status}).`);
  return res.json();
}

export async function saveHaConfig({ url, token }, { baseUrl = '', editorToken = '' } = {}) {
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (editorToken) headers.Authorization = `Bearer ${editorToken}`;
    const res = await fetch(`${baseUrl}/api/ha/config`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ url, token }),
    });
    return await res.json();
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

export async function fetchHaStates(entityIds = null, baseUrl = '') {
  try {
    const qs = Array.isArray(entityIds) && entityIds.length
      ? `?ids=${encodeURIComponent(entityIds.join(','))}`
      : '';
    const res = await fetch(`${baseUrl}/api/ha/states${qs}`, { cache: 'no-store' });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function fetchHaWeather(entityId = '', baseUrl = '') {
  try {
    const qs = entityId ? `?entity=${encodeURIComponent(entityId)}` : '';
    const res = await fetch(`${baseUrl}/api/ha/weather${qs}`, { cache: 'no-store' });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function callHaService(domain, service, serviceData = {}, { baseUrl = '', editorToken = '' } = {}) {
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (editorToken) headers.Authorization = `Bearer ${editorToken}`;
    const res = await fetch(`${baseUrl}/api/ha/service`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ domain, service, serviceData }),
    });
    return await res.json();
  } catch (err) {
    return { ok: false, error: err.message };
  }
}
