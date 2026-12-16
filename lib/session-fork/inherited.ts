import type { EngineKind } from '@/lib/engines/types';
import type { ChatMessage } from '@/lib/types';
import { projectSessionForkMessages, type PortableSessionForkMessage } from './history';
import { readSessionForkSnapshot } from './snapshot';
import { findSessionForkByTarget } from './target-store';

type Snapshot = ReturnType<typeof readSessionForkSnapshot>;

function inheritedBy(
  session: { readonly provider: EngineKind; readonly sessionId: string },
  root: string | undefined,
  seen: ReadonlySet<string>,
): readonly ChatMessage[] {
  const forkId = findSessionForkByTarget({ provider: session.provider, sessionId: session.sessionId, root });
  if (!forkId || seen.has(forkId)) return [];
  try {
    return readLineage(forkId, root, seen).messages;
  } catch {
    // An unreadable ancestor archive must not block forking or opening its descendants.
    return [];
  }
}

function readLineage(forkId: string, root: string | undefined, seen: ReadonlySet<string>): Snapshot {
  const snapshot = readSessionForkSnapshot({ forkId, root });
  const inherited = inheritedBy(snapshot.manifest.boundary.source, root, new Set(seen).add(forkId));
  if (!inherited.length) return snapshot;
  const own: readonly PortableSessionForkMessage[] = projectSessionForkMessages(snapshot.messages);
  const alreadyFlat = inherited.length <= own.length
    && inherited.every((message, index) => message.role === own[index].role && message.text === own[index].text);
  if (alreadyFlat) return snapshot;
  const messages = [...inherited, ...snapshot.messages];
  return { manifest: { ...snapshot.manifest, messageCount: messages.length }, messages };
}

/**
 * History a session received when it was itself created as a fork. A provider
 * transcript holds only the session's own turns, so a new fork of that session
 * must prepend these. Empty for a session that is not a fork.
 */
export function sessionForkInheritedMessages(input: {
  readonly provider: EngineKind;
  readonly sessionId: string;
  readonly root?: string;
}): readonly ChatMessage[] {
  return inheritedBy(input, input.root, new Set());
}

/**
 * A fork's full inherited history. New archives are already flat; an archive
 * published before fork-of-fork flattening gets its missing ancestors prepended.
 */
export function readSessionForkLineage(input: { readonly forkId: string; readonly root?: string }): Snapshot {
  return readLineage(input.forkId, input.root, new Set());
}
