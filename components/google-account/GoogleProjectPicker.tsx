'use client';

import { FolderOpen } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { GoogleProjectChoice } from './useGoogleAccount';
import styles from './google-account.module.css';

/**
 * Shown when the Google account is at its Cloud project quota: the user picks
 * one of their existing projects (read from the console) or cancels.
 */
export default function GoogleProjectPicker({ projects, onChoose }: {
  projects: GoogleProjectChoice[];
  onChoose: (projectId: string | null) => void;
}) {
  const t = useTranslations('googleAccount');
  const [picked, setPicked] = useState(projects.length === 1 ? projects[0].id : '');
  const valid = projects.some((project) => project.id === picked);
  return (
    <>
      <div className={styles.callout} data-tone="warning">
        <FolderOpen size={18} aria-hidden="true" />
        <div>
          <strong>{t('projectLimitTitle')}</strong>
          <p>{t('projectLimit')}</p>
        </div>
      </div>
      <fieldset className={styles.projects}>
        <legend>{t('projectChoose')}</legend>
        {projects.map((project) => (
          <label key={project.id} className={styles.project} data-selected={picked === project.id || undefined}>
            <input type="radio" name="google-project" value={project.id} checked={picked === project.id}
              onChange={() => setPicked(project.id)} />
            <span className={styles.projectText}>
              <strong>{project.name}</strong>
              {project.name !== project.id && <code>{project.id}</code>}
            </span>
          </label>
        ))}
      </fieldset>
      <p className={styles.caption}>{t('projectChangeNote')}</p>
      <div className={styles.actions}>
        <button type="button" className={styles.primary} disabled={!valid} onClick={() => onChoose(picked)}>{t('projectUse')}</button>
        <button type="button" className={styles.secondary} onClick={() => onChoose(null)}>{t('projectCancel')}</button>
      </div>
    </>
  );
}
