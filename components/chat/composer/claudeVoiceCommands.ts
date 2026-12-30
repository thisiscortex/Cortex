import { isComputerBackend, type ComputerBackend } from '@/lib/computer-backend';
import type { ChatHudReturnTo } from '@/lib/chat-hud';
import type { VoiceCommand } from '@/lib/voice/claude-native/voice-command';
import { openJarvisLiveFromVoice } from '@/lib/voice/jarvis-live/handoff';

export interface ClaudeVoiceControls {
  target: { provider: 'claude' | 'codex'; slug: string; sessionId: string } | null;
  inputMuted: boolean;
  outputMuted: boolean;
  toggleInput: () => void;
  toggleOutput: () => void;
  endVoice: () => void;
  computerChanged: (patch: { computerControl?: boolean; computerBackend?: ComputerBackend }) => void;
  reloadSession: () => void;
}

/** Carries out a spoken control and says what happened; `end` is the hook's own. */
export async function runClaudeVoiceCommand(
  command: Exclude<VoiceCommand, { kind: 'end' }>,
  controls: ClaudeVoiceControls,
): Promise<{ ok: boolean; summary: string }> {
  if (command.kind === 'mute_microphone') {
    // One-way, as for Codex: only a click unmutes the microphone.
    if (!controls.inputMuted) controls.toggleInput();
    return { ok: true, summary: 'The microphone is muted. Only a click can unmute it.' };
  }
  if (command.kind === 'deafen') {
    if (controls.outputMuted !== command.muted) controls.toggleOutput();
    return { ok: true, summary: command.muted ? 'Voice output is muted.' : 'Voice output is on.' };
  }
  if (command.kind === 'jarvis_live') {
    const returnTo: ChatHudReturnTo | null = controls.target ? { ...controls.target, title: '' } : null;
    const failure = await openJarvisLiveFromVoice(returnTo, controls.endVoice);
    return failure ? { ok: false, summary: failure } : { ok: true, summary: 'Jarvis Live is open.' };
  }
  const { target } = controls;
  if (!target) return { ok: false, summary: 'Send a first request in this chat before changing computer use.' };
  const response = await fetch(
    `/api/session/${encodeURIComponent(target.slug)}/${encodeURIComponent(target.sessionId)}?provider=${target.provider}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ settings: {
        computerControl: command.enabled,
        ...(command.backend ? { computerBackend: command.backend } : {}),
      } }),
    },
  ).catch(() => null);
  const data = await response?.json().catch(() => null) as { error?: string; settings?: { computerBackend?: string } } | null | undefined;
  if (!response?.ok) return { ok: false, summary: data?.error || 'The computer setting could not be saved.' };
  const stored = data?.settings?.computerBackend;
  controls.computerChanged({
    computerControl: command.enabled,
    computerBackend: isComputerBackend(stored) ? stored : command.backend,
  });
  controls.reloadSession();
  if (!command.enabled) return { ok: true, summary: 'Computer use is off.' };
  if (command.backend && stored && stored !== command.backend) {
    return { ok: false, summary: `${command.backend} is not available right now; computer use is on with ${stored}.` };
  }
  return { ok: true, summary: command.backend ? `Computer use is on with ${command.backend}.` : 'Computer use is on.' };
}
