export type NodeId = string;

export type Mark = Record<string, unknown>;

export type Run = {
  id: NodeId;
  type: 'run';
  text: string;
  marks?: Mark[];
  attrs?: Record<string, unknown>;
};

export type Paragraph = {
  id: NodeId;
  type: 'paragraph';
  runs: Run[];
  attrs?: Record<string, unknown>;
};

export type TableCell = {
  id: NodeId;
  type: 'tableCell';
  blocks: Block[];
  attrs?: Record<string, unknown>;
};

export type TableRow = {
  id: NodeId;
  type: 'tableRow';
  cells: TableCell[];
  attrs?: Record<string, unknown>;
};

export type Table = {
  id: NodeId;
  type: 'table';
  rows: TableRow[];
  attrs?: Record<string, unknown>;
};

export type Block = Paragraph | Table;

export type Section = {
  id: NodeId;
  type: 'section';
  blocks: Block[];
  attrs?: Record<string, unknown>;
};

export type FlowDocument = {
  id: NodeId;
  type: 'document';
  sections: Section[];
  attrs?: Record<string, unknown>;
};

function defaultId(prefix: string): NodeId {
  const g = globalThis as unknown as { crypto?: { randomUUID?: () => string } };
  if (g.crypto?.randomUUID) return `${prefix}_${g.crypto.randomUUID()}`;
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function cloneMarks(marks: Mark[] | undefined): Mark[] | undefined {
  return marks ? marks.map((m) => ({ ...m })) : undefined;
}

function cloneAttrs(attrs: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  return attrs ? { ...attrs } : undefined;
}

function cloneRun(run: Run): Run {
  return {
    id: run.id,
    type: 'run',
    text: run.text,
    ...(run.marks ? { marks: cloneMarks(run.marks) } : {}),
    ...(run.attrs ? { attrs: cloneAttrs(run.attrs) } : {}),
  };
}

export function createRun(
  text: string,
  opts?: { id?: NodeId; marks?: Mark[]; attrs?: Record<string, unknown> },
): Run {
  return {
    id: opts?.id ?? defaultId('run'),
    type: 'run',
    text,
    ...(opts?.marks ? { marks: opts.marks.map((m) => ({ ...m })) } : {}),
    ...(opts?.attrs ? { attrs: { ...opts.attrs } } : {}),
  };
}

export function createParagraph(
  runs: Run[] = [],
  opts?: { id?: NodeId; attrs?: Record<string, unknown> },
): Paragraph {
  return {
    id: opts?.id ?? defaultId('para'),
    type: 'paragraph',
    runs: runs.map(cloneRun),
    ...(opts?.attrs ? { attrs: { ...opts.attrs } } : {}),
  };
}

export function getPlainText(paragraph: Paragraph): string {
  return paragraph.runs.map((r) => r.text).join('');
}

type RunSlice = { runIndex: number; offsetInRun: number };

function locateOffset(runs: Run[], offset: number): RunSlice {
  if (offset < 0) throw new Error(`Offset out of range: ${offset}`);
  let remaining = offset;
  for (let i = 0; i < runs.length; i++) {
    const len = runs[i].text.length;
    if (remaining <= len) return { runIndex: i, offsetInRun: remaining };
    remaining -= len;
  }
  if (remaining === 0 && runs.length > 0) {
    const last = runs.length - 1;
    return { runIndex: last, offsetInRun: runs[last].text.length };
  }
  // Empty paragraph case: offset 0 is valid.
  if (runs.length === 0 && offset === 0) return { runIndex: 0, offsetInRun: 0 };
  throw new Error(`Offset out of range: ${offset}`);
}

function normalizeRuns(runs: Run[]): Run[] {
  // Keep at least one run so paragraph stays editable/representable.
  if (runs.length === 0) return [createRun('')];
  return runs;
}

export function applyTextRangeReplace(
  paragraph: Paragraph,
  start: number,
  end: number,
  replacement: string,
): Paragraph {
  const text = getPlainText(paragraph);
  if (start < 0 || end < start || end > text.length) {
    throw new Error(`Invalid range [${start}, ${end}] for text length ${text.length}`);
  }

  // Empty paragraph: only [0,0] is valid (checked above).
  if (paragraph.runs.length === 0) {
    return {
      ...createParagraph([createRun(replacement)], { id: paragraph.id, attrs: cloneAttrs(paragraph.attrs) }),
    };
  }

  const startLoc = locateOffset(paragraph.runs, start);
  const endLoc = locateOffset(paragraph.runs, end);

  const nextRuns: Run[] = [];

  for (let i = 0; i < paragraph.runs.length; i++) {
    const run = paragraph.runs[i];
    if (i < startLoc.runIndex || i > endLoc.runIndex) {
      nextRuns.push(cloneRun(run));
      continue;
    }

    if (i === startLoc.runIndex && i === endLoc.runIndex) {
      const before = run.text.slice(0, startLoc.offsetInRun);
      const after = run.text.slice(endLoc.offsetInRun);
      nextRuns.push({
        ...cloneRun(run),
        text: before + replacement + after,
      });
      continue;
    }

    if (i === startLoc.runIndex) {
      const before = run.text.slice(0, startLoc.offsetInRun);
      nextRuns.push({
        ...cloneRun(run),
        text: before + replacement,
      });
      continue;
    }

    if (i === endLoc.runIndex) {
      const after = run.text.slice(endLoc.offsetInRun);
      // Drop the replaced prefix of this run; keep the suffix as a run preserving its marks.
      if (after.length > 0 || (startLoc.runIndex === endLoc.runIndex)) {
        nextRuns.push({ ...cloneRun(run), text: after });
      } else {
        // Suffix empty: keep an empty run only if it's the sole survivor later; drop here.
        // We'll normalize after.
      }
      continue;
    }

    // Middle run fully inside replacement range: drop it.
  }

  // Remove empty runs produced by full-range deletions, but keep structural empties when needed.
  const compacted = nextRuns.filter((r) => r.text.length > 0);
  const finalRuns = compacted.length > 0 ? compacted : [nextRuns[0] ?? createRun('')];

  return {
    id: paragraph.id,
    type: 'paragraph',
    runs: normalizeRuns(finalRuns),
    ...(paragraph.attrs ? { attrs: cloneAttrs(paragraph.attrs) } : {}),
  };
}

export function splitParagraph(
  paragraph: Paragraph,
  offset: number,
  newParagraphId?: NodeId,
): [Paragraph, Paragraph] {
  const text = getPlainText(paragraph);
  if (offset < 0 || offset > text.length) {
    throw new Error(`Invalid split offset ${offset} for text length ${text.length}`);
  }

  if (paragraph.runs.length === 0) {
    const left: Paragraph = {
      id: paragraph.id,
      type: 'paragraph',
      runs: [createRun('')],
      ...(paragraph.attrs ? { attrs: cloneAttrs(paragraph.attrs) } : {}),
    };
    const right: Paragraph = {
      id: newParagraphId ?? defaultId('para'),
      type: 'paragraph',
      runs: [createRun('')],
      ...(paragraph.attrs ? { attrs: cloneAttrs(paragraph.attrs) } : {}),
    };
    return [left, right];
  }

  const loc = locateOffset(paragraph.runs, offset);
  const leftRuns: Run[] = [];
  const rightRuns: Run[] = [];

  for (let i = 0; i < paragraph.runs.length; i++) {
    const run = paragraph.runs[i];
    if (i < loc.runIndex) {
      leftRuns.push(cloneRun(run));
      continue;
    }
    if (i > loc.runIndex) {
      rightRuns.push(cloneRun(run));
      continue;
    }
    const before = run.text.slice(0, loc.offsetInRun);
    const after = run.text.slice(loc.offsetInRun);
    if (loc.offsetInRun === 0) {
      // Boundary at run start: whole run goes right, preserve its id.
      rightRuns.push(cloneRun(run));
    } else if (loc.offsetInRun === run.text.length) {
      // Boundary at run end: whole run goes left, preserve its id.
      leftRuns.push(cloneRun(run));
    } else {
      // True split inside run: keep original run id on the left; give right piece a fresh id.
      leftRuns.push({ ...cloneRun(run), text: before });
      rightRuns.push({ ...cloneRun(run), id: defaultId('run'), text: after });
    }
  }

  const leftFiltered = leftRuns.filter((r) => r.text.length > 0);
  const rightFiltered = rightRuns.filter((r) => r.text.length > 0);

  const left: Paragraph = {
    id: paragraph.id,
    type: 'paragraph',
    runs: leftFiltered.length > 0 ? leftFiltered : [leftRuns[0] ? { ...leftRuns[0], text: '' } : createRun('')],
    ...(paragraph.attrs ? { attrs: cloneAttrs(paragraph.attrs) } : {}),
  };
  const right: Paragraph = {
    id: newParagraphId ?? defaultId('para'),
    type: 'paragraph',
    runs: rightFiltered.length > 0 ? rightFiltered : [rightRuns[0] ? { ...rightRuns[0], text: '' } : createRun('')],
    ...(paragraph.attrs ? { attrs: cloneAttrs(paragraph.attrs) } : {}),
  };

  return [left, right];
}

export function insertBlockAfter(
  section: Section,
  afterBlockId: NodeId | null,
  block: Block,
): Section {
  const blocks = section.blocks.map(cloneBlock);
  const newBlock = cloneBlock(block);

  if (afterBlockId === null) {
    return {
      id: section.id,
      type: 'section',
      blocks: [newBlock, ...blocks],
      ...(section.attrs ? { attrs: cloneAttrs(section.attrs) } : {}),
    };
  }

  const idx = blocks.findIndex((b) => b.id === afterBlockId);
  if (idx === -1) throw new Error(`Block not found: ${afterBlockId}`);
  blocks.splice(idx + 1, 0, newBlock);

  return {
    id: section.id,
    type: 'section',
    blocks,
    ...(section.attrs ? { attrs: cloneAttrs(section.attrs) } : {}),
  };
}

function cloneTableCell(cell: TableCell): TableCell {
  return {
    id: cell.id,
    type: 'tableCell',
    blocks: cell.blocks.map(cloneBlock),
    ...(cell.attrs ? { attrs: cloneAttrs(cell.attrs) } : {}),
  };
}

function cloneTableRow(row: TableRow): TableRow {
  return {
    id: row.id,
    type: 'tableRow',
    cells: row.cells.map(cloneTableCell),
    ...(row.attrs ? { attrs: cloneAttrs(row.attrs) } : {}),
  };
}

function cloneTable(table: Table): Table {
  return {
    id: table.id,
    type: 'table',
    rows: table.rows.map(cloneTableRow),
    ...(table.attrs ? { attrs: cloneAttrs(table.attrs) } : {}),
  };
}

function cloneBlock(block: Block): Block {
  if (block.type === 'paragraph') {
    return {
      id: block.id,
      type: 'paragraph',
      runs: block.runs.map(cloneRun),
      ...(block.attrs ? { attrs: cloneAttrs(block.attrs) } : {}),
    };
  }
  return cloneTable(block);
}


