import { useCallback, type RefObject } from 'react';
import { useRangePosition } from './useRangePosition';
import styles from './selection.module.css';
export interface SelectionAction {
  id: string;
  label: string;
  enabled: boolean;
  onSelect: () => void;
}
export function SelectionActionToolbar({
  bodyRef,
  range,
  actions,
}: {
  bodyRef: RefObject<HTMLElement | null>;
  range: Range;
  actions: SelectionAction[];
}) {
  const resolve = useCallback(() => range, [range]);
  const { panelRef, position } = useRangePosition(bodyRef, resolve, 'content');
  return (
    <div
      ref={panelRef}
      role="toolbar"
      aria-label={actions.map((action) => action.label).join(', ')}
      data-selection-ui
      className={styles.toolbar}
      style={position ? { left: position.left, top: position.top } : { visibility: 'hidden' }}
    >
      {actions
        .filter((action) => action.enabled)
        .map((action) => (
          <button
            key={action.id}
            type="button"
            onMouseDown={(event) => event.preventDefault()}
            onClick={action.onSelect}
          >
            {action.label}
          </button>
        ))}
    </div>
  );
}
