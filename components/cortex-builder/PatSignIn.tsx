'use client';

// Step 1, primary sign-in: a GitHub personal access token. Cortex opens GitHub
// in its built-in browser, the user signs in and presses "Generate token", and
// Cortex copies and saves the token. Pasting one by hand stays available.

import { useState } from 'react';
import { KeyRound, Loader2 } from 'lucide-react';
import styles from './builder.module.css';

interface PatSignInProps {
  busy: string | null;
  /** Starts the built-in browser flow (closes this overlay while it runs). */
  onStartBrowserFlow: () => Promise<unknown>;
  onConnectToken: (token: string) => Promise<unknown>;
  /** Shown when an existing token no longer has the permissions Builder needs. */
  missingScopes?: string[];
}

export function PatSignIn({ busy, onStartBrowserFlow, onConnectToken, missingScopes = [] }: PatSignInProps) {
  const [token, setToken] = useState('');
  const trimmed = token.trim();

  return (
    <div className={styles.section}>
      <div className={styles.notice}>
        <span>
          {missingScopes.length > 0
            ? <>Your token is missing the <strong>{missingScopes.join(', ')}</strong> permission{missingScopes.length > 1 ? 's' : ''}. Create a new one:</>
            : 'Cortex Builder uses a GitHub personal access token (classic, with the repo and workflow permissions, plus user to show your GitHub Actions minutes). Cortex opens GitHub in its built-in browser: sign in, and Cortex creates the token (30-day expiration), copies it and saves it for you.'}
        </span>
      </div>
      <div className={styles.row}>
        <button
          type="button"
          className={`${styles.button} ${styles.primary}`}
          disabled={busy !== null}
          onClick={() => { void onStartBrowserFlow(); }}
        >
          {busy === 'Opening GitHub' ? <Loader2 className={styles.spinner} size={15} aria-hidden /> : <KeyRound size={15} aria-hidden />}
          Create token on GitHub
        </button>
      </div>
      <details>
        <summary className={styles.fallbackSummary}>Paste a token instead</summary>
        <div className={styles.row}>
          <input
            className={styles.input}
            type="password"
            autoComplete="off"
            placeholder="ghp_… or github_pat_…"
            value={token}
            onChange={(event) => setToken(event.target.value)}
          />
          <button
            type="button"
            className={styles.button}
            disabled={trimmed.length < 20 || busy !== null}
            onClick={() => { void Promise.resolve(onConnectToken(trimmed)).then(() => setToken('')); }}
          >
            Use token
          </button>
        </div>
      </details>
    </div>
  );
}
