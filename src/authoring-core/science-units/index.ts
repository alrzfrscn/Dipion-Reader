export type DimensionVector = {
  L: number; // length
  M: number; // mass
  T: number; // time
  I: number; // electric current
  Th: number; // temperature
  N: number; // amount
  J: number; // luminous intensity
};

export type Quantity = {
  value: number;
  unit: string;
  dimension: DimensionVector;
  uncertainty?: number | null;
  sigFigs?: number | null;
};

export type UnitDef = { factor: number; dimension: DimensionVector; offset?: number };

const ZERO: DimensionVector = { L: 0, M: 0, T: 0, I: 0, Th: 0, N: 0, J: 0 };
const d = (partial: Partial<DimensionVector>): DimensionVector => ({ ...ZERO, ...partial });

export const UNITS: Record<string, UnitDef> = {
  '1': { factor: 1, dimension: d({}) },
  m: { factor: 1, dimension: d({ L: 1 }) },
  kg: { factor: 1, dimension: d({ M: 1 }) },
  s: { factor: 1, dimension: d({ T: 1 }) },
  A: { factor: 1, dimension: d({ I: 1 }) },
  K: { factor: 1, dimension: d({ Th: 1 }) },
  mol: { factor: 1, dimension: d({ N: 1 }) },
  cd: { factor: 1, dimension: d({ J: 1 }) },
  Hz: { factor: 1, dimension: d({ T: -1 }) },
  N: { factor: 1, dimension: d({ M: 1, L: 1, T: -2 }) },
  Pa: { factor: 1, dimension: d({ M: 1, L: -1, T: -2 }) },
  J: { factor: 1, dimension: d({ M: 1, L: 2, T: -2 }) },
  W: { factor: 1, dimension: d({ M: 1, L: 2, T: -3 }) },
  C: { factor: 1, dimension: d({ T: 1, I: 1 }) },
  V: { factor: 1, dimension: d({ M: 1, L: 2, T: -3, I: -1 }) },
  ohm: { factor: 1, dimension: d({ M: 1, L: 2, T: -3, I: -2 }) },
  cm: { factor: 0.01, dimension: d({ L: 1 }) },
  mm: { factor: 0.001, dimension: d({ L: 1 }) },
  km: { factor: 1000, dimension: d({ L: 1 }) },
  g: { factor: 0.001, dimension: d({ M: 1 }) },
  ms: { factor: 0.001, dimension: d({ T: 1 }) },
  min: { factor: 60, dimension: d({ T: 1 }) },
  h: { factor: 3600, dimension: d({ T: 1 }) },
};

export function sameDimension(a: DimensionVector, b: DimensionVector): boolean {
  return (Object.keys(ZERO) as (keyof DimensionVector)[]).every((k) => a[k] === b[k]);
}

export function dimToString(dim: DimensionVector): string {
  const parts = (Object.entries(dim) as [keyof DimensionVector, number][])
    .filter(([, v]) => v !== 0)
    .map(([k, v]) => (v === 1 ? k : `${k}^${v}`));
  return parts.length ? parts.join('*') : '1';
}

