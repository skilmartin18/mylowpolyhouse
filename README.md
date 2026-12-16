# mylowpolyhouse

Build and edit a low-poly house and garden in your browser, with optional
Home Assistant integration. Start from scratch or use the
[example house](examples/demo-house.json).

![Low-poly house and garden showcase](docs/preview.png)

## Features

- Walls, doors, windows, floors, roofs, furniture, plants and lights.
- Flat or sloped terrain and elevation imports.
- Scaled floorplan and photo underlays.
- Home Assistant entity bindings, live status and optional device controls,
  weather and energy readings, plus session-preserving dashboard embeds.
- Object catalog and custom GLB model imports.
- Saved camera views and layer visibility controls.
- Multiple projects, draft autosave and publishing.
- Portable project backups with terrain and assets.
- GLB exports and PNG snapshots.

## Quick start

### Docker Compose

With Docker and the Compose plugin installed, run from the repository root:

```sh
docker compose up -d --build
```

Open [localhost:3000](http://localhost:3000). Projects are stored in `./data`.
To use another host port, set `PORT` in `.env`, for example `PORT=8080`.

```sh
docker compose logs -f house-model
docker compose down
```

### npm

Requires **Node.js 22.12 or newer** and npm. From the repository root:

```sh
npm ci
npm run build
HOST=127.0.0.1 npm start
```

Open [localhost:3000](http://localhost:3000). No AI service or Home Assistant
installation is required.

**Security:** there is no editor login. Anyone who can reach the app can edit
projects. Docker exposes it to the network by default; keep it on a trusted
network and do not expose it directly to the internet.

## Documentation

See the [documentation index](docs/README.md) for more detail:

- [Getting started](docs/getting-started.md)
- [Editing](docs/editing.md) and [projects and backups](docs/projects-and-backups.md)
- [Deployment](docs/deployment.md) and [configuration](docs/configuration.md)
- [Home Assistant](docs/home-assistant.md)
- [Architecture](docs/architecture.md) and [development](docs/development.md)
- [Privacy](docs/privacy.md) and [troubleshooting](docs/troubleshooting.md)

Contributions are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md).
Licensed under the [MIT License](LICENSE).
