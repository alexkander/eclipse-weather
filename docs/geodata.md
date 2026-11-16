# Geodata

Provinces, their outlines and places are static files in `public/geodata/`, generated offline from OpenStreetMap with the Geofabrik extracts `europe/spain` and `africa/canary-islands` (the Spain extract does not include the Canary Islands). The browser never contacts an OpenStreetMap service.

## Files

`public/geodata/index.json`:

```json
{
  "meta": {
    "source": "Geofabrik spain-latest + canary-islands-latest",
    "osmTimestamp": "2026-11-14T21:20:41Z",
    "generatedAt": "2026-11-15T23:47:49Z",
    "license": "ODbL-1.0",
    "attribution": "© OpenStreetMap contributors"
  },
  "provinces": [
    { "id": 349002, "name": "Teruel", "iso": "ES-TE", "bbox": [-1.8064, 39.8468, 0.2935, 41.3544], "places": 238 }
  ]
}
```

- `osmTimestamp` is the replication timestamp in the pbf header (`osmosis_replication_timestamp`): the moment of the OSM data, not of the download. With several extracts it is the oldest one. The app keys its IndexedDB cache on it (see [storage.md](storage.md)).
- `bbox` is `[west, south, east, north]`; `places` is a count.

`public/geodata/provinces/<relationId>.json`:

```json
{
  "id": 349002,
  "name": "Teruel",
  "outline": { "type": "Polygon", "coordinates": [] },
  "places": [
    { "osmNodeId": 240423005, "name": "Teruel", "lat": 40.34367, "lon": -1.10819, "kind": "city", "population": 32973 }
  ]
}
```

`public/geodata/overview.json` holds every province for the map's selection layer: `{ "osmTimestamp", "provinces": [{ "id", "name", "outline" }] }`, simplified at 0.015° with 3 decimals, or at 1/40 of the province's larger bbox side when that is smaller, so Ceuta and Melilla keep their shape (77 KB, 23 KB gzipped). Rings that collapse are dropped.

Province files carry no `meta`, so a refresh that changes nothing in a province leaves its file byte-identical.

## Generation

```sh
curl -fLo spain-latest.osm.pbf https://download.geofabrik.de/europe/spain-latest.osm.pbf
curl -fLo canary-islands-latest.osm.pbf https://download.geofabrik.de/africa/canary-islands-latest.osm.pbf
npm run geodata -- spain-latest.osm.pbf canary-islands-latest.osm.pbf [--out public/geodata] [--work <dir>]
```

It needs `osmium` (osmium-tool: `apt install osmium-tool`, or `osmium-tool` from the AUR on Arch) and Node; no npm dependency. `--work` holds the intermediate files (default: a folder in the system temp dir).

On a machine without osmium-tool (on Arch it is only in the AUR), run the **Refresh geodata** workflow by hand from the Actions tab (`workflow_dispatch`) instead; it opens a pull request with the regenerated files.

`scripts/build-geodata.mjs`:

1. Reads `osmTimestamp` from each input with `osmium fileinfo -g header.option.osmosis_replication_timestamp`.
2. For each input, `osmium tags-filter` keeps the `boundary=administrative` relations (with their ways and nodes) and the place nodes; `osmium merge` joins the small filtered files. `osmium export` turns the relations into polygons, and `osmium cat -f opl` lists their tags.
3. Provinces are the `boundary=administrative`, `admin_level=6` relations with a name and an `ISO3166-2` tag starting with `ES-` (48 on the peninsula and the Balearic Islands, 2 in the Canary Islands). Ceuta (`ES-CE`) and Melilla (`ES-ML`) are autonomous cities tagged `admin_level=4`, so they are added explicitly. Relations without `ISO3166-2` are not provinces (border segments, dioceses, health areas), unlike the old Overpass filter, which let them through. Spain's own relation (1311341) is not usable: its borders with France, Portugal and Morocco are cut off in the extract.
4. **Repair.** A province whose relation lacks member ways in the extract gets no polygon from `osmium export`. For each one, the script takes the relation with `osmium getid -r`, drops the missing members, and exports it again; the summary lists them under `repairedProvinces`. On 2026-11-14 that was only Ceuta: 4 of its 14 ways lie beyond the extract, and the 10 present form its closed rings. If a province still has no polygon, the script fails.
5. Places are nodes with `place=city|town|village` and a name. Each is assigned to the province whose full-resolution polygon contains it (bbox first, then point in polygon). Places outside every province (Gibraltar and the French, Portuguese and Moroccan border strips in the extracts) are dropped and counted as `unassignedPlaces`.
6. Outlines are simplified with Douglas–Peucker at 0.004° (`DETAIL`, the tolerance Nominatim's `polygon_threshold` used) and written with 4 decimals; place coordinates are written with 5 decimals, as before. Population is `parseInt` of the `population` tag, or `null`.
7. `public/geodata/provinces/` is cleared and rewritten, then `overview.json` (`OVERVIEW`, 0.015°) and `index.json`. The script prints a JSON summary (provinces, places, unassigned places, repaired provinces, files, seconds).

Elevation is not included: the app takes each place's elevation from the Open-Meteo answer, which uses a terrain model, while the OSM `ele` tag is missing on most villages.

## First generation (2026-11-15)

- Input: `spain-latest` (1.5 GB) and `canary-islands-latest` (60 MB), `osmTimestamp` 2026-11-14T21:20:41Z.
- Output: 52 provinces, 8 814 places, 8 unassigned, Ceuta repaired; 54 files with `overview.json`, 1.34 MB in total (about 345 KB gzipped). The largest province file is Burgos (`349004.json`, 51 KB, 12 KB gzipped); `index.json` is 2.5 KB gzipped.
- Time: 26 s on a 16-thread desktop.
- Validation against the Overpass answers cached between 2026-05 and 2026-08: Soria 186/186, Guadalajara 316/316 and Zaragoza 293/293 node ids identical; Teruel 238 of 239, because *Los Mases de Crivillén* (node 555106422) was retagged from `village` to `hamlet` on 2026-11-02. Of the 1 034 `osmNodeId`s in `public/seed/eclipse-2026-08-12.json`, 1 033 resolve; the missing one is that same node, and only inside stored forecasts, which carry their own copy of each place. All 3 seed pins resolve.

## Refresh workflow

`.github/workflows/geodata.yml` runs on the 3rd of every month at 04:17 UTC and on demand (`workflow_dispatch`). It installs osmium-tool from apt, downloads both extracts, runs the generator and compares the result with `main`, ignoring `meta`. When provinces or places changed, it force-pushes the branch `chore/geodata-refresh` and opens (or retitles) a pull request named `chore(geodata): refresh from geofabrik <osm date>`. Merging it deploys like any other push.

It needs `contents: write` and `pull-requests: write`, and the repository setting **Settings → Actions → General → Allow GitHub Actions to create and approve pull requests**. Pull requests opened with `GITHUB_TOKEN` do not trigger other workflows, so the deploy only runs after the merge.

## Licence

OpenStreetMap data is © OpenStreetMap contributors under the [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). The files in `public/geodata/` are a derived database, published under the same licence with the attribution in `meta`. The map keeps "© OpenStreetMap contributors" in its attribution.
