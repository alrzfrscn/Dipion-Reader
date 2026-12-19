export type CellValue = number | string | boolean | null | undefined;
export type CellGetter = (ref: string) => CellValue;
export type FormulaResult = { value: number | string | boolean; error?: string };

type Token =
  | { type: 'number'; value: number }
  | { type: 'string'; value: string }
  | { type: 'ident'; value: string }
  | { type: 'op'; value: string }
  | { type: 'lparen' }
  | { type: 'rparen' }
  | { type: 'comma' }
  | { type: 'colon' }
  | { type: 'eof' };

class FormulaError extends Error {
  code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i++;
      continue;
    }
    if ((ch >= '0' && ch <= '9') || (ch === '.' && i + 1 < src.length && src[i + 1] >= '0' && src[i + 1] <= '9')) {
      let j = i;
      let dot = false;
      while (j < src.length) {
        const c = src[j];
        if (c === '.') {
          if (dot) break;
          dot = true;
          j++;
          continue;
        }
        if (c < '0' || c > '9') break;
        j++;
      }
      tokens.push({ type: 'number', value: Number(src.slice(i, j)) });
      i = j;
      continue;
    }
    if ((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || ch === '_' || ch === '$') {
      let j = i;
      while (j < src.length) {
        const c = src[j];
        if ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c === '_' || c === '$') {
          j++;
        } else {
          break;
        }
      }
      tokens.push({ type: 'ident', value: src.slice(i, j).replace(/\$/g, '').toUpperCase() });
      i = j;
      continue;
    }
    if (ch === '(') { tokens.push({ type: 'lparen' }); i++; continue; }
    if (ch === ')') { tokens.push({ type: 'rparen' }); i++; continue; }
    if (ch === ',') { tokens.push({ type: 'comma' }); i++; continue; }
    if (ch === ':') { tokens.push({ type: 'colon' }); i++; continue; }
    if (ch === '"') {
      let j = i + 1;
      let out = '';
      let closed = false;
      while (j < src.length) {
        const c = src[j];
        if (c === '"') {
          if (src[j + 1] === '"') { out += '"'; j += 2; continue; }
          j++;
          closed = true;
          break;
        }
        out += c;
        j++;
      }
      if (!closed) throw new FormulaError('#ERROR!');
      tokens.push({ type: 'string', value: out });
      i = j;
      continue;
    }
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/') { tokens.push({ type: 'op', value: ch }); i++; continue; }
    if (ch === '<' || ch === '>' || ch === '=') {
      const next = src[i + 1];
      if ((ch === '<' && (next === '>' || next === '=')) || (ch === '>' && next === '=')) {
        tokens.push({ type: 'op', value: ch + next });
        i += 2;
        continue;
      }
      tokens.push({ type: 'op', value: ch });
      i++;
      continue;
    }
    throw new FormulaError('#ERROR!');
  }
  tokens.push({ type: 'eof' });
  return tokens;
}

type Value = number | string | boolean;
type Arg = Value | Value[];
type RawArg = CellValue | CellValue[];

function isCellRef(s: string): boolean {
  return /^[A-Z]+[0-9]+$/.test(s);
}

function parseCellRef(ref: string): { col: number; row: number } {
  const m = /^([A-Z]+)([0-9]+)$/.exec(ref);
  if (!m) throw new FormulaError('#REF!');
  let col = 0;
  for (let i = 0; i < m[1].length; i++) {
    col = col * 26 + (m[1].charCodeAt(i) - 64);
  }
  return { col, row: parseInt(m[2], 10) };
}

function colToLetters(col: number): string {
  let s = '';
  let n = col;
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function expandRange(start: string, end: string): string[] {
  const a = parseCellRef(start);
  const b = parseCellRef(end);
  const colMin = Math.min(a.col, b.col);
  const colMax = Math.max(a.col, b.col);
  const rowMin = Math.min(a.row, b.row);
  const rowMax = Math.max(a.row, b.row);
  const out: string[] = [];
  for (let r = rowMin; r <= rowMax; r++) {
    for (let c = colMin; c <= colMax; c++) {
      out.push(`${colToLetters(c)}${r}`);
    }
  }
  return out;
}

function toNumber(v: Value): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v === '') return 0;
  const n = Number(v);
  if (Number.isNaN(n)) throw new FormulaError('#VALUE!');
  return n;
}

function flattenArgs(args: Arg[]): Value[] {
  const out: Value[] = [];
  for (const a of args) {
    if (Array.isArray(a)) out.push(...a);
    else out.push(a);
  }
  return out;
}

