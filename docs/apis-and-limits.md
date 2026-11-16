# APIs and limits

Every call is made from the browser. None of the APIs needs a key. The only third-party APIs are Open-Meteo and the Esri basemap.

## Open-Meteo forecast (`src/api/openmeteo.ts`)

- Endpoint: `https://api.open-meteo.com/v1/forecast`.
- **Several locations per request.** `latitude` and `longitude` take comma-separated lists, and the answer is an array in the same order. A single location returns an object, not an array.
- **Batches of 50 with a 6 s pause.** The free limit is a cost weighted by the number of locations, not a count of requests. Batches of 100 hit HTTP 429 on the seventh call, while 50 plus a 6 s pause stays under the limit.
- **One queue, one request at a time.** Every download goes through the background load queue (see [architecture.md](architecture.md#load-queue)), which runs one province at a time. The 6 s pause is measured from the end of the previous request, whatever job made it, and also applies after a failed or aborted request, so selecting, removing and re-adding provinces quickly never sends requests closer together. A province with 239 places takes 5 requests, about 25 s; three provinces in a row about 1.5 min.
- **Retries.** 429 and 5xx answers are retried up to 8 times. If the body mentions the *minutely* limit the app waits 62 s; otherwise it waits 10 s × attempt. Network errors also back off progressively. The 429 is the per-minute quota and the 503 is temporary overload; both clear on their own, and aborting after hundreds of places would waste the work already done.
- **Parameters:**
  - `timezone=UTC`.
  - `start_date` and `end_date` cover a whole contiguous span of missing days, so each batch of places is requested once per span. The answer is split into one 24-hour series per day before it is stored.
  - `models=best_match`.
- **Window.** The API serves up to 92 past days and 16 forecast days. The app allows days from today − 92 to today + 15, counted in UTC, plus any day already stored in the browser. Past days are the model's analysis, not station observations; the UI labels past hours as "model analysis (past)".
- **Variables.**
  - Coloured on the map: `cloud_cover`, `cloud_cover_low`, `cloud_cover_mid`, `cloud_cover_high`, `visibility` and `precipitation_probability`.
  - In the tooltip: `temperature_2m`, `wind_speed_10m` and `wind_direction_10m`.
  - Values are rounded to integers so storage stays small, and visibility is converted from metres to km.

| Variable | Breaks | Direction |
| --- | --- | --- |
| cloud_cover | 10, 30, 60, 85 % | more is worse |
| cloud_cover_low | 5, 15, 40, 70 % | more is worse |
| cloud_cover_mid / high | 10, 30, 60, 85 % | more is worse |
| visibility | 5, 10, 20, 40 km | more is better (ramp inverted) |
| precipitation_probability | 5, 20, 50, 75 % | more is worse |

## Static geodata (`src/data/geodata.ts`)

- Provinces, outlines and places are not fetched from any OpenStreetMap service. They are JSON files under `public/geodata/`, served from the same origin as the app and generated offline from the Geofabrik Spain and Canary Islands extracts (see [geodata.md](geodata.md)).
- `geodata/index.json` (5 KB) and `geodata/overview.json` (77 KB, 23 KB gzipped) are requested at every start with `cache: 'no-cache'`, so a new deploy is picked up; the overview is not stored in IndexedDB, so offline the map has no province layer, but the Province search works; `geodata/provinces/<relationId>.json` is requested when a province is selected or loaded, and only when the stored copy belongs to another `osmTimestamp`.
- Timeout 30 s (`GEODATA.timeoutMs`). If the index fails the app keeps the stored province list; if a province file fails and its places are stored, they are used.
- Overpass and Nominatim were used before. They were dropped because the public Overpass mirrors often all failed at once (on 2026-11-15, for example) and Nominatim's usage policy limits clients to one request per second.

## Basemap

The basemap is Esri Canvas: `World_Light_Gray_Base` in the light theme and `World_Dark_Gray_Base` in the dark one, from `server.arcgisonline.com/ArcGIS/rest/services/Canvas/<layer>/MapServer/tile/{z}/{y}/{x}`. Note the `{y}/{x}` order. `maxNativeZoom` is 16. Carto (`basemaps.cartocdn.com`) is not used: it now serves "API KEY REQUIRED" tiles.
