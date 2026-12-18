import Ajv2020 from 'ajv/dist/2020';
import type { ErrorObject } from 'ajv';
import editOpSchema from '../../../contracts/editop.schema.json';
import type { EditOp, EditOpBatch, UdmDocument, ValidationError, ValidationResult } from './types';

const ajv = new Ajv2020({ allErrors: true, strict: false, allowUnionTypes: true });
const validateSchema = ajv.compile(editOpSchema as unknown as object);

function asBatch(input: EditOp[] | EditOpBatch): EditOp[] {
  return Array.isArray(input) ? input : input.ops;
}

function schemaErrors(errors: ErrorObject[] | null | undefined): ValidationError[] {
  return (errors ?? []).map((e, i) => ({
    index: -1,
    op: 'schema',
    path: e.instancePath || e.schemaPath || String(i),
    message: e.message ?? 'Schema validation error',
  }));
}

function push(errors: ValidationError[], index: number, op: EditOp, path: string, message: string) {
  errors.push({ index, op: op.op, path, message });
}

export function validateEditOps(doc: UdmDocument, input: EditOp[] | EditOpBatch): ValidationResult {
  const schemaOk = validateSchema(input);
  if (!schemaOk) return { ok: false, errors: schemaErrors(validateSchema.errors) };

  const ops = asBatch(input);
  const errors: ValidationError[] = [];

  ops.forEach((op, index) => {
    switch (op.op) {
      case 'replaceText': {
        const node = doc.nodes[op.node as string];
        if (!node) { push(errors, index, op, '/node', `Node not found: ${String(op.node)}`); break; }
        const text = node.text ?? '';
        const [start, end] = (op.range as [number, number]) ?? [];
        if (typeof start !== 'number' || typeof end !== 'number' || start < 0 || end < start || end > text.length) {
          push(errors, index, op, '/range', `Invalid range [${String(start)},${String(end)}] for text length ${text.length}`);
        }
        break;
      }
      case 'setAttr': {
        const node = doc.nodes[op.node as string];
        if (!node) { push(errors, index, op, '/node', `Node not found: ${String(op.node)}`); break; }
        const path = String(op.path ?? '');
        if (!path.startsWith('/')) push(errors, index, op, '/path', 'Path must be a JSON pointer');
        break;
      }
      case 'insertNode': {
        const parent = doc.nodes[op.parent as string];
        if (!parent) push(errors, index, op, '/parent', `Parent not found: ${String(op.parent)}`);
        const node = op.node as { id?: string; type?: string } | undefined;
        if (!node?.id || !node?.type) push(errors, index, op, '/node', 'insertNode.node requires id and type');
        if (node?.id && doc.nodes[node.id]) push(errors, index, op, '/node/id', `Node already exists: ${node.id}`);
        break;
      }
      case 'deleteNode':
      case 'setSemantic':
      case 'setMarks':
      case 'setStyle':
      case 'setBinding': {
        if (!doc.nodes[op.node as string]) push(errors, index, op, '/node', `Node not found: ${String(op.node)}`);
        break;
      }
      case 'addComment': {
        if (!doc.nodes[op.node as string]) push(errors, index, op, '/node', `Node not found: ${String(op.node)}`);
        const text = op.text;
        if (typeof text !== 'string' || text.trim().length === 0) {
          push(errors, index, op, '/text', 'addComment requires non-empty text');
        }
        break;
      }
      case 'moveNode': {
        if (!doc.nodes[op.node as string]) push(errors, index, op, '/node', `Node not found: ${String(op.node)}`);
        if (!doc.nodes[op.newParent as string]) push(errors, index, op, '/newParent', `newParent not found: ${String(op.newParent)}`);
        break;
      }
      case 'setCellValue':
      case 'setFormula': {
        if (!doc.nodes[op.sheet as string]) push(errors, index, op, '/sheet', `Sheet not found: ${String(op.sheet)}`);
        if (op.op === 'setFormula' && !String(op.formula ?? '').startsWith('=')) {
          push(errors, index, op, '/formula', 'Formula must start with =');
        }
        break;
      }
      case 'insertTableRow':
      case 'insertTableColumn': {
        if (!doc.nodes[op.table as string]) push(errors, index, op, '/table', `Table not found: ${String(op.table)}`);
        break;
      }
      default:
        break;
    }
  });

  return errors.length ? { ok: false, errors } : { ok: true };
}
