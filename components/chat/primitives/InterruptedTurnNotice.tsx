import { CircleStop } from 'lucide-react';
import styles from '../../subagents/subagents.module.css';

export function InterruptedTurnNotice({ text }: { text: string }) {
  return <div className={styles.parentInterrupted} role="status">
    <CircleStop size={14} aria-hidden="true" />
    <span>{text}</span>
  </div>;
}
