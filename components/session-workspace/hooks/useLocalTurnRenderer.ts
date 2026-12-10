'use client';

import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { flushSync } from 'react-dom';
import type { ChatMessage, MessageChangeSummary } from '@/lib/types';
import type { McpUiRef } from '@/lib/mcp-ui';
import type { ComputerUsePresentation } from '@/lib/computer-use-presentation';
import { createReveal } from '@/lib/chat-reveal';
import { clearLiveTurnTail, publishLiveTurnTail } from '@/lib/live-turn-tail';
import { normalizeTurnModel } from '@/lib/turn-model';
import { usageLimitLiveStatus } from '../../chat/useUsageLimitRuntimeWait';
import type { GoalLiveStatus } from '../../chat/types';
import type { ChatState, LocalTurnRenderer } from '../types';
import type { GoalUiState } from '../goalUiState';

interface LocalTurnRendererOptions {
  activeKeyRef: MutableRefObject<string | null>;
  appendedSteerRowsRef: MutableRefObject<Set<string>>;
  setChat: Dispatch<SetStateAction<ChatState>>;
  setStreamingReply: Dispatch<SetStateAction<boolean>>;
  setGoalByKey: Dispatch<SetStateAction<Record<string, GoalUiState | null>>>;
  setGoalLiveStatus: Dispatch<SetStateAction<GoalLiveStatus | null>>;
}

