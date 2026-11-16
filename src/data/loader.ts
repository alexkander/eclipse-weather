import { CancelledError, describeError, throwIfCancelled, type ProgressReporter } from '../api/http';
import { fetchForecast, type PointForecast } from '../api/openmeteo';
import { OPEN_METEO } from '../config';
import { forecasts, partialForecasts } from '../store/repository';
import { addDays, daysBetween, isInWindow, openMeteoWindow } from '../time';
import type { ForecastPlace, ForecastRecord, Place, ProvinceRecord } from '../types';
import { ensureProvinceGeodata } from './geodata';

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

export function spanLabel(span: DaySpan): string {
  return span.first === span.last ? span.first : `${span.first} – ${span.last}`;
}

export type JobMode = 'load' | 'reload';
export type JobState = 'queued' | 'running' | 'failed';
export type JobOutcome = 'downloaded' | 'cancelled' | 'failed';

export interface LoadJob {
  readonly id: number;
  readonly province: ProvinceRecord;
  readonly mode: JobMode;
  days: string[];
  state: JobState;
  placesDone: number;
  placesTotal: number;
  message: string;
  waitUntil: number | null;
  error: string | null;
}

export interface LoadQueueEvents {
  changed(): void;
  stored(provinceId: number, days: string[]): void;
  finished(job: LoadJob, outcome: JobOutcome, detail: string): void;
}

const sortedUnique = (days: string[]) => [...new Set(days)].sort();

export class LoadQueue {
  private jobs: LoadJob[] = [];
  private running: { job: LoadJob; abort: AbortController } | null = null;
  private working = false;
  private nextId = 1;

  constructor(private readonly events: LoadQueueEvents) {}

  get list(): readonly LoadJob[] {
    return this.jobs;
  }

  jobsFor(provinceId: number): LoadJob[] {
    return this.jobs.filter((job) => job.province.osmId === provinceId);
  }

  enqueue(province: ProvinceRecord, days: string[], mode: JobMode): void {
    if (!days.length) return;
    this.jobs = this.jobs.filter((job) => !(job.state === 'failed' && job.province.osmId === province.osmId && job.mode === mode));
    const running = this.running && !this.running.abort.signal.aborted ? this.running.job : undefined;
    const covered = running && running.province.osmId === province.osmId && running.mode === mode ? running.days : [];
    const wanted = days.filter((day) => !covered.includes(day));
    if (!wanted.length) {
      this.events.changed();
      return;
    }
    const queued = this.jobs.find((job) => job.state === 'queued' && job.province.osmId === province.osmId && job.mode === mode);
    if (queued) queued.days = sortedUnique([...queued.days, ...wanted]);
    else this.jobs.push(this.createJob(province, wanted, mode));
    this.events.changed();
    void this.pump();
  }

  cancelProvince(provinceId: number): void {
    this.removeWhere((job) => job.province.osmId === provinceId);
  }

  cancelJob(jobId: number): void {
    this.removeWhere((job) => job.id === jobId);
  }

  cancelAll(): void {
    this.removeWhere(() => true);
  }

  retain(days: string[]): void {
    const allowed = new Set(days);
    const running = this.running;
    for (const job of this.jobs) {
      if (job === running?.job) continue;
      job.days = job.days.filter((day) => allowed.has(day));
    }
    this.jobs = this.jobs.filter((job) => job === running?.job || job.days.length);
    if (running && running.job.days.some((day) => !allowed.has(day))) {
      const remaining = running.job.days.filter((day) => allowed.has(day));
      const index = this.jobs.indexOf(running.job);
      this.jobs.splice(index + 1, 0, ...(remaining.length ? [this.createJob(running.job.province, remaining, running.job.mode)] : []));
      running.job.message = 'cancelling…';
      running.abort.abort();
    }
    this.events.changed();
  }

  retry(jobId: number): void {
    const job = this.jobs.find((candidate) => candidate.id === jobId && candidate.state === 'failed');
    if (!job) return;
    this.jobs = this.jobs.filter((candidate) => candidate !== job);
    this.enqueue(job.province, job.days, job.mode);
  }

  private createJob(province: ProvinceRecord, days: string[], mode: JobMode): LoadJob {
    return {
      id: this.nextId++,
      province,
      mode,
      days: sortedUnique(days),
      state: 'queued',
      placesDone: 0,
      placesTotal: 0,
      message: 'queued',
      waitUntil: null,
      error: null,
    };
  }

  private removeWhere(match: (job: LoadJob) => boolean): void {
    const running = this.running;
    this.jobs = this.jobs.filter((job) => job === running?.job || !match(job));
    if (running && match(running.job)) {
      running.job.message = 'cancelling…';
      running.job.waitUntil = null;
      running.abort.abort();
    }
    this.events.changed();
  }

  private async pump(): Promise<void> {
    if (this.working) return;
    this.working = true;
    try {
      for (let job = this.nextJob(); job; job = this.nextJob()) await this.run(job);
    } finally {
      this.working = false;
    }
  }

  private nextJob(): LoadJob | undefined {
    return this.jobs.find((job) => job.state === 'queued');
  }