export function parseUnit(unit: string): UnitDef {
  const trimmed = unit.trim();
  if (UNITS[trimmed]) return UNITS[trimmed];
  // support simple m/s^2, kg*m/s^2, m*s^-2
  const tokens = trimmed.replace(/\*/g, '·').replace(/\//g, '·/').split('·').filter(Boolean);
  let factor = 1;
  const dimension = { ...ZERO };
  let invertNext = false;
  for (const raw of tokens) {
    let tok = raw;
    let invert = invertNext;
    invertNext = false;
    if (tok.startsWith('/')) { invert = !invert; tok = tok.slice(1); }
    if (tok === '') continue;
    const m = tok.match(/^([A-Za-z]+)(?:\^(-?\d+))?$/);
    if (!m) throw new Error(`Unknown unit token: ${tok}`);
    const base = m[1];
    const exp = (m[2] ? parseInt(m[2], 10) : 1) * (invert ? -1 : 1);
    const def = UNITS[base];
    if (!def) throw new Error(`Unknown unit: ${base}`);
    factor *= Math.pow(def.factor, exp);
    (Object.keys(ZERO) as (keyof DimensionVector)[]).forEach((k) => { dimension[k] += def.dimension[k] * exp; });
  }
  return { factor, dimension };
}

export function quantity(value: number, unit: string, opts?: { uncertainty?: number | null; sigFigs?: number | null }): Quantity {
  const u = parseUnit(unit);
  return { value, unit, dimension: u.dimension, uncertainty: opts?.uncertainty ?? null, sigFigs: opts?.sigFigs ?? null };
}

export function toBase(q: Quantity): number {
  return q.value * parseUnit(q.unit).factor;
}

function uncertaintyInUnit(q: Quantity, targetUnit: string): number | null {
  if (q.uncertainty == null) return null;
  const qFactor = parseUnit(q.unit).factor;
  const targetFactor = parseUnit(targetUnit).factor;
  return (q.uncertainty * qFactor) / targetFactor;
}

function propagatedAbsoluteUncertainty(a: Quantity, b: Quantity, targetUnit: string): number | null {
  const ua = uncertaintyInUnit(a, targetUnit);
  const ub = uncertaintyInUnit(b, targetUnit);
  if (ua == null || ub == null) return null;
  return Math.sqrt(ua * ua + ub * ub);
}

export function add(a: Quantity, b: Quantity): Quantity {
  if (!sameDimension(a.dimension, b.dimension)) {
    throw new Error(`Dimensional mismatch: cannot add ${dimToString(a.dimension)} (${a.unit}) to ${dimToString(b.dimension)} (${b.unit})`);
  }
  const aBase = toBase(a);
  const bBase = toBase(b);
  const aFactor = parseUnit(a.unit).factor;
  return {
    value: (aBase + bBase) / aFactor,
    unit: a.unit,
    dimension: a.dimension,
    uncertainty: propagatedAbsoluteUncertainty(a, b, a.unit),
    sigFigs: null,
  };
}

export function subtract(a: Quantity, b: Quantity): Quantity {
  if (!sameDimension(a.dimension, b.dimension)) {
    throw new Error(`Dimensional mismatch: cannot subtract ${dimToString(b.dimension)} (${b.unit}) from ${dimToString(a.dimension)} (${a.unit})`);
  }
  const aBase = toBase(a);
  const bBase = toBase(b);
  const aFactor = parseUnit(a.unit).factor;
  return {
    value: (aBase - bBase) / aFactor,
    unit: a.unit,
    dimension: a.dimension,
    uncertainty: propagatedAbsoluteUncertainty(a, b, a.unit),
    sigFigs: null,
  };
}

export function multiply(a: Quantity, b: Quantity): Quantity {
  const dimension = { ...ZERO };
  (Object.keys(ZERO) as (keyof DimensionVector)[]).forEach((k) => { dimension[k] = a.dimension[k] + b.dimension[k]; });
  return { value: a.value * b.value, unit: `${a.unit}*${b.unit}`, dimension, uncertainty: null, sigFigs: null };
}

export function divide(a: Quantity, b: Quantity): Quantity {
  const dimension = { ...ZERO };
  (Object.keys(ZERO) as (keyof DimensionVector)[]).forEach((k) => { dimension[k] = a.dimension[k] - b.dimension[k]; });
  return { value: a.value / b.value, unit: `${a.unit}/(${b.unit})`, dimension, uncertainty: null, sigFigs: null };
}

export function sqrt(q: Quantity): Quantity {
  const dimension = { ...ZERO };
  (Object.keys(ZERO) as (keyof DimensionVector)[]).forEach((k) => {
    if (q.dimension[k] % 2 !== 0) {
      throw new Error(`Cannot sqrt quantity with odd exponent for ${k}: ${q.dimension[k]}`);
    }
    dimension[k] = q.dimension[k] / 2;
  });
  return {
    value: Math.sqrt(q.value),
    unit: `sqrt(${q.unit})`,
    dimension,
    uncertainty: null,
    sigFigs: null,
  };
}

export function withUncertainty(value: number, unit: string, uncertainty: number): Quantity {
  return quantity(value, unit, { uncertainty });
}

export function parseQuantity(input: string): Quantity {
  const trimmed = input.trim();
  const m = trimmed.match(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)\s*(.*)$/);
  if (!m) throw new Error(`Invalid quantity: ${input}`);
  const value = Number(m[1]);
  const unit = (m[2] || '1').trim() || '1';
  return quantity(value, unit);
}

export function isDimensionless(q: Quantity): boolean {
  return sameDimension(q.dimension, ZERO);
}

export function formatSigFigs(value: number, sigFigs: number): string {
  if (sigFigs < 1) throw new Error('sigFigs must be >= 1');
  return Number(value).toPrecision(sigFigs);
}
