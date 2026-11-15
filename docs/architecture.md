# Architecture

Clear Sky for the Eclipse (repository and package `eclipse-weather`) is a static single-page app with no backend. It is built with Vite and TypeScript, and has no framework. At runtime its only dependency is Leaflet. Everything else is written by hand: the HTTP clients, the IndexedDB layer and the eclipse and Sun calculations.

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
| `src/ui/` | `app.ts` (state and controls), `backup-dialogs.ts` (export and import panels), `panels.ts` (legend, ranking), `loading.ts` (load progress panel), `pin-tooltip.ts` (pin details tooltip), `status.ts` (status bar, commit hash), `dom.ts`. |
| `src/io/` | `format.ts` (backup v2 and day v1 schemas), `export.ts` (backup), `import.ts` (parse, plan, apply). |

## Data flow

1. The province list comes from Overpass and is stored. The user chooses a province, and its neighbours are computed once with Overpass and stored.
2. **Load** goes through `loader.loadRange(range, provinces)`. Each province is handled on its own:
   - Days of the range already stored for that province are skipped, with no network.
   - Missing days outside the Open-Meteo window are counted and reported, never requested.
   - The remaining missing days are grouped into contiguous spans (`contiguousSpans`). For each span the app makes sure the outline (Nominatim) and the places (Overpass) are stored, then requests every batch of 50 places once with `start_date`/`end_date` covering the span, splits the answer per day and stores one record per day.
   - A failure in one province is reported and the remaining provinces still load.
3. Rendering always reads from IndexedDB. The records of the whole range are read once (`forecasts.inRange`) and kept in memory per day, so moving the slider across days needs no further reads. They are read again after a range change, Load and Import. A day shows every province stored for it, whether downloaded or imported.
4. Pins are stored. For each pin with `line` on, the session's eclipse gives the local maximum and the Sun's azimuth and altitude at that instant, then draws the sight line.

## Pins

There are two ways to create a pin, and both produce the same stored `Pin` type (see `kind`):

- **From a place.** A place's popup has a **Pin here** button. It creates a pin at the place's exact coordinates, named after the place (`kind: 'place'`). If a pin already sits there, the button becomes **Remove pin**.
- **From the map.** A plain click on empty map opens a small popup with the coordinates (5 decimals) and an **Add pin** button (`kind: 'map'`). The pin is never dropped on the click itself, so a stray click creates nothing.
  - Leaflet only fires `click` for real clicks, never after a drag or zoom.
  - Place circles, pins and the sight line stop the event (`bubblingMouseEvents: false`), so clicking them never opens this popup.
  - A click that only closes an open popup does not open a new one.
  - Escape closes the popup.

**Pins with and without a line; one eclipse per session.** A pin has a boolean `line` (off for new pins), toggled with **Line** in its row. The **Eclipse** select at the right end of the toolbar is the session's eclipse (`eclipseId` in settings and in the session record). Every pin with `line` draws its sight line for that eclipse: local maximum, azimuth, towards/away lengths and ticks. Changing the eclipse redraws them all. With **None**, no line is drawn, the pins keep their flag, and their details say "Select an eclipse to draw the line". The eclipse is part of the dirty check, the export's `session` block and session switching; a session without it means `null`. The **Eclipse hour** button and the clock use the session eclipse at the selected pin, or else the first pin with a line, or else the first pin.

Before the `line` flag, each pin stored its own `eclipseId`. At startup, `migrateLegacyPins()` rewrites the pins store and every session's pins with `line = eclipseId != null` and drops `eclipseId`. Reads also normalise through `normalizePin`, so a legacy record can never reach the UI.

**How each kind is drawn.**

