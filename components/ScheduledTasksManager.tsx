'use client';

import { useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { CalendarClock, LoaderCircle, Pause, Play, Plus, RefreshCw, Search, Trash2, X } from 'lucide-react';
import { ScheduleCard } from './chat/composites/ScheduleCard';
import { AppOverlay } from './NativeViewOcclusion';
import type { NativeAutomationTask } from '@/lib/types';

type Filter = 'all' | 'active' | 'paused';

function providerLabel(provider: NativeAutomationTask['provider'], localProviderLabel: string): string {
  if (provider === 'claude') return 'Claude';
  if (provider === 'codex') return 'Codex';
  if (provider === 'meta') return 'Meta';
  if (provider === 'antigravity') return 'Antigravity';
  if (provider === 'grok') return 'Grok';
  return localProviderLabel;
}

export default function ScheduledTasksManager({
  open,
  onClose,
  onCreate,
}: {
  open: boolean;
  onClose: () => void;
  onCreate?: () => void;
}) {
  const t = useTranslations('scheduledTasks');
  const [tasks, setTasks] = useState<NativeAutomationTask[]>([]);
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = async () => {
    const api = window.claudeSessions?.automations;
    if (!api?.list) return;
    setLoading(true);
    try {
      setTasks(await api.list());
      setError(null);
    } catch (value) {
      setError(value instanceof Error ? value.message : t('errorLoadTasks'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    void refresh();
    return window.claudeSessions?.automations?.onChanged?.(() => void refresh());
  }, [open, t]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, open]);

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return tasks
      .filter((task) => filter === 'all' || (filter === 'active' ? task.isEnabled : !task.isEnabled))
      .filter((task) => !needle || `${task.title}\n${task.prompt}\n${task.provider}`.toLowerCase().includes(needle))
      .sort((a, b) => {
        if (a.isEnabled !== b.isEnabled) return a.isEnabled ? -1 : 1;
        return Date.parse(a.nextRunTime || '') - Date.parse(b.nextRunTime || '');
      });
  }, [filter, query, tasks]);

  const updateEnabled = async (task: NativeAutomationTask) => {
    const api = window.claudeSessions?.automations;
    if (!api?.update || busyTaskId) return;
    setBusyTaskId(task.id);
    try {
      await api.update({ id: task.id, isEnabled: !task.isEnabled });
      await refresh();
    } catch (value) {
      setError(value instanceof Error ? value.message : t('errorUpdateTask'));
    } finally {
      setBusyTaskId(null);
    }
  };

  const remove = async (task: NativeAutomationTask) => {
    const api = window.claudeSessions?.automations;
    if (!api?.remove || busyTaskId) return;
    if (!window.confirm(t('confirmDelete', { title: task.title }))) return;
    setBusyTaskId(task.id);
    try {
      await api.remove(task.id);
      await refresh();
    } catch (value) {
      setError(value instanceof Error ? value.message : t('errorDeleteTask'));
    } finally {
      setBusyTaskId(null);
    }
  };

  if (!open) return null;
  return (
    <AppOverlay className="scheduled-manager-overlay" onClick={onClose}>
      <section className="scheduled-manager" onClick={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-label={t('scheduledTasksLabel')}>
        <header className="scheduled-manager-head">
          <div>
            <div className="scheduled-manager-kicker">{t('automationKicker')}</div>
            <h2><CalendarClock size={20} aria-hidden="true" />{t('scheduledTasksTitle')}</h2>
          </div>
          <div className="scheduled-manager-head-actions">
            {onCreate ? (
              <button type="button" className="scheduled-manager-create" onClick={onCreate}>
                <Plus size={16} aria-hidden="true" /> {t('setUpTask')}
              </button>
            ) : null}
            <button type="button" className="scheduled-manager-icon" onClick={() => void refresh()} disabled={loading} title={t('refreshAction')}>
              <RefreshCw size={17} className={loading ? 'spin' : ''} aria-hidden="true" />
            </button>
            <button type="button" className="scheduled-manager-icon" onClick={onClose} aria-label={t('closeAction')}>
              <X size={19} aria-hidden="true" />
            </button>
          </div>
        </header>
        <div className="scheduled-manager-controls">
          <div className="scheduled-manager-filters" role="tablist" aria-label={t('taskStatusLabel')}>
            {(['all', 'active', 'paused'] as Filter[]).map((value) => (
              <button key={value} type="button" className={filter === value ? 'active' : ''} onClick={() => setFilter(value)}>
                {t(`filter_${value}`)}
              </button>
            ))}
          </div>
          <label className="scheduled-manager-search">
            <Search size={16} aria-hidden="true" />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('searchPlaceholder')} />
          </label>
        </div>
        <div className="scheduled-manager-list">
          {loading && !tasks.length ? <div className="scheduled-manager-empty"><LoaderCircle size={18} className="spin" /> {t('loadingTasks')}</div> : null}
          {!loading && !shown.length ? <div className="scheduled-manager-empty">{t('noTasksFound', { filter: filter === 'all' ? '' : t(`filter_${filter}`).toLowerCase() + ' ' })}</div> : null}
          {shown.map((task) => {
            const busy = busyTaskId === task.id;
            const label = providerLabel(task.provider, t('localProvider'));
            return (
              <article className={`scheduled-manager-task${task.isEnabled ? '' : ' paused'}`} key={task.id}>
                <div className="scheduled-manager-task-main">
                  <div className="scheduled-manager-task-title">
                    <ScheduleCard schedule={task} onRemoved={() => void refresh()} />
                    <span className={`scheduled-manager-provider ${task.provider}`} title={t('setUpWithProvider', { provider: label })}>
                      {label}
                    </span>
                    <span className={`scheduled-manager-status${task.isEnabled ? ' active' : ''}`}>{task.status === 'running' ? t('statusRunning') : task.isEnabled ? t('statusActive') : t('statusPaused')}</span>
                  </div>
                  <p>{task.prompt}</p>
                  <div className="scheduled-manager-meta">
                    <span>{task.freshSession ? t('newChatEachRun') : t('continuesSelectedChat')}</span>
                    <span>{task.nextRunTime && task.isEnabled ? t('nextRunTime', { time: new Date(task.nextRunTime).toLocaleString() }) : t('noNextRun')}</span>
                    <span>{task.lastRunTime ? t('lastRunTime', { time: new Date(task.lastRunTime).toLocaleString() }) : t('notRunYet')}</span>
                  </div>
                  {task.lastError ? <div className="scheduled-manager-error">{t('lastError', { error: task.lastError })}</div> : null}
                </div>
                <div className="scheduled-manager-task-actions">
                  <button type="button" onClick={() => void updateEnabled(task)} disabled={busy} title={task.isEnabled ? t('pauseTaskAction') : t('resumeTaskAction')}>
                    {busy ? <LoaderCircle size={16} className="spin" /> : task.isEnabled ? <Pause size={16} /> : <Play size={16} />}
                    {task.isEnabled ? t('pauseAction') : t('resumeAction')}
                  </button>
                  <button type="button" className="danger" onClick={() => void remove(task)} disabled={busy} title={t('deleteTaskAction')}>
                    <Trash2 size={16} /> {t('deleteAction')}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
        {error ? <div className="scheduled-manager-alert" role="alert">{error}</div> : null}
      </section>
    </AppOverlay>
  );
}
