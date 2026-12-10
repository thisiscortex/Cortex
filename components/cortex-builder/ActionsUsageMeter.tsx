'use client';

// GitHub Actions minutes left for the opt-in Windows build, shown under its
// checkbox (GET /api/builder/actions-usage). Read-only: it never changes the
// login; when the token cannot read usage it says how to allow it.

import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Check, Copy, Gauge, Loader2, RefreshCw } from 'lucide-react';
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

async function fetchUsage(refresh: boolean): Promise<BuilderActionsUsage> {
  const res = await fetch(`/api/builder/actions-usage${refresh ? '?refresh=1' : ''}`, { headers: { 'x-cortex-builder-ui': '1' } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error || `GitHub Actions usage failed (${res.status})`);
  return body.usage as BuilderActionsUsage;
}

/** `compact` keeps the healthy state to one short line (minutes left and
 *  roughly how many builds that covers) with the details in its tooltip;
 *  warnings and problems still render in full. */
export function ActionsUsageMeter({ repo, compact = false }: { repo: string | null; compact?: boolean }) {
  const [usage, setUsage] = useState<BuilderActionsUsage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async (refresh: boolean) => {
    setLoading(true);
    setError(null);
    try {
      setUsage(await fetchUsage(refresh));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (repo) void load(false);
  }, [repo, load]);

  if (!repo) return null;

  const recheck = (
    <button
      type="button"
      className={styles.recheck}
      disabled={loading}
      aria-label="Check again"
      title="Check again"
      onClick={() => { void load(true); }}
    >
      <RefreshCw size={12} className={loading ? styles.spin : undefined} aria-hidden />
      {compact ? null : 'Check again'}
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
            <span className={styles.text}>Checking GitHub Actions minutes…</span>
          </div>
        )}
      </div>
    );
  }

  const build = usage.windowsBuildMinutes;
  const buildText = `one Windows build ≈ ${build} min${usage.windowsBuildMeasured ? ' (last run)' : ''}`;

  if (usage.state === 'free') {
    return (
      <div className={styles.meter}>
        <div className={styles.line}>
          <Check size={13} className={styles.okIcon} aria-hidden />
          <span className={styles.text}>Public repository: GitHub Actions is free, no minutes are used.</span>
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
            {usage.state === 'no-access' ? 'Minutes left are hidden: this GitHub login cannot read Actions usage.' : usage.detail}
            <span className={styles.sub}> Expect {buildText}.</span>
          </span>
          {recheck}
        </div>
        {usage.grantHint ? (
          command ? (
            <div className={styles.grant}>
              <span className={styles.sub}>To show it, run in Terminal, then check again:</span>
              <span className={styles.commandRow}>
                <code className={styles.command}>{command}</code>
                <button
                  type="button"
                  className={styles.copy}
                  aria-label="Copy command"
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

  const detail = `${buildText}${builds ? ` · enough for ~${number(builds)} build${builds === 1 ? '' : 's'}` : ''}`;

  return (
    <div className={styles.meter} data-tone={short ? 'warn' : 'ok'}>
      <div className={styles.line} title={compact ? detail : undefined}>
        <Gauge size={13} className={short ? styles.warnIcon : styles.okIcon} aria-hidden />
        {compact ? (
          <span className={styles.text}>
            {remaining !== null && included !== null
              ? <><strong>{number(remaining)}</strong> / {number(included)} min left</>
              : <><strong>{number(used)}</strong> min used</>}
            {builds ? <span className={styles.sub}> · ~{number(builds)} builds</span> : null}
          </span>
        ) : (
          <span className={styles.text}>
            {remaining !== null && included !== null ? (
              <>
                <strong>{number(remaining)}</strong> of {number(included)} minutes left this month
              </>
            ) : (
              <>
                <strong>{number(used)}</strong> minutes used this month
              </>
            )}
            <span className={styles.sub}>
              {' · '}
              {detail}
            </span>
          </span>
        )}
        {recheck}
      </div>
      {included ? (
        <div className={styles.bar} role="meter" aria-valuemin={0} aria-valuemax={included} aria-valuenow={used} aria-label="GitHub Actions minutes used">
          <span style={{ width: `${fill}%` }} />
        </div>
      ) : null}
      {short ? (
        <p className={styles.warnText}>Not enough minutes for a Windows build: GitHub will skip it unless your spending limit pays for it. The macOS release is unaffected.</p>
      ) : null}
      {usage.paidMinutes ? (
        <p className={styles.grantText}>GitHub has already billed {number(usage.paidMinutes)} minutes beyond the allowance this month.</p>
      ) : null}
    </div>
  );
}
