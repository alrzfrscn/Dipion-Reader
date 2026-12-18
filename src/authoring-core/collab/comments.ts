export type CommentAuthor = {
  kind: 'human' | 'ai' | 'system' | (string & {});
  id: string;
  displayName?: string;
};

export type CommentAnchor = {
  nodeId: string;
  /** Inclusive start offset within the anchored node's text/content. */
  startOffset?: number;
  /** Exclusive end offset within the anchored node's text/content. */
  endOffset?: number;
};

export type Comment = {
  id: string;
  author: CommentAuthor;
  body: string;
  createdAt: string;
};

export type CommentThreadStatus = 'open' | 'resolved';

export type CommentThread = {
  id: string;
  anchor: CommentAnchor;
  comments: Comment[];
  status: CommentThreadStatus;
  createdAt: string;
  resolvedAt: string | null;
  resolvedBy: CommentAuthor | null;
};

export type SuggestionKind = 'insert' | 'delete' | 'replace' | 'format' | (string & {});

export type SuggestionStatus = 'pending' | 'accepted' | 'rejected';

export type Suggestion = {
  id: string;
  kind: SuggestionKind;
  anchor: CommentAnchor;
  author: CommentAuthor;
  createdAt: string;
  status: SuggestionStatus;
  resolvedAt: string | null;
  /** Text/content before the suggestion (for delete/replace/format). */
  before?: string;
  /** Text/content after the suggestion (for insert/replace/format). */
  after?: string;
  /** Optional structured attributes for format or other changes. */
  attrs?: Record<string, unknown>;
  /** Optional human/AI note explaining the suggestion. */
  note?: string;
};

/** Alias for Suggestion, used by track-changes terminology. */
export type TrackChange = Suggestion;
export type TrackChangeStatus = SuggestionStatus;
export type TrackChangeKind = SuggestionKind;

export type CreateCommentInput = {
  id?: string;
  author: CommentAuthor;
  body: string;
  createdAt?: string;
};

export type CreateThreadInput = {
  id?: string;
  anchor: CommentAnchor;
  /** Initial comment author. */
  author: CommentAuthor;
  /** Initial comment body. */
  body: string;
  createdAt?: string;
  commentId?: string;
};

export type CreateSuggestionInput = {
  id?: string;
  kind: SuggestionKind;
  anchor: CommentAnchor;
  author: CommentAuthor;
  createdAt?: string;
  before?: string;
  after?: string;
  attrs?: Record<string, unknown>;
  note?: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertNonEmptyString(value: unknown, label: string): asserts value is string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${label} must be a non-empty string`);
  }
}

function cloneAuthor(author: CommentAuthor): CommentAuthor {
  return { ...author };
}

function cloneAnchor(anchor: CommentAnchor): CommentAnchor {
  return { ...anchor };
}

function cloneComment(comment: Comment): Comment {
  return {
    ...comment,
    author: cloneAuthor(comment.author),
  };
}

function cloneThread(thread: CommentThread): CommentThread {
  return {
    ...thread,
    anchor: cloneAnchor(thread.anchor),
    comments: thread.comments.map(cloneComment),
    resolvedBy: thread.resolvedBy ? cloneAuthor(thread.resolvedBy) : null,
  };
}

function cloneSuggestion(suggestion: Suggestion): Suggestion {
  return {
    ...suggestion,
    anchor: cloneAnchor(suggestion.anchor),
    author: cloneAuthor(suggestion.author),
    attrs: suggestion.attrs ? { ...suggestion.attrs } : undefined,
  };
}

function normalizeAuthor(author: unknown, label: string): CommentAuthor {
  if (!isRecord(author)) {
    throw new Error(`${label} must be an object`);
  }
  const kind = author.kind;
  const id = author.id;
  assertNonEmptyString(kind, `${label}.kind`);
  assertNonEmptyString(id, `${label}.id`);
  const out: CommentAuthor = { kind, id };
  if (author.displayName !== undefined) {
    if (typeof author.displayName !== 'string') {
      throw new Error(`${label}.displayName must be a string when provided`);
    }
    out.displayName = author.displayName;
  }
  return out;
}

function normalizeAnchor(anchor: unknown): CommentAnchor {
  if (!isRecord(anchor)) {
    throw new Error('anchor must be an object');
  }
  const nodeId = anchor.nodeId;
  assertNonEmptyString(nodeId, 'anchor.nodeId');
  const out: CommentAnchor = { nodeId };
  if (anchor.startOffset !== undefined) {
    const startOffset = anchor.startOffset;
    if (typeof startOffset !== 'number' || !Number.isInteger(startOffset) || startOffset < 0) {
      throw new Error('anchor.startOffset must be a non-negative integer');
    }
    out.startOffset = startOffset;
  }
  if (anchor.endOffset !== undefined) {
    const endOffset = anchor.endOffset;
    if (typeof endOffset !== 'number' || !Number.isInteger(endOffset) || endOffset < 0) {
      throw new Error('anchor.endOffset must be a non-negative integer');
    }
    out.endOffset = endOffset;
  }
  if (
    out.startOffset !== undefined &&
    out.endOffset !== undefined &&
    out.endOffset < out.startOffset
  ) {
    throw new Error('anchor.endOffset must be >= anchor.startOffset');
  }
  return out;
}

function normalizeTimestamp(value: string | undefined, label: string): string {
  if (value === undefined) return new Date().toISOString();
  assertNonEmptyString(value, label);
  const t = Date.parse(value);
  if (Number.isNaN(t)) {
    throw new Error(`${label} must be a valid ISO-8601 timestamp`);
  }
  return new Date(t).toISOString();
}

let idCounter = 0;
function nextId(prefix: string): string {
  idCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${idCounter.toString(36)}`;
}

