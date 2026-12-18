import { describe, expect, it } from 'vitest';
import {
  add,
  dimToString,
  divide,
  formatSigFigs,
  isDimensionless,
  multiply,
  parseQuantity,
  quantity,
  sqrt,
  subtract,
  withUncertainty,
} from '../../src/authoring-core/science-units';

describe('science-units', () => {
  it('adds compatible quantities', () => {
    const r = add(quantity(5, 'm'), quantity(3, 'm'));
    expect(r.value).toBe(8);
    expect(r.unit).toBe('m');
  });

  it('rejects dimensional mismatch (m + s)', () => {
    expect(() => add(quantity(5, 'm'), quantity(3, 's'))).toThrow(/Dimensional mismatch/);
  });

  it('converts compatible units when adding (km + m)', () => {
    const r = add(quantity(1, 'km'), quantity(500, 'm'));
    expect(r.value).toBe(1.5);
    expect(r.unit).toBe('km');
  });

  it('multiplies units and dimensions', () => {
    const r = multiply(quantity(2, 'kg'), quantity(3, 'm/s^2'));
    expect(r.value).toBe(6);
    expect(dimToString(r.dimension)).toBe('L*M*T^-2');
  });

  it('formats significant figures', () => {
    expect(formatSigFigs(2.0 * 3.0, 2)).toBe('6.0');
  });

  it('subtracts compatible quantities', () => {
    const r = subtract(quantity(10, 'm'), quantity(3, 'm'));
    expect(r.value).toBe(7);
    expect(r.unit).toBe('m');
  });

  it('rejects dimensional mismatch on subtract (m - s)', () => {
    expect(() => subtract(quantity(5, 'm'), quantity(3, 's'))).toThrow(/Dimensional mismatch/);
  });

  it('converts compatible units when subtracting (km - m)', () => {
    const r = subtract(quantity(1, 'km'), quantity(200, 'm'));
    expect(r.value).toBe(0.8);
    expect(r.unit).toBe('km');
  });

  it('divides quantities and subtracts dimensions', () => {
    const r = divide(quantity(10, 'm'), quantity(2, 's'));
    expect(r.value).toBe(5);
    expect(dimToString(r.dimension)).toBe('L*T^-1');
    expect(r.unit).toBe('m/(s)');
  });

  it('sqrt halves exponents', () => {
    const r = sqrt(quantity(9, 'm*m'));
    expect(r.value).toBe(3);
    expect(dimToString(r.dimension)).toBe('L');
  });

  it('sqrt errors on odd exponents', () => {
    expect(() => sqrt(quantity(9, 'm'))).toThrow(/odd exponent/);
  });

  it('withUncertainty creates a quantity with uncertainty', () => {
    const q = withUncertainty(5, 'm', 0.1);
    expect(q.value).toBe(5);
    expect(q.unit).toBe('m');
    expect(q.uncertainty).toBe(0.1);
  });

  it('propagates absolute uncertainty for add when both present', () => {
    const r = add(withUncertainty(10, 'm', 0.3), withUncertainty(5, 'm', 0.4));
    expect(r.value).toBe(15);
    expect(r.uncertainty).toBeCloseTo(0.5, 10);
  });

  it('propagates absolute uncertainty for subtract when both present', () => {
    const r = subtract(withUncertainty(10, 'm', 0.3), withUncertainty(4, 'm', 0.4));
    expect(r.value).toBe(6);
    expect(r.uncertainty).toBeCloseTo(0.5, 10);
  });

  it('propagates uncertainty across compatible units for add', () => {
    const r = add(withUncertainty(1, 'km', 0.01), withUncertainty(100, 'm', 5));
    // 0.01 km + (5 m -> 0.005 km) = sqrt(0.01^2 + 0.005^2)
    expect(r.unit).toBe('km');
    expect(r.value).toBeCloseTo(1.1, 10);
    expect(r.uncertainty).toBeCloseTo(Math.sqrt(0.01 * 0.01 + 0.005 * 0.005), 10);
  });

  it('does not propagate uncertainty when only one side has it', () => {
    const r = add(withUncertainty(10, 'm', 0.3), quantity(5, 'm'));
    expect(r.uncertainty).toBeNull();
  });

  it('parses quantity from "number unit" string', () => {
    const q = parseQuantity('9.80665 m*s^-2');
    expect(q.value).toBe(9.80665);
    expect(dimToString(q.dimension)).toBe('L*T^-2');
  });

  it('parses dimensionless quantity', () => {
    const q = parseQuantity('42');
    expect(q.value).toBe(42);
    expect(isDimensionless(q)).toBe(true);
  });

  it('isDimensionless detects dimensionless quantities', () => {
    expect(isDimensionless(quantity(1, '1'))).toBe(true);
    expect(isDimensionless(quantity(1, 'm'))).toBe(false);
  });
});
