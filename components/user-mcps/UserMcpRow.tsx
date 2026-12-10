import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Check, Plus, Server, Trash2 } from 'lucide-react';
import UserMcpRegisterForm from './UserMcpRegisterForm';
import type { UserMcp, UserMcpProvider } from './types';
import styles from './user-mcps.module.css';

const PROVIDER_LABEL = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini CLI', antigravity: 'Antigravity (agy CLI)' } as const;

// Composite: props in, callbacks out; owns only which register form is open.
// Delete needs a second click to confirm; registering shows the command first.
export default function UserMcpRow({
  server,
  confirming,
  deleting,
  registering,
  onAskDelete,
  onConfirmDelete,
  onCancelDelete,
  onRegister,
}: {
  server: UserMcp;
  confirming: boolean;
  deleting: boolean;
  registering: UserMcpProvider | null;
  onAskDelete: () => void;
  onConfirmDelete: () => void;
  onCancelDelete: () => void;
  onRegister: (provider: UserMcpProvider, env: Record<string, string>) => Promise<boolean>;
}) {
  const t = useTranslations('userMcps');
  const [formProvider, setFormProvider] = useState<UserMcpProvider | null>(null);
  return (
    <li className={styles.row}>
      <div className={styles.serverIcon} aria-hidden="true"><Server size={20} /></div>
      <div className={styles.rowMain}>
        <div className={styles.rowName}>{server.name}</div>
        {server.description && <div className={styles.rowDesc}>{server.description}</div>}
        <div className={styles.rowMeta} title={server.path}>{server.path}</div>
        <div className={styles.chips}>
          {server.registrations.map((registration) => {
            const label = PROVIDER_LABEL[registration.provider];
            if (registration.status === 'not_registered') {
              return (
                <button
                  key={registration.provider}
                  type="button"
                  className={`${styles.chip} ${styles.chipAction}`}
                  onClick={() => setFormProvider(registration.provider)}
                  disabled={formProvider !== null}
                >
                  <Plus size={11} /> {t('registerWith', { provider: label })}
                </button>
              );
            }
            const registered = registration.status === 'registered';
            return (
              <span key={registration.provider} className={`${styles.chip}${registered ? ` ${styles.chipOn}` : ''}`}>
                {registered && <Check size={12} aria-hidden="true" />}
                {label}: {t(registered ? 'registered' : 'unknown')}
              </span>
            );
          })}
        </div>
        {formProvider && (
          <UserMcpRegisterForm
            provider={formProvider}
            commandLine={[server.command, ...server.args].join(' ')}
            envKeys={server.envKeys}
            busy={registering === formProvider}
            onSubmit={(env) => void onRegister(formProvider, env).then((ok) => { if (ok) setFormProvider(null); })}
            onCancel={() => setFormProvider(null)}
          />
        )}
      </div>
      <div className={styles.rowActions}>
        {confirming ? (
          <>
            <button type="button" className={styles.dangerBtn} onClick={onConfirmDelete} disabled={deleting}>
              {deleting ? t('deleting') : t('confirmDelete')}
            </button>
            <button type="button" className={styles.btn} onClick={onCancelDelete} disabled={deleting}>{t('cancel')}</button>
          </>
        ) : (
          <button type="button" className={styles.btn} onClick={onAskDelete} aria-label={t('deleteNamed', { name: server.name })}>
            <Trash2 size={15} /> {t('delete')}
          </button>
        )}
      </div>
    </li>
  );
}
