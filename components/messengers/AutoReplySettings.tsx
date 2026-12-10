'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import AdvancedSettings from './AdvancedSettings';
import ContactBlacklist from './ContactBlacklist';
import ContactSpaces from './ContactSpaces';
import ReplyAudience from './ReplyAudience';
import ReplyLimit from './ReplyLimit';
import SettingsSection from './SettingsSection';

/**
 * The auto-reply part of a messenger's settings dialog, in the same order for
 * WhatsApp and Telegram: how the bot talks, who it answers, how often, and the
 * files and per-contact personas it may use. The dialog supplies its persona
 * editor because each messenger saves the shared persona its own way.
 */
export default function AutoReplySettings({
  platform,
  persona,
  accountId,
  collapseAdvanced = false,
  advancedExtra,
}: {
  platform: 'whatsapp' | 'telegram';
  persona: ReactNode;
  accountId?: string;
  /** Hide everything after the persona behind an "Advanced settings" disclosure, closed by default. */
  collapseAdvanced?: boolean;
  /** More advanced sections (account, logs) appended inside the disclosure. */
  advancedExtra?: ReactNode;
}) {
  const t = useTranslations('contactBlacklist');
  const rest = (
    <>
      <SettingsSection flat={collapseAdvanced} title={t('sectionAudience')} description={t(platform === 'whatsapp' ? 'hintWhatsapp' : 'hintTelegram')} divided>
        <ReplyAudience platform={platform} accountId={accountId} />
        <ContactBlacklist platform={platform} accountId={accountId} />
      </SettingsSection>
      <SettingsSection flat={collapseAdvanced} title={t('limitTitle')} description={t('limitHint')}>
        <ReplyLimit platform={platform} accountId={accountId} />
      </SettingsSection>
      <SettingsSection flat={collapseAdvanced} title={t('sectionSpaces')} description={t('spacesHint')}>
        <ContactSpaces platform={platform} accountId={accountId} />
      </SettingsSection>
    </>
  );
  return (
    <>
      <SettingsSection title={t('sectionPersona')} description={t('sectionPersonaHint')} step={2}>
        {persona}
      </SettingsSection>
      {collapseAdvanced ? (
        <AdvancedSettings title={t('advancedTitle')} hint={t('advancedHint')}>
          {rest}
          {advancedExtra}
        </AdvancedSettings>
      ) : rest}
    </>
  );
}
