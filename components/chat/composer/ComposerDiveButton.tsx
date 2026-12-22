'use client';

import { useTranslations } from 'next-intl';
import { Rocket } from 'lucide-react';
import type { DiveBlockReason } from '@/lib/voice/dive-plan-gate';

// Dedicated Skydive-style entry: one tap enables computer control for the
// voice call being started (the realtime flag is captured at call creation,
// so flipping the session setting alone would only apply to the next call).
// The button stays disabled with a reason until the plan AND both macOS
// grants (Screen Recording, Accessibility) check out — starting a voice
// computer turn without them would go blind or frozen with no recovery.
export function ComposerDiveButton({ disabled, computerOn, blockedReason = null, busy = false, onClick }: {
  disabled: boolean;
  computerOn: boolean;
  blockedReason?: DiveBlockReason | null;
  busy?: boolean;
  onClick: () => void;
}) {
  const t = useTranslations('chat');
  // A missing grant or driver keeps the button pressable: the click opens
  // the Settings pane or kicks off the driver install. Only a missing plan
  // (or a busy composer) truly disables it.
  const blocked = disabled || busy || blockedReason === 'plan';
  const hint = blockedReason === 'plan' ? t('diveRequiresPro')
    : blockedReason === 'permissions' ? t('diveGrantPermission')
    : blockedReason === 'driver' ? t('diveNeedsDriver')
    : t('diveTitle');
  return <button type="button" className="composer-live-voice-btn dive"
    disabled={blocked} aria-pressed={computerOn} aria-busy={busy}
    aria-label={hint} title={hint}
    onClick={onClick}>
    <span className="composer-live-voice-icon dive" aria-hidden="true">
      {busy ? <span className="voice-spinner" /> : <Rocket size={16} />}
    </span>
    <span className="composer-live-voice-label">{t('dive')}</span>
  </button>;
}
