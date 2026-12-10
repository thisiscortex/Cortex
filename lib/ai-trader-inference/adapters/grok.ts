import { findGrokBin } from '@/lib/paths';
import { AI_TRADER_SYSTEM_PROMPT, buildHyperliquidPrompt, buildProviderTestPrompt } from '../prompt';
import { HYPERLIQUID_DECISION_SCHEMA, PROVIDER_TEST_SCHEMA } from '../schemas';
import { jsonLines, parseSingleJsonObject, rejectForbiddenEvent } from '../events';
import { AiTraderInferenceError } from '../errors';
import { runBoundedProcess, withPrivateTempDir } from '../process';
import type { AiTraderInferenceProvider, AiTraderStructuredAttachment } from '../types';
import type { ReasoningLevel } from '@/lib/engines/types';

export async function runGrokStructured(options: {
  model: string;
  reasoning: ReasoningLevel;
  prompt: string;
  schema: unknown;
  attachments?: AiTraderStructuredAttachment[];
  systemPrompt?: string;
  signal: AbortSignal;
}): Promise<unknown> {
  if (options.attachments?.length) {
    // The pinned Grok CLI exposes content-block input, but chart transport is
    // kept disabled until its exact binary image block fixture is reviewed.
    throw new AiTraderInferenceError('input_too_large', 'Disable charts for the current Grok CLI capability version.');
  }
  return withPrivateTempDir(async (cwd) => {
    const args = [
      '--single', options.prompt,
      '--output-format', 'streaming-json', '--json-schema', JSON.stringify(options.schema),
      '--model', options.model, '--reasoning-effort', options.reasoning === 'none' ? 'low' : options.reasoning,
      '--max-turns', '1', '--no-memory', '--no-plan', '--no-subagents', '--disable-web-search',
      '--tools', '', '--disallowed-tools', '*', '--deny', '*', '--permission-mode', 'dontAsk',
      '--system-prompt-override', options.systemPrompt || AI_TRADER_SYSTEM_PROMPT, '--verbatim', '--cwd', cwd,
    ];
    const result = await runBoundedProcess({
      command: findGrokBin(), args, cwd, signal: options.signal, timeoutMs: 180_000,
      env: {
        GROK_DISABLE_AUTOUPDATER: '1', GROK_CLAUDE_MCPS_ENABLED: 'false',
        GROK_CURSOR_MCPS_ENABLED: 'false', GROK_SANDBOX: 'read-only',
      },
    });
    return parseGrokStructuredOutput(result.stdout);
  });
}

export function parseGrokStructuredOutput(stdout: string): unknown {
    const events = jsonLines(stdout);
    let text = '';
    let endCount = 0;
    let modelCallCount = 0;
    for (const event of events) {
      const row = event as any;
      // Newer Grok CLIs emit a passive capability inventory even when tools are
      // empty and denied. It is not an invocation; every actual tool/function
      // event must still pass the strict forbidden-event gate below.
      if (row?.type !== 'available_commands') rejectForbiddenEvent(event);
      if (row?.type === 'text') text += typeof row.data === 'string' ? row.data : typeof row.text === 'string' ? row.text : '';
      if (row?.type === 'end' || row?.type === 'result') endCount += 1;
      if (row?.type === 'model_call' || row?.type === 'model_request') modelCallCount += 1;
      if (row?.type === 'error') throw new AiTraderInferenceError('provider_error', 'Grok returned an error event.');
    }
    if (endCount !== 1 || modelCallCount > 1) throw new AiTraderInferenceError('invalid_output', 'Grok did not satisfy the one-call result contract.');
    return parseSingleJsonObject(text);
}

export const grokAiTraderAdapter: AiTraderInferenceProvider = {
  provider: 'grok',
  capability: 'strict_one_shot',
  test: ({ model, nonce }, signal) => runGrokStructured({
    model, reasoning: 'low', prompt: buildProviderTestPrompt(nonce), schema: PROVIDER_TEST_SCHEMA, signal,
  }),
  analyzeHyperliquid: (input, signal) => runGrokStructured({
    model: input.model,
    reasoning: input.reasoning,
    prompt: buildHyperliquidPrompt(input),
    schema: HYPERLIQUID_DECISION_SCHEMA,
    attachments: input.attachments,
    signal,
  }),
};
