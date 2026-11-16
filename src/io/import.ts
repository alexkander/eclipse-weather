import type { Geometry } from 'geojson';
import { ALL_VARIABLE_KEYS, COLOR_VARIABLES, HOURS_PER_DAY, PLACE_KINDS, type PlaceKind } from '../config';
import { eclipseById } from '../eclipses/data';
import { randomId } from '../id';
import { forecasts, pins, places, provinces, sessions } from '../store/repository';
import { isIsoDay } from '../time';
import { placeIdFor, type ForecastPlace, type ForecastRecord, type Pin, type Place, type Series, type Session } from '../types';
import { BACKUP_FORMAT, BACKUP_VERSION, DAY_FORMAT, DAY_VERSION, LEGACY_BACKUP_VERSION } from './format';

export class ImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImportError';
  }
}

export interface ImportedProvince {
  osmId: number;
  name: string;
  outline: Geometry | null;
  places: Place[] | null;
}

export interface ParsedFile {
  fileName: string;
  kind: 'day v1' | 'backup v2' | 'backup v3';
  provinces: ImportedProvince[];
  forecasts: ForecastRecord[];
  pins: Pin[];
  session: ParsedSession | null;
}

export interface ParsedSession {
  name: string;
  rangeFrom: string;
  rangeTo: string;
  provinceIds: number[];
  variable: string;
  eclipseId: string | null;
}

export interface FileFailure {
  fileName: string;
  message: string;
}

export interface ImportPlan {
  files: ParsedFile[];
  failures: FileFailure[];
  provinces: ImportedProvince[];
  forecasts: ForecastRecord[];
  pins: Pin[];
  dayCount: number;
  conflictingForecasts: ForecastRecord[];
  conflictingPins: { incoming: Pin; existing: Pin }[];
}

export interface ImportCounts {
  added: number;
  overwritten: number;
  skipped: number;
}

export interface ImportResult {
  forecasts: ImportCounts;
  pins: ImportCounts;
  days: string[];
}

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new ImportError(message);
}

