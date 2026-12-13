# Architecture

The application uses JavaScript ES modules, Three.js, Vite and Node's HTTP/file
APIs. There is one npm package and no database service or frontend framework.

## Source map

```text
viewer/
  index.html
  vite.config.js
  src/
    app/       bootstrap, shell and settings orchestration
    editor/    interaction, history/state, forms and image underlays
    scene/     layout rendering, viewer core, cameras, terrain and atmosphere
    models/    reusable catalog and procedural object builders
    projects/  API client, persistence, portable packages and asset loading
    ha/        providers, protocol, bindings and entity UI
    widgets/   time, weather and electricity display/settings
    lib/       shared browser utilities
server/
  index.js
  project-repository.js
  project-routes.js
  ha-websocket.js
shared/
  project-document.js
  terrain-config.js
examples/
  demo-house.json
homeassistant/
  house-model-bridge-card.js
tests/
  viewer/
  server/
  shared/
  integration/
```

Feature CSS stays with its owning feature. Main entry points include
`viewer/src/app/main.js`, `scene/model.js`, `editor/editor-state.js`,
`widgets/time-panel.js` and `scene/weather.js` beneath `viewer/src/`.
The server retains its four-file structure rather than duplicating frontend
feature layers.

## Project document and storage

`shared/project-document.js` is the environment-independent source for schema
validation and migration, used by server and browser. It must not import DOM,
Three.js or Node-only modules.

`shared/terrain-config.js` provides pure terrain normalization and boundary/grid/
grading validation to that contract and the browser terrain importer. The scene
module re-exports normalization for frontend callers. Docker copies the complete
shared directory into its runtime; no viewer sources are needed by the server.
Portable exports snapshot custom/demo terrain or the renderer's generic default
through `scene/default-terrain.js`, never a private source grid.

A version-2 document contains project identity/name, layout, stable-ID bindings,
asset metadata, and optional monitoring/presentation data. Revision/session
metadata belongs in the server envelope, not in the portable document.
Validation rejects credential/live-state fields; it does not identify all
sensitive human-readable content.

The repository serializes mutations within a server process, checks revision
preconditions and writes project records atomically. It retains draft,
publication and bounded history. This file repository is not a distributed
multi-writer database; do not assume multiple independent server processes can
safely share a writable data directory.

The browser project store coordinates debounced saves, revisions, publication,
discard and best-effort local recovery. Viewing uses the publication, not
silently recovered drafts. Monitoring settings overlay both views separately
from geometry revisions.

## Asset lifecycle and portable packages

1. The browser uploads supported GLB/image bytes.
2. The server verifies type/size and stores bytes plus metadata by SHA-256 ID.
3. Project data references those asset IDs.
4. Publication validates the references and stored bytes.
5. Portable export embeds referenced bytes beside the document; import verifies
   the package and uploads assets before saving the imported draft.

Browser-only legacy assets require explicit recovery/upload. The asset API is
not private from other users who can reach the deployment. See
[projects and backups](projects-and-backups.md).

## Rendering paths and the demo

The hosted app feeds editable layout state into the scene renderer and reusable
model builders. Editor state/history is distinct from rendered Three.js
objects. Cameras/layers and entity targets rely on stable saved identities.

The synthetic starter comes from the canonical portable
`examples/demo-house.json`, not a second hand-maintained procedural property.
Preview does not persist it. Explicit adoption creates draft-only work and
publication remains separate. Scratch is blank; existing saved projects and
visible load failures must not be hidden by a demo fallback.

The offline HA card uses a separate read-only rendering entry. Its bundle is
`dist-ha/house-model-card.js`; the full viewer builds to `viewer/dist/`.
It is not the hosted shell and does not provide equivalent project/asset
hydration.

## Home Assistant boundaries

- The small dashboard bridge embeds the hosted app and exchanges versioned,
  session-scoped messages with an allowlisted parent origin.
- The embedded provider uses the dashboard user's HA connection and permission
  context.
- The standalone provider goes through server-side HA configuration/proxy
  routes; its HA long-lived token is not project data.
- Binding logic translates live states into status, optional visuals and
  supported actions. Widgets consume configured weather/power references.
- Inline controls are opt-in, independent from editor access. Native More Info
  belongs to HA's UI.

The origin allowlist is a messaging policy, not HTTP authentication. Project
routes remain open. See [HA setup](home-assistant.md) and
[deployment boundaries](deployment.md#trust-boundary-first).

## Build/runtime boundary

Vite bundles browser code. The Node server serves the built viewer, bridge and
APIs; it does not run Vite in production. Development Vite proxies `/api` and
`/ha` to the separate backend.

The Docker build produces the viewer in a builder stage. Runtime needs server
files, built output, the bridge resource and `shared/project-document.js`.
Tests, raw reference inputs and local runtime data are not runtime build
inputs. Preserve existing API URLs, card aliases and storage identifiers when
refactoring.
