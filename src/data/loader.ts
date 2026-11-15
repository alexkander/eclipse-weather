import { describeError, type ProgressReporter } from '../api/http';
import { fetchProvinceOutline } from '../api/nominatim';
import { fetchDayForecast } from '../api/openmeteo';
import { fetchNeighborIds, fetchPlaces, fetchProvinceList } from '../api/overpass';
import { OPEN_METEO } from '../config';
import { forecasts, places, provinces } from '../store/repository';
import { isInWindow, openMeteoWindow } from '../time';
import type { ForecastRecord, Place, ProvinceRecord } from '../types';

export interface ProvinceFailure {
  provinceName: string;
  message: string;
}

export interface DayLoadResult {
  records: ForecastRecord[];
  failures: ProvinceFailure[];
  warnings: string[];
  fromNetwork: string[];
}

export async function refreshProvinceList(report: ProgressReporter): Promise<ProvinceRecord[]> {
  const summaries = await fetchProvinceList(report);
  if (summaries.length === 0) throw new Error('Overpass returned no provinces');
  await provinces.mergeSummaries(summaries);
  return provinces.all();
}

export async function ensureNeighbors(province: ProvinceRecord, report: ProgressReporter): Promise<number[]> {
  if (province.neighborIds) return province.neighborIds;
  const known = new Set((await provinces.all()).map((record) => record.osmId));
  const neighborIds = (await fetchNeighborIds(province.osmId, report)).filter((id) => known.has(id));
  await provinces.update(province.osmId, province.name, { neighborIds });
  return neighborIds;
}

async function ensureOutline(province: ProvinceRecord, report: ProgressReporter): Promise<string | null> {
  const stored = await provinces.get(province.osmId);
  if (stored?.outline !== undefined) return null;
  try {
    const outline = await fetchProvinceOutline(province.osmId, report);
    await provinces.update(province.osmId, province.name, { outline });
    return null;
  } catch (error) {
    return `${province.name}: outline not available (${describeError(error)})`;
  }
}

async function ensurePlaces(province: ProvinceRecord, report: ProgressReporter): Promise<Place[]> {
  const stored = await places.get(province.osmId);
  if (stored) return stored.places;
  report(`${province.name}: fetching towns and villages from Overpass…`);
  const fetched = await fetchPlaces(province.osmId, report);
  if (fetched.length === 0) throw new Error('Overpass returned no places for this province');
  await places.save({ provinceId: province.osmId, fetchedAt: new Date().toISOString(), places: fetched });
  return fetched;
}

async function downloadForecast(
  day: string,
  province: ProvinceRecord,
  report: ProgressReporter,
): Promise<ForecastRecord> {
  const provincePlaces = await ensurePlaces(province, report);
  const prefixed: ProgressReporter = (message) => report(`${province.name} · ${message}`);
  const pointForecasts = await fetchDayForecast(provincePlaces, day, prefixed);
  const record: ForecastRecord = {
    day,
    provinceId: province.osmId,
    provinceName: province.name,
    source: { provider: OPEN_METEO.provider, model: OPEN_METEO.model, fetchedAt: new Date().toISOString() },
    places: provincePlaces.map((place, index) => ({ ...place, ...pointForecasts[index] })),
  };
  await forecasts.save(record);
  return record;
}

export async function loadDay(
  day: string,
  selected: ProvinceRecord[],
  report: ProgressReporter,
): Promise<DayLoadResult> {
  const result: DayLoadResult = { records: [], failures: [], warnings: [], fromNetwork: [] };
  const window = openMeteoWindow();
  for (const province of selected) {
    try {
      const saved = await forecasts.get(day, province.osmId);
      if (saved) {
        result.records.push(saved);
        continue;
      }
      if (!isInWindow(day, window)) {
        throw new Error(`${day} is not saved and is outside the Open-Meteo window (${window.first} – ${window.last})`);
      }
      const outlineWarning = await ensureOutline(province, report);
      if (outlineWarning) result.warnings.push(outlineWarning);
      result.records.push(await downloadForecast(day, province, report));
      result.fromNetwork.push(province.name);
    } catch (error) {
      result.failures.push({ provinceName: province.name, message: describeError(error) });
    }
  }
  return result;
}
