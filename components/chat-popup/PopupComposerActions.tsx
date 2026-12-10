'use client';

import type { ChatPopupTarget } from '@/lib/chat-popup';
import { ponytailSupportedForProvider } from '@/lib/ponytail';
import { ComposerMenuGroup } from '@/components/chat/composer/ComposerMenuGroup';
import { AgentControls } from '@/components/session-workspace/AgentControls';
import { ComputerControlToggle, ObsidianToggle, CapForgeToggle } from '@/components/session-workspace/SessionCapabilityToggles';
import { PonytailModeControl } from '@/components/ponytail/PonytailModeControl';
import { ResponseStyleControl } from '@/components/response-style';
import { ChromeDevToolsTargetControl } from '@/components/browser-devtools/ChromeDevToolsTargetControl';
import { ActionMacroButton } from '@/components/session-workspace/ActionMacroButton';
import { ReaToggle } from '@/components/session-workspace/ReaToggle';
import type { ActionMacroRecording } from '@/components/session-workspace/types';
import { REA_APP_ID, reaSupportedForProvider } from '@/lib/rea';
import type { usePopupControls } from './usePopupControls';

export function PopupComposerActions({ target, controls, busy, macro, onMacro }: {
  target: ChatPopupTarget;
  controls: ReturnType<typeof usePopupControls>;
  busy: boolean;
  macro: ActionMacroRecording | null;
  onMacro: (macro: ActionMacroRecording | null) => void;
}) {
  const { metadata, catalog, saving, updateSettings, updateModel } = controls;
  const settings = metadata?.settings;
  const disabled = busy || saving || !settings;
  return <>
    {catalog && <AgentControls provider={target.provider} disabled={disabled}
      localStatus={controls.localStatus} onUseLocalRuntime={controls.useLocalRuntime}
      models={catalog.models} model={catalog.model} reasoning={catalog.reasoning} fastMode={controls.fastMode}
      onModelChange={model => void updateModel(model)} onReasoningChange={reasoning => void updateModel(catalog.model, reasoning)}
      onFastModeChange={enabled => void controls.updateFastMode(enabled)} />}
    {settings && <>
      <ComposerMenuGroup section="workflow">
      {ponytailSupportedForProvider(target.provider) && <PonytailModeControl mode={settings.ponytailMode} disabled={disabled}
        onChange={ponytailMode => void updateSettings({ ponytailMode })} />}
      <ResponseStyleControl provider={target.provider} session={target} appliesNextTurn={busy} />
      </ComposerMenuGroup>
      <ComposerMenuGroup section="tools">
      <ComputerControlToggle enabled={settings.computerControl} disabled={disabled} onChange={computerControl => void updateSettings({ computerControl })} />
      <ObsidianToggle enabled={settings.obsidian} disabled={disabled} onChange={obsidian => void updateSettings({ obsidian })} />
      {controls.capforgeAvailable && (
        <CapForgeToggle enabled={settings.capforge} disabled={disabled} onChange={capforge => void updateSettings({ capforge })} />
      )}
      {controls.installed[REA_APP_ID] && reaSupportedForProvider(target.provider) && (
        <ReaToggle enabled={settings.rea} disabled={disabled} onChange={rea => void updateSettings({ rea })} />
      )}
      {controls.installed['chrome-devtools-mcp'] && <ChromeDevToolsTargetControl target={settings.chromeDevToolsTarget} disabled={disabled}
        onChange={chromeDevToolsTarget => void updateSettings({ chromeDevToolsTarget })} />}
      <ActionMacroButton attachedName={macro?.name} onAttachRecording={onMacro} onClearAttached={() => onMacro(null)}
        onEnableComputerControl={() => { if (!settings.computerControl) void updateSettings({ computerControl: true }); }} />
      </ComposerMenuGroup>
    </>}
  </>;
}
