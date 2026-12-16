# Home Assistant integration

See the canonical [Home Assistant guide](../docs/home-assistant.md) for the
hosted bridge, standalone connection, entity associations, credentials,
compatibility aliases and limited offline card.

For hosting and access restrictions, see [deployment](../docs/deployment.md).
The editor has no login; Home Assistant permissions are separate.

The hosted bridge reuses its iframe when the viewer URL is unchanged. Title and
height changes do not reload the house. When Home Assistant destroys a dashboard
view, the bridge parks the iframe for up to ten minutes and a replacement card
adopts it without navigating. The viewer is suspended while parked, active HA
subscriptions are replaced on reconnect, and an explicit URL/project change
still creates a new viewer.

For a single diagnostic run, add `debug: true` to the card YAML. This emits only
lifecycle and startup timings to the console and exposes safe marks as
`window.mylowpolyhouseDiagnostics.snapshot()` inside the iframe; it does not log
entity inventories, credentials or project contents. Remove the option after
capturing the requested run.

Open Settings and use the refresh icon beside Close to reload the embedded
viewer. The icon is only visible while Settings is open, so it never appears
over the loading screen or obstructs the mobile camera and layer controls.
After updating, refresh the bridge resource in Home Assistant as well as
rebuilding the hosted app so both sides use the updated reconnect protocol.
