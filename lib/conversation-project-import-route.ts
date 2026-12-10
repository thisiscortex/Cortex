import type {
  ConversationProjectImportProgress,
  ImportConversationProjectInput,
  ImportConversationProjectResult,
} from '@/lib/conversation-project';
import { continueInCliCapability, isUiConversationSource, UI_CONVERSATION_SOURCE_IDS, type UiConversationSource } from '@/lib/ui-conversation-sources';
import { WEB_HISTORY_DESKTOP_REQUIRED_CODE, WEB_HISTORY_PROTOCOL_CHANGED_CODE, WEB_HISTORY_RATE_LIMITED_CODE } from '@/lib/web-conversation-types';

const SOURCE_ERROR = `source must be one of ${UI_CONVERSATION_SOURCE_IDS.join(', ')}`;

export type ConversationProjectImportRequest = Pick<
  ImportConversationProjectInput,
  'source' | 'conversationId' | 'targetDirectory' | 'parentDirectory'
>;

export type ConversationProjectImportStreamEvent =
  | ({ type: 'progress' } & ConversationProjectImportProgress)
  | { type: 'done'; result: ReturnType<typeof conversationProjectImportResponseBody> }
  | { type: 'error'; error: string; code?: string; actionUrl?: string };

export function wantsConversationProjectNdjson(req: Request): boolean {
  return (req.headers.get('accept') || '').toLowerCase().includes('application/x-ndjson');
}

export function conversationProjectImportErrorStatus(error: unknown): number {
  const code = errorCode(error);
  if (code === WEB_HISTORY_DESKTOP_REQUIRED_CODE) return 503;
  if (code === WEB_HISTORY_RATE_LIMITED_CODE) return 429;
  if (code === WEB_HISTORY_PROTOCOL_CHANGED_CODE) return 502;
  if (typeof code === 'string' && code.startsWith('WEB_HISTORY_')) return 502;
  if (typeof code === 'string' && code.endsWith('_LOGIN_REQUIRED')) return 401;
  const message = errorMessage(error);
  return /invalid|required|must be|not empty|not a directory|cannot be used/i.test(message) ? 400 : 500;
}

export function conversationProjectImportErrorPayload(error: unknown): {
  error: string;
  code?: string;
  actionUrl?: string;
} {
  const code = errorCode(error);
  const actionUrl = errorActionUrl(error);
  return {
    error: errorMessage(error),
    ...(code ? { code } : {}),
    ...(actionUrl ? { actionUrl } : {}),
  };
}

export function conversationProjectImportResponseBody(result: ImportConversationProjectResult) {
  return {
    projectPath: result.projectPath,
    archivePath: result.archivePath,
    bootstrapPrompt: result.bootstrapPrompt,
    archive: {
      format: result.archive.format,
      version: result.archive.version,
      id: result.archive.id,
      title: result.archive.title,
      source: result.archive.source,
      completeness: result.archive.completeness,
    },
    report: result.report,
  };
}

export function parseConversationProjectImportRequest(body: any): (
  { ok: true; value: ConversationProjectImportRequest }
  | { ok: false; error: string; status: number }
) {
  const source = body.source as UiConversationSource;
  const conversationId = typeof body.conversationId === 'string' ? body.conversationId.trim() : '';
  const targetDirectory = typeof body.targetDirectory === 'string' ? body.targetDirectory.trim() : undefined;
  const parentDirectory = typeof body.parentDirectory === 'string' ? body.parentDirectory.trim() : undefined;

  if (!isUiConversationSource(source)) {
    return { ok: false, error: SOURCE_ERROR, status: 400 };
  }
  const capability = continueInCliCapability(source);
  if (!capability.supported) {
    return { ok: false, error: capability.reason, status: 400 };
  }
  if (!conversationId) {
    return { ok: false, error: 'conversationId is required', status: 400 };
  }
  if (targetDirectory && parentDirectory) {
    return { ok: false, error: 'Provide targetDirectory or parentDirectory, not both', status: 400 };
  }

  return {
    ok: true,
    value: {
      source,
      conversationId,
      targetDirectory,
      parentDirectory,
    },
  };
}

export function streamConversationProjectImport(
  input: ConversationProjectImportRequest,
  importer: (input: ImportConversationProjectInput) => Promise<ImportConversationProjectResult>,
): Response {
  const encoder = new TextEncoder();
  const headers = new Headers({
    'Cache-Control': 'no-store',
    'Content-Type': 'application/x-ndjson; charset=utf-8',
  });
  const stream = new ReadableStream({
    start(controller) {
      const send = (event: ConversationProjectImportStreamEvent) => {
        controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      };
      void (async () => {
        try {
          const result = await importer({
            ...input,
            onProgress: (progress) => send({ type: 'progress', ...progress }),
          });
          send({ type: 'done', result: conversationProjectImportResponseBody(result) });
        } catch (error) {
          send({ type: 'error', ...conversationProjectImportErrorPayload(error) });
        } finally {
          controller.close();
        }
      })();
    },
  });
  return new Response(stream, { headers });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Conversation import failed';
}

function errorCode(error: unknown): string | undefined {
  return typeof (error as { code?: unknown })?.code === 'string'
    ? (error as { code: string }).code
    : undefined;
}

function errorActionUrl(error: unknown): string | undefined {
  return typeof (error as { actionUrl?: unknown })?.actionUrl === 'string'
    ? (error as { actionUrl: string }).actionUrl
    : undefined;
}