function flattenRawArgs(args: RawArg[]): CellValue[] {
  const out: CellValue[] = [];
  for (const a of args) {
    if (Array.isArray(a)) out.push(...a);
    else out.push(a);
  }
  return out;
}

function coerceCellValue(raw: CellValue): Value {
  if (raw === null || raw === undefined || raw === '') return 0;
  if (typeof raw === 'number') return raw;
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed === '') return 0;
    const n = Number(trimmed);
    if (!Number.isNaN(n) && /^[-+]?(\d+(\.\d*)?|\.\d+)$/.test(trimmed)) return n;
    return raw;
  }
  return 0;
}

type Criteria = { op: '=' | '<>' | '<' | '>' | '<=' | '>='; value: Value };

function parseCriteria(raw: Value): Criteria {
  if (typeof raw === 'number' || typeof raw === 'boolean') return { op: '=', value: raw };
  const s = String(raw);
  const m = /^(<=|>=|<>|<|>|=)(.*)$/.exec(s);
  if (m) {
    const op = m[1] as Criteria['op'];
    const rest = m[2].trim();
    const n = Number(rest);
    const value: Value = rest !== '' && !Number.isNaN(n) && /^[-+]?(\d+(\.\d*)?|\.\d+)$/.test(rest) ? n : rest;
    return { op, value };
  }
  return { op: '=', value: s };
}

function matchesCriteria(v: Value, crit: Criteria): boolean {
  // Use same comparison semantics as compare().
  const left = v;
  const right = crit.value;
  const ln = typeof left === 'boolean' ? (left ? 1 : 0) : left;
  const rn = typeof right === 'boolean' ? (right ? 1 : 0) : right;
  let cmp: number;
  if (typeof ln === 'number' && typeof rn === 'number') {
    cmp = ln === rn ? 0 : ln < rn ? -1 : 1;
  } else if (typeof ln === 'string' && typeof rn === 'string') {
    const a = ln.toUpperCase();
    const b = rn.toUpperCase();
    cmp = a === b ? 0 : a < b ? -1 : 1;
  } else {
    const a = toNumber(ln as Value);
    const b = toNumber(rn as Value);
    cmp = a === b ? 0 : a < b ? -1 : 1;
  }
  switch (crit.op) {
    case '=': return cmp === 0;
    case '<>': return cmp !== 0;
    case '<': return cmp < 0;
    case '>': return cmp > 0;
    case '<=': return cmp <= 0;
    case '>=': return cmp >= 0;
  }
}

class Parser {
  private tokens: Token[];
  private pos = 0;
  private getCell: CellGetter;

  constructor(tokens: Token[], getCell: CellGetter) {
    this.tokens = tokens;
    this.getCell = getCell;
  }

  private peek(): Token {
    return this.tokens[this.pos] ?? { type: 'eof' };
  }

  private consume(): Token {
    const t = this.tokens[this.pos] ?? { type: 'eof' };
    this.pos++;
    return t;
  }

  private expect(type: Token['type']): Token {
    const t = this.consume();
    if (t.type !== type) throw new FormulaError('#ERROR!');
    return t;
  }

  parse(): Value {
    const v = this.parseComparison();
    if (this.peek().type !== 'eof') throw new FormulaError('#ERROR!');
    return v;
  }

  private parseComparison(): Value {
    let left = this.parseAddSub();
    while (true) {
      const t = this.peek();
      if (t.type === 'op' && (t.value === '=' || t.value === '<>' || t.value === '<' || t.value === '>' || t.value === '<=' || t.value === '>=')) {
        this.consume();
        const right = this.parseAddSub();
        left = this.compare(left, t.value, right);
        continue;
      }
      break;
    }
    return left;
  }

  private compare(left: Value, op: string, right: Value): boolean {
    // numeric comparison when both numeric-like
    const ln = typeof left === 'boolean' ? (left ? 1 : 0) : left;
    const rn = typeof right === 'boolean' ? (right ? 1 : 0) : right;
    let cmp: number;
    if (typeof ln === 'number' && typeof rn === 'number') {
      cmp = ln === rn ? 0 : ln < rn ? -1 : 1;
    } else if (typeof ln === 'string' && typeof rn === 'string') {
      const a = ln.toUpperCase();
      const b = rn.toUpperCase();
      cmp = a === b ? 0 : a < b ? -1 : 1;
    } else {
      // mixed: try numeric
      const a = toNumber(ln as Value);
      const b = toNumber(rn as Value);
      cmp = a === b ? 0 : a < b ? -1 : 1;
    }
    switch (op) {
      case '=': return cmp === 0;
      case '<>': return cmp !== 0;
      case '<': return cmp < 0;
      case '>': return cmp > 0;
      case '<=': return cmp <= 0;
      case '>=': return cmp >= 0;
      default: throw new FormulaError('#ERROR!');
    }
  }