function readSeries(raw: unknown, where: string): Series {
  assert(raw === undefined || isObject(raw), `${where}: "series" must be an object`);
  const source = (raw ?? {}) as Json;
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

function readPlace(raw: unknown, where: string): Place {
  assert(isObject(raw), `${where}: place must be an object`);
  assert(isNonEmptyString(raw.name), `${where}: "name" is required`);
  assert(isFiniteNumber(raw.lat) && isFiniteNumber(raw.lon), `${where}: "lat" and "lon" are required`);
  assert(typeof raw.kind === 'string' && raw.kind in PLACE_KINDS, `${where}: unknown "kind" ${String(raw.kind)}`);
  const osmNodeId = isFiniteNumber(raw.osmNodeId) ? raw.osmNodeId : null;
  return {
    id: placeIdFor(osmNodeId, raw.lat, raw.lon),
    osmNodeId,
    name: raw.name,
    lat: raw.lat,
    lon: raw.lon,
    kind: raw.kind as PlaceKind,
    population: isFiniteNumber(raw.population) ? raw.population : null,
  };
}

function readForecastPlace(raw: unknown, where: string): ForecastPlace {
  const place = readPlace(raw, where);
  const source = raw as Json;
  return {
    ...place,
    elevation: isFiniteNumber(source.elevation) ? Math.round(source.elevation) : null,
    series: readSeries(source.series, `${where} (${place.name})`),
  };
}

function readSource(raw: unknown): ForecastRecord['source'] {
  const source = isObject(raw) ? raw : {};
  return {
    provider: typeof source.provider === 'string' ? source.provider : 'unknown',
    model: typeof source.model === 'string' ? source.model : 'unknown',
    fetchedAt: typeof source.fetchedAt === 'string' ? source.fetchedAt : '',
  };
}

function readOutline(raw: unknown): Geometry | null {
  return isObject(raw) && typeof raw.type === 'string' ? (raw as unknown as Geometry) : null;
}

function readForecastPlaces(raw: unknown, where: string): ForecastPlace[] {
  assert(Array.isArray(raw), `${where}: "places" must be an array`);
  return raw.map((place, index) => readForecastPlace(place, `${where}.places[${index}]`));
}

function parseDayV1(data: Json, fileName: string): ParsedFile {
  assert(isIsoDay(data.day), '"day" must be a YYYY-MM-DD date');
  assert(Array.isArray(data.provinces) && data.provinces.length > 0, '"provinces" must be a non-empty array');
  const day = data.day;
  const parsedProvinces: ImportedProvince[] = [];
  const records: ForecastRecord[] = [];
  data.provinces.forEach((raw, index) => {
    const where = `provinces[${index}]`;
    assert(isObject(raw), `${where} must be an object`);
    assert(isFiniteNumber(raw.osmRelationId), `${where}: "osmRelationId" is required`);
    assert(isNonEmptyString(raw.name), `${where}: "name" is required`);
    parsedProvinces.push({ osmId: raw.osmRelationId, name: raw.name, outline: readOutline(raw.outline), places: null });
    records.push({
      day,
      provinceId: raw.osmRelationId,
      provinceName: raw.name,
      source: readSource(raw.source),
      places: readForecastPlaces(raw.places, where),
    });
  });
  return { fileName, kind: 'day v1', provinces: parsedProvinces, forecasts: records, pins: [], session: null };
}

function readPin(raw: unknown, where: string): Pin {
  assert(isObject(raw), `${where} must be an object`);
  assert(isNonEmptyString(raw.id), `${where}: "id" is required`);
  assert(isFiniteNumber(raw.lat) && isFiniteNumber(raw.lon), `${where}: "lat" and "lon" are required`);
  assert(raw.line === undefined || typeof raw.line === 'boolean', `${where}: "line" must be true or false`);
  const line = typeof raw.line === 'boolean' ? raw.line : raw.eclipseId !== null && raw.eclipseId !== undefined;
  const pin: Pin = {
    id: raw.id,
    kind: raw.kind === 'place' ? 'place' : 'map',
    line,
    lat: raw.lat,
    lon: raw.lon,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : new Date().toISOString(),
  };
  if (isNonEmptyString(raw.name)) pin.name = raw.name;
  if (pin.kind === 'place' && isFiniteNumber(raw.osmNodeId)) pin.osmNodeId = raw.osmNodeId;
  return pin;
}

function readSession(raw: Json, fileName: string, records: ForecastRecord[]): ParsedSession {
  const range = isObject(raw.range) ? raw.range : {};
  const days = records.map((record) => record.day).sort();
  const rangeFrom = isIsoDay(range.from) ? range.from : days[0];
  const rangeTo = isIsoDay(range.to) ? range.to : days.at(-1);
  assert(rangeFrom && rangeTo && rangeFrom <= rangeTo, '"session.range" must be a valid range of UTC days');
  const ids = (value: unknown, field: string): number[] => {
    assert(value === undefined || (Array.isArray(value) && value.every(isFiniteNumber)), `"session.${field}" must be an array of numbers`);
    return (value as number[] | undefined) ?? [];
  };
  const provinceIds = Array.isArray(raw.provinceIds)
    ? ids(raw.provinceIds, 'provinceIds')
    : [...(isFiniteNumber(raw.provinceId) ? [raw.provinceId] : []), ...ids(raw.neighborIds, 'neighborIds')];
  const variable = COLOR_VARIABLES.find((candidate) => candidate.key === raw.variable)?.key ?? COLOR_VARIABLES[0].key;
  return {
    name: isNonEmptyString(raw.name) ? raw.name : fileName.replace(/\.json$/i, ''),
    rangeFrom,
    rangeTo,
    provinceIds: [...new Set(provinceIds)],
    variable,
    eclipseId: typeof raw.eclipseId === 'string' && eclipseById(raw.eclipseId) ? raw.eclipseId : null,
  };
}

function parseBackup(data: Json, fileName: string, kind: 'backup v2' | 'backup v3'): ParsedFile {
  assert(Array.isArray(data.provinces), '"provinces" must be an array');
  assert(Array.isArray(data.days), '"days" must be an array');
  assert(Array.isArray(data.pins), '"pins" must be an array');
  const parsedProvinces = data.provinces.map((raw, index): ImportedProvince => {
    const where = `provinces[${index}]`;
    assert(isObject(raw), `${where} must be an object`);
    assert(isFiniteNumber(raw.osmRelationId), `${where}: "osmRelationId" is required`);
    assert(isNonEmptyString(raw.name), `${where}: "name" is required`);
    const rawPlaces = raw.places;
    assert(rawPlaces === null || rawPlaces === undefined || Array.isArray(rawPlaces), `${where}: "places" must be an array or null`);
    return {
      osmId: raw.osmRelationId,
      name: raw.name,
      outline: readOutline(raw.outline),
      places: Array.isArray(rawPlaces)
        ? rawPlaces.map((place, placeIndex) => readPlace(place, `${where}.places[${placeIndex}]`))
        : null,
    };
  });
  const names = new Map(parsedProvinces.map((province) => [province.osmId, province.name]));
  const records = data.days.flatMap((rawDay, dayIndex): ForecastRecord[] => {
    const where = `days[${dayIndex}]`;
    assert(isObject(rawDay), `${where} must be an object`);
    assert(isIsoDay(rawDay.day), `${where}: "day" must be a YYYY-MM-DD date`);
    assert(Array.isArray(rawDay.provinces), `${where}: "provinces" must be an array`);
    const day = rawDay.day;
    return rawDay.provinces.map((raw, index) => {
      const provinceWhere = `${where}.provinces[${index}]`;
      assert(isObject(raw), `${provinceWhere} must be an object`);
      assert(isFiniteNumber(raw.osmRelationId), `${provinceWhere}: "osmRelationId" is required`);
      const name = names.get(raw.osmRelationId);
      assert(name, `${provinceWhere}: province ${raw.osmRelationId} is missing from "provinces"`);
      return {
        day,
        provinceId: raw.osmRelationId,
        provinceName: name,
        source: readSource(raw.source),
        places: readForecastPlaces(raw.places, provinceWhere),
      };
    });
  });
  const parsedPins = data.pins.map((raw, index) => readPin(raw, `pins[${index}]`));
  assert(data.session === undefined || isObject(data.session), '"session" must be an object when present');
  const session = isObject(data.session) ? readSession(data.session, fileName, records) : null;
  return { fileName, kind, provinces: parsedProvinces, forecasts: records, pins: parsedPins, session };
}

export function parseImportText(text: string, fileName: string): ParsedFile {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new ImportError('not valid JSON');
  }
  assert(isObject(data), 'the file must contain a JSON object');
  if (data.format === DAY_FORMAT) {
    assert(data.version === DAY_VERSION, `unsupported day file version ${String(data.version)}`);
    return parseDayV1(data, fileName);
  }
  if (data.format === BACKUP_FORMAT) {
    assert(
      data.version === BACKUP_VERSION || data.version === LEGACY_BACKUP_VERSION,
      `unsupported backup version ${String(data.version)}`,
    );
    return parseBackup(data, fileName, data.version === LEGACY_BACKUP_VERSION ? 'backup v2' : 'backup v3');
  }
  throw new ImportError(`unknown format "${String(data.format)}"`);
}

