# Home Assistant integration

See the canonical [Home Assistant guide](../docs/home-assistant.md) for the
hosted bridge, standalone connection, entity associations, credentials,
compatibility aliases and limited offline card.

For hosting and access restrictions, see [deployment](../docs/deployment.md).
The editor has no login; Home Assistant permissions are separate.

The hosted bridge reuses its iframe when the viewer URL is unchanged. Title and
height changes do not reload the house. Brief detachments preserve the bridge
session; longer detachments stop subscriptions and restore them on reconnect
if the iframe document survives. Home Assistant can still unload the iframe
when it destroys a dashboard view.

Open Settings and use the refresh icon beside Close to reload the embedded
viewer. The icon is only visible while Settings is open, so it never appears
over the loading screen or obstructs the mobile camera and layer controls.
After updating, refresh the bridge resource in Home Assistant as well as
rebuilding the hosted app so both sides use the updated reconnect protocol.
