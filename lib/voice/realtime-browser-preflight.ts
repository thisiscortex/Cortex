import { actionMacroContextMemory } from '@/lib/internal-browser-prompt';
import { isMultiSourceBrowserRequest } from '@/lib/internal-browser-intent';
import {
  hasRealtimeBrowserActionIntent,
  inferRealtimeBrowserNavigationTarget,
} from './realtime-browser-intent';
import type { CortexCapabilitySurface } from '@/lib/cortex-skills/types';

const NAVIGATE_TIMEOUT_MS = 3_000;
const CLEAR_CONTEXT_TIMEOUT_MS = 1_000;
const CONTEXT_TIMEOUT_MS = 1_500;
const ACTION_MACRO_TIMEOUT_MS = 800;
const MAX_BROWSER_MEMORY_CHARS = 32 * 1024;

export interface RealtimeBrowserPreflight {
  browserMemory: string;
  navigated: boolean;
  actsOnBrowser: boolean;
  multiSource: boolean;
  navigation?: { url: string; title?: string };
}

function bounded(value: string): string {
  return value.length <= MAX_BROWSER_MEMORY_CHARS
    ? value
    : `${value.slice(0, MAX_BROWSER_MEMORY_CHARS)}\n[Browser context truncated by Cortex.]`;
}

function requestsBrowserDiagnostics(value: string): boolean {
  return /\b(network|request|response|console|diagnostic|error|warning|log|api\s+call)\b/i.test(value);
}

/** Ordinary browser navigation should not inject retained network history.
 * Diagnostics remain available when explicitly requested through voice. */
export function compactRealtimeBrowserContext(request: string, value: string): string {
  if (requestsBrowserDiagnostics(request)) return value;
  return value.split('\n\nNative webview diagnostics context:')[0].trim();
}

async function fetchJson(url: string, init: RequestInit, timeoutMs: number, signal: AbortSignal): Promise<{ response: Response; data: any } | null> {
  const controller = new AbortController();
  const onAbort = () => controller.abort(signal.reason);
  if (signal.aborted) return null;
  signal.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    const data = await response.json().catch(() => ({}));
    return { response, data };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
  }
}

