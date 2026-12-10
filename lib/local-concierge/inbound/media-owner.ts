import type { BusinessCallRealtimeAttemptLease } from '../business-realtime-attempt';
import type {
  LocalConciergeBusinessRealtimeAdapter,
  LocalConciergeBusinessRealtimeScope,
} from '../coordinator';
import type { LocalConciergeNativeBridge } from '../native-bridge';
import type { InboundCallSession } from './manager';

const INBOUND_MEDIA_TTL_MS = 30_000;
const INBOUND_RECEPTIONIST_BRIEF = 'An inbound caller reached the user. Answer as the Cortex receptionist.';

interface ActiveInboundMedia {
  scope: LocalConciergeBusinessRealtimeScope;
}

/**
 * Server-only bridge between an already-proven inbound Phone connection and
 * the existing direction-agnostic call-audio route. The renderer receives
 * only the one-use opaque bootstrap, never this lease, the route evidence, or
 * the native operation scope.
 */
export function createInboundCallMediaOwner(input: {
  adapter: LocalConciergeBusinessRealtimeAdapter;
  bridge: () => LocalConciergeNativeBridge;
  now?: () => number;
}) {
  const active = new Map<string, ActiveInboundMedia>();
  const now = input.now || (() => Date.now());

  const scopeFor = (session: Readonly<InboundCallSession>): LocalConciergeBusinessRealtimeScope => Object.freeze({
    owner: Object.freeze({ provider: 'codex', sessionId: session.id }),
    campaignId: session.operation.campaignId,
    attemptId: session.operation.attemptId,
  });

  return Object.freeze({
    async attach(session: Readonly<InboundCallSession>): Promise<{ mediaBootstrap: string }> {
      const scope = scopeFor(session);
      const controller = new AbortController();
      try {
        const proof = await input.adapter.prepare({ ...scope, signal: controller.signal });
        const lease: BusinessCallRealtimeAttemptLease = Object.freeze({
          ...scope,
          origin: session.rendererOrigin,
          nativeRouteDigest: proof.nativeRouteDigest,
          nativeReceiptDigest: proof.nativeReceiptDigest,
          expiresAt: now() + INBOUND_MEDIA_TTL_MS,
        });
        const started = await input.adapter.startMuted({
          lease,
          callBrief: INBOUND_RECEPTIONIST_BRIEF,
          kind: 'inbound',
          signal: controller.signal,
        });
        if (started.muted !== true || typeof started.mediaBootstrap !== 'string' || !started.mediaBootstrap) {
          throw new Error('Inbound call audio did not produce a media bootstrap.');
        }
        active.set(session.id, { scope });
        return Object.freeze({ mediaBootstrap: started.mediaBootstrap });
      } catch (error) {
        await input.adapter.stop(scope).catch(() => {});
        throw error;
      }
    },

    async complete(
      session: Readonly<InboundCallSession>,
      options: { nativeEndObserved: boolean; operatorConfirmedEnd: boolean } = {
        nativeEndObserved: false,
        operatorConfirmedEnd: false,
      },
    ): Promise<void> {
      const record = active.get(session.id);
      try {
        if (record) {
          if (options.nativeEndObserved || options.operatorConfirmedEnd) {
            // Native observation or an explicit operator confirmation is
            // already a terminal Phone decision. Best-effort media cleanup
            // must not strand the route restoration/re-arm behind a second,
            // unrelated Realtime teardown failure.
            await input.adapter.stop(record.scope).catch(() => {});
          } else {
            await input.adapter.stop(record.scope);
          }
        }
        if (options.operatorConfirmedEnd) {
          // The explicit renderer action is the terminal assertion. Release
          // only the captured native audio lease; it must not press End Call
          // or read a disappearing NotificationCenter surface as evidence.
          const status = await input.bridge().releaseInbound(session.operation);
          if (status.state !== 'ended') {
            throw new Error('Inbound Phone audio release was not verified.');
          }
          return;
        }
        if (options.nativeEndObserved) return;
        const status = await input.bridge().hangup(session.operation);
        if (status.state !== 'ended' && status.state !== 'idle') {
          throw new Error('Inbound Phone hangup was not verified.');
        }
      } finally {
        active.delete(session.id);
      }
    },
  });
}
