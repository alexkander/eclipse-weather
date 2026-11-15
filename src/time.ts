import { OPEN_METEO } from './config';

export const DAY_MS = 86400000;
export const HOUR_MS = 3600000;

export function isoDay(utcMs: number): string {
  return new Date(utcMs).toISOString().slice(0, 10);
}

export function todayUtc(): string {
  return isoDay(Date.now());
}

export function dayStartMs(day: string): number {
  return Date.parse(`${day}T00:00:00Z`);
}

export function addDays(day: string, days: number): string {
  return isoDay(dayStartMs(day) + days * DAY_MS);
}

export function isIsoDay(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(dayStartMs(value));
}

export interface DayWindow {
  first: string;
  last: string;
}

export function openMeteoWindow(today = todayUtc()): DayWindow {
  return { first: addDays(today, -OPEN_METEO.maxPastDays), last: addDays(today, OPEN_METEO.maxForecastDays - 1) };
}

export function isInWindow(day: string, window: DayWindow): boolean {
  return day >= window.first && day <= window.last;
}

export function daysBetween(first: string, last: string): string[] {
  const days: string[] = [];
  for (let day = first; day <= last; day = addDays(day, 1)) days.push(day);
  return days;
}

export function formatUtcTime(utcMs: number, withSeconds = true): string {
  return new Date(utcMs).toISOString().slice(11, withSeconds ? 19 : 16) + ' UTC';
}

export function formatHour(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00 UTC`;
}

export function weekdayUtc(day: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short' }).format(dayStartMs(day));
}
