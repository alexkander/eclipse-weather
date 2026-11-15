import { ALL_VARIABLE_KEYS, HOURS_PER_DAY, OPEN_METEO, type VariableKey } from '../config';
import type { Series } from '../types';
import { HttpError, fetchText, sleep, type ProgressReporter } from './http';

export interface PointForecast {
  elevation: number | null;
  series: Series;
}

interface OpenMeteoLocation {
  elevation?: number;
  hourly?: Record<string, unknown[]> & { time?: string[] };
}

const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);

export async function fetchDayForecast(
  points: { lat: number; lon: number }[],
  day: string,
  report: ProgressReporter,
): Promise<PointForecast[]> {
  const forecasts: PointForecast[] = [];
  for (let start = 0; start < points.length; start += OPEN_METEO.batchSize) {
    const batch = points.slice(start, start + OPEN_METEO.batchSize);
    report(`Open-Meteo: places ${start + 1}–${start + batch.length} of ${points.length}`);
    const body = await getWithRetry(batchUrl(batch, day), report);
    const locations: OpenMeteoLocation[] = Array.isArray(body) ? body : [body];
    if (locations.length !== batch.length) {
      throw new Error(`Open-Meteo answered ${locations.length} locations for ${batch.length} requested`);
    }
    forecasts.push(...locations.map(toPointForecast));
    if (start + OPEN_METEO.batchSize < points.length) await sleep(OPEN_METEO.batchPauseMs);
  }
  return forecasts;
}

function batchUrl(batch: { lat: number; lon: number }[], day: string): string {
  const params = new URLSearchParams({
    latitude: batch.map((point) => point.lat).join(','),
    longitude: batch.map((point) => point.lon).join(','),
    hourly: ALL_VARIABLE_KEYS.join(','),
    timezone: 'UTC',
    start_date: day,
    end_date: day,
    models: OPEN_METEO.model,
  });
  return `${OPEN_METEO.url}?${params}`;
}

async function getWithRetry(url: string, report: ProgressReporter): Promise<unknown> {
  for (let attempt = 1; ; attempt++) {
    try {
      return JSON.parse(await fetchText(url, {}, OPEN_METEO.requestTimeoutMs));
    } catch (error) {
      const isLastAttempt = attempt >= OPEN_METEO.maxAttempts;
      if (error instanceof HttpError) {
        if (!RETRYABLE_STATUSES.has(error.status) || isLastAttempt) {
          throw new Error(`Open-Meteo returned ${error.status}: ${error.body.slice(0, 200)}`);
        }
      } else if (isLastAttempt) {
        throw new Error(`Open-Meteo unreachable: ${error instanceof Error ? error.message : String(error)}`);
      }
      const waitMs = retryDelayMs(error, attempt);
      const reason = error instanceof HttpError ? `HTTP ${error.status}` : 'network error';
      report(`Open-Meteo: ${reason}, retrying in ${Math.round(waitMs / 1000)} s (attempt ${attempt + 1})`);
      await sleep(waitMs);
    }
  }
}

function retryDelayMs(error: unknown, attempt: number): number {
  if (error instanceof HttpError && /minutely/i.test(error.body)) return OPEN_METEO.minutelyLimitWaitMs;
  return OPEN_METEO.backoffStepMs * attempt;
}

function toPointForecast(location: OpenMeteoLocation): PointForecast {
  const hourly = location.hourly ?? {};
  const hourIndexes = (hourly.time ?? []).map((time) => Number(time.slice(11, 13)));
  const series = Object.fromEntries(
    ALL_VARIABLE_KEYS.map((key) => {
      const values: (number | null)[] = new Array(HOURS_PER_DAY).fill(null);
      const raw = hourly[key] ?? [];
      hourIndexes.forEach((hour, index) => {
        if (hour >= 0 && hour < HOURS_PER_DAY) values[hour] = roundValue(key, raw[index]);
      });
      return [key, values];
    }),
  ) as Series;
  return { elevation: typeof location.elevation === 'number' ? Math.round(location.elevation) : null, series };
}

function roundValue(key: VariableKey, value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.round(key === 'visibility' ? value / 1000 : value);
}
