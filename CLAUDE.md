# eclipse-weather

A static web app built with Vite, TypeScript and Leaflet: cloud forecast along the Sun's direction during an eclipse. See README.md for commands.

## Docs

- docs/architecture.md: modules, data flow, map rendering decisions
- docs/apis-and-limits.md: Open-Meteo batching and retries, static geodata requests, basemap
- docs/geodata.md: static OSM geodata files, the osmium generator, the monthly refresh workflow, licence
- docs/storage.md: IndexedDB stores and rules
- docs/eclipses.md: Besselian elements, local maximum, sight line, line lengths per eclipse
- docs/export-format.md: backup v2 export/import (with the optional session block) and the legacy day v1 format
- docs/deployment.md: GitHub Pages and home lab S3, secrets, rollback, commit hash
- docs/privacy.md: privacy design rules, records of processing, third parties, analytics, the privacy page and its date rule

## Rules

- Everything in the repository is in English.
- All times are UTC; never use the system's local time.
- Runtime dependency: Leaflet only. No tests.
- No comments in code, config or workflow files. Explanations that matter go in docs/; code speaks through names and structure.
- Commits follow Conventional Commits: `type(scope): subject` with type feat, fix, docs, refactor, style, perf, build, ci or chore; optional scope (e.g. `feat(map):`, `ci(deploy):`); imperative, lowercase subject, no trailing period.
- No commits or pushes without an explicit request from the user, one request per commit.
