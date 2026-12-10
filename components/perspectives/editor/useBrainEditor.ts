'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { BrainEditorSnapshot, BrainEditorFileDescriptor } from '@/lib/perspectives/editor';
import type { PerspectiveManifest } from '@/lib/perspectives/types';

const headers = { 'Content-Type': 'application/json', 'x-cortex-perspective': '1' };
const maximumBufferBytes = 2 * 1024 * 1024;
type Transition = { fileId: string } | { close: true } | { reload: true };
async function json(response: Response) {
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(result.error || 'Brain editor request failed.'), { status: response.status });
  return result;
}
async function readFile(id: string, revision: number, file: BrainEditorFileDescriptor, signal: AbortSignal) {
  let offset = 0, content = '';
  do {
    const query = new URLSearchParams({ revision: String(revision), fileId: file.id, offset: String(offset), limit: '16384' });
    const result: BrainEditorSnapshot = await json(await fetch(`/api/perspectives/${encodeURIComponent(id)}/editor?${query}`, { cache: 'no-store', signal }));
    const page = result.file;
    if (!page || page.id !== file.id || page.offset !== offset || result.perspective.revision !== revision) throw new Error('Brain file changed while loading. Reload it.');
    content += page.content;
    if (new TextEncoder().encode(content).byteLength > maximumBufferBytes) throw new Error('This Brain file exceeds the editor buffer limit.');
    if (page.nextOffset === null) return content;
    if (!Number.isSafeInteger(page.nextOffset) || page.nextOffset <= offset || page.nextOffset > page.totalChars) throw new Error('Invalid Brain file pagination.');
    offset = page.nextOffset;
  } while (!signal.aborted);
  signal.throwIfAborted();
  return content;
}

export function useBrainEditor(initialId: string, onChanged: () => Promise<void>, onClose: () => void, metadataEditing = false) {
  const [id, setId] = useState(initialId);
  const [snapshot, setSnapshot] = useState<BrainEditorSnapshot | null>(null);
  const [fileId, setFileId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [pending, setPending] = useState<Transition | null>(null);
  const request = useRef<AbortController | null>(null);
  const mutation = useRef(false);
  const generation = useRef(0);
  const file = snapshot?.files.find(item => item.id === fileId) ?? null;
  const dirty = draft !== saved;
  const revision = snapshot?.perspective.revision;
  useEffect(() => {
    if (!dirty) return;
    const guard = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [dirty]);

  const load = useCallback(async (requestedFile?: string) => {
    request.current?.abort();
    const controller = new AbortController(); request.current = controller;
    const token = ++generation.current;
    setBusy(true); setError(null);
    try {
      const next: BrainEditorSnapshot = await json(await fetch(`/api/perspectives/${encodeURIComponent(id)}/editor`, { cache: 'no-store', signal: controller.signal }));
      const selected = next.files.find(item => item.id === requestedFile) || next.files.find(item => item.id === 'perspective.md') || next.files[0];
      const text = selected ? await readFile(id, next.perspective.revision, selected, controller.signal) : '';
      if (controller.signal.aborted || token !== generation.current) return;
      setSnapshot(next); setFileId(selected?.id ?? null); setDraft(text); setSaved(text); setConflict(false);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not read Brain files.');
    } finally { if (!controller.signal.aborted && token === generation.current) setBusy(false); }
  }, [id]);
  useEffect(() => { void load(); return () => { request.current?.abort(); ++generation.current; }; }, [load]);

  useEffect(() => {
    if (revision === undefined || dirty || busy || metadataEditing) return;
    const controller = new AbortController(); let polling = false;
    const timer = window.setInterval(() => {
      if (polling || mutation.current || document.visibilityState === 'hidden') return;
      polling = true;
      void fetch(`/api/perspectives/${encodeURIComponent(id)}/editor`, { cache: 'no-store', signal: controller.signal }).then(json).then(async (next: BrainEditorSnapshot) => {
        if (!controller.signal.aborted && next.perspective.revision !== revision) await load(fileId || undefined);
      }).catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not refresh Brain metadata.'); }).finally(() => { polling = false; });
    }, 3000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [id, revision, fileId, dirty, busy, metadataEditing, load]);

  async function save(): Promise<boolean> {
    if (!snapshot || !file?.writable || mutation.current) return false;
    const maximum = file.kind === 'transcript' ? 128 * 1024 : 32 * 1024;
    if (new TextEncoder().encode(draft).byteLength > maximum) { setError(`File exceeds the ${maximum / 1024} KiB save limit.`); return false; }
    mutation.current = true; setBusy(true); setError(null);
    try {
      const next: BrainEditorSnapshot = await json(await fetch(`/api/perspectives/${encodeURIComponent(id)}/editor`, { method: 'PUT', headers, body: JSON.stringify({ revision: snapshot.perspective.revision, fileId, content: draft }) }));
      setSnapshot(next); setSaved(draft); setConflict(false); await onChanged(); return true;
    } catch (cause) {
      setConflict((cause as { status?: number })?.status === 409);
      setError(cause instanceof Error ? cause.message : 'Could not save this Brain file.'); return false;
    } finally { mutation.current = false; setBusy(false); }
  }
  async function apply(transition: Transition) {
    setPending(null);
    if ('close' in transition) onClose();
    else await load('fileId' in transition ? transition.fileId : fileId || undefined);
  }
  function navigate(transition: Transition) {
    if (busy) return;
    if (dirty) setPending(transition); else void apply(transition);
  }
  async function resolvePending(choice: 'save' | 'discard' | 'stay') {
    if (choice === 'stay') { setPending(null); return; }
    if (!pending) return;
    if (choice === 'save' && !await save()) return;
    await apply(pending);
  }
  async function clone() {
    if (!snapshot || busy || dirty || mutation.current) return;
    mutation.current = true; setBusy(true); setError(null);
    try {
      const result: { perspective: PerspectiveManifest } = await json(await fetch(`/api/perspectives/${encodeURIComponent(id)}/editor`, { method: 'POST', headers, body: JSON.stringify({ action: 'clone', revision: snapshot.perspective.revision }) }));
      setSnapshot(null); setFileId(null); setDraft(''); setSaved(''); setId(result.perspective.id); await onChanged();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not clone this Brain.'); }
    finally { mutation.current = false; setBusy(false); }
  }
  async function rename(name: string): Promise<boolean> {
    if (!snapshot || dirty || busy || mutation.current) return false;
    mutation.current = true; setBusy(true); setError(null);
    try {
      const result: { perspective: PerspectiveManifest } = await json(await fetch(`/api/perspectives/${encodeURIComponent(id)}/editor`, { method: 'POST', headers, body: JSON.stringify({ action: 'metadata', revision: snapshot.perspective.revision, name }) }));
      setSnapshot(current => current ? { ...current, perspective: result.perspective } : current);
      await load(fileId || undefined); await onChanged(); return true;
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not rename this Brain.'); return false; }
    finally { mutation.current = false; setBusy(false); }
  }
  return { id, snapshot, file, fileId, draft, dirty, busy, error, conflict, pending, setDraft, save, clone, rename,
    openFile: (next: string) => navigate({ fileId: next }), close: () => navigate({ close: true }),
    reload: () => navigate({ reload: true }), resolvePending };
}
