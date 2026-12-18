import React, { useMemo, useRef, useState } from 'react';
import {
  addSheet,
  colIndexToName,
  createWorkbook,
  evaluateSheet,
  getCell,
  setCell,
  type CellData,
  type Sheet,
} from './model';

export type SheetGridProps = {
  rows?: number;
  cols?: number;
  sheetName?: string;
};

function parseDraft(draft: string): CellData {
  const trimmed = draft.trim();
  if (trimmed === '') {
    return { value: '', type: 'string' };
  }
  if (trimmed.startsWith('=')) {
    return { formula: trimmed, type: 'formula' };
  }
  // number literal (simple)
  if (/^[+-]?(\d+(\.\d+)?|\.\d+)$/.test(trimmed)) {
    return { value: Number(trimmed), type: 'number' };
  }
  if (trimmed.toLowerCase() === 'true') return { value: true, type: 'boolean' };
  if (trimmed.toLowerCase() === 'false') return { value: false, type: 'boolean' };
  return { value: draft, type: 'string' };
}

function formatCellValue(cell: CellData | undefined): string {
  if (!cell) return '';
  if (cell.type === 'error') {
    return String(cell.value ?? '#ERROR!');
  }
  if (cell.value === undefined || cell.value === null) {
    return '';
  }
  if (typeof cell.value === 'boolean') return cell.value ? 'TRUE' : 'FALSE';
  return String(cell.value);
}

function rawEditorValue(cell: CellData | undefined): string {
  if (!cell) return '';
  if (cell.formula) return cell.formula;
  if (cell.value === undefined || cell.value === null) return '';
  return String(cell.value);
}

export function SheetGrid({ rows = 8, cols = 6, sheetName = 'Sheet1' }: SheetGridProps) {
  const initialSheet = useMemo(() => {
    const wb = createWorkbook({ sheetName: 'Sheet1' });
    const wb2 =
      sheetName !== 'Sheet1'
        ? addSheet(wb, { name: sheetName, makeActive: true })
        : wb;
    const active = wb2.sheets.find((s) => s.id === wb2.activeSheetId) ?? wb2.sheets[0];
    return evaluateSheet(active);
  }, [sheetName]);

  const [sheet, setSheet] = useState<Sheet>(initialSheet);
  const [editingRef, setEditingRef] = useState<string | null>(null);
  const [draft, setDraft] = useState<string>('');
  const [selectedRef, setSelectedRef] = useState<string>('A1');
  const editingRefGuard = useRef<string | null>(null);

  const colNames = useMemo(() => Array.from({ length: cols }, (_, i) => colIndexToName(i + 1)), [cols]);
  const rowNums = useMemo(() => Array.from({ length: rows }, (_, i) => i + 1), [rows]);

  const commitEdit = (ref: string, nextDraft: string) => {
    if (editingRefGuard.current !== ref) return;
    editingRefGuard.current = null;
    const next = setCell(sheet, ref, parseDraft(nextDraft));
    setSheet(evaluateSheet(next));
    setEditingRef(null);
  };

  const beginEdit = (ref: string) => {
    const cell = getCell(sheet, ref);
    setSelectedRef(ref);
    setEditingRef(ref);
    setDraft(rawEditorValue(cell));
    editingRefGuard.current = ref;
  };

  const cancelEdit = () => {
    editingRefGuard.current = null;
    setEditingRef(null);
    setDraft('');
  };

  const selectedCell = getCell(sheet, selectedRef);

  return (
    <div data-testid="sheet-grid" style={{ display: 'inline-block', fontFamily: 'sans-serif', fontSize: 13 }}>
      <div data-testid="sheet-name" style={{ marginBottom: 4, fontWeight: 600 }}>
        {sheet.name}
      </div>
      <div style={{ marginBottom: 4 }}>
        <span data-testid="sheet-selected-ref" style={{ marginRight: 8, color: '#555' }}>
          {selectedRef}
        </span>
        <span data-testid="sheet-selected-value" style={{ color: '#333' }}>
          {rawEditorValue(selectedCell)}
        </span>
      </div>
      <table data-testid="sheet-table" style={{ borderCollapse: 'collapse', minWidth: cols * 72 }}>
        <thead>
          <tr>
            <th style={{ border: '1px solid #bbb', background: '#f3f3f3', width: 36, padding: '2px 4px' }} />
            {colNames.map((c) => (
              <th
                key={c}
                data-testid={`col-${c}`}
                style={{ border: '1px solid #bbb', background: '#f3f3f3', padding: '2px 4px', minWidth: 72 }}
              >
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rowNums.map((r) => (
            <tr key={r}>
              <th
                data-testid={`row-${r}`}
                style={{ border: '1px solid #bbb', background: '#f3f3f3', padding: '2px 4px', textAlign: 'center' }}
              >
                {r}
              </th>
              {colNames.map((c) => {
                const cellRef = `${c}${r}`;
                const cell = getCell(sheet, cellRef);
                const isEditing = editingRef === cellRef;
                const isSelected = selectedRef === cellRef;
                return (
                  <td
                    key={cellRef}
                    data-testid={`cell-${cellRef}`}
                    style={{
                      border: '1px solid #ccc',
                      padding: 0,
                      minWidth: 72,
                      background: isSelected ? '#eef6ff' : '#fff',
                    }}
                    onClick={() => {
                      if (!isEditing) {
                        setSelectedRef(cellRef);
                      }
                    }}
                    onDoubleClick={() => beginEdit(cellRef)}
                  >
                    {isEditing ? (
                      <input
                        data-testid={`cell-input-${cellRef}`}
                        autoFocus
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        onBlur={() => commitEdit(cellRef, draft)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            commitEdit(cellRef, (e.target as HTMLInputElement).value);
                          } else if (e.key === 'Escape') {
                            e.preventDefault();
                            cancelEdit();
                          }
                        }}
                        style={{
                          width: '100%',
                          boxSizing: 'border-box',
                          border: '2px solid #4a90e2',
                          padding: '2px 4px',
                          font: 'inherit',
                          outline: 'none',
                        }}
                      />
                    ) : (
                      <div
                        data-testid={`cell-display-${cellRef}`}
                        style={{ padding: '2px 4px', minHeight: 20, cursor: 'default' }}
                      >
                        {formatCellValue(cell)}
                      </div>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default SheetGrid;
