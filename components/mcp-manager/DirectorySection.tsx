import type { ReactNode } from 'react';
import { ArrowRight } from 'lucide-react';
import styles from './directory-browser.module.css';

// Primitive: a titled block of rows. `onShowAll` renders the trailing
// "Show all →" link; `columns` lays rows out in one or two columns.
export default function DirectorySection({
  title,
  showAllLabel,
  onShowAll,
  columns = 1,
  children,
}: {
  title: string;
  showAllLabel?: string;
  onShowAll?: () => void;
  columns?: 1 | 2;
  children: ReactNode;
}) {
  return (
    <section className={styles.section}>
      <header className={styles.sectionHead}>
        <h3 className={styles.sectionTitle}>{title}</h3>
        {onShowAll && showAllLabel && (
          <button type="button" className={styles.showAll} onClick={onShowAll}>
            {showAllLabel} <ArrowRight size={14} />
          </button>
        )}
      </header>
      <div className={columns === 2 ? styles.rowsTwoCol : styles.rows}>{children}</div>
    </section>
  );
}
