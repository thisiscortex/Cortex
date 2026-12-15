'use client';

// GitHub Actions minutes left for the opt-in Windows build, shown under its
// checkbox (GET /api/builder/actions-usage). Read-only: it never changes the
// login; when the token cannot read usage it says how to allow it.

import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Check, Copy, Gauge, Loader2, RefreshCw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { copyText } from './clipboard';
import styles from './actionsUsage.module.css';
import type { BuilderActionsUsage } from './types';

const GH_GRANT_COMMAND = 'gh auth refresh -h github.com -s user';
const number = (value: number) => value.toLocaleString('en-US');

/** Server hints mark scopes and commands with backticks. */
function withCode(text: string) {
  return text.split(/(`[^`]+`)/).map((part, index) => (
    part.startsWith('`') && part.endsWith('`') ? <code key={index} className={styles.inlineCode}>{part.slice(1, -1)}</code> : part
  ));
}

async function fetchUsage(refresh: boolean, errUsage: (status: number) => string): Promise<BuilderActionsUsage> {
  const res = await fetch(`/api/builder/actions-usage${refresh ? '?refresh=1' : ''}`, { headers: { 'x-cortex-builder-ui': '1' } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error || errUsage(res.status));
  return body.usage as BuilderActionsUsage;
}

/** `compact` keeps the healthy state to one short line (minutes left and
 *  roughly how many builds that covers) with the details in its tooltip;
 *  warnings and problems still render in full. */
export function ActionsUsageMeter({ repo, compact = false }: { repo: string | null; compact?: boolean }) {
  const t = useTranslations('cortexBuilder');
  const [usage, setUsage] = useState<BuilderActionsUsage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async (refresh: boolean) => {
    setLoading(true);
    setError(null);
    try {
      setUsage(await fetchUsage(refresh, (status) => t('auErrUsage', { status })));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    if (repo) void load(false);
  }, [repo, load]);

  if (!repo) return null;

  const recheck = (
    <button
      type="button"
      className={styles.recheck}
      disabled={loading}
      aria-label={t('auRecheck')}
      title={t('auRecheck')}
      onClick={() => { void load(true); }}
    >
      <RefreshCw size={12} className={loading ? styles.spin : undefined} aria-hidden />
      {compact ? null : t('auRecheck')}
    </button>
  );

  if (!usage) {
    return (
      <div className={styles.meter} aria-live="polite">
        {error ? (
          <div className={styles.line}>
            <AlertTriangle size={13} className={styles.warnIcon} aria-hidden />
            <span className={styles.text}>{error}</span>
            {recheck}
          </div>
        ) : (
          <div className={styles.line}>
            <Loader2 size={13} className={styles.spin} aria-hidden />
            <span className={styles.text}>{t('auChecking')}</span>
          </div>
        )}
      </div>
    );
  }

  const build = usage.windowsBuildMinutes;
  const buildText = `${t('auBuildApprox', { build })}${usage.windowsBuildMeasured ? t('auLastRun') : ''}`;

  if (usage.state === 'free') {
    return (
      <div className={styles.meter}>
        <div className={styles.line}>
          <Check size={13} className={styles.okIcon} aria-hidden />
          <span className={styles.text}>{t('auFree')}</span>
        </div>
      </div>
    );
  }

  if (usage.state !== 'ok') {
    const command = usage.grantHint?.includes(GH_GRANT_COMMAND) ? GH_GRANT_COMMAND : null;
    return (
      <div className={styles.meter}>
        <div className={styles.line}>
          <Gauge size={13} className={styles.mutedIcon} aria-hidden />
          <span className={styles.text}>
            {usage.state === 'no-access' ? t('auNoAccess') : usage.detail}
            <span className={styles.sub}> {t('auExpect', { build: buildText })}</span>
          </span>
          {recheck}
        </div>
        {usage.grantHint ? (
          command ? (
            <div className={styles.grant}>
              <span className={styles.sub}>{t('auGrantRun')}</span>
              <span className={styles.commandRow}>
                <code className={styles.command}>{command}</code>
                <button
                  type="button"
                  className={styles.copy}
                  aria-label={t('auCopyCmd')}
                  onClick={() => { void copyText(command).then((ok) => { setCopied(ok); if (ok) setTimeout(() => setCopied(false), 1600); }); }}
                >
                  {copied ? <Check size={12} aria-hidden /> : <Copy size={12} aria-hidden />}
                </button>
              </span>
            </div>
          ) : (
            <p className={styles.grantText}>{withCode(usage.grantHint)}</p>
          )
        ) : null}
      </div>
    );
  }

  const included = usage.includedMinutes;
  const remaining = usage.remainingMinutes;
  const used = usage.usedMinutes ?? 0;
  const short = remaining !== null && remaining < build;
  const builds = remaining !== null && build > 0 ? Math.floor(remaining / build) : null;
  const fill = included ? Math.min(100, (used / included) * 100) : 0;

  const detail = `${buildText}${builds ? t('auDetailBuilds', { n: number(builds), count: builds }) : ''}`;

  return (
    <div className={styles.meter} data-tone={short ? 'warn' : 'ok'}>
      <div className={styles.line} title={compact ? detail : undefined}>
        <Gauge size={13} className={short ? styles.warnIcon : styles.okIcon} aria-hidden />
        {compact ? (
          <span className={styles.text}>
            {remaining !== null && included !== null
              ? t.rich('auCompactLeft', { rem: number(remaining), inc: number(included), strong: (chunks) => <strong>{chunks}</strong> })
              : t.rich('auCompactUsed', { used: number(used), strong: (chunks) => <strong>{chunks}</strong> })}
            {builds ? <span className={styles.sub}>{t('auBuildsApprox', { n: number(builds) })}</span> : null}
          </span>
        ) : (
          <span className={styles.text}>
            {remaining !== null && included !== null
              ? t.rich('auOfLeft', { rem: number(remaining), inc: number(included), strong: (chunks) => <strong>{chunks}</strong> })
              : t.rich('auUsedMonth', { used: number(used), strong: (chunks) => <strong>{chunks}</strong> })}
            <span className={styles.sub}>
              {' · '}
              {detail}
            </span>
          </span>
        )}
        {recheck}
      </div>
      {included ? (
        <div className={styles.bar} role="meter" aria-valuemin={0} aria-valuemax={included} aria-valuenow={used} aria-label={t('auMeterAria')}>
          <span style={{ width: `${fill}%` }} />
        </div>
      ) : null}
      {short ? (
        <p className={styles.warnText}>{t('auShort')}</p>
      ) : null}
      {usage.paidMinutes ? (
        <p className={styles.grantText}>{t('auPaid', { n: number(usage.paidMinutes) })}</p>
      ) : null}
    </div>
  );
}
