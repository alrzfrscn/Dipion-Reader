import type { PolicyDecision, Tier } from './types';

export type ProviderCapability = string;

export type ProviderRegistration = {
  id: string;
  tier: Tier;
  capabilities: ProviderCapability[];
  isAvailable: () => boolean;
};

export type ProviderSelectionRequest = {
  decision: PolicyDecision;
  capability: ProviderCapability;
  prefer?: string;
};

const TIER_ORDER: Tier[] = ['T0', 'T1', 'T2', 'T3'];
const rank = (t: Tier) => TIER_ORDER.indexOf(t);

export class ProviderRegistry {
  private providers: ProviderRegistration[] = [];

  register(provider: ProviderRegistration): void {
    const existing = this.providers.findIndex((p) => p.id === provider.id);
    if (existing >= 0) {
      this.providers[existing] = provider;
      return;
    }
    this.providers.push(provider);
  }

  list(): ProviderRegistration[] {
    return [...this.providers];
  }

  /**
   * Select the best provider for a policy decision + capability.
   * Rules:
   * - Denied decisions (or no selectedTier) select nothing.
   * - Provider must be available.
   * - Provider must declare the requested capability.
   * - Provider tier must be <= decision.tierMax and must match decision.selectedTier
   *   (the policy has already chosen the effective tier; routing respects it).
   * - If `prefer` names an eligible provider, it wins.
   * - Otherwise prefer exact tier match at the highest rank (the selected tier),
   *   then stable registration order.
   */
  select(req: ProviderSelectionRequest): ProviderRegistration | null {
    const { decision, capability, prefer } = req;
    if (!decision.allowed || !decision.selectedTier) return null;

    const selectedRank = rank(decision.selectedTier);
    const maxRank = rank(decision.tierMax);

    const eligible = this.providers.filter((p) => {
      if (!p.isAvailable()) return false;
      if (!p.capabilities.includes(capability)) return false;
      const r = rank(p.tier);
      // Must not exceed policy max, and must not exceed the tier the policy selected.
      if (r > maxRank) return false;
      if (r > selectedRank) return false;
      return true;
    });

    if (eligible.length === 0) return null;

    if (prefer) {
      const preferred = eligible.find((p) => p.id === prefer);
      if (preferred) return preferred;
    }

    // Prefer providers at the selected tier (policy's chosen tier), then lower tiers as fallback.
    const exact = eligible.filter((p) => rank(p.tier) === selectedRank);
    if (exact.length > 0) return exact[0];

    // Fallback: highest tier that is still within bounds (closest to selected).
    return eligible.sort((a, b) => rank(b.tier) - rank(a.tier))[0] ?? null;
  }
}

export function createDefaultProviderRegistry(): ProviderRegistry {
  const registry = new ProviderRegistry();
  registry.register({
    id: 'local-deterministic',
    tier: 'T0',
    capabilities: ['verify', 'compute', 'format'],
    isAvailable: () => true,
  });
  registry.register({
    id: 'local-runtime',
    tier: 'T2',
    capabilities: ['chat', 'rewrite', 'summarize', 'formula'],
    isAvailable: () => true,
  });
  registry.register({
    id: 'cloud-frontier',
    tier: 'T3',
    capabilities: ['chat', 'rewrite', 'summarize', 'formula', 'vision', 'agentic'],
    isAvailable: () => true,
  });
  return registry;
}
