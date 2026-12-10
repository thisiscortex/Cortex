'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { FolderOpen, MessagesSquare, MoreHorizontal, UserPlus } from 'lucide-react';
import styles from './contact-blacklist.module.css';
import { OPEN_SESSION_EVENT } from '../session-workspace/hooks/useTaskNotificationActivation';
import { isWhatsAppAgentProvider, whatsappAgentProviderLabel, type WhatsAppAgentProvider } from '@/lib/messengers/providers';
import { ContactActionsDialog } from './ContactActionsDialog';

type Platform = 'whatsapp' | 'telegram';

interface Contact {
  key: string;
  name: string;
  /** `ar_<platform>_<name>_<phone or id>`, the folder and the project name in the Auto-reply tab. */
  folder: string;
  persona: string;
  /** Added ahead of time; the person has not written yet. */
  waiting: boolean;
  /** Telegram: prepared by phone or @username, linked on their first message. */
  pendingBy?: 'phone' | 'username';
  provider?: string;
  sessionProvider?: string;
  activeSessionId?: string;
  sessionId?: string;
  slug?: string;
}

const PERSONA_MAX_CHARS = 4000;
const ENDPOINT = '/api/messengers/contact-space';

/**
 * Reference files and per-contact personas for one messenger's auto-reply.
 * The shared knowledge folder is readable by every contact's turn; a contact's
 * own folder only by that contact's turns. A contact can be added before they
 * write, so their folder and persona are ready for the first message. A contact
 * without its own persona uses the shared one. Paths stay on the server: the
 * panel names a contact by its key and the route derives the folder.
 */
