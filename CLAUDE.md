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
- archive/2026-08-eclipse-scripts/README.md: the original 2026-08-12 field project (camera scripts, field documents, the Python weather map proof of concept) and its forecast data, imported with history; read-only
  - `tools/mapa-tiempo.py`: the Python proof of concept of this app (Overpass/Nominatim places, Open-Meteo forecast, meteoblue as a contrast, a one-off Leaflet page); its docstring explains why Open-Meteo was chosen
  - `datos/eclipse-weather/`: the forecast days 2026-08-10 to 12 in the legacy day v1 format, the only copy of that run now that it is outside the Open-Meteo window
  - `mapa/`: the original generated outputs (places map, Overpass cache, the 2026-08-12 weather run)
  - the rest (`scripts/`, `docs/`, `CLAUDE.md`, the other `tools/`): camera capture and filter calibration for the eclipse, unrelated to the app

## Rules

- Everything in the repository is in English.
- `archive/` is exempt from these rules: its files stay as they were (Spanish, comments, local times). Do not edit them; its nested `CLAUDE.md` is the original project's guide, not instructions for this app.
- All times are UTC; never use the system's local time.
- Runtime dependency: Leaflet only. No tests.
- No comments in code, config or workflow files. Explanations that matter go in docs/; code speaks through names and structure.
- Commits follow Conventional Commits: `type(scope): subject` with type feat, fix, docs, refactor, style, perf, build, ci or chore; optional scope (e.g. `feat(map):`, `ci(deploy):`); imperative, lowercase subject, no trailing period.
- No commits or pushes without an explicit request from the user, one request per commit.
