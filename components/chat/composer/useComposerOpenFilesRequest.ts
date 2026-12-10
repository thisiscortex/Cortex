import { useEffect, type RefObject } from 'react';
import { COMPOSER_OPEN_FILES_DOM_EVENT } from '@/components/session-workspace/composerRequest';

/**
 * Opens the composer's file picker when the running agent turn asks for files
 * (`cortex.composer_open_file_picker`). Does nothing while attachments are
 * disabled, so a request can never bypass the composer's own gating.
 */
export function useComposerOpenFilesRequest(
  inputRef: RefObject<HTMLInputElement | null>,
  disabled: boolean | undefined,
): void {
  useEffect(() => {
    if (disabled) return undefined;
    const open = () => {
      const input = inputRef.current;
      if (!input || input.disabled) return;
      try {
        if (typeof input.showPicker === 'function') input.showPicker();
        else input.click();
      } catch {
        // The browser refused a picker without a fresh user gesture; the
        // paperclip stays available and the agent's message tells the user.
      }
    };
    window.addEventListener(COMPOSER_OPEN_FILES_DOM_EVENT, open);
    return () => window.removeEventListener(COMPOSER_OPEN_FILES_DOM_EVENT, open);
  }, [disabled, inputRef]);
}
