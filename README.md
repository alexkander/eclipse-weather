# Eclipse Weather

A web app with no backend for checking the cloud forecast in the direction you will look during a solar eclipse (2026-08-12, 2027-08-02 and 2028-01-26) from anywhere in Spain.

- Choose a province and its neighbours, then a UTC day, and press **Load**. Towns and villages come from OpenStreetMap (Overpass) and the hourly forecast from Open-Meteo. Everything is stored in the browser (IndexedDB), so a saved day opens without network.
- Drop pins anywhere and choose an eclipse. For each pin the app computes the local maximum from NASA's Besselian elements and draws the sight line towards the Sun's azimuth.
- Export a day to a JSON file and import it on another browser.

## Development

```sh
npm install
npm run dev        # http://localhost:5173 (add -- --host 0.0.0.0 to expose it on the LAN)
npm run build      # type-check and build into dist/
npm run preview    # serve dist/
```

Node 22 or later is required.

## Deployment

Every push to `main` builds the app and publishes the same build to:

- GitHub Pages: <https://alexkander.github.io/eclipse-weather/>
- The home lab S3 (Garage, through the tailnet): <https://eclipse-weather.alexkander.dev>

A manual deployment to the home lab runs `./scripts/deploy-s3.sh`. It needs the Garage keys and access to the LAN or tailnet, and only deploys a clean `origin/main`. See [docs/deployment.md](docs/deployment.md).

## Documentation

- [Architecture](docs/architecture.md)
- [APIs and limits](docs/apis-and-limits.md)
- [Browser storage](docs/storage.md)
- [Eclipses and sight lines](docs/eclipses.md)
- [Export format](docs/export-format.md)
- [Deployment](docs/deployment.md)

Data: © OpenStreetMap contributors (ODbL), Open-Meteo (CC BY 4.0), Esri basemap, NASA eclipse elements (F. Espenak).
