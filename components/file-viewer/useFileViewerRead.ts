'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { FileTargetLocation, FileViewerReadResult } from '@/lib/file-viewer/types';
import { readLocalFile } from '@/lib/file-viewer/client';
import { ipcErrorMessage } from '@/lib/ipc-error-message';
import { isMissingFileError, resolveMissingFileTarget } from '@/lib/file-viewer/resolve-missing-target';
import { projectRootForFileRead } from '@/lib/file-viewer/targets';

export function useFileViewerRead(target: FileTargetLocation | null) {
  const [page, setPage] = useState<FileViewerReadResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [startLine, setStartLine] = useState(1);
  const [previous, setPrevious] = useState<{ offset: number; line: number }[]>([]);
  const [highlightPrefix, setHighlightPrefix] = useState('');
  const retained = useRef({ path: '', text: '', endOffset: 0, positions: new Map<number, number>([[0, 0]]) });
  const identity = useRef<{ path: string; size: number; mtimeMs: number } | null>(null);
  const resolvedPath = useRef<string | null>(null);
  const controller = useRef<AbortController | null>(null);
  const serial = useRef(0);
  const read = useCallback(async (offset = 0, line = 1) => {
    controller.current?.abort();
    const own = new AbortController();
    controller.current = own;
    const request = ++serial.current;
    if (!target) { setPage(null); setLoading(false); setError(null); return; }
    setLoading(true); setError(null); setPage(null);
    try {
      if (offset === 0 || retained.current.path !== target.path) {
        retained.current = { path: target.path, text: '', endOffset: 0, positions: new Map([[0, 0]]) };
        identity.current = null;
      }
      const checkIdentity = (value: FileViewerReadResult) => {
        const prior = identity.current;
        if (prior && (prior.path !== value.path || prior.size !== value.size || prior.mtimeMs !== value.mtimeMs)) throw new Error('This file changed between pages. Reload to read its current contents.');
        identity.current = { path: value.path, size: value.size, mtimeMs: value.mtimeMs };
      };
      let activePath = resolvedPath.current || target.path;
      let result: FileViewerReadResult;
      try {
        result = await readLocalFile(activePath, offset, own.signal, projectRootForFileRead(activePath, target.projectRoot));
      } catch (reason) {
        if (offset !== 0 || resolvedPath.current || !isMissingFileError(reason)) throw reason;
        const recovered = await resolveMissingFileTarget(target, own.signal);
        if (own.signal.aborted || request !== serial.current) return;
        if (!recovered) throw reason;
        activePath = recovered.path;
        resolvedPath.current = activePath;
        result = await readLocalFile(activePath, offset, own.signal, projectRootForFileRead(activePath, target.projectRoot));
      }
      if (own.signal.aborted || request !== serial.current) return;
      checkIdentity(result);
      const retain = (value: FileViewerReadResult) => {
        const cache = retained.current;
        if (own.signal.aborted || request !== serial.current || !value.text || value.offset !== cache.endOffset) return;
        const end = value.nextOffset ?? value.size;
        if (end > 2 * 1024 * 1024) return;
        cache.positions.set(value.offset, cache.text.length);
        cache.text += value.text;
        cache.endOffset = end;
        cache.positions.set(end, cache.text.length);
      };
      // Explicit source locations may need sequential byte pages. Bound that
      // work to the initial 2 MiB preview rather than scanning an entire file.
      while (offset === 0 && target.line && result.text && result.nextOffset !== null
        && line + (result.lineCount ?? result.text.split('\n').length - 1) < target.line
        && result.nextOffset <= 2 * 1024 * 1024) {
        retain(result);
        line += result.lineCount ?? result.text.split('\n').length - 1;
        result = await readLocalFile(activePath, result.nextOffset, own.signal, projectRootForFileRead(activePath, target.projectRoot));
        if (own.signal.aborted || request !== serial.current) return;
        checkIdentity(result);
      }
      if (own.signal.aborted || request !== serial.current) return;
      const start = retained.current.positions.get(result.offset);
      const prefix = start === undefined ? '' : retained.current.text.slice(0, start);
      setHighlightPrefix(prefix.length + (result.text?.length ?? 0) <= 2 * 1024 * 1024 ? prefix : '');
      retain(result);
      setStartLine(line); setPage(result);
    } catch (reason) {
      if (!own.signal.aborted && request === serial.current) setError(ipcErrorMessage(reason, 'That file could not be read.'));
    } finally {
      if (!own.signal.aborted && request === serial.current) setLoading(false);
    }
  }, [target]);
  useEffect(() => {
    resolvedPath.current = null; setPrevious([]); void read();
    return () => { ++serial.current; controller.current?.abort(); };
  }, [read]);
  const next = () => {
    if (!page || page.nextOffset === null) return;
    setPrevious((items) => [...items, { offset: page.offset, line: startLine }]);
    void read(page.nextOffset, startLine + (page.lineCount ?? (page.text?.split('\n').length ?? 1) - 1));
  };
  const back = () => {
    const prior = previous.at(-1);
    if (!prior) return;
    setPrevious((items) => items.slice(0, -1)); void read(prior.offset, prior.line);
  };
  return { page, loading, error, setError, startLine, highlightPrefix, next, back, canBack: !!previous.length, pageNumber: previous.length + 1, reload: () => { setPrevious([]); void read(); } };
}
