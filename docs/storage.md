# Browser storage

Everything lives in a single IndexedDB database named `eclipse-weather` (version 1). The code is in `src/store/`.

| Store | Key | Content |
| --- | --- | --- |
| `provinces` | `osmId` | `{ osmId, name, outline?, neighborIds? }`. `outline` is a GeoJSON geometry, or `null` when Nominatim had none. When it is `undefined` the outline has not been fetched yet. |
| `places` | `provinceId` | `{ provinceId, fetchedAt, places[] }`: the Overpass places of a province, reused for every day. |
| `forecasts` | `[day, provinceId]`, index `byDay` | `{ day, provinceId, provinceName, source, places[] }`. Every place carries its own coordinates, elevation and 24-hour series, so a stored day can be drawn on its own (imported places may not match the Overpass ones). |
| `pins` | `id` | `{ id, lat, lon, createdAt }`. |
| `settings` | `"ui"` | Last province, neighbours, day, hour, variable, eclipse, outline toggle and theme. |

## Rules

- Forecasts are stored **per (day, province)**. Loading a day only downloads the provinces that are not stored yet.
- A stored day can be opened without network, even after it has left the Open-Meteo window. In the day selector these days are marked "● saved" and, once outside the window, "offline only".
- Importing a file overwrites the `(day, province)` entries it contains, and stores its outlines if none were stored.
- Series hold integers, with `null` for missing values. Visibility is in km.
- Nothing is ever deleted automatically. Clearing the site data in the browser removes everything.
