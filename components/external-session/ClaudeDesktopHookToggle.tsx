'use client';
import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';

interface HookState { supported: boolean; installed: boolean; disabled: boolean }
const ENDPOINT = '/api/external-session/claude-desktop/hook';

/** Settings switch for the Claude Desktop permission hook (docs/CLAUDE_DESKTOP_BRIDGE.md). */
export default function ClaudeDesktopHookToggle() {
  const t = useTranslations('externalSession');
  const [state, setState] = useState<HookState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    let alive = true;
    fetch(ENDPOINT, { cache: 'no-store' }).then(response => response.ok ? response.json() : null)
      .then(value => { if (alive && value && typeof value.supported === 'boolean') setState(value); }).catch(() => undefined);
    return () => { alive = false; };
  }, []);
  const toggle = useCallback(async (enabled: boolean) => {
    setBusy(true); setError(false);
    try {
      const response = await fetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }) });
      const value = await response.json().catch(() => null);
      if (value && typeof value.supported === 'boolean') setState(value);
      if (!response.ok) setError(true);
    } catch { setError(true); }
    setBusy(false);
  }, []);
  if (!state?.supported) return null;
  return (
    <>
      <label className="about-update-auto">
        <input type="checkbox" checked={state.installed} disabled={busy} onChange={event => void toggle(event.target.checked)} />
        <span>{t('hookToggle')}</span>
      </label>
      <p className="about-update-note">{t('hookToggleHint')}</p>
      {error && <p role="alert" className="about-update-note">{t('hookToggleFailed')}</p>}
    </>
  );
}
