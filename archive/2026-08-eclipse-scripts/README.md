# 2026-08 eclipse scripts (archive)

Archive of the original field project for the total solar eclipse of 2026-08-12, observed near Teruel (Spain). It comes from the private repository `202608-eclipse-scripts`, imported with its history and filtered. It is kept for reference and for its data: nothing here is built, served or deployed with the app.

## Rules for this folder

- **Read-only.** Do not refactor, translate or reformat these files. Their value is that they are what was used and produced in August 2026.
- **Exempt from the repository rules.** The files are in Spanish, the scripts have comments, and the times in some documents are local (CEST). The English-only, no-comments and UTC rules of the root `CLAUDE.md` apply only to new files written around the archive, such as this README.
- **`CLAUDE.md` here is the original project's agent guide** (in Spanish). It describes the camera (Sony a7R IIIA over gphoto2), the solar filter calibration, the eclipse timings and the UTC clock rule. Its instructions are about that field project and its laptop, not about eclipse-weather. Read it for context only.
- New commits use the `chore(archive):` type and scope.

## What is here

| Path | What it is |
| --- | --- |
| `CLAUDE.md` | The original project's knowledge base: event timings for Teruel (maximum 18:31:51 UTC, epoch `1786559511`), hardware, gphoto2 traps, buffer limits, focus, filter measurements and exposure tables. |
| `etapas.txt` | The list of eclipse phases to capture and the planned shot type for each. |
| `tabla-disparos-eclipse.ods` | The shot table (spreadsheet). |
| `docs/plan-totalidad.html`, `docs/secuencia-totalidad.html`, `docs/presets-mr.html` | Field documents: the totality capture plan, the timed sequence and the camera memory-recall presets. |
| `docs/app-totalidad.html` | A single-page countdown app for the field, driven by the wall clock and chained to the contacts. |
| `docs/calibrada/` | The same three documents generated for 200, 300 and 600 mm after the filter calibration. |
| `docs/informe-nubosidad-visuales.html` | Cloud-cover report for the two candidate observation points, made from the forecast run. |
| `docs/prompt-parametros.txt` | The prompt used to compute the exposure parameters. |
| `scripts/` | Bash scripts that drive the camera over USB: `totalidad.sh` (the totality sequence), `registrar-presets*.sh` and `verificar-presets-*.sh` (write and check the presets per focal length). |
| `tools/mapa-lugares.py` | Map of churches, chapels, towers, viewpoints and monuments around a point, from OpenStreetMap through Overpass. |
| `tools/mapa-tiempo.py` | **The proof of concept of eclipse-weather.** Python script that fetches the places of several provinces from Overpass/Nominatim, downloads the hourly Open-Meteo forecast for them (or scrapes meteoblue for a few places, as a contrast) and writes a one-off Leaflet page navigable hour by hour. Its docstring explains why Open-Meteo was chosen over meteoblue. |
| `tools/medir-filtro.py` | Measures the solar filter density from test shots. |
| `tools/generar-calibrada.py` | Generates `docs/calibrada/` and the per-focal-length scripts. |
| `mapa/` | **Generated data.** Output of the two map tools, kept as it was produced (see below). |
| `datos/eclipse-weather/` | **The August forecast in this app's format.** See below. |

Left out on purpose: the photos, and the tools that process them (centring, exposure selection, timelapses, compositions, contact sheets, Instagram exports, artefact checks).

## Data

- `mapa/lugares-segura-de-los-banos-teruel-espana-60km.{csv,geojson,html,kml}`: places within 60 km of Segura de los Baños, output of `mapa-lugares.py` (2026-08-09).
- `mapa/.cache/overpass-<relation>-city-town-village.json`: the raw Overpass answers for the four provinces (Zaragoza, Teruel, Soria, Guadalajara) cached by `mapa-tiempo.py` (2026-08-12).
- `mapa/tiempo-zaragoza-teruel-soria-guadalajara.{geojson,html}`: the forecast run of 2026-08-12 12:29 UTC over those four provinces, output of `mapa-tiempo.py`. The `.geojson` holds the places and their raw hourly series.
- `datos/eclipse-weather/eclipse-weather-2026-08-{10,11,12}.json`: the same run converted to the legacy **day v1** export format of eclipse-weather, one file per UTC day (see [docs/export-format.md](../../docs/export-format.md)). They can be imported with **Import…**. `SHA256SUMS` checks them. These days are beyond the Open-Meteo window, so this is the only copy of that forecast; the app's bundled seed session (`public/seed/eclipse-2026-08-12.json`) holds the same days.

The `mapa/` files were never committed in the original repository (its `mapa/` folder was ignored). Their commits carry the files' modification time as the author date.

## History

The folder was imported in a single commit. Its message lists every original commit of `202608-eclipse-scripts` it includes, in date order, and the dates of the generated `mapa/` files. The original repository keeps the full history.
