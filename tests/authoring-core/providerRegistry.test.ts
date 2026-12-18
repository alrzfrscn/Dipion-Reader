import { describe, expect, it } from 'vitest';
import { evaluatePolicy } from '../../src/authoring-core/ai-gateway/policyGate';
import { ProviderRegistry, createDefaultProviderRegistry } from '../../src/authoring-core/ai-gateway/providerRegistry';
import type { PolicyDecision } from '../../src/authoring-core/ai-gateway/types';

function makeDecision(overrides: Partial<PolicyDecision>): PolicyDecision {
  return {
    allowed: true,
    tierMax: 'T3',
    selectedTier: 'T3',
    reasonCodes: ['POLICY_ALLOW'],
    ...overrides,
  };
}

describe('providerRegistry', () => {
  it('selects local for T2', () => {
    const registry = new ProviderRegistry();
    registry.register({
      id: 'local-runtime',
      tier: 'T2',
      capabilities: ['chat', 'rewrite'],
      isAvailable: () => true,
    });
    registry.register({
      id: 'cloud-frontier',
      tier: 'T3',
      capabilities: ['chat', 'rewrite'],
      isAvailable: () => true,
    });

    const decision = evaluatePolicy({
      feature: 'rewrite',
      requestedTier: 'T3',
      dataClass: 'public',
      cloudAllowedByTenant: false, // forces T2
      offline: false,
    });

    expect(decision.selectedTier).toBe('T2');
    const selected = registry.select({ decision, capability: 'chat' });
    expect(selected?.id).toBe('local-runtime');
    expect(selected?.tier).toBe('T2');
  });

  it('selects cloud for T3 when allowed', () => {
    const registry = new ProviderRegistry();
    registry.register({
      id: 'local-runtime',
      tier: 'T2',
      capabilities: ['chat', 'rewrite'],
      isAvailable: () => true,
    });
    registry.register({
      id: 'cloud-frontier',
      tier: 'T3',
      capabilities: ['chat', 'rewrite'],
      isAvailable: () => true,
    });

    const decision = evaluatePolicy({
      feature: 'rewrite',
      requestedTier: 'T3',
      dataClass: 'public',
      cloudAllowedByTenant: true,
      offline: false,
    });

    expect(decision.selectedTier).toBe('T3');
    const selected = registry.select({ decision, capability: 'chat' });
    expect(selected?.id).toBe('cloud-frontier');
    expect(selected?.tier).toBe('T3');
  });

  it('respects capability', () => {
    const registry = new ProviderRegistry();
    registry.register({
      id: 'local-runtime',
      tier: 'T2',
      capabilities: ['chat'],
      isAvailable: () => true,
    });
    registry.register({
      id: 'cloud-frontier',
      tier: 'T3',
      capabilities: ['chat', 'vision'],
      isAvailable: () => true,
    });

    // T3 allowed, but asking for 'vision' should pick cloud (only one that has it).
    const t3Decision = makeDecision({ tierMax: 'T3', selectedTier: 'T3' });
    const vision = registry.select({ decision: t3Decision, capability: 'vision' });
    expect(vision?.id).toBe('cloud-frontier');

    // T2 selected (policy downgraded) — cloud is not eligible even though it has 'vision'.
    const t2Decision = makeDecision({ tierMax: 'T2', selectedTier: 'T2' });
    const visionLocalOnly = registry.select({ decision: t2Decision, capability: 'vision' });
    expect(visionLocalOnly).toBeNull();

    // Capability no provider has => null.
    const none = registry.select({ decision: t3Decision, capability: 'audio' });
    expect(none).toBeNull();
  });

  it('skips unavailable providers and honors preference', () => {
    const registry = new ProviderRegistry();
    registry.register({
      id: 'local-a',
      tier: 'T2',
      capabilities: ['chat'],
      isAvailable: () => false,
    });
    registry.register({
      id: 'local-b',
      tier: 'T2',
      capabilities: ['chat'],
      isAvailable: () => true,
    });
    registry.register({
      id: 'local-c',
      tier: 'T2',
      capabilities: ['chat'],
      isAvailable: () => true,
    });

    const decision = makeDecision({ tierMax: 'T2', selectedTier: 'T2' });

    // Unavailable local-a is skipped, stable order picks local-b.
    expect(registry.select({ decision, capability: 'chat' })?.id).toBe('local-b');

    // Explicit preference wins when eligible.
    expect(registry.select({ decision, capability: 'chat', prefer: 'local-c' })?.id).toBe('local-c');

    // Preference for unavailable provider is ignored.
    expect(registry.select({ decision, capability: 'chat', prefer: 'local-a' })?.id).toBe('local-b');
  });

  it('returns null when policy denies', () => {
    const registry = createDefaultProviderRegistry();
    const denied = makeDecision({ allowed: false, selectedTier: null, reasonCodes: ['DENIED'] });
    expect(registry.select({ decision: denied, capability: 'chat' })).toBeNull();
  });
});
