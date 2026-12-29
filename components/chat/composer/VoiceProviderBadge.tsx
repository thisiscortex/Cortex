'use client';

import { useTranslations } from 'next-intl';
import ClaudeMark from '@/assets/claude-color.svg';
import { CodexMark } from '@/components/BrandMarks';
import { VOICE_PROVIDER_LABELS, type VoiceCallProvider } from '@/lib/voice/claude-native/provider';
import styles from './voice-provider-badge.module.css';

/** Who is speaking on this call; the default is chosen in Settings. */
export function VoiceProviderBadge({ active, codexSignedOut }: {
  active: VoiceCallProvider | null;
  codexSignedOut: boolean;
}) {
  const t = useTranslations('voiceProvider');
  if (!active) return null;
  const label = t('using', { value: VOICE_PROVIDER_LABELS[active] });
  return <>
    <span className={styles.badge} role="img" aria-label={label} title={label}
      data-testid="voice-provider-badge" data-provider={active}>
      {active === 'claude'
        ? <ClaudeMark width={16} height={16} aria-hidden="true" />
        : <CodexMark size={18} />}
    </span>
    {codexSignedOut && active === 'claude'
      && <p className={styles.hint} data-testid="voice-codex-hint">{t('codexHint')}</p>}
  </>;
}
