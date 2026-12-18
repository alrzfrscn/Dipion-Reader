import { evaluatePolicy } from './policyGate';
import type { ProviderResult, RouteRequest } from './types';

export function routeRequest(req: RouteRequest): ProviderResult {
  const decision = evaluatePolicy(req);
  if (!decision.allowed || !decision.selectedTier) {
    throw new Error(`Policy denied: ${decision.reasonCodes.join(',')}`);
  }

  const provider = decision.selectedTier === 'T3' ? 'cloud-frontier' : 'local-runtime';
  // Stub execution: real providers are plugged in later (Ollama/llama.cpp/vLLM/cloud).
  return {
    provider,
    tier: decision.selectedTier,
    text: `[${provider}:${decision.selectedTier}] ${req.prompt}`,
    provenance: { policyReasonCodes: decision.reasonCodes, offline: req.offline },
  };
}
