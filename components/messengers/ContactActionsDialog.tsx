'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { FolderOpen, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { isWhatsAppAgentProvider, whatsappAgentProviderLabel, type WhatsAppAgentProvider } from '@/lib/messengers/providers';
import { ContactConversationPicker } from './ContactConversationPicker';
import styles from './contact-actions-dialog.module.css';

export interface ContactActionTarget {
  key: string;
  name: string;
  folder: string;
  persona: string;
  provider?: string;
  activeSessionId?: string;
}

export function ContactActionsDialog({
  contact, accountId, busy, error, onClose, onOpenFolder, onSavePersona, onStartNew, onChanged,
}: {
  contact: ContactActionTarget;
  accountId: string;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onOpenFolder: () => void;
  onSavePersona: (persona: string) => Promise<boolean>;
  onStartNew: (provider: WhatsAppAgentProvider) => Promise<boolean>;
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations('contactBlacklist');
  const [draft, setDraft] = useState(contact.persona);
  const [provider, setProvider] = useState<WhatsAppAgentProvider>(
    isWhatsAppAgentProvider(contact.provider) ? contact.provider : 'claude',
  );

  useEffect(() => {
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [onClose]);

  useEffect(() => { setDraft(contact.persona); }, [contact.key, contact.persona]);

  return createPortal(
    <div className={styles.backdrop} role="presentation" onPointerDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="contact-actions-title">
        <header className={styles.header}>
          <div><strong id="contact-actions-title">{t('moreActions', { name: contact.name })}</strong><span>{contact.folder}</span></div>
          <button type="button" className={styles.iconButton} onClick={onClose} aria-label={t('cancel')}><X size={16} /></button>
        </header>

        <div className={styles.body}>
          {isWhatsAppAgentProvider(contact.provider) && (
            <div className={styles.section}>
              <div className={styles.sectionTitle}><strong>{t('conversationOptions')}</strong><span>{t('conversationOptionsHint')}</span></div>
              <ContactConversationPicker accountId={accountId} contactKey={contact.key} provider={contact.provider}
                expectedSessionId={contact.activeSessionId ?? null} disabled={busy} onOpen={() => {}} onChanged={onChanged} />
              <div className={styles.modes} role="radiogroup" aria-label={t('newProviderAria')}>
                {(['claude', 'codex', 'grok', 'antigravity', 'meta'] as const).map((value) => (
                  <label key={value} className={styles.mode}>
                    <input type="radio" name={`dialog-provider-${contact.key}`} checked={provider === value} onChange={() => setProvider(value)} />
                    <span>{whatsappAgentProviderLabel(value)}</span>
                  </label>
                ))}
              </div>
              <button type="button" className={styles.action} disabled={busy}
                onClick={async () => { if (await onStartNew(provider)) onClose(); }}>
                {t('startWithProvider', { provider: whatsappAgentProviderLabel(provider) })}
              </button>
            </div>
          )}

          <div className={styles.section}>
            <div className={styles.sectionTitle}><strong>{t('personaAndFiles')}</strong><span>{t('personaAndFilesHint')}</span></div>
            <button type="button" className={styles.action} disabled={busy} onClick={onOpenFolder}>
              <FolderOpen size={14} />{t('spacesOpenFolder')}
            </button>
            <textarea className={styles.textarea} rows={4} maxLength={4000} value={draft}
              placeholder={t('spacesPersonaPlaceholder')} aria-label={t('spacesPersonaAria', { name: contact.name })}
              onChange={(event) => setDraft(event.target.value)} />
            <div className={styles.footerActions}>
              <button type="button" className={styles.action} disabled={busy} onClick={() => void onSavePersona(draft)}>{t('spacesPersonaSave')}</button>
              {contact.persona && <button type="button" className={styles.action} disabled={busy}
                onClick={async () => { if (await onSavePersona('')) setDraft(''); }}>{t('spacesPersonaReset')}</button>}
            </div>
          </div>
          {error && <div className={styles.error} role="alert">{error}</div>}
        </div>
      </section>
    </div>,
    document.body,
  );
}
