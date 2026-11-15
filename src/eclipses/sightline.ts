import type { Eclipse } from './data';
import { localMaximum, type LocalMaximum } from './local';

const MEAN_EARTH_RADIUS_KM = 6371.0088;
const RAD = Math.PI / 180;
const GEODESIC_STEPS = 64;
const TICK_STEPS_KM = [1, 2, 5, 10, 20, 25, 50, 100];
const MAX_TICKS_PER_SIDE = 6;

export type LatLon = [number, number];

export interface DistanceTick {
  km: number;
  point: LatLon;
}

export interface SightLine {
  maximum: LocalMaximum;
  towardsSunKm: number;
  awayFromSunKm: number;
  towardsSun: LatLon[];
  awayFromSun: LatLon[];
  ticksTowardsSun: DistanceTick[];
  ticksAwayFromSun: DistanceTick[];
}

export function destination(latDeg: number, lonDeg: number, azimuthDeg: number, km: number): LatLon {
  const lat1 = latDeg * RAD;
  const lon1 = lonDeg * RAD;
  const azimuth = azimuthDeg * RAD;
  const angular = km / MEAN_EARTH_RADIUS_KM;
  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(angular) + Math.cos(lat1) * Math.sin(angular) * Math.cos(azimuth),
  );
  const lon2 =
    lon1 +
    Math.atan2(
      Math.sin(azimuth) * Math.sin(angular) * Math.cos(lat1),
      Math.cos(angular) - Math.sin(lat1) * Math.sin(lat2),
    );
  return [lat2 / RAD, lon2 / RAD];
}

export function geodesic(latDeg: number, lonDeg: number, azimuthDeg: number, km: number): LatLon[] {
  return Array.from({ length: GEODESIC_STEPS + 1 }, (_, step) =>
    destination(latDeg, lonDeg, azimuthDeg, (km * step) / GEODESIC_STEPS),
  );
}

function tickStepKm(km: number): number {
  return TICK_STEPS_KM.find((step) => km / step <= MAX_TICKS_PER_SIDE) ?? 200;
}

function ticks(latDeg: number, lonDeg: number, azimuthDeg: number, km: number): DistanceTick[] {
  const step = tickStepKm(km);
  const result: DistanceTick[] = [];
  for (let distance = step; distance <= km + 1e-9; distance += step) {
    result.push({ km: distance, point: destination(latDeg, lonDeg, azimuthDeg, distance) });
  }
  return result;
}

export function sightLine(eclipse: Eclipse, latDeg: number, lonDeg: number): SightLine {
  const maximum = localMaximum(eclipse, latDeg, lonDeg);
  const { towardsSunKm, awayFromSunKm } = eclipse;
  const forward = maximum.sunAzimuthDeg;
  const backward = (forward + 180) % 360;
  return {
    maximum,
    towardsSunKm,
    awayFromSunKm,
    towardsSun: geodesic(latDeg, lonDeg, forward, towardsSunKm),
    awayFromSun: geodesic(latDeg, lonDeg, backward, awayFromSunKm),
    ticksTowardsSun: ticks(latDeg, lonDeg, forward, towardsSunKm),
    ticksAwayFromSun: ticks(latDeg, lonDeg, backward, awayFromSunKm),
  };
}
