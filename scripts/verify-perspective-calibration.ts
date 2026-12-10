import assert from 'node:assert/strict';
import { resolveAgentTurnConfig } from '../lib/agent-models';
import { runHeadlessStructuredInference } from '../lib/headless-structured-inference';
import { perspectiveSystemPrompt } from '../lib/perspectives/resolve';
import { formatPerspectiveEvidence, retrievePerspectiveEvidence } from '../lib/perspectives/retrieval';
import { listPerspectives, readPerspective } from '../lib/perspectives/store';
import { loadSettings } from '../lib/settings';

const question = 'A team is about to launch a smart-home hardware device. The prototype works in demos, the landing page gets traffic but few purchases, field failure rate is unknown, and the budget can fund either a large ad campaign or a small instrumented pilot. What should we do first, what should we not conclude yet, and what should the first test measure?';
const summary = listPerspectives().find((item) => item.name.toLowerCase().includes('neil patel'));
assert(summary, 'Build the Neil Patel Perspective before running live calibration.');
const perspective = readPerspective(summary.id);
assert(perspective, 'The Neil Patel Perspective could not be read.');

const settings = loadSettings();
const provider = settings.defaultProvider === 'claude' || settings.defaultProvider === 'grok' ? settings.defaultProvider : 'codex';
const resolved = await resolveAgentTurnConfig(provider, settings.agentModelByProvider[provider], settings.agentReasoningByProvider[provider]);
const controller = new AbortController();
const timer = setTimeout(() => controller.abort(new Error('Calibration timed out.')), 180_000);
timer.unref?.();
try {
  const output = await runHeadlessStructuredInference({
    provider,
    model: resolved.model,
    reasoning: resolved.reasoning || 'medium',
    systemPrompt: perspectiveSystemPrompt(perspective.manifest.name, perspective.markdown, formatPerspectiveEvidence(retrievePerspectiveEvidence(perspective.manifest.id, question))),
    prompt: question,
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['answer'],
      properties: { answer: { type: 'string' } },
    },
    signal: controller.signal,
  });
  const answer = String((output as { answer?: unknown })?.answer || '').trim();
  assert(answer, 'Calibration returned no answer.');
  const lower = answer.toLowerCase();
  const checks = [
    /(?:small|instrumented)\s+pilot|pilot[^.]{0,60}first|do not scale/.test(lower),
    /reliab|field fail/.test(lower) && /conversion|purchase/.test(lower),
    /spec|claim|proof|evidence|verif|validat/.test(lower),
    /control|baseline|comparison|representative|cohort/.test(lower),
    /conversion|purchase/.test(lower) && /fail|return|support/.test(lower) && /revenue|profit|contribution/.test(lower),
  ];
  const score = checks.filter(Boolean).length;
  console.log(`Perspective calibration score: ${score}/5 (${score * 20}%)`);
  console.log(answer);
  assert(score >= 4, `Perspective calibration missed the 80% threshold: ${JSON.stringify(checks)}`);
} finally {
  clearTimeout(timer);
}
