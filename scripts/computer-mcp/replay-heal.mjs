// Structured replay-failure payloads (PLAN.md step 10, opendesk learn
// shape, MIT). When a recorded program breaks mid-run, the model needs the
// failed step, the reason, and what remains — as data it can act on, not
// just prose. The human-readable line stays first so existing readers and
// logs keep working; the machine payload rides after it as JSON.

export function describeReplayFailure({ slug, stepLabel, stepIndex, stepCount, reason, failedStep }) {
  const index = Number.isInteger(stepIndex) && stepIndex >= 0 ? stepIndex : 0;
  const total = Number.isInteger(stepCount) && stepCount > 0 ? stepCount : index + 1;
  const payload = {
    replay: String(slug ?? ''),
    failedStep: index,
    stepCount: total,
    remainingSteps: Math.max(0, total - index - 1),
    reason: String(reason ?? ''),
    step: failedStep && typeof failedStep === 'object' ? failedStep : null,
    resumeHint: `retry with fromStep=${index + 1}`,
  };
  const message = `Replay of "${payload.replay}" failed at ${stepLabel}: ${payload.reason}. ` +
    'Use get_recording to inspect the remaining steps and continue manually, or retry with fromStep.';
  return { message, payload };
}

export function parseReplayFailure(text) {
  if (typeof text !== 'string') return null;
  const marker = '\nreplay-failure:';
  const at = text.lastIndexOf(marker);
  if (at < 0) return null;
  try {
    const payload = JSON.parse(text.slice(at + marker.length));
    if (payload && typeof payload === 'object' && Number.isInteger(payload.failedStep)) return payload;
  } catch { /* not a payload line */ }
  return null;
}

export function formatReplayFailure(described) {
  return `${described.message}\nreplay-failure:${JSON.stringify(described.payload)}`;
}
