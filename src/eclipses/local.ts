import type { BesselianElements, Eclipse } from './data';
import { sunPosition } from './sun';

const RAD = Math.PI / 180;
const POLAR_TO_EQUATORIAL_RATIO = 0.99664719;
const EQUATORIAL_RADIUS_M = 6378140;
const SIDEREAL_CORRECTION_DEG_PER_S = 0.00417807;
const ELEMENTS_VALID_HOURS = 3;

export interface LocalMaximum {
  utcMs: number;
  magnitude: number;
  insideCentralPath: boolean;
  sunAzimuthDeg: number;
  sunAltitudeDeg: number;
  visible: boolean;
}

interface ShadowGeometry {
  u: number;
  v: number;
  du: number;
  dv: number;
  zeta: number;
}

interface ObserverConstants {
  rhoSinPhi: number;
  rhoCosPhi: number;
  lonEastDeg: number;
}

const evaluate = (coefficients: number[], t: number) =>
  coefficients.reduce((sum, coefficient, power) => sum + coefficient * t ** power, 0);

const derivative = (coefficients: number[], t: number) =>
  coefficients.reduce((sum, coefficient, power) => (power ? sum + power * coefficient * t ** (power - 1) : sum), 0);

function observerConstants(latDeg: number, lonEastDeg: number, heightM: number): ObserverConstants {
  const phi = latDeg * RAD;
  const reducedLat = Math.atan(POLAR_TO_EQUATORIAL_RATIO * Math.tan(phi));
  const relativeHeight = heightM / EQUATORIAL_RADIUS_M;
  return {
    rhoSinPhi: POLAR_TO_EQUATORIAL_RATIO * Math.sin(reducedLat) + relativeHeight * Math.sin(phi),
    rhoCosPhi: Math.cos(reducedLat) + relativeHeight * Math.cos(phi),
    lonEastDeg,
  };
}

function shadowGeometry(elements: BesselianElements, t: number, observer: ObserverConstants): ShadowGeometry {
  const x = evaluate(elements.x, t);
  const y = evaluate(elements.y, t);
  const d = evaluate(elements.dDeg, t) * RAD;
  const mu = evaluate(elements.muDeg, t);
  const dx = derivative(elements.x, t);
  const dy = derivative(elements.y, t);
  const dd = derivative(elements.dDeg, t) * RAD;
  const dmu = derivative(elements.muDeg, t) * RAD;

  const hourAngle = (mu + observer.lonEastDeg - SIDEREAL_CORRECTION_DEG_PER_S * elements.deltaTSeconds) * RAD;
  const { rhoSinPhi, rhoCosPhi } = observer;
  const xi = rhoCosPhi * Math.sin(hourAngle);
  const eta = rhoSinPhi * Math.cos(d) - rhoCosPhi * Math.cos(hourAngle) * Math.sin(d);
  const zeta = rhoSinPhi * Math.sin(d) + rhoCosPhi * Math.cos(hourAngle) * Math.cos(d);
  const dxi = dmu * rhoCosPhi * Math.cos(hourAngle);
  const deta = dmu * xi * Math.sin(d) - zeta * dd;

  return { u: x - xi, v: y - eta, du: dx - dxi, dv: dy - deta, zeta };
}

export function localMaximum(eclipse: Eclipse, latDeg: number, lonEastDeg: number, heightM = 0): LocalMaximum {
  const elements = eclipse.elements;
  const observer = observerConstants(latDeg, lonEastDeg, heightM);

  let t = 0;
  let geometry = shadowGeometry(elements, t, observer);
  for (let iteration = 0; iteration < 20; iteration++) {
    const correction =
      -(geometry.u * geometry.du + geometry.v * geometry.dv) / (geometry.du ** 2 + geometry.dv ** 2);
    t += correction;
    geometry = shadowGeometry(elements, t, observer);
    if (Math.abs(correction) < 1e-7) break;
  }

  const distanceToAxis = Math.hypot(geometry.u, geometry.v);
  const penumbraRadius = evaluate(elements.l1, t) - geometry.zeta * elements.tanF1;
  const umbraRadius = evaluate(elements.l2, t) - geometry.zeta * elements.tanF2;
  const magnitude = (penumbraRadius - distanceToAxis) / (penumbraRadius + umbraRadius);

  const [year, month, day] = eclipse.date.split('-').map(Number);
  const utcMs =
    Date.UTC(year, month - 1, day) + (elements.t0Tdt + t) * 3600000 - elements.deltaTSeconds * 1000;
  const sun = sunPosition(utcMs, latDeg, lonEastDeg);

  return {
    utcMs,
    magnitude,
    insideCentralPath: distanceToAxis < Math.abs(umbraRadius),
    sunAzimuthDeg: sun.azimuthDeg,
    sunAltitudeDeg: sun.apparentElevationDeg,
    visible: magnitude > 0 && sun.apparentElevationDeg > -0.5 && Math.abs(t) <= ELEMENTS_VALID_HOURS,
  };
}
