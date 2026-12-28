import { Check, type LucideIcon } from 'lucide-react';
import styles from './call-assistant-settings.module.css';

export interface CallAssistantStepProps {
  icon: LucideIcon;
  title: string;
  hint: string;
  done: boolean;
  doneLabel: string;
  action?: { label: string; run: () => void };
}

export default function CallAssistantStep({ icon: Icon, title, hint, done, doneLabel, action }: CallAssistantStepProps) {
  return (
    <li className={`${styles.step}${done ? ` ${styles.done}` : ''}`}>
      <span className={styles.marker}>
        {done ? <Check size={16} aria-hidden="true" /> : <Icon size={16} aria-hidden="true" />}
      </span>
      <span className={styles.stepCopy}>
        <span className={styles.stepTitle}>{title}</span>
        <span className={styles.hint}>{hint}</span>
      </span>
      {done ? <span className={styles.doneTag}>{doneLabel}</span> : action ? (
        <button type="button" className={styles.action} onClick={action.run}>{action.label}</button>
      ) : null}
    </li>
  );
}
