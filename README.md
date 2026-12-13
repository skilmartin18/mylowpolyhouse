# mylowpolyhouse

Build an editable, low-poly house and garden in your browser. Place walls,
openings, roofs, furniture, plants and lights; save projects on your own server;
and optionally connect them to Home Assistant.

The app runs without an AI service or a Home Assistant installation. An invented
[example house](examples/demo-house.json) provides a starting point: viewing the
demo does not save a project. Choose **Use example** to adopt it as an unpublished
draft, or start from scratch. Publishing is a separate action.

### Tour the showcase

The synthetic ExampleLowPolyHouse combines a furnished courtyard home, flat and gable
roofs, a hip-roofed garden retreat, a covered dining terrace and a maker workshop.
Explore **Inside** for the roof-off rooms, **Exterior** for the house and raised
timber deck, and **Site** for the native garden, orchard, vegetable planters,
detached spaces and vehicle court.

Rooftop solar, an irrigation pump, electronics and outdoor fixtures demonstrate
the reusable catalog. The example starts at sunset; change the hour in Settings
to see the automatic lights, or switch seasons to explore the planting palettes. Cameras
save their own roof/model/label visibility; they do not change the hour.

Everything is made from the same walls, openings, slabs, roofs, surfaces,
outbuildings, models, lights, cameras and terrain-import tools available to
users. There are no hidden buildings or imported reference images. Live HA
associations, weather and energy monitoring remain unconfigured: the demo does
not invent device readings or simulate solar/battery output.

## Quick start

Use **Node.js 22.12 or newer** and npm:

```sh
npm ci
npm run build
HOST=127.0.0.1 npm start
```

Open [localhost:3000](http://localhost:3000). Use a desktop-sized window for the
editor. See [getting started](docs/getting-started.md) for your first edit and
publication, or [deployment](docs/deployment.md) for Docker Compose.

**Trusted-network application:** there is no editor login. Anyone who can reach
the app can read drafts, upload assets, edit and publish. The server normally
binds to `0.0.0.0`; the command above restricts it to this computer. Do not expose
the unauthenticated editor directly to the internet. Home Assistant credentials
and device-control permissions are separate from editor access.

## What it supports

- Build and edit a low-poly house and garden with walls, doors, windows, floors,
  roofs, furniture, plants and lights.
- Set up flat or sloped terrain, or import elevation data for your lot.
- Trace floorplans or photos using image underlays scaled to a known measurement.
- Place reusable catalog objects or import custom 3D models in binary GLB format.
- Explore the 3D scene, save camera views and show or hide layers such as roofs,
  models and labels.
- Undo and redo editor changes.
- Manage multiple projects on your own server, autosave edits as drafts and
  explicitly publish the version shown to viewers.
- Import and export portable project backups that include effective terrain maps
  and referenced assets, with a generic flat-lot fallback for older projects.
- Export the 3D scene as a GLB file or save a PNG snapshot.
- Optionally connect to Home Assistant to link model objects to entities, view
  live status, enable opt-in device controls and display weather and power
  readings through a hosted dashboard bridge or standalone connection.

This is not CAD/BIM software, a survey tool or automatic floorplan recognition.
Rooms are labels rather than architectural polygons; roofs use supported
rectangular forms. The separate offline Home Assistant card is a limited,
read-only renderer, not the hosted editor.

## Documentation

Start with the [documentation index](docs/README.md):

- [Editing](docs/editing.md) and [projects and backups](docs/projects-and-backups.md)
- [Deployment](docs/deployment.md) and [configuration](docs/configuration.md)
- [Home Assistant](docs/home-assistant.md)
- [Architecture](docs/architecture.md) and [development](docs/development.md)
- [Privacy](docs/privacy.md) and [troubleshooting](docs/troubleshooting.md)

Contributions are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md).
Licensed under the [MIT License](LICENSE).
