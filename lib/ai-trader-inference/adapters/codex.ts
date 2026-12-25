import { findCodexBin } from '@/lib/paths';
import { AI_TRADER_SYSTEM_PROMPT, buildHyperliquidPrompt, buildProviderTestPrompt } from '../prompt';
import { HYPERLIQUID_DECISION_SCHEMA, PROVIDER_TEST_SCHEMA } from '../schemas';
import { jsonLines, parseSingleJsonObject, rejectForbiddenEvent } from '../events';
import { AiTraderInferenceError } from '../errors';
import { runBoundedProcess, withPrivateTempDir, writePrivateFile } from '../process';
import type { AiTraderInferenceProvider, AiTraderStructuredAttachment } from '../types';
import type { ReasoningLevel } from '@/lib/engines/types';
import { activeProviderApiKey } from '@/lib/provider-auth';

export const CODEX_AI_TRADER_DISABLED_FEATURES = [
  'apps', 'auth_elicitation', 'browser_use', 'browser_use_external', 'browser_use_full_cdp_access',
  'code_mode_host', 'computer_use', 'goals', 'hooks', 'image_generation', 'in_app_browser',
  'multi_agent', 'plugins', 'remote_plugin', 'shell_tool', 'skill_mcp_dependency_install',
  'tool_call_mcp_elicitation', 'tool_suggest', 'unified_exec', 'workspace_dependencies',
] as const;

export const CODEX_AI_TRADER_CWD_ARGS = ['--skip-git-repo-check'] as const;

export async function runCodexStructured(options: {
  model: string;
  reasoning: ReasoningLevel;
  prompt: string;
  schema: unknown;
  attachments?: AiTraderStructuredAttachment[];
  systemPrompt?: string;
  timeoutMs?: number;
  signal: AbortSignal;
}): Promise<unknown> {
  return withPrivateTempDir(async (cwd) => {
    const providerApiKey = activeProviderApiKey('codex');
    const schemaPath = writePrivateFile(cwd, 'schema.json', JSON.stringify(options.schema));
    const args = [
      'exec', '--json', ...CODEX_AI_TRADER_CWD_ARGS, '--ignore-user-config', '--ignore-rules', '--ephemeral', '--sandbox', 'read-only',
      '--model', options.model, '--output-schema', schemaPath,
      '-c', 'mcp_servers={}', '-c', `model_reasoning_effort="${options.reasoning}"`,
      '-c', `developer_instructions=${JSON.stringify(options.systemPrompt || AI_TRADER_SYSTEM_PROMPT)}`,
    ];
    for (const feature of CODEX_AI_TRADER_DISABLED_FEATURES) args.push('-c', `features.${feature}=false`);
    for (const [index, image] of (options.attachments || []).entries()) {
      const extension = image.mimeType === 'image/png' ? 'png' : 'jpg';
      const imagePath = writePrivateFile(cwd, `chart-${index}.${extension}`, Buffer.from(image.data, 'base64'));
      args.push('--image', imagePath);
    }
    args.push('-');
    const result = await runBoundedProcess({
      command: findCodexBin(), args, cwd, input: options.prompt, signal: options.signal, timeoutMs: Math.min(options.timeoutMs ?? 180_000, 360_000),
      // This adapter disables every model-reachable tool and MCP above. Keep
      // the process-only key out of the shared Codex auth store and its rollouts.
      env: {
        CODEX_DISABLE_AUTO_UPDATE: '1',
        ...(providerApiKey ? { CODEX_API_KEY: providerApiKey.apiKey } : {}),
      },
    });
    return parseCodexStructuredOutput(result.stdout);
  });
}

export function parseCodexStructuredOutput(stdout: string): unknown {
    const events = jsonLines(stdout);
    // Codex sometimes emits an interim agent_message before the final one; the
    // last completed message is the turn's answer under --output-schema.
    let candidateText = '';
    let candidateCount = 0;
    let completed = false;
    for (const event of events) {
      rejectForbiddenEvent(event);
      const row = event as any;
      if (row?.type === 'item.completed' && row.item?.type === 'agent_message') {
        const text = row.item.text ?? row.item.content ?? '';
        if (typeof text === 'string' && text.trim()) {
          candidateText = text;
          candidateCount += 1;
        }
      }
      if (row?.type === 'turn.completed') completed = true;
      if (row?.type === 'error' || row?.type === 'turn.failed') {
        throw new AiTraderInferenceError('provider_error', 'Codex returned an error event.');
      }
    }
    if (!completed || candidateCount < 1) throw new AiTraderInferenceError('invalid_output', 'Codex did not return a completed result.');
    return parseSingleJsonObject(candidateText);
}

export const codexAiTraderAdapter: AiTraderInferenceProvider = {
  provider: 'codex',
  capability: 'strict_one_shot',
  test: ({ model, nonce }, signal) => runCodexStructured({
    model, reasoning: 'low', prompt: buildProviderTestPrompt(nonce), schema: PROVIDER_TEST_SCHEMA, signal,
  }),
  analyzeHyperliquid: (input, signal) => runCodexStructured({
    model: input.model,
    reasoning: input.reasoning,
    prompt: buildHyperliquidPrompt(input),
    schema: HYPERLIQUID_DECISION_SCHEMA,
    attachments: input.attachments,
    signal,
  }),
};
