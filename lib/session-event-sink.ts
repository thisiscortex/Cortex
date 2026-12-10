import type { LiveTurnPublisher } from './live-turn-broker';
import type { SessionStreamEvent } from './session-stream-events';
import { parseAskUserQuestions } from './ask-user-question';
import {
  publishSessionNotification,
  type SessionNotificationActivation,
} from './session-completion-feed';
import type { EngineKind } from './engines/types';

export interface LiveTurnRef {
  current: LiveTurnPublisher | null;
}

export interface CreateSessionEventSinkOptions {
  controller: ReadableStreamDefaultController<Uint8Array>;
  encoder: TextEncoder;
  /**
   * A mutable ref rather than a fixed publisher: both routes create the sink
   * before a `turnId` exists (an early cli-update-in-progress `error` can be
   * sent before the turn is even generated), then call `registerLiveTurn`
   * once the turn is known and set `liveTurn.current`. Reading it lazily on
   * every call means events sent before registration are simply not
   * published — never buffered as if from a turn that didn't register yet.
   */
  liveTurn: LiveTurnRef;
  /**
   * A narrow metadata-only notification observer. It intentionally sees no
   * transcript state and cannot block the owner stream or approval registry.
   */
  notification?: {
    provider: EngineKind;
    label?: () => unknown;
    activation: () => SessionNotificationActivation;
    turnScope: () => string;
  };
}

function identityPatchFromEvent(obj: unknown): { slug?: string; sessionId?: string } | null {
  const withIds = obj as { slug?: unknown; sessionId?: unknown };
  const slug = typeof withIds.slug === 'string' ? withIds.slug : undefined;
  const sessionId = typeof withIds.sessionId === 'string' ? withIds.sessionId : undefined;
  if (!slug && !sessionId) return null;
  return { slug, sessionId };
}

/**
 * Shared NDJSON writer for the two session POST routes
 * (app/api/session/new/route.ts, app/api/session/[slug]/[sessionId]/route.ts).
 * Preserves the exact enqueue semantics both routes already hand-rolled:
 * write once, mark the stream closed and swallow future writes if `enqueue`
 * throws (client disconnect), never reopen it.
 *
 * The one addition is publish-then-enqueue: every event is mirrored into the
 * live-turn broker before it's written to the owner's response body, so an
 * observer never sees an event later than the owner does. Publish is
 * intentionally isolated in its own try/catch — a broker fault must never
 * take down the owner's real turn, which is durable truth regardless of
 * whether anything is observing it
 * (plans/cortex-chat-hud/03-target-architecture.md §3).
 */
export function createSessionEventSink(options: CreateSessionEventSinkOptions): (obj: unknown) => void {
  const { controller, encoder, liveTurn, notification } = options;
  let streamClosed = false;
  return (obj: unknown) => {
    if (notification && obj && typeof obj === 'object' && !Array.isArray(obj)) {
      try {
        const event = obj as { type?: unknown; id?: unknown; kind?: unknown; name?: unknown; input?: unknown; questions?: unknown };
        if (event.type === 'approval'
          && typeof event.id === 'string'
          && event.id.length > 0
          && (event.kind === 'question'
            ? parseAskUserQuestions({ questions: event.questions })
            : event.kind === 'command' || event.kind === 'file' || event.kind === 'tool' || event.kind === 'plan')) {
          publishSessionNotification({
            kind: event.kind === 'question' ? 'question_required' : 'approval_required',
            activation: notification.activation(),
            label: notification.label?.(),
            approvalId: event.id,
            dedupKey: `${event.kind === 'question' ? 'question' : 'approval'}:${notification.provider}:${notification.turnScope()}:${event.id}`,
          });
        }
        if (event.type === 'tool'
          && event.name === 'AskUserQuestion'
          && typeof event.id === 'string'
          && event.id.length > 0
          && parseAskUserQuestions(event.input)) {
          publishSessionNotification({
            kind: 'question_required',
            activation: notification.activation(),
            label: notification.label?.(),
            dedupKey: `question:${notification.provider}:${notification.turnScope()}:${event.id}`,
          });
        }
      } catch {
        // Native attention is observational. A malformed event or feed error
        // must never delay approval delivery, provider execution, or cleanup.
      }
    }
    if (liveTurn.current) {
      try {
        // On a new session, the provider identifies itself for the first
        // time somewhere mid-stream (typically on its `done`/goal event) —
        // update the broker's lookup as soon as we see it so a HUD opened
        // against the now-real slug/sessionId can find this turn.
        const patch = identityPatchFromEvent(obj);
        if (patch) liveTurn.current.updateIdentity(patch);
        liveTurn.current.publish(obj as SessionStreamEvent);
      } catch {
        // The broker is an observability transport, not the source of truth;
        // a publish failure must never affect the owner's own stream.
      }
    }
    if (streamClosed) return;
    try {
      controller.enqueue(encoder.encode(JSON.stringify(obj) + '\n'));
    } catch {
      streamClosed = true;
    }
  };
}
