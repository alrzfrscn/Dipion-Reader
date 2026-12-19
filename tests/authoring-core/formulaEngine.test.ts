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

  it('evaluates ROUND and ABS', () => {
    expect(evaluateFormula('=ROUND(3.456, 2)', getCell)).toEqual({ value: 3.46 });
    expect(evaluateFormula('=ROUND(3.5, 0)', getCell)).toEqual({ value: 4 });
    expect(evaluateFormula('=ROUND(-2.5, 0)', getCell)).toEqual({ value: -3 });
    expect(evaluateFormula('=ABS(-10)', getCell)).toEqual({ value: 10 });
    expect(evaluateFormula('=ABS(A2-A3)', getCell)).toEqual({ value: 10 });
  });

  it('evaluates COUNT and COUNTA with range/raw emptiness semantics', () => {
    const sparse: Record<string, number | string | boolean | null | undefined> = {
      A1: 1,
      A2: '',
      A3: 0,
      A4: 'hello',
      A5: null,
      B1: 5,
    };
    const getSparse = (ref: string) => sparse[ref];
    // COUNT counts numeric values only (numbers). Empty/null/strings ignored.
    expect(evaluateFormula('=COUNT(A1:A5)', getSparse)).toEqual({ value: 2 });
    // COUNTA counts non-empty values (0 and strings count).
    expect(evaluateFormula('=COUNTA(A1:A5)', getSparse)).toEqual({ value: 3 });
    expect(evaluateFormula('=COUNT(A1,B1,Z9)', getSparse)).toEqual({ value: 2 });
    expect(evaluateFormula('=COUNTA(A1,B1,Z9)', getSparse)).toEqual({ value: 2 });
  });

  it('evaluates MIN and MAX', () => {
    expect(evaluateFormula('=MIN(A1:A3)', getCell)).toEqual({ value: 10 });
    expect(evaluateFormula('=MAX(A1:A3)', getCell)).toEqual({ value: 30 });
  });

  it('evaluates LEN, TRIM, CONCAT/CONCATENATE', () => {
    const g: Record<string, string | number> = { A1: '  hello   world  ', B1: 'foo', B2: 'bar' };
    const get = (ref: string) => g[ref];
    expect(evaluateFormula('=LEN(B1)', get)).toEqual({ value: 3 });
    expect(evaluateFormula('=TRIM(A1)', get)).toEqual({ value: 'hello world' });
    expect(evaluateFormula('=CONCAT(B1," ",B2)', get)).toEqual({ value: 'foo bar' });
    expect(evaluateFormula('=CONCATENATE(B1,B2)', get)).toEqual({ value: 'foobar' });
  });

  it('evaluates SUMIF with numeric and comparison criteria', () => {
    const g: Record<string, number | string> = { A1: 10, A2: 20, A3: 30, B1: 'apples', B2: 'pears', B3: 'apples' };
    const get = (ref: string) => g[ref];
    expect(evaluateFormula('=SUMIF(A1:A3,">15")', get)).toEqual({ value: 50 });
    expect(evaluateFormula('=SUMIF(B1:B3,"apples",A1:A3)', get)).toEqual({ value: 40 });
  });

  it('evaluates LEFT, RIGHT, MID', () => {
    const g: Record<string, string> = { A1: 'hello' };
    const get = (ref: string) => g[ref];
    expect(evaluateFormula('=LEFT(A1,2)', get)).toEqual({ value: 'he' });
    expect(evaluateFormula('=RIGHT(A1,3)', get)).toEqual({ value: 'llo' });
    expect(evaluateFormula('=MID(A1,2,3)', get)).toEqual({ value: 'ell' });
  });

  it('evaluates IFERROR', () => {
    const g: Record<string, number> = { A1: 10, B1: 0 };
    const get = (ref: string) => g[ref];
    expect(evaluateFormula('=IFERROR(A1/B1, 0)', get)).toEqual({ value: 0 });
    expect(evaluateFormula('=IFERROR(A1+5, 0)', get)).toEqual({ value: 15 });
  });

  it('handles string literals, escaped quotes and unterminated strings', () => {
    expect(evaluateFormula('="a""b"', getCell)).toEqual({ value: 'a"b' });
    expect(evaluateFormula('=LEFT("hello", 2)', getCell)).toEqual({ value: 'he' });
    expect(evaluateFormula('=RIGHT("hello", 2)', getCell)).toEqual({ value: 'lo' });
    expect(evaluateFormula('="unterminated', getCell)).toEqual({ value: '#ERROR!', error: '#ERROR!' });
  });

  it('recovers IFERROR when the failing argument is a nested expression', () => {
    expect(evaluateFormula('=IFERROR((1/0)+2, 9)', getCell)).toEqual({ value: 9 });
    expect(evaluateFormula('=IFERROR(IF(A1, 1/0), 9)', getCell)).toEqual({ value: 9 });
    expect(evaluateFormula('=IFERROR(1/0, 2)+3', getCell)).toEqual({ value: 5 });
  });

  it('evaluates PRODUCT, AND, OR, NOT, LOWER, UPPER', () => {
    const g: Record<string, number | string> = { A1: 2, A2: 3, A3: 4, B1: 'Hello' };
    const get = (ref: string) => g[ref];
    expect(evaluateFormula('=PRODUCT(A1:A3)', get)).toEqual({ value: 24 });
    expect(evaluateFormula('=AND(A1>0,A2>0)', get)).toEqual({ value: true });
    expect(evaluateFormula('=OR(A1>10,A2>0)', get)).toEqual({ value: true });
    expect(evaluateFormula('=NOT(A1>10)', get)).toEqual({ value: true });
    expect(evaluateFormula('=LOWER(B1)', get)).toEqual({ value: 'hello' });
    expect(evaluateFormula('=UPPER(B1)', get)).toEqual({ value: 'HELLO' });
  });
});
