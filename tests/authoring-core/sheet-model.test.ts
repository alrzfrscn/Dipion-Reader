import { describe, expect, it } from 'vitest';
import {
  addSheet,
  colIndexToName,
  colNameToIndex,
  createWorkbook,
  evaluateSheet,
  getCell,
  parseA1,
  setCell,
  toA1,
} from '../../src/authoring-core/sheet/model';

describe('sheet model (A3 foundation)', () => {
  it('converts between A1 and col/row indices', () => {
    expect(colIndexToName(1)).toBe('A');
    expect(colIndexToName(26)).toBe('Z');
    expect(colIndexToName(27)).toBe('AA');
    expect(colIndexToName(52)).toBe('AZ');
    expect(colIndexToName(53)).toBe('BA');

    expect(colNameToIndex('A')).toBe(1);
    expect(colNameToIndex('Z')).toBe(26);
    expect(colNameToIndex('AA')).toBe(27);
    expect(colNameToIndex('az')).toBe(52);

    expect(parseA1('B3')).toEqual({ col: 2, row: 3 });
    expect(parseA1('$C$10')).toEqual({ col: 3, row: 10 });
    expect(toA1(2, 3)).toBe('B3');
    expect(toA1(27, 1)).toBe('AA1');

    expect(() => colIndexToName(0)).toThrow();
    expect(() => colNameToIndex('A1')).toThrow();
    expect(() => parseA1('1A')).toThrow();
  });

  it('creates a workbook and adds sheets immutably', () => {
    const wb = createWorkbook({ id: 'wb1', sheetName: 'Data' });
    expect(wb.id).toBe('wb1');
    expect(wb.sheets).toHaveLength(1);
    expect(wb.sheets[0].name).toBe('Data');
    expect(wb.activeSheetId).toBe(wb.sheets[0].id);

    const wb2 = addSheet(wb, { id: 's2', name: 'Summary', makeActive: true });
    expect(wb2).not.toBe(wb);
    expect(wb2.sheets).toHaveLength(2);
    expect(wb2.sheets[1]).toMatchObject({ id: 's2', name: 'Summary', cells: {} });
    expect(wb2.activeSheetId).toBe('s2');

    // original workbook unchanged
    expect(wb.sheets).toHaveLength(1);
    expect(wb.activeSheetId).toBe(wb.sheets[0].id);
  });

  it('sets and gets cells immutably', () => {
    const wb = createWorkbook({ id: 'wb1', sheetName: 'S1' });
    const sheet = wb.sheets[0];

    const s2 = setCell(sheet, 'a1', { value: 42 });
    expect(s2).not.toBe(sheet);
    expect(s2.cells).not.toBe(sheet.cells);
    expect(getCell(s2, 'A1')).toEqual({ value: 42, type: 'number' });
    expect(getCell(s2, 'a1')).toEqual({ value: 42, type: 'number' });

    // original sheet unchanged
    expect(getCell(sheet, 'A1')).toBeUndefined();
    expect(Object.keys(sheet.cells)).toHaveLength(0);

    const s3 = setCell(s2, 'B2', { value: 'hello' });
    expect(getCell(s3, 'B2')).toEqual({ value: 'hello', type: 'string' });
    expect(getCell(s3, 'A1')).toEqual({ value: 42, type: 'number' });

    // getCell returns a defensive copy
    const got = getCell(s3, 'A1');
    expect(got).toEqual({ value: 42, type: 'number' });
    if (got) got.value = 999;
    expect(getCell(s3, 'A1')).toEqual({ value: 42, type: 'number' });
  });

  it('evaluates formulas with SUM range', () => {
    const wb = createWorkbook({ id: 'wb1', sheetName: 'S1' });
    let sheet = wb.sheets[0];
    sheet = setCell(sheet, 'A1', { value: 10 });
    sheet = setCell(sheet, 'A2', { value: 20 });
    sheet = setCell(sheet, 'A3', { value: 30 });
    sheet = setCell(sheet, 'B1', { formula: '=SUM(A1:A3)' });

    const evaluated = evaluateSheet(sheet);

    expect(getCell(evaluated, 'B1')).toEqual({
      value: 60,
      formula: '=SUM(A1:A3)',
      type: 'formula',
    });
    // source cells remain intact
    expect(getCell(evaluated, 'A1')).toEqual({ value: 10, type: 'number' });
    expect(getCell(evaluated, 'A2')).toEqual({ value: 20, type: 'number' });
    expect(getCell(evaluated, 'A3')).toEqual({ value: 30, type: 'number' });

    // original sheet not mutated
    expect(getCell(sheet, 'B1')).toEqual({ formula: '=SUM(A1:A3)', type: 'formula' });
  });

  it('recalculates after a dependency value change', () => {
    const wb = createWorkbook({ id: 'wb1', sheetName: 'S1' });
    let sheet = wb.sheets[0];
    sheet = setCell(sheet, 'A1', { value: 1 });
    sheet = setCell(sheet, 'A2', { value: 2 });
    sheet = setCell(sheet, 'A3', { formula: '=SUM(A1:A2)' });

    const first = evaluateSheet(sheet);
    expect(getCell(first, 'A3')?.value).toBe(3);

    // Change a dependency and recalc (immutable: new sheet)
    const changed = setCell(first, 'A1', { value: 10 });
    const second = evaluateSheet(changed);
    expect(getCell(second, 'A3')?.value).toBe(12);

    // Previous evaluated sheet remains unchanged
    expect(getCell(first, 'A1')?.value).toBe(1);
    expect(getCell(first, 'A3')?.value).toBe(3);
  });

  it('evaluates dependent formula chains', () => {
    let sheet = createWorkbook({ id: 'wb1', sheetName: 'S1' }).sheets[0];
    sheet = setCell(sheet, 'A1', { value: 5 });
    sheet = setCell(sheet, 'A2', { formula: '=A1*2' });
    sheet = setCell(sheet, 'A3', { formula: '=A2+1' });

    const evaluated = evaluateSheet(sheet);
    expect(getCell(evaluated, 'A2')?.value).toBe(10);
    expect(getCell(evaluated, 'A3')?.value).toBe(11);
  });
});
