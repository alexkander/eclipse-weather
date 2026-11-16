import type { Geometry } from 'geojson';
import type { PlaceKind, VariableKey } from '../config';
import type { PinKind } from '../types';

export const DAY_FORMAT = 'eclipse-weather/day';
export const DAY_VERSION = 1;
export const BACKUP_FORMAT = 'eclipse-weather/backup';
export const BACKUP_VERSION = 3;
export const LEGACY_BACKUP_VERSION = 2;

export interface ExportedPlace {
  osmNodeId: number | null;
  name: string;
  lat: number;
  lon: number;
  kind: PlaceKind;
  population: number | null;
}

export interface ExportedForecastPlace extends ExportedPlace {
  elevation: number | null;
  series: Partial<Record<VariableKey, (number | null)[]>>;
}

export interface ExportedSource {
  provider: string;
  model: string;
  fetchedAt: string;
}

export interface DayFileProvince {
  osmRelationId: number;
  name: string;
  outline: Geometry | null;
  source: ExportedSource;
  places: ExportedForecastPlace[];
}

export interface DayFileV1 {
  format: typeof DAY_FORMAT;
  version: typeof DAY_VERSION;
  day: string;
  exportedAt: string;
  units: Record<VariableKey, string>;
  provinces: DayFileProvince[];
}

export interface BackupProvince {
  osmRelationId: number;
  name: string;
  outline: Geometry | null;
  places: ExportedPlace[] | null;
}

export interface BackupDayProvince {
  osmRelationId: number;
  source: ExportedSource;
  places: ExportedForecastPlace[];
}

export interface BackupDay {
  day: string;
  provinces: BackupDayProvince[];
}

export interface BackupPin {
  id: string;
  kind: PinKind;
  name: string | null;
  line: boolean;
  osmNodeId?: number;
  lat: number;
  lon: number;
  createdAt: string;
}

export interface BackupSession {
  name: string;
  range: { from: string; to: string };
  provinceIds: number[];
  variable: string;
  eclipseId?: string | null;
}

export interface Backup {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  exportedAt: string;
  range: { from: string; to: string } | null;
  units: Record<VariableKey, string>;
  provinces: BackupProvince[];
  days: BackupDay[];
  pins: BackupPin[];
  session?: BackupSession;
}
