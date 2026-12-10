'use client';

// Step 2, Source: the same list as Cortex's step 2 (filter, refresh, one radio
// row per source). Where Cortex lists repositories to clone, a mini app lists
// its sources: a project Builder generated, an app installed with "Install as
// app", or a new mini app (template + description). Generate creates the
// project folder and opens an ordinary Cortex chat there that writes it; an
// existing source reopens a chat in its folder.

import { useEffect, useState } from 'react';
import { AlertTriangle, ArrowRight, KeyRound, Loader2, MessageSquare, Plus, Sparkles } from 'lucide-react';
import { useTranslations } from 'next-intl';
import builder from '../builder.module.css';
import studio from '../studio.module.css';
import styles from './miniApp.module.css';
import { RepoPicker } from '../RepoPicker';
import { MINI_APP_TEMPLATES, type MiniAppTemplateId } from './miniAppModel';
import type { MiniAppChat, MiniAppsState } from './useMiniApps';
import type { MiniAppReleaseHook } from './useMiniAppRelease';

interface MiniAppSourceStepProps {
  miniApps: MiniAppsState;
  /** Owns the GitHub repository the source is pushed to. */
  release: MiniAppReleaseHook;
  /** GitHub login Builder is connected with; repositories need one. */
  account: string | null;
  onConnectAccount: () => void;
  /** Opens a Cortex chat in the app's folder, optionally with a first message. */
  onOpenChat: (path: string, title: string, firstMessage?: string) => void;
  /** Reopens an existing Cortex chat. */
  onResumeChat: (chat: MiniAppChat) => void;
  onContinue: () => void;
}

export function MiniAppSourceStep({ miniApps, release, account, onConnectAccount, onOpenChat, onResumeChat, onContinue }: MiniAppSourceStepProps) {
  const t = useTranslations('cortexBuilderMiniApp');
  const tb = useTranslations('cortexBuilder');
  const [template, setTemplate] = useState<MiniAppTemplateId>('blank');
  const [idea, setIdea] = useState('');
  const { source, selected, busy, error, create, resolveChat } = miniApps;
  const { repos, loadRepos, selectRepo, repo: chosenRepo } = release;
  const showRepos = source !== 'new' && Boolean(selected?.entry);
  // Read the list again whenever the step opens or the chosen repository changes:
  // the first sync creates a repository that an earlier list does not contain.
  useEffect(() => { if (showRepos && account) void loadRepos(); }, [showRepos, account, chosenRepo, loadRepos]);
  // Until the list catches up, the chosen repository still shows as selected.
  const listed = repos ?? [];
  const repositories = chosenRepo && !listed.some((item) => item.fullName === chosenRepo)
    ? [{ id: -1, fullName: chosenRepo, private: release.syncResult?.private ?? true }, ...listed]
    : listed;
  const canGenerate = !busy && idea.trim().length > 0;

  const generate = async () => {
    const result = await create(template, idea.trim());
    if (!result) return;
    setIdea('');
    onOpenChat(result.source.path, result.source.name, result.prompt);
  };

  // Resume the app's chat (its install source, else the newest chat in its
  // folder); only when there is none, start a new chat in the folder.
  const openChat = async () => {
    if (!selected) return;
    const chat = await resolveChat(selected.key);
    if (chat) onResumeChat(chat);
    else onOpenChat(selected.path, selected.name);
  };

  return (
    <section className={builder.section}>
      {source === 'new' ? (
        <>
          <div className={studio.label}>{t('templateLabel')}</div>
          <div className={styles.templates} role="radiogroup" aria-label={t('templateLabel')}>
            {MINI_APP_TEMPLATES.map(({ id, icon: Icon }) => {
              const on = template === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  disabled={busy}
                  className={`${studio.tile}${on ? ` ${studio.tileOn}` : ''} ${styles.template}`}
                  onClick={() => setTemplate(id)}
                >
                  <Icon size={18} aria-hidden />
                  <span className={styles.templateTitle}>{t(`template.${id}.title`)}</span>
                  <span className={styles.templateHint}>{t(`template.${id}.hint`)}</span>
                </button>
              );
            })}
          </div>

          <label className={studio.label} htmlFor="mini-app-idea">{t('ideaLabel')}</label>
          <textarea
            id="mini-app-idea"
            className={styles.idea}
            rows={3}
            maxLength={2000}
            disabled={busy}
            value={idea}
            placeholder={t('ideaPlaceholder')}
            onChange={(event) => setIdea(event.target.value)}
          />
          <div className={styles.actions}>
            <button type="button" className={`${builder.button} ${builder.primary}`} disabled={!canGenerate} onClick={() => void generate()}>
              {busy ? <Loader2 size={15} className={styles.spin} aria-hidden /> : <Sparkles size={15} aria-hidden />}
              {t('btnGenerate')}
            </button>
            <span className={styles.generatedWith}>{t('generateHint')}</span>
          </div>
        </>
      ) : null}

      {showRepos && !account ? (
        <>
          <div className={styles.libraryEmpty}>{t('connectMissing')}</div>
          <div className={styles.actions}>
            <button type="button" className={`${builder.button} ${builder.primary}`} onClick={onConnectAccount}>
              <KeyRound size={15} aria-hidden /> {t('btnConnect')}
            </button>
          </div>
        </>
      ) : null}

      {showRepos && account ? (
        <RepoPicker
          repositories={repositories}
          loaded={repos !== null}
          failed={release.busy === null && release.error !== null}
          selected={chosenRepo}
          busy={release.busy !== null}
          recommended={(fullName) => fullName === chosenRepo}
          onRefresh={() => void loadRepos()}
          onSelect={(item) => void selectRepo(item.fullName)}
          leading={(
            <button
              type="button"
              className={`${builder.option} ${builder.optionCompact}${!chosenRepo ? ` ${builder.optionActive}` : ''}`}
              disabled={release.busy !== null}
              title={t('repoNewHint')}
              onClick={() => void selectRepo(null)}
            >
              <span className={`${builder.radio}${!chosenRepo ? ` ${builder.radioOn}` : ''}`}>{!chosenRepo ? <span className={builder.radioDot} /> : null}</span>
              <span className={builder.optionTitle}>{t('repoNew')}</span>
              <span className={studio.repoTrail} aria-hidden><Plus size={13} /></span>
            </button>
          )}
        />
      ) : null}

      {error ? (
        <div className={styles.generateError} role="alert">
          <AlertTriangle size={14} aria-hidden /> {error}
        </div>
      ) : null}
      {showRepos && account && release.error ? (
        <div className={styles.generateError} role="alert">
          <AlertTriangle size={14} aria-hidden /> {release.error}
        </div>
      ) : null}

      <div className={studio.footer}>
        <span className={studio.spacer} />
        {selected ? (
          <>
            <button type="button" className={`${builder.button} ${builder.ghost}`} disabled={busy} onClick={() => void openChat()}>
              {busy ? <Loader2 size={15} className={styles.spin} aria-hidden /> : <MessageSquare size={15} aria-hidden />} {t('btnOpenChat')}
            </button>
            <button type="button" className={`${builder.button} ${builder.primary}`} disabled={busy || !selected.entry} onClick={onContinue}>
              {tb('syncContinue')} <ArrowRight size={14} aria-hidden />
            </button>
          </>
        ) : null}
      </div>
    </section>
  );
}
