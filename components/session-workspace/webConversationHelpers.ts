import type { ChatMessage } from '@/lib/types';
import { stripBrowserMemory } from '@/lib/browser-memory';
import type { CodexUploadedFile } from './types';

export function promptDisplayTitle(prompt: string): string {
  const cleanPrompt = stripBrowserMemory(prompt);
  const visible = cleanPrompt.split('\n\nCortex runtime memory:')[0].split('\n\nCortex internal browser context:')[0].split('\n\nBrowser selection context:')[0] || cleanPrompt;
  return visible.length > 60 ? `${visible.slice(0, 60)}…` : visible;
}

export async function uploadCodexPopupFiles(files: File[]): Promise<CodexUploadedFile[]> {
  if (!files.length) return [];
  const form = new FormData();
  files.forEach((file) => form.append('files', file, file.name));
  const response = await fetch('/api/codex/upload', { method: 'POST', body: form });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.error) throw new Error(payload.error || 'Upload failed');
  return payload.files as CodexUploadedFile[];
}

export async function uploadClaudePopupFiles(files: File[]): Promise<string[]> {
  if (!files.length) return [];
  const form = new FormData();
  files.forEach((file) => form.append('files', file, file.name));
  const response = await fetch('/api/claude/upload', { method: 'POST', body: form });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.error) throw new Error(payload.error || 'Upload failed');
  return (payload.files as { uuid: string }[]).map((file) => file.uuid);
}

export async function readNdjson(res: Response, onMessage: (msg: any) => void): Promise<void> {
  if (!res.ok) {
    let body: any = null;
    try { body = await res.json(); } catch { /* not JSON */ }
    throw Object.assign(new Error(body?.error || `Request failed (${res.status})`), { code: typeof body?.code === 'string' ? body.code : undefined, loginCommand: typeof body?.loginCommand === 'string' ? body.loginCommand : undefined, actionUrl: typeof body?.actionUrl === 'string' ? body.actionUrl : undefined });
  }
  const reader = res.body?.getReader();
  if (!reader) throw new Error('Empty response body');
  const decoder = new TextDecoder();
  let buffer = '';
  const flush = (line: string) => { const trimmed = line.trim(); if (!trimmed) return; try { onMessage(JSON.parse(trimmed)); } catch { /* malformed stream event */ } };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let index: number;
    while ((index = buffer.indexOf('\n')) !== -1) { flush(buffer.slice(0, index)); buffer = buffer.slice(index + 1); }
  }
  flush(buffer);
}

export function appendOrUpdateAssistant(messages: ChatMessage[], text: string): ChatMessage[] {
  const last = messages[messages.length - 1];
  return last?.role === 'assistant' ? [...messages.slice(0, -1), { ...last, text }] : [...messages, { role: 'assistant', text, timestamp: new Date().toISOString() }];
}
