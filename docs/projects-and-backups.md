# Projects and backups

## Draft versus publication

The server stores an editable draft and, after publication, a separate viewing
version for each project.

- Viewing opens the publication. A first-run synthetic demo is only a preview
  until **Use example** explicitly adopts it as a draft.
- Selecting the pencil from that preview creates a blank-lot draft, not an
  implicit copy of the demo. Existing unpublished projects open in Edit mode.
- Entering Edit mode opens/creates a draft. Changes autosave; **Saved** does
  not mean published.
- **Publish** flushes pending saves, validates the project and referenced
  assets, then returns to viewing. A failed save or revision conflict keeps
  you editing.
- **Discard changes** requires confirmation and restores the last publication.
  Before any publication it leaves an empty unpublished draft.
- Drafts are unpublished, **not access-private**. There is no editor login.
- Existing dashboard frames may need a reload after publication; there is no
  publication push subscription.

Weather and electricity mappings are an exception to geometry's draft workflow:
they save immediately per project and apply to both views. Discarding geometry
does not undo them. See [setting ownership](configuration.md#where-settings-live).

## Managing projects

Use **Settings → Projects and files** for server projects, imports and exports.
**Save as new project** creates an independent project. Publish or discard
current edits before switching projects. A project can be selected in a shared
URL with `?project=PROJECT_ID`; this is selection, not an authorization boundary.

**Start from scratch** and project-backup import replace the current draft
after confirmation, not the last publication. Back up important work before
replacement. Moving code between checkouts or upgrading a container does not
transfer projects: each deployment uses its own data directory.

## Export types

| Output | Contains | Editable backup? |
| --- | --- | --- |
| **Export project backup (.json)** | Version-2 project, effective terrain map, optional static assemblies, bindings, monitoring/presentation configuration and referenced asset bytes in a version-1 portable package | Yes |
| **Download legacy layout only** | Layout JSON for the separate offline HA renderer | No; incomplete project/assets |
| **Export 3D scene (.glb)** | Rendered scene export | No |
| **Save snapshot (.png)** | Image of the scene | No |

The portable backup is normally named `mylowpolyhouse-project.json`; the layout
export is `mylowpolyhouse-layout.json`. A portable package identifies itself
with `format: "mylowpolyhouse-project"` and `version: 1`; its project's
`schemaVersion` is `2`. Package version and document schema version are distinct.

**Import project backup (.json)** accepts a portable backup or supported legacy
layout and enters Edit mode. Inspect the result, then publish separately. The
[synthetic example](../examples/demo-house.json) uses the portable format too.
Legacy source-only geometry is not supplied as an invisible fallback.

New private-deployment backups can include self-contained static meshes for
built-in assemblies, plus native editable floor slabs. The public renderer
preserves their exact world transforms, materials/data textures and separate
roof/furniture layers; it does not recenter, rescale or approximate them.
The exported house elevation also places native walls, lights and furniture
on the original house pad, aligned with the captured roofs and floor slabs.
Early static-geometry backups without that elevation recover it automatically
from their exported house floor slab. Explicit house elevations take precedence;
ambiguous or malformed legacy floors are reported instead of guessed.
Editable walls, slabs, roofs, outbuildings, lights and models remain separate.
Re-exporting an imported backup retains its static geometry without duplicates.
Static assemblies are preserved but are not individually editable primitives.
Static mesh data is limited to 20 MiB and malformed or unsupported data is
rejected, never silently omitted. Scratch/demo projects do not acquire private
fallback geometry.

**Older private exports that omitted built-in geometry need to be re-exported
from the updated private deployment.** Import cannot recover absent pergolas,
floors or roofs. Private user exports intentionally contain reconstructed
property geometry and terrain. Keep those backups private; importing into this
application does not anonymize them. No such data is bundled in public source,
tests or the synthetic demo.

## Assets and portability

Binary GLBs and PNG/JPEG/WebP references are stored by content hash on the
server. Portable backups include their bytes, including underlay images and
calibration/transforms.

Both portable package APIs snapshot the effective terrain configuration: its
centimetre height grid, origin, spacing, datum, parcel/context boundaries and
grading pads. Custom and synthetic demo terrain remain editable on import.
Missing or null terrain in an older project uses the same generic flat lot as
the public renderer; export embeds that fallback instead of relying on local
files. No private elevation dataset or reconstructed property is bundled.
Malformed maps are rejected by both import paths and server project validation
before asset uploads or project creation.

The UI portable workflow allows at most **64 assets**, **20 MiB per asset**
and **50 MiB total asset bytes**. The server's raw individual upload ceiling is
25 MiB; prefer the smaller UI limit. Reverse proxies may impose smaller body
limits. JSON/base64 encoding adds overhead beyond the raw asset bytes.
The server also limits each project JSON request to 10 MiB, including terrain
and static geometry; large backups may need a deployment-specific body limit.

A model ID in a legacy layout is not the model file. Browser-only GLB bytes
must be recovered in the original browser and uploaded before a hosted project
can be published/exported reliably. Missing assets block publication. A
layout-only JSON or scene export cannot recover those bytes.

Exports can disclose references, entity IDs, locations and household details.
Credentials/live HA state are not project data, but validation is not a
personal-information scrubber. Review [privacy](privacy.md) before sharing.

## Conflicts and recovery

Draft updates use revision preconditions. If another editor changed the draft,
the app must not silently overwrite it.

1. Preserve your work using **Save as copy** or a portable export.
2. Reload the current server draft.
3. Reconcile changes and publish deliberately.

Offline/save errors are not successful server saves. The browser keeps
best-effort local recovery per project and offers **Import local recovery**.
Old named browser snapshots may also appear as recovery imports under Projects.
Recovery import is explicit and does not publish.

Browser recovery and IndexedDB assets belong to a browser profile and origin
(scheme, host and port). Export before changing those. Clearing browser data,
switching machines or moving to HTTPS can make old local data unavailable.
Do not treat recovery as a backup.

## Storage and full-server backup

The default server data root is `data/` relative to the startup directory:

```text
data/
  projects/       project records, draft/publication and retained revisions
  assets/         content-addressed asset bytes and metadata
  location.json  server location setting, when saved
  ha-config.json standalone HA URL/token, when configured in the UI
```

By default the repository retains up to 20 revisions per project and permits
100 projects. Revision listing exists in the API, but there is no general
revision-restore UI. Retained revisions are bounded and are not independent
backups.

For a consistent full backup, stop writes (preferably stop the server/container),
copy the **entire** data directory to protected storage, then restart. Restore
with the server stopped and preserve write permissions. Do not restore only a
project JSON while omitting its assets. Protect backups as secrets if they
include `ha-config.json`; environment-provided credentials must be backed up
separately. Test recovery on an isolated deployment before relying on it.

## HTTP contract

Prefer the app/client, which handles validation, assets and conflict checks.
Project routes are unauthenticated:

| Method and route | Purpose |
| --- | --- |
| `GET /api/health` | Capabilities, limits, storage status and bridge origins |
| `GET /api/projects` | List server projects |
| `POST /api/projects` | Create a draft from a project document |
| `GET /api/projects/:id/draft` | Draft envelope and revision |
| `PUT /api/projects/:id/draft` | Save with `If-Match: "<draftRevision>"` |
| `GET /api/projects/:id/published` | Publication; 404 if unpublished |
| `POST /api/projects/:id/publish` | Publish with `draftRevision` and `publishedRevision` |
| `POST /api/projects/:id/discard-draft` | Discard with both revision preconditions |
| `GET /api/projects/:id/revisions` | Retained revision metadata |
| `PUT /api/projects/:id/monitoring` | Immediately save `weather` and/or `energy` |
| `POST /api/assets` | Upload supported asset bytes |
| `GET /api/assets/:id` | Read uploaded bytes |

Draft writes require a quoted integer revision; missing preconditions return
428, mismatches 412. Publication/discard bodies use both current revision
numbers. JSON request bodies are limited to 10 MiB; asset upload has a separate
raw-byte route. Asset uploads can also use JSON/base64, subject to the JSON
body limit.

Compatibility `GET /api/layout` returns only the default project's publication
(204 if none). `PUT /api/layout` is retired and returns 410.
