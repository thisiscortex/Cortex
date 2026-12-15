'use client';

// Presentational pieces shared by the release studio's result and progress
// views (BuilderReleaseResult, BuilderReleaseProgress): no fetching, props in.

import { useState } from 'react';
import { Check, Copy, Download, Link2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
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

export interface ReleaseTimeStrings {
  justNow: string;
  minAgo: (n: number) => string;
  hourAgo: (n: number) => string;
}

export function relativeTime(at: number | null, s: ReleaseTimeStrings): string {
  if (!at) return '';
  const minutes = Math.round((Date.now() - at) / 60_000);
  if (minutes < 1) return s.justNow;
  if (minutes < 60) return s.minAgo(minutes);
  const hours = Math.round(minutes / 60);
  return hours < 24 ? s.hourAgo(hours) : new Date(at).toLocaleDateString();
}

export interface ElapsedStrings {
  minSec: (m: number, s: string) => string;
  sec: (s: number) => string;
}

export function elapsed(since: number | null | undefined, s: ElapsedStrings, now = Date.now()): string {
  if (!since) return '';
  const seconds = Math.max(0, Math.round((now - since) / 1000));
  const minutes = Math.floor(seconds / 60);
  return minutes ? s.minSec(minutes, String(seconds % 60).padStart(2, '0')) : s.sec(seconds);
}

/** Badge text of a Windows build that is still going, keyed into `cortexBuilder` messages. */
export const WINDOWS_PENDING_KEY: Record<string, 'winStarting' | 'winQueued' | 'winBuilding' | 'winUploading'> = {
  dispatching: 'winStarting',
  queued: 'winQueued',
  running: 'winBuilding',
  publishing: 'winUploading',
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
  const t = useTranslations('cortexBuilder');
  const [copied, copy] = useCopied();
  return (
    <div className={styles.command}>
      <div className={styles.commandHead}>
        <span className={styles.commandLabel}>{label}</span>
        <button type="button" className={styles.copy} onClick={() => copy(command)}>
          {copied ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
          {copied ? t('rpCopied') : t('rpCopy')}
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
  const t = useTranslations('cortexBuilder');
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
          aria-label={t('rpCopyLinkAria', { name: file.name })}
          title={copied ? t('rpLinkCopied') : t('rpCopyLinkTitle')}
        >
          {copied ? <Check size={14} aria-hidden /> : <Link2 size={14} aria-hidden />}
          {copied ? t('rpCopied') : t('rpCopyLink')}
        </button>
        <button
          type="button"
          className={`${styles.downloadButton} ${primary ? styles.downloadPrimary : ''}`}
          onClick={() => onOpenUrl(file.url)}
          aria-label={t('rpDownloadAria', { name: file.name })}
        >
          <Download size={14} aria-hidden /> {t('rpDownload')}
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
