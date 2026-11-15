import { COLOR_VARIABLES, EXTRA_VARIABLES, PLACE_KINDS, type ColorVariable, type VariableKey } from '../config';
import type { ForecastPlace } from '../types';

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

export function formatValue(place: ForecastPlace, key: VariableKey, hour: number, unit: string): string {
  const value = place.series[key]?.[hour];
  return value === null || value === undefined ? '—' : `${value} ${unit}`;
}

export function compassPoint(degrees: number): string {
  const points = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return points[Math.round((((degrees % 360) + 360) % 360) / 45) % 8];
}

export function windText(place: ForecastPlace, hour: number): string {
  const speed = place.series.wind_speed_10m?.[hour];
  const direction = place.series.wind_direction_10m?.[hour];
  if (speed === null || speed === undefined) return '—';
  if (direction === null || direction === undefined) return `${speed} km/h`;
  return `${speed} km/h from ${compassPoint(direction)} (${direction}°)`;
}

export function placeTooltipHtml(
  place: ForecastPlace & { provinceName: string },
  variable: ColorVariable,
  hour: number,
): string {
  return `<b>${escapeHtml(place.name)}</b> · ${escapeHtml(variable.label)}: <b>${formatValue(place, variable.key, hour, variable.unit)}</b>
    <br><span class="muted">${formatValue(place, 'temperature_2m', hour, '°C')} · wind ${windText(place, hour)}</span>`;
}

export function placePopupHtml(place: ForecastPlace & { provinceName: string }, hour: number): string {
  const rows = [...COLOR_VARIABLES, ...EXTRA_VARIABLES.filter((variable) => variable.key === 'temperature_2m')]
    .map(
      (variable) =>
        `<tr><td>${escapeHtml(variable.label)}</td><td><b>${formatValue(place, variable.key, hour, variable.unit)}</b></td></tr>`,
    )
    .join('');
  const meta = [PLACE_KINDS[place.kind].label, place.provinceName, place.elevation !== null ? `${place.elevation} m` : null]
    .filter(Boolean)
    .map((part) => escapeHtml(String(part)))
    .join(' · ');
  return `<b>${escapeHtml(place.name)}</b><br><span class="muted">${meta}</span>
    <table>${rows}<tr><td>Wind</td><td><b>${windText(place, hour)}</b></td></tr></table>
    <small>${place.lat.toFixed(4)}, ${place.lon.toFixed(4)} ·
    <a href="https://www.openstreetmap.org/?mlat=${place.lat}&mlon=${place.lon}#map=13/${place.lat}/${place.lon}" target="_blank" rel="noopener noreferrer">OpenStreetMap</a></small>`;
}
