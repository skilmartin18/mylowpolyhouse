# Getting started

## Requirements

- Node.js **22.12+** and npm, or Docker with Docker Compose for
  [container deployment](deployment.md#docker-compose).
- A modern browser with WebGL 2. Use a desktop-sized window for editing; the
  pencil button is hidden on compact screens.
- A writable `data/` directory beneath the directory where you start the server.

Home Assistant and an AI service are not required.

## Install and run

From the repository root:

```sh
npm ci
npm run build
HOST=127.0.0.1 npm start
```

Open [http://localhost:3000](http://localhost:3000).
`npm run build` writes `viewer/dist/`; `npm start` serves that build and the
project/asset API. After source changes, rebuild before using the production
server. Check [http://localhost:3000/api/health](http://localhost:3000/api/health)
if startup appears successful but the app does not load.

The loopback `HOST` above is intentional. Without it, the server defaults to
`0.0.0.0`, making the unauthenticated editor reachable from other machines.
Use [deployment guidance](deployment.md) before enabling network access.

## First project

1. On a clean installation, inspect the clearly labelled synthetic example.
   Previewing it does not create a stored project, draft or publication.
2. Choose **Use example** to make it an editable, unpublished draft. The
   canonical portable example is [`examples/demo-house.json`](../examples/demo-house.json).
   You can also import that file through the project backup workflow.
3. Alternatively, use **Start from scratch** in Settings for a blank model.
   When replacing existing work, read the confirmation first: replacement
   affects the draft, not the current publication.
   Selecting the pencil directly from the demo preview starts a blank-lot
   draft rather than adopting the example.
4. In Edit mode, select an object and adjust it in the inspector, or place a
   wall/model. Try Undo and Redo.
5. Wait for **Saved**. That means the draft is saved, not published.
6. Choose **Publish**. The app flushes pending saves and validates referenced
   assets before returning to the published view.

Existing saved projects take precedence over the first-run demo; an existing
unpublished draft opens in Edit mode. The demo appears only after a successful
empty project listing. An explicitly requested missing project or a connection/
load error remains an error, not a demo fallback.

The demo has no household entity bindings or private reference imagery. Its
default sun location is the public Greenwich location, not your actual house.
Change coordinates in Settings if you want location-based sun estimates.

## Viewing and editing

- Orbit, zoom and pan using the camera controls; switch saved views with
  **Cameras**.
- The top-right pencil enters Edit mode. **Publish** or **Discard changes**
  returns to viewing; there is no separate draft-preview mode.
- Edit mode initially hides roofs. Enable the **Roofs** layer to see them.
- **Hide panels** temporarily clears overlays; **Show panels** restores them.
- The settings cog contains presentation, atmosphere/location, monitoring,
  project files and Home Assistant setup.

Before the first publication, discarding leaves an empty unpublished model; it
does not publish the demo or a blank replacement. Later discards restore the
last publication. See [projects and backups](projects-and-backups.md).

## Development with live reload

Keep the backend running in one terminal:

```sh
HOST=127.0.0.1 npm start
```

In another terminal:

```sh
npm run dev
```

Open the URL Vite prints, normally [http://localhost:5173](http://localhost:5173).
Vite proxies `/api` and `/ha` to `127.0.0.1:3000`. If you change the backend port,
the existing proxy configuration must match. Vite alone is not the backend.
`npm run preview` previews static build output and does not provide project
persistence.

Next: [editing](editing.md), [backups](projects-and-backups.md), or
[Home Assistant](home-assistant.md).
