import { describe, expect, it } from 'vitest';
import { csvToSheet, sheetToCsv } from '../../src/authoring-core/sheet/csv';
import { createWorkbook, evaluateSheet, getCell, setCell } from '../../src/authoring-core/sheet/model';

describe('sheet CSV (A4)', () => {
  it('round trips a simple CSV', () => {
    let sheet = createWorkbook({ id: 'wb1', sheetName: 'S1' }).sheets[0];
    sheet = setCell(sheet, 'A1', { value: 'Name' });
    sheet = setCell(sheet, 'B1', { value: 'Score' });
    sheet = setCell(sheet, 'A2', { value: 'Alice' });
    sheet = setCell(sheet, 'B2', { value: 95 });
    sheet = setCell(sheet, 'A3', { value: 'Bob' });
    sheet = setCell(sheet, 'B3', { value: 88 });

    const csv = sheetToCsv(sheet);
    expect(csv).toBe('Name,Score\nAlice,95\nBob,88');

    const imported = csvToSheet(csv, { id: 'sheet_rt', name: 'Imported' });
    expect(imported.id).toBe('sheet_rt');
    expect(imported.name).toBe('Imported');

    // Round trip: export again should be identical.
    expect(sheetToCsv(imported)).toBe(csv);

    expect(getCell(imported, 'A1')).toEqual({ value: 'Name', type: 'string' });
    expect(getCell(imported, 'B1')).toEqual({ value: 'Score', type: 'string' });
    expect(getCell(imported, 'A2')).toEqual({ value: 'Alice', type: 'string' });
    expect(getCell(imported, 'B2')).toEqual({ value: 95, type: 'number' });
    expect(getCell(imported, 'A3')).toEqual({ value: 'Bob', type: 'string' });
    expect(getCell(imported, 'B3')).toEqual({ value: 88, type: 'number' });
  });

  it('handles quoted commas, newlines, and escaped quotes', () => {
    let sheet = createWorkbook({ id: 'wb1', sheetName: 'S1' }).sheets[0];
    sheet = setCell(sheet, 'A1', { value: 'hello, world' });
    sheet = setCell(sheet, 'B1', { value: 'line1\nline2' });
    sheet = setCell(sheet, 'A2', { value: 'He said "hi"' });
    sheet = setCell(sheet, 'B2', { value: 'plain' });

    const csv = sheetToCsv(sheet);
    // RFC 4180-style quoting
    expect(csv).toBe('"hello, world","line1\nline2"\n"He said ""hi""",plain');

    const imported = csvToSheet(csv, { id: 's2', name: 'Q' });
    expect(getCell(imported, 'A1')?.value).toBe('hello, world');
    expect(getCell(imported, 'B1')?.value).toBe('line1\nline2');
    expect(getCell(imported, 'A2')?.value).toBe('He said "hi"');
    expect(getCell(imported, 'B2')?.value).toBe('plain');

    // Round trip stable
    expect(sheetToCsv(imported)).toBe(csv);
  });

  it('exports formula/value cells as values (not formula text)', () => {
    let sheet = createWorkbook({ id: 'wb1', sheetName: 'S1' }).sheets[0];
    sheet = setCell(sheet, 'A1', { value: 10 });
    sheet = setCell(sheet, 'A2', { value: 20 });
    sheet = setCell(sheet, 'A3', { formula: '=SUM(A1:A2)' });
    sheet = setCell(sheet, 'B1', { value: 'Total' });

    // Before evaluation the formula has no computed value; evaluate to compute it.
    const evaluated = evaluateSheet(sheet);
    expect(getCell(evaluated, 'A3')).toEqual({ value: 30, formula: '=SUM(A1:A2)', type: 'formula' });

    const csv = sheetToCsv(evaluated);
    const rows = csv.split('\n');
    // Row 1 (A1,B1): 10,Total
    expect(rows[0]).toBe('10,Total');
    // Row 2 (A2,B2): 20,
    expect(rows[1]).toBe('20,');
    // Row 3 (A3,B3): 30 (value of formula), not "=SUM(A1:A2)"
    expect(rows[2]).toBe('30,');

    // The formula text must not leak into CSV export.
    expect(csv).not.toContain('=SUM');
    expect(csv).not.toContain('A1:A2');
  });
});
