import { ALL_VARIABLE_KEYS, HOURS_PER_DAY, PLACE_KINDS, type PlaceKind } from '../config';
import { forecasts, provinces } from '../store/repository';
import { isIsoDay } from '../time';
import { placeIdFor, type ForecastPlace, type ForecastRecord, type Series } from '../types';
import { EXPORT_FORMAT, EXPORT_VERSION, type DayExport, type ExportedPlace, type ExportedProvince } from './format';

export class ImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImportError';
  }
}

export interface ImportSummary {
  day: string;
  provinceNames: string[];
  placeCount: number;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new ImportError(message);
}

function readSeries(raw: unknown, where: string): Series {
  assert(raw === undefined || isObject(raw), `${where}: "series" must be an object`);
  const source = (raw ?? {}) as Record<string, unknown>;
  return Object.fromEntries(
    ALL_VARIABLE_KEYS.map((key) => {
      const values = source[key];
      if (values === undefined) return [key, new Array(HOURS_PER_DAY).fill(null)];
      assert(
        Array.isArray(values) && values.length === HOURS_PER_DAY,
        `${where}: series.${key} must have ${HOURS_PER_DAY} hourly values`,
      );
      return [key, values.map((value) => (isFiniteNumber(value) ? Math.round(value) : null))];
    }),
  ) as Series;
}

function readPlace(raw: unknown, where: string): ForecastPlace {
  assert(isObject(raw), `${where}: place must be an object`);
  const place = raw as Partial<ExportedPlace>;
  assert(typeof place.name === 'string' && place.name, `${where}: "name" is required`);
  assert(isFiniteNumber(place.lat) && isFiniteNumber(place.lon), `${where}: "lat" and "lon" are required`);
  assert(typeof place.kind === 'string' && place.kind in PLACE_KINDS, `${where}: unknown "kind" ${place.kind}`);
  const osmNodeId = isFiniteNumber(place.osmNodeId) ? place.osmNodeId : null;
  return {
    id: placeIdFor(osmNodeId, place.lat, place.lon),
    osmNodeId,
    name: place.name,
    lat: place.lat,
    lon: place.lon,
    kind: place.kind as PlaceKind,
    population: isFiniteNumber(place.population) ? place.population : null,
    elevation: isFiniteNumber(place.elevation) ? Math.round(place.elevation) : null,
    series: readSeries(place.series, `${where} (${place.name})`),
  };
}

function readProvince(raw: unknown, day: string, index: number): { record: ForecastRecord; outline: ExportedProvince['outline'] } {
  const where = `provinces[${index}]`;
  assert(isObject(raw), `${where} must be an object`);
  const province = raw as Partial<ExportedProvince>;
  assert(isFiniteNumber(province.osmRelationId), `${where}: "osmRelationId" is required`);
  assert(typeof province.name === 'string' && province.name, `${where}: "name" is required`);
  assert(Array.isArray(province.places), `${where}: "places" must be an array`);
  const source: Record<string, unknown> = isObject(province.source) ? province.source : {};
  const places = province.places.map((place, placeIndex) => readPlace(place, `${where}.places[${placeIndex}]`));
  const outline = isObject(province.outline) && typeof province.outline.type === 'string' ? province.outline : null;
  return {
    outline,
    record: {
      day,
      provinceId: province.osmRelationId,
      provinceName: province.name,
      source: {
        provider: typeof source.provider === 'string' ? source.provider : 'unknown',
        model: typeof source.model === 'string' ? source.model : 'unknown',
        fetchedAt: typeof source.fetchedAt === 'string' ? source.fetchedAt : '',
      },
      places,
    },
  };
}

export function parseDayExport(text: string): { day: string; provinces: ReturnType<typeof readProvince>[] } {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new ImportError('The file is not valid JSON');
  }
  assert(isObject(data), 'The file must contain a JSON object');
  const parsed = data as Partial<DayExport>;
  assert(parsed.format === EXPORT_FORMAT, `Unknown format "${String(parsed.format)}" (expected "${EXPORT_FORMAT}")`);
  assert(parsed.version === EXPORT_VERSION, `Unsupported version ${String(parsed.version)} (expected ${EXPORT_VERSION})`);
  assert(isIsoDay(parsed.day), '"day" must be a YYYY-MM-DD date');
  assert(Array.isArray(parsed.provinces) && parsed.provinces.length > 0, '"provinces" must be a non-empty array');
  const day = parsed.day;
  return { day, provinces: parsed.provinces.map((province, index) => readProvince(province, day, index)) };
}

export async function importDayFile(file: File): Promise<ImportSummary> {
  const { day, provinces: imported } = parseDayExport(await file.text());
  for (const { record, outline } of imported) {
    const existing = await provinces.get(record.provinceId);
    await provinces.update(record.provinceId, existing?.name ?? record.provinceName, {
      outline: outline ?? existing?.outline,
    });
    await forecasts.save(record);
  }
  return {
    day,
    provinceNames: imported.map(({ record }) => record.provinceName),
    placeCount: imported.reduce((sum, { record }) => sum + record.places.length, 0),
  };
}