  private parseAddSub(): Value {
    let left = this.parseMulDiv();
    while (true) {
      const t = this.peek();
      if (t.type === 'op' && (t.value === '+' || t.value === '-')) {
        this.consume();
        const right = this.parseMulDiv();
        const a = toNumber(left);
        const b = toNumber(right);
        left = t.value === '+' ? a + b : a - b;
        continue;
      }
      break;
    }
    return left;
  }

  private parseMulDiv(): Value {
    let left = this.parseUnary();
    while (true) {
      const t = this.peek();
      if (t.type === 'op' && (t.value === '*' || t.value === '/')) {
        this.consume();
        const right = this.parseUnary();
        const a = toNumber(left);
        const b = toNumber(right);
        if (t.value === '/') {
          if (b === 0) throw new FormulaError('#DIV/0!');
          left = a / b;
        } else {
          left = a * b;
        }
        continue;
      }
      break;
    }
    return left;
  }

  private parseUnary(): Value {
    const t = this.peek();
    if (t.type === 'op' && (t.value === '+' || t.value === '-')) {
      this.consume();
      const v = this.parseUnary();
      const n = toNumber(v);
      return t.value === '-' ? -n : n;
    }
    return this.parsePrimary();
  }

  private parsePrimary(): Value {
    const t = this.peek();
    if (t.type === 'number') {
      this.consume();
      return t.value;
    }
    if (t.type === 'string') {
      this.consume();
      return t.value;
    }
    if (t.type === 'ident') {
      return this.parseIdentOrFunction();
    }
    if (t.type === 'lparen') {
      this.consume();
      const v = this.parseComparison();
      this.expect('rparen');
      return v;
    }
    throw new FormulaError('#ERROR!');
  }

  private parseIdentOrFunction(): Value {
    const t = this.consume() as { type: 'ident'; value: string };
    const name = t.value;

    if (this.peek().type === 'lparen') {
      return this.parseFunctionCall(name);
    }

    // bare identifier: TRUE/FALSE or cell ref
    if (name === 'TRUE') return true;
    if (name === 'FALSE') return false;
    if (isCellRef(name)) {
      return coerceCellValue(this.getCell(name));
    }
    // unknown name treated as 0? better be safe: unknown identifier is an error, but unknown CELL is 0.
    // "unknown cell returns 0" per spec - so a cell ref that is unknown returns 0 via getter.
    // A non-cell ident is an error.
    throw new FormulaError('#NAME?');
  }

