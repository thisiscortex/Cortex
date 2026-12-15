'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { CircleAlert, FileText, Search, Square, WandSparkles } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { ChatMessage } from '@/lib/types';
import { isLikelyLocalFixableError, normalizeFixableProvider, type FixableProvider } from '@/lib/fixable-error';
import { useFilePreviewChips } from './file-preview/useFilePreviewChips';
import { useSessionDebugTrigger } from './session-debug/SessionDebugContext';
import { formatText } from './format';
import { captureDiagnosticIncident } from '@/lib/self-debug/client';
import { readErrorFixStream } from '@/lib/self-debug/stream';
import type { FeatureIncident } from '@/lib/self-debug/features';

export interface FixableErrorContext {
  message: string;
  code?: string;
  stack?: string;
  operation?: string;
  source?: string;
  provider?: string;
  cwd?: string;
  url?: string;
  slug?: string;
  sessionId?: string;
  recentMessages?: Pick<ChatMessage, 'role' | 'text' | 'timestamp'>[];
  [key: string]: unknown;
}

interface FixableErrorBlockProps {
  diagnosticIncident?: FeatureIncident | null;
  diagnosticOnly?: boolean;
  recoveryContent?: React.ReactNode;
  message: string;
  provider?: FixableProvider | string | null;
  context?: Partial<FixableErrorContext> | null;
  title?: string;
  compact?: boolean;
  className?: string;
  onRetry?: () => void;
  onSelfFix?: (signal: AbortSignal) => Promise<string | void>;
  // Optional "open the log" affordance rendered directly under the error
  // message, for failures whose real detail lives in a log file rather than in
  // the one-line message (e.g. "Installer exited with code 1").
  logLabel?: string;
  onOpenLog?: () => void;
}

type FixState = 'idle' | 'running' | 'done' | 'failed' | 'stopped';

