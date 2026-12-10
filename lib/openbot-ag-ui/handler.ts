import { timingSafeEqual } from 'node:crypto';
import type { RunTurnInput } from '@/lib/engines/types';
import {
  OPENBOT_AG_UI_ERROR_CODES,
  OpenbotAgUiRequestError,
  readOpenbotAgUiRequest,
  type OpenbotAgUiErrorCode,
} from './contract';
import {
  buildOpenbotAgUiPrompt,
  OpenbotAgUiReplyClassifier,
  openbotAgUiToolInstructions,
} from './prompt';

export type OpenbotAgUiDiagnostic =
  | { event: 'run_started'; runId: string; bodyBytes: number; messageCount: number; toolCount: number; roles: string[] }
  | { event: 'run_finished'; runId: string; outcome: 'text' | 'tool' | 'empty'; toolName?: string }
  | { event: 'run_error'; runId: string; code: OpenbotAgUiErrorCode };

export interface OpenbotAgUiHandlerDependencies {
  getExpectedToken(): string | undefined;
  getAgentCwd(): string;
  runTurn(input: RunTurnInput): Promise<unknown>;
  noteRun(entry: OpenbotAgUiDiagnostic): void;
}

function jsonError(message: string, code: OpenbotAgUiErrorCode, status: number): Response {
  return Response.json(
    { error: message, code },
    { status, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } },
  );
}

function suppliedToken(request: Request): string {
  return (request.headers.get('x-openbot-agent-token') || request.headers.get('authorization') || '')
    .replace(/^Bearer\s+/i, '')
    .trim();
}

function tokenMatches(expected: string | undefined, actual: string): boolean {
  if (!expected || !actual) return false;
  const left = Buffer.from(expected);
  const right = Buffer.from(actual);
  return left.length === right.length && timingSafeEqual(left, right);
}

function publicRunError(error: unknown, signal: AbortSignal): { message: string; code: OpenbotAgUiErrorCode } {
  const name = error instanceof Error ? error.name : '';
  if (signal.aborted || name === 'AbortError' || name === 'InterruptError') {
    return { message: 'The run was cancelled.', code: OPENBOT_AG_UI_ERROR_CODES.runAborted };
  }
  return { message: 'The Cortex provider could not complete the run.', code: OPENBOT_AG_UI_ERROR_CODES.providerError };
}

function safeNote(dependencies: OpenbotAgUiHandlerDependencies, entry: OpenbotAgUiDiagnostic): void {
  try { dependencies.noteRun(entry); } catch { /* diagnostics never own the run */ }
}

function sse(event: Record<string, unknown>): string {
  return `data: ${JSON.stringify(event)}\n\n`;
}

export function createOpenbotAgUiPostHandler(dependencies: OpenbotAgUiHandlerDependencies) {
  return async function openbotAgUiPost(request: Request): Promise<Response> {
    let expected: string | undefined;
    try { expected = dependencies.getExpectedToken(); } catch { expected = undefined; }
    if (!tokenMatches(expected, suppliedToken(request))) {
      return jsonError('Unauthorized.', OPENBOT_AG_UI_ERROR_CODES.unauthorized, 401);
    }

    let input;
    try {
      input = await readOpenbotAgUiRequest(request);
    } catch (error) {
      if (error instanceof OpenbotAgUiRequestError) return jsonError(error.message, error.code, error.status);
      return jsonError('Invalid AG-UI request.', OPENBOT_AG_UI_ERROR_CODES.invalidRequest, 400);
    }

    const { prompt, systemPrompt } = buildOpenbotAgUiPrompt(input.messages);
    if (!prompt) {
      return jsonError(
        'messages must include a user, assistant, or tool turn to answer.',
        OPENBOT_AG_UI_ERROR_CODES.invalidRequest,
        400,
      );
    }
    const toolRules = openbotAgUiToolInstructions(input.tools);
    const fullSystemPrompt = [systemPrompt, toolRules].filter(Boolean).join('\n\n');
    const turnPrompt = input.tools.length ? `${prompt}\n\n${toolRules}` : prompt;
    const messageId = `msg_${input.runId}`;

    safeNote(dependencies, {
      event: 'run_started',
      runId: input.runId,
      bodyBytes: input.bodyBytes,
      messageCount: input.messages.length,
      toolCount: input.tools.length,
      roles: input.messages.map((message) => message.role),
    });

    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        let openedText = false;
        const send = (event: Record<string, unknown>) => {
          try { controller.enqueue(encoder.encode(sse(event))); } catch { /* disconnected client */ }
        };
        const openText = () => {
          if (openedText) return;
          openedText = true;
          send({ type: 'TEXT_MESSAGE_START', messageId, role: 'assistant' });
        };
        const reply = new OpenbotAgUiReplyClassifier((delta) => {
          openText();
          send({ type: 'TEXT_MESSAGE_CONTENT', messageId, delta });
        });

        send({ type: 'RUN_STARTED', threadId: input.threadId, runId: input.runId });
        try {
          await dependencies.runTurn({
            prompt: turnPrompt,
            ...(fullSystemPrompt ? { systemPrompt: fullSystemPrompt } : {}),
            cwd: dependencies.getAgentCwd(),
            permissionMode: 'default',
            providerBrowserAccess: 'disabled',
            signal: request.signal,
            onDelta: (delta) => { if (delta) reply.take(delta); },
          });
          if (request.signal.aborted) throw new DOMException('Run aborted.', 'AbortError');

          const result = reply.finish(input.tools);
          if (result.kind === 'tool') {
            const toolCallId = `call_${input.runId}`;
            send({ type: 'TOOL_CALL_START', toolCallId, toolCallName: result.call.name, parentMessageId: messageId });
            send({ type: 'TOOL_CALL_ARGS', toolCallId, delta: result.call.args });
            send({ type: 'TOOL_CALL_END', toolCallId });
          } else if (result.kind === 'text' && result.text) {
            openText();
            send({ type: 'TEXT_MESSAGE_CONTENT', messageId, delta: result.text });
          }
          if (openedText) send({ type: 'TEXT_MESSAGE_END', messageId });
          send({ type: 'RUN_FINISHED', threadId: input.threadId, runId: input.runId });
          safeNote(dependencies, {
            event: 'run_finished',
            runId: input.runId,
            outcome: result.kind,
            ...(result.kind === 'tool' ? { toolName: result.call.name } : {}),
          });
        } catch (error) {
          if (openedText) send({ type: 'TEXT_MESSAGE_END', messageId });
          const failure = publicRunError(error, request.signal);
          send({ type: 'RUN_ERROR', ...failure });
          safeNote(dependencies, { event: 'run_error', runId: input.runId, code: failure.code });
        } finally {
          try { controller.close(); } catch { /* disconnected client */ }
        }
      },
    });

    return new Response(stream, {
      headers: {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        'x-content-type-options': 'nosniff',
      },
    });
  };
}
