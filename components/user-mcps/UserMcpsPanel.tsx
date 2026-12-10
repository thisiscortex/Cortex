'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Plus, RefreshCw } from 'lucide-react';
import UserMcpRow from './UserMcpRow';
import { useUserMcps } from './useUserMcps';
import type { UserMcpProvider } from './types';
import FeatureErrorBlock from '@/components/error-recovery/FeatureErrorBlock';
import styles from './user-mcps.module.css';

// Feature panel for the MCP manager's "My MCPs" tab: lists the servers created
// with the mcp-creator skill and deletes them (unregister from providers +
// remove the folder). Creating one is a conversation, so "Create with AI" hands
// off to the host via onCreate. Bumping refreshKey reloads the list.
export default function UserMcpsPanel({
  refreshKey,
  onCreate,
  onChanged,
  registrationProviders,
  diagnosticProvider,
}: {
  refreshKey: number;
  onCreate?: () => void;
  // Called after a server was deleted, so the host can refresh its own list.
  onChanged?: () => void;
  registrationProviders?: readonly UserMcpProvider[];
  diagnosticProvider: 'claude' | 'codex' | 'meta' | 'antigravity';
}) {
  const t = useTranslations('userMcps');
  const { servers, loading, deleting, registering, error, errorOperationId, refresh, remove, register } = useUserMcps(refreshKey, onChanged);
  const [confirming, setConfirming] = useState<string | null>(null);

  return (
    <div className={styles.panel}>
      <div className={styles.intro}>
        <span className={styles.subtitle}>{t('subtitle')}</span>
        {onCreate && (
          <button type="button" className="mcp-btn mcp-btn-sm mcp-btn-primary" onClick={onCreate}>
            <Plus size={15} /> {t('create')}
          </button>
        )}
      </div>
      {error && (
        <FeatureErrorBlock
          message={error}
          target={{ feature: 'mcp-operation', operationId: errorOperationId, provider: diagnosticProvider }}
          operation="My MCPs provider state"
          compact
          onRetry={() => void refresh()}
          onSelfFix={async () => {
            if (!await refresh()) throw new Error('Could not refresh My MCPs state.');
            return 'My MCPs state refreshed from provider configuration.';
          }}
        />
      )}
      {servers.length === 0 ? (
        <div className="mcp-empty">
          {loading ? (
            <span className={styles.loading}><RefreshCw size={15} className="mcp-spin" /> {t('loading')}</span>
          ) : t('empty')}
        </div>
      ) : (
        <ul className={styles.list}>
          {servers.map((server) => (
            <UserMcpRow
              key={server.name}
              server={registrationProviders ? { ...server, registrations: server.registrations.filter((registration) => registrationProviders.includes(registration.provider)) } : server}
              confirming={confirming === server.name}
              deleting={deleting === server.name}
              registering={registering?.startsWith(`${server.name}:`) ? (registering.slice(server.name.length + 1) as UserMcpProvider) : null}
              onAskDelete={() => setConfirming(server.name)}
              onConfirmDelete={() => void remove(server.name).then(() => setConfirming(null))}
              onCancelDelete={() => setConfirming(null)}
              onRegister={(provider, env) => register(server.name, provider, env)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
