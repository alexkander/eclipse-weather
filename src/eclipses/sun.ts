const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;

export interface SunPosition {
  azimuthDeg: number;
  elevationDeg: number;
  apparentElevationDeg: number;
}

export function sunPosition(utcMs: number, latDeg: number, lonEastDeg: number): SunPosition {
  const julianDay = utcMs / 86400000 + 2440587.5;
  const T = (julianDay - 2451545) / 36525;

  const meanLongitude = mod(280.46646 + T * (36000.76983 + T * 0.0003032), 360);
  const meanAnomaly = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const eccentricity = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
  const equationOfCenter =
    Math.sin(meanAnomaly * RAD) * (1.914602 - T * (0.004817 + 0.000014 * T)) +
    Math.sin(2 * meanAnomaly * RAD) * (0.019993 - 0.000101 * T) +
    Math.sin(3 * meanAnomaly * RAD) * 0.000289;
  const omega = 125.04 - 1934.136 * T;
  const apparentLongitude = meanLongitude + equationOfCenter - 0.00569 - 0.00478 * Math.sin(omega * RAD);

  const meanObliquity = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60;
  const obliquity = meanObliquity + 0.00256 * Math.cos(omega * RAD);
  const declination = Math.asin(Math.sin(obliquity * RAD) * Math.sin(apparentLongitude * RAD)) * DEG;

  const y = Math.tan((obliquity / 2) * RAD) ** 2;
  const L0 = meanLongitude * RAD;
  const M = meanAnomaly * RAD;
  const e = eccentricity;
  const equationOfTimeMin =
    4 *
    DEG *
    (y * Math.sin(2 * L0) -
      2 * e * Math.sin(M) +
      4 * e * y * Math.sin(M) * Math.cos(2 * L0) -
      0.5 * y * y * Math.sin(4 * L0) -
      1.25 * e * e * Math.sin(2 * M));

  const minutesOfDayUtc = mod(utcMs / 60000, 1440);
  const trueSolarTimeMin = mod(minutesOfDayUtc + equationOfTimeMin + 4 * lonEastDeg, 1440);
  const hourAngle = (trueSolarTimeMin / 4 - 180) * RAD;
  const lat = latDeg * RAD;
  const dec = declination * RAD;

  const cosZenith = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(hourAngle);
  const elevationDeg = 90 - Math.acos(clamp(cosZenith, -1, 1)) * DEG;
  const azimuthDeg = mod(
    Math.atan2(Math.sin(hourAngle), Math.cos(hourAngle) * Math.sin(lat) - Math.tan(dec) * Math.cos(lat)) * DEG + 180,
    360,
  );

  return { azimuthDeg, elevationDeg, apparentElevationDeg: elevationDeg + refractionDeg(elevationDeg) };
}

function refractionDeg(elevationDeg: number): number {
  if (elevationDeg > 85) return 0;
  const t = Math.tan(elevationDeg * RAD);
  const h = elevationDeg;
  let arcsec: number;
  if (h > 5) arcsec = 58.1 / t - 0.07 / t ** 3 + 0.000086 / t ** 5;
  else if (h > -0.575) arcsec = 1735 + h * (-518.2 + h * (103.4 + h * (-12.79 + h * 0.711)));
  else arcsec = -20.774 / t;
  return arcsec / 3600;
}

const mod = (value: number, modulus: number) => ((value % modulus) + modulus) % modulus;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
