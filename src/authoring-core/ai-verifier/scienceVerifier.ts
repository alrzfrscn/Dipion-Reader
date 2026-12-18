import { evaluateFormula } from '../formula/engine';
import type { CellGetter } from '../formula/engine';
import { add, divide, multiply, parseQuantity, subtract } from '../science-units';
import type { Quantity } from '../science-units';
import { verifyClaim } from './index';
import type { VerificationInput, VerificationResult } from './index';

export type { VerificationResult } from './index';

function nowIso(): string {
  return new Date().toISOString();
}

type BinaryOp = '+' | '-' | '*' | '/';

function splitBinary(expr: string): { left: string; op: BinaryOp; right: string } | null {
  // Lowest precedence first (+, -), then (*, /). Right-to-left for left-assoc.
  const passes: readonly (readonly BinaryOp[])[] = [
    ['+', '-'],
    ['*', '/'],
  ];
  for (const ops of passes) {
    for (let i = expr.length - 2; i >= 1; i--) {
      const ch = expr[i];
      if ((ops as readonly string[]).includes(ch) && expr[i - 1] === ' ' && expr[i + 1] === ' ') {
        const left = expr.slice(0, i - 1).trim();
        const right = expr.slice(i + 2).trim();
        if (!left || !right) continue;
        // Avoid treating a leading unary sign as binary.
        if ((ch === '-' || ch === '+') && /^[+-]$/.test(left)) continue;
        return { left, op: ch as BinaryOp, right };
      }
    }
  }
  return null;
}

function evalUnitsExpr(expr: string): Quantity {
  const trimmed = expr.trim();
  // Try whole-expression quantity first (handles "5 m", "9.80665 m/s^2", "42").
  try {
    return parseQuantity(trimmed);
  } catch {
    // fall through to binary parse
  }

  const split = splitBinary(trimmed);
  if (!split) {
    // Last attempt: maybe it's a bare number or a quantity parseQuantity can handle
    return parseQuantity(trimmed);
  }

  const left = evalUnitsExpr(split.left);
  const right = evalUnitsExpr(split.right);
  switch (split.op) {
    case '+':
      return add(left, right);
    case '-':
      return subtract(left, right);
    case '*':
      return multiply(left, right);
    case '/':
      return divide(left, right);
  }
}

export function verifyUnitsExpression(expr: string): VerificationResult {
  const verifiedAt = nowIso();
  try {
    const result = evalUnitsExpr(expr);
    return {
      status: 'verified',
      method: 'units:science-units-v1',
      details: {
        expr,
        value: result.value,
        unit: result.unit,
        dimension: result.dimension,
      },
      verifiedAt,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const isDimMismatch = /Dimensional mismatch/i.test(message);
    return {
      status: 'failed',
      method: 'units:science-units-v1',
      details: {
        expr,
        reason: isDimMismatch ? 'dimensional_mismatch' : 'parse_or_eval_error',
        error: message,
      },
      verifiedAt,
    };
  }
}

export type FormulaExpected = number | string | boolean;

function valuesEqual(actual: number | string | boolean, expected: FormulaExpected): boolean {
  if (typeof actual === 'number' && typeof expected === 'number') {
    if (Number.isNaN(actual) && Number.isNaN(expected)) return true;
    return Object.is(actual, expected) || Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected));
  }
  return actual === expected;
}

export function verifyFormulaResult(
  formula: string,
  getCell: CellGetter,
  expected: FormulaExpected,
): VerificationResult {
  const verifiedAt = nowIso();
  const result = evaluateFormula(formula, getCell);
  if (result.error) {
    return {
      status: 'failed',
      method: 'formula:engine-v1',
      details: {
        formula,
        expected,
        actual: result.value,
        error: result.error,
        reason: 'formula_error',
      },
      verifiedAt,
    };
  }
  const ok = valuesEqual(result.value, expected);
  return {
    status: ok ? 'verified' : 'failed',
    method: 'formula:engine-v1',
    details: {
      formula,
      expected,
      actual: result.value,
      ...(ok ? {} : { reason: 'value_mismatch' }),
    },
    verifiedAt,
  };
}

export function verifyClaimExtended(input: VerificationInput): VerificationResult {
  if (input.kind === 'units') {
    return verifyUnitsExpression(input.claim);
  }
  if (input.kind === 'formula') {
    const ctx = (input.context ?? {}) as {
      formula?: unknown;
      getCell?: unknown;
      expected?: unknown;
      cellValues?: unknown;
    };
    const formula = typeof ctx.formula === 'string' ? ctx.formula : input.claim;
    const expected = ctx.expected as FormulaExpected | undefined;
    if (expected === undefined) {
      return {
        status: 'unverified',
        method: 'formula:engine-v1',
        details: { reason: 'missing_expected', formula },
        verifiedAt: nowIso(),
      };
    }

    let getCell: CellGetter | null = null;
    if (typeof ctx.getCell === 'function') {
      getCell = ctx.getCell as CellGetter;
    } else if (ctx.cellValues && typeof ctx.cellValues === 'object') {
      const map = ctx.cellValues as Record<string, number | string | boolean | null | undefined>;
      getCell = (ref: string) => map[ref];
    }

    if (!getCell) {
      return {
        status: 'unverified',
        method: 'formula:engine-v1',
        details: { reason: 'missing_getCell', formula },
        verifiedAt: nowIso(),
      };
    }

    return verifyFormulaResult(formula, getCell, expected);
  }
  return verifyClaim(input);
}
