'use client';

import type { BrowserSnapshot } from '../InternalBrowser';
import { inferInternalBrowserNavigationTarget, isMultiSourceBrowserRequest } from '@/lib/internal-browser-intent';
import { actionMacroContextMemory } from '@/lib/internal-browser-prompt';
import { currentBrowserWorkspaceOwner, currentSessionWorkbenchOwner } from '@/lib/session-workbench';
import { readSessionWorkbenchContextMemory } from '@/lib/session-workbench-context';

export interface BrowserPromptContext {
  prompt: string;
  browserMemory?: string;
  actionMacroMemory?: string;
  contextMemory?: string;
  workspaceOwner?: string;
  attached: boolean;
  notice?: string;
  snapshot?: BrowserSnapshot;
}

export async function attachBrowserContextToPrompt(
  text: string,
  options: { spoken?: boolean } = {},
): Promise<BrowserPromptContext> {
  try {
    const workspaceOwner = currentBrowserWorkspaceOwner();
    const workbenchOwner = currentSessionWorkbenchOwner();
    const workbenchMemory = await readSessionWorkbenchContextMemory(workbenchOwner);
    const navigationTarget = inferInternalBrowserNavigationTarget(text, { spoken: options.spoken });
    let navigationSnapshot: BrowserSnapshot | null = null;
    let context = '';
    let browserContextOk = false;

    try {
      if (navigationTarget && !isMultiSourceBrowserRequest(text, { spoken: options.spoken })) {
        await fetch('/api/internal-browser', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'clear-context', workspaceOwner }),
        }).catch(() => null);

        const navRes = await fetch('/api/internal-browser', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'navigate', url: navigationTarget, workspaceOwner }),
        });
        const navData = await navRes.json().catch(() => ({}));
        if (navRes.ok && !navData.error) navigationSnapshot = navData;
      }

      const res = await fetch('/api/internal-browser', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'context-summary', workspaceOwner }),
      });
      browserContextOk = res.ok;
      const data = await res.json().catch(() => ({}));
      context = typeof data.text === 'string' ? data.text.trim() : '';
    } catch { }
    let actionMacroMemory = '';
    try {
      const macroRes = await fetch('/api/action-macro');
      const macroData = await macroRes.json().catch(() => ({}));
      if (macroRes.ok) actionMacroMemory = actionMacroContextMemory(macroData);
    } catch { }
    if ((!browserContextOk || !context) && !navigationSnapshot) {
      const contextMemory = workbenchMemory || undefined;
      return {
        prompt: text,
        browserMemory: [actionMacroMemory, workbenchMemory].filter(Boolean).join('\n\n') || undefined,
        actionMacroMemory: actionMacroMemory || undefined,
        contextMemory,
        workspaceOwner: workbenchOwner || undefined,
        attached: Boolean(contextMemory),
      };
    }

    const browserAction = navigationSnapshot
      ? [
        'Internal browser action performed:',
        `The Cortex app opened/navigated its internal browser to ${navigationSnapshot.url || navigationTarget}.`,
        navigationSnapshot.title ? `Current page title: ${navigationSnapshot.title}.` : '',
        'This is the same browser shown in the app side panel, not an external browser owned by the model runtime.',
        'This navigation is already complete for the current turn. Do not repeat it unless the page no longer matches.',
        'Continue every remaining part of the request—such as reading, inspecting, clicking, typing, or scrolling—through the Cortex Internal Browser API.',
      ].filter(Boolean).join('\n')
      : '';

    const notice = navigationSnapshot
      ? `Internal browser opened: ${navigationSnapshot.title || navigationSnapshot.url || navigationTarget}`
      : 'Browser context attached';

    const browserContextMemory = [
      'Cortex internal browser context:',
      'The user is working with an AI assistant inside Cortex. Treat the browser state below as attached UI state from this app. If the user asks to open, access, navigate, inspect, modify, or adjust something in "your internal browser", they mean this Cortex internal browser.',
      browserAction,
      context,
      'When the user says "this", "that component", "the selected component", or asks to modify/adjust something visible in the browser, resolve that reference to the selected browser element(s) above. Use the URL, selector, visible text, attributes, bounds, and HTML to identify the exact page element or app component. If code changes are requested, make the change for that selected browser target.',
    ].filter(Boolean).join('\n\n');
    const contextMemory = [workbenchMemory, browserContextMemory].filter(Boolean).join('\n\n');

    return {
      prompt: text,
      browserMemory: [actionMacroMemory, contextMemory].filter(Boolean).join('\n\n') || undefined,
      actionMacroMemory: actionMacroMemory || undefined,
      contextMemory,
      workspaceOwner: workbenchOwner || undefined,
      attached: true,
      notice,
      snapshot: navigationSnapshot || undefined,
    };
  } catch {
    return { prompt: text, attached: false };
  }
}

