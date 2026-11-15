import type { Geometry } from 'geojson';
import type { PlaceKind, VariableKey } from './config';

export type Series = Record<VariableKey, (number | null)[]>;

export interface ProvinceRecord {
  osmId: number;
  name: string;
  outline?: Geometry | null;
  neighborIds?: number[];
}

export interface Place {
  id: string;
  osmNodeId: number | null;
  name: string;
  lat: number;
  lon: number;
  kind: PlaceKind;
  population: number | null;
}

export interface PlacesRecord {
  provinceId: number;
  fetchedAt: string;
  places: Place[];
}

export interface ForecastPlace extends Place {
  elevation: number | null;
  series: Series;
}

export interface ForecastSource {
  provider: string;
  model: string;
  fetchedAt: string;
}

export interface ForecastRecord {
  day: string;
  provinceId: number;
  provinceName: string;
  source: ForecastSource;
  places: ForecastPlace[];
}

export type PinKind = 'place' | 'map';

export interface Pin {
  id: string;
  kind?: PinKind;
  name?: string;
  line: boolean;
  osmNodeId?: number;
  lat: number;
  lon: number;
  createdAt: string;
}

export interface Session {
  id: string;
  name: string;
  rangeFrom: string;
  rangeTo: string;
  provinceId: number | null;
  neighborIds: number[];
  variable: string;
  eclipseId?: string | null;
  day: string;
  hour: number;
  pins: Pin[];
  createdAt: string;
  updatedAt: string;
}

export function normalizePin(raw: Pin & { eclipseId?: unknown }): Pin {
  const { eclipseId, ...rest } = raw;
  return { ...rest, line: typeof raw.line === 'boolean' ? raw.line : eclipseId !== null && eclipseId !== undefined };
}

export function placeIdFor(osmNodeId: number | null, lat: number, lon: number): string {
  return osmNodeId !== null ? `node/${osmNodeId}` : `${lat.toFixed(5)},${lon.toFixed(5)}`;
}
