import { describe, expect, it } from 'vitest';
import { createWorkbook, getCell, setCell } from '../../src/authoring-core/sheet/model';
import {
  buildDependencyGraph,
  extractFormulaRefs,
  recalcSheet,
  topoOrderSafe,
} from '../../src/authoring-core/sheet/recalc';

describe('sheet recalc (compute-dag integration)', () => {
  it('extracts cell references from formulas (including ranges and $ refs)', () => {
    expect(extractFormulaRefs('=A1+B2')).toEqual(['A1', 'B2']);
    expect(extractFormulaRefs('=SUM(A1:A3)')).toEqual(['A1', 'A2', 'A3']);
    expect(extractFormulaRefs('=$C$4 + c4 + D5')).toEqual(['C4', 'D5']);
  });

  it('builds a dependency graph by parsing formula cell references', () => {
    let sheet = createWorkbook({ id: 'wb1', sheetName: 'S1' }).sheets[0];
    sheet = setCell(sheet, 'A1', { value: 10 });
    sheet = setCell(sheet, 'A2', { value: 20 });
    sheet = setCell(sheet, 'A3', { formula: '=A1+A2' });
    sheet = setCell(sheet, 'A4', { formula: '=A3*2' });

    const graph = buildDependencyGraph(sheet);

    expect(graph.nodes['A3']).toEqual({ id: 'A3', inputs: ['A1', 'A2'], formula: '=A1+A2' });
    expect(graph.nodes['A4']).toEqual({ id: 'A4', inputs: ['A3'], formula: '=A3*2' });
    // referenced plain-value cells are included as leaves
    expect(graph.nodes['A1']).toEqual({ id: 'A1', inputs: [] });
    expect(graph.nodes['A2']).toEqual({ id: 'A2', inputs: [] });
  });

  it('produces dependency order (topo order) with dependencies before dependents', () => {
    let sheet = createWorkbook({ id: 'wb1', sheetName: 'S1' }).sheets[0];
    sheet = setCell(sheet, 'A1', { value: 1 });
    sheet = setCell(sheet, 'A2', { formula: '=A1+1' });
    sheet = setCell(sheet, 'A3', { formula: '=A2+1' });
    sheet = setCell(sheet, 'A4', { formula: '=A1+A3' });

    const graph = buildDependencyGraph(sheet);
    const { order, cycles } = topoOrderSafe(graph);

    expect(cycles).toEqual([]);
    expect(order.indexOf('A1')).toBeLessThan(order.indexOf('A2'));
    expect(order.indexOf('A2')).toBeLessThan(order.indexOf('A3'));
    expect(order.indexOf('A1')).toBeLessThan(order.indexOf('A4'));
    expect(order.indexOf('A3')).toBeLessThan(order.indexOf('A4'));
  });

  it('detects cycles and marks cycle errors during recalc', () => {
    let sheet = createWorkbook({ id: 'wb1', sheetName: 'S1' }).sheets[0];
    sheet = setCell(sheet, 'A1', { formula: '=B1+1' });
    sheet = setCell(sheet, 'B1', { formula: '=A1+1' });
    sheet = setCell(sheet, 'C1', { value: 5 });

    const graph = buildDependencyGraph(sheet);
    const { cycles } = topoOrderSafe(graph);
    expect(cycles.sort()).toEqual(['A1', 'B1']);

    const recalced = recalcSheet(sheet);
    expect(getCell(recalced, 'A1')?.type).toBe('error');
    expect(getCell(recalced, 'A1')?.value).toBe('#CYCLE!');
    expect(getCell(recalced, 'B1')?.type).toBe('error');
    expect(getCell(recalced, 'B1')?.value).toBe('#CYCLE!');
    // unaffected cell remains
    expect(getCell(recalced, 'C1')).toEqual({ value: 5, type: 'number' });
  });

  it('recalcs in topo order and updates downstream when an input changes', () => {
    let sheet = createWorkbook({ id: 'wb1', sheetName: 'S1' }).sheets[0];
    sheet = setCell(sheet, 'A1', { value: 2 });
    sheet = setCell(sheet, 'A2', { formula: '=A1*3' });   // 6
    sheet = setCell(sheet, 'A3', { formula: '=A2+10' });  // 16
    sheet = setCell(sheet, 'A4', { formula: '=SUM(A1:A3)' });

    const first = recalcSheet(sheet);
    expect(getCell(first, 'A2')?.value).toBe(6);
    expect(getCell(first, 'A3')?.value).toBe(16);
    expect(getCell(first, 'A4')?.value).toBe(24); // 2 + 6 + 16

    // Change upstream input; downstream must update.
    const changed = setCell(first, 'A1', { value: 5 });
    const second = recalcSheet(changed);
    expect(getCell(second, 'A2')?.value).toBe(15);
    expect(getCell(second, 'A3')?.value).toBe(25);
    expect(getCell(second, 'A4')?.value).toBe(45); // 5 + 15 + 25

    // Original recalced sheet remains unchanged (immutability).
    expect(getCell(first, 'A1')?.value).toBe(2);
    expect(getCell(first, 'A3')?.value).toBe(16);
  });

  it('propagates cycle errors to dependents of a cycle', () => {
    let sheet = createWorkbook({ id: 'wb1', sheetName: 'S1' }).sheets[0];
    sheet = setCell(sheet, 'A1', { formula: '=B1+1' });
    sheet = setCell(sheet, 'B1', { formula: '=A1+1' });
    sheet = setCell(sheet, 'C1', { formula: '=A1+1' }); // depends on cycle

    const recalced = recalcSheet(sheet);
    expect(getCell(recalced, 'A1')?.value).toBe('#CYCLE!');
    expect(getCell(recalced, 'B1')?.value).toBe('#CYCLE!');
    expect(getCell(recalced, 'C1')?.value).toBe('#CYCLE!');
    expect(getCell(recalced, 'C1')?.type).toBe('error');
  });
});
