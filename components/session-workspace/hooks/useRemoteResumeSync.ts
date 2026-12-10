'use client';
import { useEffect, useRef, type MutableRefObject, type Dispatch, type SetStateAction } from 'react';
import { apiClient } from '@/lib/api-client';
import { isProvider } from '../providerInfo';
import { cliProviderForKey } from '../sessionIdentity';
import { codexSessionPageUrl } from '../sessionPageUrls';
import { subscribeSubscriber } from '../subscriberPoller';
import type { ChatState, RemoteResumeObservation } from '../types';
import { sameConversationViewOwner, type ConversationViewOwner, type ConversationViewUpdate } from '../conversationViewOwner';
interface Options {
  activeKeyRef: MutableRefObject<string | null>;
  activeViewOwnerRef: MutableRefObject<ConversationViewOwner>;
  sessionNavRef: MutableRefObject<{ sendUrl: string; fetchUrl: string } | null>;
  sendPreparingRef: MutableRefObject<boolean>;
  sendingRef: MutableRefObject<boolean>;
  remoteResumeObservationRef: MutableRefObject<RemoteResumeObservation | null>;
  setRemoteResumeObservation: Dispatch<SetStateAction<RemoteResumeObservation | null>>;
  setChatForOwner: (owner: ConversationViewOwner, update: ConversationViewUpdate<ChatState>) => void;
  mergeConversationRefresh: (current: ChatState, data: any, baseUrl: string) => ChatState;
}
export function useRemoteResumeSync(options: Options): void {
  const optionsRef = useRef(options); optionsRef.current = options;
  const resumeSeenTsRef = useRef<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    const stop = subscribeSubscriber((d) => {
      const { activeKeyRef, activeViewOwnerRef, sessionNavRef, sendPreparingRef, sendingRef, remoteResumeObservationRef,
        setRemoteResumeObservation, setChatForOwner, mergeConversationRefresh } = optionsRef.current;
          const ev = d.latestResume as
            | { ts: string; event: string; session_id?: string; provider?: string; event_id?: string }
            | null;
          if (!ev?.ts) {
            return;
          }
          // A terminal historical row is only a notification baseline. A
          // currently-latest start row is different: ignoring it on mount
          // leaves Send enabled for an already-running external writer.
          if (resumeSeenTsRef.current === null) {
            resumeSeenTsRef.current = ev.ts;
            if (ev.event !== 'resume_started') {
              return;
            }
          } else if (ev.ts === resumeSeenTsRef.current) {
            return;
          } else {
            resumeSeenTsRef.current = ev.ts;
          }

          // Only react when the event targets the currently-open local session.
          const key = activeKeyRef.current;
          const openSessionId = key ? key.slice(key.lastIndexOf(':') + 1) : null;
          const eventProvider = isProvider(ev.provider) ? ev.provider : null;
          const openProvider = cliProviderForKey(key);
          const targetsOpenSession = key
            && key.includes(':local:')
            && ev.session_id
            && ev.session_id === openSessionId
            && (!eventProvider || eventProvider === openProvider);
          if (ev.event === 'resume_started') {
            if (targetsOpenSession) {
              const observation: RemoteResumeObservation = {
                sessionId: ev.session_id!,
                provider: eventProvider,
                eventId: typeof ev.event_id === 'string' ? ev.event_id : null,
              };
              remoteResumeObservationRef.current = observation;
              setRemoteResumeObservation(observation);
            }
          } else {
            // This settles only the external observation. It must never clear
            // a typed turn's Cortex-owned `responding` state. Clear it even if
            // the user navigated away while the remote process was running.
            const observed = remoteResumeObservationRef.current;
            if (
              observed
              && observed.sessionId === ev.session_id
              && (!eventProvider || !observed.provider || observed.provider === eventProvider)
            ) {
              remoteResumeObservationRef.current = null;
            }
            setRemoteResumeObservation((current) => (
              current
                && current.sessionId === ev.session_id
                && (!eventProvider || !current.provider || current.provider === eventProvider)
                ? null
                : current
            ));
            if (targetsOpenSession) {
              const baseUrl = sessionNavRef.current?.fetchUrl;
              const requestKey = key;
              const requestOwner = activeViewOwnerRef.current;
              if (baseUrl && !sendPreparingRef.current && !sendingRef.current) {
                apiClient.fetch(codexSessionPageUrl(baseUrl) || baseUrl)
                  .then((r) => r.json())
                  .then((data) => {
                    if (
                      cancelled
                      || data.error
                      || activeKeyRef.current !== requestKey
                      || !sameConversationViewOwner(activeViewOwnerRef.current, requestOwner)
                      || sessionNavRef.current?.fetchUrl !== baseUrl
                      || sendPreparingRef.current
                      || sendingRef.current
                    ) return;
                    setChatForOwner(requestOwner, (c) => mergeConversationRefresh(c, data, baseUrl));
                  })
                  .catch(() => { });
              }
            }
          }

    });
    return () => { cancelled = true; stop(); };
  }, []);
}
