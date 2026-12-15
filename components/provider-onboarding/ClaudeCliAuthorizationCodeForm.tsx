'use client';

import { useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { Check, LoaderCircle } from 'lucide-react';

export default function ClaudeCliAuthorizationCodeForm({
  busy,
  onSubmit,
}: {
  busy: boolean;
  onSubmit: (code: string) => Promise<void>;
}) {
  const t = useTranslations('providerOnboarding');
  const [code, setCode] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!busy && code.trim()) void onSubmit(code.trim());
  };

  return (
    <form className="cli-login-code-form" onSubmit={submit}>
      <input
        type="text"
        aria-label={t('claudeCodeAria')}
        placeholder={t('pasteAuthCode')}
        value={code}
        onChange={(event) => setCode(event.target.value)}
        disabled={busy}
        autoComplete="off"
        spellCheck={false}
      />
      <button type="submit" disabled={busy || !code.trim()}>
        {busy ? <LoaderCircle size={14} className="cli-login-spin" /> : <Check size={14} />}
        {t('submitCode')}
      </button>
    </form>
  );
}
