import { parseA1, toA1, setCell, type Sheet, type CellData, type CellValue } from './model';

function defaultId(prefix: string): string {
  const g = globalThis as unknown as { crypto?: { randomUUID?: () => string } };
  if (g.crypto?.randomUUID) return `${prefix}_${g.crypto.randomUUID()}`;
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function escapeCsvField(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function formatCellValue(value: CellValue | undefined): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (typeof value === 'number') return String(value);
  return String(value);
}

/**
 * Export a sheet to CSV.
 * - Uses the cell's value (not formula). Formula cells export as their computed value.
 * - Quotes fields containing commas, quotes, or newlines (RFC 4180-style escaping).
 */
export function sheetToCsv(sheet: Sheet): string {
  let maxRow = 0;
  let maxCol = 0;
  const entries: Array<{ col: number; row: number; key: string; cell: CellData }> = [];

  for (const [key, cell] of Object.entries(sheet.cells)) {
    let coord;
    try {
      coord = parseA1(key);
    } catch {
      continue;
    }
    if (coord.row > maxRow) maxRow = coord.row;
    if (coord.col > maxCol) maxCol = coord.col;
    entries.push({ col: coord.col, row: coord.row, key, cell });
  }

  if (maxRow === 0 || maxCol === 0) return '';

  // Build a quick lookup by canonical key.
  const byKey = new Map<string, CellData>();
  for (const e of entries) {
    byKey.set(toA1(e.col, e.row), e.cell);
  }

  const rows: string[] = [];
  for (let r = 1; r <= maxRow; r++) {
    const fields: string[] = [];
    for (let c = 1; c <= maxCol; c++) {
      const cell = byKey.get(toA1(c, r));
      const raw = cell ? cell.value : undefined;
      fields.push(escapeCsvField(formatCellValue(raw)));
    }
    rows.push(fields.join(','));
  }

  return rows.join('\n');
}

type CsvToSheetOpts = { id?: string; name?: string };

/**
 * Parse CSV text into a grid of string fields.
 * Handles quoted fields with commas, newlines, and escaped quotes ("").
 */
export function parseCsv(csv: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  // Normalize nothing: handle \r\n, \n, \r as row separators outside quotes.
  for (let i = 0; i < csv.length; i++) {
    const ch = csv[i];

    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < csv.length && csv[i + 1] === '"') {
          field += '"';
          i++; // skip escaped quote
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
      continue;
    }

    if (ch === ',') {
      row.push(field);
      field = '';
      continue;
    }

    if (ch === '\n' || ch === '\r') {
      // Handle \r\n
      if (ch === '\r' && i + 1 < csv.length && csv[i + 1] === '\n') {
        i++;
      }
      row.push(field);
      field = '';
      // Avoid adding a trailing empty row for a final newline.
      rows.push(row);
      row = [];
      continue;
    }

    field += ch;
  }

  // Flush last field/row. If the input was empty, return [].
  if (inQuotes) {
    // Unterminated quote: treat remaining as field content (best-effort).
    row.push(field);
    rows.push(row);
    return rows;
  }

  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  // Drop a single trailing empty row caused by a final line ending.
  if (rows.length > 0) {
    const last = rows[rows.length - 1];
    if (last.length === 1 && last[0] === '') {
      // Only drop if there was a preceding row (i.e. the input ended with a newline)
      // and the original csv ended with a newline.
      if (csv.endsWith('\n') || csv.endsWith('\r')) {
        rows.pop();
      }
    }
  }

  return rows;
}

function coerceValue(raw: string): CellValue {
  if (raw === '') return null;
  // Boolean (case-insensitive for TRUE/FALSE)
  if (raw === 'TRUE' || raw === 'true') return true;
  if (raw === 'FALSE' || raw === 'false') return false;
  // Number: conservative match (integer or decimal, optional leading sign)
  if (/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(raw.trim())) {
    const n = Number(raw.trim());
    if (Number.isFinite(n)) return n;
  }
  return raw;
}

function isFormulaString(raw: string): boolean {
  return raw.startsWith('=');
}

/**
 * Import CSV text into a Sheet.
 *
 * @param csv - CSV content.
 * @param sheetIdOrName - A sheet name (string) or an options object with id/name.
 *                         If omitted, defaults to name "Sheet1" with a generated id.
 * @param name - Optional name when the second arg is used as an id (disambiguation).
 */
export function csvToSheet(
  csv: string,
  sheetIdOrName?: string | CsvToSheetOpts,
  name?: string,
): Sheet {
  let id: string;
  let sheetName: string;

  if (typeof sheetIdOrName === 'object' && sheetIdOrName !== null) {
    id = sheetIdOrName.id ?? defaultId('sheet');
    sheetName = sheetIdOrName.name ?? 'Sheet1';
  } else if (typeof sheetIdOrName === 'string') {
    // Heuristic: if a third arg is provided, treat second as id and third as name.
    // Otherwise treat the string as the sheet name (common case).
    if (name !== undefined) {
      id = sheetIdOrName;
      sheetName = name;
    } else {
      id = defaultId('sheet');
      sheetName = sheetIdOrName;
    }
  } else {
    id = defaultId('sheet');
    sheetName = 'Sheet1';
  }

  let sheet: Sheet = { id, name: sheetName, cells: {} };
  const rows = parseCsv(csv);

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    for (let c = 0; c < row.length; c++) {
      const raw = row[c];
      if (raw === '') continue; // skip empty cells
      const ref = toA1(c + 1, r + 1);
      if (isFormulaString(raw)) {
        sheet = setCell(sheet, ref, { formula: raw });
      } else {
        const value = coerceValue(raw);
        sheet = setCell(sheet, ref, { value });
      }
    }
  }

  return sheet;
}
