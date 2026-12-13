# Deployment

## Trust boundary first

This is an **open, unauthenticated editor** for trusted users. Anyone who can
reach it can list projects, read drafts and assets, edit, upload, publish,
discard and change location. It is not a public read-only site.

Restrict the whole application using network/firewall rules, a VPN or an
external authenticated reverse proxy. Do not expose it directly to the public
internet. Protecting only the HTML page while leaving `/api` public is
insufficient. HTTPS encrypts traffic; it does not add authentication.

`HA_ALLOWED_ORIGINS` restricts the Home Assistant messaging bridge, not HTTP
project access. `HA_PROXY_TOKEN` protects separate HA proxy operations, not
the editor or every HA state read.

## Node

Use Node.js **22.12+** and npm. From the repository root:

```sh
npm ci
npm run build
HOST=127.0.0.1 NODE_ENV=production npm start
```

The server serves `viewer/dist/`, `/api` and `/ha` on port 3000 by default.
Loopback binding is appropriate when a reverse proxy runs on the same host.
For intentional trusted-network access, select the appropriate `HOST` and
restrict who can reach it. Run under a service manager appropriate to your
host; start from a stable working directory because `data/` is relative to it.

Plain `npm start` does **not** load `.env` automatically. Export environment
variables, set them in the service manager, or use Node's environment-file
support explicitly:

```sh
node --env-file=.env server/index.js
```

See [.env.example](../.env.example) and [configuration](configuration.md).
The CLI has no `DATA_DIR` environment variable; do not assume setting one
changes storage.

## Docker Compose

From the repository root, with Docker and the Compose plugin installed:

```sh
docker compose up -d --build
```

The service is `house-model`, with container name `house-model-3d`. It builds
the frontend and runs the Node server; the host does not need Node/npm.
The host port defaults to 3000 and the Compose port mapping can listen on
network interfaces. Apply host-level access restrictions before starting.

For hosted Home Assistant bridge use:

```sh
HA_ALLOWED_ORIGINS='https://ha.example.com' docker compose up -d --build
```

Compose also reads these interpolated values from a local `.env` file:

| Variable | Compose effect |
| --- | --- |
| `PORT` | Host port mapped to container port 3000 |
| `HA_ALLOWED_ORIGINS` | Passed to the server |
| `HA_PROXY_TOKEN` | Passed to the server; optional standalone HA proxy credential |

Other environment variables in `.env` are not automatically passed through by
the checked-in Compose service. In particular, `.env` values for `HA_URL`,
`HA_TOKEN` and `HOST` are not forwarded. Add intentional deployment overrides
if you need them. The service fixes container `HOST=0.0.0.0` and `PORT=3000`.

```sh
docker compose ps
docker compose logs -f house-model
docker compose down
```

The container health check requests `/api/health`. Health means the server and
checked project storage respond; it does not certify WebGL rendering, HA
connectivity or device-control permissions.

## Persistent data and upgrades

Compose mounts `./data:/app/data`. Preserve that directory across rebuilds.
The image includes the server, shared schema validator, built viewer and bridge
resource; host data is not part of the application image.

Before upgrading:

1. Export important projects, including any browser-only recovery/assets.
2. Stop writes and back up the entire `data/` directory securely.
3. Update source, then run `docker compose up -d --build`, or rerun `npm ci`
   and `npm run build` and restart the Node service.
4. Check health, project loading and publication. Refresh copied HA resources
   and browser caches if code changed.

Do not delete data/volumes as a troubleshooting shortcut. Rebuilding code does
not move work from another checkout. To transfer an individual project, use a
portable backup and publish separately at the destination. See
[projects and backups](projects-and-backups.md).

## Reverse proxy, HTTPS and embedding

Put the app at a dedicated HTTP(S) origin, such as `https://house.example.com`.
The app and bridge use root-relative `/api` and `/ha` paths; an arbitrary
subpath deployment is not documented as supported.

The proxy must:

- Forward the app, `/api` and `/ha` consistently, including methods, request
  bodies, `Authorization`, `If-Match` and response `ETag` headers.
- Permit the uploads you intend to use; encoded backups add size overhead.
- Avoid caching API responses or serving stale application/bridge JavaScript
  indefinitely.
- Apply access restrictions to all routes, not only `/`.
- Permit framing from the actual HA origin when embedding. Set compatible
  `Content-Security-Policy: frame-ancestors` and `X-Frame-Options` policies.

When HA uses HTTPS, serve both the viewer and bridge resource over HTTPS too.
Browsers block HTTP resources/iframes inside HTTPS dashboards. Configure TLS
at your proxy; the Node server does not provision certificates.

Set exact `HA_ALLOWED_ORIGINS` independently of proxy frame policy. A permitted
iframe is not necessarily a permitted HA messaging peer, and vice versa.
External login pages/cookies must also work in your chosen iframe/browser
context; verify this with your actual access-control setup.

## Development servers are not deployment servers

`npm run dev` uses Vite for live reload and proxies to the separate backend.
`npm run preview` is a static build preview, not a persistence service.
Neither replaces the production server or provides an editor login.
