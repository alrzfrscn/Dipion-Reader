import { describe, expect, it } from 'vitest';
import { canUseCloudAI, verifyClaim } from '../../src/authoring-core/ai-verifier';

describe('ai-verifier', () => {
  it('fails citation without anchor', () => {
    const r = verifyClaim({ kind: 'citation', claim: 'عدد از جدول آمده', context: {} });
    expect(r.status).toBe('failed');
  });

  it('verifies citation with anchor', () => {
    const r = verifyClaim({ kind: 'citation', claim: 'عدد از جدول آمده', context: { nodeId: 'n1', page: 2 } });
    expect(r.status).toBe('verified');
  });

  it('flags obvious unit token mismatch', () => {
    const r = verifyClaim({ kind: 'units', claim: '5 m + 3 s' });
    expect(r.status).toBe('failed');
  });

  it('cloud AI blocked for PHI', () => {
    expect(canUseCloudAI({ feature: 'x', requestedTier: 'T3', dataClass: 'phi', cloudAllowedByTenant: true, offline: false })).toBe(false);
  });
});
