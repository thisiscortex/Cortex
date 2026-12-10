import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { NextIntlClientProvider } from 'next-intl';
import en from '../../messages/en.json';
import { SessionWorkbenchHost } from '../../components/session-workbench/SessionWorkbenchHost';
import {
  clearSessionWorkbench,
  getSessionWorkbench,
  openSessionWorkbenchTab,
} from '../../lib/session-workbench';

const ownerKey = 'session:codex:shortcut-fixture';
const host = document.createElement('main');
const outside = document.createElement('button');
outside.textContent = 'Outside';
document.body.append(outside, host);
const root = createRoot(host);
const wait = (ms = 0) => new Promise<void>((resolve) => setTimeout(resolve, ms));
function assert(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }

let shortcutListener: ((shortcut: { action: 'activate'; index: number } | { action: 'close'; workspaceOwner: string }) => void) | null = null;
const focusReports: Array<{ ownerKey: string; focused: boolean }> = [];
Object.assign(window, {
  claudeSessions: {
    setSessionWorkbenchFocused: (owner: string, focused: boolean) => focusReports.push({ ownerKey: owner, focused }),
    onSessionWorkbenchShortcut: (callback: typeof shortcutListener) => {
      shortcutListener = callback;
      return () => { shortcutListener = null; };
    },
  },
});

async function verify() {
  clearSessionWorkbench(ownerKey);
  const first = openSessionWorkbenchTab(ownerKey, { kind: 'terminal', title: 'Terminal' })!;
  const second = openSessionWorkbenchTab(ownerKey, { kind: 'browser', title: 'Browser' })!;
  const third = openSessionWorkbenchTab(ownerKey, { kind: 'mobile-emulator', title: 'Mobile' })!;
  let allowClose = false;
  const closeAttempts: string[] = [];

  flushSync(() => root.render(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      <SessionWorkbenchHost
        ownerKey={ownerKey}
        renderTab={(tab) => <button type="button" data-active-panel={tab.id}>{tab.title} panel</button>}
        onSelectTool={() => {}}
        onOpenSuggestion={() => {}}
        onAdd={() => {}}
        onBeforeClose={async (tab) => { closeAttempts.push(tab.id); return allowClose; }}
      />
    </NextIntlClientProvider>,
  ));
  await wait();
  assert(shortcutListener, 'Workbench shortcut listener was not registered');

  const activePanel = host.querySelector<HTMLButtonElement>('[data-active-panel]')!;
  activePanel.focus();
  activePanel.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
  await wait();
  assert(focusReports.at(-1)?.focused === true, 'Workbench focus was not reported');
  outside.focus();
  outside.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
  await wait();
  assert(focusReports.at(-1)?.focused === false, 'Outside focus did not clear Workbench focus');

  shortcutListener!({ action: 'activate', index: 0 });
  await wait();
  assert(getSessionWorkbench(ownerKey).activeTabId === first.id, 'Cmd/Ctrl+1 did not activate first Workbench tab');
  shortcutListener!({ action: 'activate', index: 1 });
  await wait();
  assert(getSessionWorkbench(ownerKey).activeTabId === second.id, 'Cmd/Ctrl+2 did not activate second Workbench tab');
  shortcutListener!({ action: 'activate', index: 8 });
  await wait();
  assert(getSessionWorkbench(ownerKey).activeTabId === second.id, 'Missing Cmd/Ctrl+9 target changed the active tab');

  shortcutListener!({ action: 'close', workspaceOwner: 'session:claude:other' });
  await wait();
  assert(closeAttempts.length === 0, 'Cross-owner Cmd/Ctrl+W reached this Workbench');
  shortcutListener!({ action: 'close', workspaceOwner: ownerKey });
  await wait();
  assert(closeAttempts.at(-1) === second.id && getSessionWorkbench(ownerKey).tabs.length === 3,
    'Refused Cmd/Ctrl+W did not preserve the active tab');
  allowClose = true;
  shortcutListener!({ action: 'close', workspaceOwner: ownerKey });
  await wait();
  assert(getSessionWorkbench(ownerKey).tabs.length === 2 && !getSessionWorkbench(ownerKey).tabs.some((tab) => tab.id === second.id),
    'Allowed Cmd/Ctrl+W did not close the active tab through its lifecycle');
  assert(getSessionWorkbench(ownerKey).activeTabId === third.id, 'Cmd/Ctrl+W did not select the active tab neighbour');

  root.unmount();
  clearSessionWorkbench(ownerKey);
  (window as unknown as { __markdownResult?: unknown }).__markdownResult = {
    ok: true,
    checks: ['ordered tab shortcuts, exact-owner close, async close refusal/approval and focus reporting'],
  };
}

void verify().catch((error) => {
  (window as unknown as { __markdownResult?: unknown }).__markdownResult = { ok: false, error: String(error?.stack || error) };
});
