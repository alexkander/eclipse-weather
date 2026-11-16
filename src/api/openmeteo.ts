import { ALL_VARIABLE_KEYS, HOURS_PER_DAY, OPEN_METEO, type VariableKey } from '../config';
import { daysBetween } from '../time';
import type { Series } from '../types';
import { CancelledError, HttpError, fetchText, sleep, type ProgressReporter } from './http';

export interface PointForecast {
  elevation: number | null;
  seriesByDay: Map<string, Series>;
}

interface OpenMeteoLocation {
  elevation?: number;
  hourly?: Record<string, unknown[]> & { time?: string[] };
}

const COORDINATE_DECIMALS = 3;

const roundCoordinate = (value: number) => value.toFixed(COORDINATE_DECIMALS);

const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);

let nextRequestAt = 0;

async function waitForTurn(report: ProgressReporter, cancel?: AbortSignal): Promise<void> {
  const waitMs = nextRequestAt - Date.now();
  if (waitMs <= 0) return;
  report('pause between batches', waitMs);
  await sleep(waitMs, cancel);
}

export async function fetchForecast(
  points: { lat: number; lon: number }[],
  firstDay: string,
  lastDay: string,
  report: ProgressReporter,
  onBatch: (start: number, forecasts: PointForecast[]) => Promise<void>,
  cancel?: AbortSignal,
): Promise<void> {
  const batchCount = Math.ceil(points.length / OPEN_METEO.batchSize);
  for (let start = 0; start < points.length; start += OPEN_METEO.batchSize) {
    const batch = points.slice(start, start + OPEN_METEO.batchSize);
    const batchNumber = start / OPEN_METEO.batchSize + 1;
    await waitForTurn(report, cancel);
    report(`batch ${batchNumber}/${batchCount}`);
    let body: unknown;
    try {
      body = await getWithRetry(batchUrl(batch, firstDay, lastDay), report, cancel);
    } finally {
      nextRequestAt = Date.now() + OPEN_METEO.batchPauseMs;
    }
    const locations: OpenMeteoLocation[] = Array.isArray(body) ? body : [body];
    if (locations.length !== batch.length) {
      throw new Error(`Open-Meteo answered ${locations.length} locations for ${batch.length} requested`);
    }
    await onBatch(start, locations.map((location) => toPointForecast(location, firstDay, lastDay)));
  }
}

function batchUrl(batch: { lat: number; lon: number }[], firstDay: string, lastDay: string): string {
  const params = new URLSearchParams({
    latitude: batch.map((point) => roundCoordinate(point.lat)).join(','),
    longitude: batch.map((point) => roundCoordinate(point.lon)).join(','),
    hourly: ALL_VARIABLE_KEYS.join(','),
    timezone: 'UTC',
    start_date: firstDay,
    end_date: lastDay,
    models: OPEN_METEO.model,
  });
  return `${OPEN_METEO.url}?${params}`;
}

async function getWithRetry(url: string, report: ProgressReporter, cancel?: AbortSignal): Promise<unknown> {
  for (let attempt = 1; ; attempt++) {
    try {
      return JSON.parse(await fetchText(url, {}, OPEN_METEO.requestTimeoutMs, cancel));
    } catch (error) {
      if (error instanceof CancelledError) throw error;
      const isLastAttempt = attempt >= OPEN_METEO.maxAttempts;
      if (error instanceof HttpError) {
        if (!RETRYABLE_STATUSES.has(error.status) || isLastAttempt) {
          throw new Error(`Open-Meteo returned ${error.status}: ${error.body.slice(0, 200)}`);
        }
      } else if (isLastAttempt) {
        throw new Error(`Open-Meteo unreachable: ${error instanceof Error ? error.message : String(error)}`);
      }
      const waitMs = retryDelayMs(error, attempt);
      const reason =
        error instanceof HttpError
          ? error.status === 429
            ? 'Open-Meteo rate limit'
            : `Open-Meteo HTTP ${error.status}`
          : 'Open-Meteo network error';
      report(`${reason}, retry ${attempt + 1}/${OPEN_METEO.maxAttempts}`, waitMs);
      await sleep(waitMs, cancel);
    }
  }
}

function retryDelayMs(error: unknown, attempt: number): number {
  if (error instanceof HttpError && /minutely/i.test(error.body)) return OPEN_METEO.minutelyLimitWaitMs;
  return OPEN_METEO.backoffStepMs * attempt;
}

function toPointForecast(location: OpenMeteoLocation, firstDay: string, lastDay: string): PointForecast {
  const hourly = location.hourly ?? {};
  const seriesByDay = new Map<string, Series>(
    daysBetween(firstDay, lastDay).map((day) => [
      day,
      Object.fromEntries(ALL_VARIABLE_KEYS.map((key) => [key, new Array(HOURS_PER_DAY).fill(null)])) as Series,
    ]),
  );
  (hourly.time ?? []).forEach((time, index) => {
    const series = seriesByDay.get(time.slice(0, 10));
    const hour = Number(time.slice(11, 13));
    if (!series || !(hour >= 0 && hour < HOURS_PER_DAY)) return;
    for (const key of ALL_VARIABLE_KEYS) series[key][hour] = roundValue(key, hourly[key]?.[index]);
  });
  return { elevation: typeof location.elevation === 'number' ? Math.round(location.elevation) : null, seriesByDay };
}

function roundValue(key: VariableKey, value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.round(key === 'visibility' ? value / 1000 : value);
}
