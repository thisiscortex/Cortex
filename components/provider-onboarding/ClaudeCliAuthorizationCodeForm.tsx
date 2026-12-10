'use client';

import { useState, type FormEvent } from 'react';
import { Check, LoaderCircle } from 'lucide-react';

export default function ClaudeCliAuthorizationCodeForm({
  busy,
  onSubmit,
}: {
  busy: boolean;
  onSubmit: (code: string) => Promise<void>;
}) {
  const [code, setCode] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!busy && code.trim()) void onSubmit(code.trim());
  };

  return (
    <form className="cli-login-code-form" onSubmit={submit}>
      <input
        type="text"
        aria-label="Claude authorization code"
        placeholder="Paste authorization code"
        value={code}
        onChange={(event) => setCode(event.target.value)}
        disabled={busy}
        autoComplete="off"
        spellCheck={false}
      />
      <button type="submit" disabled={busy || !code.trim()}>
        {busy ? <LoaderCircle size={14} className="cli-login-spin" /> : <Check size={14} />}
        Submit code
      </button>
    </form>
  );
}
