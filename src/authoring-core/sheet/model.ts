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

export type Workbook = {
  id: string;
  sheets: Sheet[];
  activeSheetId?: string;
};

import { evaluateFormula, type CellValue as EngineCellValue } from '../formula/engine';

function defaultId(prefix: string): string {
  const g = globalThis as unknown as { crypto?: { randomUUID?: () => string } };
  if (g.crypto?.randomUUID) return `${prefix}_${g.crypto.randomUUID()}`;
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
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
    out[k] = cloneCell(v) as CellData;
  }
  return out;
}

function cloneSheet(sheet: Sheet): Sheet {
  return {
    id: sheet.id,
    name: sheet.name,
    cells: cloneCells(sheet.cells),
  };
}

/** Convert a 1-based column index to letters (1 -> A, 26 -> Z, 27 -> AA). */
export function colIndexToName(col: number): string {
  if (!Number.isInteger(col) || col < 1) {
    throw new Error(`Invalid column index: ${col}`);
  }
  let s = '';
  let n = col;
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** Convert column letters to a 1-based column index (A -> 1, Z -> 26, AA -> 27). */
export function colNameToIndex(name: string): number {
  const normalized = name.trim().toUpperCase();
  if (!/^[A-Z]+$/.test(normalized)) {
    throw new Error(`Invalid column name: ${name}`);
  }
  let col = 0;
  for (let i = 0; i < normalized.length; i++) {
    col = col * 26 + (normalized.charCodeAt(i) - 64);
  }
  return col;
}

export type CellCoord = { col: number; row: number };

/** Parse an A1-style reference (e.g. "B3", "$C$4") into 1-based col/row. */
export function parseA1(ref: string): CellCoord {
  const cleaned = ref.trim().replace(/\$/g, '').toUpperCase();
  const m = /^([A-Z]+)([0-9]+)$/.exec(cleaned);
  if (!m) {
    throw new Error(`Invalid A1 reference: ${ref}`);
  }
  const row = parseInt(m[2], 10);
  if (!Number.isInteger(row) || row < 1) {
    throw new Error(`Invalid row in A1 reference: ${ref}`);
  }
  return { col: colNameToIndex(m[1]), row };
}

/** Format 1-based col/row into a canonical A1 reference (e.g. 2,3 -> "B3"). */
export function toA1(col: number, row: number): string {
  if (!Number.isInteger(row) || row < 1) {
    throw new Error(`Invalid row index: ${row}`);
  }
  return `${colIndexToName(col)}${row}`;
}

function normalizeRef(ref: string): string {
  const { col, row } = parseA1(ref);
  return toA1(col, row);
}

export function createWorkbook(opts?: { id?: string; name?: string; sheetName?: string }): Workbook {
  const sheet: Sheet = {
    id: defaultId('sheet'),
    name: opts?.sheetName ?? opts?.name ?? 'Sheet1',
    cells: {},
  };
  return {
    id: opts?.id ?? defaultId('wb'),
    sheets: [sheet],
    activeSheetId: sheet.id,
  };
}

export function addSheet(
  workbook: Workbook,
  opts?: { id?: string; name?: string; makeActive?: boolean },
): Workbook {
  const existing = new Set(workbook.sheets.map((s) => s.name));
  let name = opts?.name ?? `Sheet${workbook.sheets.length + 1}`;
  if (existing.has(name)) {
    let i = workbook.sheets.length + 1;
    while (existing.has(`Sheet${i}`)) i++;
    name = `${name}_${i}`;
  }
  const sheet: Sheet = {
    id: opts?.id ?? defaultId('sheet'),
    name,
    cells: {},
  };
  const sheets = workbook.sheets.map(cloneSheet);
  sheets.push(sheet);
  return {
    id: workbook.id,
    sheets,
    activeSheetId: opts?.makeActive ? sheet.id : workbook.activeSheetId,
  };
}

export function getCell(sheet: Sheet, ref: string): CellData | undefined {
  const key = normalizeRef(ref);
  const cell = sheet.cells[key];
  return cloneCell(cell);
}

export function setCell(sheet: Sheet, ref: string, data: CellData): Sheet {
  const key = normalizeRef(ref);
  const nextCells = cloneCells(sheet.cells);
  const existing = nextCells[key];
  const merged: CellData = {
    ...(existing ? existing : {}),
    ...data,
  };

  const clean: CellData = {};
  if (merged.value !== undefined) clean.value = merged.value;
  if (merged.formula !== undefined) clean.formula = merged.formula;
  if (merged.type !== undefined) clean.type = merged.type;
  else if (merged.formula !== undefined) clean.type = 'formula';
  else if (merged.value !== undefined) {
    clean.type =
      typeof merged.value === 'number'
        ? 'number'
        : typeof merged.value === 'boolean'
          ? 'boolean'
          : merged.value === null
            ? 'empty'
            : 'string';
  }
  nextCells[key] = clean;
  return {
    id: sheet.id,
    name: sheet.name,
    cells: nextCells,
  };
}

function cellRawValue(cell: CellData | undefined): EngineCellValue {
  if (!cell) return undefined;
  if (cell.value === null) return null;
  if (cell.value === undefined) return undefined;
  return cell.value as EngineCellValue;
}

/**
 * Evaluate all formula cells in a sheet, returning a new sheet with computed values.
 * Formula cells are evaluated using the existing formula engine. References to other
 * formula cells resolve to their computed values.
 */
export function evaluateSheet(sheet: Sheet): Sheet {
  const nextCells = cloneCells(sheet.cells);
  const cache = new Map<string, EngineCellValue>();
  const resolving = new Set<string>();

  const resolveRef = (ref: string): EngineCellValue => {
    let key: string;
    try {
      key = normalizeRef(ref);
    } catch {
      return undefined;
    }
    if (cache.has(key)) return cache.get(key);
    if (resolving.has(key)) {
      // Cycle guard: return 0 to avoid infinite recursion.
      return 0;
    }
    const cell = nextCells[key];
    if (!cell) {
      cache.set(key, undefined);
      return undefined;
    }
    if (cell.formula !== undefined) {
      resolving.add(key);
      const result = evaluateFormula(cell.formula, (r) => resolveRef(r));
      resolving.delete(key);
      const computed = result.error ? result.error : (result.value as EngineCellValue);
      cache.set(key, computed);
      nextCells[key] = {
        ...cell,
        value: result.value as CellValue,
        type: result.error ? 'error' : 'formula',
      };
      return computed;
    }
    const raw = cellRawValue(cell);
    cache.set(key, raw);
    return raw;
  };

  for (const key of Object.keys(nextCells)) {
    const cell = nextCells[key];
    if (cell.formula !== undefined) {
      resolveRef(key);
    }
  }

  return {
    id: sheet.id,
    name: sheet.name,
    cells: nextCells,
  };
}
