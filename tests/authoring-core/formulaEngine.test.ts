import { describe, expect, it } from 'vitest';
import { evaluateFormula } from '../../src/authoring-core/formula/engine';

describe('formula engine', () => {
  const grid: Record<string, number | string | undefined> = {
    A1: 10,
    A2: 20,
    A3: 30,
    B1: 5,
    B2: 0,
  };
  const getCell = (ref: string) => grid[ref];

  it('evaluates SUM over a range', () => {
    expect(evaluateFormula('=SUM(A1:A3)', getCell)).toEqual({ value: 60 });
  });

  it('respects arithmetic precedence and parentheses', () => {
    expect(evaluateFormula('=1+2*3', getCell)).toEqual({ value: 7 });
    expect(evaluateFormula('=(1+2)*3', getCell)).toEqual({ value: 9 });
    expect(evaluateFormula('=A1+B1*2', getCell)).toEqual({ value: 20 });
  });

  it('evaluates IF', () => {
    expect(evaluateFormula('=IF(B2, 1, 2)', getCell)).toEqual({ value: 2 });
    expect(evaluateFormula('=IF(B1, 1, 2)', getCell)).toEqual({ value: 1 });
    expect(evaluateFormula('=IF(A1>A2, A1, A2)', getCell)).toEqual({ value: 20 });
  });

  it('returns 0 for unknown cell references', () => {
    expect(evaluateFormula('=Z9+5', getCell)).toEqual({ value: 5 });
    expect(evaluateFormula('=SUM(A1,Z9)', getCell)).toEqual({ value: 10 });
  });

  it('returns #DIV/0! on division by zero', () => {
    expect(evaluateFormula('=A1/0', getCell)).toEqual({ value: '#DIV/0!', error: '#DIV/0!' });
    expect(evaluateFormula('=A1/B2', getCell)).toEqual({ value: '#DIV/0!', error: '#DIV/0!' });
  });
});
