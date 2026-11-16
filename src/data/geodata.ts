import type { Geometry } from 'geojson';
import { fetchText, throwIfCancelled, type ProgressReporter } from '../api/http';
import { GEODATA, type PlaceKind } from '../config';
import { places, provinces } from '../store/repository';
import { placeIdFor, type Place, type ProvinceRecord } from '../types';

export interface GeodataMeta {
  source: string;
  osmTimestamp: string;
  generatedAt: string;
}

interface IndexProvince {
  id: number;
  name: string;
}

interface GeodataIndex {
  meta: GeodataMeta;
  provinces: IndexProvince[];
}

interface ProvinceFile {
  id: number;
  name: string;
  outline: Geometry | null;
  places: { osmNodeId: number; name: string; lat: number; lon: number; kind: PlaceKind; population: number | null }[];
}

let servedTimestamp: string | null = null;

const geodataUrl = (path: string) => new URL(path, document.baseURI).href;

async function fetchJson<T>(path: string, cancel?: AbortSignal): Promise<T> {
  return JSON.parse(await fetchText(geodataUrl(path), { cache: 'no-cache' }, GEODATA.timeoutMs, cancel)) as T;
}

export async function syncProvinceIndex(): Promise<GeodataMeta> {
  const index = await fetchJson<GeodataIndex>(GEODATA.indexPath);
  if (!index.provinces?.length) throw new Error('the geodata index lists no provinces');
  servedTimestamp = index.meta.osmTimestamp;
  await provinces.mergeSummaries(
    index.provinces.map((province) => ({ osmId: province.id, name: province.name })),
  );
  return index.meta;
}

function isCurrent(record: ProvinceRecord | undefined, stored: { osmTimestamp?: string } | undefined): boolean {
  if (!record || record.outline === undefined || !stored) return false;
  if (servedTimestamp === null) return true;
  return record.geodataTimestamp === servedTimestamp && stored.osmTimestamp === servedTimestamp;
}

export async function ensureProvinceGeodata(
  province: ProvinceRecord,
  report?: ProgressReporter,
  cancel?: AbortSignal,
): Promise<Place[]> {
  const [record, stored] = await Promise.all([provinces.get(province.osmId), places.get(province.osmId)]);
  if (isCurrent(record, stored)) return stored!.places;
  report?.('places and outline…');
  let file: ProvinceFile;
  try {
    file = await fetchJson<ProvinceFile>(`${GEODATA.provincesPath}/${province.osmId}.json`, cancel);
  } catch (error) {
    if (stored?.places.length && !cancel?.aborted) return stored.places;
    throw error;
  }
  throwIfCancelled(cancel);
  const fetched: Place[] = file.places.map((place) => ({
    id: placeIdFor(place.osmNodeId, place.lat, place.lon),
    osmNodeId: place.osmNodeId,
    name: place.name,
    lat: place.lat,
    lon: place.lon,
    kind: place.kind,
    population: place.population,
  }));
  if (fetched.length === 0) throw new Error('the geodata file lists no places for this province');
  const timestamp = servedTimestamp ?? undefined;
  await places.save({ provinceId: province.osmId, fetchedAt: new Date().toISOString(), osmTimestamp: timestamp, places: fetched });
  await provinces.update(province.osmId, record?.name ?? province.name, { outline: file.outline, geodataTimestamp: timestamp });
  return fetched;
}

export interface ProvinceOverview {
  id: number;
  name: string;
  outline: Geometry;
}

export async function fetchProvinceOverview(): Promise<ProvinceOverview[]> {
  const overview = await fetchJson<{ provinces: ProvinceOverview[] }>(GEODATA.overviewPath);
  return overview.provinces ?? [];
}
