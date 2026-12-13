# Editing

Enter Edit mode with the top-right pencil in a desktop-sized window. Edits
autosave to the server draft; **Publish** makes them the viewing version.
**Discard changes** restores the publication after confirmation. See
[project semantics](projects-and-backups.md) before replacing a draft.

## Supported elements

| Element | Editing model |
| --- | --- |
| Walls | Exterior/interior segments with dimensions and openings |
| Doors and windows | Openings attached to walls |
| Rooms | Positioned name labels, not enclosed architectural polygons |
| Floors and decks | Polygon slabs |
| Roofs | Rectangular flat, gable and hip forms |
| Site surfaces | Ground polygons for paths, paving and similar areas |
| Outbuildings | Supported rectangular building primitives |
| Lights | Editable placement and lighting properties |
| Catalog models | Plants, furnishings, vehicles, electronics, solar and other objects |
| Custom models | Imported binary `.glb` assets |
| Cameras | Position, target, layers and an optional default startup view |

Use **2D draft** and **Grid** when tracing a plan. The tool panel's
**Editing help** lists placement and keyboard controls. Use the outliner and
inspector for selecting objects and entering precise values. Geometry uses
metres, with horizontal coordinates `[x, z]` and vertical height on `y`.

Generate a roof for the intended wall group/selection rather than spanning
unrelated detached structures. A roof is a supported primitive, not an
arbitrary boolean solid or an automatically solved roof junction.

## Terrain and lot

**Terrain & lot setup** can create a flat/sloped lot, optionally bounded by a
custom polygon, or import elevation data. Polygon input needs at least three
lines, each containing exactly one `x,z` pair.

Terrain replacement normally keeps placed objects. A blank-lot action that
clears objects requires confirmation. Check heights after changing the ground;
Undo can reverse the change. **Reset to flat terrain** keeps objects and the
parcel, enters Edit mode and remains undoable; Publish is separate. Default/
reset terrain is generic rather than a survey of a real property.

Supported elevation inputs:

- ASCII Grid (`.asc`/`.grd`).
- CSV/text height matrices or point lists; explicit `x,z,elevation` headers
  avoid ambiguity.
- Terrain JSON with a positive metre `step` and grid elevations in `heightsCm`.
- Limited GeoTIFF: uncompressed, single-band, strip-based, north-up, square
  metre pixels, with 16/32-bit integer or float32 heights.

Convert compressed/tiled GeoTIFF, geographic-coordinate or feet-based data
before importing. Raster/CSV imports are centred locally, not automatically
aligned to GPS. Terrain JSON can retain explicit local coordinates. Do not
assume an imported height grid proves the model's boundaries or accuracy.

## Floorplan/photo underlays

Use **Floorplan / photo underlay** for PNG, JPEG or WebP references. Set its
transform, then use **Calibrate 2-point scale** against a known measurement.
Image placement and calibration are project data and travel in portable
backups with the referenced image bytes.

An underlay is a tracing aid: it does not create walls, infer rooms or modify
terrain. Keep personal originals outside tracked source. Uploaded references
are served by the application and are not private from other reachable users;
read [privacy guidance](privacy.md).

## Models, elevation and lights

**Add model** contains reusable categories, including electronics, garden/yard
objects and energy models. Individual electronics and pumps can be positioned,
rotated, scaled and associated with entities through the normal inspector.
The height-above-floor/ground control adjusts model elevation.

Solar panels and arrays can be placed on visible roofs, with manual elevation
adjustment when needed. Roof-mounted objects obey both the Roofs and Models
layer switches. Adding a blank project does not automatically add a household
solar array.

Use **Import custom model (.glb)** for a binary GLB up to 20 MiB. Text `.gltf`
files are not supported. Keep custom models reasonably small for mobile GPUs;
an asset's byte size does not alone describe its rendering cost.

## Cameras and layers

- Toggle roofs, models, room labels, entity labels and other layers in
  **Layers**.
- Select a camera, then orbit/pan/zoom and use **Set default view** to update
  that camera's angle, zoom and layers and mark it as the startup view.
- Use **+ Save camera** first if you want to retain the original camera too.
- Publish camera changes to use them on future visits. Entering Edit mode's
  temporary roof hiding does not rewrite a camera's saved layers.

Camera/layer menus collapse on compact screens. **Hide panels** changes only
the overlay visibility, not saved layer or monitoring preferences.

## History and entity labels

Undo/Redo applies to editor changes; it is not an unlimited server history or
a substitute for backups. Imported replacements and model changes still need
explicit publication.

An entity association's non-empty **Label** adds a clickable model-attached
label. In Edit mode, drag it or focus it and use arrows: 10 px per step,
Shift + arrow for 1 px. **Reset label position** restores its default.
Offsets follow Undo/Redo, publication, discard and backups. Room labels are
separate. See [Home Assistant](home-assistant.md#entity-associations).

## Limits

No automatic floorplan recognition, BIM interchange, arbitrary CSG, structural
analysis or survey certification is provided. Imported GLBs are placed models,
not decomposed into editable walls or furniture. Supported legacy documents
can be migrated, but source-only procedural assemblies that are absent from
their saved layout cannot be reconstructed from that layout.