  private parseFunctionCall(name: string): Value {
    this.expect('lparen');
    const upper = name.toUpperCase();
    // COUNT/COUNTA need raw cell emptiness semantics for ranges.
    if (upper === 'COUNT' || upper === 'COUNTA') {
      const rawArgs = this.parseArgsRaw();
      this.expect('rparen');
      const vals = flattenRawArgs(rawArgs);
      if (upper === 'COUNTA') {
        return vals.filter((v) => v !== null && v !== undefined && v !== '').length;
      }
      return vals.filter((v) => typeof v === 'number' && Number.isFinite(v)).length;
    }

    if (upper === 'IFERROR') {
      // First arg may throw FormulaError; capture it and resync to the comma.
      let first: Value;
      let hadError = false;
      const argStart = this.pos;
      try {
        const parsed = this.parseArg();
        if (Array.isArray(parsed)) {
          // Per-element errors are not modelled: an array first arg takes the fallback.
          hadError = true;
          first = 0;
        } else {
          first = parsed;
        }
      } catch (e) {
        if (!(e instanceof FormulaError)) throw e;
        hadError = true;
        first = 0;
        this.pos = argStart;
        this.skipToArgEnd();
      }
      if (this.peek().type !== 'comma') throw new FormulaError('#ERROR!');
      this.consume(); // comma
      const fallbackArg = this.parseArg();
      this.expect('rparen');
      const fallback: Value = Array.isArray(fallbackArg) ? (() => { throw new FormulaError('#VALUE!'); })() : fallbackArg;
      if (hadError) return fallback;
      return first;
    }

    const args = this.parseArgs();
    this.expect('rparen');

    switch (upper) {
      case 'SUM':
        return flattenArgs(args).reduce<number>((acc, v) => acc + toNumber(v), 0);
      case 'AVERAGE': {
        const vals = flattenArgs(args);
        if (vals.length === 0) throw new FormulaError('#DIV/0!');
        return vals.reduce<number>((acc, v) => acc + toNumber(v), 0) / vals.length;
      }
      case 'MIN': {
        const vals = flattenArgs(args).map(toNumber);
        if (vals.length === 0) return 0;
        return Math.min(...vals);
      }
      case 'MAX': {
        const vals = flattenArgs(args).map(toNumber);
        if (vals.length === 0) return 0;
        return Math.max(...vals);
      }
      case 'ABS': {
        if (args.length !== 1 || Array.isArray(args[0])) throw new FormulaError('#ERROR!');
        return Math.abs(toNumber(args[0]));
      }
      case 'ROUND': {
        if (args.length !== 2 || Array.isArray(args[0]) || Array.isArray(args[1])) throw new FormulaError('#ERROR!');
        const n = toNumber(args[0]);
        const digits = Math.trunc(toNumber(args[1]));
        const factor = 10 ** digits;
        // Standard ROUND (half away from zero) to match spreadsheet expectations.
        const scaled = n * factor;
        const rounded = scaled >= 0 ? Math.round(scaled) : -Math.round(-scaled);
        return rounded / factor;
      }
      case 'LEN': {
        if (args.length !== 1 || Array.isArray(args[0])) throw new FormulaError('#ERROR!');
        return String(args[0]).length;
      }
      case 'TRIM': {
        if (args.length !== 1 || Array.isArray(args[0])) throw new FormulaError('#ERROR!');
        return String(args[0]).trim().replace(/\s+/g, ' ');
      }
      case 'LOWER': {
        if (args.length !== 1 || Array.isArray(args[0])) throw new FormulaError('#ERROR!');
        return String(args[0]).toLowerCase();
      }
      case 'UPPER': {
        if (args.length !== 1 || Array.isArray(args[0])) throw new FormulaError('#ERROR!');
        return String(args[0]).toUpperCase();
      }
      case 'CONCAT':
      case 'CONCATENATE': {
        if (args.length < 1) throw new FormulaError('#ERROR!');
        return flattenArgs(args).map((v) => String(v)).join('');
      }
      case 'LEFT': {
        if (args.length < 1 || args.length > 2 || Array.isArray(args[0])) throw new FormulaError('#ERROR!');
        const countArg = args.length === 2 ? args[1] : 1;
        if (Array.isArray(countArg)) throw new FormulaError('#ERROR!');
        const text = String(args[0] as Value);
        const n = Math.trunc(toNumber(countArg));
        if (n < 0) throw new FormulaError('#VALUE!');
        return text.slice(0, n);
      }
      case 'RIGHT': {
        if (args.length < 1 || args.length > 2 || Array.isArray(args[0])) throw new FormulaError('#ERROR!');
        const countArg = args.length === 2 ? args[1] : 1;
        if (Array.isArray(countArg)) throw new FormulaError('#ERROR!');
        const text = String(args[0] as Value);
        const n = Math.trunc(toNumber(countArg));
        if (n < 0) throw new FormulaError('#VALUE!');
        return n === 0 ? '' : text.slice(text.length - n);
      }
      case 'MID': {
        if (args.length !== 3 || Array.isArray(args[0]) || Array.isArray(args[1]) || Array.isArray(args[2])) throw new FormulaError('#ERROR!');
        const text = String(args[0]);
        const start = Math.trunc(toNumber(args[1]));
        const len = Math.trunc(toNumber(args[2]));
        if (start < 1 || len < 0) throw new FormulaError('#VALUE!');
        return text.slice(start - 1, start - 1 + len);
      }
      case 'PRODUCT': {
        const vals = flattenArgs(args).map(toNumber);
        if (vals.length === 0) return 0;
        return vals.reduce((a, b) => a * b, 1);
      }
      case 'NOT': {
        if (args.length !== 1 || Array.isArray(args[0])) throw new FormulaError('#ERROR!');
        const v = args[0];
        const b = typeof v === 'boolean' ? v : toNumber(v) !== 0;
        return !b;
      }
      case 'AND': {
        if (args.length < 1) throw new FormulaError('#ERROR!');
        const vals = flattenArgs(args);
        return vals.every((v) => (typeof v === 'boolean' ? v : toNumber(v) !== 0));
      }
      case 'OR': {
        if (args.length < 1) throw new FormulaError('#ERROR!');
        const vals = flattenArgs(args);
        return vals.some((v) => (typeof v === 'boolean' ? v : toNumber(v) !== 0));
      }
      case 'SUMIF': {
        if (args.length < 2 || args.length > 3) throw new FormulaError('#ERROR!');
        const range = args[0];
        const criteria = args[1];
        const sumRange = args.length === 3 ? args[2] : range;
        if (!Array.isArray(range) || Array.isArray(criteria) || !Array.isArray(sumRange)) throw new FormulaError('#ERROR!');
        const crit = parseCriteria(criteria as Value);
        let total = 0;
        for (let i = 0; i < range.length; i++) {
          const rv = range[i];
          if (matchesCriteria(rv, crit)) {
            const sv = sumRange[i] ?? 0;
            total += toNumber(sv);
          }
        }
        return total;
      }
      case 'IF': {
        if (args.length < 2 || args.length > 3) throw new FormulaError('#ERROR!');
        const cond = args[0];
        if (Array.isArray(cond)) throw new FormulaError('#VALUE!');
        const condBool = typeof cond === 'boolean' ? cond : typeof cond === 'number' ? cond !== 0 : toNumber(cond) !== 0;
        const chosen = condBool ? args[1] : (args.length === 3 ? args[2] : false);
        if (Array.isArray(chosen)) throw new FormulaError('#VALUE!');
        return chosen;
      }
      default:
        throw new FormulaError('#NAME?');
    }
  }

