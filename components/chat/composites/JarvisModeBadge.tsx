import { AudioLines, Radio, Zap } from 'lucide-react';
import styles from './JarvisModeBadge.module.css';

export type JarvisMode = 'voice' | 'live' | 'turbo';

const MODES = {
  voice: { label: 'Jarvis Voice', Icon: AudioLines },
  live: { label: 'Live', Icon: Radio },
  turbo: { label: 'Jarvis Turbo', Icon: Zap },
} as const;

/** The badge's colours, for the orb that sits beside it. */
export const JARVIS_MODE_TINT = {
  voice: ['#4f46e5', '#0284c7'],
  turbo: ['#ea580c', '#db2777'],
} as const;

/** Which Jarvis is on: product names, so they are not translated. */
export function JarvisModeBadge({ mode }: { mode: JarvisMode }) {
  const { label, Icon } = MODES[mode];
  return (
    <span className={`${styles.badge} ${styles[mode]}`} data-jarvis-mode={mode}>
      <Icon size={11} strokeWidth={2.6} aria-hidden="true" />
      {label}
    </span>
  );
}