- **Place pins** are drawn like the old map's highlighted places.
  - The place's own circle is enlarged by 4 px of radius, gets a 3 px accent stroke, and is filled with the forecast colour for the current day, hour and variable. It follows the slider, the variable and day changes like any other place.
  - With no data for that day, it uses the no-data style (faded and dashed), keeping the accent stroke.
  - The pin is linked to its place by `osmNodeId`, falling back to the same coordinates.
  - Clicking it opens the place popup (forecast table), followed by the pin's line details and **Remove pin**.
  - Place pins are **not draggable**; to look elsewhere, add a map pin.
  - They are drawn on the data canvas after places and sight lines, so nothing covers them.
- **Map pins** are a plain accent ring with no forecast colour. They can be dragged.

Both kinds share one sidebar list. Each row has two lines: the kind tag, the name and an **ⓘ** button, then a bottom bar with **Line** and two icon buttons on the right: Locate on map (crosshair) and Delete pin (trash can, danger colour on hover and focus), each at least 28 px.

The ⓘ button (`aria-label="Pin details"`) opens a floating tooltip with everything the map popup shows:
- kind, name and coordinates;
- for a pin with a line, the session eclipse with time of maximum in UTC, azimuth/altitude, magnitude and line lengths, or "Select an eclipse to draw the line" when the session has none; for a pin without one, "No line";
- for place pins, the place's forecast at the current hour (current variable, temperature, wind).

It opens on hover and on focus, and closes on mouse leave, blur or Escape. A tap or click pins it open; a second tap, or a tap elsewhere, closes it. It is positioned in viewport coordinates, clamped to the edges, and flips above the button when there is no room below. While open, it refreshes on hour, variable, day and eclipse changes.

The name is the place name, the name from an imported file, or the coordinates. Every pin can be centred on the map and deleted; map pins can also be dragged. Names are not editable: a pin keeps the name it got at creation (the place name, the coordinates for map pins, or the name in an imported file).

## Local first

## Date range and timeline

- **Range.** From and To are `<input type="date">` values read as UTC days. Each end must be inside the Open-Meteo window or a day already stored; days in between may be neither and simply show no data. The range is limited to `RANGE.maxDays` (180). An invalid end is refused with a status message and the inputs return to the current range. Moving From past To, or To before From, moves the other end with it. The range is saved in settings; when the saved range is no longer valid (for example its days left the window and were never stored), the default is today plus the next two days.
- **Slider.** One step per hour of the range (`days × 24`). The position maps to the current day and hour; crossing into another day re-renders that day's places from the in-memory range records. A render token drops stale renders when the slider moves quickly.
- **Coverage bar.** One equal segment per day, placed above the slider with the same geometry. A range input's thumb centre travels between half a thumb from each edge, so the bar and the day ticks use `--edge = thumb/2 − (100% − thumb) / (2 × steps)` as inline margins. With that offset each segment spans exactly the 24 hourly positions of its day, and the ticks fall on the day boundaries. Segment colours: empty (nothing stored for the selected provinces), light blue (some), blue (all). With no province selected, a segment is blue when any province is stored for that day. The current day is outlined. Segments are not tab stops, because the slider already covers keyboard use.
- **Eclipse hour.** The button appears when the session eclipse's maximum at the selected pin (or the first line pin), rounded to the hour, falls on a day of the range, and jumps the slider there.

## Sessions

The toolbar holds the session name, **Save** and **Export**. The rules for the draft and the saved record are in [storage.md](storage.md).

- `App.workingSession()` builds the current state. `comparableSession()` reduces a session to the compared fields: name, range, provinces, variable, eclipse, and pins sorted by id with a fixed key order. `isDirty()` compares the working state with the stored record.
- `renderSaveState()` runs after every settings update and every pin render. It toggles the dot (`.session-save.dirty`) and updates the button's `aria-label` and `title`.
- **Save** (or Enter in the name field) writes the record and shows "Saved" for 2 s. An empty name field keeps the saved name.
- **Export** downloads the working state with `downloadSessionBackup`, unsaved changes included, and says so in the status bar.
- Import merges pins into the working pins of the active session.

