# Eclipses and sight lines

## Data

`src/eclipses/data.ts` holds the polynomial Besselian elements published by NASA, copied verbatim from Fred Espenak's tables at `eclipse.gsfc.nasa.gov/SEbeselm/SEbeselm2001/SE<date><T|A>beselm.html`:

| Eclipse | Type | t0 (TDT) | ΔT |
| --- | --- | --- | --- |
| 2026-08-12 | total | 18:00 | 71.4 s |
| 2027-08-02 | total | 10:00 | 71.7 s |
| 2028-01-26 | annular | 15:00 | 71.9 s |

Each element is `a(t) = a0 + a1·t + a2·t² + a3·t³`, where `t` is the number of hours since t0 in TDT. The elements are valid for t0 ± 3 h. UT = TDT − ΔT.

## Local maximum (`src/eclipses/local.ts`)

This is the standard local-circumstances method (Explanatory Supplement; Meeus, *Elements of Solar Eclipses*):

1. Compute the observer's geocentric constants ρ sin φ′ and ρ cos φ′ on the ellipsoid (b/a = 0.99664719). Height defaults to 0 m, since pins have no elevation; 900 m moves the maximum by about 0.3 s.
2. At time t, evaluate x, y, d and μ and their derivatives. Take the hour angle H = μ + λ<sub>east</sub> − 0.00417807·ΔT and project the observer onto the fundamental plane as ξ, η, ζ (with ξ′, η′).
3. With u = x − ξ, v = y − η, a = x′ − ξ′, b = y′ − η′, iterate t ← t − (u·a + v·b)/(a² + b²) until the correction is below 10⁻⁷ h. That instant is the local maximum.
4. Magnitude = (L1′ − m)/(L1′ + L2′), with m = √(u² + v²) and L′ = l − ζ·tan f. The observer is inside the central path when m < |L2′|.
5. Azimuth and altitude come from the NOAA solar calculator (Meeus), evaluated at the UT of the maximum. Altitude is apparent, i.e. it includes standard refraction.

The eclipse counts as not visible when the magnitude is ≤ 0, the Sun is below −0.5°, or the maximum falls outside the validity range of the elements. In that case no line is drawn and the pin shows why.

### Check

For Teruel (40.3456 N, 1.1065 W) on 2026-08-12, the app gives the maximum at **18:31:49 UTC**, against the reference 18:31:51. It also gives Sun altitude 5.5°, azimuth 284.9° and magnitude 1.010 (total).

## Sight line (`src/eclipses/sightline.ts`)

- The line through the pin is a **geodesic** on a sphere of radius 6371.0088 km, as in the original script's `rumbo()`. A straight line on the Web Mercator screen is not a constant direction on the ground; at 100 km and 41° N the difference is already several kilometres. Each point is computed directly from the pin, so the line is a true great circle.
- It extends **towards the Sun** (dashed `10,6`, weight 3 over a surface-coloured halo of weight 7) and a short way **away from it** (dashed `4,5`, weight 2 at opacity 0.5 over a halo of weight 5). The part behind the observer is only a geometric extension, not a line of sight.
- The pin is drawn as the origin: a 17 px ring with a 3 px stroke, matching the old map's `circleMarker` with radius 7 and weight 3. It stays draggable.
- The permanent label is only the pin's name, in small bold text with no box. The time of the local maximum, the azimuth, the altitude and the line lengths appear in a popup when the pin or its line is clicked, and in the pin's row.
- Distance ticks use the first step from 1, 2, 5, 10, 20, 25, 50, 100 km that leaves at most 6 ticks per side.

## Line lengths per eclipse

Each eclipse has two fixed lengths: `towardsSunKm` and `awayFromSunKm` in `data.ts`.

Rule: **towards = 3 km / tan(Sun altitude at maximum)**, taken at a representative point inside the band in Spain. That is roughly how far away a 3 km cloud layer, i.e. low and mid cloud, still blocks the Sun. **Away is fixed at 5 km.**

| Eclipse | Reference point | Maximum (UTC) | Sun altitude | 3 km / tan | Towards | Away |
| --- | --- | --- | --- | --- | --- | --- |
| 2026-08-12 | Teruel 40.3456 N 1.1065 W | 18:31:49 | 5.51° | 31.1 | **30** (the user's old map used 30/5) | **5** |
| 2027-08-02 | Tarifa 36.013 N 5.606 W | 08:47:23 | 38.16° | 3.8 | **4** | **5** |
| 2028-01-26 | central line 38.224 N 3.976 W | 16:56:24 | 5.45° | 31.4 | **31** | **5** |

**Status:** approved by the user on 2026-11-15. It replaces the earlier symmetric rule (N = 10 km / tan(alt), 105 / 13 / 105 km on each side), which drew lines that were too long.
