import type { ApplyResult, EditOp, EditOpBatch, UdmDocument, UdmNode } from './types';

function cloneDoc(doc: UdmDocument): UdmDocument {
  return structuredClone(doc);
}

function getNode(doc: UdmDocument, id: string): UdmNode {
  const node = doc.nodes[id];
  if (!node) throw new Error(`Node not found: ${id}`);
  return node;
}

function asBatch(input: EditOp[] | EditOpBatch): EditOp[] {
  return Array.isArray(input) ? input : input.ops;
}

function applyOne(doc: UdmDocument, op: EditOp): EditOp[] {
  switch (op.op) {
    case 'replaceText': {
      const node = getNode(doc, op.node as string);
      const [start, end] = op.range as [number, number];
      const text = node.text ?? '';
      if (start < 0 || end < start || end > text.length) {
        throw new Error(`Invalid range [${start},${end}] for node ${node.id}`);
      }
      const before = text.slice(start, end);
      node.text = text.slice(0, start) + String(op.text ?? '') + text.slice(end);
      return [{ op: 'replaceText', node: node.id, range: [start, start + String(op.text ?? '').length], text: before }];
    }
    case 'setAttr': {
      const node = getNode(doc, op.node as string);
      const path = String(op.path ?? '');
      if (!path.startsWith('/attrs/')) throw new Error(`Only /attrs/* path supported in v1: ${path}`);
      const key = path.slice('/attrs/'.length);
      if (!key) throw new Error('setAttr path missing attr key');
      const attrs = (node.attrs ??= {});
      const prev = Object.prototype.hasOwnProperty.call(attrs, key) ? attrs[key] : null;
      attrs[key] = op.value;
      return [{ op: 'setAttr', node: node.id, path, value: prev }];
    }
    case 'insertNode': {
      const parent = getNode(doc, op.parent as string);
      const node = structuredClone(op.node as UdmNode);
      const index = Number(op.index ?? 0);
      if (!node.id || !node.type) throw new Error('insertNode requires node.id and node.type');
      if (doc.nodes[node.id]) throw new Error(`Node already exists: ${node.id}`);
      const children = (parent.children ??= []);
      if (index < 0 || index > children.length) throw new Error(`Invalid insert index ${index}`);
      node.parent = parent.id;
      doc.nodes[node.id] = node;
      children.splice(index, 0, node.id);
      return [{ op: 'deleteNode', node: node.id }];
    }
    case 'deleteNode': {
      const node = getNode(doc, op.node as string);
      const parentId = node.parent;
      if (parentId && doc.nodes[parentId]) {
        const parent = doc.nodes[parentId];
        parent.children = (parent.children ?? []).filter((id) => id !== node.id);
      }
      const snapshot = structuredClone(node);
      delete doc.nodes[node.id];
      return [{ op: 'insertNode', parent: parentId ?? doc.rootId, index: 0, node: snapshot }];
    }
    case 'moveNode': {
      const node = getNode(doc, op.node as string);
      const newParent = getNode(doc, op.newParent as string);
      const index = Number(op.index ?? 0);
      const oldParentId = node.parent;
      const oldParent = oldParentId ? doc.nodes[oldParentId] : undefined;
      const oldIndex = oldParent?.children?.indexOf(node.id) ?? -1;
      if (oldParent?.children) oldParent.children = oldParent.children.filter((id) => id !== node.id);
      const children = (newParent.children ??= []);
      if (index < 0 || index > children.length) throw new Error(`Invalid move index ${index}`);
      children.splice(index, 0, node.id);
      node.parent = newParent.id;
      return [{ op: 'moveNode', node: node.id, newParent: oldParentId ?? newParent.id, index: Math.max(0, oldIndex) }];
    }
    case 'setCellValue': {
      const node = getNode(doc, op.sheet as string);
      const attrs = (node.attrs ??= {});
      const cells = ((attrs.cells as Record<string, unknown>) ??= {});
      const address = String(op.address);
      const prev = Object.prototype.hasOwnProperty.call(cells, address) ? cells[address] : null;
      cells[address] = { value: op.value ?? null, type: op.type ?? 'string' };
      return [{ op: 'setCellValue', sheet: node.id, address, value: (prev as any)?.value ?? null, type: (prev as any)?.type ?? 'string' }];
    }
    case 'setFormula': {
      const node = getNode(doc, op.sheet as string);
      const attrs = (node.attrs ??= {});
      const formulas = ((attrs.formulas as Record<string, unknown>) ??= {});
      const cell = String(op.cell);
      const prev = Object.prototype.hasOwnProperty.call(formulas, cell) ? formulas[cell] : null;
      formulas[cell] = String(op.formula);
      if (prev === null) return [{ op: 'setAttr', node: node.id, path: `/attrs/formulas`, value: formulas }];
      return [{ op: 'setFormula', sheet: node.id, cell, formula: String(prev) }];
    }
    case 'setSemantic': {
      const node = getNode(doc, op.node as string);
      const prev = structuredClone(node.semantic ?? {});
      node.semantic = structuredClone((op.semantic as Record<string, unknown>) ?? {});
      return [{ op: 'setSemantic', node: node.id, semantic: prev }];
    }
    case 'setMarks': {
      const node = getNode(doc, op.node as string);
      const prev = structuredClone(node.marks ?? []);
      node.marks = structuredClone((op.marks as Array<Record<string, unknown>>) ?? []);
      return [{ op: 'setMarks', node: node.id, marks: prev }];
    }
    case 'setStyle': {
      const node = getNode(doc, op.node as string);
      const attrs = (node.attrs ??= {});
      const prevStyleId = typeof attrs.styleId === 'string' ? attrs.styleId : null;
      const prevOverrides = structuredClone((attrs.styleOverrides as Record<string, unknown>) ?? null);
      attrs.styleId = String(op.styleId);
      const overrides = structuredClone((op.overrides as Record<string, unknown>) ?? {});
      const currentOverrides = ((attrs.styleOverrides as Record<string, unknown>) ??= {});
      attrs.styleOverrides = { ...currentOverrides, ...overrides };
      const inverses: EditOp[] = [];
      if (prevStyleId === null) {
        inverses.push({ op: 'setAttr', node: node.id, path: '/attrs/styleId', value: null });
      } else {
        inverses.push({ op: 'setAttr', node: node.id, path: '/attrs/styleId', value: prevStyleId });
      }
      inverses.push({ op: 'setAttr', node: node.id, path: '/attrs/styleOverrides', value: prevOverrides });
      return inverses;
    }
    case 'addComment': {
      const node = getNode(doc, op.node as string);
      const text = String(op.text ?? '');
      if (!text) throw new Error('addComment requires non-empty text');
      const attrs = (node.attrs ??= {});
      const comments = ((attrs.comments as Array<Record<string, unknown>>) ??= []);
      const prevComments = structuredClone(comments);
      const comment: Record<string, unknown> = { text };
      if (typeof op.threadId === 'string') comment.threadId = op.threadId;
      if (op.anchor && typeof op.anchor === 'object') comment.anchor = structuredClone(op.anchor as Record<string, unknown>);
      comments.push(comment);
      return [{ op: 'setAttr', node: node.id, path: '/attrs/comments', value: prevComments }];
    }
    case 'setBinding': {
      const node = getNode(doc, op.node as string);
      const binding = structuredClone((op.binding as Record<string, unknown>) ?? {});
      const kind = String(binding.kind ?? '');
      const targetPath = String(binding.targetPath ?? '');
      if (!kind || !targetPath) throw new Error('setBinding requires binding.kind and binding.targetPath');
      const bindings = ((node.bindings as Array<Record<string, unknown>>) ??= []);
      const idx = bindings.findIndex((b) => b?.kind === kind && b?.targetPath === targetPath);
      // Internal inverse marker: remove the matching binding.
      if (binding.__delete === true) {
        if (idx >= 0) {
          const removed = structuredClone(bindings[idx]);
          bindings.splice(idx, 1);
          return [{ op: 'setBinding', node: node.id, binding: removed }];
        }
        return [];
      }
      const prev = idx >= 0 ? structuredClone(bindings[idx]) : null;
      if (idx >= 0) bindings[idx] = binding;
      else bindings.push(binding);
      if (prev === null) {
        return [{ op: 'setBinding', node: node.id, binding: { kind, targetPath, source: String(binding.source ?? ''), __delete: true } }];
      }
      return [{ op: 'setBinding', node: node.id, binding: prev }];
    }
    default:
      throw new Error(`Unsupported op in v1 applier: ${op.op}`);
  }
}

export function applyEditOps(doc: UdmDocument, input: EditOp[] | EditOpBatch): ApplyResult {
  const ops = asBatch(input);
  const next = cloneDoc(doc);
  const inverseOps: EditOp[] = [];
  for (const op of ops) {
    const inverses = applyOne(next, op);
    inverseOps.unshift(...inverses);
  }
  return { doc: next, inverseOps, applied: ops.length };
}
