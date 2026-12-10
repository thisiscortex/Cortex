import { CLAUDE_NO_AUTO_UPDATE_ENV, findClaudeBin } from '@/lib/paths';
import { ensureClaudeLoginFresh } from '@/lib/claude-login-refresh';
import { AI_TRADER_SYSTEM_PROMPT, buildHyperliquidPrompt, buildProviderTestPrompt } from '../prompt';
import { HYPERLIQUID_DECISION_SCHEMA, PROVIDER_TEST_SCHEMA } from '../schemas';
import { jsonLines, parseSingleJsonObject, rejectForbiddenEvent } from '../events';
import { AiTraderInferenceError } from '../errors';
import { runBoundedProcess, withPrivateTempDir } from '../process';
import type { AiTraderInferenceProvider, AiTraderStructuredAttachment } from '../types';
import type { ReasoningLevel } from '@/lib/engines/types';
import { withClaudeProviderAuthSettings } from '@/lib/provider-auth';

export async function runClaudeStructured(options: {
  model: string;
  reasoning: ReasoningLevel;
  prompt: string;
  schema: unknown;
  attachments?: AiTraderStructuredAttachment[];
  systemPrompt?: string;
  signal: AbortSignal;
}): Promise<unknown> {
  return withPrivateTempDir(async (cwd) => {
    const content: any[] = [{ type: 'text', text: options.prompt }];
    for (const image of options.attachments || []) {
      content.push({ type: 'image', source: { type: 'base64', media_type: image.mimeType, data: image.data } });
    }
    const input = `${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`;
    const args = [
      '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
      '--no-session-persistence', '--safe-mode', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}',
      '--tools', '', '--disable-slash-commands', '--json-schema', JSON.stringify(options.schema),
      '--model', options.model, '--system-prompt', options.systemPrompt || AI_TRADER_SYSTEM_PROMPT,
      '--prompt-suggestions', 'false', '--settings', withClaudeProviderAuthSettings(),
    ];
    if (options.reasoning !== 'none') args.push('--effort', options.reasoning);
    // A bounded, cancellable CLI must not be the one renewing the login.
    await ensureClaudeLoginFresh();
    const result = await runBoundedProcess({
      command: findClaudeBin(), args, cwd, input, signal: options.signal, timeoutMs: 180_000,
      env: { ...CLAUDE_NO_AUTO_UPDATE_ENV, CLAUDE_CODE_SAFE_MODE: '1' },
    });
    return parseClaudeStructuredOutput(result.stdout);
  });
}

export function parseClaudeStructuredOutput(stdout: string): unknown {
    const events = jsonLines(stdout);
    const candidates = new Map<string, unknown>();
    // Per parse, never shared: the paired tool_result always follows its
    // tool_use in the same stream, so ids cannot leak between runs.
    const structuredOutputCallIds = new Set<string>();
    const addCandidate = (value: unknown) => {
      if (value && typeof value === 'object') candidates.set(JSON.stringify(value), value);
    };
    // Newer CLIs acknowledge their own StructuredOutput call with a user
    // tool_result event. Only that exact acknowledgement is exempt.
    const structuredIds = new Set<string>();
    const isStructuredAck = (row: any) => row?.type === 'user' && Array.isArray(row.message?.content) &&
      row.message.content.length > 0 &&
      row.message.content.every((b: any) => b?.type === 'tool_result' && structuredIds.has(b.tool_use_id));
    // A model shown an app's tool list may try to call those tools natively.
    // With `--tools ''` the CLI refuses each call before anything runs. Only a
    // call to a tool the init event did not offer, answered by that exact
    // refusal, is exempt; anything else still trips the forbidden-event check.
    let initTools: Set<string> | null = null;
    const refused = new Map<string, string>(); // tool_use id → name, awaiting its refusal
    const blocksOf = (row: any): any[] | null => Array.isArray(row?.message?.content) && row.message.content.length > 0 ? row.message.content : null;
    const isRefusableCall = (row: any) => row?.type === 'assistant' && initTools !== null && blocksOf(row)?.every((b: any) =>
      b?.type === 'tool_use' && typeof b.id === 'string' && typeof b.name === 'string' && !initTools!.has(b.name)) === true;
    const isRefusal = (row: any) => row?.type === 'user' && blocksOf(row)?.every((b: any) =>
      b?.type === 'tool_result' && b.is_error === true && refused.has(b.tool_use_id) &&
      b.content === `<tool_use_error>Error: No such tool available: ${refused.get(b.tool_use_id)}</tool_use_error>`) === true;
    for (const event of events) {
      const row = event as any;
      if (row?.type === 'system' && row.subtype === 'init' && initTools === null && Array.isArray(row.tools)) {
        initTools = new Set(row.tools.filter((name: unknown): name is string => typeof name === 'string'));
      }
      if (isStructuredAck(row)) continue;
      if (isRefusableCall(row)) {
        for (const block of row.message.content) refused.set(block.id, block.name);
        continue;
      }
      if (isRefusal(row)) {
        for (const block of row.message.content) refused.delete(block.tool_use_id);
        continue;
      }
      rejectForbiddenEvent(event, true, structuredOutputCallIds);
      const blocks = Array.isArray(row?.message?.content) ? row.message.content : [];
      for (const block of blocks) {
        if (block?.type === 'tool_use' && block?.name === 'StructuredOutput') {
          if (typeof block.id === 'string') structuredIds.add(block.id);
          addCandidate(block.input);
        }
      }
      if (row?.type === 'result') {
        if (row.is_error === true || row.subtype === 'error') throw new AiTraderInferenceError('provider_error', 'Claude returned an error result.');
        const structured = row.structured_output ?? row.structuredOutput;
        if (structured && typeof structured === 'object') {
          addCandidate(structured);
        } else if (typeof row.result === 'string' && row.result.trim().startsWith('{')) {
          addCandidate(parseSingleJsonObject(row.result));
        }
      }
    }
    if (refused.size) {
      throw new AiTraderInferenceError('tool_attempted', 'The provider attempted a forbidden tool event.', { event: 'unrefused_tool_use' });
    }
    if (candidates.size !== 1) {
      throw new AiTraderInferenceError('invalid_output', 'Claude did not return exactly one structured result.');
    }
    return candidates.values().next().value;
}

export const claudeAiTraderAdapter: AiTraderInferenceProvider = {
  provider: 'claude',
  capability: 'strict_one_shot',
  test: ({ model, nonce }, signal) => runClaudeStructured({
    model, reasoning: 'low', prompt: buildProviderTestPrompt(nonce), schema: PROVIDER_TEST_SCHEMA, signal,
  }),
  analyzeHyperliquid: (input, signal) => runClaudeStructured({
    model: input.model,
    reasoning: input.reasoning,
    prompt: buildHyperliquidPrompt(input),
    schema: HYPERLIQUID_DECISION_SCHEMA,
    attachments: input.attachments,
    signal,
  }),
};
