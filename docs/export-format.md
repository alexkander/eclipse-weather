# Export format (v1)

**Export day** writes one JSON file per UTC day, named `eclipse-weather-YYYY-MM-DD.json`. **Import** reads the same format and accepts several files at once. The schema is in `src/io/format.ts` and the validation in `src/io/import.ts`.

```jsonc
{
  "format": "eclipse-weather/day",       // required, exact string
  "version": 1,                          // required, exact number
  "day": "2026-08-12",                   // required, UTC day
  "exportedAt": "2026-11-15T15:00:00Z",  // informative
  "units": { "cloud_cover": "%", "visibility": "km", "temperature_2m": "°C", "wind_speed_10m": "km/h", "wind_direction_10m": "°", "...": "..." },
  "provinces": [                         // required, non-empty
    {
      "osmRelationId": 349002,           // required, OSM relation of the province
      "name": "Teruel",                  // required
      "outline": { "type": "Polygon", "coordinates": [] },  // GeoJSON geometry or null
      "source": { "provider": "open-meteo", "model": "best_match", "fetchedAt": "2026-08-12T12:29:03Z" },
      "places": [
        {
          "osmNodeId": 123456,           // or null; without it lat/lon identify the place
          "name": "Teruel",              // required
          "lat": 40.3456, "lon": -1.1065,// required, WGS84
          "kind": "city",                // required: city | town | village | hamlet
          "population": 35000,           // or null
          "elevation": 915,              // metres or null
          "series": {                    // 24 values each; index i = hour i:00 UTC of "day"
            "cloud_cover": [0, 0, "..."],
            "cloud_cover_low": [], "cloud_cover_mid": [], "cloud_cover_high": [],
            "visibility": [],            // km
            "precipitation_probability": [],
            "temperature_2m": [], "wind_speed_10m": [], "wind_direction_10m": []
          }
        }
      ]
    }
  ]
}
```

## Validation rules

- An unknown `format` or `version`, a malformed `day`, or an empty `provinces` array rejects the whole file with a message.
- Each series must have exactly 24 entries. A missing series key is imported as 24 `null`s, and a non-numeric entry becomes `null`. Numbers are rounded to integers.
- A place without `osmNodeId` gets the id `lat,lon` (5 decimals).
- Importing overwrites the stored `(day, province)` entries. A province not yet known in the browser is added to the province list.

## Compatibility

A new version is needed for any change that would make an older importer misread a file. Adding new optional fields does not need one.