export default function ContactSpaces({ platform, accountId }: { platform: Platform; accountId?: string }) {
  const t = useTranslations('contactBlacklist');
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [newContact, setNewContact] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionsFor, setActionsFor] = useState<string | null>(null);
  const loadRequestRef = useRef(0);

  const load = useCallback(async () => {
    const requestId = ++loadRequestRef.current;
    try {
      const params = new URLSearchParams({ platform });
      if (platform === 'whatsapp') params.set('accountId', accountId || 'legacy-default');
      const response = await fetch(`${ENDPOINT}?${params}`, { cache: 'no-store' });
      if (!response.ok) return;
      const data = await response.json();
      if (requestId === loadRequestRef.current && Array.isArray(data.contacts)) setContacts(data.contacts);
    } catch { /* keep what is shown */ }
  }, [accountId, platform]);

  useEffect(() => {
    void load();
    window.addEventListener('focus', load);
    return () => window.removeEventListener('focus', load);
  }, [load]);

  const call = async (method: 'POST' | 'PATCH' | 'PUT', body: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(ENDPOINT, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ platform, ...(platform === 'whatsapp' ? { accountId: accountId || 'legacy-default' } : {}), ...body }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof data.error === 'string' && data.error ? data.error : t('errorFallback'));
      return data as Record<string, unknown>;
    } catch (err) {
      setError(err instanceof Error ? err.message : t('errorFallback'));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const savePersona = async (key: string, persona: string) => {
    if (await call('PATCH', { key, persona })) {
      setEditing(null);
      await load();
      return true;
    }
    return false;
  };

  const addContact = async () => {
    setNotice(null);
    const result = await call('PUT', { contact: newContact.trim() });
    if (!result) return;
    setNewContact('');
    if (result.resolved === false) setNotice(t('spacesNotResolved'));
    await load();
    // Straight into the new contact's persona: that is usually why it was added.
    if (typeof result.key === 'string') {
      if (platform === 'whatsapp') setActionsFor(result.key);
      else { setEditing(result.key); setDraft(''); }
    }
  };

  const openFolder = (target: string) => void call('POST', { target });

  const viewChats = (contact: Contact) => {
    const provider = contact.sessionProvider || contact.provider;
    if (!contact.sessionId || !contact.slug || !isWhatsAppAgentProvider(provider)) return;
    window.dispatchEvent(new CustomEvent(OPEN_SESSION_EVENT, {
      detail: {
        provider,
        slug: contact.slug,
        sessionId: contact.sessionId,
        title: contact.name,
        pendingKind: 'autoreply',
      },
    }));
    window.dispatchEvent(new Event('cortex:whatsapp-settings-close'));
  };

  const startNewConversation = async (contact: Contact, provider: WhatsAppAgentProvider) => {
    const result = await call('PATCH', {
      action: 'new_conversation',
      key: contact.key,
      provider,
    });
    if (!result) return false;
    setNotice(t('nextStartsWith', { name: contact.name, provider: whatsappAgentProviderLabel(provider) }));
    await load();
    return true;
  };

  const actionContact = platform === 'whatsapp' ? contacts.find((contact) => contact.key === actionsFor) : undefined;

  return (
    <div className={styles.root}>
      <div className={styles.spaceRow}>
        <div className={styles.spaceText}>
          <span className={styles.contactName}>{t('spacesKnowledge')}</span>
          <span className={styles.hint}>{t('spacesKnowledgeHint')}</span>
        </div>
        <button type="button" className={styles.add} disabled={busy} onClick={() => openFolder('knowledge')}>
          <FolderOpen size={13} strokeWidth={2.2} aria-hidden="true" />
          {t('spacesOpenFolder')}
        </button>
      </div>

      <span className={styles.label}>{t('spacesAddLabel')}</span>
      <form
        className={styles.addRow}
        onSubmit={(event) => { event.preventDefault(); if (newContact.trim()) void addContact(); }}
      >
        <input
          className={styles.input}
          value={newContact}
          inputMode={platform === 'whatsapp' ? 'tel' : 'text'}
          placeholder={t(platform === 'whatsapp' ? 'spacesAddPlaceholderWhatsapp' : 'spacesAddPlaceholderTelegram')}
          aria-label={t('spacesAddAria')}
          onChange={(event) => setNewContact(event.target.value)}
        />
        <button type="submit" className={styles.add} disabled={busy || !newContact.trim()}>
          <UserPlus size={13} strokeWidth={2.2} aria-hidden="true" />
          {t('spacesAdd')}
        </button>
      </form>
      <span className={styles.hint}>{t(platform === 'whatsapp' ? 'spacesAddHintWhatsapp' : 'spacesAddHintTelegram')}</span>

      {notice ? <span className={styles.hint} role="status">{notice}</span> : null}
      {contacts.length === 0 ? <span className={styles.empty}>{t('spacesEmpty')}</span> : null}
      {contacts.map((contact) => (
        <div key={contact.key} className={styles.contactRow}>
          <div className={styles.contactHead}>
            <div className={styles.spaceText}>
              <span className={styles.contactName}>{contact.name}</span>
              {isWhatsAppAgentProvider(contact.provider) ? (
                <span className={styles.hint}>{whatsappAgentProviderLabel(contact.provider)}</span>
              ) : null}
              <span className={styles.folderName}>{contact.folder}</span>
              {contact.pendingBy ? (
                <span className={styles.hint}>{t(contact.pendingBy === 'phone' ? 'spacesPendingPhone' : 'spacesPendingUsername')}</span>
              ) : null}
            </div>
            {platform === 'telegram' ? (
              <span className={`${styles.badge}${contact.persona ? ` ${styles.badgeOwn}` : ''}`}>
                {contact.waiting ? t('spacesWaiting') : contact.persona ? t('spacesOwnPersona') : t('spacesSharedPersona')}
              </span>
            ) : null}
            <button
              type="button"
              className={styles.add}
              disabled={busy || !contact.sessionId || !contact.slug}
              title={!contact.sessionId ? t('noChatsYet') : undefined}
              onClick={() => viewChats(contact)}
            >
              <MessagesSquare size={13} strokeWidth={2.2} aria-hidden="true" />
              {t('viewChats')}
            </button>
            {platform === 'whatsapp' ? (
              <button
                type="button"
                className={styles.add}
                disabled={busy}
                aria-label={t('moreActions', { name: contact.name })}
                title={t('moreActions', { name: contact.name })}
                aria-expanded={actionsFor === contact.key}
                onClick={() => setActionsFor(contact.key)}
              >
                <MoreHorizontal size={14} strokeWidth={2.2} aria-hidden="true" />
              </button>
            ) : (
              <>
                <button type="button" className={styles.add} disabled={busy} onClick={() => openFolder(contact.key)}>
                  <FolderOpen size={13} strokeWidth={2.2} aria-hidden="true" />{t('spacesOpenFolder')}
                </button>
                <button type="button" className={styles.add} disabled={busy} aria-expanded={editing === contact.key}
                  onClick={() => { setEditing(editing === contact.key ? null : contact.key); setDraft(contact.persona); }}>
                  {t('spacesPersona')}
                </button>
              </>
            )}
          </div>
          {platform === 'telegram' && editing === contact.key ? (
            <div className={styles.personaBox}>
              <textarea
                className={styles.input}
                rows={4}
                maxLength={PERSONA_MAX_CHARS}
                value={draft}
                placeholder={t('spacesPersonaPlaceholder')}
                aria-label={t('spacesPersonaAria', { name: contact.name })}
                onChange={(event) => setDraft(event.target.value)}
              />
              <div className={styles.addRow}>
                <button type="button" className={styles.add} disabled={busy} onClick={() => void savePersona(contact.key, draft)}>
                  {t('spacesPersonaSave')}
                </button>
                {contact.persona ? (
                  <button type="button" className={styles.add} disabled={busy} onClick={() => void savePersona(contact.key, '')}>
                    {t('spacesPersonaReset')}
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      ))}
      {actionContact ? (
        <ContactActionsDialog contact={actionContact} accountId={accountId || 'legacy-default'} busy={busy} error={error}
          onClose={() => { setActionsFor(null); setError(null); }} onOpenFolder={() => openFolder(actionContact.key)}
          onSavePersona={(persona) => savePersona(actionContact.key, persona)}
          onStartNew={(provider) => startNewConversation(actionContact, provider)} onChanged={load} />
      ) : null}
      {error ? <div className="bot-error" role="alert">{error}</div> : null}
    </div>
  );
}
