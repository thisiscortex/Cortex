import { createHash } from 'node:crypto';

export const MAX_WEB_ARTIFACT_BYTES = 512 * 1024;
const MAX_ENTRIES = 64;
const MAX_TOTAL_BYTES = 16 * 1024 * 1024;
const MAX_AGE_MS = 2 * 60 * 60 * 1000;
const STATE = Symbol.for('cortex.webArtifacts');

interface WebArtifact {
  html: string;
  title: string;
  bytes: number;
  createdAt: number;
  accessedAt: number;
}

interface WebArtifactState {
  entries: Map<string, WebArtifact>;
}

function state(): WebArtifactState {
  const root = globalThis as typeof globalThis & { [STATE]?: WebArtifactState };
  return root[STATE] ??= { entries: new Map() };
}

export function validWebArtifactId(id: string): boolean {
  return /^[a-f0-9]{64}$/.test(id);
}

function normalizedTitle(value: unknown): string {
  return typeof value === 'string'
    ? value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 120) || 'Website preview'
    : 'Website preview';
}

function validateDocument(html: unknown): { html: string; bytes: number } {
  if (typeof html !== 'string' || !html.trim() || /\0/.test(html)) throw new Error('Invalid HTML document');
  const bytes = Buffer.byteLength(html);
  if (bytes > MAX_WEB_ARTIFACT_BYTES) throw new Error('HTML document is too large');
  if (!/(?:<!doctype\s+html|<html[\s>])/i.test(html)) throw new Error('A complete HTML document is required');
  return { html, bytes };
}

function cleanup(now = Date.now()): void {
  for (const [id, entry] of state().entries) {
    if (now - entry.createdAt > MAX_AGE_MS) state().entries.delete(id);
  }
  while (state().entries.size > MAX_ENTRIES) {
    const oldest = state().entries.keys().next().value;
    if (typeof oldest !== 'string') break;
    state().entries.delete(oldest);
  }
  let total = 0;
  for (const [id, entry] of [...state().entries.entries()].reverse()) {
    total += entry.bytes;
    if (total > MAX_TOTAL_BYTES) state().entries.delete(id);
  }
}

export function registerWebArtifact(htmlValue: unknown, identityValue: unknown, titleValue?: unknown): { id: string; title: string } {
  if (typeof identityValue !== 'string' || !identityValue || identityValue.length > 4096) throw new Error('Invalid artifact identity');
  const { html, bytes } = validateDocument(htmlValue);
  const title = normalizedTitle(titleValue);
  const id = createHash('sha256').update(identityValue).update('\0').update(html).digest('hex');
  const now = Date.now();
  const prior = state().entries.get(id);
  if (prior) {
    prior.accessedAt = now;
    state().entries.delete(id);
    state().entries.set(id, prior);
  } else {
    state().entries.set(id, { html, title, bytes, createdAt: now, accessedAt: now });
  }
  cleanup(now);
  return { id, title: state().entries.get(id)?.title || title };
}

export function readWebArtifact(id: string): WebArtifact | null {
  if (!validWebArtifactId(id)) return null;
  const entry = state().entries.get(id);
  if (!entry || Date.now() - entry.createdAt > MAX_AGE_MS) {
    state().entries.delete(id);
    return null;
  }
  entry.accessedAt = Date.now();
  state().entries.delete(id);
  state().entries.set(id, entry);
  return entry;
}

export function resetWebArtifactsForTests(): void {
  state().entries.clear();
}
