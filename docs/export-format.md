# Export and import formats

**Export** (next to the session name) writes the current session as a backup (format v3): its range, selected provinces, variable and pins, plus the stored forecasts for the (day, province) pairs of its range and selected provinces. It exports what is on screen, unsaved changes included. After an import, if none of the imported days fall inside the current range, the range moves to cover the imported days. **Import…** (in the session picker, next to **+ New session**) reads v3 and v2 backups **and** v1 day files, one or more at a time. The schemas live in `src/io/format.ts`, the export in `src/io/export.ts`, and parsing, planning and applying in `src/io/import.ts`.

## Backup v3 (`eclipse-weather/backup`)

File name: `<session-name-slug>_<from>_<to>.json`, for example `teruel-scouting_2026-08-10_2026-08-12.json`. The slug is the session name in lower case, without accents, with every run of other characters turned into `-`; an empty slug becomes `session`. Older exports were named `eclipse-weather-backup-<from>_<to>.json`; the name plays no part in import.

```jsonc
{
  "format": "eclipse-weather/backup",          // required, exact string
  "version": 3,                                // required: 3, or 2 for older backups
  "exportedAt": "2026-11-15T15:00:00Z",        // informative
  "range": { "from": "2026-08-10", "to": "2026-08-12" },  // UTC days, inclusive; null for a pins-only backup
  "units": { "cloud_cover": "%", "visibility": "km", "...": "..." },  // informative
  "provinces": [                               // required array: every province used in "days"
    {
      "osmRelationId": 349002,                 // required
      "name": "Teruel",                        // required
      "outline": { "type": "Polygon", "coordinates": [] },  // GeoJSON geometry or null
      "places": [                              // the province's place list, or null if it was never fetched
        { "osmNodeId": 123456, "name": "Teruel", "lat": 40.3456, "lon": -1.1065, "kind": "city", "population": 35000 }
      ]
    }
  ],
  "days": [                                    // required array
    {
      "day": "2026-08-12",                     // required, UTC day
      "provinces": [
        {
          "osmRelationId": 349002,             // required, must be listed in "provinces"
          "source": { "provider": "open-meteo", "model": "best_match", "fetchedAt": "2026-08-12T12:29:03Z" },
          "places": [                          // same place shape as v1
            {
              "osmNodeId": 123456, "name": "Teruel", "lat": 40.3456, "lon": -1.1065,
              "kind": "city", "population": 35000, "elevation": 915,
              "series": { "cloud_cover": ["24 values"], "...": "..." }
            }
          ]
        }
      ]
    }
  ],
  "pins": [                                    // required array: the session's pins (older backups: every pin in the browser)
    { "id": "1f0c…", "kind": "place", "name": "Teruel", "line": true, "osmNodeId": 123456, "lat": 40.3456, "lon": -1.1065, "createdAt": "2026-11-15T15:00:00Z" },
    { "id": "8a2d…", "kind": "map", "name": null, "line": false, "lat": 40.5, "lon": -1.2, "createdAt": "2026-11-15T15:01:00Z" }
  ],
  "session": {                                 // optional: present in session exports
    "name": "Teruel scouting",
    "range": { "from": "2026-08-10", "to": "2026-08-12" },
    "provinceIds": [349002, 349005, 349030],   // the selected provinces, a flat set
    "variable": "cloud_cover",
    "eclipseId": "2026-08-12"                  // optional: the session's eclipse, used by every pin with a line; missing means null
  }
}
```

`session` is optional: backups without it, and v1 day files, still import. When present it must be an object; import shows its `name` in the file list. **Import** merges into the active session and ignores the block. **Import as new session**, offered when a single file has the block, creates a separate session from it: name, range (missing parts fall back to the file's days), `provinceIds`, `variable` (unknown → `cloud_cover`) and `eclipseId` (unknown → `null`), with the file's pins. It never switches the active session.

**Version 2** is the same format except that the session block selects with `"provinceId"` (a number or null) and `"neighborIds"` (an array). Import still reads it and takes the set `provinceId` + `neighborIds`, without duplicates, as `provinceIds`; exports always write version 3.

## Day file v1 (`eclipse-weather/day`, import only)

This is the earlier per-day format, still accepted on import because data is kept in it elsewhere. It has one day per file and no pins:

```jsonc
{
  "format": "eclipse-weather/day", "version": 1, "day": "2026-08-12", "exportedAt": "…", "units": {},
  "provinces": [
    { "osmRelationId": 349002, "name": "Teruel", "outline": null,
      "source": { "provider": "open-meteo", "model": "best_match", "fetchedAt": "…" },
      "places": [ { "osmNodeId": null, "name": "…", "lat": 0, "lon": 0, "kind": "town", "population": null, "elevation": null, "series": {} } ] }
  ]
}
```

## Shared rules

- `kind` of a place is one of `city`, `town`, `village` or `hamlet`.
- Each series has exactly 24 entries; index `i` is hour `i`:00 UTC of the day. Values are integers or `null`: visibility in km, wind in km/h. A missing series key is imported as 24 `null`s, and a non-numeric entry becomes `null`.
- A place without `osmNodeId` is identified by `lat,lon` (5 decimals).
- A pin's `kind` is `place` (pinned from a place's popup) or `map` (pinned on the map). `name` may be `null`.
- `osmNodeId` is optional and only meaningful on `place` pins. It links the pin to its place; without it the link falls back to the same `lat`/`lon` (5 decimals). Import ignores it on `map` pins.
- A pin's `line` (boolean) says whether it draws a sight line. The eclipse is not per pin: it is the session's `session.eclipseId`.
  - **Back-compat**: older backups have a per-pin `eclipseId` instead. Import uses `line` when present (it must be `true` or `false`). Otherwise `line` is `eclipseId != null`, where any non-null value counts, even an unknown id, and a missing one means `false`. A per-pin `eclipseId` is never stored.
  - Only the flag is stored, never the line geometry: azimuth, altitude, time of maximum and N are always recomputed from the eclipse data in the code.
  - A pin that differs only in `line` still counts as a conflict (same id or same position).

## Import flow

1. All chosen files are parsed first and **nothing is written**. A file that fails to parse is listed with its error, and the others still count.
2. A summary panel shows:
   - the files, with their format;
   - the totals of days, provinces and pins;
   - the **conflicts**: `(day, province)` entries that already exist in the browser, and pins that already exist (same `id`, or same `lat`/`lon`).
3. **Overwrite existing data** (unchecked by default; shown only when there are conflicts):
   - unchecked: conflicting items are skipped and new ones are added;
   - checked: conflicting items are replaced. A pin matched by position replaces the existing pin.
4. Provinces: missing ones are added, and a stored province keeps its name. Outlines and place lists are added when missing. On overwrite, they are replaced only when the imported value is not null or empty.
5. The status bar reports added, overwritten and skipped counts, separately for days and for pins.

When several files carry the same `(day, province)` or the same pin id, the last file wins.

Imported pins are merged into the **active session**'s working pins (conflicts are checked against them). Like any other change, they stay a draft until **Save**. Forecasts always go to the shared `(day, province)` store.

## Compatibility

A new version is needed for any change that would make an older importer misread a file. Adding new optional fields does not need one.
