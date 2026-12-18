export type Role = 'owner' | 'admin' | 'editor' | 'commenter' | 'viewer';

export type Permission =
  | 'document.create'
  | 'document.read'
  | 'document.update'
  | 'document.delete'
  | 'document.share'
  | 'comment.create'
  | 'comment.resolve'
  | 'ai.invoke'
  | 'ai.cloud'
  | 'audit.read'
  | 'project.admin';

export type Principal = {
  id: string;
  tenantId?: string;
  roles: readonly Role[];
};

export type ResourceRef = {
  kind: string;
  id: string;
  tenantId?: string;
};

export type AccessRequest = {
  principal: Principal;
  permission: Permission;
  resource?: ResourceRef;
};

export type DecisionReason =
  | 'ALLOW_ROLE_PERMISSION'
  | 'DENY_NO_MATCHING_PERMISSION'
  | 'DENY_NO_ROLES'
  | 'DENY_TENANT_MISMATCH';

export type AccessDecision = {
  allowed: boolean;
  permission: Permission;
  principalId: string;
  roles: Role[];
  matchedRoles: Role[];
  reasonCodes: DecisionReason[];
};

export type RolePermissionPolicy = {
  rolePermissions: Readonly<Record<Role, readonly Permission[]>>;
};

export const DEFAULT_ROLE_PERMISSIONS: Readonly<Record<Role, readonly Permission[]>> = {
  owner: [
    'document.create',
    'document.read',
    'document.update',
    'document.delete',
    'document.share',
    'comment.create',
    'comment.resolve',
    'ai.invoke',
    'ai.cloud',
    'audit.read',
    'project.admin',
  ],
  admin: [
    'document.create',
    'document.read',
    'document.update',
    'document.delete',
    'document.share',
    'comment.create',
    'comment.resolve',
    'ai.invoke',
    'ai.cloud',
    'audit.read',
    'project.admin',
  ],
  editor: [
    'document.create',
    'document.read',
    'document.update',
    'comment.create',
    'comment.resolve',
    'ai.invoke',
  ],
  commenter: ['document.read', 'comment.create'],
  viewer: ['document.read'],
};

export const DEFAULT_RBAC_POLICY: RolePermissionPolicy = {
  rolePermissions: DEFAULT_ROLE_PERMISSIONS,
};

function uniqueRoles(roles: readonly Role[]): Role[] {
  const seen = new Set<Role>();
  const out: Role[] = [];
  for (const role of roles) {
    if (!seen.has(role)) {
      seen.add(role);
      out.push(role);
    }
  }
  return out;
}

export function getPermissionsForRoles(
  roles: readonly Role[],
  policy: RolePermissionPolicy = DEFAULT_RBAC_POLICY,
): Permission[] {
  const seen = new Set<Permission>();
  const out: Permission[] = [];
  for (const role of uniqueRoles(roles)) {
    const perms = policy.rolePermissions[role] ?? [];
    for (const perm of perms) {
      if (!seen.has(perm)) {
        seen.add(perm);
        out.push(perm);
      }
    }
  }
  return out;
}

export function evaluateAccess(
  request: AccessRequest,
  policy: RolePermissionPolicy = DEFAULT_RBAC_POLICY,
): AccessDecision {
  const roles = uniqueRoles(request.principal.roles);
  const matchedRoles: Role[] = [];

  if (roles.length === 0) {
    return {
      allowed: false,
      permission: request.permission,
      principalId: request.principal.id,
      roles,
      matchedRoles,
      reasonCodes: ['DENY_NO_ROLES'],
    };
  }

  if (
    request.resource?.tenantId !== undefined &&
    request.principal.tenantId !== undefined &&
    request.resource.tenantId !== request.principal.tenantId
  ) {
    return {
      allowed: false,
      permission: request.permission,
      principalId: request.principal.id,
      roles,
      matchedRoles,
      reasonCodes: ['DENY_TENANT_MISMATCH'],
    };
  }

  for (const role of roles) {
    const perms = policy.rolePermissions[role] ?? [];
    if (perms.includes(request.permission)) {
      matchedRoles.push(role);
    }
  }

  if (matchedRoles.length > 0) {
    return {
      allowed: true,
      permission: request.permission,
      principalId: request.principal.id,
      roles,
      matchedRoles,
      reasonCodes: ['ALLOW_ROLE_PERMISSION'],
    };
  }

  return {
    allowed: false,
    permission: request.permission,
    principalId: request.principal.id,
    roles,
    matchedRoles,
    reasonCodes: ['DENY_NO_MATCHING_PERMISSION'],
  };
}

export type AuditEventOutcome = 'allow' | 'deny';

export type AuditEvent = {
  id: string;
  timestamp: string;
  tenantId?: string;
  actorId: string;
  actorRoles: Role[];
  action: string;
  permission: Permission;
  resource?: ResourceRef;
  outcome: AuditEventOutcome;
  reasonCodes: DecisionReason[];
  matchedRoles: Role[];
};

export type CreateAuditEventInput = {
  id: string;
  timestamp: string;
  action: string;
  request: AccessRequest;
  decision: AccessDecision;
};

export function createAuditEvent(input: CreateAuditEventInput): AuditEvent {
  return {
    id: input.id,
    timestamp: input.timestamp,
    tenantId: input.request.principal.tenantId,
    actorId: input.request.principal.id,
    actorRoles: uniqueRoles(input.request.principal.roles),
    action: input.action,
    permission: input.request.permission,
    resource: input.request.resource ? { ...input.request.resource } : undefined,
    outcome: input.decision.allowed ? 'allow' : 'deny',
    reasonCodes: [...input.decision.reasonCodes],
    matchedRoles: [...input.decision.matchedRoles],
  };
}
