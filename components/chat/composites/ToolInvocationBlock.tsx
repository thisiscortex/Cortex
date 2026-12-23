import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { ToolUse } from '@/lib/types';
import { describeToolUse, formatToolDescription, isRecognizedToolDescription, type ToolDescriptionTranslate } from '@/lib/tool-descriptions';
import { useToolDescriptionTranslate } from '../work/useToolDescriptionTranslate';
import { ChevronRight } from 'lucide-react';
import workStyles from '../work/work.module.css';
import { ScreenTaskSteps } from './ScreenTaskSteps';

export function isImageGenerationTool(name: string): boolean {
  const normalized = name.toLowerCase().replace(/[\s-]+/g, '_');
  return normalized === 'generate_image'
    || normalized.includes('image_generation')
    || normalized.includes('imagegen');
}

export function ImageGenerationSkeleton() {
  const t = useTranslations('chat');

  return (
    <div className="image-generation-skeleton" role="status" aria-label={t('generatingImage')}>
      <div className="image-generation-skeleton-shimmer" aria-hidden="true" />
      <div className="image-generation-skeleton-art" aria-hidden="true">
        <span className="image-generation-skeleton-sun" />
        <span className="image-generation-skeleton-hill image-generation-skeleton-hill-back" />
        <span className="image-generation-skeleton-hill image-generation-skeleton-hill-front" />
      </div>
      <div className="image-generation-skeleton-copy">
        <span className="image-generation-skeleton-title">{t('creatingYourImage')}</span>
        <span className="image-generation-skeleton-subtitle">{t('thePreviewWillAppear')}</span>
      </div>
      <div className="image-generation-skeleton-badge">
        <span className="image-generation-skeleton-dot" aria-hidden="true" />
        {t('generatingImage')}
      </div>
    </div>
  );
}

