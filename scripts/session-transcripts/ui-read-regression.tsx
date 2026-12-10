import { useAppPrograms } from '../../components/app-program/useAppPrograms';
import { useFilePreviewHandlers } from '../../components/file-preview/useFilePreviewHandlers';
import { useAppStore } from '../../lib/stores/app-store';
import React, { useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { subscribeSubscriber, refreshSubscriberNow } from '../../components/session-workspace/subscriberPoller';
import { invalidateUiRead, readUiResource } from '../../components/session-workspace/uiReadCache';
import { useRemoteResumeSync } from '../../components/session-workspace/hooks/useRemoteResumeSync';
import type { ChatState, RemoteResumeObservation } from '../../components/session-workspace/types';
import { sameConversationViewOwner, type ConversationViewOwner, type ConversationViewUpdate } from '../../components/session-workspace/conversationViewOwner';
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
function check(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }

export async function verifyUiReads(assertions: string[]) {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host), original = window.fetch;
  let subscriberReads = 0, resourceReads = 0, transcriptReads = 0, active = false, fail = false;
  let programReads = 0, handlerReads = 0;
  let latestResume: Record<string, string> | null = null;
  let manual: () => Promise<void> = refreshSubscriberNow;
  window.fetch = async input => {
    const url = String(input);
    if (url.includes('/api/subscriber')) {
      subscriberReads++; await wait(40);
      if (fail) throw new Error('fixture offline');
      return Response.json({ enabled: active, providers: { codex: active }, latestResume });
    }
    if (url.includes('/api/appstore/programs')) { programReads++; await wait(40); return Response.json({ programs: [] }); }
    if (url.includes('/api/file-preview/handlers')) { handlerReads++; await wait(40); return Response.json({ handlers: [] }); }
    if (url.includes('/api/session/')) { transcriptReads++; return Response.json({ title: 'refreshed', messages: [] }); }
    resourceReads++; await wait(40); return Response.json({ value: resourceReads });
  };
  function ProgramReader() { useAppPrograms('fixture', 'session'); return null; }
  function Fixture() {
    useFilePreviewHandlers();
    const activeKeyRef = useRef<string | null>('codex:local:fixture:session');
    const activeViewOwnerRef = useRef<ConversationViewOwner>({ key: activeKeyRef.current, epoch: 1 });
    const sessionNavRef = useRef({ sendUrl: '/api/session/fixture/session', fetchUrl: '/api/session/fixture/session?provider=codex' });
    const sendPreparingRef = useRef(false), sendingRef = useRef(false);
    const remoteResumeObservationRef = useRef<RemoteResumeObservation | null>(null);
    const [observation, setRemoteResumeObservation] = useState<RemoteResumeObservation | null>(null);
    const [chat, setChat] = useState({ title: 'initial' } as ChatState);
    const setChatForOwner = (owner: ConversationViewOwner, update: ConversationViewUpdate<ChatState>) => {
      if (!sameConversationViewOwner(activeViewOwnerRef.current, owner)) return;
      setChat((current) => typeof update === 'function' ? update(current) : update);
    };
    useRemoteResumeSync({ activeKeyRef, activeViewOwnerRef, sessionNavRef, sendPreparingRef, sendingRef,
      remoteResumeObservationRef, setRemoteResumeObservation, setChatForOwner,
      mergeConversationRefresh: (current, data) => ({ ...current, title: data.title }) });
    return <div>{observation ? 'busy' : 'idle'}:{chat.title}<ProgramReader /><ProgramReader /></div>;
  }
  const cleanup: (() => void)[] = [];
  try {
    root.render(<Fixture />);
    cleanup.push(subscribeSubscriber(() => {}));
    await wait(180);
    check(programReads === 1 && handlerReads === 1, 'actual program/handler callers duplicated initial reads');
    const handlerIdentity = useAppStore.getState().filePreviewExtensions;
    useAppStore.getState().setInstalledProducts({ fixture: true }); await wait(120);
    check(Number(programReads) === 2 && Number(handlerReads) === 2, 'install writer did not invalidate both resources');
    check(useAppStore.getState().filePreviewExtensions === handlerIdentity, 'unchanged handlers changed subscribed extension identity');
    const programPollStarted = performance.now();
    const baseline = subscriberReads;
    await Promise.all([manual(), manual()]);
    check(subscriberReads === baseline + 1, 'manual subscriber refresh did not share its GET');
    const beforeWriter = subscriberReads;
    const pendingSubscriber = manual();
    await Promise.all([pendingSubscriber, refreshSubscriberNow(true), refreshSubscriberNow(true)]);
    check(subscriberReads === beforeWriter + 2, 'subscriber writer must queue exactly one fresh GET after a pending read');
    latestResume = { ts: 'start', event: 'resume_started', provider: 'codex', session_id: 'session' };
    active = true; await manual(); await wait(50);
    check(host.textContent?.includes('busy'), 'Cortex Reflex start lost external busy ownership');
    latestResume = { ...latestResume, ts: 'done', event: 'resume_done' };
    await manual(); await wait(80);
    check(host.textContent?.includes('idle:refreshed') && transcriptReads === 1, 'terminal Cortex Reflex did not reload exactly once');
    const before = subscriberReads; await wait(3100);
    check(subscriberReads === before + 1, 'enabled subscriber lost three-second cadence');
    fail = true; await manual(); const failed = subscriberReads; await wait(3100);
    check(subscriberReads === failed, 'failure did not retain twenty-second backoff');
    const [a, b] = await Promise.all([readUiResource('/fixture/handlers', Infinity), readUiResource('/fixture/handlers', Infinity)]);
    check(a === b && resourceReads === 1, 'opening resources duplicated their in-flight GET');
    check(await readUiResource('/fixture/handlers', Infinity) === a && resourceReads === 1, 'opening resource cache missed');
    invalidateUiRead('/fixture/handlers'); await readUiResource('/fixture/handlers', Infinity);
    check(Number(resourceReads) === 2, 'explicit writer invalidation retained stale resource');
    const beforeRace = resourceReads;
    const pendingRead = readUiResource('/fixture/race', Infinity);
    invalidateUiRead('/fixture/race');
    await readUiResource('/fixture/race', Infinity); await pendingRead;
    check(resourceReads === beforeRace + 2, 'writer during pending read did not trigger a fresh serialized read');
    while (performance.now() - programPollStarted < 10_200) await wait(20);
    check(Number(programReads) >= 3, 'shared program cache stretched ten-second cadence to twenty seconds');
    assertions.push('shared subscriber manual/active/failure cadence; mounted external busy and terminal reload; opening cache and writer invalidation');
  } finally { cleanup.forEach(fn => fn()); root.unmount(); host.remove(); window.fetch = original; }
}

