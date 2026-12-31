import { fireReflexEvent } from '@/lib/reflex-workspace/events';
import { createLocalConciergeCoordinator, type LocalConciergeCoordinator } from './coordinator';
import {
  createDevelopmentBusinessRealtimeAdapter,
  createProductionBusinessRealtimeAdapter,
} from './business-realtime-adapter';
import { createLocalConciergeStore, type LocalConciergeStore } from './store';
import { LocalConciergeInboundCallManager } from './inbound/manager';
import { identifyInboundCaller } from './inbound/caller';
import { createInboundCallMediaOwner } from './inbound/media-owner';
import { localConciergeFeatureFlags } from './feature-flags';
import { localConciergeNativeBridge } from './native-bridge';

const RUNTIME_KEY = '__cortexLocalConciergeRuntime';

interface LocalConciergeRuntime {
  store: LocalConciergeStore;
  coordinator: LocalConciergeCoordinator;
  businessRealtimeAvailable: boolean;
  inbound: LocalConciergeInboundCallManager;
}

/**
 * Process-local host runtime. Campaign durability lives in the owner-only
 * store, while this singleton preserves the event wakeup/candidate memory for
 * a single Next process. A restart intentionally loses protected dial data and
 * forces recovery; it never resumes a physical operation.
 */
export function localConciergeRuntime(): LocalConciergeRuntime {
  const root = globalThis as typeof globalThis & {
    [RUNTIME_KEY]?: LocalConciergeRuntime;
  };
  if (!root[RUNTIME_KEY]) {
    const store = createLocalConciergeStore();
    const businessRealtimeAdapter = createDevelopmentBusinessRealtimeAdapter()
      || createProductionBusinessRealtimeAdapter();
    const coordinator = createLocalConciergeCoordinator({
      store,
      businessRealtimeAdapter: businessRealtimeAdapter || undefined,
    });
    // A new Next runtime has no protected direct target, active media lease, or
    // renderer owner from the prior process. Reconcile durable nonterminal
    // campaigns before any route can expose them so an old call cannot appear
    // live or be rediscovered after a restart.
    coordinator.recover();
    const inboundMedia = businessRealtimeAdapter
      ? createInboundCallMediaOwner({
        adapter: businessRealtimeAdapter,
        bridge: localConciergeNativeBridge,
      })
      : null;
    const inbound = new LocalConciergeInboundCallManager({
      enabled: () => localConciergeFeatureFlags().inboundCallAssistant,
      canAttachVoice: () => inboundMedia !== null,
      identifyCaller: process.platform === 'darwin' ? identifyAndReportCaller : undefined,
      onConnected: inboundMedia ? (session) => inboundMedia.attach(session) : undefined,
      onCompleted: inboundMedia ? (session) => inboundMedia.complete(session) : undefined,
    });
    root[RUNTIME_KEY] = Object.freeze({
      store,
      businessRealtimeAvailable: businessRealtimeAdapter !== null,
      coordinator,
      inbound,
    });
  }
  return root[RUNTIME_KEY]!;
}

/** Reflexes connected to incoming calls hear about this one; the call never waits for them. */
async function identifyAndReportCaller() {
  const caller = await identifyInboundCaller().catch(() => null);
  const origin = process.env.CORTEX_APP_URL?.replace(/\/$/, '') || `http://127.0.0.1:${process.env.PORT || '3000'}`;
  void fireReflexEvent({ event: 'phone-call', from: caller?.numbers[0], name: caller?.name }, origin)
    .catch((error) => console.warn('[reflex-event] phone call', error instanceof Error ? error.message : String(error)));
  return caller;
}
