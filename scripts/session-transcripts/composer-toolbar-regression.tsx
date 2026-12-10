import { verifySidebarAgent } from './sidebar-agent-regression';
import { verifyNewSessionContextMenu } from './new-session-context-menu-regression';
import { verifySidebarFolders } from './sidebar-folders-regression';
import { verifyLastWorkingDirectory } from './working-directory-regression';
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { NativeViewOcclusionProvider, useNativeViewOcclusionCount } from '@/components/NativeViewOcclusion';
import { ChatInput } from '@/components/chat/composer/ChatComposer';
import { ComposerMenuGroup } from '@/components/chat/composer/ComposerMenuGroup';
import { AgentControls } from '@/components/session-workspace/AgentControls';
import { ComputerControlToggle } from '@/components/session-workspace/SessionCapabilityToggles';
import { PonytailModeControl } from '@/components/ponytail/PonytailModeControl';
import { ActionMacroControls } from '@/components/session-workspace/ActionMacroControls';
import type { PermissionMode, ReasoningLevel } from '@/lib/engines/types';
import type { PonytailMode } from '@/lib/ponytail';

const wait = (ms = 65) => new Promise(resolve => setTimeout(resolve, ms));
function check(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }

export function ComposerToolbarFixture() {
  const [cwd, setCwd] = useState('/fixture');
  const [computer, setComputer] = useState(false);
  const [permission, setPermission] = useState<PermissionMode>('default');
  const [ponytail, setPonytail] = useState<PonytailMode>('off');
  const [reasoning, setReasoning] = useState<ReasoningLevel>('medium');
  const [fastMode, setFastMode] = useState(false);
  const [manager, setManager] = useState(0);
  const [recording, setRecording] = useState(false);
  const [recordsOpen, setRecordsOpen] = useState(false);
  const occlusion = useNativeViewOcclusionCount();
  return <div data-fixture-cwd={cwd} data-fixture-permission={permission} data-fixture-manager={manager} data-fixture-occlusion={occlusion} data-fixture-fast={fastMode}>
    <ChatInput onSend={async () => {}} provider="codex" initialText="Keep this draft"
      liveVoiceEnabled voiceProvider="codex" voicePersona="jarvis" voiceMode="stt-tts" cwd="/fixture" voiceCwd={cwd || undefined} voiceSessionId="fixture"
      permissionMode={permission} onPermissionModeChange={setPermission}
      onCwdChange={setCwd} onOpenMcp={() => setManager(value => value + 1)}
      composerActions={<>
        <AgentControls provider="codex" model="fixture" reasoning={reasoning} fastMode={fastMode}
          onModelChange={() => {}} onReasoningChange={setReasoning} onFastModeChange={setFastMode}
          models={[{ value: 'fixture', label: 'A deliberately long model label', contextWindow: 1_000_000, reasoningLevels: ['low', 'medium', 'high'], defaultReasoning: 'medium', fastMode: { description: 'Fixture provider Fast tier', serviceTier: 'fixture-priority' } }]} />
        <ComposerMenuGroup section="workflow"><PonytailModeControl mode={ponytail} onChange={setPonytail} /></ComposerMenuGroup>
        <ComposerMenuGroup section="tools">
          <ComputerControlToggle enabled={computer} onChange={setComputer} />
          <ActionMacroControls recording={recording} busy={false} recordingLabel="Rec 0:01" recordsCount={2} open={recordsOpen}
            onToggleRecording={() => setRecording(value => !value)} onToggleRecords={() => setRecordsOpen(value => !value)} />
        </ComposerMenuGroup>
      </>}
      composerFooter={<div data-composer-quota="fixture"><button type="button">Quota details</button></div>} />
  </div>;
}