function mergeProvinces(files: ParsedFile[]): ImportedProvince[] {
  const merged = new Map<number, ImportedProvince>();
  for (const province of files.flatMap((file) => file.provinces)) {
    const previous = merged.get(province.osmId);
    merged.set(province.osmId, {
      osmId: province.osmId,
      name: province.name,
      outline: province.outline ?? previous?.outline ?? null,
      places: province.places ?? previous?.places ?? null,
    });
  }
  return [...merged.values()];
}

const sameSpot = (a: Pin, b: Pin) => a.lat === b.lat && a.lon === b.lon;

export async function planImport(files: File[]): Promise<ImportPlan> {
  const parsed: ParsedFile[] = [];
  const failures: FileFailure[] = [];
  for (const file of files) {
    try {
      parsed.push(parseImportText(await file.text(), file.name));
    } catch (error) {
      failures.push({ fileName: file.name, message: error instanceof Error ? error.message : String(error) });
    }
  }
  return planParsed(parsed, failures);
}

export async function planParsed(parsed: ParsedFile[], failures: FileFailure[] = []): Promise<ImportPlan> {

  const forecastByKey = new Map<string, ForecastRecord>();
  parsed.flatMap((file) => file.forecasts).forEach((record) => forecastByKey.set(`${record.day}|${record.provinceId}`, record));
  const incomingForecasts = [...forecastByKey.values()].sort(
    (a, b) => a.day.localeCompare(b.day) || a.provinceName.localeCompare(b.provinceName, 'es'),
  );

  const pinById = new Map<string, Pin>();
  parsed.flatMap((file) => file.pins).forEach((pin) => pinById.set(pin.id, pin));
  const incomingPins = [...pinById.values()];

  const savedKeys = await forecasts.savedProvinceIdsByDay();
  const conflictingForecasts = incomingForecasts.filter((record) =>
    savedKeys.get(record.day)?.includes(record.provinceId),
  );
  const existingPins = await pins.all();
  const conflictingPins = incomingPins.flatMap((incoming) => {
    const existing = existingPins.find((pin) => pin.id === incoming.id) ?? existingPins.find((pin) => sameSpot(pin, incoming));
    return existing ? [{ incoming, existing }] : [];
  });

  return {
    files: parsed,
    failures,
    provinces: mergeProvinces(parsed),
    forecasts: incomingForecasts,
    pins: incomingPins,
    dayCount: new Set(incomingForecasts.map((record) => record.day)).size,
    conflictingForecasts,
    conflictingPins,
  };
}

