# Privacy

Engineering guideline, not legal advice. It records what the app processes and the rules that keep the public policy (`privacy.html`) accurate.

## Framework

- GDPR: the controller is Alexander Rondón (me@alexkander.dev), as on the author's website. Lawful bases are Article 6(1)(b) (providing the service the visitor asks for) and 6(1)(f) (legitimate interest: secure hosting and privacy-friendly analytics).
- ePrivacy Directive Article 5(3): only strictly necessary device storage, so no consent banner. IndexedDB holds the visitor's own sessions, pins, forecasts and settings, `localStorage['umami.disabled']` holds the opt-out flag, and `sessionStorage['eclipse-weather.deleted']` is a one-time notice for the privacy page after a delete. No cookies are set.
- Transfers outside the EU: the United States through the EU-US Data Privacy Framework (GitHub, Cloudflare, Esri); Switzerland through an adequacy decision (Open-Meteo).

## Design rules

1. **The policy date lives in one place**: the `<time id="policy-date">` element in `privacy.html`. Any change to data processing updates this file, `privacy.html` and that date **in the same commit**.
2. No user data goes to any API. Pin names, session names and anything typed stay local. Requests carry only what the service needs: place coordinates and dates for Open-Meteo, tile coordinates for Esri. Provinces, outlines and places are static files served with the app (`public/geodata/`), so no OpenStreetMap service is contacted from the browser.
3. Coordinates sent to Open-Meteo are rounded to 3 decimals (about 100 m), which is finer than the forecast grid (`COORDINATE_DECIMALS` in `src/api/openmeteo.ts`).
4. Geofabrik is contacted only by the `geodata` workflow in CI, to download the Spain and Canary Islands extracts; it never sees a visitor.
5. Analytics loads only on the production host, never with DNT/GPC or the opt-out flag, and sends only page views and the hostname of outbound links.
6. Attribution stays visible on the map: "Powered by Esri", the basemap sources (from the service's `copyrightText`: Esri, HERE, Garmin, © OpenStreetMap contributors, and the GIS user community), and "Weather data by Open-Meteo.com" (CC BY 4.0).
7. A new third-party request, cookie, storage key or analytics event needs a new row below, an update to `privacy.html`, and a new date.

## Records of processing (Article 30)

| Activity | Status | Personal data | Purpose | Lawful basis | Recipients / processors | Transfers outside the EU | Retention |
| --- | --- | --- | --- | --- | --- | --- | --- |
| GitHub Pages hosting (`alexkander.github.io/eclipse-weather`) | Active | IP address, user agent, requested URL | Deliver the mirror and keep it secure | 6(1)(f) | GitHub, Inc. | US (DPF) | GitHub's own security logs |
| Home-lab hosting (`alexkander.dev/eclipse-weather/`; the former `eclipse-weather.alexkander.dev` redirects there) via Cloudflare | Active | IP address, user agent, requested URL | Deliver the app and keep it secure | 6(1)(f) | Cloudflare, Inc. (CDN/HTTPS); own server | US (DPF) for Cloudflare | Access logs 14 days; no IP in the log store, and the raw ingress file with IPs is deleted after 14 days |
| Umami analytics (`stats.alexkander.dev`) | Active on the home-lab host only | IP (in memory only: session hash with a monthly salt, GeoLite2 lookup on the server); stored per session: country, region, city, browser, OS, device type, screen size, language; page views; outbound link hostnames | Understand usage to improve the app | 6(1)(f) | None (self-hosted) | None | 24 months, deleted daily after that; deleted rows can remain in backups for up to 6 months |
| Direct third-party API calls from the browser | Active on Load and map view | IP address, user agent; place coordinates (3 decimals) and dates, tile area | Provide the forecast and map the visitor requests | 6(1)(b), 6(1)(f) | OpenMeteo GmbH (CH); Esri, Inc. (US) | CH (adequacy), US (DPF) | Each provider's own policy (Open-Meteo: logs deleted after 90 days) |
| Local storage on the device (origin shared with alexkander.dev on the home-lab host and with alexkander.github.io on Pages) | Active | Sessions, pins, forecasts, provinces, places, settings (IndexedDB `eclipse-weather`); opt-out flag (`localStorage['umami.disabled']`, shared with the author's website); post-delete notice (`sessionStorage['eclipse-weather.deleted']`, removed when shown) | Provide the service; remember the opt-out | 6(1)(b); ePrivacy 5(3) strictly necessary | None: never leaves the device | None | Until the visitor deletes it ("Delete all local data" on the privacy page, or clearing site data) |

### Third parties, as verified on 2026-11-15

| Service | Operator and location | Policy | Transfer basis | Notes |
| --- | --- | --- | --- | --- |
| Open-Meteo `api.open-meteo.com` | OpenMeteo GmbH, Bürglen, Switzerland | <https://open-meteo.com/en/terms#privacy> | Adequacy (Switzerland) | Its terms say web server logs may contain coordinates and are deleted after 90 days. |
| Esri basemap `server.arcgisonline.com` | Environmental Systems Research Institute, Inc., Redlands, United States | <https://www.esri.com/en-us/privacy/privacy-statements/privacy-statement> | EU-US DPF (and UK extension, Swiss-US), certified January 2024 per Esri; the DPF list itself was not checked | |
| GitHub Pages | GitHub, Inc., United States | <https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement> | EU-US DPF | The DPF status is taken from the author's website policy. |
| Cloudflare | Cloudflare, Inc., United States | <https://www.cloudflare.com/privacypolicy/> | EU-US DPF | The DPF status is taken from the author's website policy. |

Geofabrik GmbH (Karlsruhe, Germany) is not in this table: only the CI runner downloads `spain-latest.osm.pbf` and `canary-islands-latest.osm.pbf` from `download.geofabrik.de`, and no visitor data is involved.

## Analytics implementation

`src/analytics.ts`, with settings in `ANALYTICS` in `src/config.ts`: `scriptUrl` `https://stats.alexkander.dev/script.js`, `websiteId` `506e4160-8d1e-4a36-930e-3fb6eb3480b6` (public; it ends up in the page), `host` `alexkander.dev`, which is also `data-domains`. The Umami allowlist accepts `POST /api/send` from `https://alexkander.dev`. The app keeps its own `websiteId`, so its statistics stay separate from the author's website, whose pages share the host; the pageviews carry the `/eclipse-weather/` path.

`startAnalytics()` runs from both entries (`main.ts` and `privacy.ts`) and appends `<script defer src data-website-id data-domains data-do-not-track="true">` only when all of these hold:

1. it is a production build;
2. `websiteId` is not empty;
3. `location.hostname` is exactly `host`;
4. there is no `navigator.globalPrivacyControl`, `navigator.doNotTrack === '1'` or `window.doNotTrack === '1'`;
5. `localStorage['umami.disabled']` is not set (read in `try/catch`).

Events: the automatic page view (one per load; the app has no routes), and `outbound-link` with `{ host }` only, from a delegated click listener on `http(s)` links to other hosts. Umami sets no cookies and stores nothing on the device; it only reads the opt-out key.

The app sets no CSP. If one is added, it must allow `https://stats.alexkander.dev` in `script-src` and `connect-src`.

## Shared origin

On both targets the app lives under `/eclipse-weather/` on the same origin as the author's website (`alexkander.dev` and `alexkander.github.io`), so it shares that origin's browser storage. It follows the website's rules for demos under a subpath:

- Its storage uses its own names: IndexedDB `eclipse-weather` and `sessionStorage['eclipse-weather.deleted']`. The only shared key is `umami.disabled`, on purpose, so one opt-out covers both.
- **Delete all local data** removes only the app's database; it never clears `localStorage` and never touches `umami.disabled`.
- No service worker, no web app manifest, no Cache API.
- Analytics respects DNT, GPC and the opt-out flag.
- The app is free.

`privacy.html` tells visitors that clearing the site data of `alexkander.dev` also deletes the app's data, and that the opt-out applies to both.

## Privacy page

`privacy.html` is a second Vite entry (`build.rollupOptions.input` in `vite.config.ts`). Its text is static, so it reads without JavaScript, and it shares `style.css`. It is linked with the relative URL `privacy.html` from the app footer, and with the absolute `/eclipse-weather/privacy.html` from `404.html` (which can be served at any depth); both targets serve the app under `/eclipse-weather/`. Its script, `src/privacy.ts`:

- **Opt-out button**: "Opt out of analytics" / "Opt back in to analytics", toggling `umami.disabled`. An `aria-live` status says when the visitor has opted out, when storage is blocked, and when the browser already sends DNT/GPC.
- **Delete all local data**: an inline "Yes, delete / Cancel" confirmation, never `window.confirm`. It closes the app's IndexedDB connection, deletes the `eclipse-weather` database and reloads. It fails with a message if another tab keeps the database open. It deliberately leaves `umami.disabled` alone, so the opt-out survives, and it never calls `localStorage.clear()`: on both `alexkander.dev` and `alexkander.github.io` the origin is shared with the author's website. After a delete, the next app start creates a fresh default session and adds the seed sessions again.

## Feature checklist

- [ ] Does the feature send anything new to a third party, or the same data to a new host? Add a table row and update `privacy.html`.
- [ ] Is anything user-created (names, notes, pins, sessions) included in a request? It must not be.
- [ ] Are coordinates sent with more precision than needed?
- [ ] Does it add a cookie, a storage key or an analytics event? Document it here and on the page.
- [ ] Does it need a new attribution on the map?
- [ ] Was the date in `privacy.html` updated in the same commit?
