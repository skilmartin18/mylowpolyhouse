# Troubleshooting

## Startup and build

| Symptom | Check |
| --- | --- |
| Vite engine/build error | Use Node.js **22.12+**, then `npm ci` with the checked-in lockfile |
| Root URL returns 404 / no viewer | Run `npm run build` and start the server from the repository root |
| Port already in use | Stop only the service you own or choose another `PORT`; update Vite proxy configuration if changing its backend target |
| Environment values ignored | Plain `npm start` does not load `.env`; export values or use Node's `--env-file`. Compose only forwards configured variables |
| Server fails with origin error | Remove paths/trailing slashes and use exact HTTP(S) origins in `HA_ALLOWED_ORIGINS` |
| Vite page loads but project operations fail | Start the separate backend on `127.0.0.1:3000`; Vite/static preview alone cannot save projects |

Check `GET /api/health` and server logs. A 503 indicates checked storage is
unavailable; do not hide it by resetting the project. Avoid posting raw logs
with credentials, private paths or household details.

## Storage, drafts and publication

| Symptom | Action |
| --- | --- |
| “Saved” but another viewer has old geometry | Saved is a draft. Publish, then reload the other view/frame |
| No publication | Open Edit mode to continue the existing draft, or explicitly adopt/import/create one, then Publish |
| Synthetic demo on a clean install | Expected preview; use **Use example** to adopt it. Merely viewing does not save |
| First-publication Discard leaves empty model | Expected: nothing was published, so there is no publication to restore |
| Edits missing after changing checkout/container | Check the correct persistent `data/` directory/mount; code upgrades do not transfer projects |
| Save fails | Check writable data directory, disk space, server logs and network/proxy routing; export/recover work before reloading |
| Revision conflict / 412 | Preserve work with **Save as copy** or export, reload the current draft and reconcile |
| Revision required / 428 in a custom client | Supply quoted `If-Match` for draft updates and both current revisions for publish/discard |
| Old client gets 410 on `/api/layout` | Update it to project draft/publish routes; legacy immediate-save writes are retired |

Browser **Import local recovery** and named recovery snapshots are explicit
imports into a draft, not automatic publication. A changed hostname, scheme or
port uses a different browser origin; return to the original origin/profile
to export recoverable local work. Do not clear storage before recovery.

## Assets and imports

- A model ID or layout-only JSON does not contain browser-only GLB bytes.
  Recover/upload them from the original browser, then export a portable backup.
- Missing, corrupt or undeclared assets block publication. Preserve the draft
  and repair references/bytes rather than bypassing validation.
- Use binary `.glb`, not text `.gltf`. Reference images must be PNG/JPEG/WebP.
- Observe UI limits: 64 portable assets, 20 MiB each, 50 MiB total raw asset
  bytes. A proxy may have a smaller body limit; JSON/base64 adds overhead.
- Underlay import is not terrain import or automatic wall recognition.
- For terrain errors, check metre units, local coordinate conventions and
  supported raster encoding; see [editing](editing.md#terrain-and-lot).

## WebGL and compact screens

Use a browser/device supporting WebGL 2 with graphics acceleration enabled.
Check the browser console for WebGL context/shader failures. Reduce imported
model complexity, lights and shadows if the GPU is constrained. Shadow
allocation is budgeted to GPU limits; reduced shadows need not mean saved
lighting was changed.

The Edit pencil is hidden on compact screens; use a desktop-sized window.
Publish/Discard remain available if an editing session is resized smaller.
Expand Cameras/Layers by tapping their headings. **Hide panels** clears
overlays without changing saved preferences. Numeric readings intentionally
display at most one decimal place.

If labels/models are missing, check both their own layer and any roof/model
layer that governs them. Entering Edit mode hides roofs initially.

## Home Assistant

| Symptom | Check |
| --- | --- |
| Blank iframe | HTTPS mixed content, proxy frame/CSP headers, access-control login/cookies and app URL |
| Bridge unavailable / no entities | Exact `HA_ALLOWED_ORIGINS`, correct parent origin and matching app/bridge resource versions |
| Plain `?embed=1` has no HA | Use the registered custom bridge card; that parameter alone creates no provider |
| `HA_PROXY_UNAUTHORIZED` saving HA configuration | Enter this server's separate **HA proxy access** credential before the HA URL/token; the request was blocked before contacting HA |
| Standalone HA disconnected | Check server reachability to HA, saved/env URL and token, proxy access and HA permissions |
| UI configuration change appears ignored | Both `HA_URL` and `HA_TOKEN` in the environment override the saved file |
| Inline device action disabled | Check connected provider, live-controls toggle, not being in Edit mode, and bridge `allow_controls: true` |
| HA service failure | Check user/token permission and domain/features; accepted requests are not proof of device state |
| More Info unavailable standalone | Native HA More Info is bridge-only |
| Weather missing | Choose a weather entity and check its actual attributes/units; unsupported selected readings remain unavailable |
| Power missing/wrong sign | Use W/kW power sensors, one signed grid reference (positive import), and a solar generation reference; not kWh |
| Old number remains in electricity pane | Latest valid reading is retained while reconnecting and marked as last known; it is replaced by the next fresh value |
| Weather/electricity briefly shows `—` or `N/A` | No previous valid reading is available yet; numeric placeholders use `—` and unavailable text states use `N/A` |
| Time-series chart resets after reload | Expected session-only live samples, not Recorder history |
| New code not reflected in dashboard | Rebuild viewer, refresh cache and update copied resources; publication alone does not update card JavaScript |

Do not “fix” origins with a wildcard or treat `HA_PROXY_TOKEN` as editor
authentication. Health shows the configured allowlist but does not certify
authenticated HA operation. See the [integration guide](home-assistant.md).
