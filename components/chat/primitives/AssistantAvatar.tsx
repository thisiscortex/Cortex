import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import type { AssistantBrand } from '../types';
import ClaudeMark from '@/assets/claude-color.svg';
import OpenAiMark from '@/assets/openai.svg';
import { CodexMark, GeminiMark, GrokMark, KimiMark, MetaMark } from '../../BrandMarks';
import { usePerspectiveAvatar } from '@/components/perspectives/PerspectiveAvatarContext';
import { useSessionDebugTrigger } from '@/components/session-debug/SessionDebugContext';
import perspectiveStyles from '@/components/perspectives/perspectives.module.css';

export function AssistantAvatar({ brand, turnStartedAt }: { brand: AssistantBrand; turnStartedAt?: string | number }) {
  const ui = useTranslations('interfaceLabels');
  const perspective = usePerspectiveAvatar();
  const debugTrigger = useSessionDebugTrigger();
  const appearance = perspective && turnStartedAt !== undefined
    ? perspective.appearanceAt(turnStartedAt)
    : perspective;
  const [avatarFailed, setAvatarFailed] = useState(false);
  useEffect(() => setAvatarFailed(false), [appearance?.avatarUrl]);
  const avatarUrl = avatarFailed ? null : appearance?.avatarUrl;
  const content = (
    <>
      {avatarUrl ? (
        <img className={perspectiveStyles.perspectiveAvatarImage} src={avatarUrl} alt="" aria-hidden="true" onError={() => setAvatarFailed(true)} />
      ) : brand === 'callbot' ? (
        <img className="brand-mark-fill" src="/callbot.png" alt="" width={30} height={30} aria-hidden="true" />
      ) : brand === 'openai' ? (
        <OpenAiMark width={17} height={17} aria-hidden="true" />
      ) : brand === 'codex' ? (
        <CodexMark size={30} className="brand-mark-fill" />
      ) : brand === 'meta' ? (
        <MetaMark size={30} />
      ) : brand === 'grok' ? (
        <GrokMark size={30} className="brand-mark-fill" />
      ) : brand === 'kimi' ? (
        <KimiMark size={30} className="brand-mark-fill" />
      ) : brand === 'gemini' ? (
        <GeminiMark size={18} />
      ) : (
        <ClaudeMark width={17} height={17} aria-hidden="true" />
      )}
      {appearance?.active && <span className={perspectiveStyles.activeBadge} aria-hidden="true" />}
    </>
  );
  if (!perspective) return <div className={`avatar brand-${brand}`} onClick={debugTrigger ? () => { debugTrigger.registerClick(); } : undefined}>{content}</div>;
  return (
    <button
      type="button"
      className={`avatar brand-${brand} ${perspectiveStyles.avatarButton}`}
      aria-label={ui('chooseAgentBrain')}
      title={ui('chooseABrain')}
      onClick={(event) => {
        debugTrigger?.registerClick();
        perspective.open(event.currentTarget);
      }}
    >
      {content}
    </button>
  );
}

export default AssistantAvatar;
