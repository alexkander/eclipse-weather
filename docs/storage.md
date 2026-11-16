# Browser storage

Everything lives in a single IndexedDB database named `eclipse-weather` (version 3). Version 2 added the `sessions` store. Version 3 replaced the selection `provinceId` + `neighborIds` with one flat `provinceIds` set: the upgrade rewrites every session and the settings record (the old id first, then the neighbours, without duplicates), drops `withNeighbours`, and removes `neighborIds` from the province records. Other stores are untouched. The code is in `src/store/`.

| Store | Key | Content |
| --- | --- | --- |
| `provinces` | `osmId` | `{ osmId, name, outline?, geodataTimestamp? }`. `name` comes from `geodata/index.json` at every start. `outline` is a GeoJSON geometry from the province's geodata file (or an import); when it is `undefined` it has not been fetched yet. `geodataTimestamp` is the `osmTimestamp` of the geodata the outline came from. |
| `places` | `provinceId` | `{ provinceId, fetchedAt, osmTimestamp?, places[] }`: the places of a province, reused for every day. Records written before the static geodata, or by an import, have no `osmTimestamp`. |
| `forecasts` | `[day, provinceId]`, index `byDay` | `{ day, provinceId, provinceName, source, places[] }`. Every place carries its own coordinates, elevation and 24-hour series, so a stored day can be drawn on its own (imported or older places may not match the current geodata). |
| `pins` | `id` | `{ id, kind, name?, line, osmNodeId?, lat, lon, createdAt }`. This is the active session's working copy. `kind` is `place` or `map`; pins stored before kinds existed count as `map`. `line` says whether the pin draws a sight line for the session's eclipse. Older pins with `eclipseId` are migrated at startup to `line = eclipseId != null`. |
| `settings` | `"ui"` | The working (draft) state of the active session: the selected provinces (`provinceIds`), range (`rangeFrom`, `rangeTo`), current day and hour inside it, variable, the session's eclipse (`eclipseId`) and session name (`sessionName`). Also app-wide preferences: `showOutlines` (the overview layer of all province borders), theme and active sidebar tab (`sidebarTab`). Plus `activeSessionId` and `seededSessions` (ids of the bundled seed sessions already added, so each is added only once). |
| `sessions` | `id` | `{ id, name, rangeFrom, rangeTo, provinceIds, variable, eclipseId?, day, hour, pins[], createdAt, updatedAt }`: what **Save** last wrote. A missing `eclipseId` (records saved before it existed) means `null`. Session pins are migrated to `line` like the pins store. |

## Rules

- **Sessions and the draft.** The `pins` store and the session fields in `settings` are the active session's working copy. They are written on every change, so a reload never loses work. The `sessions` record changes only on **Save**. The app compares the two and shows the unsaved-changes dot on Save. On startup it shows a notice when the draft differs.
  - The slider position (`day`, `hour`) is saved too, but moving the slider alone does not count as an unsaved change.
  - When no active session exists (first run after sessions were added, or the record is missing), one is created from the current working state. That moves every existing pin into it.
  - Switching sessions writes the target record into the working copy: the pins store is replaced and the session fields in settings are overwritten. Deleting removes only the `sessions` record; forecasts are never deleted.
- **Geodata cache.** A province's outline and places are fetched again only when both `geodataTimestamp` and the places' `osmTimestamp` differ from the `osmTimestamp` of the served `index.json`, or when they are missing. Offline, the stored copy is used whatever its timestamp. An import that overwrites an outline clears `geodataTimestamp`, so the next selection replaces it with the current geodata.
- **Seed sessions** (see architecture.md) add their forecasts, provinces and places to the shared stores without overwriting anything, and create their own session record. `seededSessions` keeps a deleted seed session from coming back.
- Forecasts are stored **per (day, province)** and shared by every session; a session only references them through its range and provinces. Loading a range only downloads the (day, province) pairs that are not stored yet; a span downloaded in one request is still split into one record per day.
- A stored day can be opened without network, even after it has left the Open-Meteo window. That is why the From and To days accept any stored day as well as the Open-Meteo window.
- **Export** saves the active session as a backup: its settings and pins, and the stored days of its range for its provinces, with those provinces and their places. **Import…** shows conflicts first and only replaces existing entries when **Overwrite existing data** is checked. See [export-format.md](export-format.md).
- Series hold integers, with `null` for missing values. Visibility is in km.
- Nothing is ever deleted automatically. Clearing the site data in the browser removes everything.
