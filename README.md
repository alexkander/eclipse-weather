# Clear Sky for the Eclipse

Cloud forecast along your line of sight to the eclipse.

A web app with no backend for checking the cloud forecast in the direction you will look during a solar eclipse (2026-08-12, 2027-08-02 and 2028-01-26) from anywhere in Spain.

- Pick a **From** and **To** range of UTC days in the hour bar, then click provinces on the map: each click adds a province to the selection and downloads its missing days in the background, and clicking it again removes it (and cancels its download). Hovering shows each province's name and what a click will do. **Selected provinces** (Data & pins tab) lists the selection, each with a × to remove it, plus **Clear all** when two or more are selected. **Load** queues the missing days of the range for every selected province. Downloads run one province at a time in the background: a card at the top right of the map shows the current province, places done, the queue and any rate-limit wait, with a × per province, **Cancel all**, and **Retry** for failures, and each row of Selected provinces shows its progress. Places appear on the map batch by batch, and the slider, range, sessions, Save and Export stay usable meanwhile. Removing never deletes stored data, so selecting a province again shows it at once. Provinces, towns and villages come from OpenStreetMap data bundled with the app, and the hourly forecast from Open-Meteo. Everything is stored in the browser (IndexedDB), so a saved day opens without network.
  - Right-click the map (long-press on touch) for **Add pin** and, inside a selected province, **↻ Reload <province>**, which downloads that province's forecasts for the range again (the days Open-Meteo still serves) and replaces the stored ones.
  - The range may start and end on any day inside the Open-Meteo window (92 days back, 16 days ahead) or on any day already stored in the browser, up to 180 days long.
  - The slider runs hour by hour over the whole range; ◀ ▶ and the arrow keys step one hour and cross days. **Eclipse hour** jumps to the eclipse when its day is in the range.
  - The bar above the slider has one segment per day: empty when nothing is stored for the selected provinces, light blue when some are, blue when all are. Hover a segment to see which provinces are stored; click it to jump to 12:00 UTC of that day.
- Only the selected provinces draw their places; stored data of other provinces stays in the browser and appears again, with no download, when you select them. Pins are always shown, coloured by their forecast when it is stored.
- The sidebar has two tabs: **Data & pins** (selected provinces, day data, **Show all province borders** and the pins list) and **Places** (the **Show** variable select that colours the map, the colour legend and the ranking of places, best first).
- Add pins and choose the session's **Eclipse** (right end of the toolbar). For each pin with **Line** on, the app computes the local maximum from NASA's Besselian elements and draws the sight line towards the Sun's azimuth.
  - To pin a place, click it and press **Pin here**.
  - To pin any other spot, right-click the map (long-press on touch) and press **Add pin**.
  - Every pin appears in the sidebar list, where you can centre or delete it. Pinned places keep their forecast colour, drawn larger with an accent ring. Map pins can be dragged to move them.
  - A pin either has a line or not: the **Line** toggle in its row (off for new pins). Every line uses the session's eclipse, so changing **Eclipse** redraws them all; with **None** no lines are drawn, but pins keep their Line setting.
  - The eclipse and each pin's Line setting are saved with the session and included in backups.
- Work happens in a named **session**: its name, range, provinces, variable, slider position and pins. The name field, **Save** and **Export** sit next to the title.
  - **Save** writes the current state into the session. An orange dot on Save means something differs from what was saved. Unsaved changes are kept as a draft across reloads, with a notice at startup, so nothing is lost.
  - On the first start a session named like "Session 2026-11-15 22:40 UTC" is created and takes over any existing pins.
  - The data of the past eclipse also loads once, in the background, as an extra session in the list: **Eclipse 2026-08-12 · Aragon and Castile** (Zaragoza, Teruel, Soria and Guadalajara, 10–12 August 2026, with its pins). The active session is not changed. Deleting it is final; it is not added again.
  - The list button next to the name opens the saved sessions, most recently updated first, each with its range, pin count and last update (UTC). Click one to switch to it; nothing is downloaded, because forecasts are shared. **+ New session** starts an empty one with the current range and provinces. ✕ deletes a session after an inline confirmation; the active session can't be deleted and one always remains. With unsaved changes, switching first asks: **Save and switch**, **Discard changes and switch** or **Cancel**.
  - **Export** downloads the session as a JSON backup: its settings, its pins and the stored forecasts of its range and provinces.
- **Import…** (in the sessions list, next to **+ New session**) reads backups and older per-day files, shows what is new and what would conflict, and lets you skip or overwrite the conflicts. Imported pins join the current session; forecasts are shared by every session. A single file with a session block can instead be imported with **Import as new session**, which creates a separate session from it.
- The button left of the title switches between the light and dark themes.

Visit statistics: the production site at alexkander.dev/eclipse-weather counts page views with self-hosted, cookie-free Umami. Do Not Track and Global Privacy Control are respected. **Privacy** in the footer opens the privacy policy (`privacy.html`), which lists every service the app calls, offers an analytics opt-out and a button to delete all local data. Everything you create stays in your browser. See [docs/privacy.md](docs/privacy.md).

## Development

```sh
npm install
npm run dev        # http://localhost:5173
npm run build      # type-check and build into dist/
npm run preview    # serve dist/
npm run geodata -- spain-latest.osm.pbf canary-islands-latest.osm.pbf   # regenerate public/geodata/ (needs osmium-tool)
```

Node 24 or later is recommended (CI uses Node 24).

## Deployment

Every push to `main` builds the app and publishes the same build to <https://alexkander.dev/eclipse-weather/> and to the GitHub Pages mirror at <https://alexkander.github.io/eclipse-weather/>. See [docs/deployment.md](docs/deployment.md) for the details.

## Documentation

- [Architecture](docs/architecture.md)
- [APIs and limits](docs/apis-and-limits.md)
- [Browser storage](docs/storage.md)
- [Geodata](docs/geodata.md)
- [Eclipses and sight lines](docs/eclipses.md)
- [Export format](docs/export-format.md)
- [Deployment](docs/deployment.md)
- [Privacy](docs/privacy.md)

Data: © OpenStreetMap contributors, Open-Meteo (CC BY 4.0), Esri basemap, NASA eclipse elements (F. Espenak).

The files in `public/geodata/` are derived from OpenStreetMap data, © OpenStreetMap contributors, available under the [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/) and obtained through the [Geofabrik](https://download.geofabrik.de/) Spain and Canary Islands extracts. They are made available under the same licence.
