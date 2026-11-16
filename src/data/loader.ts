import { CancelledError, describeError, throwIfCancelled, type ProgressReporter } from '../api/http';
import { fetchForecast } from '../api/openmeteo';
import { OPEN_METEO } from '../config';
import { forecasts } from '../store/repository';
import { addDays, daysBetween, isInWindow, openMeteoWindow } from '../time';
import type { ForecastRecord, ProvinceRecord } from '../types';
import { ensureProvinceGeodata } from './geodata';

export interface ProvinceFailure {
  provinceName: string;
  message: string;
}

export interface RangeLoadResult {
  downloadedPairs: number;
  storedPairs: number;
  outsideWindowPairs: number;
  failures: ProvinceFailure[];
  fromNetwork: string[];
  cancelled: string[];
}

async function downloadSpan(
  span: DaySpan,
  province: ProvinceRecord,
  report: ProgressReporter,
  cancel?: AbortSignal,
): Promise<number> {
  const provincePlaces = await ensureProvinceGeodata(province, report, cancel);
  const pointForecasts = await fetchForecast(provincePlaces, span.first, span.last, report, cancel);
  throwIfCancelled(cancel);
  const source = { provider: OPEN_METEO.provider, model: OPEN_METEO.model, fetchedAt: new Date().toISOString() };
  const days = daysBetween(span.first, span.last);
  for (const day of days) {
    const record: ForecastRecord = {
      day,
      provinceId: province.osmId,
      provinceName: province.name,
      source,
      places: provincePlaces.map((place, index) => ({
        ...place,
        elevation: pointForecasts[index].elevation,
        series: pointForecasts[index].seriesByDay.get(day)!,
      })),
    };
    await forecasts.save(record);
  }
  return days.length;
}

export interface DaySpan {
  first: string;
  last: string;
}

export function contiguousSpans(days: string[]): DaySpan[] {
  const spans: DaySpan[] = [];
  for (const day of [...days].sort()) {
    const current = spans.at(-1);
    if (current && addDays(current.last, 1) === day) current.last = day;
    else spans.push({ first: day, last: day });
  }
  return spans;
}

function spanLabel(span: DaySpan): string {
  return span.first === span.last ? `day ${span.first}` : `days ${span.first} – ${span.last}`;
}

export type ProvinceOutcome = 'downloaded' | 'stored' | 'failed' | 'cancelled';

export interface LoadObserver {
  provinceStarted(name: string, index: number, total: number): void;
  step(name: string, message: string, waitMs?: number): void;
  provinceFinished(name: string, outcome: ProvinceOutcome, detail?: string): void;
}

export async function loadRange(
  range: DaySpan,
  selected: ProvinceRecord[],
  observer: LoadObserver,
  cancel?: AbortSignal,
  overwrite = false,
): Promise<RangeLoadResult> {
  const result: RangeLoadResult = {
    downloadedPairs: 0,
    storedPairs: 0,
    outsideWindowPairs: 0,
    failures: [],
    fromNetwork: [],
    cancelled: [],
  };
  const window = openMeteoWindow();
  const days = daysBetween(range.first, range.last);
  const savedByDay = await forecasts.savedProvinceIdsByDay();
  for (const [index, province] of selected.entries()) {
    if (cancel?.aborted) {
      result.cancelled.push(province.name);
      observer.provinceFinished(province.name, 'cancelled', 'not started');
      continue;
    }
    observer.provinceStarted(province.name, index, selected.length);
    const missing = overwrite ? days : days.filter((day) => !savedByDay.get(day)?.includes(province.osmId));
    const downloadable = missing.filter((day) => isInWindow(day, window));
    result.storedPairs += days.length - missing.length;
    result.outsideWindowPairs += missing.length - downloadable.length;
    const outsideNote = missing.length > downloadable.length ? `, ${missing.length - downloadable.length} outside the Open-Meteo window` : '';
    if (!downloadable.length) {
      observer.provinceFinished(
        province.name,
        'stored',
        `${days.length - missing.length}/${days.length} days already saved, no network${outsideNote}`,
      );
      continue;
    }
    let saved = 0;
    try {
      for (const span of contiguousSpans(downloadable)) {
        const report: ProgressReporter = (message, waitMs) =>
          observer.step(province.name, `${spanLabel(span)} · ${message}`, waitMs);
        saved += await downloadSpan(span, province, report, cancel);
        result.downloadedPairs += daysBetween(span.first, span.last).length;
      }
      result.fromNetwork.push(province.name);
      observer.provinceFinished(province.name, 'downloaded', `${saved} day(s) downloaded and saved${outsideNote}`);
    } catch (error) {
      const kept = saved ? `, ${saved} day(s) saved before that` : '';
      if (error instanceof CancelledError) {
        result.cancelled.push(province.name);
        observer.provinceFinished(province.name, 'cancelled', `cancelled${kept}`);
        continue;
      }
      const message = describeError(error);
      result.failures.push({ provinceName: province.name, message: `${message}${kept}` });
      observer.provinceFinished(province.name, 'failed', `${message}${kept}`);
    }
  }
  return result;
}
