export function routingAction(result, threshold) {
  const probability = result.probabilities[result.choice];
  return probability >= threshold ? "Auto-route" : "Human review";
}

export function modelLatency(result) {
  const latency = result?.latency_ms;
  return !result?.error && Number.isFinite(latency) && latency >= 0 ? latency : null;
}

export function compareLatency(models) {
  const decision = modelLatency(models?.decision);
  const luna = modelLatency(models?.luna);
  if (decision === null || luna === null) return null;
  if (decision === luna) return { faster: null, difference: 0 };
  return {
    faster: decision < luna ? "decision" : "luna",
    difference: Math.round(Math.abs(decision - luna) * 10) / 10,
  };
}
