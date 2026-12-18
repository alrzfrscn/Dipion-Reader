import { evaluatePolicy } from '../ai-gateway/policyGate';
import type { PolicyRequest } from '../ai-gateway/types';

export type VerificationInput = {
  kind: 'math' | 'units' | 'formula' | 'code' | 'chemistry' | 'citation' | 'stats';
  claim: string;
  context?: Record<string, unknown>;
};

export type VerificationResult = {
  status: 'verified' | 'failed' | 'unverified' | 'not_applicable';
  method: string;
  details: Record<string, unknown>;
  verifiedAt: string;
};

export function verifyClaim(input: VerificationInput): VerificationResult {
  const verifiedAt = new Date().toISOString();
  // Deterministic T0 checks only; heavy verifiers (SymPy/RDKit/sandbox) plug in later.
  if (input.kind === 'units') {
    const expr = input.claim;
    // Heuristic v1: catch obvious "number unit + number differentUnit" mismatch.
    const m = expr.match(/(-?\d+(?:\.\d+)?)\s*([A-Za-z][A-Za-z0-9^/*-]*)\s*[+]\s*(-?\d+(?:\.\d+)?)\s*([A-Za-z][A-Za-z0-9^/*-]*)/);
    if (m && m[2] !== m[4]) {
      return { status: 'failed', method: 'dimensional-check:heuristic-v1', details: { reason: 'unit_tokens_mismatch', left: m[2], right: m[4] }, verifiedAt };
    }
    return { status: 'unverified', method: 'dimensional-check:heuristic-v1', details: { reason: 'needs_symbolic_unit_parser' }, verifiedAt };
  }
  if (input.kind === 'citation') {
    const hasAnchor = typeof input.context?.nodeId === 'string' && typeof input.context?.page === 'number';
    return hasAnchor
      ? { status: 'verified', method: 'anchor-presence-v1', details: { anchor: { nodeId: input.context?.nodeId, page: input.context?.page } }, verifiedAt }
      : { status: 'failed', method: 'anchor-presence-v1', details: { reason: 'missing_node_or_page_anchor' }, verifiedAt };
  }
  return { status: 'unverified', method: `verifier:${input.kind}:pending`, details: { reason: 'specialized_verifier_not_wired' }, verifiedAt };
}

export function canUseCloudAI(req: PolicyRequest): boolean {
  return evaluatePolicy(req).selectedTier === 'T3';
}
