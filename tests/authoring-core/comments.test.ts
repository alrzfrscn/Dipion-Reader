import { describe, expect, it } from 'vitest';
import {
  addComment,
  acceptSuggestion,
  createSuggestion,
  createThread,
  rejectSuggestion,
  resolveThread,
  type CommentThread,
  type Suggestion,
} from '../../src/authoring-core/collab/comments';

describe('comments / track-changes model', () => {
  it('supports thread lifecycle immutably (create -> add comment -> resolve)', () => {
    const anchor = { nodeId: 'node-1', startOffset: 0, endOffset: 5 };
    const author = { kind: 'human' as const, id: 'u1', displayName: 'Alice' };

    const thread = createThread({
      id: 'thr-1',
      anchor,
      author,
      body: 'First comment',
      createdAt: '2026-01-01T00:00:00.000Z',
      commentId: 'cmt-1',
    });

    expect(thread).toEqual({
      id: 'thr-1',
      anchor: { nodeId: 'node-1', startOffset: 0, endOffset: 5 },
      comments: [
        {
          id: 'cmt-1',
          author: { kind: 'human', id: 'u1', displayName: 'Alice' },
          body: 'First comment',
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      status: 'open',
      createdAt: '2026-01-01T00:00:00.000Z',
      resolvedAt: null,
      resolvedBy: null,
    });

    // Inputs must not be captured by reference.
    anchor.nodeId = 'MUTATED';
    author.displayName = 'MUTATED';
    expect(thread.anchor.nodeId).toBe('node-1');
    expect(thread.comments[0].author.displayName).toBe('Alice');

    const thread2 = addComment(thread, {
      id: 'cmt-2',
      author: { kind: 'ai', id: 'agent-1', displayName: 'Reviewer' },
      body: 'Second comment',
      createdAt: '2026-01-01T00:05:00.000Z',
    });

    expect(thread2).not.toBe(thread);
    expect(thread2.comments).not.toBe(thread.comments);
    expect(thread2.comments).toHaveLength(2);
    expect(thread2.comments[1]).toEqual({
      id: 'cmt-2',
      author: { kind: 'ai', id: 'agent-1', displayName: 'Reviewer' },
      body: 'Second comment',
      createdAt: '2026-01-01T00:05:00.000Z',
    });
    // Original thread is unchanged.
    expect(thread.comments).toHaveLength(1);
    expect(thread.status).toBe('open');

    const resolver = { kind: 'human' as const, id: 'u2', displayName: 'Bob' };
    const resolved = resolveThread(thread2, resolver, '2026-01-01T01:00:00.000Z');

    expect(resolved).not.toBe(thread2);
    expect(resolved.status).toBe('resolved');
    expect(resolved.resolvedAt).toBe('2026-01-01T01:00:00.000Z');
    expect(resolved.resolvedBy).toEqual({ kind: 'human', id: 'u2', displayName: 'Bob' });
    expect(resolved.comments).toHaveLength(2);

    // Original remains open and resolver input is not aliased.
    expect(thread2.status).toBe('open');
    expect(thread2.resolvedAt).toBeNull();
    resolver.displayName = 'MUTATED';
    expect(resolved.resolvedBy?.displayName).toBe('Bob');

    // Resolved thread keeps its comments intact.
    const resolvedSnapshot: CommentThread = JSON.parse(JSON.stringify(resolved));
    expect(resolved).toEqual(resolvedSnapshot);
  });

  it('creates, accepts, and rejects suggestions immutably', () => {
    const anchor = { nodeId: 'node-2', startOffset: 10, endOffset: 15 };
    const author = { kind: 'human' as const, id: 'u1', displayName: 'Alice' };

    const suggestion = createSuggestion({
      id: 'sug-1',
      kind: 'replace',
      anchor,
      author,
      createdAt: '2026-02-01T00:00:00.000Z',
      before: 'teh',
      after: 'the',
      note: 'Fix typo',
    });

    const expected: Suggestion = {
      id: 'sug-1',
      kind: 'replace',
      anchor: { nodeId: 'node-2', startOffset: 10, endOffset: 15 },
      author: { kind: 'human', id: 'u1', displayName: 'Alice' },
      createdAt: '2026-02-01T00:00:00.000Z',
      status: 'pending',
      resolvedAt: null,
      before: 'teh',
      after: 'the',
      note: 'Fix typo',
    };

    expect(suggestion).toEqual(expected);

    // Input mutation does not leak into the suggestion.
    anchor.nodeId = 'MUTATED';
    author.id = 'MUTATED';
    expect(suggestion.anchor.nodeId).toBe('node-2');
    expect(suggestion.author.id).toBe('u1');

    const accepted = acceptSuggestion(suggestion, '2026-02-01T00:10:00.000Z');
    expect(accepted).not.toBe(suggestion);
    expect(accepted.status).toBe('accepted');
    expect(accepted.resolvedAt).toBe('2026-02-01T00:10:00.000Z');
    // Original suggestion remains pending.
    expect(suggestion.status).toBe('pending');
    expect(suggestion.resolvedAt).toBeNull();
    // Other fields preserved.
    expect(accepted.id).toBe('sug-1');
    expect(accepted.kind).toBe('replace');
    expect(accepted.before).toBe('teh');
    expect(accepted.after).toBe('the');

    const rejected = rejectSuggestion(suggestion, '2026-02-01T00:20:00.000Z');
    expect(rejected).not.toBe(suggestion);
    expect(rejected.status).toBe('rejected');
    expect(rejected.resolvedAt).toBe('2026-02-01T00:20:00.000Z');
    // Accepting did not affect the original, and rejecting from original also works.
    expect(suggestion.status).toBe('pending');
    expect(accepted.status).toBe('accepted');

    // Accept/reject only apply to pending suggestions.
    expect(() => acceptSuggestion(accepted, '2026-02-01T00:30:00.000Z')).toThrow(
      /only pending suggestions/i,
    );
    expect(() => rejectSuggestion(rejected, '2026-02-01T00:30:00.000Z')).toThrow(
      /only pending suggestions/i,
    );
  });
});
