import { useCallback, useEffect, useRef, useState } from 'react';
import { isWhatsAppAgentProvider, type WhatsAppAgentProvider } from '@/lib/messengers/providers';
import { PROVIDER_SIGNED_OUT_EVENT } from '@/components/provider-signout/events';

type ProviderStatus = WhatsAppAgentProvider[] | 'checking' | 'unavailable';

export function useAccountantProviders(enabled: boolean) {
  const [status, setStatus] = useState<ProviderStatus>('checking');
  const pending = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setStatus('checking');
    try {
      const response = await fetch('/api/bot/auto-reply-default', {
        cache: 'no-store', signal: controller.signal,
      });
      if (!response.ok) throw new Error('Provider status unavailable');
      const { active } = await response.json();
      if (!Array.isArray(active)) throw new Error('Invalid provider status');
      if (controller.signal.aborted) return [];
      const providers = active.filter(isWhatsAppAgentProvider);
      setStatus(providers);
      return providers;
    } catch {
      if (!controller.signal.aborted) setStatus('unavailable');
      return [];
    }
  }, []);

  useEffect(() => {
    if (!enabled) {
      setStatus('checking');
      return;
    }
    const check = () => { void refresh(); };
    check();
    window.addEventListener('focus', check);
    window.addEventListener(PROVIDER_SIGNED_OUT_EVENT, check);
    return () => {
      pending.current?.abort();
      window.removeEventListener('focus', check);
      window.removeEventListener(PROVIDER_SIGNED_OUT_EVENT, check);
    };
  }, [enabled, refresh]);

  return { status, active: Array.isArray(status) ? status : [], refresh };
}
