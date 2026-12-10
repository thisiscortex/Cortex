'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronRight, FolderOpen } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { getProjectOpenWithBridge, type ProjectOpenApp } from '@/lib/project-open-with';
import type { EngineKind } from '@/lib/engines/types';
import styles from './project-context-menu.module.css';

/** A sidebar folder already is a directory; a provider project is resolved to one by the server. */
export type ProjectOpenWithTarget = { cwd: string } | { slug: string; provider: EngineKind };

export function ProjectOpenWithMenu({ target, onClose }: { target: ProjectOpenWithTarget; onClose: () => void }) {
  const t = useTranslations('sessionWorkspace');
  const [open, setOpen] = useState(false);
  const [apps, setApps] = useState<ProjectOpenApp[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [choice, setChoice] = useState<{ app: ProjectOpenApp; candidates: string[] } | null>(null);
  const [position, setPosition] = useState({ left: 0, top: 0 });
  const root = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const bridge = getProjectOpenWithBridge();
  useEffect(() => {
    if (!open || !bridge) return;
    let cancelled = false;
    setError(null);
    bridge.list().then(value => { if (!cancelled) setApps(value); })
      .catch(reason => { if (!cancelled) setError(String(reason)); });
    return () => { cancelled = true; };
  }, [open, bridge]);
  useEffect(() => { if (!open) setChoice(null); }, [open]);
  useLayoutEffect(() => {
    if (!open || !root.current || !menu.current) return;
    const row = root.current.getBoundingClientRect();
    const bounds = menu.current.getBoundingClientRect();
    // CSS zoom scales fixed coordinates too, so express clamped pixels in CSS units.
    const zoom = Number.parseFloat(getComputedStyle(document.body).zoom) || 1;
    const left = row.right + bounds.width <= innerWidth - 8 ? row.right : Math.max(8, row.left - bounds.width);
    setPosition({ left: left / zoom, top: Math.max(8, Math.min(row.top, innerHeight - bounds.height - 8)) / zoom });
  }, [open, apps, error, choice]);
  if (!bridge) return null;
  const openIn = async (app: ProjectOpenApp, cwd: string) => {
    await bridge.open({ cwd, app: app.id });
    onClose();
  };
  const launch = async (app: ProjectOpenApp) => {
    setBusy(true); setError(null); setChoice(null);
    try {
      if ('cwd' in target) {
        await openIn(app, target.cwd).catch(reason => {
          throw String(reason).includes('ENOENT') ? new Error(t('openWithFolderMissing', { path: target.cwd })) : reason;
        });
        return;
      }
      const response = await fetch(`/api/projects/${encodeURIComponent(target.slug)}?provider=${target.provider}`);
      const data = await response.json();
      // The server already searched; only a genuine tie between existing folders reaches the user.
      if (data.reason === 'conflict' && Array.isArray(data.candidates) && data.candidates.length) {
        setChoice({ app, candidates: data.candidates });
        return;
      }
      if (data.reason === 'missing' && Array.isArray(data.missing) && data.missing.length) {
        throw new Error(t('openWithFolderMissing', { path: data.missing[0] }));
      }
      if (!response.ok || !data.cwd) throw new Error(data.error || t('openWithDirectoryError'));
      await openIn(app, data.cwd);
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(false); }
  };
  const pick = async (cwd: string) => {
    if (!choice) return;
    setBusy(true); setError(null);
    try { await openIn(choice.app, cwd); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(false); }
  };
  return <div ref={root} onMouseEnter={() => setOpen(true)} onMouseLeave={() => { if (!busy && !choice) setOpen(false); }}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
    onKeyDown={event => {
      if (event.key === 'ArrowRight') { event.preventDefault(); setOpen(true); requestAnimationFrame(() => menu.current?.querySelector('button')?.focus()); }
      if (event.key === 'ArrowLeft' || (event.key === 'Escape' && open)) { event.preventDefault(); event.stopPropagation(); setOpen(false); trigger.current?.focus(); }
    }}>
    <button ref={trigger} type="button" className="session-context-menu-item" aria-haspopup="menu" aria-expanded={open}
      onClick={() => setOpen(value => !value)}>
      <FolderOpen size={13} aria-hidden="true" />{t('openWith')}<ChevronRight size={13} className={styles.arrow} aria-hidden="true" />
    </button>
    {open && <div ref={menu} role="menu" aria-label={t('openWith')} className={`session-context-menu ${styles.submenu}`} style={position}>
      {!choice && apps?.map(app => <button type="button" role="menuitem" className="session-context-menu-item" key={app.id} disabled={busy} onClick={() => void launch(app)}>{app.label}</button>)}
      {choice && <span className={styles.notice}>{t('openWithChooseFolder')}</span>}
      {choice?.candidates.map(cwd => <button type="button" role="menuitem" className={`session-context-menu-item ${styles.folder}`} key={cwd} title={cwd} disabled={busy} onClick={() => void pick(cwd)}>{cwd}</button>)}
      {!apps && !error && <span className={styles.notice}>{t('loadingApps')}</span>}
      {apps?.length === 0 && <span className={styles.notice}>{t('noOpeningApps')}</span>}
      {error && <span role="alert" className={styles.notice}>{error}</span>}
    </div>}
  </div>;
}
