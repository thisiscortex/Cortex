import type { CSSProperties } from 'react';
import { Folder } from 'lucide-react';
import GlobalSearchHighlight from './GlobalSearchHighlight';

/** The folder a search result lives in, so same-titled conversations can be told apart. */
export default function GlobalSearchFolderLabel({ label, query }: { label: string; query: string }) {
  return (
    <span style={styles.row} title={label}>
      <Folder size={11} aria-hidden="true" style={styles.icon} />
      <span style={styles.label}><GlobalSearchHighlight text={label} query={query} /></span>
    </span>
  );
}

const styles: Record<string, CSSProperties> = {
  row: {
    display: 'inline-flex',
    alignItems: 'center',
    flexShrink: 0,
    marginLeft: 'auto',
    gap: 4,
    minWidth: 0,
    maxWidth: '40%',
    padding: '2px 7px',
    borderRadius: 5,
    background: 'rgba(var(--cortex-line), 0.09)',
    fontSize: 11,
    fontWeight: 500,
    color: 'var(--cortex-text-2)',
  },
  icon: { flexShrink: 0, color: 'var(--cortex-accent)' },
  label: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
};
