import { loadSettings, saveSettings } from '@/lib/settings';
import { normalizeVoiceProviderChoice } from '@/lib/voice/claude-native/provider';
import { CortexToolError, type CortexToolArguments } from './contract';

const OPTIONS = ['codex', 'claude'];

export function controlVoiceProvider(tool: string, args: CortexToolArguments): Record<string, unknown> {
  if (tool === 'voice_provider_get') return { provider: loadSettings().voiceProvider, options: OPTIONS };
  if (tool !== 'voice_provider_set') throw new CortexToolError('unknown_tool', 'Unknown voice provider tool.', 404);
  const provider = String(args.provider);
  if (!OPTIONS.includes(provider)) throw new CortexToolError('invalid_arguments', 'provider must be codex or claude.');
  saveSettings({ ...loadSettings(), voiceProvider: normalizeVoiceProviderChoice(provider) });
  if (loadSettings().voiceProvider !== provider) {
    throw new CortexToolError('voice_provider_readback_failed', 'The saved voice provider did not match.', 502);
  }
  return { provider, appliesFrom: 'next_call' };
}
