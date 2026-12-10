import { getEngine } from '../engines';
import type { EngineKind } from '../engines/types';
import { reportServerError } from '../observability/server';
import { requestSessionOpen, SessionOpenBridgeError, type SessionOpenSurface } from '../session-open/bridge';
import { beginFeatureRecord, featureStage, finishFeatureRecord } from '../self-debug/feature-store';
import { ConversationMcpError, type Arguments } from './contract';

export async function openConversationSession(args: Arguments): Promise<Record<string, unknown>> {
  const provider = args.provider as EngineKind;
  const surface = (args.surface ?? 'workspace') as SessionOpenSurface;
  const record = beginFeatureRecord({ feature: 'session-operation', operationId: crypto.randomUUID(), provider,
    slug: args.slug, sessionId: args.conversationId }, 'session-open');
  featureStage(record, 'authority_validated', { provider, surface });
  try {
    getEngine(provider).readSession(args.slug, args.conversationId);
    featureStage(record, 'source_resolved', { provider });
  } catch {
    finishFeatureRecord(record, 'failed', { code: 'session_not_found' });
    throw new ConversationMcpError('session_not_found', 'The requested local session could not be read.', 404,
      { diagnosticContext: record });
  }
  try {
    featureStage(record, 'native_open_requested', { surface });
    const result = await requestSessionOpen({ provider, slug: args.slug, sessionId: args.conversationId, surface });
    finishFeatureRecord(record, 'succeeded', { accepted: result.accepted, surface });
    return { state: 'accepted', surface, target: { provider, slug: args.slug, sessionId: args.conversationId } };
  } catch (error) {
    const code = error instanceof SessionOpenBridgeError ? error.code : 'session_open_failed';
    const status = error instanceof SessionOpenBridgeError ? error.status : 503;
    finishFeatureRecord(record, code === 'session_open_outcome_unknown' ? 'unknown' : 'failed', { code, status });
    if (!['desktop_required'].includes(code)) {
      reportServerError(error, { operation: 'request', route: '/api/conversation-mcp', method: 'POST', provider, code, status,
        category: 'operational' });
    }
    throw new ConversationMcpError(code, error instanceof Error ? error.message : 'The session open request failed.', status,
      { diagnosticContext: record });
  }
}
