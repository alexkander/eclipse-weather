import type { ForecastRecord, Pin, PlacesRecord, ProvinceRecord } from '../types';
import {
  FORECAST_DAY_INDEX,
  STORES,
  deleteOne,
  getAll,
  getAllByIndex,
  getAllKeys,
  getOne,
  putMany,
  putOne,
} from './db';

export const provinces = {
  all: () => getAll<ProvinceRecord>(STORES.provinces),
  get: (osmId: number) => getOne<ProvinceRecord>(STORES.provinces, osmId),
  save: (record: ProvinceRecord) => putOne(STORES.provinces, record),

  async mergeSummaries(summaries: { osmId: number; name: string }[]): Promise<void> {
    const existing = new Map((await this.all()).map((record) => [record.osmId, record]));
    await putMany(
      STORES.provinces,
      summaries.map((summary) => ({ ...existing.get(summary.osmId), ...summary })),
    );
  },

  async update(osmId: number, name: string, changes: Partial<ProvinceRecord>): Promise<ProvinceRecord> {
    const record = { osmId, name, ...(await this.get(osmId)), ...changes };
    await this.save(record);
    return record;
  },
};

export const places = {
  get: (provinceId: number) => getOne<PlacesRecord>(STORES.places, provinceId),
  save: (record: PlacesRecord) => putOne(STORES.places, record),
};

export const forecasts = {
  get: (day: string, provinceId: number) => getOne<ForecastRecord>(STORES.forecasts, [day, provinceId]),
  forDay: (day: string) => getAllByIndex<ForecastRecord>(STORES.forecasts, FORECAST_DAY_INDEX, day),
  save: (record: ForecastRecord) => putOne(STORES.forecasts, record),

  async savedProvinceIdsByDay(): Promise<Map<string, number[]>> {
    const byDay = new Map<string, number[]>();
    for (const key of await getAllKeys(STORES.forecasts)) {
      const [day, provinceId] = key as [string, number];
      byDay.set(day, [...(byDay.get(day) ?? []), provinceId]);
    }
    return byDay;
  },
};

export const pins = {
  all: async () => (await getAll<Pin>(STORES.pins)).sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
  save: (pin: Pin) => putOne(STORES.pins, pin),
  remove: (id: string) => deleteOne(STORES.pins, id),
};

export interface Settings {
  provinceId: number | null;
  neighborIds: number[];
  day: string | null;
  hour: number;
  variable: string;
  eclipseId: string | null;
  showOutlines: boolean;
  theme: 'light' | 'dark' | null;
}

export const DEFAULT_SETTINGS: Settings = {
  provinceId: null,
  neighborIds: [],
  day: null,
  hour: 12,
  variable: 'cloud_cover',
  eclipseId: null,
  showOutlines: true,
  theme: null,
};

const SETTINGS_KEY = 'ui';

export const settings = {
  async load(): Promise<Settings> {
    return { ...DEFAULT_SETTINGS, ...(await getOne<Partial<Settings>>(STORES.settings, SETTINGS_KEY)) };
  },
  save: (value: Settings) => putOne(STORES.settings, value, SETTINGS_KEY),
};
