import type { EngineKind } from '@/lib/engines/types';
import type { NativeAutomationTask } from '@/lib/types';

export interface ProviderCapabilities {
  /** Provider-specific adapter for creating a native automation from chat. */
  conversationalAutomation: { setupPrompt: string } | null;
}

type ConversationalAutomationProvider = NativeAutomationTask['provider'];

function mcpAutomationSetupPrompt(provider: string): string {
  return "Let's set up a scheduled task together. First, explain briefly how native scheduled tasks work in Cortex. " +
    'Then interview me one question at a time to determine what should run and when. ' +
    `Once we agree, create it with the cortex_automations MCP create_scheduled_task tool for the ${provider} provider. ` +
    'Do not stop after proposing a title, prompt, or schedule: the task is complete only after the tool confirms that the scheduled task was saved.';
}

const CORTEX_APP_AUTOMATION_SETUP_PROMPT =
  "Let's set up a scheduled task together. First, explain briefly how native scheduled tasks work in Cortex. " +
  'Then interview me one question at a time to determine what should run and when. ' +
  "Once we agree, use Cortex's built-in scheduling tools to check the current project and save the task. " +
  'Do not stop after proposing a title, prompt, or schedule: the task is complete only after the tool confirms that the automation was saved.';

// Provider rollout belongs here. The setup UI consumes this registry instead
// of branching on names, so enabling another provider is a capability change
// plus its tool adapter—not a SessionsApp rewrite.
export const PROVIDER_CAPABILITIES: Record<EngineKind, ProviderCapabilities> = {
  claude: {
    conversationalAutomation: {
      setupPrompt: mcpAutomationSetupPrompt('Claude'),
    },
  },
  codex: {
    conversationalAutomation: {
      setupPrompt: CORTEX_APP_AUTOMATION_SETUP_PROMPT,
    },
  },
  meta: { conversationalAutomation: { setupPrompt: CORTEX_APP_AUTOMATION_SETUP_PROMPT } },
  local: { conversationalAutomation: { setupPrompt: mcpAutomationSetupPrompt('Local LLM') } },
  antigravity: { conversationalAutomation: { setupPrompt: mcpAutomationSetupPrompt('Antigravity') } },
  grok: { conversationalAutomation: { setupPrompt: mcpAutomationSetupPrompt('Grok') } },
  kimi: { conversationalAutomation: null },
};

export function providerSupports(
  provider: EngineKind | null | undefined,
  capability: 'conversationalAutomation',
): provider is ConversationalAutomationProvider;
export function providerSupports(
  provider: EngineKind | null | undefined,
  capability: keyof ProviderCapabilities,
): provider is EngineKind {
  return !!provider && !!PROVIDER_CAPABILITIES[provider][capability];
}

export function conversationalAutomationSetupPrompt(provider: EngineKind): string | null {
  return PROVIDER_CAPABILITIES[provider].conversationalAutomation?.setupPrompt || null;
}
