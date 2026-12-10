import { forgetRealtimeContinuityForSession } from '@/lib/voice/realtime-continuity';
import { voiceHistoryHomeKey } from '@/lib/voice/history-store';
import { removeVoiceHistory } from '@/lib/voice/history-store';
import type { Engine, RunTurnInput } from '@/lib/engines/types';
import { cwdToSlug } from '@/lib/sessions';
import { directoryIdentity } from './location';
import { normalizeSessionCwd } from './path';
import { relocateProviderSession } from './relocate';
import { locateMetadataSessionCwd, resolveMetadataProjectCwd, resolveMetadataSessionCwd } from './resolve';
import { captureCortexSessionMetadata } from './store';

const wrapped = new WeakMap<Engine, Engine>();

/** All Cortex engine callers share write-once capture and directory resolution. */
export function withSessionMetadata(engine: Engine): Engine {
  const existing = wrapped.get(engine);
  if (existing) return existing;
  const result: Engine = {
    ...engine,
    getProjectDirectory: (slug) => resolveMetadataProjectCwd(engine, slug),
    ...(engine.deleteSession ? { deleteSession: (slug: string, sessionId: string) => {
      engine.deleteSession!(slug, sessionId);
      removeVoiceHistory(engine.kind, sessionId);
      forgetRealtimeContinuityForSession(engine.kind, voiceHistoryHomeKey(engine.kind), sessionId);
    } } : {}),
    async runTurn(input: RunTurnInput) {
      // An existing directory chosen by the caller is honored; metadata fills in
      // a missing or dead one and follows a project that was renamed or moved.
      const requested = normalizeSessionCwd(input.cwd);
      const requestedExists = !!requested && !!directoryIdentity(requested);
      const located = input.sessionId && !requestedExists
        ? locateMetadataSessionCwd(engine.kind, input.slug || '', input.sessionId, { locateTranscript: engine.getSessionFilePath })
        : null;
      // A dead path fails clearly rather than letting a lossy slug pick another folder.
      const cwd = requestedExists ? requested : located?.cwd || requested || located?.missing || null;
      if (input.sessionId && located?.cwd && located.relocatedFrom) {
        relocateProviderSession(engine.kind, { sessionId: input.sessionId, from: located.relocatedFrom, to: located.cwd });
      }
      const origin = input.sessionMetadataOrigin || { kind: input.sessionId ? 'resume' : 'create' } as const;
      const save = (sessionId: string, slug = input.slug || (cwd ? cwdToSlug(cwd) : '')) => {
        if (!sessionId) return;
        const identifiedCwd = cwd || resolveMetadataSessionCwd(engine.kind, slug, sessionId, { locateTranscript: engine.getSessionFilePath });
        // Only a directory that exists now becomes first-priority evidence.
        if (!identifiedCwd || !directoryIdentity(identifiedCwd)) return;
        captureCortexSessionMetadata({ provider: engine.kind, sessionId, slug: slug || cwdToSlug(identifiedCwd), cwd: identifiedCwd, origin });
      };
      if (input.sessionId) save(input.sessionId);
      const output = await engine.runTurn({
        ...input,
        ...(cwd ? { cwd } : {}),
        control: {
          ...input.control,
          onSessionResumable: (sessionId) => {
            save(sessionId);
            input.control?.onSessionResumable?.(sessionId);
          },
        },
      });
      save(output.sessionId, output.slug);
      return output;
    },
  };
  wrapped.set(engine, result);
  return result;
}
