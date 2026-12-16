# Home Assistant

Home Assistant is optional. The hosted app remains the owner of project drafts,
assets and publication; HA supplies live data and permitted device operations.
The standalone app and hosted bridge share the editor. The offline card is a
separate, limited read-only renderer.

## Choose a connection

| Mode | Project/editor | HA identity | Best fit |
| --- | --- | --- | --- |
| Hosted bridge card | Hosted server, full editor | Current dashboard user | Dashboard integration and native More Info |
| Standalone app or HA Webpage card | Hosted server, full editor | Server-configured HA token | Standalone viewing/monitoring |
| Offline card bundle | Layout-only read-only rendering | Dashboard's legacy integration path | Existing limited installations |

Only one provider is selected for each page: embedded bridge or standalone
server. Adding `?embed=1` alone does not establish an HA connection. A built-in
Webpage card should use the plain app URL and the standalone provider.

## Hosted bridge setup

### 1. Run the application

Use the [Node or Docker deployment guide](deployment.md), with an exact HA
browser origin:

```sh
npm ci
npm run build
HA_ALLOWED_ORIGINS='https://ha.example.com' npm start
```

This default server bind permits network access; restrict it to trusted users.
The origin has no path or trailing slash. Empty `HA_ALLOWED_ORIGINS` denies all
bridge parents. [Configuration](configuration.md#exact-home-assistant-origins)
explains validation and multiple origins.

For HTTPS HA dashboards, use HTTPS for the app and resource. Your proxy must
allow framing by the HA origin. The bridge supplies its parent origin, so a
`no-referrer` policy can work; any referrer the browser does send must agree.
Neither the origin allowlist nor `allow_edit` protects project HTTP routes.

Open the app first, adopt/create a project and **Publish** it.

### 2. Register the resource

In **Settings → Dashboards → Resources**, add as a **JavaScript Module**:

```text
https://house.example.com/ha/mylowpolyhouse-bridge-card.js
```

Add a dashboard card:

```yaml
type: custom:mylowpolyhouse-bridge-card
title: mylowpolyhouse
site_url: https://house.example.com
height: auto
allow_controls: false
```

For a named project:

```yaml
site_url: https://house.example.com/?project=PROJECT_ID
```

**Settings → Home Assistant → Dashboard card setup** generates supported bridge
options and selects the current project in `site_url`. Never put HA or proxy
tokens in YAML.

| Option | Default | Meaning |
| --- | --- | --- |
| `site_url` | required | HTTP(S) app URL without embedded credentials; query parameters are preserved |
| `title` | `mylowpolyhouse` | Accessible iframe title |
| `height` | `auto` | Fill remaining viewport beneath the card; a CSS value such as `540px` is fixed height |
| `allow_controls` | `false` | Permit inline service requests via the current HA user |
| `allow_edit` | legacy compatibility option | Does not gate the open editor |
| `debug` | `false` | Log safe lifecycle and startup timing marks for diagnosis; do not enable it permanently |

For a full-dashboard view, use HA's **Panel (one card)** view and
`height: auto`. Existing `height: 540px` YAML remains fixed until changed.
Old options such as `default_view`, `lights`, `room_sensors`, `graphics`,
`weather_entity` and location fields are not the current hosted project's
configuration API. Configure cameras, bindings and monitoring in the app.

The bridge retains an unchanged viewer iframe through ordinary Home Assistant
dashboard teardown for up to ten minutes. It parks and suspends WebGL rendering,
then adopts the same iframe and reconnects subscriptions if a card with the same
resolved viewer URL returns. The retained entry is bounded and is still replaced
by a project URL change or an explicit refresh from Settings.

To diagnose a refresh, temporarily set `debug: true`, preserve the browser
network log, switch views once, and collect console timings. In the viewer frame
console, `window.mylowpolyhouseDiagnostics.snapshot()` returns startup marks. The
trace contains timing and lifecycle labels only, not entity states, tokens or
project contents. Remove `debug: true` after testing.

The resource can alternatively be copied from
`homeassistant/house-model-bridge-card.js` to `/config/www/house-model/` and
registered as `/local/house-model/house-model-bridge-card.js`. Recopy it on
software/protocol upgrades, not ordinary project edits.

### 3. Understand controls and permissions

- **Project editing is open** to anyone who can reach the app, embedded or not.
- Inline controls require a connected provider, **Settings → Enable live
  controls**, and, for the bridge, YAML `allow_controls: true`.
- Inline controls are disabled/reset on entering Edit mode.
- HA enforces the selected user's/token's service permissions. The app does
  not grant new HA permissions.
- Native **More Info** is bridge-only and opens HA's own UI. It can expose
  controls independently of this app's inline-control switch; opening it is
  an explicit transition into HA's live-control UI.

Unsupported operations remain unsupported; an accepted service call does not
prove the physical device reached the requested state.

## Standalone server connection

Configure an application proxy credential on the server:

```sh
HA_PROXY_TOKEN='replace-with-a-private-random-value' npm start
```

Enter that value through **Settings → HA proxy access**, then use
**Settings → HA connect** to enter an HA URL and long-lived access token.
Alternatively set both `HA_URL` and `HA_TOKEN` in the server's environment.
Environment HA configuration takes precedence over saved
`data/ha-config.json`.

These are different credentials:

| Credential | Purpose and storage |
| --- | --- |
| `HA_PROXY_TOKEN` | Protects this app's HA configuration/service/metadata operations; entered client value stays in page memory |
| HA long-lived access token | Authenticates the server to HA; saved server-side or supplied through environment |
| Dashboard user's HA connection | Used by the bridge instead of a server HA token |

`EDITOR_TOKEN` is a legacy alias for the HA-only proxy credential, not an
editor password. With no proxy token, protected proxy operations fail closed
except for the narrowly scoped
[local development exception](configuration.md#local-ha-development-exception).
Legacy state/weather reads and open project routes are not made private by
that token. Protect the whole application and its backups.

The standalone provider polls entity states. The bridge uses the dashboard
connection/subscriptions; native More Info is unavailable standalone. Server
credentials do not belong in projects, card YAML or browser bundles.

## Entity associations

In Edit mode, select an object and open **Entity associations** to search
entities, add several bindings, label/reorder them, choose a primary association
and assign roles. Associations use stable object IDs. Missing entities are
retained for resolution, and one entity can serve multiple objects.

- **Status:** inspect current state, units, last-change information and supported
  attributes by selecting the associated object while viewing.
- **Control:** expose supported explicit service actions when permissions and
  control opt-ins permit them.
- **Visual:** active models receive a point light and a gentle breathing pulse
  of up to 6% over 2.4 seconds. Saved size/position/materials do not change.
  Motion pauses in Edit mode and respects reduced-motion preferences; the
  activity light remains. Explicit imported effect rules can replace this
  default.
- **Time series:** chart finite numeric states with units, using bounded live
  samples from the last hour while this page is open. Reloading clears samples.
  This is not a Recorder-history query.

Retired `light`, `energy` and `energy-source` role tags remain readable in
imports but are not offered as current role choices.

A non-empty association **Label** adds an entity lollipop attached to its
model. Each labelled association opens that specific entity. It remains
available when disconnected and has its own **Entity labels** layer, separate
from **Room labels**. Drag/keyboard offsets in Edit mode are saved with bindings.

Active labels are green, inactive labels grey, and unknown/unavailable or
disconnected labels use dashed/hollow indicators. Sensors without activity
semantics stay neutral. Labels follow model/layer visibility; a roof-mounted
model can also be hidden by Roofs. Numeric readouts show at most one decimal
place without rounding the saved source data.

## Weather, electricity and time

The compact weather and electricity panes are separate from configuration.
Mappings save immediately per project, without entering Edit mode or
publishing geometry, and survive Discard changes.

### Weather

In **Settings → Weather configuration**, choose a weather entity such as
`weather.demo_home`. The state supplies condition; attributes supply readings
and units. Choose visible items with **Show weather items**:
condition, temperature, feels-like, dew point, humidity, pressure, wind/gust/
direction, visibility, cloud cover, UV index and ozone. The defaults are
condition, temperature and wind.

Missing attributes show unavailable, not zero. An unassigned source shows not
configured. The pane does not fetch forecasts. Scene atmosphere controls are
separate: without available HA weather, the scene may use its sunny fallback
while the pane correctly reports unavailable.

### Electricity

In **Settings → Electricity configuration**, select:

- **Grid import / export entity**, for example `sensor.demo_grid_power`:
  positive is import, negative export.
- **Solar generation entity**, for example `sensor.demo_solar_power`:
  displayed as absolute power.

Use power units such as W or kW, not energy such as kWh. kW is converted to W,
zero is valid, and missing/invalid/disconnected sources are unavailable.
If your meter has the opposite sign or separate import/export sensors, create
a signed HA template sensor. Home consumption is not a substitute for grid
flow.

The panes show latest readings in Watts, not tariffs, costs or energy history.
An older valid reading remains visible with a last-reported tooltip. The
compact panes do not request Recorder statistics; transport methods retained
for compatibility do not change that.

### Time and display

Browser-local date/time and estimated sunrise/sunset appear in the top bar.
Sun estimates use today's date and configured coordinates, independently of
manual scene time/date. HA is not required for the clock.

**Settings → Display** controls pane visibility locally per project. Title and
description changes are project edits that require publication.

## Retained compatibility identifiers

| Identifier/data | Behavior |
| --- | --- |
| `custom:house-model-bridge-card` | Legacy alias for the hosted bridge; prefer `custom:mylowpolyhouse-bridge-card` |
| `/ha/house-model-bridge-card.js` | Same hosted resource as `/ha/mylowpolyhouse-bridge-card.js`; both register both names |
| `custom:house-model-card`, `custom:mylowpolyhouse-card` | Offline renderer element names, not the hosted editor |
| `dist-ha/house-model-card.js` | Retained offline build filename; no renamed build alias |
| `GET /api/layout` | Default project's publication only; 204 if absent |
| `PUT /api/layout` | Retired, returns 410 |
| `data/layout.json` | Migrated once into default project draft/publication if default does not exist |
| Version-1 layouts and legacy `haEntityId` | Migrated to version-2 project data where supported |
| Legacy embedded name-based mappings | Migrated only when a target resolves unambiguously; inspect unresolved mappings |
| Old card YAML mappings | Not automatically equivalent to hosted project bindings |

Browser identifiers remain compatible: `house-model.editor.v1`,
`house-model.projects.v1`, `house-model.location.v1`, legacy
`house-model.bushes.v1`, and IndexedDB `house-model-assets` / `glb-models`.
Per-project draft recovery uses
`mylowpolyhouse.project-recovery.v2:PROJECT_ID`. These are recovery/cache stores,
not replacements for server backups. Export before changing origin or clearing
storage.

Compatibility does not reconstruct source-only geometry missing from a saved
layout or guarantee identical behavior for all historical mappings.

## Offline card

```sh
npm run build:ha
```

Copy `dist-ha/house-model-card.js` and the layout-only JSON from
**Settings → Home Assistant → Dashboard card setup → Download legacy layout
only** into `/config/www/house-model/`. Register
`/local/house-model/house-model-card.js` as a JavaScript Module:

```yaml
type: custom:house-model-card
layout_url: /local/house-model/mylowpolyhouse-layout.json
height: 540px
```

The filename can differ if `layout_url` matches it. This renderer has legacy
mapping/weather behavior, no draft/publish editor, and does not hydrate portable
project uploaded assets or the current electricity dashboard. Do not load
duplicate copies of the same bundle unnecessarily.

Without a configured layout, the card labels its synthetic example as a
preview. A configured `layout_url` that fails to load shows an error rather
than silently substituting the example.

## Validation boundary

Automated fixtures and successful builds are not live Home Assistant
certification. Verify authenticated connectivity, permissions, native More
Info, iframe/proxy behavior and upgrades against your actual HA deployment.
See [troubleshooting](troubleshooting.md#home-assistant).
