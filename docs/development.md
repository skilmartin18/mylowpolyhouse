# Development

## Setup and commands

Use **Node.js 22.12+** and the checked-in npm lockfile:

```sh
npm ci
```

| Command | Purpose |
| --- | --- |
| `npm start` | Node backend and built viewer, normally port 3000 |
| `npm run dev` | Vite viewer with live reload; separate backend required |
| `npm run build` | Production viewer in `viewer/dist/` |
| `npm run preview` | Static viewer build preview, not a backend |
| `npm run build:ha` | Offline HA card in `dist-ha/house-model-card.js` |
| `npm test` | Existing Node test runner |

For frontend work, run `HOST=127.0.0.1 npm start` and `npm run dev` in separate
terminals. Vite proxies `/api` and `/ha` to `127.0.0.1:3000`. A production viewer
build is useful for checking the served app, but Vite serves current sources
itself. [Configuration](configuration.md) describes the optional loopback-only
HA development exception.

No separate linting framework is configured. Do not introduce a new toolchain
just to move modules or update documentation.

## Test organization

- `tests/viewer/`: browser-side logic, editor/rendering contracts and utilities.
- `tests/server/`: repository, route, asset and server behavior.
- `tests/shared/`: schema, migration and document contracts.
- `tests/integration/`: cross-boundary behavior and HA compatibility fixtures.

Run the smallest relevant existing tests directly:

```sh
node --test tests/shared/*.test.js
```

For cross-cutting changes, source moves, schema or release work:

```sh
npm test
npm run build
npm run build:ha
```

Passing tests/builds is not evidence that a real HA deployment, mobile device
or Docker host was exercised. Report which checks actually ran and any missing
environment.

## Fixture and demo conventions

Use invented local geometry and obviously synthetic entity IDs such as
`sensor.demo_grid_power`. Do not copy a household layout and rename it.
Avoid addresses, private coordinates, personal hostnames, raw photographs,
terrain provenance, credentials and identifying filenames/metadata.

Keep the portable `examples/demo-house.json` as the canonical starter. It
should use supported editable primitives and generic terrain, without
household bindings or reference-image assets. Tests needing special geometry
should construct small focused fixtures rather than duplicating the full
example or depending on real-world landmarks.

Preserve the first-run contracts:

- Preview produces no stored project/draft/publication.
- Explicit adoption creates draft-only work; Publish is separate.
- Scratch remains blank.
- Existing projects take precedence.
- Load/storage failures remain visible failures.

Default sun/location examples use public Greenwich, not a private property.

## Change workflow

1. Read the relevant [architecture](architecture.md) and feature guide.
2. Keep changes scoped; update imports/tests when moving modules.
3. Preserve supported project formats, API routes, resource/card aliases, build
   outputs and browser storage identifiers unless an intentional migration is
   documented.
4. Add/update focused regression coverage using synthetic data.
5. Run relevant checks and manually inspect affected UI where practical.
6. Update public docs and describe limitations honestly.

For editor changes, check undo/redo, save/reload, Publish/Discard, scratch,
imports/exports and missing-asset behavior. For HA changes, check both builds
and fixtures, then separately verify authenticated behavior if a suitable HA
instance is available. See [CONTRIBUTING.md](../CONTRIBUTING.md).

## Safe release handoff

Removing a sensitive file from the current tree does not remove it from Git
history, caches, exports or old bundles. If preparing a public release from a
private development repository, use a reviewed allowlisted snapshot without
the development `.git`, local data, ignored/untracked inputs or session files.
Review binaries, image metadata, geometry, built output and retained license
notices, not only text matches.

Validate a clean snapshot with `npm ci`, both builds and tests. Check startup,
`/api/health`, static app/resource URLs and the separate Vite/backend workflow.
Run container/browser checks only where available and record omissions.
An authenticated live-HA check is a separate requirement, not established by
fixtures. Initialize any fresh public history separately with an approved
project-facing identity; committing, creating a remote and pushing require
their own authorization.
