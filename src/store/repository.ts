import { normalizePin, type ForecastRecord, type Pin, type PlacesRecord, type ProvinceRecord, type Session } from '../types';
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
  readWrite,
  replaceAll,
} from './db';

export const provinces = {
  all: () => getAll<ProvinceRecord>(STORES.provinces),
  get: (osmId: number) => getOne<ProvinceRecord>(STORES.provinces, osmId),
  save: (record: ProvinceRecord) => putOne(STORES.provinces, record),

  async mergeSummaries(summaries: Pick<ProvinceRecord, 'osmId' | 'name'>[]): Promise<void> {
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
  inRange: (from: string, to: string) =>
    getAllByIndex<ForecastRecord>(STORES.forecasts, FORECAST_DAY_INDEX, IDBKeyRange.bound(from, to)),
  save: (record: ForecastRecord) =>
    readWrite([STORES.forecasts, STORES.partialForecasts], (stores) => {
      stores.get(STORES.forecasts)!.put(record);
      stores.get(STORES.partialForecasts)!.delete([record.day, record.provinceId]);
    }),

  async savedProvinceIdsByDay(): Promise<Map<string, number[]>> {
    const byDay = new Map<string, number[]>();
    for (const key of await getAllKeys(STORES.forecasts)) {
      const [day, provinceId] = key as [string, number];
      byDay.set(day, [...(byDay.get(day) ?? []), provinceId]);
    }
    return byDay;
  },
};

export const partialForecasts = {
  get: (day: string, provinceId: number) => getOne<ForecastRecord>(STORES.partialForecasts, [day, provinceId]),
  inRange: (from: string, to: string) =>
    getAllByIndex<ForecastRecord>(STORES.partialForecasts, FORECAST_DAY_INDEX, IDBKeyRange.bound(from, to)),
  saveMany: (records: ForecastRecord[]) => putMany(STORES.partialForecasts, records),
  removeMany: (keys: [string, number][]) =>
    readWrite([STORES.partialForecasts], (stores) => keys.forEach((key) => stores.get(STORES.partialForecasts)!.delete(key))),
};

export const pins = {
  all: async () => (await getAll<Pin>(STORES.pins)).map(normalizePin).sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
  save: (pin: Pin) => putOne(STORES.pins, pin),
  remove: (id: string) => deleteOne(STORES.pins, id),
  replaceAll: (list: Pin[]) => replaceAll(STORES.pins, list),
};

const normalizeSession = (session: Session): Session => ({ ...session, pins: session.pins.map(normalizePin) });

export const sessions = {
  all: async () => (await getAll<Session>(STORES.sessions)).map(normalizeSession),
  get: async (id: string) => {
    const session = await getOne<Session>(STORES.sessions, id);
    return session && normalizeSession(session);
  },
  save: (session: Session) => putOne(STORES.sessions, session),
  remove: (id: string) => deleteOne(STORES.sessions, id),
};

export interface Settings {
  activeSessionId: string | null;
  seededSessions: string[];
  sessionName: string | null;
  provinceIds: number[];
  day: string | null;
  hour: number;
  rangeFrom: string | null;
  rangeTo: string | null;
  sidebarTab: 'provinces' | 'places';
  variable: string;
  eclipseId: string | null;
  showOutlines: boolean;
  theme: 'light' | 'dark' | null;
}

export const DEFAULT_SETTINGS: Settings = {
  activeSessionId: null,
  seededSessions: [],
  sessionName: null,
  provinceIds: [],
  day: null,
  hour: 12,
  rangeFrom: null,
  rangeTo: null,
  sidebarTab: 'provinces',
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

const hasLegacyEclipse = (pin: Pin) => 'eclipseId' in pin || typeof pin.line !== 'boolean';

export async function migrateLegacyPins(): Promise<void> {
  const storedPins = await getAll<Pin>(STORES.pins);
  if (storedPins.some(hasLegacyEclipse)) await replaceAll(STORES.pins, storedPins.map(normalizePin));
  const storedSessions = await getAll<Session>(STORES.sessions);
  const legacy = storedSessions.filter((session) => session.pins.some(hasLegacyEclipse));
  if (legacy.length) await putMany(STORES.sessions, legacy.map(normalizeSession));
}
