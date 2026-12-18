import { validateEditOps } from '../core-model/validateEditOp';
import type { EditOp, EditOpBatch, UdmDocument, ValidationError } from '../core-model/types';

export type EditOpInput = EditOp[] | EditOpBatch;

export type RepairFn = (args: {
  doc: UdmDocument;
  batch: EditOpInput;
  errors: ValidationError[];
  attempt: number;
}) => Promise<EditOpInput> | EditOpInput;

export type ConstrainedEditOpsOptions = {
  /** Injected repair callback. Called up to maxRepairs times when validation fails. No LLM calls here. */
  repair?: RepairFn;
  /** Maximum repair attempts. Defaults to 2. */
  maxRepairs?: number;
};

export type EditOpValidationProvenance = {
  kind: 'editop-validation';
  validatedAt: string;
  ok: boolean;
  repairsUsed: number;
  maxRepairs: number;
  errorCount: number;
  /** This function validates/repairs only; it never mutates the document. */
  mutated: false;
};

export type ConstrainedEditOpsResult = {
  ok: boolean;
  ops: EditOp[];
  errors: ValidationError[];
  repairsUsed: number;
  provenance: EditOpValidationProvenance;
};

function toOps(input: EditOpInput): EditOp[] {
  return Array.isArray(input) ? input : input.ops;
}

function cloneInput(input: EditOpInput): EditOpInput {
  // Structured clone to guarantee no mutation of caller-owned batch/ops.
  return structuredClone(input);
}

export async function validateAndRepairEditOps(
  doc: UdmDocument,
  batch: EditOpInput,
  opts: ConstrainedEditOpsOptions = {},
): Promise<ConstrainedEditOpsResult> {
  const maxRepairs = opts.maxRepairs ?? 2;
  let current: EditOpInput = cloneInput(batch);
  let repairsUsed = 0;

  // First validation (and then re-validation after each repair).
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const result = validateEditOps(doc, current);
    if (result.ok) {
      return {
        ok: true,
        ops: toOps(current),
        errors: [],
        repairsUsed,
        provenance: {
          kind: 'editop-validation',
          validatedAt: new Date().toISOString(),
          ok: true,
          repairsUsed,
          maxRepairs,
          errorCount: 0,
          mutated: false,
        },
      };
    }

    const errors = result.errors;
    if (!opts.repair || repairsUsed >= maxRepairs) {
      return {
        ok: false,
        ops: toOps(current),
        errors,
        repairsUsed,
        provenance: {
          kind: 'editop-validation',
          validatedAt: new Date().toISOString(),
          ok: false,
          repairsUsed,
          maxRepairs,
          errorCount: errors.length,
          mutated: false,
        },
      };
    }

    repairsUsed += 1;
    const repaired = await opts.repair({
      doc,
      batch: cloneInput(current),
      errors,
      attempt: repairsUsed,
    });
    current = cloneInput(repaired);
  }
}
