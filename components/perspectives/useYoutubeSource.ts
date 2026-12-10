'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { YoutubeChannelScan, YoutubeSourceResolution } from '@/lib/perspectives/types';

export function useYoutubeSource({ active, category, onScan, onResolve, onSuggestName, onResetCategory }: {
  active: boolean;
  category: string;
  onScan: (url: string, signal?: AbortSignal) => Promise<YoutubeChannelScan>;
  onResolve?: (url: string, signal?: AbortSignal) => Promise<YoutubeSourceResolution>;
  onSuggestName: (name: string) => void;
  onResetCategory: () => void;
}) {
  const [url, setUrlValue] = useState('');
  const [source, setSource] = useState<YoutubeSourceResolution | null>(null);
  const [channelScan, setChannelScan] = useState<YoutubeChannelScan | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const generation = useRef(0);
  const controller = useRef<AbortController | null>(null);

  const invalidate = useCallback(() => {
    controller.current?.abort();
    ++generation.current;
  }, []);
  useEffect(() => {
    if (!active) { invalidate(); setWorking(false); }
    return () => { invalidate(); };
  }, [active, invalidate]);

  function setUrl(value: string) {
    invalidate();
    setUrlValue(value); setSource(null); setChannelScan(null); setSelected(new Set());
    setExpanded(false); setConfirmed(false); setWorking(false); setError(null);
    onResetCategory();
  }
  function beginRequest() {
    invalidate();
    const token = generation.current;
    const request = new AbortController();
    controller.current = request;
    setWorking(true); setError(null);
    return { signal: request.signal, current: () => token === generation.current && !request.signal.aborted };
  }
  async function resolve() {
    if (!url.trim() || working) return;
    const request = beginRequest();
    setSource(null); setChannelScan(null); setSelected(new Set()); setExpanded(false); setConfirmed(false);
    onResetCategory();
    try {
      const result: YoutubeSourceResolution = onResolve
        ? await onResolve(url, request.signal)
        : { kind: 'channel', scan: await onScan(url, request.signal) };
      if (!request.current()) return;
      setSource(result);
      if (result.kind === 'channel') {
        setChannelScan(result.scan);
        setSelected(new Set(result.scan.videos.slice(0, 10).map(video => video.id)));
        onSuggestName(result.scan.channelName);
      } else {
        setSelected(new Set([result.video.id]));
        onSuggestName(result.video.title);
      }
    } catch (cause) {
      if (request.current()) setError(cause instanceof Error ? cause.message : 'Could not read this YouTube source.');
    } finally { if (request.current()) setWorking(false); }
  }
  async function expand() {
    if (source?.kind !== 'video' || working) return;
    setConfirmed(false);
    if (channelScan) { setExpanded(true); return; }
    const request = beginRequest();
    try {
      const scan = await onScan(source.channelUrl, request.signal);
      if (!request.current()) return;
      setChannelScan(scan); setExpanded(true);
      // The pasted source remains selected; channel discovery never opts in to more videos.
      setSelected(current => new Set([source.video.id, ...current]));
    } catch (cause) {
      if (request.current()) {
        setExpanded(false);
        setError(`${cause instanceof Error ? cause.message : 'Could not read this channel.'} You can still use only this video.`);
      }
    } finally { if (request.current()) setWorking(false); }
  }
  function useOnlyVideo() {
    if (source?.kind !== 'video') return;
    invalidate(); setWorking(false); setExpanded(false); setSelected(new Set([source.video.id])); setConfirmed(false); setError(null);
  }
  function toggle(id: string, checked: boolean) {
    if (source?.kind === 'video' && id === source.video.id) return;
    setSelected(current => {
      if (checked && !current.has(id) && current.size >= 20) return current;
      const next = new Set(current);
      if (checked) next.add(id); else next.delete(id);
      return next;
    });
    setConfirmed(false);
  }
  const seed = source?.kind === 'video' ? source.video : null;
  const candidates = channelScan?.videos.filter(video => video.id !== seed?.id) ?? [];
  const buildInput = source?.kind === 'video'
    ? { kind: 'youtube-video' as const, videoUrl: source.videoUrl, videoIds: [...selected] }
    : source?.kind === 'channel'
      ? { kind: 'youtube' as const, channelUrl: source.scan.channelUrl, videoIds: [...selected] }
      : null;
  return { url, source, selected, candidates, expanded, confirmed, working, error, setUrl, resolve, expand, useOnlyVideo, toggle,
    revokeConfirmation: () => setConfirmed(false), confirm: () => setConfirmed(true), buildInput,
    canBuild: !!source && selected.size > 0 && selected.size <= 20 && !!category && confirmed && !working };
}
export type YoutubeSourceState = ReturnType<typeof useYoutubeSource>;
