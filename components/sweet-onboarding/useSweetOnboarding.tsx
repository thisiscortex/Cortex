'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import type { LiveVoiceRequest } from '../chat/composer/useLiveVoiceRequest';
import { SweetOnboardingDialog } from './SweetOnboardingDialog';
import {
  fetchSweetSignedIn,
  openSweetWalletDashboard,
  sweetOnboardingBridge,
  type SweetOnboardingChoice,
} from './sweetOnboardingBridge';
import { useSweetSignInWatcher } from './useSweetSignInWatcher';
import { trackAnalyticsEvent } from '@/lib/analytics/client';
import { pickOnboardingProvider, useAgentLogins, type AgentProvider } from './useAgentLogins';

type Mode = 'jarvis' | 'text';
// intro/connect/readyJarvis show the dialog; awaitAi hides it so the chat's
// provider sign-in card is usable; running watches for Sweet sign-in to finish.
type Phase = 'checking' | 'hidden' | 'intro' | 'connect' | 'awaitAi' | 'readyJarvis' | 'running';

export interface SweetOnboardingHost {
  /** False while another first-run dialog (notification permission) is open. */
  ready: boolean;
  /** The provider currently selected in the workspace. */
  activeProvider: string;
  /** An agent draft is open and its provider can send (no sign-in card shown). */
  draftCanSend: boolean;
  activeChatKey: string | null;
  canSendToActiveChat: boolean;
  /** Open the onboarding draft, switching the workspace to `provider` first when given. */
  openDraft: (title: string, provider?: string) => void;
  sendDraft: (text: string) => void;
  sendToActiveChat: (text: string) => void;
}

// Chromium's transient user activation outlives a click by a few seconds;
// within that window Live voice can still start from the original click.
const VOICE_GESTURE_WINDOW_MS = 3_000;

type LiveVoiceRequestInput = LiveVoiceRequest extends infer R ? R extends LiveVoiceRequest ? Omit<R, 'token'> : never : never;

const isTransientKey = (key: string | null) => !!key && (key.startsWith('draft:') || key.startsWith('pending:'));