/** Mounted production controls: ordering, portals, bounds, callback/state and voice Stop ownership. */
export async function verifyComposerToolbar({ fullMatrix = true }: { fullMatrix?: boolean } = {}) {
  await verifyLastWorkingDirectory();
  const previousFetch = window.fetch;
  const previousNative = window.claudeSessions;
  const previousStyle = document.documentElement.getAttribute('style');
  const previousClass = document.documentElement.className;
  const sheet = document.createElement('link');
  sheet.rel = 'stylesheet'; sheet.href = 'globals.css';
  await new Promise<void>((resolve, reject) => { sheet.onload = () => resolve(); sheet.onerror = () => reject(new Error('Missing composer stylesheet')); document.head.append(sheet); });
  await verifyNewSessionContextMenu();
  await verifySidebarFolders();
  await verifySidebarAgent();
  const host = document.createElement('div');
  host.style.cssText = 'position:absolute;left:24px;top:390px;max-width:calc(100% - 48px)';
  document.body.append(host);
  const root = createRoot(host);
  window.fetch = async () => Response.json({ engine: 'codex', mode: 'stt-tts', stt: 'local-whisper', tts: 'none', duplex: false });
  Object.defineProperty(window, 'claudeSessions', { configurable: true, writable: true, value: {
    ensureMicrophone: async () => 'denied',
    voice: { getConnection: async () => null, getTtsInstallStatus: async () => ({ state: 'idle' }) },
  } });
  const pickedIntents: Array<string | undefined> = [];
  window.claudeSessions!.pickDirectory = async intent => { pickedIntents.push(intent); return intent === 'create' ? '/created/project' : '/chosen/project'; };
  try {
    // Draft ownership can render one commit before its editable cwd props.
    const delayedChange = () => {};
    root.render(<NativeViewOcclusionProvider><ChatInput onSend={async () => {}} provider="codex" conversationKey="delayed-cwd" /></NativeViewOcclusionProvider>);
    await wait();
    root.render(<NativeViewOcclusionProvider><ChatInput onSend={async () => {}} provider="codex" conversationKey="delayed-cwd" cwd="/delayed/source" onCwdChange={delayedChange} /></NativeViewOcclusionProvider>);
    await wait();
    check(host.querySelector('button[title="/delayed/source"]'), 'late editable draft cwd must update without changing conversation identity');
    for (const light of [false, true]) for (const scale of fullMatrix ? [1, 1.08, 1.3] : [1.3]) for (const width of fullMatrix ? [360, 600, 900] : [360]) {
      const key = `${light}:${scale}:${width}`;
      document.documentElement.classList.toggle('theme-light', light);
      document.documentElement.style.setProperty('--font-scale', String(scale));
      host.style.width = `${width}px`;
      root.render(<NativeViewOcclusionProvider><ComposerToolbarFixture key={key} /></NativeViewOcclusionProvider>);
      await wait();
      const toolbar = host.querySelector<HTMLElement>('.composer-toolbar')!;
      const voice = toolbar.querySelector<HTMLButtonElement>('.composer-live-voice-btn')!;
      const model = toolbar.querySelector<HTMLButtonElement>('.agent-chat-model')!;
      const reasoning = toolbar.querySelector<HTMLSelectElement>('.agent-chat-reasoning')!;
      const fastMode = [...toolbar.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.trim() === 'Fast')!;
      const plus = toolbar.querySelector<HTMLButtonElement>('.composer-plus-btn')!;
      const mic = toolbar.querySelector<HTMLButtonElement>('.composer-voice-btn')!;
      const send = toolbar.querySelector<HTMLButtonElement>('.composer-send')!;
      check(voice && model && reasoning && fastMode && plus && mic && send, `missing primary control: ${key}`);
      const boxes = [plus, voice, model, reasoning, fastMode, mic, send].map(node => node.getBoundingClientRect());
      check(boxes.every((box, index) => !index || box.left >= boxes[index - 1].right - 1), `primary controls overlap or reorder: ${key} ${JSON.stringify(boxes.map(({left, right, width}) => ({left, right, width})))}`);
      check(boxes[0].left >= toolbar.getBoundingClientRect().left - 2 && boxes[6].right <= toolbar.getBoundingClientRect().right + 2, `toolbar leaves its column: ${key}`);
      check(fastMode.getAttribute('aria-pressed') === 'false' && fastMode.title.includes('Fixture provider Fast tier'), `Fast semantics missing: ${key}`);
      fastMode.click(); await wait();
      check(fastMode.getAttribute('aria-pressed') === 'true' && host.querySelector('[data-fixture-fast="true"]'), `Fast callback/state lost: ${key}`);
      check(!toolbar.querySelector<HTMLElement>('.permission-pill')!.getBoundingClientRect().width, `permission leaked onto toolbar: ${key}`);
      check(!toolbar.querySelector<HTMLElement>('[role="switch"]')!.getBoundingClientRect().width, `tool leaked onto toolbar: ${key}`);
      const quota = host.querySelector<HTMLElement>('[data-composer-quota]')!;
      const shell = host.querySelector<HTMLElement>('.composer-shell')!;
      check(quota && !shell.contains(quota) && quota.getBoundingClientRect().width > 0
        && quota.getBoundingClientRect().top >= shell.getBoundingClientRect().bottom - 1, `quota must remain visible below the input shell: ${key}`);
      const folder = host.querySelector<HTMLButtonElement>('button[aria-label^="Choose working directory:"]')!;
      check(folder && !shell.contains(folder) && folder.textContent?.includes('fixture'), `folder must be visible outside input shell: ${key}`);
      folder.click(); await wait();
      let folderMenu = host.querySelector<HTMLElement>('[role="menu"]')!;
      check(folderMenu && host.querySelector('[data-fixture-occlusion="1"]'), `folder menu must occlude native views: ${key}`);
      const folderBounds = folderMenu.getBoundingClientRect();
      check(folderBounds.left >= 0 && folderBounds.right <= window.innerWidth + 1, `folder menu overflows viewport: ${key}`);
      folderMenu.querySelector<HTMLButtonElement>('[role="menuitem"]')!.click(); await wait();
      check(host.querySelector('[data-fixture-cwd="/chosen/project"]'), `choose folder callback lost: ${key}`);
      folder.click(); await wait();
      folderMenu = host.querySelector<HTMLElement>('[role="menu"]')!;
      folderMenu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')[1].click(); await wait();
      check(pickedIntents.at(-1) === 'create' && host.querySelector('[data-fixture-cwd="/created/project"]'), `create folder intent lost: ${key}`);
      folder.click(); await wait();
      folderMenu = host.querySelector<HTMLElement>('[role="menu"]')!;
      check(folderMenu.querySelectorAll('[role="menuitem"]').length === 2, `folder menu must only offer choose and create: ${key}`);
      folder.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await wait();
      check(!host.querySelector('[role="menu"]') && document.activeElement === folder, `Escape must close folder menu and restore focus: ${key}`);
      model.click(); await wait();
      const modelMenu = document.querySelector<HTMLElement>('ul[role="listbox"]')!;
      const column = host.querySelector<HTMLElement>('#chat-input')!.getBoundingClientRect();
      check(modelMenu && modelMenu.getBoundingClientRect().left >= column.left - 1 && modelMenu.getBoundingClientRect().right <= column.right + 1, `model menu leaves its column: ${key}`);
      model.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await wait();
      plus.click(); await wait();
      const menu = toolbar.querySelector<HTMLElement>('.plus-menu-root > [role="dialog"]')!;
      check(menu && !menu.hidden, `+ did not open: ${key}`);
      check(!menu.textContent?.includes('Context window') && !menu.textContent?.includes('Model details'), `removed model details still appear in +: ${key}`);
      const bounds = host.querySelector<HTMLElement>('#chat-input')!.getBoundingClientRect();
      const panel = menu.getBoundingClientRect();
      check(panel.left >= bounds.left - 1 && panel.right <= bounds.right + 1, `+ leaves chat column: ${key}`);
      check(host.querySelector('[data-fixture-occlusion="1"]'), `+ lost native occlusion: ${key}`);
      const computer = menu.querySelector<HTMLButtonElement>('[role="switch"]')!;
      computer.click(); await wait();
      check(computer.getAttribute('aria-checked') === 'true', `tool callback lost: ${key}`);
      check(plus.querySelector('[aria-label="Session tools enabled"]'), `active tool badge missing: ${key}`);
      const block = menu.querySelector<HTMLElement>('.action-macro-block')!;
      const action = block?.querySelector<HTMLButtonElement>('.action-macro-pill')!;
      const records = block?.querySelector<HTMLButtonElement>('.action-macro-list-pill')!;
      check(block && action && records, `Action and Records must share one block: ${key}`);
      check(action.getBoundingClientRect().left >= block.getBoundingClientRect().left
        && records.getBoundingClientRect().right <= block.getBoundingClientRect().right + 1, `macro actions overflow their block: ${key}`);
      action.click(); await wait(); check(action.getAttribute('aria-pressed') === 'true', `record callback lost: ${key}`);
      action.click(); await wait(); check(action.getAttribute('aria-pressed') === 'false', `stop record callback lost: ${key}`);
      records.click(); await wait(); check(records.getAttribute('aria-expanded') === 'true', `records callback lost: ${key}`);
      records.click(); await wait();
      const permission = menu.querySelector<HTMLButtonElement>('.permission-pill')!;
      permission.click(); await wait();
      const full = [...document.querySelectorAll<HTMLButtonElement>('.permission-menu button')].find(button => button.textContent?.includes('Full access'));
      check(full, `permission choices unavailable: ${key}`); full.click(); await wait();
      check(host.querySelector('[data-fixture-permission="full"]'), `permission callback lost: ${key}`);
      plus.click(); await wait(); plus.click(); await wait();
      check(menu.querySelector('[role="switch"][aria-checked="true"]'), `closing + reset feature state: ${key}`);
      const manager = menu.querySelector<HTMLButtonElement>('.composer-more-action[data-composer-menu-close]')!;
      manager.click(); await wait();
      check(menu.hidden && host.querySelector('[data-fixture-manager="1"]'), `manager action did not close + or dispatch: ${key}`);
      check(host.querySelector<HTMLTextAreaElement>('textarea')!.value === 'Keep this draft', `manager action erased draft: ${key}`);
    }
    const voice = host.querySelector<HTMLButtonElement>('.composer-live-voice-btn')!;
    voice.click(); await wait(180);
    check(host.querySelector('.composer-live-voice-btn.error'), 'fixture must reach a safe microphone-denied error');
    check(!host.querySelector('.composer-voice-btn'), 'a voice error restored dictation before manual Stop');
    const stop = host.querySelector<HTMLButtonElement>('.composer-live-voice-stop')!;
    check(stop, 'voice error lost the manual Stop control'); stop.click(); await wait();
    check(host.querySelector('.composer-voice-btn'), 'manual Stop did not restore dictation');
  } finally {
    root.unmount(); host.remove(); sheet.remove(); window.fetch = previousFetch; window.claudeSessions = previousNative;
    document.documentElement.className = previousClass;
    if (previousStyle === null) document.documentElement.removeAttribute('style'); else document.documentElement.setAttribute('style', previousStyle);
  }
}
