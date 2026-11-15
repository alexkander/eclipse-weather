# Browser storage

Everything lives in a single IndexedDB database named `eclipse-weather` (version 2). Version 2 added the `sessions` store; upgrading leaves the other stores untouched. The code is in `src/store/`.

| Store | Key | Content |
| --- | --- | --- |
| `provinces` | `osmId` | `{ osmId, name, outline?, neighborIds? }`. `outline` is a GeoJSON geometry, or `null` when Nominatim had none. When it is `undefined` the outline has not been fetched yet. |
| `places` | `provinceId` | `{ provinceId, fetchedAt, places[] }`: the Overpass places of a province, reused for every day. |
| `forecasts` | `[day, provinceId]`, index `byDay` | `{ day, provinceId, provinceName, source, places[] }`. Every place carries its own coordinates, elevation and 24-hour series, so a stored day can be drawn on its own (imported places may not match the Overpass ones). |
| `pins` | `id` | `{ id, kind, name?, line, osmNodeId?, lat, lon, createdAt }`. This is the active session's working copy. `kind` is `place` or `map`; pins stored before kinds existed count as `map`. `line` says whether the pin draws a sight line for the session's eclipse. Older pins with `eclipseId` are migrated at startup to `line = eclipseId != null`. |
| `settings` | `"ui"` | The working (draft) state of the active session: province, neighbours, range (`rangeFrom`, `rangeTo`), current day and hour inside it, variable, the session's eclipse (`eclipseId`) and session name (`sessionName`). Also app-wide preferences: outline toggle, theme and active sidebar tab (`sidebarTab`). Plus `activeSessionId` and `seededSessions` (ids of the bundled seed sessions already added, so each is added only once). |
| `sessions` | `id` | `{ id, name, rangeFrom, rangeTo, provinceId, neighborIds, variable, eclipseId?, day, hour, pins[], createdAt, updatedAt }`: what **Save** last wrote. A missing `eclipseId` (records saved before it existed) means `null`. Session pins are migrated to `line` like the pins store. |

## Rules

- **Sessions and the draft.** The `pins` store and the session fields in `settings` are the active session's working copy. They are written on every change, so a reload never loses work. The `sessions` record changes only on **Save**. The app compares the two and shows the unsaved-changes dot on Save. On startup it shows a notice when the draft differs.
  - The slider position (`day`, `hour`) is saved too, but moving the slider alone does not count as an unsaved change.
  - When no active session exists (first run after sessions were added, or the record is missing), one is created from the current working state. That moves every existing pin into it.
  - Switching sessions writes the target record into the working copy: the pins store is replaced and the session fields in settings are overwritten. Deleting removes only the `sessions` record; forecasts are never deleted.
- **Seed sessions** (see architecture.md) add their forecasts, provinces and places to the shared stores without overwriting anything, and create their own session record. `seededSessions` keeps a deleted seed session from coming back.
- Forecasts are stored **per (day, province)** and shared by every session; a session only references them through its range and provinces. Loading a range only downloads the (day, province) pairs that are not stored yet; a span downloaded in one request is still split into one record per day.
- A stored day can be opened without network, even after it has left the Open-Meteo window. That is why the From and To days accept any stored day as well as the Open-Meteo window.
- **Export** saves the active session as a backup: its settings and pins, and the stored days of its range for its provinces, with those provinces and their places. **Import…** shows conflicts first and only replaces existing entries when **Overwrite existing data** is checked. See [export-format.md](export-format.md).
- Series hold integers, with `null` for missing values. Visibility is in km.
- Nothing is ever deleted automatically. Clearing the site data in the browser removes everything.
