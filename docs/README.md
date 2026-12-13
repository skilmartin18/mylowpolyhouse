# Documentation

[mylowpolyhouse](../README.md) is a self-hosted house-and-garden editor with
optional Home Assistant integration.

| Guide | Covers |
| --- | --- |
| [Getting started](getting-started.md) | Install, run, adopt the synthetic demo, edit and publish |
| [Editing](editing.md) | Geometry, terrain, underlays, models, cameras and limitations |
| [Projects and backups](projects-and-backups.md) | Drafts, publication, imports, assets, conflicts and recovery |
| [Deployment](deployment.md) | Node, Docker Compose, persistent storage, HTTPS and access boundaries |
| [Configuration](configuration.md) | Environment variables, setting ownership and exact origins |
| [Home Assistant](home-assistant.md) | Hosted bridge, standalone provider, entities and offline card |
| [Architecture](architecture.md) | Source layout, project schema, rendering and integration boundaries |
| [Development](development.md) | Commands, tests, synthetic fixtures and contribution workflow |
| [Privacy](privacy.md) | References, credentials, metadata, exports and safe sharing |
| [Troubleshooting](troubleshooting.md) | Startup, storage, rendering, publication and HA problems |

**Access boundary:** drafts are unpublished, not private. There is no editor
authentication. Restrict the entire application to trusted users through your
network or an external access-control proxy.
