import http from 'node:http';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { timingSafeEqual } from 'node:crypto';
import { gzip } from 'node:zlib';
import { promisify } from 'node:util';
import { createProjectRepository, ProjectError } from './project-repository.js';
import { createProjectRoutes } from './project-routes.js';
import { createHaWebSocketRoutes } from './ha-websocket.js';
import { legacyPublishedLayout } from '../shared/project-document.js';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
};

const MAX_BODY_BYTES = 10 * 1024 * 1024; // 10 MB
const compress = promisify(gzip);

function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, PUT, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, If-Match');
  res.setHeader('Access-Control-Expose-Headers', 'ETag');
}

function sendJson(res, status, payload) {
  setCors(res);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      const err = new Error('Payload too large');
      err.statusCode = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return JSON.parse(raw);
}

async function atomicWriteJson(filePath, data) {
  await mkdir(resolve(filePath, '..'), { recursive: true });
  const tmpPath = `${filePath}.${Date.now()}.tmp`;
  await writeFile(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  await rename(tmpPath, filePath);
}

async function serveFile(req, res, filePath, { immutable = false } = {}) {
  try {
    const info = await stat(filePath);
    if (!info.isFile()) return false;
    const content = await readFile(filePath);
    const mime = MIME_TYPES[extname(filePath).toLowerCase()] ?? 'application/octet-stream';
    const acceptsGzip = (req.headers['accept-encoding'] ?? '').split(',').some(value => {
      const [encoding, ...parameters] = value.trim().split(';');
      const quality = parameters.find(parameter => parameter.trim().startsWith('q='));
      return encoding === 'gzip' && (quality === undefined || Number(quality.trim().slice(2)) > 0);
    });
    const compressed = acceptsGzip && content.length >= 1024 && /^(text\/|application\/json|image\/svg\+xml)/.test(mime);
    const body = compressed ? await compress(content) : content;
    setCors(res);
    res.writeHead(200, {
      'Content-Type': mime,
      'Content-Length': body.length,
      'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
      'Vary': 'Accept-Encoding',
      ...(compressed ? { 'Content-Encoding': 'gzip' } : {}),
    });
    res.end(body);
    return true;
  } catch {
    return false;
  }
}

export function createAppServer({
  dataDir = resolve('data'),
  distDir = resolve('viewer/dist'),
  haDir = resolve('homeassistant'),
  editorToken = process.env.EDITOR_TOKEN || '',
  haProxyToken = process.env.HA_PROXY_TOKEN || editorToken,
  allowedParentOrigins = (process.env.HA_ALLOWED_ORIGINS || '').split(',').map(origin => origin.trim()).filter(Boolean),
  allowInsecureDevelopment = process.env.ALLOW_INSECURE_DEVELOPMENT === 'true',
  revisionLimit = 20,
  maxAssetBytes = 25 * 1024 * 1024,
  haUrlEnv = process.env.HA_URL || '',
  haTokenEnv = process.env.HA_TOKEN || '',
} = {}) {
  if (!Array.isArray(allowedParentOrigins)) throw new TypeError('HA_ALLOWED_ORIGINS must contain exact HTTP(S) origins');
  const trustedParentOrigins = [...new Set(allowedParentOrigins.map(origin => {
    const url = new URL(origin);
    if (!['http:', 'https:'].includes(url.protocol) || url.origin !== origin) {
      throw new TypeError('HA_ALLOWED_ORIGINS must contain exact HTTP(S) origins without paths or credentials');
    }
    return url.origin;
  }))];
  const locationPath = join(dataDir, 'location.json');
  const haConfigPath = join(dataDir, 'ha-config.json');

  async function readHaConfig() {
    if (haUrlEnv && haTokenEnv) {
      return { url: haUrlEnv.replace(/\/+$/, ''), token: haTokenEnv };
    }
    try {
      const saved = JSON.parse(await readFile(haConfigPath, 'utf8'));
      if (saved?.url && saved?.token) {
        return { url: String(saved.url).replace(/\/+$/, ''), token: String(saved.token) };
      }
    } catch {}
    return null;
  }

  function isAuthorized(req) {
    if (!haProxyToken) {
      if (!allowInsecureDevelopment || process.env.NODE_ENV === 'production') return false;
      const loopback = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
      if (!loopback.has(req.socket.remoteAddress)) return false;
      const host = req.headers.host ?? '';
      if (!/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host)) return false;
      if (req.headers.origin && req.headers.origin !== `http://${host}` && req.headers.origin !== `https://${host}`) return false;
      return true;
    }
    const auth = req.headers.authorization || '';
    const expected = Buffer.from(`Bearer ${haProxyToken}`);
    const actual = Buffer.from(auth);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  }

  const repository = createProjectRepository({ dataDir, revisionLimit, maxAssetBytes });
  const projectRoutes = createProjectRoutes({ repository, sendJson });
  const haRoutes = createHaWebSocketRoutes({ readConfig: readHaConfig, isAuthorized });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    let pathname;
    try { pathname = decodeURIComponent(url.pathname); }
    catch {
      sendJson(res, 400, { error: { code: 'invalid_path', message: 'Malformed URL encoding' } });
      return;
    }

    if (req.method === 'OPTIONS') {
      setCors(res);
      res.writeHead(204);
      res.end();
      return;
    }

    // ---- REST API ----
    setCors(res);
    if (await projectRoutes(req, res, pathname)) return;
    if (await haRoutes(req, res, url)) return;
    if (pathname === '/api/health' && req.method === 'GET') {
      try {
        let publishedRevision = 0;
        let updatedAt = null;
        const defaultProject = { exists: false, published: false, draftRevision: null, publishedRevision: 0 };
        try {
          const metadata = await repository.metadata('default');
          publishedRevision = metadata.publishedRevision;
          updatedAt = metadata.publishedAt;
          Object.assign(defaultProject, { exists: true, published: publishedRevision > 0,
            draftRevision: metadata.draftRevision, publishedRevision });
        }
        catch (error) { if (!(error instanceof ProjectError) || error.statusCode !== 404) throw error; }
        sendJson(res, 200, { ok: true, updatedAt, publishedRevision,
          allowedParentOrigins: trustedParentOrigins,
          editable: true,
          editorConfigured: true, tokenRequired: false, haProxyTokenRequired: Boolean(haProxyToken), defaultProject,
          capabilities: { projects: true, editing: true, publication: true, assets: true, editorAuthorizationRequired: false },
          limits: repository.limits });
      } catch (error) {
        console.error('Project health check failed:', error);
        sendJson(res, 503, { ok: false, error: 'Project storage unavailable' });
      }
      return;
    }

    if (pathname === '/api/layout') {
      if (req.method === 'GET') {
        try {
          const published = await repository.load('default', { published: true });
          res.setHeader('ETag', `"${published.publishedRevision}"`);
          sendJson(res, 200, legacyPublishedLayout(published.document));
        } catch (error) {
          if (error instanceof ProjectError && error.statusCode === 404) {
            setCors(res);
            res.writeHead(204);
            res.end();
          } else {
            console.error('Published project read failed:', error);
            sendJson(res, 500, { error: 'Published project storage unavailable' });
          }
        }
        return;
      }
      if (req.method === 'PUT') {
        sendJson(res, 410, { error: { code: 'legacy_write_removed',
          message: 'PUT /api/layout is retired. Save /api/projects/:id/draft with If-Match, then explicitly publish.' } });
        return;
      }
    }

    if (pathname === '/api/location') {
      if (req.method === 'GET') {
        try {
          const text = await readFile(locationPath, 'utf8');
          setCors(res);
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(text);
        } catch {
          setCors(res);
          res.writeHead(204);
          res.end();
        }
        return;
      }
      if (req.method === 'PUT') {
        try {
          const body = await readJsonBody(req);
          if (!body || !Number.isFinite(body.lat) || !Number.isFinite(body.lon)) {
            sendJson(res, 400, { error: 'Invalid lat/lon payload' });
            return;
          }
          await atomicWriteJson(locationPath, { lat: body.lat, lon: body.lon });
          sendJson(res, 200, { ok: true });
        } catch (err) {
          sendJson(res, err.statusCode || 400, { error: err.message });
        }
        return;
      }
    }

    // ---- Home Assistant Direct Proxy API ----
    if (pathname === '/api/ha/config') {
      if (req.method === 'GET') {
        const cfg = await readHaConfig();
        sendJson(res, 200, { configured: Boolean(cfg), url: cfg?.url ?? '' });
        return;
      }
      if (req.method === 'PUT') {
        if (!isAuthorized(req)) {
          sendJson(res, 401, {
            code: 'HA_PROXY_UNAUTHORIZED',
            error: 'This application blocked the request before contacting Home Assistant. Enter the server HA_PROXY_TOKEN in Settings > HA proxy access first; it is separate from your Home Assistant access token. For localhost development only, start the API with ALLOW_INSECURE_DEVELOPMENT=true.',
          });
          return;
        }
        try {
          const body = await readJsonBody(req);
          const cleanUrl = String(body?.url ?? '').trim().replace(/\/+$/, '');
          const cleanToken = String(body?.token ?? '').trim();
          if (!cleanUrl && !cleanToken) {
            await atomicWriteJson(haConfigPath, { url: '', token: '' });
            sendJson(res, 200, { ok: true, configured: false, url: '' });
            return;
          }
          if (!cleanUrl || !cleanToken) {
            sendJson(res, 400, { error: 'Both Home Assistant URL and Long-Lived Access Token are required.' });
            return;
          }
          await atomicWriteJson(haConfigPath, { url: cleanUrl, token: cleanToken });
          sendJson(res, 200, { ok: true, configured: true, url: cleanUrl });
        } catch (err) {
          sendJson(res, err.statusCode || 400, { error: err.message });
        }
        return;
      }
    }

    if (pathname === '/api/ha/states' && req.method === 'GET') {
      const cfg = await readHaConfig();
      if (!cfg) {
        sendJson(res, 200, { configured: false, states: {} });
        return;
      }
      try {
        const haRes = await fetch(`${cfg.url}/api/states`, {
          headers: { Authorization: `Bearer ${cfg.token}` },
        });
        if (!haRes.ok) {
          sendJson(res, 502, { error: `Home Assistant returned HTTP ${haRes.status}` });
          return;
        }
        const list = await haRes.json();
        const filterParam = url.searchParams.get('ids');
        const filterSet = filterParam ? new Set(filterParam.split(',').map(s => s.trim()).filter(Boolean)) : null;
        const states = {};
        for (const item of list) {
          if (!item?.entity_id) continue;
          if (filterSet && !filterSet.has(item.entity_id)) continue;
          states[item.entity_id] = item;
        }
        sendJson(res, 200, { configured: true, states });
      } catch (err) {
        sendJson(res, 502, { error: `Could not reach Home Assistant: ${err.message}` });
      }
      return;
    }

    if (pathname === '/api/ha/weather' && req.method === 'GET') {
      const cfg = await readHaConfig();
      if (!cfg) {
        sendJson(res, 200, { configured: false, weather: null });
        return;
      }
      try {
        const requestedId = url.searchParams.get('entity')?.trim() || '';
        const allRes = await fetch(`${cfg.url}/api/states`, {
          headers: { Authorization: `Bearer ${cfg.token}` },
        });
        if (!allRes.ok) {
          sendJson(res, 502, { error: `Home Assistant returned HTTP ${allRes.status}` });
          return;
        }
        const allStates = await allRes.json();
        const byId = new Map(allStates.filter(s => s?.entity_id).map(s => [s.entity_id, s]));

        let entity = requestedId ? byId.get(requestedId) : null;
        if (!entity) entity = byId.get('weather.openweathermap') ?? null;
        if (!entity) entity = allStates.find(item => item?.entity_id?.startsWith('weather.')) ?? null;
        const entityId = entity?.entity_id ?? requestedId;

        const numState = id => {
          const s = byId.get(id);
          if (!s) return null;
          const n = Number(s.state);
          return Number.isFinite(n) ? n : null;
        };
        const strState = id => {
          const s = byId.get(id);
          if (!s || s.state === 'unknown' || s.state === 'unavailable') return null;
          return String(s.state);
        };

        const owmCondition = strState('sensor.openweathermap_condition');
        const owmWeatherDesc = strState('sensor.openweathermap_weather');
        const owmTemp = numState('sensor.openweathermap_temperature');
        const owmApparent = numState('sensor.openweathermap_apparent_temperature');
        const owmHumidity = numState('sensor.openweathermap_humidity');
        const owmCloudCoverage = numState('sensor.openweathermap_cloud_coverage');
        const owmRainIntensity = numState('sensor.openweathermap_rain_intensity');
        const owmWindSpeed = numState('sensor.openweathermap_wind_speed');
        const owmUvIndex = numState('sensor.openweathermap_uv_index');
        const tempUnit = byId.get('sensor.openweathermap_temperature')?.attributes?.unit_of_measurement
          ?? entity?.attributes?.temperature_unit
          ?? '°C';

        if (!entity && owmTemp === null && !owmCondition) {
          sendJson(res, 200, { configured: true, weather: null });
          return;
        }

        let forecast = Array.isArray(entity?.attributes?.forecast) ? entity.attributes.forecast : [];
        if (!forecast.length && entityId && entity) {
          for (const fcType of ['daily', 'twice_daily', 'hourly']) {
            try {
              const fcRes = await fetch(`${cfg.url}/api/services/weather/get_forecasts?return_response=true`, {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${cfg.token}`,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({ entity_id: entityId, type: fcType }),
              });
              if (fcRes.ok) {
                const fcJson = await fcRes.json();
                const serviceResponse = fcJson?.service_response ?? fcJson;
                const entry = serviceResponse?.[entityId];
                if (Array.isArray(entry?.forecast) && entry.forecast.length) {
                  if (fcType === 'daily') {
                    forecast = entry.forecast;
                  } else {
                    const byDay = new Map();
                    for (const slot of entry.forecast) {
                      const dayKey = String(slot.datetime ?? '').slice(0, 10);
                      if (!dayKey) continue;
                      const prev = byDay.get(dayKey);
                      const t = Number(slot.temperature);
                      const tl = Number.isFinite(slot.templow) ? slot.templow : t;
                      if (!prev) {
                        byDay.set(dayKey, {
                          datetime: slot.datetime,
                          condition: slot.condition,
                          temperature: Number.isFinite(t) ? t : null,
                          templow: Number.isFinite(tl) ? tl : null,
                          precipitation: slot.precipitation ?? null,
                        });
                      } else {
                        if (Number.isFinite(t) && (prev.temperature === null || t > prev.temperature)) prev.temperature = t;
                        if (Number.isFinite(tl) && (prev.templow === null || tl < prev.templow)) prev.templow = tl;
                      }
                    }
                    forecast = [...byDay.values()];
                  }
                  break;
                }
              }
            } catch {}
          }
        }
        const todayFc = forecast[0] ?? null;
        sendJson(res, 200, {
          configured: true,
          weather: {
            entityId: entityId || 'weather.openweathermap',
            friendlyName: entity?.attributes?.friendly_name ?? 'OpenWeatherMap',
            state: entity?.state ?? owmCondition ?? 'sunny',
            description: owmWeatherDesc,
            temperature: owmTemp ?? entity?.attributes?.temperature ?? null,
            apparentTemperature: owmApparent,
            unit: tempUnit,
            humidity: owmHumidity ?? entity?.attributes?.humidity ?? null,
            cloudCoverage: owmCloudCoverage,
            rainIntensity: owmRainIntensity,
            windSpeed: owmWindSpeed ?? entity?.attributes?.wind_speed ?? null,
            uvIndex: owmUvIndex,
            minTemp: todayFc?.templow ?? null,
            maxTemp: todayFc?.temperature ?? null,
            forecast: forecast.slice(0, 5).map(item => ({
              datetime: item.datetime ?? null,
              condition: item.condition ?? null,
              temperature: item.temperature ?? null,
              templow: item.templow ?? null,
              precipitation: item.precipitation ?? null,
            })),
          },
        });
      } catch (err) {
        sendJson(res, 502, { error: `Could not fetch Home Assistant weather: ${err.message}` });
      }
      return;
    }

    if (pathname === '/api/ha/service' && req.method === 'POST') {
      if (!isAuthorized(req)) {
        sendJson(res, 401, { error: 'Unauthorized' });
        return;
      }
      const cfg = await readHaConfig();
      if (!cfg) {
        sendJson(res, 400, { error: 'Home Assistant is not configured on this server.' });
        return;
      }
      try {
        const body = await readJsonBody(req);
        const domain = String(body?.domain ?? '').replace(/[^a-z0-9_]/gi, '');
        const service = String(body?.service ?? '').replace(/[^a-z0-9_]/gi, '');
        if (!domain || !service) {
          sendJson(res, 400, { error: 'Missing domain or service.' });
          return;
        }
        const haRes = await fetch(`${cfg.url}/api/services/${domain}/${service}`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cfg.token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body.serviceData ?? {}),
        });
        if (!haRes.ok) {
          sendJson(res, 502, { error: `Home Assistant service call failed (HTTP ${haRes.status})` });
          return;
        }
        sendJson(res, 200, { ok: true });
      } catch (err) {
        sendJson(res, err.statusCode || 502, { error: err.message });
      }
      return;
    }

    // ---- Home Assistant Bridge Card ----
    if (pathname.startsWith('/ha/') && req.method === 'GET') {
      const resource = pathname.slice('/ha/'.length);
      const rel = normalize(resource === 'mylowpolyhouse-bridge-card.js' ? 'house-model-bridge-card.js' : resource).replace(/^(\.\.(\/|\\|$))+/, '');
      const target = resolve(haDir, rel);
      if (target.startsWith(resolve(haDir)) && await serveFile(req, res, target)) return;
      sendJson(res, 404, { error: 'Not found' });
      return;
    }

    // ---- Built Static Viewer ----
    if (req.method === 'GET') {
      const cleanRel = pathname === '/' ? 'index.html' : normalize(pathname.slice(1)).replace(/^(\.\.(\/|\\|$))+/, '');
      const target = resolve(distDir, cleanRel);
      const immutable = /^assets\/.+-[A-Za-z0-9_-]{8,}\.(?:js|css)$/.test(cleanRel);
      if (target.startsWith(resolve(distDir)) && await serveFile(req, res, target, { immutable })) return;
      // SPA fallback to index.html
      if (await serveFile(req, res, join(distDir, 'index.html'))) return;
    }

    sendJson(res, 404, { error: 'Not found' });
  });
  server.on('close', () => haRoutes.dispose());
  return server;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '0.0.0.0';
  const server = createAppServer();
  server.listen(port, host, () => {
    console.log(`mylowpolyhouse server listening on http://${host}:${port}`);
    console.log(`  Editor:        http://localhost:${port}/`);
    console.log(`  Embed (HA):    http://localhost:${port}/?embed=1`);
    console.log(`  HA Card URL:   http://localhost:${port}/ha/mylowpolyhouse-bridge-card.js`);
  });
}
