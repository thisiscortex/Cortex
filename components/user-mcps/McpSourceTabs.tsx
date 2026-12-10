import { useTranslations } from 'next-intl';
import styles from './user-mcps.module.css';

export type McpSource = 'provider' | 'mine';

// Primitive: the "MCP from provider | My MCPs" switch in the MCP manager.
export default function McpSourceTabs({ value, onChange }: { value: McpSource; onChange: (next: McpSource) => void }) {
  const t = useTranslations('mcpManager');
  const tabs: { id: McpSource; label: string }[] = [
    { id: 'provider', label: t('providerMcps') },
    { id: 'mine', label: t('myMcps') },
  ];
  return (
    <div className={styles.sourceTabs} role="tablist" aria-label={t('mcpSources')}>
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={value === tab.id}
          tabIndex={value === tab.id ? 0 : -1}
          className={`${styles.sourceTab}${value === tab.id ? ` ${styles.sourceTabActive}` : ''}`}
          onClick={() => onChange(tab.id)}
          onKeyDown={(event) => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            const next = event.key === 'Home' ? 'provider' : event.key === 'End' ? 'mine' : value === 'provider' ? 'mine' : 'provider';
            onChange(next);
            const buttons = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
            buttons?.[next === 'provider' ? 0 : 1]?.focus();
          }}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}
