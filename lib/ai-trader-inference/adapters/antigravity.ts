import fs from 'node:fs';
import path from 'node:path';
import { runAntigravityMessengerTurn } from '@/lib/antigravity-messenger-acp';
import type { ReasoningLevel } from '@/lib/engines/types';
import { findAgyBin } from '@/lib/paths';
import { parseSingleJsonObject } from '../events';
import { AiTraderInferenceError } from '../errors';
import { withPrivateTempDir } from '../process';
import type { AiTraderInferenceProvider } from '../types';

export function parseAntigravityStructuredReply(reply: string): unknown {
  if (Buffer.byteLength(reply) > 512_000) {
    throw new AiTraderInferenceError('invalid_output', 'Antigravity returned too much output.');
  }
  return parseSingleJsonObject(reply);
}

export async function runAntigravityStructured(options: {
  model: string;
  reasoning: ReasoningLevel;
  prompt: string;
  systemPrompt: string;
  schema: unknown;
  signal: AbortSignal;
  binPath?: string;
  argsPrefix?: string[];
}): Promise<unknown> {
  return withPrivateTempDir(async (cwd) => {
    const geminiDir = path.join(cwd, 'gemini');
    fs.mkdirSync(geminiDir, { recursive: true, mode: 0o700 });
    const result = await runAntigravityMessengerTurn({
      binPath: options.binPath || findAgyBin(),
      argsPrefix: options.argsPrefix,
      cwd,
      readDirs: [],
      prompt: [
        'Return exactly one JSON object matching this schema and no other text:',
        JSON.stringify(options.schema),
        '<application-input>',
        options.prompt,
        '</application-input>',
      ].join('\n'),
      systemPrompt: options.systemPrompt,
      scope: 'contact',
      signal: options.signal,
      appDataDir: 'app-data',
      geminiDir,
      model: options.model,
      clientInfo: {
        name: 'cortex-app-ag-ui',
        title: 'Cortex App AG-UI',
        version: process.env.npm_package_version || '1.0.0',
      },
    });
    return parseAntigravityStructuredReply(result.reply);
  });
}

const unsupported = async (): Promise<never> => {
  throw new AiTraderInferenceError(
    'schema_unsupported',
    'This Antigravity CLI cannot guarantee strict AI Trader output with all tools disabled.',
  );
};

// AI Trader keeps its stricter provider contract. The shared AG-UI path above
// uses one sandboxed ACP turn, but it does not qualify Antigravity for trading.
export const antigravityAiTraderAdapter: AiTraderInferenceProvider = {
  provider: 'antigravity',
  capability: 'unsupported',
  test: unsupported,
  analyzeHyperliquid: unsupported,
};
