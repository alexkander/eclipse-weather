import type { Geometry } from 'geojson';
import { NOMINATIM } from '../config';
import { describeError, fetchText, sleep, type ProgressReporter } from './http';

interface NominatimResult {
  osm_type: string;
  osm_id: number;
  geojson?: Geometry;
}

let lastRequestAt = 0;

async function throttled<T>(request: () => Promise<T>): Promise<T> {
  const waitMs = lastRequestAt + NOMINATIM.minIntervalMs - Date.now();
  if (waitMs > 0) await sleep(waitMs);
  try {
    return await request();
  } finally {
    lastRequestAt = Date.now();
  }
}

export async function fetchProvinceOutline(
  provinceId: number,
  report: ProgressReporter,
): Promise<Geometry | null> {
  const params = new URLSearchParams({
    osm_ids: `R${provinceId}`,
    format: 'json',
    polygon_geojson: '1',
    polygon_threshold: String(NOMINATIM.polygonThreshold),
  });
  report('Nominatim: fetching province outline…');
  try {
    const text = await throttled(() => fetchText(`${NOMINATIM.lookupUrl}?${params}`, {}, 60000));
    const results = JSON.parse(text) as NominatimResult[];
    const match = results.find((result) => result.osm_type === 'relation' && result.osm_id === provinceId);
    return match?.geojson ?? null;
  } catch (error) {
    throw new Error(`Nominatim failed: ${describeError(error)}`);
  }
}
