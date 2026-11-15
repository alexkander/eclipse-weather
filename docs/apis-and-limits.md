# APIs and limits

Every call is made from the browser. None of the APIs needs a key.

## Open-Meteo forecast (`src/api/openmeteo.ts`)

- Endpoint: `https://api.open-meteo.com/v1/forecast`.
- **Several locations per request.** `latitude` and `longitude` take comma-separated lists, and the answer is an array in the same order. A single location returns an object, not an array.
- **Batches of 50 with a 6 s pause.** The free limit is a cost weighted by the number of locations, not a count of requests. Batches of 100 hit HTTP 429 on the seventh call, while 50 plus a 6 s pause stays under the limit.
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

## Overpass (`src/api/overpass.ts`)

- **Mirrors, in order:** `overpass.kumi.systems`, `overpass.private.coffee`, `overpass-api.de`. The main server often answers 504, and on some days all three fail, which happened on 2026-11-15. Everything fetched is stored, and when all mirrors fail the status bar says so plainly. Stored and imported data keep working.
- **Mirrors not used:**
  - `overpass.openstreetmap.fr`: from some networks it answers 403 "only available to white-listed usages".
  - `maps.mail.ru`: answers 504.
  - `overpass.osm.ch`: covers Switzerland only.
- **Client-side timeout per mirror.** A dead mirror fails over quickly instead of hanging. The timeout is 25 s for the province list and neighbours, and 120 s for the places of a province. The server-side `[timeout:]` is set 5 s below the client one.
- **Feedback.** While a query runs, the status bar shows `Querying Overpass (mirror N/M: host, up to T s)…`. When every mirror fails, it shows each mirror's error and a **Retry** button.
- **One query per province.** Asking for several provinces in one query runs past the timeout.
- **Area id** = 3 600 000 000 + the relation id. Never use `area["name"=...]`: a name lookup has no index and times out. Areas are always addressed by id.
- **Queries:**
  - Province list: `admin_level=6` administrative relations inside Spain's area (relation 1311341), keeping those without an `ISO3166-2` tag or with an `ES-` one.
  - Neighbours: the province's border ways, then the `admin_level=6` relations that use those ways (`rel(bw)`), filtered to the province list.
  - Places: `node["place"~"^(city|town|village)$"]` inside the province's area.

## Nominatim (`src/api/nominatim.ts`)

- `/lookup?osm_ids=R<id>&polygon_geojson=1&polygon_threshold=0.004` returns the province outline already simplified. At a regional scale it can't be told apart from the raw outline, which runs to hundreds of KB.
- At most one request per second, following the usage policy. The browser sends its own `Referer`.

## Basemap

The basemap is Esri Canvas: `World_Light_Gray_Base` in the light theme and `World_Dark_Gray_Base` in the dark one, from `server.arcgisonline.com/ArcGIS/rest/services/Canvas/<layer>/MapServer/tile/{z}/{y}/{x}`. Note the `{y}/{x}` order. `maxNativeZoom` is 16. Carto (`basemaps.cartocdn.com`) is not used: it now serves "API KEY REQUIRED" tiles.
