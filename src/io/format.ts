import type { Geometry } from 'geojson';
import type { PlaceKind, VariableKey } from '../config';

export const EXPORT_FORMAT = 'eclipse-weather/day';
export const EXPORT_VERSION = 1;

export interface ExportedPlace {
  osmNodeId: number | null;
  name: string;
  lat: number;
  lon: number;
  kind: PlaceKind;
  population: number | null;
  elevation: number | null;
  series: Partial<Record<VariableKey, (number | null)[]>>;
}

export interface ExportedProvince {
  osmRelationId: number;
  name: string;
  outline: Geometry | null;
  source: {
    provider: string;
    model: string;
    fetchedAt: string;
  };
  places: ExportedPlace[];
}

export interface DayExport {
  format: typeof EXPORT_FORMAT;
  version: typeof EXPORT_VERSION;
  day: string;
  exportedAt: string;
  units: Record<VariableKey, string>;
  provinces: ExportedProvince[];
}
