import path from 'node:path';
import { stripBrowserMemory } from '@/lib/browser-memory';
import { attachChatChangeSummaries } from '@/lib/chat-change-summary';
import { stripRealtimeDelegationWrapper } from '@/lib/injected-messages';
import { chatMessageUsage } from '@/lib/message-usage';
import { uiRefFromToolResult, uiRefFromTranscriptFact, type McpUiRef } from '@/lib/mcp-ui';
import { parseAttachments } from '@/lib/sessions';
import { humanizeToolJsonText } from '@/lib/engines/codex-text';
import type { ChatMessage } from '@/lib/types';
import type { UsageTokenBuckets } from '@/lib/usage/types';
import type {
  CodexParserHooks,
  CodexParserMessage,
  CodexParserProject,
  CodexParserUsage,
} from './codex-parser';

export interface CodexHostParserPolicyDependencies {
  readonly titleResolver: (text: string, max: number) => string;
  readonly projectResolver: (cwd: string) => CodexParserProject;
  readonly defaultCwd: () => string;
}

const WHATSAPP_PROMPT_PREFIX =
  /^You are a friendly and helpful support assistant[\s\S]*?\n\nUser message:\n/;
const CODEX_CONTEXT_BLOCK = /^(?:<(environment_context|recommended_plugins|turn_aborted|jarvis_live_record)>[\s\S]*?<\/\1>|# AGENTS\.md instructions(?: for[^\r\n]*)?(?:\r?\n)+\s*<INSTRUCTIONS>[\s\S]*?<\/INSTRUCTIONS>)\s*/;

/**
 * Host-only policy used by the synchronous legacy reader today and the page
 * materializer in S05.E. The pure worker never imports this module.
 */
export function createCodexHostParserPolicy(
  dependencies: CodexHostParserPolicyDependencies,
): CodexParserHooks {
  return {
    userTextTransform: materializeCodexUserText,
    parseAttachments: materializeCodexAttachments,
    assistantTextTransform: materializeCodexAssistantText,
    imageUrlResolver: materializeCodexImageUrl,
    usageResolver: (usage: unknown, model: string) => {
      const tokens = codexUsageTokens(usage);
      return tokens ? chatMessageUsage(model, tokens) : null;
    },
    titleResolver: (text, max) => dependencies.titleResolver(text, max),
    projectResolver: (cwd) => dependencies.projectResolver(cwd),
    defaultCwd: dependencies.defaultCwd,
    changeSummaryPolicy: (messages, context) => {
      const hostMessages = messages.map(codexParserMessageToChat);
      const summarized = attachChatChangeSummaries(hostMessages, { cwd: context.effectiveCwd });
      return summarized.map((message, index) => ({
        ...messages[index],
        changeSummary: message.changeSummary,
      }));
    },
    mcpUiResourceIntent: (entry: unknown) => {
      const record = entry && typeof entry === 'object' ? entry as Record<string, unknown> : {};
      const payload = record.payload && typeof record.payload === 'object'
        ? record.payload as Record<string, unknown>
        : record;
      const result = payload.result && typeof payload.result === 'object'
        ? payload.result as Record<string, unknown>
        : null;
      const ok = result?.Ok && typeof result.Ok === 'object' ? result.Ok as Record<string, unknown> : null;
      const ui = uiRefFromToolResult(ok?.content);
      return ui ? { handled: true, ui } : { handled: true };
    },
    mcpUiHostFactIntent: (fact) => {
      const ui = uiRefFromTranscriptFact(fact.content);
      return ui ? { handled: true, ui } : { handled: true };
    },
  };
}

export function materializeCodexUserText(text: string): string | null {
  if (isCodexInjectedContextMessage(text)) return null;
  const visible = stripRealtimeDelegationWrapper(stripWhatsappPreamble(stripBrowserMemory(text)));
  return visible || null;
}

/**
 * Bounded metadata readers need a title-safe variant before truncation. Unlike
 * a rendered user row, a title must discard leading Cortex context blocks even
 * when a real request follows them in the same persisted message.
 */
export function materializeCodexTitleText(text: string): string | null {
  let candidate = text.trimStart();
  while (CODEX_CONTEXT_BLOCK.test(candidate)) candidate = candidate.replace(CODEX_CONTEXT_BLOCK, '');
  return materializeCodexUserText(candidate);
}

export function materializeCodexAttachments(text: string) {
  return parseAttachments(text);
}

export function materializeCodexAssistantText(text: string): string {
  return humanizeToolJsonText(text);
}

export function materializeCodexImageUrl(value: string): string {
  return proxyLocalImageUrl(value);
}

/** Compute one target assistant's legacy-compatible change summary from bounded tool facts. */
export function materializeCodexChangeSummary(
  target: Pick<CodexParserMessage, 'text' | 'timestamp'>,
  toolUses: readonly { readonly name: string; readonly input: unknown }[],
  cwd: string | null,
): ChatMessage['changeSummary'] | undefined {
  const messages: ChatMessage[] = [
    { role: 'user', text: '' },
    { role: 'assistant', text: '', toolUses: toolUses.map((tool) => ({ name: tool.name, input: tool.input })) },
    { role: 'assistant', text: target.text, ...(target.timestamp === undefined ? {} : { timestamp: target.timestamp }) },
  ];
  return attachChatChangeSummaries(messages, { cwd })[2]?.changeSummary;
}

/** Price a pure parser usage record with the same host pricing policy as legacy reads. */
export function materializeCodexUsage(usage: CodexParserUsage | undefined): CodexParserUsage | undefined {
  if (!usage) return undefined;
  return chatMessageUsage(usage.model || 'unknown-codex-model', {
    input: usage.tokens.input,
    output: usage.tokens.output,
    cacheRead: usage.tokens.cacheRead,
    cacheWrite5m: usage.tokens.cacheWrite5m,
    cacheWrite1h: usage.tokens.cacheWrite1h,
  });
}

export function codexParserMessageToChat(message: CodexParserMessage): ChatMessage {
  return {
    role: message.role,
    text: message.text,
    ...(message.model ? { model: message.model } : {}),
    ...(message.toolUses?.length ? {
      toolUses: message.toolUses.map((tool) => ({
        name: tool.name,
        input: tool.input,
        ...(tool.ui ? { ui: tool.ui as McpUiRef } : {}),
      })),
    } : {}),
    ...(message.images?.length ? { images: message.images } : {}),
    ...(message.files?.length ? { files: message.files } : {}),
    ...(message.changeSummary ? { changeSummary: message.changeSummary as ChatMessage['changeSummary'] } : {}),
    ...(message.usage ? { usage: message.usage as ChatMessage['usage'] } : {}),
    ...(message.thinking ? { thinking: message.thinking } : {}),
    ...(message.phase ? { phase: message.phase } : {}),
    ...(message.subagentEvent ? { subagentEvent: message.subagentEvent } : {}),
    ...(message.timestamp !== undefined ? { timestamp: message.timestamp } : {}),
  };
}

function isCodexInjectedContextMessage(text: string): boolean {
  let rest = text.trim();
  if (!CODEX_CONTEXT_BLOCK.test(rest)) return false;
  while (CODEX_CONTEXT_BLOCK.test(rest)) rest = rest.replace(CODEX_CONTEXT_BLOCK, '');
  return rest.trim() === '';
}

function stripWhatsappPreamble(text: string): string {
  return text.replace(WHATSAPP_PROMPT_PREFIX, '');
}

function proxyLocalImageUrl(value: string): string {
  if (/^(?:https?:|data:|\/api\/)/i.test(value)) return value;
  let filePath = value;
  if (filePath.startsWith('file://')) filePath = decodeURIComponent(filePath.slice('file://'.length));
  if (path.isAbsolute(filePath)) return `/api/local-file?path=${encodeURIComponent(filePath)}`;
  return value;
}

function codexUsageTokens(usage: unknown): UsageTokenBuckets | null {
  if (!usage || typeof usage !== 'object') return null;
  const value = usage as Record<string, unknown>;
  const inputTokens = safeNumber(value.input_tokens);
  const outputTokens = safeNumber(value.output_tokens);
  const totalTokens = safeNumber(value.total_tokens);
  const cachedInputTokens = Math.min(inputTokens, safeNumber(value.cached_input_tokens));
  if (inputTokens + outputTokens === 0 && totalTokens > 0) return null;
  return {
    input: inputTokens - cachedInputTokens,
    output: outputTokens,
    cacheRead: cachedInputTokens,
    cacheWrite5m: 0,
    cacheWrite1h: 0,
  };
}

function safeNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}
