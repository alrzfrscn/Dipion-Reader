import { describe, expect, it } from 'vitest';
import { evaluatePolicy } from '../../src/authoring-core/ai-gateway/policyGate';
import { routeRequest } from '../../src/authoring-core/ai-gateway/router';

describe('policyGate', () => {
  it('blocks cloud for PHI even when tenant allows cloud', () => {
    const d = evaluatePolicy({
      feature: 'summarize',
      requestedTier: 'T3',
      dataClass: 'phi',
      cloudAllowedByTenant: true,
      offline: false,
    });
    expect(d.tierMax).toBe('T2');
    expect(d.selectedTier).toBe('T2');
    expect(d.reasonCodes).toContain('SENSITIVE_DATA_NO_CLOUD');
  });

  it('allows T3 for public data when online and tenant allows', () => {
    const d = evaluatePolicy({
      feature: 'summarize',
      requestedTier: 'T3',
      dataClass: 'public',
      cloudAllowedByTenant: true,
      offline: false,
    });
    expect(d.selectedTier).toBe('T3');
    expect(d.allowed).toBe(true);
  });

  it('routes PHI request to local runtime, not cloud', () => {
    const r = routeRequest({
      feature: 'summarize',
      requestedTier: 'T3',
      dataClass: 'phi',
      cloudAllowedByTenant: true,
      offline: false,
      prompt: 'خلاصه کن',
    });
    expect(r.provider).toBe('local-runtime');
    expect(r.tier).toBe('T2');
  });

  it('forces offline mode to max T2', () => {
    const d = evaluatePolicy({
      feature: 'rewrite',
      requestedTier: 'T3',
      dataClass: 'public',
      cloudAllowedByTenant: true,
      offline: true,
    });
    expect(d.tierMax).toBe('T2');
    expect(d.reasonCodes).toContain('OFFLINE_MODE_MAX_T2');
  });
});
