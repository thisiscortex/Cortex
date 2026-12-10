/**
 * Stream event an agent turn sends (through `cortex.composer_open_file_picker`)
 * asking the Cortex window to open the composer's file picker for the user.
 * The renderer re-publishes it as a DOM event so the composer, which owns the
 * file input, can react without SessionsApp holding a reference to it.
 */
export const COMPOSER_OPEN_FILES_DOM_EVENT = 'cortex:composer-open-files';

export interface ComposerOpenFilesEvent {
  type: 'composer_open_files';
  id: string;
}

export function isComposerOpenFilesEvent(value: unknown): value is ComposerOpenFilesEvent {
  const event = value && typeof value === 'object' ? value as Record<string, unknown> : null;
  return !!event && event.type === 'composer_open_files' && typeof event.id === 'string' && !!event.id;
}

/** Returns true when the message was a composer request and has been handled. */
export function handleComposerRequestEvent(msg: unknown): boolean {
  if (!isComposerOpenFilesEvent(msg)) return false;
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(COMPOSER_OPEN_FILES_DOM_EVENT, { detail: { id: msg.id } }));
  return true;
}