/** A host that reports no program-capable app gets one read, then no poll or focus read until an install. */
export async function verifyProgramCapabilityGate(assertions: string[]) {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host), original = window.fetch;
  let reads = 0, capable = false;
  window.fetch = async input => {
    if (!String(input).includes('/api/appstore/programs')) return Response.json({});
    reads++; await wait(20);
    return Response.json({ programs: [], programCapable: capable });
  };
  function ProgramReader() { useAppPrograms('gate-fixture', 'session'); return null; }
  try {
    invalidateUiRead('/api/appstore/programs');
    root.render(<ProgramReader />); await wait(120);
    check(reads === 1, 'program gate fixture did not make its one opening read');
    window.dispatchEvent(new Event('focus')); await wait(120);
    check(reads === 1, 'an incapable host must not re-read programs on focus');
    await wait(10_300);
    check(reads === 1, 'an incapable host must not keep polling programs');
    capable = true;
    useAppStore.getState().setInstalledProducts({ 'gate-fixture-app': true }); await wait(120);
    check(Number(reads) === 2, 'an install must resume the program read');
    window.dispatchEvent(new Event('focus')); await wait(120);
    check(Number(reads) === 3, 'a capable host must re-read programs on focus');
    assertions.push('program polling stops while no installed app holds program:status and resumes on install');
  } finally { root.unmount(); host.remove(); window.fetch = original; }
}
