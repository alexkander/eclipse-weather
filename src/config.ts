export type ColorVariableKey =
  | 'cloud_cover'
  | 'cloud_cover_low'
  | 'cloud_cover_mid'
  | 'cloud_cover_high'
  | 'visibility'
  | 'precipitation_probability';

export type ExtraVariableKey = 'temperature_2m' | 'wind_speed_10m' | 'wind_direction_10m';

export type VariableKey = ColorVariableKey | ExtraVariableKey;

export interface ColorVariable {
  key: ColorVariableKey;
  label: string;
  unit: string;
  breaks: number[];
  higherIsBetter: boolean;
}

export interface ExtraVariable {
  key: ExtraVariableKey;
  label: string;
  unit: string;
}

export const COLOR_VARIABLES: ColorVariable[] = [
  { key: 'cloud_cover', label: 'Total cloud cover', unit: '%', breaks: [10, 30, 60, 85], higherIsBetter: false },
  { key: 'cloud_cover_low', label: 'Low clouds', unit: '%', breaks: [5, 15, 40, 70], higherIsBetter: false },
  { key: 'cloud_cover_mid', label: 'Mid clouds', unit: '%', breaks: [10, 30, 60, 85], higherIsBetter: false },
  { key: 'cloud_cover_high', label: 'High clouds', unit: '%', breaks: [10, 30, 60, 85], higherIsBetter: false },
  { key: 'visibility', label: 'Visibility', unit: 'km', breaks: [5, 10, 20, 40], higherIsBetter: true },
  {
    key: 'precipitation_probability',
    label: 'Precipitation probability',
    unit: '%',
    breaks: [5, 20, 50, 75],
    higherIsBetter: false,
  },
];

export const EXTRA_VARIABLES: ExtraVariable[] = [
  { key: 'temperature_2m', label: 'Temperature', unit: '°C' },
  { key: 'wind_speed_10m', label: 'Wind', unit: 'km/h' },
  { key: 'wind_direction_10m', label: 'Wind direction', unit: '°' },
];

export const ALL_VARIABLE_KEYS: VariableKey[] = [
  ...COLOR_VARIABLES.map((variable) => variable.key),
  ...EXTRA_VARIABLES.map((variable) => variable.key),
];

export const VARIABLE_UNITS: Record<VariableKey, string> = Object.fromEntries(
  [...COLOR_VARIABLES, ...EXTRA_VARIABLES].map((variable) => [variable.key, variable.unit]),
) as Record<VariableKey, string>;

export type PlaceKind = 'city' | 'town' | 'village' | 'hamlet';

export const PLACE_KINDS: Record<PlaceKind, { label: string; radius: number; drawOrder: number }> = {
  city: { label: 'City', radius: 8, drawOrder: 3 },
  town: { label: 'Town', radius: 6, drawOrder: 2 },
  village: { label: 'Village', radius: 4.5, drawOrder: 1 },
  hamlet: { label: 'Hamlet', radius: 3.5, drawOrder: 0 },
};

export const FETCHED_PLACE_KINDS: PlaceKind[] = ['city', 'town', 'village'];

export const HOURS_PER_DAY = 24;

export const ANALYTICS = {
  scriptUrl: 'https://stats.alexkander.dev/script.js',
  websiteId: '506e4160-8d1e-4a36-930e-3fb6eb3480b6',
  host: 'eclipse-weather.alexkander.dev',
};

export const SEED_SESSIONS = [{ id: 'eclipse-2026-08-12', file: 'seed/eclipse-2026-08-12.json' }];

export const RANGE = {
  defaultDays: 3,
  maxDays: 180,
};

export const OPEN_METEO = {
  url: 'https://api.open-meteo.com/v1/forecast',
  provider: 'open-meteo',
  model: 'best_match',
  batchSize: 50,
  batchPauseMs: 6000,
  maxAttempts: 8,
  minutelyLimitWaitMs: 62000,
  backoffStepMs: 10000,
  requestTimeoutMs: 120000,
  maxPastDays: 92,
  maxForecastDays: 16,
};

export const OVERPASS = {
  mirrors: [
    'https://overpass.kumi.systems/api/interpreter',
    'https://overpass.private.coffee/api/interpreter',
    'https://overpass-api.de/api/interpreter',
  ],
  smallQueryTimeoutMs: 25000,
  placesQueryTimeoutMs: 120000,
  areaIdOffset: 3600000000,
  spainRelationId: 1311341,
  provinceAdminLevel: '6',
};

export const NOMINATIM = {
  lookupUrl: 'https://nominatim.openstreetmap.org/lookup',
  polygonThreshold: 0.004,
  minIntervalMs: 1100,
};

export const BASEMAP = {
  urlTemplate: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/{layer}/MapServer/tile/{z}/{y}/{x}',
  lightLayer: 'World_Light_Gray_Base',
  darkLayer: 'World_Dark_Gray_Base',
  maxNativeZoom: 16,
  maxZoom: 19,
  attribution:
    'Powered by <a href="https://www.esri.com">Esri</a> | Sources: Esri, HERE, Garmin, &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>, and the GIS user community | Weather data by <a href="https://open-meteo.com/">Open-Meteo.com</a> (<a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>)',
};

export const DEFAULT_VIEW = { center: [40.2, -3.6] as [number, number], zoom: 6 };
