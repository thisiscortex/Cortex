'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { BrainBuildSnapshot } from '@/lib/perspectives/jobs';
import { AppOverlay } from '../NativeViewOcclusion';
import { readFontScale } from '../updater/updatePopupPlacement';
import { BrainBuildProgress, isActiveBrainBuild } from './BrainBuildProgress';
import styles from './brainBuildProgress.module.css';

function useBrainPopupPlacement(open: boolean) {
  const element = useRef<HTMLDivElement>(null);
  const [placement, setPlacement] = useState<{ style: CSSProperties; occludes: boolean }>({ style: {}, occludes: false });
  useEffect(() => {
    if (!open) return;
    const update = () => {
      const rects = (selector: string) => [...document.querySelectorAll(selector)].filter(node => node !== element.current && !element.current?.contains(node)).map(node => node.getBoundingClientRect()).filter(rect => rect.width > 0 && rect.height > 0);
      const scale = readFontScale();
      const width = document.documentElement.clientWidth || window.innerWidth;
      const height = document.documentElement.clientHeight || window.innerHeight;
      const avoid = rects('[data-toast-avoid], .update-popup');
      const hosts = rects('[data-native-view-host]');
      const vw = width / scale, vh = height / scale;
      const popupWidth = Math.min(320, vw - 36);
      const measuredHeight = (element.current?.getBoundingClientRect().height || 180) / scale;
      const blockers = (items: DOMRect[]) => items.map(rect => ({ left: rect.left / scale, right: rect.right / scale, top: rect.top / scale, bottom: rect.bottom / scale }));
      // Test the measured stack, including both rows, against every occupied rectangle.
      const fit = (items: DOMRect[], allowScroll: boolean): CSSProperties | null => {
        const obstacles = blockers(items);
        const xs = [vw - popupWidth - 18, 18, ...obstacles.flatMap(rect => [rect.left - popupWidth - 18, rect.right + 18])];
        const ys = [vh - measuredHeight - 18, 18, ...obstacles.flatMap(rect => [rect.top - measuredHeight - 18, rect.bottom + 18])];
        let best: { style: CSSProperties; height: number } | null = null;
        for (const left of xs) for (const top of ys) {
          if (left < 18 || left + popupWidth > vw - 18 || top < 18 || top >= vh - 18) continue;
          const column = obstacles.filter(rect => rect.right > left && rect.left < left + popupWidth);
          if (column.some(rect => rect.top <= top && rect.bottom > top)) continue;
          const nextTop = Math.min(vh - 18, ...column.filter(rect => rect.top > top).map(rect => rect.top - 18));
          const available = nextTop - top;
          if (available < Math.min(80, measuredHeight)) continue;
          const height = Math.min(measuredHeight, available);
          if (!allowScroll && height < measuredHeight) continue;
          const style = { left, top, right: 'auto', bottom: 'auto', width: popupWidth, maxHeight: available };
          if (!best || height > best.height) best = { style, height };
        }
        return best?.style || null;
      };
      const nativeSafe = fit([...hosts, ...avoid], false) || fit([...hosts, ...avoid], true);
      const occludes = !nativeSafe;
      const visible = nativeSafe || fit(avoid, false) || fit(avoid, true) || { left: 18, top: 18, right: 'auto', bottom: 'auto', width: popupWidth, maxHeight: Math.max(40, vh - 36) };
      setPlacement(previous => JSON.stringify(previous) === JSON.stringify({ style: visible, occludes }) ? previous : { style: visible, occludes });
    };
    const observer = new MutationObserver(update);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class'] });
    const resize = new ResizeObserver(update);
    if (element.current) resize.observe(element.current);
    document.querySelectorAll('[data-native-view-host], [data-toast-avoid], .update-popup').forEach(node => resize.observe(node));
    window.addEventListener('resize', update);
    update();
    return () => { observer.disconnect(); resize.disconnect(); window.removeEventListener('resize', update); };
  }, [open]);
  return { element, ...placement };
}

export type BrainBuildNotification = BrainBuildSnapshot & { ownerUrl?: string; statusError?: string | null };

export function BrainBuildPopup({ operations, statusError, onOpen, scopeKey, managerOpen }: {
  operations: BrainBuildNotification[]; statusError?: string | null; onOpen: (operation: BrainBuildNotification) => void; scopeKey: string; managerOpen: boolean;
}) {
  const ui = useTranslations('interfaceLabels');
  const [acknowledged, setAcknowledged] = useState<Set<string>>(new Set());
  // Include scope in acknowledgement keys so switching sessions cannot hide a new job.
  const youtube = operations.filter(operation => operation.inputKind === 'youtube' || operation.inputKind === 'youtube-video');
  const visible = youtube.filter(operation => isActiveBrainBuild(operation) || !acknowledged.has(`${scopeKey}:${operation.jobId}`));
  const rows = [...visible.filter(isActiveBrainBuild), ...visible.filter(operation => !isActiveBrainBuild(operation))].slice(0, 2);
  const { element, style, occludes } = useBrainPopupPlacement(!managerOpen && rows.length > 0);
  const terminalKey = youtube.filter(row => !isActiveBrainBuild(row)).map(row => row.jobId).join(',');
  useEffect(() => {
    if (managerOpen && terminalKey) setAcknowledged(previous => new Set([...previous, ...terminalKey.split(',').map(id => `${scopeKey}:${id}`)]));
  }, [managerOpen, terminalKey, scopeKey]);
  const acknowledge = (ids: string[]) => setAcknowledged(previous => new Set([...previous, ...ids.map(id => `${scopeKey}:${id}`)]));
  if (managerOpen || !rows.length) return null;
  return <AppOverlay occludesNativeView={occludes}>
    <div ref={element} className={styles.popup} style={style} role="region" aria-label={ui('brainBuildProgress')} data-brain-build-popup>
      {rows.map(operation => <div key={operation.jobId} className={styles.item}>
        <BrainBuildProgress operation={operation} statusError={operation.statusError || statusError} />
        <div className={styles.actions}>
          <button type="button" onClick={() => { if (!isActiveBrainBuild(operation)) acknowledge([operation.jobId]); onOpen(operation); }}>{ui('openBrains')}</button>
          {!isActiveBrainBuild(operation) && <button type="button" onClick={() => acknowledge([operation.jobId])} aria-label={ui('dismissValueNotification', { value: operation.name || 'Brain build' })}>{ui('dismiss')}</button>}
        </div>
      </div>)}
    </div>
  </AppOverlay>;
}
