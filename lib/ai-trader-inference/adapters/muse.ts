import { findMuseCodeBin } from '@/lib/meta-model-api/muse-code-cli';
import type { ReasoningLevel } from '@/lib/engines/types';
import { jsonLines, parseSingleJsonObject, rejectForbiddenEvent } from '../events';
import { AiTraderInferenceError } from '../errors';
import { runBoundedProcess, withPrivateTempDir, writePrivateFile } from '../process';

export function parseMuseStructuredOutput(stdout: string): unknown {
  const candidates = new Map<string, unknown>();
  const forbiddenPayload = /(?:^|[._-])(?:tool|function|shell|exec|mcp|web_search|browser|computer|file_change|apply_patch|subagent|agent_spawn|image_generation|skill|goal)(?:[._-]|$)/i;
  const add = (value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return;
    candidates.set(JSON.stringify(value), value);
  };
  for (const event of jsonLines(stdout)) {
    rejectForbiddenEvent(event);
    const row = event as Record<string, any>;
    const payloadSignals = [
      row.payload_type,
      row.payload?.tool_name,
      row.payload?.name,
      row.payload?.operation,
      row.payload?.event?.task_kind,
    ];
    const forbidden = payloadSignals.find((value) => typeof value === 'string' && forbiddenPayload.test(value));
    if (forbidden) throw new AiTraderInferenceError('tool_attempted', 'Muse attempted a forbidden tool event.', { event: forbidden });
    if (row.type === 'error' || row.error) throw new AiTraderInferenceError('provider_error', 'Muse returned an error event.');
    add(row.structured_output ?? row.structuredOutput ?? row.structuredData);
    add(row.item?.structured_output ?? row.item?.structuredOutput ?? row.item?.structuredData);
    add(row.payload?.structured_output ?? row.payload?.structuredOutput ?? row.payload?.structuredData);
    const item = row.item ?? row.params?.item;
    if ((item?.kind === 'agentMessage' || item?.type === 'agentMessage') && typeof item.text === 'string' && item.text.trim().startsWith('{')) {
      add(parseSingleJsonObject(item.text));
    }
    if (row.type === 'result' && typeof row.result === 'string' && row.result.trim().startsWith('{')) add(parseSingleJsonObject(row.result));
    if (row.payload_type === 'run.terminal.completed' && row.payload?.terminal === 'completed'
      && typeof row.payload.text === 'string') add(parseSingleJsonObject(row.payload.text));
  }
  if (candidates.size !== 1) throw new AiTraderInferenceError('invalid_output', 'Muse did not return exactly one structured result.');
  return candidates.values().next().value;
}

export function museStructuredArgs(options: {
  model: string;
  reasoning: ReasoningLevel;
  promptFile: string;
  schemaFile: string;
}): string[] {
  return [
    'exec', '--json', '--preset', 'empty', '--prompt-file', options.promptFile,
    '--output-schema', options.schemaFile, '--max-model-steps', '1', '--max-tool-output-bytes', '0',
    '--approval-mode', 'never', '--approval-judge', 'off',
    '--disable-web-tools', '--disable-reminders', '--disable-request-user-input',
    '--no-foreign-personal-context', '--no-session-log', '--disable-write', '--disable-shell',
    '--sandbox-network', 'restricted', '--model', options.model,
    '--reasoning-effort', options.reasoning === 'none' ? 'low' : options.reasoning,
  ];
}

export async function runMuseStructured(options: {
  model: string;
  reasoning: ReasoningLevel;
  prompt: string;
  systemPrompt: string;
  schema: unknown;
  signal: AbortSignal;
}): Promise<unknown> {
  const binary = findMuseCodeBin();
  if (!binary) throw new AiTraderInferenceError('missing', 'Install Muse Code and sign in first.');
  return withPrivateTempDir(async (cwd) => {
    const schemaFile = writePrivateFile(cwd, 'output-schema.json', JSON.stringify(options.schema));
    const promptFile = writePrivateFile(cwd, 'prompt.txt', `${options.systemPrompt}\n\n<application-input>\n${options.prompt}\n</application-input>`);
    const args = museStructuredArgs({
      model: options.model,
      reasoning: options.reasoning,
      promptFile,
      schemaFile,
    });
    const result = await runBoundedProcess({ command: binary, args, cwd, signal: options.signal, timeoutMs: 180_000 });
    return parseMuseStructuredOutput(result.stdout);
  });
}
