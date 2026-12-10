import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ChatPopupSession } from '@/components/chat-popup/ChatPopupSession';
import { ProjectContextMenu } from '@/components/session-workspace/ProjectContextMenu';
import { useSessionApprovalSync } from '@/components/secondary-chat/useSessionApprovalSync';
import { ApprovalInline } from '@/components/chat/composites/ApprovalBanner';
import type { PendingApprovalShape } from '@/lib/session-stream-events';
import { popupControlFixture, popupSettings } from './popup-control-fixture';

const wait = (ms = 80) => new Promise(resolve => setTimeout(resolve, ms));
function check(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }

export async function chatToolsRegression() {
  const originalFetch = window.fetch;
  const originalBridge = window.claudeSessions;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const sessionUrl = '/api/session/project/session';
  let pending: Record<string, unknown> | null = { type: 'approval', id: 'shared', kind: 'command', title: 'Review shared action', command: 'example command' };
  let settings = { ...popupSettings };
  let settingsWrites = 0;
  let capforgeAvailable = true;
  let uploaded = false;
  let post: Record<string, unknown> | null = null;
  let opened: { cwd: string; app: string } | null = null;
  window.fetch = async (input, init) => {
    const url = new URL(String(input), 'http://fixture');
    if (url.pathname === '/api/status') return Response.json({ settings: {
      installedProducts: { 'chrome-devtools-mcp': true }, agentFastModeByProvider: { claude: false, codex: false },
    }, installedVersions: {}, capforgeAvailable });
    if (url.searchParams.get('runtime') === '1') return Response.json({ activeTurn: !!pending, pendingApproval: pending });
    if (url.searchParams.get('metadata') === '1') return Response.json({ cwd: '/fixture', settings });
    if (url.pathname === sessionUrl && init?.method === 'PATCH') {
      settingsWrites++; settings = { ...settings, ...JSON.parse(String(init.body)).settings };
      return Response.json({ settings });
    }
    if (url.pathname.endsWith('/approval')) { pending = null; return Response.json({ ok: true }); }
    if (url.pathname === '/api/uploads') {
      uploaded = (init?.body as FormData).getAll('files').length === 1;
      return Response.json({ files: [{ path: '/fixture/.uploads/note.txt', name: 'note.txt' }] });
    }
    if (url.pathname === sessionUrl && init?.method === 'POST') {
      post = JSON.parse(String(init.body));
      return new Response('{"type":"turn","turnId":"sent"}\n{"type":"done","reply":"Complete"}\n{"type":"turn_finished"}\n');
    }
    if (url.pathname === '/api/projects/project') return Response.json({ cwd: '/fixture/project with spaces' });
    const controls = popupControlFixture(url);
    if (controls) return controls;
    if (url.pathname === '/api/session/live-turn') return Response.json({ active: false });
    return Response.json({ title: 'Fixture', messages: [{ role: 'assistant', text: 'Saved history' }] });
  };
  function MainApproval() {
    const [approval, setApproval] = useState<PendingApprovalShape | null>(null);
    useSessionApprovalSync(sessionUrl, 'claude', approval, setApproval);
    return <section data-main-approval>{approval && <ApprovalInline approval={approval} onDecision={() => { pending = null; setApproval(null); }} />}</section>;
  }
  try {
    root.render(<><MainApproval /><ChatPopupSession target={{ provider: 'claude', slug: 'project', sessionId: 'session' }} /></>);
    await wait(160);
    check(settingsWrites === 0, 'opening popup changed permissions or tools');
    check(host.querySelectorAll('.approval-message').length === 2, 'workspace and popup must both recover pending approval');
    const popup = host.querySelector('[data-chat-popup]')!;
    for (const label of ['Permission mode', 'Model', 'Reasoning', 'Record an action macro']) {
      check(popup.querySelector(`[aria-label="${label}"]`), `popup missing ${label}`);
    }
    for (const name of ['Computer', 'Obsidian', 'CapForge']) {
      check(Array.from(popup.querySelectorAll('[role="switch"]')).some(node => node.textContent === name), `popup missing ${name} switch`);
    }
    capforgeAvailable = false;
    window.dispatchEvent(new Event('focus')); await wait();
    check(!Array.from(popup.querySelectorAll('[role="switch"]')).some(node => node.textContent === 'CapForge'),
      'uninstalled CapForge must not expose a popup switch');
    check(settingsWrites === 0, 'availability refresh changed session settings');
    check(!popup.querySelector('.composer-live-voice-btn'), 'popup exposed live voice');
    check(!(popup.querySelector('.composer-plus-btn') as HTMLButtonElement).disabled, 'popup attachments are disabled');
    (host.querySelector('[data-main-approval] .approval-secondary') as HTMLButtonElement).click();
    window.dispatchEvent(new Event('focus')); await wait();
    check(host.querySelectorAll('.approval-message').length === 0, 'approval resolved in main remained in popup');
    pending = { type: 'approval', id: 'second', kind: 'tool', title: 'Second action' };
    window.dispatchEvent(new Event('focus')); await wait();
    const allow = Array.from(popup.querySelectorAll('button')).find(button => button.textContent === 'Allow once');
    check(allow, 'second approval was not restored'); allow.click(); await wait();
    window.dispatchEvent(new Event('focus')); await wait();
    check(host.querySelectorAll('.approval-message').length === 0, 'approval resolved in popup remained in main');
    (Array.from(popup.querySelectorAll<HTMLButtonElement>('[role="switch"]')).find(node => node.textContent === 'Computer')!).click(); await wait();
    check(settings.computerControl && Number(settingsWrites) === 1, 'popup tool toggle did not PATCH the session');
    const fileInput = popup.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(fileInput, 'files', { value: [new File(['hello'], 'note.txt', { type: 'text/plain' })], configurable: true });
    fileInput.dispatchEvent(new Event('change', { bubbles: true })); await wait();
    const send = popup.querySelector<HTMLButtonElement>('[aria-label="Send message"]');
    check(send && !send.disabled, 'file-only message cannot be sent'); send.click(); await wait(160);
    check(uploaded && (post as { attachments?: string[] } | null)?.attachments?.[0] === '/fixture/.uploads/note.txt', 'file attachment did not reach the ordinary session route');

    window.claudeSessions = Object.assign({}, originalBridge, { projectOpenWith: {
      list: async () => [{ id: 'vscode', label: 'Visual Studio Code' }, { id: 'iterm2', label: 'iTerm2' }, { id: 'finder', label: 'Finder' }],
      open: async (input: { cwd: string; app: string }) => { opened = input; return { ok: true }; },
    } });
    for (const theme of ['dark', 'light']) for (const scale of [1, 1.08, 1.3]) {
      document.documentElement.setAttribute('data-theme', theme);
      document.documentElement.style.setProperty('--font-scale', String(scale));
      root.render(<ProjectContextMenu key={`${theme}:${scale}`} x={innerWidth - 10} y={innerHeight - 10} project={{ provider: 'claude', slug: 'project' }} onClose={() => {}} onNewSession={() => {}} />);
      await wait();
      const trigger = host.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')!;
      trigger.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); await wait();
      const menu = host.querySelector<HTMLElement>('[role="menu"][aria-label="Open with"]');
      check(menu && menu.textContent?.includes('iTerm2'), 'Open with hover did not reveal installed apps');
      const bounds = menu.getBoundingClientRect();
      check(bounds.left >= 0 && bounds.top >= 0 && bounds.right <= innerWidth + 1 && bounds.bottom <= innerHeight + 1, `submenu overflow at ${theme}/${scale}`);
      (menu.querySelector('button') as HTMLButtonElement).click(); await wait();
      check((opened as { cwd: string; app: string } | null)?.cwd === '/fixture/project with spaces' && (opened as { app: string } | null)?.app === 'vscode', 'Open with guessed directory or lost app identity');
    }
    // A sidebar folder is already a directory, so opening it asks the server for nothing.
    opened = null;
    root.render(<ProjectContextMenu key="sidebar-folder" x={0} y={0} project={{ cwd: '/fixture/added folder' }} onClose={() => {}} onNewSession={() => {}} />);
    await wait();
    host.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')!.click(); await wait();
    host.querySelector<HTMLButtonElement>('[role="menu"][aria-label="Open with"] button')!.click(); await wait();
    check((opened as { cwd: string } | null)?.cwd === '/fixture/added folder', 'sidebar folder did not open its own directory');
  } finally {
    root.unmount(); host.remove(); window.fetch = originalFetch; window.claudeSessions = originalBridge;
    document.documentElement.removeAttribute('data-theme'); document.documentElement.style.removeProperty('--font-scale');
  }
}
