'use client';

// Step 1 sign-in: the user's own GitHub CLI login. Builder runs `gh auth login`
// hidden and shows the one-time code here, so nobody has to find a terminal.

import { useEffect, useRef } from 'react';
import { Check, Copy, Loader2, Rocket } from 'lucide-react';
import styles from './builder.module.css';
import type { BuilderGhSession, BuilderStatus } from './types';

export type GhAction = 'gh-login-start' | 'gh-refresh-scopes' | 'gh-install' | 'gh-login-cancel' | 'gh-use-existing';

interface GhSignInProps {
  status: BuilderStatus;
  /** `connect` is the signed-out step; `scopes` asks a connected login for missing scopes. */
  mode: 'connect' | 'scopes';
  busy: string | null;
  copied: boolean;
  onAction: (label: string, action: GhAction) => Promise<unknown>;
  onOpenUrl: (url: string) => Promise<void>;
  onCopy: (code: string) => Promise<void>;
}

const GH_INSTALL_URL = 'https://cli.github.com';

function DeviceCode({ session, copied, onOpenUrl, onCopy }: {
  session: BuilderGhSession;
  copied: boolean;
  onOpenUrl: (url: string) => Promise<void>;
  onCopy: (code: string) => Promise<void>;
}) {
  return (
    <div className={styles.section}>
      <div className={styles.codeRow}>
        <span className={styles.code}>{session.userCode}</span>
        <button
          type="button"
          className={`${styles.iconButton} ${styles.codeCopy}${copied ? ` ${styles.copied}` : ''}`}
          onClick={() => { void onCopy(session.userCode!); }}
          aria-label={copied ? 'Code copied' : 'Copy the GitHub sign-in code'}
          title={copied ? 'Copied' : 'Copy code'}
        >
          {copied ? <Check size={16} strokeWidth={3} aria-hidden /> : <Copy size={16} aria-hidden />}
        </button>
        <button type="button" className={styles.button} onClick={() => { void onOpenUrl(session.verificationUri!); }}>
          Open github.com/login/device
        </button>
      </div>
      <div className={styles.notice}>
        <Loader2 className={styles.spinner} size={15} aria-hidden />
        <span>Enter this code on GitHub to finish signing in.</span>
      </div>
    </div>
  );
}

export function GhSignIn({ status, mode, busy, copied, onAction, onOpenUrl, onCopy }: GhSignInProps) {
  const { github } = status;
  const session = status.auth.ghSession;
  const openedFor = useRef<string | null>(null);

  // Open GitHub once per session, as soon as gh has printed the URL.
  const sessionId = session?.id ?? null;
  const shouldOpen = session?.kind !== 'install' && session?.state === 'running' && session.verificationUri;
  useEffect(() => {
    if (!sessionId || !shouldOpen || openedFor.current === sessionId) return;
    openedFor.current = sessionId;
    void onOpenUrl(session!.verificationUri!);
  }, [sessionId, shouldOpen, onOpenUrl, session]);

  if (session?.state === 'running') {
    if (session.kind === 'install') {
      return (
        <div className={styles.section}>
          <div className={styles.notice}>
            <Loader2 className={styles.spinner} size={15} aria-hidden />
            <span>Installing the GitHub CLI with Homebrew…</span>
          </div>
          {session.outputTail ? <pre className={styles.ghOutput}>{session.outputTail}</pre> : null}
        </div>
      );
    }
    return (
      <div className={styles.section}>
        {session.userCode && session.verificationUri ? (
          <DeviceCode session={session} copied={copied} onOpenUrl={onOpenUrl} onCopy={onCopy} />
        ) : (
          <div className={styles.notice}>
            <Loader2 className={styles.spinner} size={15} aria-hidden />
            <span>Starting GitHub sign-in…</span>
          </div>
        )}
        {session.outputTail ? <pre className={styles.ghOutput}>{session.outputTail}</pre> : null}
        <div className={styles.row}>
          <button type="button" className={`${styles.button} ${styles.ghost}`} onClick={() => { void onAction('Cancelling', 'gh-login-cancel'); }}>
            Cancel
          </button>
        </div>
      </div>
    );
  }

  const failure = session?.state === 'error' ? session : null;
  const failureNotice = failure ? (
    <div className={styles.error}>
      {failure.error}
      {failure.outputTail ? <pre className={styles.ghOutput}>{failure.outputTail}</pre> : null}
    </div>
  ) : null;

  if (mode === 'scopes') {
    return (
      <div className={styles.section}>
        <div className={styles.notice}>
          <span>
            The GitHub login is missing the <strong>{status.auth.missingScopes.join(', ')}</strong> permission
            {status.auth.missingScopes.length > 1 ? 's' : ''}
            {status.auth.missingScopes.includes('workflow') ? ' (needed to sync release workflows)' : ''}.
          </span>
        </div>
        {failureNotice}
        <div className={styles.row}>
          <button type="button" className={`${styles.button} ${styles.primary}`} disabled={busy !== null} onClick={() => { void onAction('Starting GitHub sign-in', 'gh-refresh-scopes'); }}>
            Grant permissions
          </button>
        </div>
      </div>
    );
  }

  if (!github.installed) {
    return (
      <div className={styles.section}>
        <div className={styles.notice}>
          <span>
            Cortex Builder uses the GitHub CLI (<code>gh</code>) to sign in and work with your repositories.
            It is not installed on this Mac.
          </span>
        </div>
        {failureNotice}
        <div className={styles.row}>
          {github.brewInstalled ? (
            <button type="button" className={`${styles.button} ${styles.primary}`} disabled={busy !== null} onClick={() => { void onAction('Installing the GitHub CLI', 'gh-install'); }}>
              Install GitHub CLI
            </button>
          ) : null}
          <button type="button" className={`${styles.button}${github.brewInstalled ? ` ${styles.ghost}` : ` ${styles.primary}`}`} onClick={() => { void onOpenUrl(GH_INSTALL_URL); }}>
            Get GitHub CLI
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.section}>
      {github.loggedIn ? (
        <div className={styles.notice}>
          <Check size={15} aria-hidden />
          <span>The GitHub CLI is already signed in on this Mac. Builder can use that login.</span>
        </div>
      ) : null}
      {failureNotice}
      <div className={styles.row}>
        {github.loggedIn ? (
          <button type="button" className={`${styles.button} ${styles.primary}`} disabled={busy !== null} onClick={() => { void onAction('Connecting GitHub', 'gh-use-existing'); }}>
            <Rocket size={15} aria-hidden />
            Use the existing GitHub login
          </button>
        ) : null}
        <button
          type="button"
          className={`${styles.button}${github.loggedIn ? ` ${styles.ghost}` : ` ${styles.primary}`}`}
          disabled={busy !== null}
          onClick={() => { void onAction('Starting GitHub sign-in', 'gh-login-start'); }}
        >
          {github.loggedIn ? 'Sign in with another account' : <><Rocket size={15} aria-hidden />Sign in with GitHub</>}
        </button>
      </div>
    </div>
  );
}