/** First-run Sweet Wallet onboarding: a once-per-install popup that hands off to Jarvis or a text chat. */
export function useSweetOnboarding(host: SweetOnboardingHost): {
  dialog: ReactNode;
  liveVoiceRequest: LiveVoiceRequest | null;
  /** The provider whose sign-in card should start by itself (chosen in the connect step). */
  autoStartLogin: AgentProvider | null;
} {
  const t = useTranslations('sweetOnboarding');
  const [phase, setPhase] = useState<Phase>('checking');
  const [mode, setMode] = useState<Mode | null>(null);
  const [liveVoiceRequest, setLiveVoiceRequest] = useState<LiveVoiceRequest | null>(null);
  const tokenRef = useRef(0);
  const onboardingKeyRef = useRef<string | null>(null);
  const chosenAtRef = useRef(0);
  const [target, setTarget] = useState<string | null>(null);
  const [autoStartLogin, setAutoStartLogin] = useState<AgentProvider | null>(null);
  // Known before any click (so Jarvis keeps its gesture), and re-polled while
  // waiting for the user to finish signing in.
  const logins = useAgentLogins(phase === 'intro' || phase === 'connect' || phase === 'awaitAi', phase === 'awaitAi');

  useEffect(() => {
    if (phase !== 'checking' || !host.ready) return;
    const bridge = sweetOnboardingBridge();
    if (!bridge?.status) { setPhase('hidden'); return; }
    let cancelled = false;
    void Promise.all([bridge.status(), fetchSweetSignedIn()])
      .then(([status, signedIn]) => { if (!cancelled) setPhase(!status.shown && !signedIn ? 'intro' : 'hidden'); })
      .catch(() => { if (!cancelled) setPhase('hidden'); });
    return () => { cancelled = true; };
  }, [phase, host.ready]);

  const mark = useCallback((choice: SweetOnboardingChoice) => {
    trackAnalyticsEvent('onboarding_choice', { choice });
    void sweetOnboardingBridge()?.mark?.(choice).catch(() => { });
  }, []);

  const requestVoice = useCallback((request: LiveVoiceRequestInput) => {
    tokenRef.current += 1;
    setLiveVoiceRequest({ ...request, token: tokenRef.current } as LiveVoiceRequest);
  }, []);

  const startJarvis = useCallback(() => {
    // The host does step one itself: the speech model reliably delegates only
    // from the user's spoken turns, not from text appended to the call. The
    // popup only runs while Sweet is signed out, so the opening can state it.
    void openSweetWalletDashboard().catch(() => { });
    requestVoice({
      kind: 'start',
      persona: 'jarvis',
      openingInstruction: t('jarvisInstruction'),
      openingText: t('jarvisOpening'),
      localOpeningText: t('textPrompt'),
      surface: 'sweet-onboarding',
    });
    setPhase('running');
  }, [requestVoice, t]);

  const begin = useCallback((provider: string) => {
    setTarget(provider);
    host.openDraft(t('draftTitle'), provider === host.activeProvider ? undefined : provider);
    // Decide on the next render, once the draft (and any provider sign-in
    // card it needs) is on screen.
    setPhase('awaitAi');
  }, [host, t]);

  const choose = useCallback((next: Mode) => {
    mark(next);
    setMode(next);
    onboardingKeyRef.current = null;
    chosenAtRef.current = Date.now();
    // Unknown sign-in state (still loading) falls back to the chat's own gate.
    const provider = logins ? pickOnboardingProvider(next, host.activeProvider, logins) : host.activeProvider;
    if (provider) begin(provider);
    else setPhase('connect');
  }, [begin, host.activeProvider, logins, mark]);

  // The user picked a provider to connect: open its chat and start its sign-in.
  const connect = useCallback((provider: AgentProvider) => {
    setAutoStartLogin(provider);
    begin(provider);
  }, [begin]);

  // Continue as soon as the draft can send — immediately, or after the user
  // signs in to their AI provider in the chat's sign-in card. A Claude/Codex
  // target must also be confirmed signed in, so a stale gate cannot send early.
  useEffect(() => {
    if (phase !== 'awaitAi' || !host.draftCanSend) return;
    if ((target === 'claude' || target === 'codex') && logins && !logins[target]) return;
    if (mode === 'jarvis' && logins && !logins.codex) return;
    setAutoStartLogin(null);
    if (mode === 'text') {
      host.sendDraft(t('textPrompt'));
      setPhase('running');
    } else if (Date.now() - chosenAtRef.current < VOICE_GESTURE_WINDOW_MS) {
      startJarvis();
    } else {
      // The original click is too old to start audio; ask for a fresh one.
      setPhase('readyJarvis');
    }
  }, [phase, mode, target, logins, host, startJarvis, t]);

  // Follow the onboarding chat from its draft key to its adopted session key.
  useEffect(() => {
    if (phase !== 'running' || mode !== 'text') return;
    const key = host.activeChatKey;
    const tracked = onboardingKeyRef.current;
    if (!tracked || (isTransientKey(tracked) && key && !isTransientKey(key))) onboardingKeyRef.current = key;
  }, [phase, mode, host.activeChatKey]);

  useSweetSignInWatcher(phase === 'running', () => {
    // Only this onboarding run watches sign-in; other sign-ins are counted by
    // sweet_sign_in_click, not by a success event.
    trackAnalyticsEvent('sweet_signed_in', { source: 'onboarding', mode: mode ?? 'unknown' });
    setPhase('hidden');
    const text = t('signedInFollowUp');
    if (mode === 'jarvis') {
      requestVoice({ kind: 'append', text: t('jarvisSignedInFollowUp') });
    } else if (host.canSendToActiveChat && host.activeChatKey && host.activeChatKey === onboardingKeyRef.current) {
      host.sendToActiveChat(text);
    }
  });

  // Yield to any other first-run dialog, even one that opens after ours.
  const dialog = host.ready && (phase === 'intro' || phase === 'connect' || phase === 'readyJarvis') ? (
    <SweetOnboardingDialog
      step={phase}
      connectProviders={mode === 'jarvis' ? ['codex'] : ['claude', 'codex']}
      onConnect={connect}
      onJarvis={() => (phase === 'intro' ? choose('jarvis') : startJarvis())}
      onText={() => choose('text')}
      onOpenDirect={() => { mark('dashboard'); setPhase('hidden'); void openSweetWalletDashboard().catch(() => { }); }}
      onSkip={() => { if (phase === 'intro') mark('skip'); setPhase('hidden'); setAutoStartLogin(null); }}
    />
  ) : null;

  return { dialog, liveVoiceRequest, autoStartLogin };
}
