export type NodeId = string;

export type UdmNode = {
  id: NodeId;
  type: string;
  parent?: NodeId | null;
  children?: NodeId[];
  fractionalIndex?: string;
  attrs?: Record<string, unknown>;
  text?: string;
  marks?: Array<Record<string, unknown>>;
  semantic?: Record<string, unknown>;
  bindings?: Array<Record<string, unknown>>;
  foreign?: Record<string, unknown>;
  provenanceId?: string | null;
  meta?: Record<string, unknown>;
};

export type UdmDocument = {
  schemaVersion: string;
  documentId: string;
  rootId: string;
  title?: string;
  locale?: string;
  direction?: 'auto' | 'ltr' | 'rtl';
  nodes: Record<string, UdmNode>;
  assets?: Record<string, unknown>;
  compute?: Record<string, unknown>;
  provenance?: { entries: Record<string, unknown> };
  styles?: Record<string, unknown>;
  settings?: Record<string, unknown>;
  extensions?: Record<string, unknown>;
};

export type EditOp = {
  op: string;
  opId?: string;
  rationale?: string;
  confidence?: number;
  requiresConfirmation?: boolean;
  [key: string]: unknown;
};

export type EditOpBatch = {
  version: 'editop@1';
  batchId?: string;
  traceId?: string;
  source?: Record<string, unknown>;
  intent?: string;
  preconditions?: Record<string, unknown>;
  ops: EditOp[];
  metadata?: Record<string, unknown>;
};

export type ValidationError = {
  index: number;
  op: string;
  path: string;
  message: string;
};

export type ValidationResult = { ok: true } | { ok: false; errors: ValidationError[] };

export type ApplyResult = {
  doc: UdmDocument;
  inverseOps: EditOp[];
  applied: number;
};
