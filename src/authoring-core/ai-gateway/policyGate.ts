import type { PolicyDecision, PolicyRequest, Tier } from './types';

const TIER_ORDER: Tier[] = ['T0', 'T1', 'T2', 'T3'];
const rank = (t: Tier) => TIER_ORDER.indexOf(t);
const minTier = (a: Tier, b: Tier) => (rank(a) <= rank(b) ? a : b);

export function evaluatePolicy(req: PolicyRequest): PolicyDecision {
  const reasons: string[] = [];
  let tierMax: Tier = 'T3';

  if (req.offline) {
    tierMax = minTier(tierMax, 'T2');
    reasons.push('OFFLINE_MODE_MAX_T2');
  }
  if (!req.cloudAllowedByTenant) {
    tierMax = minTier(tierMax, 'T2');
    reasons.push('TENANT_CLOUD_DISABLED');
  }
  if (req.dataClass === 'phi' || req.dataClass === 'pii') {
    tierMax = minTier(tierMax, 'T2');
    reasons.push('SENSITIVE_DATA_NO_CLOUD');
  }
  if (req.containsSecrets) {
    tierMax = minTier(tierMax, 'T2');
    reasons.push('SECRETS_DETECTED_NO_CLOUD');
  }
  if (req.dataClass === 'confidential' && rank(tierMax) > rank('T2')) {
    tierMax = 'T2';
    reasons.push('CONFIDENTIAL_LIMITED');
  }

  const selectedTier = rank(req.requestedTier) <= rank(tierMax) ? req.requestedTier : tierMax;
  const allowed = rank(selectedTier) <= rank(tierMax);
  if (rank(req.requestedTier) > rank(tierMax)) reasons.push('REQUESTED_TIER_DOWNGRADED');
  if (allowed) reasons.push('POLICY_ALLOW');

  return { allowed, tierMax, selectedTier: allowed ? selectedTier : null, reasonCodes: reasons };
}
