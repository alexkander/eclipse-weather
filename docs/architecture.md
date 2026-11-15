# Architecture

Eclipse Weather is a static single-page app with no backend. It is built with Vite and TypeScript, and has no framework. At runtime its only dependency is Leaflet. Everything else is written by hand: the HTTP clients, the IndexedDB layer and the eclipse and Sun calculations.

## Layout

| Path | Responsibility |
| --- | --- |
| `src/config.ts` | Variables, colour breaks, API endpoints, limits and basemap settings. |
| `src/types.ts` | Domain types shared by every module. |
| `src/time.ts` | UTC day arithmetic and the Open-Meteo day window. |
| `src/api/` | `http.ts` (fetch with timeout, errors), `openmeteo.ts`, `overpass.ts`, `nominatim.ts`. |
| `src/data/loader.ts` | Orchestrates a load: province list, neighbours, outlines, places, forecasts. |
| `src/store/` | `db.ts` (IndexedDB wrapper), `repository.ts` (typed access per store). |
| `src/eclipses/` | `data.ts` (Besselian elements), `local.ts` (local maximum), `sun.ts` (NOAA Sun position), `sightline.ts` (geodesic line and ticks). |
| `src/map/` | `map-view.ts` (Leaflet), `colors.ts` (ramp), `popups.ts` (tooltip and popup HTML). |
| `src/ui/` | `app.ts` (state and controls), `panels.ts` (legend, ranking), `status.ts` (status bar, commit hash), `dom.ts`. |
| `src/io/` | `format.ts` (export schema), `export.ts`, `import.ts`. |

## Data flow

1. The province list comes from Overpass and is stored. The user chooses a province, and its neighbours are computed once with Overpass and stored.
2. **Load** goes through `loader.loadDay(day, provinces)`. Each province is handled on its own:
   - A forecast already stored for that `(day, province)` is used as is, with no network.
   - Otherwise the day must be inside the Open-Meteo window. The app makes sure the outline (Nominatim) and the places (Overpass) are stored, downloads that day from Open-Meteo and stores the result.
   - A failure in one province is reported and the remaining provinces still load.
3. Rendering always reads from IndexedDB. A day shows every province stored for it, whether downloaded or imported.
4. Pins are stored. Choosing an eclipse computes, for each pin, the local maximum and the Sun's azimuth and altitude at that instant, then draws the sight line.

## Map rendering

- **Canvas panes.** Places and sight lines share one interactive canvas pane. Province outlines sit in a lower pane that ignores the mouse. With several stacked canvases, only the top one receives clicks.
- **Outlines.** They are drawn in two passes, every halo first and then every line. If each province were drawn in full one after another, a neighbour's halo would erase the shared internal borders.
- **Colour.** One sequential single-hue ramp is used for every variable, and darker always means worse for observing. Visibility, where higher is better, is inverted. Missing data shows as translucent with a dashed ring, so it is never told apart by colour alone.
- **Theme.** Colours are CSS custom properties with a light and a dark set. On a theme change the basemap, outlines and lines are redrawn, because they read those properties when they are drawn.

## Time

Everything is UTC. A day means 00:00–23:00 UTC and the slider moves over those 24 hours. The system's local time zone is never used.