**Session picker** (`src/ui/session-picker.ts`). The list icon between the name and Save opens an in-page popover (`role="dialog"`, `aria-haspopup`, `aria-expanded`), positioned below the button. At 760 px or less it spans the full width under the toolbar. `App` supplies a `SessionPickerHost` with list, save, switch, create and delete.

- **Rows**: sessions sorted by `updatedAt`, newest first, showing name, range, pin count (as saved) and update time in UTC. The active row is marked and has `aria-current`.
- **Switch** (`App.activateSession`): the target record is written into the working copy. `pins.replaceAll` swaps the pins store in one transaction, and settings take its province, neighbours, variable, day, hour and name. The range goes through `setRange`, which reloads the in-memory range records and the coverage bar. The province select, pins and map are re-rendered and neighbours are resolved again. No network is used except neighbours that were never stored. A saved range that is no longer valid (its days left the window and were never stored) falls back to today plus two days, with a warning.
- **New session**: copies the current range, provinces, variable and slider position, takes the default name and an empty pin list, is saved at once and becomes active.
- **Delete**: an inline "Delete …? Yes / No" row, never `window.confirm`. The active session's ✕ is disabled, as is every ✕ when only one session exists; `App.deleteSession` enforces both rules again.
- **Unsaved changes**: when the active session is dirty, switching or creating first shows an inline choice. **Save and switch** saves and then switches, **Discard changes and switch** overwrites the working copy with the target, **Cancel** goes back to the list. Changes are never dropped without that choice.
- **Import…** sits next to **+ New session**. It closes the popover and opens the file picker; the import dialog then works as before. It is disabled while Load runs, and the popover re-renders when the busy state changes.
- **Keyboard and closing**: ↑/↓/Home/End move focus across New session, Import…, the choice buttons and the rows; Enter activates. The app's ←/→ hour shortcuts are ignored inside the popover. It closes on Escape (focus returns to the button), on a pointer press outside it, and after a switch or a new session.

## Seed sessions

`SEED_SESSIONS` in `src/config.ts` lists bundled sessions as `{ id, file }`. For now there is one: `eclipse-2026-08-12` → `public/seed/eclipse-2026-08-12.json`, a v2 backup with a `session` block. The files sit in `public/`, so they are copied to `dist/` as static assets and fetched only when needed; they are never part of the JS bundle.

- After the first render and after the default session is restored or created, `App.runSeeds()` runs without blocking anything. It handles every seed whose id is not in `settings.seededSessions`.
- `loadSeedSession` (`src/data/seed.ts`) fetches the file relative to `document.baseURI` (so it works under the Pages sub-path), parses it with the normal import parser, and calls `importAsNewSession(file, false)`:
  - provinces, outlines, places and forecasts go to the shared stores, skipping every `(day, province)` that already exists, so user data is never overwritten;
  - a **separate** session record is created from the `session` block and the file's pins (name, range, provinces, variable, eclipse; day = the eclipse day when inside the range, hour 12).
- Only after that succeeds is the id added to `settings.seededSessions`. A failed fetch or parse shows a warning in the status bar and is retried on the next start. A seed that succeeded never runs again, so deleting its session is final.
- The active session never changes. The status bar says "Added session …", and the session appears in the picker.
- To add a future eclipse: put its session backup under `public/seed/` and add an entry with a new id.

**Import as new session** in the import dialog uses the same `importAsNewSession` path for a single file that has a `session` block. The **Overwrite existing data** checkbox applies to its forecasts, and the active session is not changed.

## Analytics and privacy

`src/analytics.ts` loads the self-hosted Umami tracker only in production, on `eclipse-weather.alexkander.dev`, with a configured website id, no DNT/GPC signal and no `umami.disabled` opt-out. Besides the automatic page view, it sends a single `outbound-link` event carrying only the target hostname. The **Privacy** footer link goes to `privacy.html`, a second Vite entry (`build.rollupOptions.input`) with static policy text. Its script, `src/privacy.ts`, adds the analytics opt-out and **Delete all local data**. Details, records of processing and the date rule are in [privacy.md](privacy.md).