async function applyProvinces(plan: ImportPlan, overwrite: boolean): Promise<void> {
  for (const incoming of plan.provinces) {
    const existing = await provinces.get(incoming.osmId);
    const keepOutline = existing?.outline && !(overwrite && incoming.outline);
    await provinces.update(incoming.osmId, existing?.name ?? incoming.name, {
      outline: keepOutline ? existing.outline : (incoming.outline ?? existing?.outline),
      geodataTimestamp: keepOutline ? existing.geodataTimestamp : undefined,
    });
    if (incoming.places && incoming.places.length) {
      const storedPlaces = await places.get(incoming.osmId);
      if (!storedPlaces || overwrite) {
        await places.save({ provinceId: incoming.osmId, fetchedAt: new Date().toISOString(), places: incoming.places });
      }
    }
  }
}

export async function applyImport(plan: ImportPlan, overwrite: boolean): Promise<ImportResult> {
  await applyProvinces(plan, overwrite);

  const forecastCounts: ImportCounts = { added: 0, overwritten: 0, skipped: 0 };
  const conflicting = new Set(plan.conflictingForecasts);
  for (const record of plan.forecasts) {
    if (conflicting.has(record)) {
      if (!overwrite) {
        forecastCounts.skipped++;
        continue;
      }
      forecastCounts.overwritten++;
    } else {
      forecastCounts.added++;
    }
    await forecasts.save(record);
  }

  const pinCounts: ImportCounts = { added: 0, overwritten: 0, skipped: 0 };
  const pinConflicts = new Map(plan.conflictingPins.map((conflict) => [conflict.incoming, conflict.existing]));
  for (const pin of plan.pins) {
    const existing = pinConflicts.get(pin);
    if (existing) {
      if (!overwrite) {
        pinCounts.skipped++;
        continue;
      }
      if (existing.id !== pin.id) await pins.remove(existing.id);
      pinCounts.overwritten++;
    } else {
      pinCounts.added++;
    }
    await pins.save(pin);
  }

  const days = [...new Set(plan.forecasts.filter((record) => overwrite || !conflicting.has(record)).map((record) => record.day))];
  return { forecasts: forecastCounts, pins: pinCounts, days: days.sort() };
}

export interface NewSessionResult {
  session: Session;
  result: ImportResult;
}

export async function importAsNewSession(file: ParsedFile, overwrite: boolean): Promise<NewSessionResult> {
  if (!file.session) throw new ImportError(`${file.fileName} has no "session" block`);
  const plan = await planParsed([{ ...file, pins: [] }]);
  const result = await applyImport(plan, overwrite);
  const now = new Date().toISOString();
  const spec = file.session;
  const eclipseDay = spec.eclipseId && spec.eclipseId >= spec.rangeFrom && spec.eclipseId <= spec.rangeTo ? spec.eclipseId : null;
  const session: Session = {
    id: randomId(),
    name: spec.name,
    rangeFrom: spec.rangeFrom,
    rangeTo: spec.rangeTo,
    provinceIds: spec.provinceIds,
    variable: spec.variable,
    eclipseId: spec.eclipseId,
    day: eclipseDay ?? spec.rangeFrom,
    hour: 12,
    pins: file.pins,
    createdAt: now,
    updatedAt: now,
  };
  await sessions.save(session);
  return { session, result: { ...result, pins: { added: file.pins.length, overwritten: 0, skipped: 0 } } };
}
