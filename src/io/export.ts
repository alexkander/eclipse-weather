import { VARIABLE_UNITS } from '../config';
import { forecasts, places, provinces } from '../store/repository';
import type { ForecastPlace, Pin, Place } from '../types';
import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  type BackupDay,
  type BackupPin,
  type BackupSession,
  type BackupV2,
  type ExportedForecastPlace,
  type ExportedPlace,
} from './format';

export interface SessionExport {
  session: BackupSession;
  pins: Pin[];
}

function toExportedPlace(place: Place): ExportedPlace {
  return {
    osmNodeId: place.osmNodeId,
    name: place.name,
    lat: place.lat,
    lon: place.lon,
    kind: place.kind,
    population: place.population,
  };
}

function toExportedForecastPlace(place: ForecastPlace): ExportedForecastPlace {
  return { ...toExportedPlace(place), elevation: place.elevation, series: place.series };
}

function toBackupPin(pin: Pin): BackupPin {
  return {
    id: pin.id,
    kind: pin.kind ?? 'map',
    name: pin.name ?? null,
    line: pin.line,
    ...(pin.osmNodeId !== undefined ? { osmNodeId: pin.osmNodeId } : {}),
    lat: pin.lat,
    lon: pin.lon,
    createdAt: pin.createdAt,
  };
}

export async function buildSessionBackup({ session, pins }: SessionExport): Promise<BackupV2> {
  const { range } = session;
  const sessionProvinceIds = new Set([...(session.provinceId !== null ? [session.provinceId] : []), ...session.neighborIds]);
  const records = (await forecasts.inRange(range.from, range.to)).filter((record) =>
    sessionProvinceIds.has(record.provinceId),
  );
  const provinceIds = [...new Set(records.map((record) => record.provinceId))];
  const provinceRecords = new Map((await provinces.all()).map((record) => [record.osmId, record]));

  const days = new Map<string, BackupDay>();
  for (const record of records.sort((a, b) => a.day.localeCompare(b.day))) {
    const day = days.get(record.day) ?? { day: record.day, provinces: [] };
    day.provinces.push({
      osmRelationId: record.provinceId,
      source: record.source,
      places: record.places.map(toExportedForecastPlace),
    });
    days.set(record.day, day);
  }

  const exportedProvinces = await Promise.all(
    provinceIds.map(async (osmId) => {
      const stored = provinceRecords.get(osmId);
      const fallbackName = records.find((record) => record.provinceId === osmId)?.provinceName ?? String(osmId);
      const storedPlaces = await places.get(osmId);
      return {
        osmRelationId: osmId,
        name: stored?.name ?? fallbackName,
        outline: stored?.outline ?? null,
        places: storedPlaces ? storedPlaces.places.map(toExportedPlace) : null,
      };
    }),
  );

  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    range,
    units: VARIABLE_UNITS,
    provinces: exportedProvinces,
    days: [...days.values()],
    pins: pins.map(toBackupPin),
    session,
  };
}

export function slugify(text: string): string {
  const slug = text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'session';
}

export function sessionFileName(session: BackupSession): string {
  return `${slugify(session.name)}_${session.range.from}_${session.range.to}.json`;
}

export async function downloadSessionBackup(spec: SessionExport): Promise<{ backup: BackupV2; fileName: string }> {
  const backup = await buildSessionBackup(spec);
  const fileName = sessionFileName(spec.session);
  const blob = new Blob([JSON.stringify(backup)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { backup, fileName };
}
