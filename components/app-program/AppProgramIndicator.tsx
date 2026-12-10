import { useTranslations } from 'next-intl';
import { useAppPrograms, type AppProgram } from './useAppPrograms';
import styles from './AppProgramIndicator.module.css';

function relativeMinutes(iso: string | null): number | null {
  if (!iso) return null;
  const at = Date.parse(iso);
  return Number.isNaN(at) ? null : Math.max(0, Math.round((Date.now() - at) / 60_000));
}

function ProgramChip({ program }: { program: AppProgram }) {
  const t = useTranslations('appProgram');
  const state = t(`state.${program.state}`);
  const minutes = relativeMinutes(program.lastEventAt);
  const lastEvent = minutes === null ? t('noEvents') : t('lastEvent', { minutes });
  const title = [
    `${program.label}: ${state}`,
    t('subscriptions', { count: program.subscriptions }),
    lastEvent,
    program.detail,
  ].filter(Boolean).join('\n');

  return (
    <span className={`${styles.chip} ${styles[program.state] ?? ''}`} role="status" tabIndex={0} title={title} aria-label={title}>
      <span className={styles.dot} aria-hidden="true" />
      <span className={styles.details} aria-hidden="true">
        <span className={styles.label}>{program.label}</span>
        <span>{state}</span>
        <span className={styles.subscriptions}>· {t('subscriptions', { count: program.subscriptions })}</span>
      </span>
    </span>
  );
}

/** Shows whether an App Store app's program bound to this session is running. */
export function AppProgramIndicator({ slug, sessionId }: { slug: string | null; sessionId: string | null }) {
  const programs = useAppPrograms(slug, sessionId);
  const running = programs.filter((program) => program.state === 'running' && !program.stale);
  if (running.length === 0) return null;
  return (
    <>
      {running.map((program) => <ProgramChip key={program.appId} program={program} />)}
    </>
  );
}

export default AppProgramIndicator;
