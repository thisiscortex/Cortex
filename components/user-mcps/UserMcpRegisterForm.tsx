import { useState } from 'react';
import { useTranslations } from 'next-intl';
import type { UserMcpProvider } from './types';
import styles from './user-mcps.module.css';

const PROVIDER_LABEL = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini CLI', antigravity: 'Antigravity (agy CLI)' } as const;

// Composite: asks for the env values a server declared (secrets go straight to
// the provider config, never into the manifest) and shows the exact command the
// provider will launch before the user confirms.
export default function UserMcpRegisterForm({
  provider,
  commandLine,
  envKeys,
  busy,
  onSubmit,
  onCancel,
}: {
  provider: UserMcpProvider;
  commandLine: string;
  envKeys: string[];
  busy: boolean;
  onSubmit: (env: Record<string, string>) => void;
  onCancel: () => void;
}) {
  const t = useTranslations('userMcps');
  const [values, setValues] = useState<Record<string, string>>({});
  const complete = envKeys.every((key) => (values[key] ?? '').length > 0);
  return (
    <form
      className={styles.registerForm}
      onSubmit={(event) => {
        event.preventDefault();
        if (complete) onSubmit(values);
      }}
    >
      <div className={styles.registerTitle}>{t('registerWith', { provider: PROVIDER_LABEL[provider] })}</div>
      <code className={styles.commandLine}>{commandLine}</code>
      {envKeys.map((key) => (
        <label key={key} className={styles.envField}>
          <span>{key}</span>
          <input
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={values[key] ?? ''}
            onChange={(event) => setValues((prev) => ({ ...prev, [key]: event.target.value }))}
          />
        </label>
      ))}
      <div className={styles.rowActions}>
        <button type="submit" className="mcp-btn mcp-btn-sm mcp-btn-primary" disabled={busy || !complete}>
          {busy ? t('registering') : t('register')}
        </button>
        <button type="button" className={styles.btn} onClick={onCancel} disabled={busy}>{t('cancel')}</button>
      </div>
    </form>
  );
}
