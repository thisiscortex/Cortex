import { useTranslations } from 'next-intl';
import type { CSSProperties } from 'react';
import './LazyPanelFallback.css';

/**
 * Minimal loading placeholder for dynamically imported panels. Rendered only
 * while the split chunk loads on first open — never during SSR (all dynamic
 * usages are ssr: false) and never on repeat visits once cached.
 */
export function LazyPanelFallback({ label, minHeight = 320 }: { label: string; minHeight?: number }) {
  const ui = useTranslations('interfaceLabels');
  const style = { '--lazy-panel-min-height': `${minHeight}px` } as CSSProperties;
  return (
    <div className="lazy-panel-fallback" style={style} role="status" aria-label={ui('loadingValue', { value: label })}>
      <span className="lazy-panel-fallback-spinner" aria-hidden="true" />
    </div>
  );
}

export default LazyPanelFallback;
