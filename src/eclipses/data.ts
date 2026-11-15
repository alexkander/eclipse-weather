export interface BesselianElements {
  t0Tdt: number;
  deltaTSeconds: number;
  x: number[];
  y: number[];
  dDeg: number[];
  l1: number[];
  l2: number[];
  muDeg: number[];
  tanF1: number;
  tanF2: number;
}

export type EclipseType = 'total' | 'annular';

export interface Eclipse {
  id: string;
  date: string;
  type: EclipseType;
  label: string;
  towardsSunKm: number;
  awayFromSunKm: number;
  elements: BesselianElements;
}

export const ECLIPSES: Eclipse[] = [
  {
    id: '2026-08-12',
    date: '2026-08-12',
    type: 'total',
    label: '2026-08-12 · total',
    towardsSunKm: 30,
    awayFromSunKm: 5,
    elements: {
      t0Tdt: 18,
      deltaTSeconds: 71.4,
      x: [0.475593, 0.5189288, -0.0000773, -0.0000088],
      y: [0.771161, -0.2301664, -0.0001245, 0.0000037],
      dDeg: [14.79667, -0.012065, -0.000003],
      l1: [0.537954, 0.000094, -0.0000121],
      l2: [-0.008142, 0.0000935, -0.0000121],
      muDeg: [88.74776, 15.003093],
      tanF1: 0.0046141,
      tanF2: 0.0045911,
    },
  },
  {
    id: '2027-08-02',
    date: '2027-08-02',
    type: 'total',
    label: '2027-08-02 · total',
    towardsSunKm: 4,
    awayFromSunKm: 5,
    elements: {
      t0Tdt: 10,
      deltaTSeconds: 71.7,
      x: [-0.019645, 0.5447105, -0.0000444, -0.0000091],
      y: [0.160063, -0.2111569, -0.0001217, 0.0000037],
      dDeg: [17.76247, -0.010181, -0.000004],
      l1: [0.530596, 0.0000138, -0.0000128],
      l2: [-0.015464, 0.0000137, -0.0000128],
      muDeg: [328.42249, 15.002093],
      tanF1: 0.0046064,
      tanF2: 0.0045834,
    },
  },
  {
    id: '2028-01-26',
    date: '2028-01-26',
    type: 'annular',
    label: '2028-01-26 · annular',
    towardsSunKm: 31,
    awayFromSunKm: 5,
    elements: {
      t0Tdt: 15,
      deltaTSeconds: 71.9,
      x: [-0.205226, 0.4742711, -0.0000377, -0.000007],
      y: [0.340278, 0.1738579, 0.0000968, -0.000002],
      dDeg: [-18.72825, 0.010073, 0.000005],
      l1: [0.574116, 0.000042, -0.0000099],
      l2: [0.027839, 0.0000418, -0.0000099],
      muDeg: [41.8912, 14.998972],
      tanF1: 0.0047501,
      tanF2: 0.0047264,
    },
  },
];

export function eclipseById(id: string | null | undefined): Eclipse | undefined {
  return ECLIPSES.find((eclipse) => eclipse.id === id);
}
