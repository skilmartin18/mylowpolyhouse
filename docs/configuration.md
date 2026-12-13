# Configuration

## Server environment

The server reads these values at startup. Plain `npm start` does not
automatically read `.env`; see [deployment](deployment.md#node). Compose reads
its own interpolation file and forwards only the variables listed in its
service configuration.

| Variable | Default | Behavior |
| --- | --- | --- |
| `HOST` | `0.0.0.0` | Node server bind address |
| `PORT` | `3000` | Node listen port; in Compose, the host mapping uses this value while the container stays on 3000 |
| `HA_ALLOWED_ORIGINS` | empty | Comma-separated exact dashboard origins permitted for the HA bridge; empty denies all |
| `HA_PROXY_TOKEN` | empty, falling back to `EDITOR_TOKEN` | Bearer credential for protected standalone HA proxy/configuration operations |
| `EDITOR_TOKEN` | empty | Legacy alias used only when `HA_PROXY_TOKEN` is not set; never an editor access control |
| `HA_URL` | empty | Standalone HA server URL, used with `HA_TOKEN` |
| `HA_TOKEN` | empty | Standalone HA long-lived access token, used with `HA_URL` |
| `ALLOW_INSECURE_DEVELOPMENT` | false | Only literal `true` enables the restricted loopback HA proxy development exception |
| `NODE_ENV` | not set by the Node command | `production` disables that insecure-development exception; set in the runtime Docker image |

When **both** `HA_URL` and `HA_TOKEN` are non-empty, they override saved
`data/ha-config.json`. Otherwise the saved file can be used. The HA token is
different from this application's `HA_PROXY_TOKEN`.

The checked-in server entrypoint uses `data/`, `viewer/dist/` and
`homeassistant/` relative to its working directory. Storage limits and these
paths have programmatic constructor options, not corresponding documented
environment switches. Defaults include 100 projects, 20 retained revisions per
project and 25 MiB per raw asset upload; `/api/health` reports repository limits.

No environment setting enables editor authentication. Protect the deployment
externally.

## Exact Home Assistant origins

Example:

```sh
HA_ALLOWED_ORIGINS='https://ha.example.com,http://localhost:8123' npm start
```

An origin contains only scheme, host and an optional non-default port:

- Use HTTP or HTTPS, and the exact origin from the browser address bar.
- No path, trailing slash, username/password, query or fragment.
- No wildcard origins. Include only origins you actually trust.
- Scheme and port matter; an internal HTTP dashboard and an HTTPS proxy are
  separate origins.

Invalid entries fail server startup. `GET /api/health` shows
`allowedParentOrigins` for diagnosis. An iframe `parent_origin` parameter only
identifies a candidate; it cannot grant permission or replace this allowlist.
The bridge checks message source, origin, protocol and session as well.

## Where settings live

| Setting | Owner and save behavior |
| --- | --- |
| Geometry, models, lights, terrain, underlays, cameras, bindings | Project draft; Publish applies to viewing, Discard restores publication |
| Title and description | Project presentation; applying changed text enters Edit mode, then Publish/Discard |
| Scene atmosphere/time/date | Temporary while viewing; save with an edited project when in Edit mode |
| Weather/energy mappings and weather item choices | Server-side per-project monitoring configuration; saves immediately, independently of geometry revisions |
| Weather/electricity pane visibility | Browser-local per-project preference, overriding project presentation defaults; not a geometry edit |
| House coordinates | Browser location cache plus server `data/location.json`; save immediately, outside geometry publication |
| HA URL and long-lived token entered through Settings | Server `data/ha-config.json`, unless environment configuration overrides |
| Entered HA proxy access credential | Page memory; not project JSON or generated dashboard YAML |
| Browser recovery/snapshots and legacy GLB cache | Browser/origin-local storage, not authoritative server backup |
| Hide panels | Temporary overlay visibility; does not change saved preferences |

Monitoring changes survive Discard changes and appear in project backups.
Location is a deployment/browser setting rather than a per-project document
field; do not assume a portable project changes the destination's coordinates.
The default/demo sun location is public Greenwich. Coordinates drive sun,
sunrise/sunset and automatic seasons; they do not georeference a terrain import.

Title/description text is displayed literally, not interpreted as HTML. Empty
text hides it. Hiding a monitoring pane does not delete its mappings.

## Local HA development exception

For an intentionally local test only:

```sh
HOST=127.0.0.1 ALLOW_INSECURE_DEVELOPMENT=true npm start
```

Without a configured proxy token, the exception requires a loopback connection,
a loopback Host and, if present, an Origin matching that Host. It never works
with `NODE_ENV=production`. The Vite proxy preserves the request host so the
documented local workflow can use it.

Do not enable this for network deployments. A configuration request returning
`HA_PROXY_UNAUTHORIZED` was blocked by this app before contacting HA; enter the
separate proxy credential rather than replacing your HA access token.
