import { useEffect, useState, type RefObject } from 'react';
import { readTranscriptSelection, type TranscriptSelection } from './transcriptRange';
export function useTranscriptSelection(
  bodyRef: RefObject<HTMLElement | null>,
  enabled: boolean,
  sessionKey: string,
  readOnlyBefore: number,
) {
  const [selected, setSelected] = useState<{ owner: string; value: TranscriptSelection } | null>(
    null,
  );
  useEffect(() => {
    if (!enabled) return;
    let pointer = 'mouse';
    const track = (event: PointerEvent) => {
      if (!(event.target as Element)?.closest('[data-selection-ui]')) pointer = event.pointerType;
    };
    const update = () => {
      const active = document.activeElement;
      if (active?.closest('[data-selection-ui]')) return;
      const root = bodyRef.current;
      const value =
        root && pointer !== 'touch' && pointer !== 'pen'
          ? readTranscriptSelection(root, document.getSelection(), readOnlyBefore)
          : null;
      setSelected(value ? { owner: sessionKey, value } : null);
    };
    document.addEventListener('pointerdown', track, true);
    document.addEventListener('selectionchange', update);
    return () => {
      document.removeEventListener('pointerdown', track, true);
      document.removeEventListener('selectionchange', update);
    };
  }, [bodyRef, enabled, sessionKey, readOnlyBefore]);
  return {
    selection: enabled && selected?.owner === sessionKey ? selected.value : null,
    clear: () => {
      setSelected(null);
      document.getSelection()?.removeAllRanges();
    },
  };
}
