# Privacy and safe sharing

## The application is not an access-control boundary

There is no editor login. Anyone who can reach the app can read drafts, fetch
assets, edit, publish, discard and upload. “Unpublished” does not mean private.
The HA parent-origin allowlist and proxy token do not protect all HTTP reads
or project editing.

Use a trusted network, VPN or externally authenticated reverse proxy covering
all routes. Do not expose the unauthenticated editor directly to the internet.
See [deployment](deployment.md).

## Reference material

Keep user-provided floorplans, photographs, survey/elevation data and other
personal inputs outside the tracked repository. Use only material you have
permission to use. Do not put an address, private location or raw source image
into the public example, fixtures, screenshots, issue reports or bundles.

Images may contain EXIF/GPS metadata; archives, terrain files, model names and
filenames may also identify a location or owner. Cropping or changing a visible
title does not necessarily remove embedded metadata or identifying geometry.
Use appropriate metadata tools and visually inspect anything you intend to
share.

Imported underlays are hosted assets. They can be retrieved by other users who
can reach the application and are included when referenced in portable project
backups. Keeping the original file outside Git does not make an uploaded copy
private.

## Stored data and credentials

- `data/projects/` contains drafts, publications and retained revisions.
- `data/assets/` contains model/image bytes and metadata.
- `data/location.json` may contain your configured coordinates.
- `data/ha-config.json` contains the HA URL and long-lived token when saved
  through the standalone connection UI. Treat it and full-data backups as
  secrets; no application-level encryption at rest is provided.
- `HA_URL`/`HA_TOKEN` can instead come from the server environment. Protect
  service configuration, environment files and diagnostic output too.
- An entered HA proxy access credential stays in page memory. It is separate
  from the HA token and does not protect project editing.
- Browser recovery, preferences and legacy model bytes live in localStorage/
  IndexedDB for that profile/origin. Clearing site data can destroy them.

Use least-privilege HA access where practical. Do not put tokens in card YAML,
project JSON, URLs, screenshots or bug reports. Project validation rejects
credential/live-state fields, but cannot detect a secret pasted into an
ordinary name/description. Removing a leaked credential from a file does not
revoke it; revoke/rotate it with its issuer.

## Exports and publications

Portable backups can disclose the whole model, embedded references, entity
names, custom asset metadata and household configuration. Scene GLB exports and
PNG snapshots can still reveal geometry or displayed information. A
layout-only export is not a privacy filter.

Portable backups also embed effective terrain heights, boundaries and grading
pads. These can identify a property even without GPS coordinates. The release
includes only synthetic demo geometry and a generic flat-lot fallback, not the
original property's reconstruction or elevation sources. Imported user maps
are preserved, not anonymized.

Publishing makes a draft the default viewing version; it is not uploading it
to a public gallery. The deployment's HTTP access rules still determine who
can retrieve it. Replacing/discarding a draft is not secure erasure: bounded
revisions, asset storage, browser recovery and external backups may retain
older content.

Before sharing:

1. Use synthetic data wherever possible.
2. Inspect JSON, embedded assets, geometry and image/model metadata.
3. Remove unnecessary names, coordinates, entity IDs and reference images.
4. Check generated bundles, exported scenes and screenshots separately.
5. Preserve third-party license/attribution requirements.

## Accuracy

This is a visualization/editor, not a cadastral, architectural, structural or
boundary survey. State which measurements are known and which are estimated.
Terrain imports use local coordinates without automatic GPS registration;
sun-location settings do not establish geographic alignment. Do not rely on
the model for safety-critical design or legal property boundaries.
