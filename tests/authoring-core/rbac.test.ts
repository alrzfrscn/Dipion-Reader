import { describe, expect, it } from 'vitest';
import {
  createAuditEvent,
  evaluateAccess,
  getPermissionsForRoles,
  DEFAULT_RBAC_POLICY,
  type AccessRequest,
} from '../../src/authoring-core/enterprise/rbac';

describe('rbac', () => {
  it('allows a permitted action for a matching role', () => {
    const request: AccessRequest = {
      principal: { id: 'u-admin', tenantId: 't1', roles: ['admin'] },
      permission: 'project.admin',
      resource: { kind: 'project', id: 'p1', tenantId: 't1' },
    };

    const decision = evaluateAccess(request, DEFAULT_RBAC_POLICY);

    expect(decision.allowed).toBe(true);
    expect(decision.matchedRoles).toEqual(['admin']);
    expect(decision.reasonCodes).toEqual(['ALLOW_ROLE_PERMISSION']);
    expect(decision.principalId).toBe('u-admin');
  });

  it('denies an action when no role grants the permission', () => {
    const request: AccessRequest = {
      principal: { id: 'u-viewer', tenantId: 't1', roles: ['viewer'] },
      permission: 'document.delete',
      resource: { kind: 'document', id: 'd1', tenantId: 't1' },
    };

    const decision = evaluateAccess(request);

    expect(decision.allowed).toBe(false);
    expect(decision.matchedRoles).toEqual([]);
    expect(decision.reasonCodes).toEqual(['DENY_NO_MATCHING_PERMISSION']);
  });

  it('denies when principal has no roles or tenant mismatches', () => {
    const noRoles = evaluateAccess({
      principal: { id: 'u-none', roles: [] },
      permission: 'document.read',
    });
    expect(noRoles.allowed).toBe(false);
    expect(noRoles.reasonCodes).toEqual(['DENY_NO_ROLES']);

    const tenantMismatch = evaluateAccess({
      principal: { id: 'u-editor', tenantId: 't1', roles: ['editor'] },
      permission: 'document.update',
      resource: { kind: 'document', id: 'd2', tenantId: 't2' },
    });
    expect(tenantMismatch.allowed).toBe(false);
    expect(tenantMismatch.reasonCodes).toEqual(['DENY_TENANT_MISMATCH']);
  });

  it('creates deterministic audit events for allow and deny decisions', () => {
    const request: AccessRequest = {
      principal: { id: 'u-editor', tenantId: 't1', roles: ['editor'] },
      permission: 'document.update',
      resource: { kind: 'document', id: 'd9', tenantId: 't1' },
    };
    const decision = evaluateAccess(request);
    const input = {
      id: 'audit-001',
      timestamp: '2026-12-19T00:00:00.000Z',
      action: 'document.update',
      request,
      decision,
    } as const;

    const eventA = createAuditEvent(input);
    const eventB = createAuditEvent(input);

    expect(eventA).toEqual(eventB);
    expect(eventA).toEqual({
      id: 'audit-001',
      timestamp: '2026-12-19T00:00:00.000Z',
      tenantId: 't1',
      actorId: 'u-editor',
      actorRoles: ['editor'],
      action: 'document.update',
      permission: 'document.update',
      resource: { kind: 'document', id: 'd9', tenantId: 't1' },
      outcome: 'allow',
      reasonCodes: ['ALLOW_ROLE_PERMISSION'],
      matchedRoles: ['editor'],
    });

    const deniedRequest: AccessRequest = {
      principal: { id: 'u-viewer', tenantId: 't1', roles: ['viewer'] },
      permission: 'document.delete',
      resource: { kind: 'document', id: 'd9', tenantId: 't1' },
    };
    const denied = evaluateAccess(deniedRequest);
    const deniedEvent = createAuditEvent({
      id: 'audit-002',
      timestamp: '2026-12-19T00:00:01.000Z',
      action: 'document.delete',
      request: deniedRequest,
      decision: denied,
    });

    expect(deniedEvent.outcome).toBe('deny');
    expect(deniedEvent.reasonCodes).toEqual(['DENY_NO_MATCHING_PERMISSION']);
    expect(deniedEvent.matchedRoles).toEqual([]);
  });

  it('computes role permissions deterministically', () => {
    expect(getPermissionsForRoles(['viewer'])).toEqual(['document.read']);
    expect(getPermissionsForRoles(['commenter', 'viewer'])).toEqual([
      'document.read',
      'comment.create',
    ]);
    expect(getPermissionsForRoles(['viewer', 'viewer', 'commenter'])).toEqual([
      'document.read',
      'comment.create',
    ]);
  });
});
