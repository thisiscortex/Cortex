'use client';

// Presentational pieces shared by the release studio's result and progress
// views (BuilderReleaseResult, BuilderReleaseProgress): no fetching, props in.

import { useState } from 'react';
import { Check, Copy, Download, Link2 } from 'lucide-react';
import { copyText } from './clipboard';
import styles from './releaseResult.module.css';

export interface ReleaseAsset {
  name: string;
  url: string;
  size: number;
}

/** Download link by tag. Releases published before the server fixed this kept
 *  the draft-time `untagged-…` URLs, which 404 once the release is public. */
export function downloadUrl(repo: string, tag: string, name: string): string {
  return `https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(name)}`;
}

export function releaseAsset(value: unknown, repo: string, tag: string): ReleaseAsset | null {
  const entry = value as { name?: unknown; size?: unknown } | null;
  if (!entry || typeof entry.name !== 'string') return null;
  return { name: entry.name, url: downloadUrl(repo, tag, entry.name), size: Number(entry.size) || 0 };
}

export function formatSize(bytes: number): string {
  if (!bytes) return '';
  const mb = bytes / (1024 * 1024);
  return mb >= 1 ? `${mb >= 100 ? Math.round(mb) : mb.toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function relativeTime(at: number | null): string {
  if (!at) return '';
  const minutes = Math.round((Date.now() - at) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours} h ago` : new Date(at).toLocaleDateString();
}

export function elapsed(since: number | null | undefined, now = Date.now()): string {
  if (!since) return '';
  const seconds = Math.max(0, Math.round((now - since) / 1000));
  const minutes = Math.floor(seconds / 60);
  return minutes ? `${minutes} min ${String(seconds % 60).padStart(2, '0')} s` : `${seconds} s`;
}

/** Badge text of a Windows build that is still going. */
export const WINDOWS_PENDING: Record<string, string> = {
  dispatching: 'Starting',
  queued: 'Queued',
  running: 'Building',
  publishing: 'Uploading',
};

export function WindowsMark({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden fill="currentColor">
      <rect x="1" y="1" width="6.5" height="6.5" rx="0.6" />
      <rect x="8.5" y="1" width="6.5" height="6.5" rx="0.6" />
      <rect x="1" y="8.5" width="6.5" height="6.5" rx="0.6" />
      <rect x="8.5" y="8.5" width="6.5" height="6.5" rx="0.6" />
    </svg>
  );
}

/** Copies, then shows a check for a moment. */
function useCopied(): [boolean, (text: string) => void] {
  const [copied, setCopied] = useState(false);
  const copy = (text: string) => {
    void copyText(text).then((ok) => {
      if (!ok) return;
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    });
  };
  return [copied, copy];
}

export function CopyCommand({ label, command }: { label: string; command: string }) {
  const [copied, copy] = useCopied();
  return (
    <div className={styles.command}>
      <div className={styles.commandHead}>
        <span className={styles.commandLabel}>{label}</span>
        <button type="button" className={styles.copy} onClick={() => copy(command)}>
          {copied ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <code className={styles.commandText}>{command}</code>
    </div>
  );
}

export function DownloadRow({ label, hint, file, primary, onOpenUrl }: {
  label: string;
  hint?: string;
  file: ReleaseAsset;
  primary?: boolean;
  onOpenUrl: (url: string) => void;
}) {
  const [copied, copy] = useCopied();
  return (
    <div className={styles.download}>
      <div className={styles.downloadText}>
        <span className={styles.downloadLabel}>{label}</span>
        <span className={styles.downloadMeta}>
          {file.name}
          {file.size ? ` · ${formatSize(file.size)}` : ''}
          {hint ? ` · ${hint}` : ''}
        </span>
      </div>
      <div className={styles.downloadActions}>
        <button
          type="button"
          className={styles.linkCopy}
          onClick={() => copy(file.url)}
          aria-label={`Copy download link for ${file.name}`}
          title={copied ? 'Link copied' : 'Copy download link'}
        >
          {copied ? <Check size={14} aria-hidden /> : <Link2 size={14} aria-hidden />}
          {copied ? 'Copied' : 'Copy link'}
        </button>
        <button
          type="button"
          className={`${styles.downloadButton} ${primary ? styles.downloadPrimary : ''}`}
          onClick={() => onOpenUrl(file.url)}
          aria-label={`Download ${file.name}`}
        >
          <Download size={14} aria-hidden /> Download
        </button>
      </div>
    </div>
  );
}

// Lines that only report that something below them failed: the build script's
// wrapper exits, Node's stack frames and version banner. The useful line is
// the first error that is not one of these.
const WRAPPER_LINE = /^(\/bin\/(ba)?sh exited|error: script "[^"]+" exited|at |Node\.js v|node:internal|\^+$|npm ERR! (code|path|errno|A complete log))/i;
const ERROR_LINE = /(error|failed|failure|fatal|cannot|can't|not found|no such file|ENOENT|EACCES|ENOSPC|ENOMEM|⨯|✖)/i;

/** The line of a failed job's log most likely to say why it failed, or null. */
export function failureExcerpt(tail: string): string | null {
  const lines = tail.split('\n').map((line) => line.trim()).filter(Boolean).slice(-200);
  const found = lines.find((line) => ERROR_LINE.test(line) && !WRAPPER_LINE.test(line));
  return found ? found.slice(0, 400) : null;
}
