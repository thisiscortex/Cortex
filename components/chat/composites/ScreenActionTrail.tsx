import { ArrowUpDown, Check, CornerDownLeft, Keyboard, MousePointer2, MousePointerClick, Play, X } from 'lucide-react';
import type { ScreenAction } from '@/lib/voice/screen-action';
import styles from './ScreenActionTrail.module.css';

const ICONS = {
  start: Play, move: MousePointer2, click: MousePointerClick, type: Keyboard,
  key: CornerDownLeft, scroll: ArrowUpDown, done: Check, failed: X,
} as const;

export function ScreenActionTrail({ actions }: { actions: Array<ScreenAction & { id: number }> }) {
  if (!actions.length) return null;
  return (
    <ol className={styles.trail} aria-label="Screen actions">
      {actions.map((action) => {
        const Icon = ICONS[action.kind];
        return (
          <li key={action.id} className={`${styles.step} ${styles[action.kind] || ''}`} title={action.detail}>
            <Icon size={12} strokeWidth={2.2} aria-hidden="true" />
            <span>{action.kind}</span>
            {action.detail && action.kind !== 'done' && <code>{action.detail}</code>}
          </li>
        );
      })}
    </ol>
  );
}
