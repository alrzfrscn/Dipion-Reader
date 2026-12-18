export type CellValue = number | string | boolean | null;

export type CellData = {
  value?: CellValue;
  formula?: string;
  type?: 'number' | 'string' | 'boolean' | 'formula' | 'error' | 'empty';
};

export type Sheet = {
  id: string;
  name: string;
  cells: Record<string, CellData>;
};

export type SheetDepNode = {
  id: string;
  inputs: string[];
  formula?: string;
};

export type SheetDependencyGraph = {
  nodes: Record<string, SheetDepNode>;
};

import { evaluateFormula, type CellValue as EngineCellValue } from '../formula/engine';
import { parseA1, toA1 } from './model';

function normalizeRef(ref: string): string {
  const { col, row } = parseA1(ref);
  return toA1(col, row);
}

function isCellRefToken(s: string): boolean {
  return /^[A-Z]+[0-9]+$/.test(s);
}

function cloneCell(cell: CellData | undefined): CellData | undefined {
  if (!cell) return undefined;
  const out: CellData = {};
  if (cell.value !== undefined) out.value = cell.value;
  if (cell.formula !== undefined) out.formula = cell.formula;
  if (cell.type !== undefined) out.type = cell.type;
  return out;
}

function cloneCells(cells: Record<string, CellData>): Record<string, CellData> {
  const out: Record<string, CellData> = {};
  for (const [k, v] of Object.entries(cells)) {
    let key = k;
    try {
      key = normalizeRef(k);
    } catch {
      // keep original key if it cannot be normalized
    }
    out[key] = cloneCell(v) as CellData;
  }
  return out;
}

function getCellByRef(cells: Record<string, CellData>, ref: string): CellData | undefined {
  if (Object.prototype.hasOwnProperty.call(cells, ref)) return cells[ref];
  // fallback: linear scan for case-insensitive match (defensive)
  const upper = ref.toUpperCase();
  for (const [k, v] of Object.entries(cells)) {
    if (k.toUpperCase() === upper) return v;
  }
  return undefined;
}

/**
 * Extract normalized A1 cell references from a formula string.
 * Supports single refs (A1, $B$2) and ranges (A1:B2).
 * Range refs are expanded into individual cell refs.
 */
export function extractFormulaRefs(formula: string): string[] {
  const src = formula.startsWith('=') ? formula.slice(1) : formula;
  const refs: string[] = [];
  const seen = new Set<string>();

  const pushRef = (ref: string) => {
    try {
      const norm = normalizeRef(ref);
      if (!seen.has(norm)) {
        seen.add(norm);
        refs.push(norm);
      }
    } catch {
      // ignore invalid refs; evaluation will report errors if needed
    }
  };

  // Collect identifier tokens with positions.
  const idents: Array<{ value: string; start: number; end: number }> = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if ((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || ch === '_' || ch === '$') {
      let j = i;
      while (j < src.length) {
        const c = src[j];
        if (
          (c >= 'A' && c <= 'Z') ||
          (c >= 'a' && c <= 'z') ||
          (c >= '0' && c <= '9') ||
          c === '_' ||
          c === '$'
        ) {
          j++;
        } else {
          break;
        }
      }
      const raw = src.slice(i, j);
      const cleaned = raw.replace(/\$/g, '').toUpperCase();
      idents.push({ value: cleaned, start: i, end: j });
      i = j;
      continue;
    }
    i++;
  }

  for (let k = 0; k < idents.length; k++) {
    const ident = idents[k];
    if (!isCellRefToken(ident.value)) continue;

    const next = idents[k + 1];
    if (next && isCellRefToken(next.value)) {
      const between = src.slice(ident.end, next.start);
      if (/^\s*:\s*$/.test(between)) {
        try {
          const a = parseA1(ident.value);
          const b = parseA1(next.value);
          const colMin = Math.min(a.col, b.col);
          const colMax = Math.max(a.col, b.col);
          const rowMin = Math.min(a.row, b.row);
          const rowMax = Math.max(a.row, b.row);
          for (let r = rowMin; r <= rowMax; r++) {
            for (let c = colMin; c <= colMax; c++) {
              pushRef(toA1(c, r));
            }
          }
          k++; // skip range end
          continue;
        } catch {
          // fall through to single ref
        }
      }
    }

    pushRef(ident.value);
  }

  return refs;
}

/**
 * Build a dependency graph for formula cells in the sheet.
 * Each formula cell becomes a node whose inputs are the normalized cell refs
 * it references. Referenced non-formula cells are included as leaf nodes so
 * the graph is complete for topo ordering.
 */
export function buildDependencyGraph(sheet: Sheet): SheetDependencyGraph {
  const nodes: Record<string, SheetDepNode> = {};
  const cells = cloneCells(sheet.cells);

  // First pass: add formula cells.
  for (const [key, cell] of Object.entries(cells)) {
    if (cell.formula !== undefined) {
      const inputs = extractFormulaRefs(cell.formula);
      nodes[key] = { id: key, inputs, formula: cell.formula };
    }
  }

  // Second pass: ensure all referenced inputs exist as nodes (leaf if plain value/missing).
  for (const node of Object.values(nodes)) {
    for (const input of node.inputs) {
      if (!nodes[input]) {
        const cell = getCellByRef(cells, input);
        if (cell?.formula !== undefined) {
          nodes[input] = { id: input, inputs: extractFormulaRefs(cell.formula), formula: cell.formula };
        } else {
          nodes[input] = { id: input, inputs: [] };
        }
      }
    }
  }

  // Stabilize: if any newly added node has a formula (edge case), ensure its inputs exist.
  let changed = true;
  while (changed) {
    changed = false;
    for (const node of Object.values(nodes)) {
      for (const input of node.inputs) {
        if (!nodes[input]) {
          const cell = getCellByRef(cells, input);
          if (cell?.formula !== undefined) {
            nodes[input] = { id: input, inputs: extractFormulaRefs(cell.formula), formula: cell.formula };
          } else {
            nodes[input] = { id: input, inputs: [] };
          }
          changed = true;
        }
      }
    }
  }

  return { nodes };
}