export default function FixableErrorBlock({
  message,
  provider,
  context,
  title = 'Something went wrong',
  compact,
  className,
  onRetry,
  onSelfFix,
  logLabel,
  onOpenLog,
  diagnosticIncident,
  diagnosticOnly = false,
  recoveryContent,
}: FixableErrorBlockProps) {
  const ui = useTranslations('interfaceLabels');
  useFilePreviewChips();
  const debugTrigger = useSessionDebugTrigger();
  const t = useTranslations('errorRecovery');
  const locale = useLocale();
  const [state, setState] = useState<FixState>('idle');
  const [output, setOutput] = useState('');
  const [fixError, setFixError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const turnIdRef = useRef<string | null>(null);
  const deterministicFixRef = useRef(false);
  const stopRequestedRef = useRef(false);
  const attemptRef = useRef(0);
  const [intent, setIntent] = useState<'diagnose' | 'repair'>('repair');
  const resolvedProvider = normalizeFixableProvider(provider || context?.provider);

  const payload = useMemo<FixableErrorContext>(() => ({
    ...(context || {}),
    message,
    provider: resolvedProvider,
  }), [context, message, resolvedProvider]);
  const canFix = !diagnosticOnly && isLikelyLocalFixableError(payload);
  const contextUrl = context?.url;
  const contextProvider = context?.provider || provider || undefined;
  const contextOperation = context?.operation;
  const sessionIncident = useMemo(() => captureDiagnosticIncident({ url: contextUrl,
    provider: contextProvider || undefined, operation: contextOperation }),
  [message, contextUrl, contextProvider, contextOperation]);
  const incident = diagnosticIncident || sessionIncident;

  useEffect(() => {
    attemptRef.current += 1;
    setState('idle'); setOutput(''); setFixError(null);
    return () => { attemptRef.current += 1; abortRef.current?.abort(); abortRef.current = null; turnIdRef.current = null; };
  }, [incident, message]);

  const runFix = async (nextIntent: 'diagnose' | 'repair' = 'repair') => {
    if ((nextIntent === 'diagnose' ? !incident : !canFix) || abortRef.current) return;
    const controller = new AbortController();
    const attempt = ++attemptRef.current;
    abortRef.current = controller;
    deterministicFixRef.current = false;
    stopRequestedRef.current = false;
    setIntent(nextIntent);
    turnIdRef.current = null;
    setState('running');
    setOutput('');
    setFixError(null);

    try {
      const res = await fetch('/api/error-fix', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-cortex-meta-model-api': '1',
        },
        body: JSON.stringify({
          ...(nextIntent === 'diagnose' ? { intent: 'diagnose', language: locale,
            diagnosticMessage: message, diagnostics: incident } : {}),
          ...(resolvedProvider ? { provider: resolvedProvider } : {}),
          cwd: payload.cwd,
          slug: payload.slug,
          sessionId: payload.sessionId,
          // An older server must reject this marker, never interpret diagnosis
          // as its legacy Full-permission local repair during a mixed reload.
          errorContext: nextIntent === 'diagnose' ? { message: 'Cortex session diagnosis requested.' } : payload,
          ...(nextIntent === 'repair' ? { recentMessages: payload.recentMessages } : {}),
        }),
        signal: controller.signal,
      });
      await readNdjson(res, (msg) => {
        if (attemptRef.current !== attempt || controller.signal.aborted) return;
        if (msg.type === 'turn' && typeof msg.turnId === 'string') {
          turnIdRef.current = msg.turnId;
          // Stop may precede the first response chunk. Keep the handshake until
          // its server-owned handle arrives, then interrupt rather than orphan it.
          if (stopRequestedRef.current) {
            void fetch('/api/error-fix/interrupt', { method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ turnId: msg.turnId }) }).catch(() => {});
            controller.abort();
          }
        } else if (stopRequestedRef.current) {
          return;
        } else if (msg.type === 'delta' && typeof msg.text === 'string') {
          setOutput((prev) => prev + msg.text);
        } else if (msg.type === 'thinking' && typeof msg.text === 'string') {
          setOutput((prev) => prev + (prev ? '\n\n' : '') + `Thinking:\n${msg.text}`);
        } else if (msg.type === 'tool') {
          const name = typeof msg.name === 'string' ? msg.name : 'tool';
          setOutput((prev) => prev + (prev ? '\n\n' : '') + `Running ${name}...`);
        } else if (msg.type === 'done') {
          if (typeof msg.reply === 'string') {
            setOutput((prev) => prev || msg.reply);
          }
        } else if (msg.type === 'stopped') {
          setState('stopped');
        } else if (msg.type === 'auth_required') {
          throw new Error(msg.error || 'CLI login required before Fix with LLM can run.');
        } else if (msg.type === 'error') {
          throw new Error(msg.error || 'Fix attempt failed');
        }
      });
      if (attemptRef.current === attempt && !controller.signal.aborted) setState((current) => current === 'stopped' ? current : 'done');
    } catch (e: any) {
      if (attemptRef.current !== attempt) return;
      if (e?.name === 'AbortError' || stopRequestedRef.current) {
        setState('stopped');
      } else {
        setState('failed');
        setFixError(e?.message || 'Fix attempt failed');
      }
    } finally {
      if (attemptRef.current === attempt) { abortRef.current = null; turnIdRef.current = null; }
    }
  };

  const stopFix = () => {
    stopRequestedRef.current = true;
    if (deterministicFixRef.current) {
      attemptRef.current += 1; abortRef.current?.abort(); abortRef.current = null; deterministicFixRef.current = false;
      setState('stopped'); return;
    }
    const turnId = turnIdRef.current;
    if (turnId) {
      fetch('/api/error-fix/interrupt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ turnId }),
      }).catch(() => {});
    }
    if (turnId) abortRef.current?.abort();
    setState('stopped');
  };

  const runDeterministicFix = async () => {
    if (!onSelfFix || abortRef.current) return;
    const controller = new AbortController(); const attempt = ++attemptRef.current;
    abortRef.current = controller; deterministicFixRef.current = true;
    setIntent('repair'); setState('running'); setOutput(''); setFixError(null);
    try {
      const result = await onSelfFix(controller.signal);
      if (attemptRef.current === attempt && !controller.signal.aborted) {
        if (result) setOutput(result);
        setState('done');
      }
    } catch (error) {
      if (attemptRef.current === attempt && !controller.signal.aborted) {
        setState('failed'); setFixError(error instanceof Error ? error.message : 'Self-fix failed.');
      }
    } finally { if (attemptRef.current === attempt) { abortRef.current = null; deterministicFixRef.current = false; } }
  };

  return (
    <div className={`fixable-error${compact ? ' compact' : ''}${className ? ` ${className}` : ''}`} role="alert">
      <div className="fixable-error-head">
        <span
          className="fixable-error-icon"
          aria-hidden="true"
          // A failed turn leaves no assistant avatar, so five clicks here open the session debug view too.
          onClick={debugTrigger ? () => { debugTrigger.registerClick(); } : undefined}
        >
          <CircleAlert size={16} strokeWidth={2.3} />
        </span>
        <div className="fixable-error-copy">
          <div className="fixable-error-title">{title}</div>
          <div className="fixable-error-message">{message}</div>
          {onOpenLog && (
            <button type="button" className="fixable-error-log-link" onClick={onOpenLog}>
              <FileText size={12} strokeWidth={2.2} aria-hidden="true" />
              {logLabel || ui('openLog')}
            </button>
          )}
          {payload.operation && <div className="fixable-error-meta">{String(payload.operation)}</div>}
        </div>
      </div>
      {(canFix || incident || onRetry || onSelfFix) && (
        <div className="fixable-error-actions">
          {state === 'running' ? (
            <button type="button" className="fixable-error-secondary" onClick={stopFix}>
              <Square size={13} strokeWidth={2.4} aria-hidden="true" />
              {ui('stop')}
            </button>
          ) : <>
          {incident && (
            <button type="button" className="fixable-error-secondary" onClick={() => void runFix('diagnose')}>
              <Search size={14} strokeWidth={2.2} aria-hidden="true" />
              {t('diagnose')}
            </button>
          )}
          {onSelfFix && <button type="button" className="fixable-error-primary" onClick={() => void runDeterministicFix()}>
              <WandSparkles size={14} strokeWidth={2.2} aria-hidden="true" />
              {t('selfFix')}
            </button>}
          {canFix && !onSelfFix && <button type="button" className="fixable-error-primary" onClick={() => void runFix('repair')}>
              <WandSparkles size={14} strokeWidth={2.2} aria-hidden="true" />
              {ui('fixWithLLM')}
            </button>}
          </>}
          {onRetry && state !== 'running' && (
            <button type="button" className="fixable-error-secondary" onClick={onRetry}>
              {ui('retry')}
            </button>
          )}
        </div>
      )}
      {incident && <div className="fixable-error-meta">{incident.version === 1 ? t('contextAttached', { count: incident.requests.length }) : t('featureContextAttached')}</div>}
      {recoveryContent}
      {(state !== 'idle' || output || fixError) && (
        <div className={`fixable-error-attempt ${state}`}>
          <div className="fixable-error-attempt-label" role="status">
            {intent === 'diagnose' ? t(`diagnosis_${state}`) : t(`repair_${state}`)}
          </div>
          {output && <div className="fixable-error-output">{formatText(output)}</div>}
          {fixError && <div className="fixable-error-failure">{fixError}</div>}
        </div>
      )}
    </div>
  );
}

async function readNdjson(res: Response, onMessage: (msg: any) => void): Promise<void> {
  return readErrorFixStream(res, onMessage);
}
