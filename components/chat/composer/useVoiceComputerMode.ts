import { useCallback, useState } from 'react';
import type { ComputerBackend } from '@/lib/computer-backend';

type Heard = { computerControl?: boolean; computerBackend?: ComputerBackend };

/**
 * What the running voice call really uses. The chat's own toggle and picker
 * lag behind for a chat not saved yet, so what the server reports wins until
 * the user changes them again.
 */
export function useVoiceComputerMode(chatComputerOn: boolean, chatBackend: ComputerBackend | undefined) {
  const [heard, setHeard] = useState<Heard>({});
  const [seen, setSeen] = useState({ chatComputerOn, chatBackend });
  if (seen.chatComputerOn !== chatComputerOn || seen.chatBackend !== chatBackend) {
    setSeen({ chatComputerOn, chatBackend });
    setHeard((current) => ({
      computerControl: seen.chatComputerOn === chatComputerOn ? current.computerControl : undefined,
      computerBackend: seen.chatBackend === chatBackend ? current.computerBackend : undefined,
    }));
  }
  const computerOn = heard.computerControl ?? chatComputerOn;
  const started = useCallback((computerBackend: ComputerBackend | undefined) => setHeard({ computerBackend }), []);
  const changed = useCallback((patch: Heard) => setHeard((current) => ({
    computerControl: patch.computerControl ?? current.computerControl,
    computerBackend: patch.computerBackend ?? current.computerBackend,
  })), []);
  return {
    computerOn,
    turbo: computerOn && (heard.computerBackend ?? chatBackend) === 'skydive-reverse',
    started,
    changed,
  };
}
