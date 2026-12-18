function sha256Hex(value: string): string {
  // Small sync SHA-256 (pure JS, no node:crypto) for deterministic layoutHash.
  const rotr = (n: number, x: number) => (x >>> n) | (x << (32 - n));
  const K = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
  const utf8 = new TextEncoder().encode(value);
  const l = utf8.length * 8;
  const n = ((utf8.length + 9 + 63) >> 6) << 6;
  const buf = new Uint8Array(n);
  buf.set(utf8);
  buf[utf8.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(n - 4, l >>> 0);
  view.setUint32(n - 8, Math.floor(l / 2 ** 32));
  let h0=0x6a09e667,h1v=0xbb67ae85,h2v=0x3c6ef372,h3=0xa54ff53a,h4=0x510e527f,h5v=0x9b05688c,h6=0x1f83d9ab,h7=0x5be0cd19;
  const w = new Uint32Array(64);
  for (let i=0;i<n;i+=64){
    for(let j=0;j<16;j++) w[j]=view.getUint32(i+j*4);
    for(let j=16;j<64;j++){const s0=(rotr(7,w[j-15])^rotr(18,w[j-15])^(w[j-15]>>>3))>>>0;const s1=(rotr(17,w[j-2])^rotr(19,w[j-2])^(w[j-2]>>>10))>>>0;w[j]=(w[j-16]+s0+w[j-7]+s1)>>>0;}
    let a=h0,b=h1v,c=h2v,d=h3,e=h4,f=h5v,g=h6,h=h7;
    for(let j=0;j<64;j++){const S1=(rotr(6,e)^rotr(11,e)^rotr(25,e))>>>0;const ch=((e&f)^(~e&g))>>>0;const t1=(h+S1+ch+K[j]+w[j])>>>0;const S0=(rotr(2,a)^rotr(13,a)^rotr(22,a))>>>0;const maj=((a&b)^(a&c)^(b&c))>>>0;const t2=(S0+maj)>>>0;h=g;g=f;f=e;e=(d+t1)>>>0;d=c;c=b;b=a;a=(t1+t2)>>>0;}
    h0=(h0+a)>>>0;h1v=(h1v+b)>>>0;h2v=(h2v+c)>>>0;h3=(h3+d)>>>0;h4=(h4+e)>>>0;h5v=(h5v+f)>>>0;h6=(h6+g)>>>0;h7=(h7+h)>>>0;
  }
  return [h0,h1v,h2v,h3,h4,h5v,h6,h7].map(x=>x.toString(16).padStart(8,'0')).join('');
}

export type Rect = { x: number; y: number; w: number; h: number };

export type LayoutBox = {
  nodeId: string;
  kind:
    | 'paragraph'
    | 'line'
    | 'run'
    | 'table'
    | 'cell'
    | 'float'
    | 'image'
    | 'footnote'
    | 'header'
    | 'footer'
    | 'pageNumber'
    | 'field';
  rect: Rect;
  baseline?: number;
  textRange?: [number, number];
  lineIndex?: number;
  pageBreak?: boolean;
  direction?: 'ltr' | 'rtl';
  marks?: string[];
  data?: Record<string, unknown>;
};

export type PageLayout = {
  index: number;
  width: number;
  height: number;
  boxes: LayoutBox[];
  headerBoxes?: LayoutBox[];
  footerBoxes?: LayoutBox[];
};

export type LayoutWarning = {
  code: string;
  message: string;
  severity?: 'info' | 'warning' | 'error';
  nodeId?: string;
  pageIndex?: number;
  data?: Record<string, unknown>;
};

export type LayoutStats = {
  totalMs?: number;
  shapingMs?: number;
  paginationMs?: number;
  pageCount?: number;
  boxCount?: number;
  incremental?: boolean;
};

export type LayoutResponse = {
  documentId: string;
  layoutHash: string;
  engine?: string;
  pages: PageLayout[];
  warnings: LayoutWarning[];
  stats?: LayoutStats;
};

export type FontSpec = {
  family: string;
  source?: string;
  weight?: number;
  style?: 'normal' | 'italic';
  unicodeRange?: string;
  features?: Record<string, boolean | number | string>;
};

export type Insets = { top: number; right: number; bottom: number; left: number };

export type PageSetup = {
  width: number;
  height: number;
  margins: Insets;
  headerHeight?: number;
  footerHeight?: number;
  columns?: number;
  columnGap?: number;
  direction?: 'auto' | 'ltr' | 'rtl';
};

export type LayoutOptions = {
  mode?: 'full' | 'incremental';
  pagination?: boolean;
  showTrackChanges?: boolean;
  showComments?: boolean;
  lineNumbering?: boolean;
  hyphenation?: boolean;
  maxPages?: number;
  timeoutMs?: number;
};

export type UdmNodeLike = {
  id: string;
  type: string;
  children?: string[];
  text?: string;
  attrs?: Record<string, unknown>;
};

export type UdmLike = {
  rootId?: string;
  nodes?: Record<string, UdmNodeLike>;
  [key: string]: unknown;
};

export type LayoutRequest = {
  documentId: string;
  udm: UdmLike;
  pageSetup: PageSetup;
  locale?: string;
  direction?: 'auto' | 'ltr' | 'rtl';
  options?: LayoutOptions;
  fonts?: FontSpec[];
  rootNodeId?: string;
  previousLayoutHash?: string;
  dirtyNodeIds?: string[];
};


function collectParagraphIds(udm: UdmLike, rootNodeId?: string): string[] {
  const nodes = udm.nodes ?? {};
  const root = rootNodeId ?? udm.rootId;
  const result: string[] = [];
  const visited = new Set<string>();

  const walk = (id: string | undefined): void => {
    if (!id || visited.has(id)) return;
    visited.add(id);
    const node = nodes[id];
    if (!node) return;
    if (node.type === 'paragraph') result.push(node.id);
    for (const child of node.children ?? []) walk(child);
  };

  if (root && nodes[root]) {
    walk(root);
  } else {
    // Fallback: stable order by key, only paragraph nodes.
    for (const key of Object.keys(nodes).sort()) {
      const node = nodes[key];
      if (node?.type === 'paragraph') result.push(node.id);
    }
  }

  return result;
}

export function layoutDocument(req: LayoutRequest): LayoutResponse {
  const layoutHash = sha256Hex(JSON.stringify(req));
  const paragraphIds = collectParagraphIds(req.udm, req.rootNodeId);
  const pageWidth = req.pageSetup.width;
  const pageHeight = req.pageSetup.height;
  const margins = req.pageSetup.margins;
  const contentWidth = Math.max(0, pageWidth - margins.left - margins.right);
  const lineHeight = 24;
  const perPage = 50;

  const pages: PageLayout[] = [];
  const totalParagraphs = paragraphIds.length;
  const pageCount = Math.max(1, Math.ceil(totalParagraphs / perPage));

  for (let pageIndex = 0; pageIndex < pageCount; pageIndex++) {
    const start = pageIndex * perPage;
    const slice = paragraphIds.slice(start, start + perPage);
    const boxes: LayoutBox[] = slice.map((nodeId, i) => {
      const y = margins.top + i * lineHeight;
      const text = req.udm.nodes?.[nodeId]?.text ?? '';
      return {
        nodeId,
        kind: 'line',
        rect: { x: margins.left, y, w: contentWidth, h: lineHeight },
        baseline: y + lineHeight * 0.8,
        lineIndex: i,
        textRange: [0, text.length],
        direction: req.direction === 'rtl' ? 'rtl' : 'ltr',
      };
    });

    pages.push({
      index: pageIndex,
      width: pageWidth,
      height: pageHeight,
      boxes,
      headerBoxes: [],
      footerBoxes: [],
    });
  }

  const warnings: LayoutWarning[] = [];
  if (!req.fonts || req.fonts.length === 0) {
    warnings.push({
      code: 'FONT_FALLBACK',
      message: 'No fonts provided; layout used fallback metrics.',
      severity: 'warning',
    });
  }

  const boxCount = pages.reduce((sum, p) => sum + p.boxes.length, 0);
  const stats: LayoutStats = {
    totalMs: 0,
    shapingMs: 0,
    paginationMs: 0,
    pageCount: pages.length,
    boxCount,
    incremental: (req.options?.mode ?? 'incremental') === 'incremental',
  };

  return {
    documentId: req.documentId,
    layoutHash,
    engine: 'mock-layout@0.1.0',
    pages,
    warnings,
    stats,
  };
}

