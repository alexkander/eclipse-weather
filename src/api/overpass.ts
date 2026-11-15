import { FETCHED_PLACE_KINDS, OVERPASS, type PlaceKind } from '../config';
import { placeIdFor, type Place } from '../types';
import { CancelledError, describeError, fetchText, type ProgressReporter } from './http';

export class OverpassUnavailableError extends Error {
  constructor(readonly failures: string[]) {
    super(`All Overpass servers failed. ${failures.join(' · ')}`);
    this.name = 'OverpassUnavailableError';
  }
}

interface OverpassElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  tags?: Record<string, string>;
}

interface OverpassResponse {
  elements: OverpassElement[];
  remark?: string;
}

export interface ProvinceSummary {
  osmId: number;
  name: string;
}

const serverTimeoutS = (clientTimeoutMs: number) => Math.max(10, Math.floor(clientTimeoutMs / 1000) - 5);

async function runQuery(
  purpose: string,
  buildQuery: (serverTimeout: number) => string,
  clientTimeoutMs: number,
  report: ProgressReporter,
  cancel?: AbortSignal,
): Promise<OverpassResponse> {
  const failures: string[] = [];
  const query = buildQuery(serverTimeoutS(clientTimeoutMs));
  const total = OVERPASS.mirrors.length;
  for (const [index, mirror] of OVERPASS.mirrors.entries()) {
    const host = new URL(mirror).host;
    report(`${purpose} from Overpass (mirror ${index + 1}/${total}: ${host}, up to ${Math.round(clientTimeoutMs / 1000)} s)…`);
    try {
      const text = await fetchText(
        mirror,
        { method: 'POST', body: new URLSearchParams({ data: query }) },
        clientTimeoutMs,
        cancel,
      );
      const response = JSON.parse(text) as OverpassResponse;
      if (response.remark && /error/i.test(response.remark)) throw new Error(response.remark);
      if (!Array.isArray(response.elements)) throw new Error('response without elements');
      return response;
    } catch (error) {
      if (error instanceof CancelledError) throw error;
      failures.push(`${host}: ${describeError(error)}`);
    }
  }
  throw new OverpassUnavailableError(failures);
}

const spainArea = () => OVERPASS.areaIdOffset + OVERPASS.spainRelationId;

const isSpanishProvince = (tags: Record<string, string>) => {
  const iso = tags['ISO3166-2'];
  return !iso || iso.startsWith('ES-');
};

export async function fetchProvinceList(report: ProgressReporter): Promise<ProvinceSummary[]> {
  const query = (timeout: number) => `[out:json][timeout:${timeout}];
area(${spainArea()})->.spain;
rel(area.spain)["boundary"="administrative"]["admin_level"="${OVERPASS.provinceAdminLevel}"];
out tags;`;
  const response = await runQuery('Province list', query, OVERPASS.smallQueryTimeoutMs, report);
  return response.elements
    .filter((element) => element.type === 'relation' && element.tags?.name && isSpanishProvince(element.tags))
    .map((element) => ({ osmId: element.id, name: element.tags!.name }))
    .sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

export async function fetchNeighborIds(provinceId: number, report: ProgressReporter): Promise<number[]> {
  const query = (timeout: number) => `[out:json][timeout:${timeout}];
rel(${provinceId});
way(r)->.border;
rel(bw.border)["boundary"="administrative"]["admin_level"="${OVERPASS.provinceAdminLevel}"];
out tags;`;
  const response = await runQuery('Neighbours', query, OVERPASS.smallQueryTimeoutMs, report);
  return response.elements
    .filter((element) => element.type === 'relation' && element.id !== provinceId)
    .map((element) => element.id);
}

export async function fetchPlaces(
  provinceId: number,
  report: ProgressReporter,
  cancel?: AbortSignal,
): Promise<Place[]> {
  const kinds = FETCHED_PLACE_KINDS.join('|');
  const query = (timeout: number) => `[out:json][timeout:${timeout}];
area(${OVERPASS.areaIdOffset + provinceId})->.province;
node["place"~"^(${kinds})$"](area.province);
out;`;
  const response = await runQuery('places', query, OVERPASS.placesQueryTimeoutMs, report, cancel);
  return response.elements
    .filter((element) => element.type === 'node' && element.tags?.name && element.lat !== undefined)
    .map((element) => {
      const tags = element.tags!;
      const lat = round5(element.lat!);
      const lon = round5(element.lon!);
      const population = Number.parseInt(tags.population ?? '', 10);
      return {
        id: placeIdFor(element.id, lat, lon),
        osmNodeId: element.id,
        name: tags.name,
        lat,
        lon,
        kind: tags.place as PlaceKind,
        population: Number.isFinite(population) ? population : null,
      };
    });
}

const round5 = (value: number) => Math.round(value * 1e5) / 1e5;