export type TopoResult = { order: string[]; cycles: string[] };

/**
 * Topological sort (Kahn's algorithm) with cycle detection.
 * Mirrors the compute-dag topoOrder idea but returns cycle ids instead of throwing.
 */
export function topoOrderSafe(graph: SheetDependencyGraph): TopoResult {
  const nodes = graph.nodes;
  const ids = Object.keys(nodes);
  const idSet = new Set(ids);
  const indegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();

  for (const id of ids) {
    indegree.set(id, 0);
    dependents.set(id, []);
  }

  for (const id of ids) {
    const node = nodes[id];
    for (const input of node.inputs) {
      if (!idSet.has(input)) {
        // Missing input node: treat as external leaf (no dependency edge inside graph).
        continue;
      }
      indegree.set(id, (indegree.get(id) ?? 0) + 1);
      dependents.get(input)!.push(id);
    }
  }

  // Deterministic: initial queue in Object.keys order.
  const queue: string[] = ids.filter((id) => (indegree.get(id) ?? 0) === 0);
  const order: string[] = [];

  while (queue.length > 0) {
    const id = queue.shift()!;
    order.push(id);
    const deps = dependents.get(id) ?? [];
    for (const dep of deps) {
      const next = (indegree.get(dep) ?? 0) - 1;
      indegree.set(dep, next);
      if (next === 0) queue.push(dep);
    }
  }

  const cycles = ids.filter((id) => !order.includes(id));
  return { order, cycles };
}

function cellRawValue(cell: CellData | undefined): EngineCellValue {
  if (!cell) return undefined;
  if (cell.value === null) return null;
  if (cell.value === undefined) return undefined;
  return cell.value as EngineCellValue;
}

/**
 * Recalculate a sheet: evaluate formula cells in topological dependency order.
 * - Uses the existing formula engine for evaluation.
 * - Marks cells involved in dependency cycles with a #CYCLE! error.
 * - Returns a new sheet (immutable).
 */
export function recalcSheet(sheet: Sheet): Sheet {
  const nextCells = cloneCells(sheet.cells);
  const graph = buildDependencyGraph({ ...sheet, cells: nextCells });
  const { order, cycles } = topoOrderSafe(graph);
  const cycleSet = new Set(cycles);

  // Mark cycle nodes as errors.
  for (const id of cycles) {
    const existing = nextCells[id];
    const node = graph.nodes[id];
    nextCells[id] = {
      ...(existing ?? (node?.formula !== undefined ? { formula: node.formula } : {})),
      value: '#CYCLE!' as unknown as CellValue,
      type: 'error',
    };
  }

  // Seed computed values from non-formula cells.
  const computed = new Map<string, EngineCellValue>();
  for (const [key, cell] of Object.entries(nextCells)) {
    if (cell.formula === undefined) {
      computed.set(key, cellRawValue(cell));
    }
  }

  for (const id of order) {
    const node = graph.nodes[id];
    if (!node) continue;
    if (cycleSet.has(id)) continue;

    if (node.formula === undefined) {
      if (!computed.has(id)) computed.set(id, cellRawValue(nextCells[id]));
      continue;
    }

    // If any input is in a cycle, propagate cycle error.
    const cycleInput = node.inputs.find((inp) => cycleSet.has(inp));
    if (cycleInput) {
      nextCells[id] = {
        ...(nextCells[id] ?? { formula: node.formula }),
        value: '#CYCLE!' as unknown as CellValue,
        type: 'error',
      };
      cycleSet.add(id); // propagate
      continue;
    }

    const result = evaluateFormula(node.formula, (ref) => {
      let key: string;
      try {
        key = normalizeRef(ref);
      } catch {
        return undefined;
      }
      if (computed.has(key)) return computed.get(key);
      const cell = nextCells[key];
      return cellRawValue(cell);
    });

    const value = result.error ? (result.error as unknown as CellValue) : (result.value as CellValue);
    nextCells[id] = {
      ...(nextCells[id] ?? {}),
      formula: node.formula,
      value,
      type: result.error ? 'error' : 'formula',
    };
    computed.set(id, result.error ? result.error : (result.value as EngineCellValue));
  }

  // Defensive: evaluate any formula cell not present in graph (should not happen).
  for (const [key, cell] of Object.entries(nextCells)) {
    if (cell.formula !== undefined && !Object.prototype.hasOwnProperty.call(graph.nodes, key) && !cycleSet.has(key)) {
      const result = evaluateFormula(cell.formula, (ref) => {
        try {
          const k = normalizeRef(ref);
          if (computed.has(k)) return computed.get(k);
          return cellRawValue(nextCells[k]);
        } catch {
          return undefined;
        }
      });
      nextCells[key] = {
        ...cell,
        value: result.error ? (result.error as unknown as CellValue) : (result.value as CellValue),
        type: result.error ? 'error' : 'formula',
      };
    }
  }

  return {
    id: sheet.id,
    name: sheet.name,
    cells: nextCells,
  };
}