  private async run(job: LoadJob): Promise<void> {
    const abort = new AbortController();
    this.running = { job, abort };
    job.state = 'running';
    job.message = 'starting…';
    this.events.changed();
    let outcome: JobOutcome;
    let detail: string;
    try {
      detail = await this.execute(job, abort.signal);
      outcome = 'downloaded';
    } catch (error) {
      if (error instanceof CancelledError || abort.signal.aborted) {
        outcome = 'cancelled';
        detail = job.placesDone ? `cancelled, ${job.placesDone} place-series kept` : 'cancelled';
      } else {
        outcome = 'failed';
        detail = describeError(error);
      }
    }
    this.running = null;
    job.waitUntil = null;
    if (outcome === 'failed') {
      job.state = 'failed';
      job.error = detail;
      job.message = detail;
    } else {
      this.jobs = this.jobs.filter((candidate) => candidate !== job);
    }
    if (job.mode === 'reload' && outcome !== 'downloaded') await discardShadowedPartials(job);
    this.events.finished(job, outcome, detail);
    this.events.changed();
  }

  private async execute(job: LoadJob, cancel: AbortSignal): Promise<string> {
    const { province } = job;
    const report: ProgressReporter = (message, waitMs) => {
      job.message = message;
      job.waitUntil = waitMs ? Date.now() + waitMs : null;
      this.events.changed();
    };
    const window = openMeteoWindow();
    const complete = await forecasts.savedProvinceIdsByDay();
    const days = job.days.filter(
      (day) => isInWindow(day, window) && (job.mode === 'reload' || !complete.get(day)?.includes(province.osmId)),
    );
    if (!days.length) return 'nothing left to download';
    const places = await ensureProvinceGeodata(province, report, cancel);
    const spans = contiguousSpans(days);
    job.placesTotal = places.length * spans.length;
    job.placesDone = 0;
    for (const span of spans) {
      const spanDays = daysBetween(span.first, span.last);
      const partial = await this.startSpan(job, spanDays);
      const done = completedPlaceIds(places, spanDays, partial);
      const missing = places.filter((place) => !done.has(place.id));
      job.placesDone += places.length - missing.length;
      const spanReport: ProgressReporter = (message, waitMs) =>
        report(spans.length > 1 ? `${spanLabel(span)} · ${message}` : message, waitMs);
      await fetchForecast(
        missing,
        span.first,
        span.last,
        spanReport,
        async (start, pointForecasts) => {
          const batch = missing.slice(start, start + pointForecasts.length);
          const records = spanDays.map((day) => mergeBatch(partial.get(day) ?? emptyRecord(day, province), day, batch, pointForecasts));
          records.forEach((record) => partial.set(record.day, record));
          await partialForecasts.saveMany(records);
          job.placesDone += batch.length;
          this.events.changed();
          this.events.stored(province.osmId, spanDays);
        },
        cancel,
      );
      throwIfCancelled(cancel);
      for (const day of spanDays) await forecasts.save(completeRecord(partial.get(day) ?? emptyRecord(day, province), places));
      this.events.stored(province.osmId, spanDays);
    }
    const outside = job.days.length - days.length;
    return `${days.length} day(s) downloaded and saved${outside ? `, ${outside} skipped` : ''}`;
  }

  private async startSpan(job: LoadJob, days: string[]): Promise<Map<string, ForecastRecord>> {
    const partial = new Map<string, ForecastRecord>();
    if (job.mode === 'reload') {
      await partialForecasts.removeMany(days.map((day) => [day, job.province.osmId]));
      return partial;
    }
    for (const day of days) {
      const record = await partialForecasts.get(day, job.province.osmId);
      if (record) partial.set(day, record);
    }
    return partial;
  }
}

function completedPlaceIds(places: Place[], days: string[], partial: Map<string, ForecastRecord>): Set<string> {
  const done = new Set(places.map((place) => place.id));
  for (const day of days) {
    const ids = new Set(partial.get(day)?.places.map((place) => place.id) ?? []);
    for (const id of done) if (!ids.has(id)) done.delete(id);
  }
  return done;
}

function emptyRecord(day: string, province: ProvinceRecord): ForecastRecord {
  return {
    day,
    provinceId: province.osmId,
    provinceName: province.name,
    source: { provider: OPEN_METEO.provider, model: OPEN_METEO.model, fetchedAt: new Date().toISOString() },
    places: [],
  };
}

function mergeBatch(record: ForecastRecord, day: string, batch: Place[], pointForecasts: PointForecast[]): ForecastRecord {
  const ids = new Set(batch.map((place) => place.id));
  const fresh: ForecastPlace[] = batch.map((place, index) => ({
    ...place,
    elevation: pointForecasts[index].elevation,
    series: pointForecasts[index].seriesByDay.get(day)!,
  }));
  return { ...record, places: [...record.places.filter((place) => !ids.has(place.id)), ...fresh] };
}

function completeRecord(record: ForecastRecord, places: Place[]): ForecastRecord {
  const byId = new Map(record.places.map((place) => [place.id, place]));
  return {
    ...record,
    source: { ...record.source, fetchedAt: new Date().toISOString() },
    places: places.flatMap((place) => byId.get(place.id) ?? []),
  };
}

async function discardShadowedPartials(job: LoadJob): Promise<void> {
  const complete = await forecasts.savedProvinceIdsByDay();
  const shadowed = job.days.filter((day) => complete.get(day)?.includes(job.province.osmId));
  await partialForecasts.removeMany(shadowed.map((day) => [day, job.province.osmId]));
}
