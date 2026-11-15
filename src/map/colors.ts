import type { ColorVariable } from '../config';

export function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

export function rampStep(value: number, variable: ColorVariable): number {
  const reached = variable.breaks.filter((limit) => value >= limit).length;
  return variable.higherIsBetter ? variable.breaks.length - reached : reached;
}

export function colorFor(value: number | null | undefined, variable: ColorVariable): string {
  if (value === null || value === undefined) return cssVar('--no-data');
  return cssVar(`--ramp-${rampStep(value, variable) + 1}`);
}

export interface LegendBand {
  from: number;
  to: number | null;
  color: string;
}

export function legendBands(variable: ColorVariable): LegendBand[] {
  const { breaks } = variable;
  return Array.from({ length: breaks.length + 1 }, (_, index) => {
    const step = variable.higherIsBetter ? breaks.length - index : index;
    return {
      from: index === 0 ? 0 : breaks[index - 1],
      to: index === breaks.length ? null : breaks[index],
      color: cssVar(`--ramp-${step + 1}`),
    };
  });
}