  /** After a failed arg parse, discard tokens up to the next top-level `,` or `)`. */
  private skipToArgEnd(): void {
    let depth = 0;
    while (true) {
      const t = this.peek();
      if (t.type === 'eof') return;
      if (t.type === 'lparen') depth++;
      else if (t.type === 'rparen') {
        if (depth === 0) return;
        depth--;
      } else if (t.type === 'comma' && depth === 0) return;
      this.consume();
    }
  }

  private parseArgs(): Arg[] {
    const args: Arg[] = [];
    if (this.peek().type === 'rparen') return args;
    args.push(this.parseArg());
    while (this.peek().type === 'comma') {
      this.consume();
      args.push(this.parseArg());
    }
    return args;
  }

  private parseArg(): Arg {
    // Detect range: cellRef ':' cellRef
    const t = this.peek();
    if (t.type === 'ident' && isCellRef(t.value)) {
      const next = this.tokens[this.pos + 1];
      if (next && next.type === 'colon') {
        const start = (this.consume() as { type: 'ident'; value: string }).value;
        this.consume(); // colon
        const endTok = this.consume();
        if (endTok.type !== 'ident' || !isCellRef(endTok.value)) throw new FormulaError('#REF!');
        const refs = expandRange(start, endTok.value);
        return refs.map((r) => coerceCellValue(this.getCell(r)));
      }
    }
    return this.parseComparison();
  }

  private parseArgsRaw(): RawArg[] {
    const args: RawArg[] = [];
    if (this.peek().type === 'rparen') return args;
    args.push(this.parseArgRaw());
    while (this.peek().type === 'comma') {
      this.consume();
      args.push(this.parseArgRaw());
    }
    return args;
  }

  private parseArgRaw(): RawArg {
    const t = this.peek();
    if (t.type === 'ident' && isCellRef(t.value)) {
      const next = this.tokens[this.pos + 1];
      if (next && next.type === 'colon') {
        const start = (this.consume() as { type: 'ident'; value: string }).value;
        this.consume(); // colon
        const endTok = this.consume();
        if (endTok.type !== 'ident' || !isCellRef(endTok.value)) throw new FormulaError('#REF!');
        const refs = expandRange(start, endTok.value);
        return refs.map((r) => this.getCell(r));
      }
      // single cell ref: return raw value (not coerced to 0 for empties)
      const ref = (this.consume() as { type: 'ident'; value: string }).value;
      return this.getCell(ref);
    }
    // For literals/expressions in COUNT/COUNTA, evaluate normally then return as value.
    return this.parseComparison();
  }
}

export function evaluateFormula(formula: string, getCell: CellGetter): FormulaResult {
  try {
    const src = formula.startsWith('=') ? formula.slice(1) : formula;
    if (src.trim() === '') return { value: 0 };
    const tokens = tokenize(src);
    const parser = new Parser(tokens, getCell);
    const value = parser.parse();
    if (typeof value === 'number' && !Number.isFinite(value)) {
      // Infinity / NaN from overflow etc. treat as DIV/0 or NUM
      if (Number.isNaN(value)) return { value: '#NUM!', error: '#NUM!' };
      return { value: '#DIV/0!', error: '#DIV/0!' };
    }
    return { value };
  } catch (err) {
    if (err instanceof FormulaError) {
      return { value: err.code, error: err.code };
    }
    return { value: '#ERROR!', error: '#ERROR!' };
  }
}