/** Create a new open comment thread with an initial comment. */
export function createThread(input: CreateThreadInput): CommentThread {
  if (!isRecord(input)) {
    throw new Error('createThread: input is required');
  }
  const anchor = normalizeAnchor(input.anchor);
  const author = normalizeAuthor(input.author, 'author');
  assertNonEmptyString(input.body, 'body');
  const createdAt = normalizeTimestamp(input.createdAt, 'createdAt');

  const threadId = input.id ?? nextId('thr');
  assertNonEmptyString(threadId, 'id');

  const commentId = input.commentId ?? nextId('cmt');
  assertNonEmptyString(commentId, 'commentId');

  const initialComment: Comment = {
    id: commentId,
    author: cloneAuthor(author),
    body: input.body,
    createdAt,
  };

  return {
    id: threadId,
    anchor,
    comments: [initialComment],
    status: 'open',
    createdAt,
    resolvedAt: null,
    resolvedBy: null,
  };
}

/** Append a comment to a thread. Returns a new thread; does not mutate the input. */
export function addComment(thread: CommentThread, input: CreateCommentInput): CommentThread {
  if (!isRecord(thread)) {
    throw new Error('addComment: thread is required');
  }
  if (!isRecord(input)) {
    throw new Error('addComment: comment input is required');
  }
  if (thread.status === 'resolved') {
    throw new Error('addComment: cannot add a comment to a resolved thread');
  }

  const author = normalizeAuthor(input.author, 'author');
  assertNonEmptyString(input.body, 'body');
  const createdAt = normalizeTimestamp(input.createdAt, 'createdAt');
  const commentId = input.id ?? nextId('cmt');
  assertNonEmptyString(commentId, 'id');

  const next = cloneThread(thread);
  next.comments.push({
    id: commentId,
    author,
    body: input.body,
    createdAt,
  });
  return next;
}

/** Resolve an open thread. Returns a new thread; does not mutate the input. */
export function resolveThread(
  thread: CommentThread,
  resolvedBy: CommentAuthor,
  resolvedAt?: string,
): CommentThread {
  if (!isRecord(thread)) {
    throw new Error('resolveThread: thread is required');
  }
  const actor = normalizeAuthor(resolvedBy, 'resolvedBy');
  const at = normalizeTimestamp(resolvedAt, 'resolvedAt');

  if (thread.status === 'resolved') {
    // Idempotent: return an equivalent resolved thread without mutating input.
    return cloneThread(thread);
  }

  const next = cloneThread(thread);
  next.status = 'resolved';
  next.resolvedAt = at;
  next.resolvedBy = actor;
  return next;
}

/** Create a new pending track-change suggestion. */
export function createSuggestion(input: CreateSuggestionInput): Suggestion {
  if (!isRecord(input)) {
    throw new Error('createSuggestion: input is required');
  }
  assertNonEmptyString(input.kind, 'kind');
  const anchor = normalizeAnchor(input.anchor);
  const author = normalizeAuthor(input.author, 'author');
  const createdAt = normalizeTimestamp(input.createdAt, 'createdAt');
  const id = input.id ?? nextId('sug');
  assertNonEmptyString(id, 'id');

  const suggestion: Suggestion = {
    id,
    kind: input.kind,
    anchor,
    author,
    createdAt,
    status: 'pending',
    resolvedAt: null,
  };

  if (input.before !== undefined) {
    if (typeof input.before !== 'string') {
      throw new Error('before must be a string when provided');
    }
    suggestion.before = input.before;
  }
  if (input.after !== undefined) {
    if (typeof input.after !== 'string') {
      throw new Error('after must be a string when provided');
    }
    suggestion.after = input.after;
  }
  if (input.attrs !== undefined) {
    if (!isRecord(input.attrs)) {
      throw new Error('attrs must be an object when provided');
    }
    suggestion.attrs = { ...input.attrs };
  }
  if (input.note !== undefined) {
    if (typeof input.note !== 'string') {
      throw new Error('note must be a string when provided');
    }
    suggestion.note = input.note;
  }

  return suggestion;
}

function resolveSuggestion(
  suggestion: Suggestion,
  status: Exclude<SuggestionStatus, 'pending'>,
  resolvedAt?: string,
): Suggestion {
  if (!isRecord(suggestion)) {
    throw new Error(`${status}Suggestion: suggestion is required`);
  }
  const at = normalizeTimestamp(resolvedAt, 'resolvedAt');
  if (suggestion.status !== 'pending') {
    throw new Error(
      `${status}Suggestion: only pending suggestions can be resolved (current status: ${String(suggestion.status)})`,
    );
  }
  const next = cloneSuggestion(suggestion);
  next.status = status;
  next.resolvedAt = at;
  return next;
}

/** Accept a pending suggestion. Returns a new suggestion; does not mutate the input. */
export function acceptSuggestion(suggestion: Suggestion, resolvedAt?: string): Suggestion {
  return resolveSuggestion(suggestion, 'accepted', resolvedAt);
}

/** Reject a pending suggestion. Returns a new suggestion; does not mutate the input. */
export function rejectSuggestion(suggestion: Suggestion, resolvedAt?: string): Suggestion {
  return resolveSuggestion(suggestion, 'rejected', resolvedAt);
}