export function useLocalTurnRenderer({
  activeKeyRef, appendedSteerRowsRef, setChat, setStreamingReply, setGoalByKey, setGoalLiveStatus,
}: LocalTurnRendererOptions) {
  // Turns a local-CLI turn's NDJSON stream (delta / message / tool / thinking /
  // goal events) into transcript rows as they arrive — the smooth typewriter +
  // interleaved tool/reasoning cards. Shared by the existing-session send and
  // the new-session/draft send so a brand-new session started with /goal streams
  // the same way (previously the draft path dropped these events, so a whole
  // multi-turn goal run only appeared once it finished). Approval / error /
  // auth_required / done stay with each caller since they differ per path.
  // `startKey` scopes every write so a mid-stream session switch can't bleed into
  // another chat. `snapshot()` returns the assistant rows built so far, so the
  // draft path can hand them to openChat without the transcript flashing empty.
  const createLocalTurnRenderer = useCallback((
    startKey: string | null,
    nonVoiceAssistant = false,
    ownsView: () => boolean = () => activeKeyRef.current === startKey,
  ): LocalTurnRenderer => {
    const built: ChatMessage[] = [];
    let reveal = null as ReturnType<typeof createReveal> | null;
    let pendingTextBubble = true; // the next text delta opens a fresh bubble
    let assistantIsNonVoice = nonVoiceAssistant;
    let committed = false;
    let thinkingBlockId: string | undefined;

    const publish = () => {
      if (!ownsView() || committed) return;
      publishLiveTurnTail(startKey, built);
    };
    const commit = (atomic: boolean) => {
      if (committed) return;
      committed = true;
      if (!ownsView()) return;
      const handOff = () => {
        clearLiveTurnTail(startKey);
        if (!built.length) return;
        setChat((current) => ownsView()
          ? {
              ...current,
              messages: [...(current.messages ?? []), ...built],
            }
          : current);
      };
      // The tail store notifies at sync priority while this setChat (from a
      // stream callback) is a default-priority update, so on their own they
      // commit a frame apart. In that frame the reply is gone, the transcript
      // shrinks, the browser clamps scrollTop onto the previous answer and the
      // reader stops following the tail. flushSync lands both in one commit;
      // it is not allowed from the effect cleanups that call cancel().
      if (atomic) flushSync(handOff);
      else handOff();
    };

    const appendMessage = (msg: ChatMessage) => {
      if (!ownsView() || committed) return;
      const ownedMessage = msg.role === 'assistant' && assistantIsNonVoice
        ? { ...msg, voice: false }
        : msg;
      built.push(ownedMessage);
      publish();
    };
    // Overwrites the text of the last row — the current streaming text bubble.
    // Skips tool rows so a late reveal tick can't bleed text into a tool bubble.
    const setLastText = (full: string) => {
      if (!ownsView() || committed) return;
      const last = built.length - 1;
      if (last >= 0 && built[last].role === 'assistant' && !built[last].toolUses?.length && !built[last].subagentEvent) {
        built[last] = { ...built[last], text: full };
      }
      publish();
    };
    // Patch a tool row in place with the bounded presentation its call returned.
    const attachToolResult = (
      toolUseId: string,
      result: { ui?: McpUiRef; computerUse?: ComputerUsePresentation },
    ) => {
      if (!toolUseId || (!result.ui && !result.computerUse) || !ownsView() || committed) return;
      const patch = (msg: ChatMessage): ChatMessage => (
        msg.toolUses?.some((tool) => tool.id === toolUseId)
          ? { ...msg, toolUses: msg.toolUses.map((tool) => (tool.id === toolUseId ? { ...tool, ...result } : tool)) }
          : msg
      );
      for (let index = built.length - 1; index >= 0; index -= 1) {
        if (built[index].toolUses?.some((tool) => tool.id === toolUseId)) {
          built[index] = patch(built[index]);
          break;
        }
      }
      publish();
    };
    const setLastAssistantModel = (value: unknown) => {
      const model = normalizeTurnModel(value);
      if (!model || !ownsView() || committed) return;
      for (let index = built.length - 1; index >= 0; index -= 1) {
        if (built[index].role === 'user') break;
        built[index] = { ...built[index], model };
        break;
      }
      publish();
    };
    const attachChangeSummary = (changeSummary: MessageChangeSummary) => {
      if (!changeSummary?.baselineId || !ownsView() || committed) return;
      for (let index = built.length - 1; index >= 0; index -= 1) {
        if (built[index].role !== 'assistant' || built[index].toolUses?.length) continue;
        built[index] = { ...built[index], changeSummary };
        publish();
        return;
      }
      appendMessage({
        role: 'assistant',
        text: '',
        timestamp: new Date().toISOString(),
        changeSummary,
      });
    };
    const createTurnReveal = () => createReveal(setLastText, {
      shouldAnimate: () => (
        typeof document === 'undefined'
        || (document.visibilityState === 'visible'
          && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
      ),
    });
    const ensureTextBubble = () => {
      if (!pendingTextBubble) return;
      reveal?.cancel(); // flush the previous bubble fully before starting a new one
      appendMessage({ role: 'assistant', text: '', timestamp: new Date().toISOString() });
      reveal = createTurnReveal();
      pendingTextBubble = false;
    };

    return {
      handle(msg: any) {
        if (committed || !ownsView()) return;
        if (msg.type === 'message' || msg.type === 'delta' || msg.type === 'tool') thinkingBlockId = undefined;
        // Any real turn activity (new text, a tool call, etc.) supersedes
        // whatever the goal loop's status bubble was last showing.
        if (msg.type !== 'goal' && msg.type !== 'usage_limit' && ownsView()) setGoalLiveStatus(null);
        if (msg.type === 'delta' && msg.text) {
          setStreamingReply(true); // swap the dots bubble for the growing text
          ensureTextBubble();
          reveal!.push(msg.text);
        } else if (msg.type === 'message') {
          // A new agent message begins → the next text starts its own bubble.
          pendingTextBubble = true;
        } else if (msg.type === 'tool') {
          setStreamingReply(true);
          reveal?.cancel(); // finalize the current text bubble before the tool row
          reveal = null;
          pendingTextBubble = true;
          appendMessage({
            role: 'assistant',
            text: '',
            toolUses: [{
              name: String(msg.name || 'tool'),
              input: msg.input,
              id: msg.id ? String(msg.id) : undefined,
              computerUse: msg.computerUse as ComputerUsePresentation | undefined,
            }],
            timestamp: new Date().toISOString(),
          });
        } else if (msg.type === 'tool_result') {
          // A tool finished and returned bounded presentation metadata. It
          // attaches to the tool row that call created, which is not
          // necessarily the last row — later text/tool calls may exist.
          attachToolResult(String(msg.toolUseId || ''), {
            ui: msg.ui as McpUiRef | undefined,
            computerUse: msg.computerUse as ComputerUsePresentation | undefined,
          });
        } else if (msg.type === 'subagent' && msg.agent) {
          reveal?.cancel();
          reveal = null;
          pendingTextBubble = true;
          const kind = msg.agent.status === 'completed' ? 'completed' : msg.agent.status === 'failed' ? 'failed' : 'spawned';
          appendMessage({ role: 'assistant', text: '', phase: 'subagent_event', timestamp: new Date().toISOString(),
            subagentEvent: { kind, agentId: String(msg.agent.id), text: `${msg.agent.name} · ${kind === 'spawned' ? 'started' : kind}` },
          });
        } else if (msg.type === 'subagent_activity') {
          reveal?.cancel();
          reveal = null;
          pendingTextBubble = true;
          appendMessage({ role: 'assistant', text: '', phase: 'subagent_event', timestamp: new Date().toISOString(),
            subagentEvent: { kind: 'waiting', agentId: String(msg.agentId || ''), text: String(msg.text || 'Sub-agent working…') },
          });
        } else if (msg.type === 'thinking' && msg.text) {
          setStreamingReply(true);
          reveal?.cancel();
          reveal = null;
          pendingTextBubble = true;
          const blockId = typeof msg.blockId === 'string' ? msg.blockId : undefined;
          const last = built.length - 1;
          if (blockId && blockId === thinkingBlockId && built[last]?.thinking) {
            built[last] = { ...built[last], thinking: built[last].thinking + String(msg.text) };
            publish();
          } else {
            appendMessage({
              role: 'assistant', text: '', thinking: String(msg.text), timestamp: new Date().toISOString(),
            });
          }
          thinkingBlockId = blockId;
        } else if (msg.type === 'usage_limit') {
          setGoalLiveStatus(usageLimitLiveStatus(msg));
        } else if (msg.type === 'change_summary' && msg.changeSummary) {
          attachChangeSummary(msg.changeSummary as MessageChangeSummary);
        } else if (msg.type === 'goal' && startKey) {
          const status = typeof msg.status === 'string' ? msg.status : undefined;
          setGoalByKey((g) => {
            const prev = g[startKey];
            if (!status) return g;
            return {
              ...g,
              [startKey]: status === 'cleared' ? null : {
                status: status as GoalUiState['status'],
                condition: typeof msg.condition === 'string' ? msg.condition : prev?.condition,
                reason: typeof msg.reason === 'string' ? msg.reason : prev?.reason,
                turns: typeof msg.turns === 'number' ? msg.turns : prev?.turns,
              },
            };
          });
          // `live` events come from the running evaluate/continue loop itself
          // (as opposed to a one-off goal-set/clear/pause/resume confirmation)
          // and drive the visible "checking goal…" / verdict status bubble.
          if (msg.live === true && status && ownsView()) {
            setGoalLiveStatus({
              status: status as GoalLiveStatus['status'],
              condition: typeof msg.condition === 'string' ? msg.condition : undefined,
              reason: typeof msg.reason === 'string' ? msg.reason : undefined,
            });
          }
        }
      },
      complete(reply: string, model?: unknown) {
        if (committed || !ownsView()) return;
        thinkingBlockId = undefined;
        setGoalLiveStatus(null);
        if (reply) {
          setStreamingReply(true);
          ensureTextBubble();
          reveal?.cancel();
          reveal = null;
          setLastText(reply);
        } else {
          reveal?.cancel();
          reveal = null;
        }
        setLastAssistantModel(model);
        pendingTextBubble = true;
      },
      interjectUserMessage({ text, clientMessageId, timestamp }) {
        if (committed || !ownsView()) return;
        if (appendedSteerRowsRef.current.has(clientMessageId)) return;
        thinkingBlockId = undefined;
        reveal?.cancel();
        reveal = null;
        pendingTextBubble = true;
        appendedSteerRowsRef.current.add(clientMessageId);
        appendMessage({
          role: 'user',
          text,
          timestamp,
          clientMessageId,
          steering: true,
        });
      },
      beginAssistantAfterSteer(_clientMessageId) {
        if (committed || !ownsView()) return;
        thinkingBlockId = undefined;
        reveal?.cancel();
        reveal = null;
        pendingTextBubble = true;
        assistantIsNonVoice = true;
      },
      async finish(): Promise<void> {
        if (committed) return;
        await (reveal?.finish() ?? Promise.resolve());
        commit(true);
      },
      cancel() {
        if (committed) return;
        reveal?.cancel();
        reveal = null;
        commit(false);
      },
      snapshot(): ChatMessage[] { return built.slice(); },
    };
  }, [activeKeyRef, appendedSteerRowsRef, setChat, setStreamingReply, setGoalByKey, setGoalLiveStatus]);

  return createLocalTurnRenderer;
}