## Sidebar tabs

The sidebar has a tab list (`role="tablist"`) with **Provinces & pins** and **Places**. Arrow keys, Home and End move between tabs, and the active tab is saved in settings (`sidebarTab`). Both panels are always rendered, even when hidden, so switching is instant. Each panel scrolls on its own inside the sidebar. The pin tooltip closes when the Pins panel is hidden.

**Startup and re-renders never await the network.** At startup the app draws everything it has stored first: the range, province list, the day's places and outlines, and the pins. Only then does it start network work, without awaiting it: the province list when none is stored, and the neighbours of the selected province. Changing province likewise re-renders at once. The neighbours box says "Finding the neighbours…" until Overpass answers or fails. A reply that arrives after the user picked another province is ignored. The only flow that waits on the network is the one the user starts explicitly with **Load**.

## Loading progress and cancel

While **Load** runs, the button shows a spinner and "Loading…". Every control that could start conflicting work is disabled: From, To, province, neighbour checkboxes, province-list refresh, Export and Import. A panel at the top centre of the map, which stays pannable, shows:

- an overall bar over the selected provinces;
- a title such as `Loading 2026-11-15 – 2026-11-17 · province 2/4`;
- the current step, for example `Teruel · places from Overpass (mirror 1/3: …, up to 120 s)…`, `Teruel · days 2026-11-15 – 2026-11-17 · forecast batch 3/5 (Open-Meteo, 239 places)…`, or `Teruel · waiting 62 s (Open-Meteo rate limit, attempt 2/8)… 41 s left`, with a live countdown;
- the finished provinces, each marked ✓ (saved, or already saved with no network), ✗ (failed, with the reason) or – (cancelled).

The steps come from `loader.loadRange(range, provinces, observer, signal)`. **Cancel** aborts the shared `AbortSignal`, which `fetchText`, the retry and batch waits, Overpass mirror failover and Nominatim throttling all honour. Provinces and spans already finished stay saved. A span interrupted halfway saves nothing, because its records are only written after every batch of the span has arrived; earlier spans of the same province are kept. Provinces not yet started are reported as cancelled. The panel closes and the busy state is cleared in `finally` blocks, so an error can never leave a stuck spinner or disabled controls. The summary stays in the status bar.

## Plain HTTP and errors

- **No secure context on the LAN.** The dev server is opened over plain HTTP at the LAN address, which is not a secure context. APIs limited to secure contexts (`crypto.randomUUID`, `crypto.subtle`, `navigator.clipboard`, …) are undefined there, even though they work on the HTTPS deployments and on `localhost`. Pin ids come from `src/id.ts`, which falls back to `crypto.getRandomValues` (available everywhere). Any new secure-context API needs a fallback like this one.
- **Errors are never swallowed.** Every asynchronous UI handler goes through `App.guard`, which logs the error to the console and shows it in the status bar. A global `unhandledrejection` listener in `main.ts` catches anything that escapes.

## Map rendering

- **Canvas panes.** Places and sight lines share one interactive canvas pane. Province outlines sit in a lower pane that ignores the mouse. With several stacked canvases, only the top one receives clicks.
- **Outlines.** They are drawn in two passes, every halo first and then every line. If each province were drawn in full one after another, a neighbour's halo would erase the shared internal borders.
- **Colour.** One sequential single-hue ramp is used for every variable, and darker always means worse for observing. Visibility, where higher is better, is inverted. Missing data shows as translucent with a dashed ring, so it is never told apart by colour alone.
- **Theme.** The icon button left of the title shows a moon in the light theme and a sun in the dark one, and switches to the other. Until it is first pressed, the theme follows the system. Colours are CSS custom properties with a light and a dark set. On a theme change the basemap, outlines and lines are redrawn, because they read those properties when they are drawn.

## Time

Everything is UTC. A day means 00:00–23:00 UTC and the slider moves over those 24 hours. The system's local time zone is never used.
