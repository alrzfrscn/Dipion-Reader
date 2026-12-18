export type Tier = 'T0' | 'T1' | 'T2' | 'T3';
export type DataClass = 'public' | 'internal' | 'confidential' | 'pii' | 'phi';

export type PolicyRequest = {
  feature: string;
  requestedTier: Tier;
  dataClass: DataClass;
  cloudAllowedByTenant: boolean;
  offline: boolean;
  containsSecrets?: boolean;
};

export type PolicyDecision = {
  allowed: boolean;
  tierMax: Tier;
  selectedTier: Tier | null;
  reasonCodes: string[];
};

export type RouteRequest = PolicyRequest & {
  prompt: string;
};

export type ProviderResult = {
  provider: string;
  tier: Tier;
  text: string;
  provenance: { policyReasonCodes: string[]; offline: boolean };
};
