'use client';

import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';

const RESTART_COOLDOWN_SECONDS = 6;

// Restarts a CLI sign-in from scratch. The cooldown throttles rapid presses so
// they can't trip provider rate limits (e.g. OpenAI's device endpoint, HTTP 429).
export default function CliLoginRestartButton({
  busy,
  label,
  onRestart,
}: {
  busy: boolean;
  label: string;
  onRestart: () => Promise<void>;
}) {
  const [cooldownLeft, setCooldownLeft] = useState(0);

  useEffect(() => {
    if (cooldownLeft <= 0) return;
    const id = window.setTimeout(() => setCooldownLeft((n) => Math.max(0, n - 1)), 1000);
    return () => window.clearTimeout(id);
  }, [cooldownLeft]);

  return (
    <button
      type="button"
      className="cli-login-regen"
      onClick={() => {
        setCooldownLeft(RESTART_COOLDOWN_SECONDS);
        void onRestart();
      }}
      disabled={busy || cooldownLeft > 0}
      title={cooldownLeft > 0 ? `Wait ${cooldownLeft}s before trying again` : label}
      aria-label={cooldownLeft > 0 ? `${label} (available in ${cooldownLeft} seconds)` : label}
    >
      {cooldownLeft > 0 ? (
        <span className="cli-login-regen-count">{cooldownLeft}</span>
      ) : (
        <RefreshCw size={14} className={busy ? 'cli-login-spin' : undefined} />
      )}
    </button>
  );
}
