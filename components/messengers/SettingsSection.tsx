import type { ReactNode } from 'react';
import styles from './settings-section.module.css';

/**
 * One titled group of a messenger settings dialog: a heading, an optional
 * one-line explanation and header action, and the controls below. Presentational
 * only, so both the WhatsApp and the Telegram dialogs share the same rhythm.
 */
export default function SettingsSection({
  title,
  description,
  action,
  divided = false,
  step,
  flat = false,
  children,
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  /** Separates each direct child with a hairline. */
  divided?: boolean;
  /** Shown as a numbered badge before the title, for sections that make up the setup flow. */
  step?: number;
  /** No card of its own: a hairline-separated group, for sections nested inside another card. */
  flat?: boolean;
  children: ReactNode;
}) {
  return (
    <section className={`${styles.section}${flat ? ` ${styles.flat}` : ''}`} aria-label={title}>
      <div className={styles.head}>
        {step ? <span className={styles.step} aria-hidden="true">{step}</span> : null}
        <div className={styles.heading}>
          <h3 className={styles.title}>{title}</h3>
          {description ? <p className={styles.description}>{description}</p> : null}
        </div>
        {action ? <div className={styles.action}>{action}</div> : null}
      </div>
      <div className={`${styles.body}${divided ? ` ${styles.divided}` : ''}`}>{children}</div>
    </section>
  );
}
