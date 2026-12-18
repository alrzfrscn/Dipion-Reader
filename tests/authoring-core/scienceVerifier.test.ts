import { describe, expect, it } from 'vitest';
import { verifyClaim } from '../../src/authoring-core/ai-verifier';
import {
  verifyClaimExtended,
  verifyFormulaResult,
  verifyUnitsExpression,
} from '../../src/authoring-core/ai-verifier/scienceVerifier';

describe('scienceVerifier', () => {
  it('"5 m + 3 s" fails', () => {
    const r = verifyUnitsExpression('5 m + 3 s');
    expect(r.status).toBe('failed');
    expect(r.method).toBe('units:science-units-v1');
    expect(r.details.reason).toBe('dimensional_mismatch');
  });

  it('"5 m + 3 m" verifies', () => {
    const r = verifyUnitsExpression('5 m + 3 m');
    expect(r.status).toBe('verified');
    expect(r.method).toBe('units:science-units-v1');
    expect(r.details.value).toBe(8);
    expect(r.details.unit).toBe('m');
  });

  it('formula SUM verifies against expected', () => {
    const grid: Record<string, number> = { A1: 10, A2: 20, A3: 30 };
    const getCell = (ref: string) => grid[ref];

    const r = verifyFormulaResult('=SUM(A1:A3)', getCell, 60);
    expect(r.status).toBe('verified');
    expect(r.method).toBe('formula:engine-v1');
    expect(r.details.actual).toBe(60);
    expect(r.details.expected).toBe(60);
  });

  it('verifyFormulaResult fails on mismatch', () => {
    const grid: Record<string, number> = { A1: 10, A2: 20, A3: 30 };
    const getCell = (ref: string) => grid[ref];

    const r = verifyFormulaResult('=SUM(A1:A3)', getCell, 59);
    expect(r.status).toBe('failed');
    expect(r.details.reason).toBe('value_mismatch');
  });

  it('verifyClaimExtended delegates to existing verifyClaim for citation', () => {
    const base = verifyClaim({ kind: 'citation', claim: 'see ref', context: { nodeId: 'n1', page: 2 } });
    const extended = verifyClaimExtended({ kind: 'citation', claim: 'see ref', context: { nodeId: 'n1', page: 2 } });
    expect(extended.status).toBe(base.status);
    expect(extended.method).toBe(base.method);
  });

  it('verifyClaimExtended handles units via science-units', () => {
    const r = verifyClaimExtended({ kind: 'units', claim: '5 m + 3 m' });
    expect(r.status).toBe('verified');
    expect(r.details.value).toBe(8);
  });

  it('verifyClaimExtended handles formula via engine context', () => {
    const grid: Record<string, number> = { A1: 1, A2: 2, A3: 3 };
    const r = verifyClaimExtended({
      kind: 'formula',
      claim: '=SUM(A1:A3)',
      context: { getCell: (ref: string) => grid[ref], expected: 6 },
    });
    expect(r.status).toBe('verified');
    expect(r.details.actual).toBe(6);
  });
});
