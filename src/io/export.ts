import { VARIABLE_UNITS } from '../config';
import { forecasts, provinces } from '../store/repository';
import { EXPORT_FORMAT, EXPORT_VERSION, type DayExport } from './format';

export async function buildDayExport(day: string): Promise<DayExport> {
  const records = await forecasts.forDay(day);
  if (records.length === 0) throw new Error(`Nothing saved for ${day}`);
  const provinceRecords = new Map((await provinces.all()).map((record) => [record.osmId, record]));
  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    day,
    exportedAt: new Date().toISOString(),
    units: VARIABLE_UNITS,
    provinces: records.map((record) => ({
      osmRelationId: record.provinceId,
      name: record.provinceName,
      outline: provinceRecords.get(record.provinceId)?.outline ?? null,
      source: record.source,
      places: record.places.map((place) => ({
        osmNodeId: place.osmNodeId,
        name: place.name,
        lat: place.lat,
        lon: place.lon,
        kind: place.kind,
        population: place.population,
        elevation: place.elevation,
        series: place.series,
      })),
    })),
  };
}

export async function downloadDayExport(day: string): Promise<void> {
  const data = await buildDayExport(day);
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `eclipse-weather-${day}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
