'use client';

import { useId } from 'react';
import {
  ChevronDown,
  FileCode2,
  GitCompareArrows,
  Globe2,
  MessageSquareText,
  PanelsTopLeft,
  Smartphone,
  SquareTerminal,
} from 'lucide-react';
import styles from './session-workbench.module.css';

export type SessionWorkbenchTool = 'changes' | 'terminal' | 'files' | 'side-chat' | 'mobile-emulator' | 'new-page' | 'more-tools';

export interface SessionWorkbenchSuggestion { title: string; url: string }

export const SESSION_WORKBENCH_TOOLS: readonly SessionWorkbenchTool[] = [
  'changes', 'terminal', 'files', 'side-chat', 'mobile-emulator', 'new-page', 'more-tools',
];

const ICONS = {
  changes: GitCompareArrows,
  terminal: SquareTerminal,
  files: FileCode2,
  'side-chat': MessageSquareText,
  'mobile-emulator': Smartphone,
  'new-page': Globe2,
  'more-tools': PanelsTopLeft,
} as const;

export function NewTabLauncher({
  labels,
  enabled = {},
  suggestions = [],
  onSelect,
  onOpenSuggestion,
}: {
  labels: {
    title: string;
    tools: string;
    suggested: string;
    emptySuggested: string;
    names: Record<SessionWorkbenchTool, string>;
  };
  enabled?: Partial<Record<SessionWorkbenchTool, boolean>>;
  suggestions?: readonly SessionWorkbenchSuggestion[];
  onSelect: (tool: SessionWorkbenchTool) => void;
  onOpenSuggestion: (suggestion: SessionWorkbenchSuggestion) => void;
}) {
  const suggestedHeadingId = useId();
  return (
    <div className={styles.launcher}>
      <div className={styles.launcherContent}>
        <h2 className={styles.launcherTitle}>{labels.title}</h2>
        <WorkbenchToolMenu labels={{ tools: labels.tools, names: labels.names }} enabled={enabled} onSelect={onSelect} />
        <section className={styles.launcherSection} aria-labelledby={suggestedHeadingId}>
          <h3 id={suggestedHeadingId} className={styles.sectionTitle}>{labels.suggested}</h3>
          {suggestions.length ? (
            <div className={styles.suggestionGrid}>
              {suggestions.slice(0, 8).map((suggestion) => (
                <button key={suggestion.url} type="button" className={styles.suggestion} onClick={() => onOpenSuggestion(suggestion)}>
                  <span className={styles.suggestionIcon}><Globe2 size={19} aria-hidden="true" /></span>
                  <strong>{suggestion.title}</strong>
                  <span>{hostLabel(suggestion.url)}</span>
                </button>
              ))}
            </div>
          ) : <p className={styles.emptySuggested}>{labels.emptySuggested}</p>}
        </section>
      </div>
    </div>
  );
}

export function WorkbenchToolMenu({
  labels,
  enabled = {},
  tools = SESSION_WORKBENCH_TOOLS,
  onSelect,
}: {
  labels: { tools: string; names: Record<SessionWorkbenchTool, string> };
  enabled?: Partial<Record<SessionWorkbenchTool, boolean>>;
  tools?: readonly SessionWorkbenchTool[];
  onSelect: (tool: SessionWorkbenchTool) => void;
}) {
  const headingId = useId();
  return (
    <section className={`${styles.launcherSection} ${styles.toolMenu}`} aria-labelledby={headingId}>
      <h3 id={headingId} className={styles.sectionTitle}>{labels.tools}</h3>
      <div className={styles.toolGrid}>
        {tools.map((tool) => {
          const Icon = ICONS[tool];
          return (
            <button
              key={tool}
              type="button"
              className={styles.toolButton}
              disabled={enabled[tool] === false}
              onClick={() => onSelect(tool)}
            >
              <span className={styles.toolIcon}><Icon size={17} aria-hidden="true" /></span>
              <span className={styles.toolLabel}>{labels.names[tool]}</span>
              {tool === 'more-tools' ? <ChevronDown size={15} aria-hidden="true" className={styles.toolChevron} /> : null}
            </button>
          );
        })}
      </div>
    </section>
  );
}

function hostLabel(value: string): string {
  try { return new URL(value).host; } catch { return value; }
}
