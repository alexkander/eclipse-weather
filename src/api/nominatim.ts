import type { Geometry } from 'geojson';
import { NOMINATIM } from '../config';
import { CancelledError, describeError, fetchText, sleep, type ProgressReporter } from './http';

interface NominatimResult {
  osm_type: string;
  osm_id: number;
  geojson?: Geometry;
}

let lastRequestAt = 0;

async function throttled<T>(request: () => Promise<T>, cancel?: AbortSignal): Promise<T> {
  const waitMs = lastRequestAt + NOMINATIM.minIntervalMs - Date.now();
  if (waitMs > 0) await sleep(waitMs, cancel);
  try {
    return await request();
  } finally {
    lastRequestAt = Date.now();
  }
}

export async function fetchProvinceOutline(
  provinceId: number,
  report: ProgressReporter,
  cancel?: AbortSignal,
): Promise<Geometry | null> {
  const params = new URLSearchParams({
    osm_ids: `R${provinceId}`,
    format: 'json',
    polygon_geojson: '1',
    polygon_threshold: String(NOMINATIM.polygonThreshold),
  });
  report('province outline (Nominatim)…');
  try {
    const text = await throttled(() => fetchText(`${NOMINATIM.lookupUrl}?${params}`, {}, 60000, cancel), cancel);
    const results = JSON.parse(text) as NominatimResult[];
    const match = results.find((result) => result.osm_type === 'relation' && result.osm_id === provinceId);
    return match?.geojson ?? null;
  } catch (error) {
    if (error instanceof CancelledError) throw error;
    throw new Error(`Nominatim failed: ${describeError(error)}`);
  }
}
