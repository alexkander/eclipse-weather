import type { ColorVariable } from '../config';
import type { RenderedPlace } from '../map/map-view';
import { colorFor, legendBands } from '../map/colors';
import { element } from './dom';

const RANKING_LIMIT = 200;

function dot(color: string, extraClass = ''): HTMLElement {
  const marker = element('i', { className: `dot ${extraClass}`.trim() });
  marker.style.background = color;
  return marker;
}

export function renderLegend(target: HTMLElement, variable: ColorVariable): void {
  const rows = legendBands(variable).map(({ from, to, color }) =>
    element('div', { className: 'legend-row' }, [
      dot(color),
      to === null ? `≥ ${from} ${variable.unit}` : `${from} – ${to} ${variable.unit}`,
    ]),
  );
  target.replaceChildren(
    element('h2', { textContent: `${variable.label} (${variable.unit})` }),
    element('div', { className: 'muted small', textContent: 'Darker means worse for observing' }),
    ...rows,
    element('div', { className: 'legend-row' }, [
      dot('var(--no-data)', 'no-data'),
      'No data',
    ]),
  );
}

export function renderRanking(
  title: HTMLElement,
  target: HTMLElement,
  places: RenderedPlace[],
  variable: ColorVariable,
  hour: number,
  onSelect: (place: RenderedPlace) => void,
): void {
  const ranked = places
    .map((place) => ({ place, value: place.series[variable.key]?.[hour] ?? null }))
    .filter((entry): entry is { place: RenderedPlace; value: number } => entry.value !== null)
    .sort((a, b) => (variable.higherIsBetter ? b.value - a.value : a.value - b.value));
  title.textContent = places.length
    ? `Places · ${ranked.length} of ${places.length} with data · best first`
    : 'Places';
  target.replaceChildren(
    ...ranked.slice(0, RANKING_LIMIT).map(({ place, value }) => {
      const item = element('div', { className: 'ranking-item' }, [
        dot(colorFor(value, variable)),
        element('div', {}, [
          element('b', { textContent: place.name }),
          element('div', { className: 'sub', textContent: place.provinceName }),
        ]),
        element('span', { className: 'value', textContent: `${value} ${variable.unit}` }),
      ]);
      item.addEventListener('click', () => onSelect(place));
      return item;
    }),
  );
  if (ranked.length > RANKING_LIMIT) {
    target.append(element('div', { className: 'muted small', textContent: `Showing the best ${RANKING_LIMIT}` }));
  }
}
