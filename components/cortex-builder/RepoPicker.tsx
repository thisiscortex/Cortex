'use client';

// The repository list of Cortex's step 2 and of the mini app Source step: a
// filter, a refresh button, one radio row per repository and, behind a toggle,
// the repositories that are not this product's own. Presentational only: each
// flow owns the repositories, the selection and what selecting does.

import { useState, type ReactNode } from 'react';
import { Globe, Loader2, Lock, RefreshCw, Star } from 'lucide-react';
import { useTranslations } from 'next-intl';
import builder from './builder.module.css';
import studio from './studio.module.css';

export interface PickerRepository {
  id: number;
  fullName: string;
  private: boolean;
  defaultBranch?: string;
}

interface RepoPickerProps {
  repositories: PickerRepository[];
  loaded: boolean;
  /** The list could not be read: say so instead of spinning; refresh retries. */
  failed?: boolean;
  selected: string | null;
  busy: boolean;
  /** This product's own repositories lead the list; the others sit behind a toggle. */
  recommended: (fullName: string) => boolean;
  onSelect: (repo: PickerRepository) => void;
  onRefresh: () => void;
  /** Next to the refresh button, e.g. "Create on GitHub". */
  toolbar?: ReactNode;
  /** Rows before the repositories, e.g. "New private repository". Hidden while filtering. */
  leading?: ReactNode;
  /** Shown once loaded when there is no recommended repository and no filter. */
  empty?: ReactNode;
}

export function RepoPicker({ repositories, loaded, failed, selected, busy, recommended, onSelect, onRefresh, toolbar, leading, empty }: RepoPickerProps) {
  const t = useTranslations('cortexBuilder');
  const [filter, setFilter] = useState('');
  const [showOthers, setShowOthers] = useState(false);
  const query = filter.trim().toLowerCase();
  const matching = repositories.filter((repo) => repo.fullName.toLowerCase().includes(query));
  const own = matching.filter((repo) => recommended(repo.fullName));
  const others = matching.filter((repo) => !recommended(repo.fullName));
  const visible = query || showOthers ? [...own, ...others] : own;

  return (
    <>
      <div className={builder.row}>
        <input className={builder.input} placeholder={t('repoFilterPlaceholder')} value={filter} onChange={(event) => setFilter(event.target.value)} />
        <button type="button" className={builder.button} disabled={busy} aria-label={t('repoRefresh')} title={t('repoRefresh')} onClick={onRefresh}>
          <RefreshCw size={14} aria-hidden />
        </button>
        {toolbar}
      </div>
      <div className={`${builder.options} ${builder.optionList}`}>
        {query ? null : leading}
        {visible.map((repo) => {
          const on = selected === repo.fullName;
          const own = recommended(repo.fullName);
          return (
            <button
              key={repo.id}
              type="button"
              className={`${builder.option} ${builder.optionCompact}${on ? ` ${builder.optionActive}` : ''}`}
              disabled={busy}
              title={repo.defaultBranch ? t('repoDefaultBranch', { branch: repo.defaultBranch }) : undefined}
              onClick={() => onSelect(repo)}
            >
              <span className={`${builder.radio}${on ? ` ${builder.radioOn}` : ''}`}>{on ? <span className={builder.radioDot} /> : null}</span>
              <span className={builder.optionTitle}>{repo.fullName}</span>
              {own ? (
                <span className={studio.repoBadge} title={t('repoRecommended')} aria-label={t('repoRecommended')} role="img">
                  <Star size={13} aria-hidden />
                </span>
              ) : null}
              <span className={studio.repoTrail} title={repo.private ? t('repoPrivate') : t('repoPublic')} aria-label={repo.private ? t('repoPrivate') : t('repoPublic')} role="img">
                {repo.private ? <Lock size={13} aria-hidden /> : <Globe size={13} aria-hidden />}
              </span>
            </button>
          );
        })}
        {!loaded && !failed ? (
          <div className={builder.notice}>
            <Loader2 className={builder.spinner} size={15} aria-hidden />
            <span>{t('repoLoading')}</span>
          </div>
        ) : null}
        {!loaded && failed ? <div className={builder.notice} role="status">{t('repoFailed')}</div> : null}
        {loaded && !own.length && !query ? empty : null}
        {!query && others.length > 0 ? (
          <button type="button" className={`${builder.button} ${builder.ghost}`} onClick={() => setShowOthers((value) => !value)}>
            {showOthers ? t('repoHideOthers') : t('repoShowOthers', { count: others.length })}
          </button>
        ) : null}
      </div>
    </>
  );
}
