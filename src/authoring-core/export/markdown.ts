import type { UdmDocument, UdmNode } from '../core-model/types';


function fnv1a(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  // unsigned 32-bit hex
  return (hash >>> 0).toString(16).padStart(8, '0');
}

type IdGen = () => string;

function makeIdGen(docId: string): IdGen {
  const prefix = `n_${fnv1a(docId)}`;
  let seq = 0;
  return () => {
    seq += 1;
    return `${prefix}_${String(seq).padStart(4, '0')}`;
  };
}

function makeNode(id: string, type: string, props: Partial<UdmNode> = {}): UdmNode {
  return {
    id,
    type,
    children: [],
    attrs: {},
    ...props,
  };
}

function pushChild(doc: UdmDocument, parentId: string, child: UdmNode): void {
  doc.nodes[child.id] = child;
  child.parent = parentId;
  const parent = doc.nodes[parentId];
  if (!parent) throw new Error(`Parent not found: ${parentId}`);
  parent.children = [...(parent.children ?? []), child.id];
}

function addTextRun(doc: UdmDocument, parent: UdmNode, nextId: IdGen, text: string): void {
  const run: UdmNode = makeNode(nextId(), 'textRun', {
    parent: parent.id,
    children: [],
    text,
    attrs: {},
  });
  doc.nodes[run.id] = run;
  parent.children = [...(parent.children ?? []), run.id];
  // Also keep text on paragraph for convenience/compat with other code
  if (typeof parent.text === 'string') {
    parent.text = parent.text + text;
  } else {
    parent.text = text;
  }
}

