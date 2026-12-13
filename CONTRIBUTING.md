# Contributing

Thanks for helping improve mylowpolyhouse.

1. Read the [development guide](docs/development.md) and
   [architecture](docs/architecture.md).
2. Use Node.js **22.12+**, `npm ci` and the existing npm commands.
3. Keep changes focused, with regression coverage and documentation for changed
   behavior. Use the existing Node test runner.
4. Run relevant tests; for cross-cutting changes run `npm test`,
   `npm run build` and `npm run build:ha`.
5. Describe what changed, how it was checked and any limitations. Do not claim
   live HA, browser or container validation you did not perform.

Use synthetic fixtures and the editable [demo package](examples/demo-house.json).
Never contribute private floorplans, photographs, locations, household layouts,
credentials or identifying metadata. Keep personal references outside tracked
source; see [privacy](docs/privacy.md).

Preserve supported project formats, resource/card aliases, API routes and
storage identifiers, or document and test an intentional migration. Keep editor
access separate from HA device permissions. Do not imply the open editor is
safe to expose to the internet.

Only contribute material you have the right to share. Retain applicable
third-party notices and identify any new dependencies/assets and their licenses.
The project's license is [MIT](LICENSE).
