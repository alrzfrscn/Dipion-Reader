import { describe, expect, it } from 'vitest';
import { add, dimToString, formatSigFigs, multiply, quantity } from '../../src/authoring-core/science-units';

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
});