function parseHeading(line: string): { level: number; text: string } | null {
  const m = line.match(/^(#{1,6})\s+(.*)$/);
  if (!m) return null;
  return { level: m[1].length, text: m[2].trimEnd() };
}

function parseListItem(line: string): { ordered: boolean; text: string; level: number } | null {
  const m = line.match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
  if (!m) return null;
  const indent = m[1].replace(/\t/g, '  ').length;
  const level = Math.floor(indent / 2);
  const marker = m[2];
  const ordered = /^\d+\.$/.test(marker);
  return { ordered, text: m[3], level };
}

function parseFence(line: string): { fence: string; info: string } | null {
  const m = line.match(/^(`{3,}|~{3,})(.*)$/);
  if (!m) return null;
  return { fence: m[1], info: m[2].trim() };
}

function parseMathFenceInline(line: string): string | null {
  // $$ latex $$ on a single line
  const m = line.match(/^\$\$\s*(.*)\s*\$\$\s*$/);
  if (m) return m[1].trim();
  return null;
}

function isTableSeparator(line: string): boolean {
  return /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line.trim());
}

function parseTableRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  return s.split('|').map((c) => c.trim().replace(/\\\|/g, '|'));
}

function isTableRow(line: string): boolean {
  const t = line.trim();
  return t.startsWith('|') && t.includes('|', 1);
}

export function markdownToUdm(markdown: string, docId: string): UdmDocument {
  const nextId = makeIdGen(docId);
  const rootId = nextId();
  const doc: UdmDocument = {
    schemaVersion: 'udm@1.0.0',
    documentId: docId,
    rootId,
    locale: 'en',
    direction: 'auto',
    nodes: {},
    assets: {},
    compute: { nodes: [], edges: [] },
    provenance: { entries: {} },
  };

  const root = makeNode(rootId, 'document', { parent: null, children: [], attrs: {} });
  doc.nodes[rootId] = root;

  // Normalize line endings
  const src = markdown.replace(/\r\n?/g, '\n');
  const lines = src.split('\n');

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    // Skip blank lines
    if (line.trim() === '') {
      i += 1;
      continue;
    }

    // Fenced math $$ ... $$ (multi-line or single-line)
    const inlineMath = parseMathFenceInline(line);
    if (inlineMath !== null) {
      const eq = makeNode(nextId(), 'equation', {
        attrs: { latex: inlineMath },
        text: inlineMath,
        children: [],
      });
      pushChild(doc, rootId, eq);
      i += 1;
      continue;
    }

    if (line.trim() === '$$') {
      i += 1;
      const mathLines: string[] = [];
      while (i < lines.length && lines[i].trim() !== '$$') {
        mathLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length && lines[i].trim() === '$$') i += 1; // consume closing $$
      const latex = mathLines.join('\n').trim();
      const eq = makeNode(nextId(), 'equation', {
        attrs: { latex },
        text: latex,
        children: [],
      });
      pushChild(doc, rootId, eq);
      continue;
    }

    // Fenced code block (treat as paragraph text, minimal parser)
    const fence = parseFence(line);
    if (fence) {
      i += 1;
      const codeLines: string[] = [];
      while (i < lines.length && !lines[i].startsWith(fence.fence)) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1; // closing fence
      // If it's a math fence like ```math, treat as equation
      if (fence.info === 'math' || fence.info === 'latex') {
        const latex = codeLines.join('\n').trim();
        const eq = makeNode(nextId(), 'equation', {
          attrs: { latex },
          text: latex,
          children: [],
        });
        pushChild(doc, rootId, eq);
      } else {
        const para = makeNode(nextId(), 'paragraph', { attrs: {}, children: [] });
        pushChild(doc, rootId, para);
        addTextRun(doc, para, nextId, codeLines.join('\n'));
      }
      continue;
    }

    // Heading
    const heading = parseHeading(line);
    if (heading) {
      const para = makeNode(nextId(), 'paragraph', {
        attrs: { level: heading.level },
        children: [],
      });
      pushChild(doc, rootId, para);
      addTextRun(doc, para, nextId, heading.text);
      i += 1;
      continue;
    }

    // Table
    if (isTableRow(line) && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headerCells = parseTableRow(line);
      i += 2; // skip header and separator
      const bodyRows: string[][] = [];
      while (i < lines.length && isTableRow(lines[i])) {
        bodyRows.push(parseTableRow(lines[i]));
        i += 1;
      }
      const table = makeNode(nextId(), 'table', { attrs: {}, children: [] });
      pushChild(doc, rootId, table);

      const allRows = [headerCells, ...bodyRows];
      for (const rowCells of allRows) {
        const row = makeNode(nextId(), 'tableRow', { parent: table.id, attrs: {}, children: [] });
        doc.nodes[row.id] = row;
        table.children = [...(table.children ?? []), row.id];
        row.parent = table.id;
        for (const cellText of rowCells) {
          const cell = makeNode(nextId(), 'tableCell', { parent: row.id, attrs: {}, children: [] });
          doc.nodes[cell.id] = cell;
          row.children = [...(row.children ?? []), cell.id];
          cell.parent = row.id;
          const para = makeNode(nextId(), 'paragraph', { parent: cell.id, attrs: {}, children: [] });
          doc.nodes[para.id] = para;
          cell.children = [...(cell.children ?? []), para.id];
          para.parent = cell.id;
          addTextRun(doc, para, nextId, cellText);
        }
      }
      continue;
    }

    // List item
    const li = parseListItem(line);
    if (li) {
      // consume contiguous list items
      while (i < lines.length) {
        const cur = parseListItem(lines[i]);
        if (!cur) break;
        const para = makeNode(nextId(), 'paragraph', {
          attrs: {
            list: cur.ordered ? 'ordered' : 'bullet',
            listLevel: cur.level,
          },
          children: [],
        });
        pushChild(doc, rootId, para);
        addTextRun(doc, para, nextId, cur.text);
        i += 1;
        // allow blank line to end list (will be handled by outer loop)
        if (i < lines.length && lines[i].trim() === '') break;
      }
      continue;
    }

    // Paragraph: consume contiguous non-special lines
    const paraLines: string[] = [];
    while (i < lines.length) {
      const l = lines[i];
      if (l.trim() === '') break;
      if (parseHeading(l)) break;
      if (parseListItem(l)) break;
      if (parseMathFenceInline(l) !== null) break;
      if (l.trim() === '$$') break;
      if (parseFence(l)) break;
      if (isTableRow(l) && i + 1 < lines.length && isTableSeparator(lines[i + 1])) break;
      paraLines.push(l);
      i += 1;
    }
    if (paraLines.length > 0) {
      const para = makeNode(nextId(), 'paragraph', { attrs: {}, children: [] });
      pushChild(doc, rootId, para);
      addTextRun(doc, para, nextId, paraLines.join('\n').trimEnd());
    }
  }

  return doc;
}
export function udmToMarkdown(doc: UdmDocument): string {
  const root = doc.nodes[doc.rootId];
  if (!root) return '';
  const lines: string[] = [];
  const children = root.children ?? [];

  for (const id of children) {
    const node = doc.nodes[id];
    if (!node) continue;

    if (node.type === 'equation') {
      const latex = (node.attrs?.latex as string) || node.text || '';
      lines.push(`$$ ${latex.trim()} $$`);
      lines.push('');
      continue;
    }

    if (node.type === 'table') {
      const rows: string[][] = [];
      for (const rowId of node.children ?? []) {
        const row = doc.nodes[rowId];
        if (!row) continue;
        const cells: string[] = [];
        for (const cellId of row.children ?? []) {
          const cell = doc.nodes[cellId];
          if (!cell) continue;
          // extract text from cell
          let txt = cell.text ?? '';
          for (const cid of cell.children ?? []) {
            const c = doc.nodes[cid];
            if (c?.text) { txt = c.text; break; }
            if (c?.children) {
              for (const gcid of c.children ?? []) { const gc = doc.nodes[gcid]; if (gc?.text) { txt = gc.text; break; } }
            }
          }
          cells.push(txt.replace(/\|/g, '\\|').trim());
        }
        if (cells.length) rows.push(cells);
      }
      if (rows.length > 0) {
        const colCount = Math.max(...rows.map(r => r.length));
        const norm = rows.map(r => { const c=r.slice(); while(c.length<colCount) c.push(''); return c; });
        lines.push(`| ${norm[0].join(' | ')} |`);
        lines.push(`| ${norm[0].map(() => '---').join(' | ')} |`);
        for (const row of norm.slice(1)) lines.push(`| ${row.join(' | ')} |`);
        lines.push('');
      }
      continue;
    }

    if (node.type === 'paragraph' || node.type === 'heading' || node.type === 'listItem') {
      const level = (node.attrs?.level ?? node.attrs?.headingLevel) as number | undefined;
      const text = node.text ?? (() => {
        for (const cid of node.children ?? []) { const c = doc.nodes[cid]; if (c?.text) return c.text; }
        return '';
      })();
      const list = node.attrs?.list as string | undefined;
      if (typeof level === 'number' && level >= 1) {
        lines.push(`${'#'.repeat(Math.min(6, Math.max(1, level)))} ${text}`);
      } else if (list === 'bullet' || list === 'ul') {
        lines.push(`- ${text}`);
      } else if (list === 'ordered' || list === 'ol' || list === 'numbered') {
        lines.push(`1. ${text}`);
      } else {
        lines.push(text);
      }
      lines.push('');
      continue;
    }
  }

  return lines.join('\n').trimEnd() + '\n';
}