function useHostTheme(): 'dark' | 'light' {
  const read = () => (document.documentElement.classList.contains('theme-light') ? 'light' : 'dark');
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');

  useEffect(() => {
    setTheme(read());
    const observer = new MutationObserver(() => setTheme(read()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  return theme;
}

const MCP_UI_MIN_HEIGHT = 120;
const MCP_UI_MAX_HEIGHT = 900;

export function McpUiFrame({ ui }: { ui: NonNullable<ToolUse['ui']> }) {
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const [height, setHeight] = useState(260);
  const theme = useHostTheme();

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!frameRef.current || event.source !== frameRef.current.contentWindow) return;
      const data = event.data as { type?: string; payload?: { height?: unknown } } | null;
      if (data?.type !== 'ui-size-change') return;
      const reported = Number(data.payload?.height);
      if (!Number.isFinite(reported)) return;
      setHeight(Math.min(MCP_UI_MAX_HEIGHT, Math.max(MCP_UI_MIN_HEIGHT, Math.ceil(reported))));
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  return (
    <div className="mcp-ui-frame">
      <iframe
        ref={frameRef}
        src={`/api/mcp-ui/${encodeURIComponent(ui.id)}?theme=${theme}`}
        title={ui.uri}
        height={height}
        sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
        referrerPolicy="no-referrer"
        loading="lazy"
      />
    </div>
  );
}

export interface ToolSummary {
  title: string;
  kind: string;
  icon: string;
  primary: string;
  /** True when `primary` is a plain-language description; the card shows it as its title. */
  described: boolean;
  meta: string[];
  body: string;
}

export function summarizeToolUse(tool: ToolUse, translate?: ToolDescriptionTranslate, t?: ReturnType<typeof useTranslations<'chat'>>): ToolSummary {
  const name = tool.name || 'tool';
  const lower = name.toLowerCase();
  const input = normalizeToolInput(tool.input);
  const body = stringifyToolInput(tool.input, input);
  const meta: string[] = [];
  let title = humanizeToolName(name);
  if (title === 'Tool call' && t) title = t('toolGeneric');
  let kind = 'generic';
  let icon = '•';
  let primary = '';

  const command = firstString(input, ['cmd', 'command', 'script', 'chars']);
  const cwd = firstString(input, ['cwd', 'workdir', 'workingDirectory']);
  const filePath = firstString(input, ['path', 'file', 'file_path', 'filename']);
  const query = firstString(input, ['query', 'q', 'search_query']);
  const url = firstString(input, ['url', 'href']);

  if (lower.includes('write_stdin') || lower.includes('exec') || lower.includes('command') || command) {
    title = lower.includes('write_stdin') ? (t?.('toolTerminal') ?? 'Terminal input') : (t?.('toolShell') ?? 'Shell command');
    kind = 'command';
    icon = '$';
    primary = command || firstLine(body);
    if (cwd) meta.push(shortenPathLabel(cwd));
  } else if (lower.includes('apply_patch') || lower.includes('edit') || lower.includes('write')) {
    const files = changedFilesFromToolInput(tool.input, input);
    title = lower.includes('apply_patch') ? (t?.('toolPatch') ?? 'File patch') : lower.includes('write') ? (t?.('toolWrite') ?? 'File write') : (t?.('toolEdit') ?? 'File edit');
    kind = 'file';
    icon = 'Δ';
    primary = files.length ? files.slice(0, 3).join(', ') : filePath || firstLine(body);
    if (files.length > 3) meta.push(t?.('toolMore', { n: files.length - 3 }) ?? `+${files.length - 3} more`);
  } else if (lower.includes('search') || query) {
    title = (t?.('toolSearch') ?? 'Search');
    kind = 'search';
    icon = '?';
    primary = query || firstLine(body);
  } else if (lower.includes('browser') || lower.includes('web') || url) {
    title = lower.includes('web_search') ? (t?.('toolWeb') ?? 'Web search') : (t?.('toolBrowser') ?? 'Browser');
    kind = 'browser';
    icon = '↗';
    primary = url || query || firstLine(body);
  } else if (lower.includes('image') || lower.includes('screenshot')) {
    title = (t?.('toolImage') ?? 'Image');
    kind = 'media';
    icon = '□';
    primary = filePath || url || firstLine(body);
  } else if (lower.includes('approval') || lower.includes('permission')) {
    title = (t?.('toolPermission') ?? 'Permission');
    kind = 'approval';
    icon = '!';
    primary = firstLine(body);
  } else {
    primary = firstLine(body);
  }

  const timeout = firstString(input, ['timeout_ms', 'yield_time_ms']);
  const limit = firstString(input, ['max_output_tokens', 'limit']);
  if (filePath && !primary.includes(filePath)) meta.push(shortenPathLabel(filePath));
  if (timeout) meta.push(`${timeout} ms`);
  if (limit) meta.push(t?.('toolMax', { n: limit }) ?? `${limit} max`);

  // Shared rules also cover cards rendered outside the turn timeline.
  // An unrecognised command keeps "Shell command" and its raw preview line.
  const descriptor = describeToolUse(tool);
  const description = descriptor && isRecognizedToolDescription(descriptor) ? formatToolDescription(descriptor, translate) : '';
  if (description) primary = description;

  return {
    title,
    kind,
    icon,
    primary: compactWhitespace(primary).slice(0, 220),
    described: !!description,
    meta: Array.from(new Set(meta)).slice(0, 4),
    body,
  };
}

export function normalizeToolInput(input: unknown): Record<string, unknown> {
  if (!input) return {};
  if (typeof input === 'string') {
    try {
      const parsed = JSON.parse(input);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
    } catch {
      return {};
    }
  }
  return typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {};
}

export function stringifyToolInput(raw: unknown, normalized: Record<string, unknown>): string {
  if (typeof raw === 'string') {
    try {
      return JSON.stringify(JSON.parse(raw), null, 2);
    } catch {
      return raw;
    }
  }
  try {
    // JSON.stringify returns undefined (instead of throwing) for undefined,
    // function and symbol inputs. A tool call whose input has not arrived yet
    // (a just-started live call) must still render, so fall back to ''.
    const stringified = JSON.stringify(Object.keys(normalized).length ? normalized : raw, null, 2);
    return typeof stringified === 'string' ? stringified : '';
  } catch {
    return String(raw ?? '');
  }
}

export function firstString(input: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = input[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return '';
}

export function firstLine(value: string): string {
  return value.split(/\r?\n/).find((line) => line.trim())?.trim() || '';
}

export function compactWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

export function humanizeToolName(name: string): string {
  const cleaned = name
    .replace(/^mcp__/, '')
    .replace(/[_:.-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'Tool call';
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

export function shortenPathLabel(value: string): string {
  const normalized = value.replaceAll('\\', '/');
  const parts = normalized.split('/').filter(Boolean);
  if (parts.length <= 2) return normalized;
  return `${parts[parts.length - 2]}/${parts[parts.length - 1]}`;
}

export function changedFilesFromToolInput(raw: unknown, input: Record<string, unknown>): string[] {
  const patch = typeof raw === 'string'
    ? raw
    : firstString(input, ['changes', 'patch', 'input']);
  const files: string[] = [];
  for (const line of patch.split(/\r?\n/)) {
    const match = line.match(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/);
    if (match) files.push(shortenPathLabel(match[1].trim()));
  }
  const directPath = firstString(input, ['path', 'file', 'file_path', 'filename']);
  if (directPath) files.push(shortenPathLabel(directPath));
  return Array.from(new Set(files));
}

export function ToolUseView({ tool, live = false, showUi = true, compact = false }: { tool: ToolUse; live?: boolean; showUi?: boolean; compact?: boolean }) {
  const t = useTranslations('chat');
  const translateTool = useToolDescriptionTranslate();
  const [open, setOpen] = useState(false);
  const summary = useMemo(() => summarizeToolUse(tool, translateTool, t), [tool, translateTool, t]);
  const generatingImage = live && isImageGenerationTool(tool.name);
  // Codex calls MCP tools from an `exec` script, so look in the call text too.
  const screenCall = /run_screen_task$/.test(tool.name)
    ? firstString(normalizeToolInput(tool.input), ['prompt', 'task'])
    : summary.body.includes('run_screen_task') ? summary.body : '';
  return (
    <div className={`tool-use tool-kind-${summary.kind}${generatingImage ? ' generating-image' : ''}${open ? ' open' : ''}${compact ? ` ${workStyles.compactTool}` : ''}`}>
      <button
        type="button"
        className="tool-header"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="tool-kind-icon" aria-hidden="true">{summary.icon}</span>
        <span className="tool-main">
          {/* A described call reads as one line, "Check which files changed  exec";
              the generic kind title and the raw preview line are dropped. */}
          <span className="tool-title-row">
            <span className={`tool-title${summary.described ? ' tool-title-described' : ''}`} title={summary.described ? summary.primary : undefined}>
              {summary.described ? summary.primary : summary.title}
            </span>
            <span className="tool-name">{tool.name}</span>
          </span>
          {summary.primary && !summary.described ? <span className="tool-primary">{summary.primary}</span> : null}
          {summary.meta.length ? (
            <span className="tool-meta-row">
              {summary.meta.map((item) => <span key={item} className="tool-meta-chip">{item}</span>)}
            </span>
          ) : null}
        </span>
        <ChevronRight className="tool-chevron" size={15} strokeWidth={2.2} aria-hidden="true" />
      </button>
      {screenCall ? <ScreenTaskSteps call={screenCall} live={live} /> : null}
      {generatingImage && (!compact || open) ? <ImageGenerationSkeleton /> : null}
      {tool.ui && showUi && (!compact || open) ? <McpUiFrame ui={tool.ui} /> : null}
      {open ? (
        <div className="tool-body">
          <div className="tool-body-label">{t('input')}</div>
          <pre>{summary.body}</pre>
        </div>
      ) : null}
    </div>
  );
}

export default ToolUseView;
