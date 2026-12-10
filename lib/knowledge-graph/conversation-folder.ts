// Client-safe: Global Search resolves sidebar placements without the vault readers.
const CONVERSATION_DOC_ID = /^conversation(?:-turn)?:([^:]+):(.+)\/([^/#]+)(?:#\d+)?$/;

export interface ConversationDocIdentity {
  provider: string;
  slug: string;
  sessionId: string;
}

export function parseConversationDocId(docId: string): ConversationDocIdentity | null {
  const match = CONVERSATION_DOC_ID.exec(docId);
  if (!match) return null;
  return { provider: match[1], slug: match[2], sessionId: match[3] };
}

/**
 * A vault note keeps the project label from when it was written, which may since
 * have been renamed or may be the raw dash-encoded slug. The live label wins; a
 * stored slug is no name at all, so that result shows no folder.
 */
export function conversationFolderLabel(
  slug: string,
  storedLabel: string | undefined,
  liveLabel: string | undefined,
): string | undefined {
  const live = liveLabel?.trim();
  if (live && live !== slug) return live;
  const stored = storedLabel?.trim();
  if (!stored || stored === slug || stored === slug.replace(/^-/, '')) return undefined;
  return stored;
}

/**
 * The sidebar's live name (the user's rename, else the provider's title) beats the
 * title stored when the vault note was written, which is often the first message.
 * A live placeholder (the session id prefix, or a provider's "new chat" default)
 * is no name at all, so the stored title stays.
 */
export function conversationTitle(
  sessionId: string,
  storedTitle: string,
  liveTitle: string | undefined,
  placeholderTitles: readonly string[] = [],
): string {
  const live = liveTitle?.trim();
  if (!live || placeholderTitles.includes(live)) return storedTitle;
  const idPrefix = sessionId.slice(0, 8);
  if (idPrefix && (live.endsWith(`${idPrefix}...`) || live.endsWith(`${idPrefix}…`))) return storedTitle;
  return live;
}