export async function realtimeBrowserPreflight(input: {
  request: string;
  origin: string;
  signal: AbortSignal;
  surface?: CortexCapabilitySurface | 'chat-hud';
  onPhase?: (phase: 'navigate' | 'context' | 'macro') => void;
  onNavigation?: (navigation: { url: string; title?: string }) => void;
}): Promise<RealtimeBrowserPreflight> {
  if (input.surface === 'chat-hud') {
    // A HUD voice command is directed at the desktop, never implicitly at a
    // stale page in Cortex's side-panel browser. Clear retained page context
    // and suppress browser intent routing for this turn.
    await fetchJson(`${input.origin}/api/internal-browser`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'clear-context' }),
    }, CLEAR_CONTEXT_TIMEOUT_MS, input.signal);
    input.onPhase?.('navigate');
    input.onPhase?.('context');
    input.onPhase?.('macro');
    return { browserMemory: '', navigated: false, actsOnBrowser: false, multiSource: false };
  }
  const target = inferRealtimeBrowserNavigationTarget(input.request);
  const multiSource = isMultiSourceBrowserRequest(input.request, { spoken: true });
  // A confidently inferred URL/site is already structured browser evidence.
  // Do not require an English/Vietnamese action verb as a second gate.
  const actsOnBrowser = target !== null || hasRealtimeBrowserActionIntent(input.request);
  if (!actsOnBrowser) {
    input.onPhase?.('navigate');
    input.onPhase?.('context');
    input.onPhase?.('macro');
    return { browserMemory: '', navigated: false, actsOnBrowser, multiSource };
  }
  // Cortex Builder owns a separate browser behind its product MCP. Classify the
  // intent for model routing, but never mutate or attach Cortex's side-panel
  // browser state to a Builder turn.
  if (input.surface === 'builder') {
    input.onPhase?.('navigate');
    input.onPhase?.('context');
    input.onPhase?.('macro');
    return { browserMemory: '', navigated: false, actsOnBrowser, multiSource };
  }
  const endpoint = `${input.origin}/api/internal-browser`;
  const macroTask = fetchJson(`${input.origin}/api/action-macro`, {}, ACTION_MACRO_TIMEOUT_MS, input.signal)
    .then((value) => { input.onPhase?.('macro'); return value; });
  let navigated = false;
  let navigation: { response: Response; data: any } | null = null;
  if (target && !multiSource) {
    // clear-context only drops retained context items and navigate never adds
    // any, so the two run together instead of paying a serial round trip.
    [, navigation] = await Promise.all([
      fetchJson(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'clear-context' }),
      }, CLEAR_CONTEXT_TIMEOUT_MS, input.signal),
      fetchJson(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'navigate', url: target }),
      }, NAVIGATE_TIMEOUT_MS, input.signal),
    ]);
    navigated = Boolean(navigation?.response.ok && !navigation.data?.error);
    input.onPhase?.('navigate');
    if (navigated) {
      input.onNavigation?.({
        url: String(navigation?.data?.url || target || ''),
        ...(typeof navigation?.data?.title === 'string' && navigation.data.title
          ? { title: navigation.data.title }
          : {}),
      });
    }
  } else {
    input.onPhase?.('navigate');
  }

  const contextTask = fetchJson(endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'context-summary' }),
  }, CONTEXT_TIMEOUT_MS, input.signal).then((value) => { input.onPhase?.('context'); return value; });
  const [context, macro] = await Promise.all([contextTask, macroTask]);
  const contextText = context?.response.ok && typeof context.data?.text === 'string'
    ? compactRealtimeBrowserContext(input.request, context.data.text.trim())
    : '';
  const macroText = macro?.response.ok ? actionMacroContextMemory(macro.data) : '';
  const browserAction = navigated
    ? [
        'Internal browser action performed:',
        `The Cortex app opened/navigated its internal browser to ${navigation?.data?.url || target}.`,
        navigation?.data?.title ? `Current page title: ${navigation.data.title}.` : '',
        'This is the same browser shown in the app side panel, not an external browser owned by the model runtime.',
        'This navigation is already complete for the current turn. Do not repeat it unless the page no longer matches.',
        'Continue every remaining part of the request—such as reading, inspecting, clicking, typing, or scrolling—through the Cortex Internal Browser API.',
      ].filter(Boolean).join('\n')
    : '';
  const browserMemory = [
    'Cortex internal browser context:',
    'The user is working with an AI assistant inside Cortex. Treat the browser state below as attached UI state from this app. If the user asks to open, access, navigate, inspect, modify, or adjust something in "your internal browser", they mean this Cortex internal browser.',
    browserAction,
    multiSource
      ? 'This request names multiple browser sources. Cortex deliberately preserved the current tab instead of pre-navigating to the first source. Plan the research explicitly, prefer new tabs for additional sources, and restore or retain the user\'s original active page.'
      : '',
    contextText,
    'When the user says "this", "that component", "the selected component", or asks to modify/adjust something visible in the browser, resolve that reference to the selected browser element(s) above. Use the URL, selector, visible text, attributes, bounds, and HTML to identify the exact page element or app component. If code changes are requested, make the change for that selected browser target.',
    macroText,
  ].filter(Boolean).join('\n\n');
  const navigationResult = navigated
    ? {
        url: String(navigation?.data?.url || target || ''),
        ...(typeof navigation?.data?.title === 'string' && navigation.data.title
          ? { title: navigation.data.title }
          : {}),
      }
    : undefined;
  return { browserMemory: bounded(browserMemory), navigated, actsOnBrowser, multiSource, navigation: navigationResult };
}
