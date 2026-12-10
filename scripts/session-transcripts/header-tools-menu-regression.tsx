import React from 'react';
import { createRoot } from 'react-dom/client';
import { SessionHeader } from '@/components/session-workspace/SessionHeader';
import en from '@/messages/en.json';
import vi from '@/messages/vi.json';
import fr from '@/messages/fr.json';

const wait = (milliseconds = 0) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

export async function verifyHeaderToolsMenu(assertions: string[]): Promise<void> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let primaryCalls = 0;
  let secondaryCalls = 0;

  const primary = (showPrimary = true) => <>
    {showPrimary ? <button
      type="button"
      className="browser-quick-btn active"
      aria-pressed="true"
      title="Browser"
      onClick={() => { primaryCalls += 1; }}
    >Browser</button> : null}
    <button type="button" className="browser-quick-btn active" hidden title="Hidden active">Hidden</button>
    <button type="button" className="browser-quick-btn active" disabled title="Disabled active">Disabled</button>
    <details>
      <summary title="Background tasks">Background tasks</summary>
      <div className="header-tools-nested-fixture" role="dialog" aria-label="Background tasks"><button type="button">Nested action</button></div>
    </details>
  </>;
  const secondary = <button
    type="button"
    className="browser-quick-btn"
    title="Usage"
    onClick={() => { secondaryCalls += 1; }}
  >Usage</button>;
  const render = (showPrimary = true, showActions = true) => root.render(
    <div id="main" data-chat-surface="workspace" style={{ width: '100vw' }}>
      <style>{'body{margin:0}#chat-header{display:flex;width:100vw;box-sizing:border-box}#chat-header-text{flex:1}#chat-header-actions{margin-left:auto}.header-tools-nested-fixture{position:absolute;width:min(420px,calc(100vw - 32px));}'}</style>
      <SessionHeader
        badgeClassName="source-badge local"
        badgeLabel="CLI"
        title="Header tools fixture"
        headerStatusActions={<span data-header-status role="status">Goal active</span>}
        headerActions={showActions ? primary(showPrimary) : undefined}
        headerMoreActions={showActions ? secondary : undefined}
      />
    </div>,
  );

  try {
    render();
    await wait(60);
    const actions = host.querySelector<HTMLElement>('#chat-header-actions');
    assert(actions, 'session header actions did not render');
    assert(actions.querySelector('[data-header-status]'), 'passive header status moved into the tools popover');
    const actionableRoots = Array.from(actions.children).filter((child) => child.querySelector('button, summary, a[href], [role="button"]'));
    assert(actionableRoots.length === 1, `expected one top-level actionable header root, got ${actionableRoots.length}`);

    const trigger = actions.querySelector<HTMLButtonElement>('button[aria-label^="Session tools"]');
    assert(trigger, 'Session tools trigger did not render');
    assert(trigger.getAttribute('aria-haspopup') === 'dialog', 'Session tools trigger has the wrong popup semantics');
    assert(trigger.getAttribute('aria-expanded') === 'false', 'Session tools started open');
    assert(actions.querySelector('[data-header-tools-count]')?.textContent === '1', 'active top-level count was not rendered');
    assert(trigger.getAttribute('aria-label')?.includes('1 active tools'), 'trigger accessible name omitted the active count');

    trigger.click();
    await wait(40);
    assert(trigger.getAttribute('aria-expanded') === 'true', 'Session tools did not open');
    const panel = actions.querySelector<HTMLElement>('[role="dialog"][aria-label="Session tools"]');
    assert(panel && !panel.hidden, 'Session tools panel is unavailable');
    assert(panel.textContent?.includes('Tools') && panel.textContent.includes('More actions'), 'tool groups are missing');
    const browser = panel.querySelector<HTMLButtonElement>('button[title="Browser"]');
    assert(document.activeElement === browser, 'opening Session tools did not focus the first top-level action');

    browser?.click();
    await wait(20);
    assert(primaryCalls === 1 && trigger.getAttribute('aria-expanded') === 'false', 'ordinary tool selection did not invoke once and close');

    trigger.click();
    await wait(30);
    const summary = panel.querySelector<HTMLElement>('summary[title="Background tasks"]');
    summary?.click();
    await wait(20);
    assert(trigger.getAttribute('aria-expanded') === 'true', 'details trigger incorrectly closed Session tools');
    const nested = panel.querySelector<HTMLButtonElement>('[role="dialog"]:not([data-header-tools-panel]) button');
    nested?.focus();
    nested?.click();
    await wait(20);
    assert(trigger.getAttribute('aria-expanded') === 'true', 'nested dialog action closed Session tools');
    assert(document.activeElement === nested, `nested dialog action lost focus to ${(document.activeElement as HTMLElement | null)?.tagName || 'nothing'}`);

    document.documentElement.dataset.cortexTitlebar = 'integrated-macos';
    for (const width of [900, 680, 360]) {
      window.resizeTo(width, 700);
      await wait(40);
      for (const theme of ['dark', 'light']) {
        document.documentElement.classList.toggle('theme-light', theme === 'light');
        for (const scale of [1, 1.08, 1.3]) {
          document.documentElement.style.setProperty('--font-scale', String(scale));
          await wait(20);
          const panelRect = panel.getBoundingClientRect();
          const nestedRect = nested!.closest<HTMLElement>('[role="dialog"]')!.getBoundingClientRect();
          const headerRect = actions.closest('#chat-header')!.getBoundingClientRect();
          const triggerRect = trigger.getBoundingClientRect();
          assert(panelRect.left >= 0 && panelRect.right <= window.innerWidth + 1, `hub overflowed at ${width}/${theme}/${scale}: ${JSON.stringify({ innerWidth: window.innerWidth, header: { left: headerRect.left, right: headerRect.right, width: headerRect.width }, trigger: { left: triggerRect.left, right: triggerRect.right }, panel: { left: panelRect.left, right: panelRect.right } })}`);
          assert(nestedRect.width > 0 && nestedRect.height > 0, `nested panel did not render at ${width}/${theme}/${scale}`);
          assert(nestedRect.left >= panelRect.left - 1 && nestedRect.right <= panelRect.right + 1, `nested panel escaped the hub at ${width}/${theme}/${scale}: ${JSON.stringify({ panel: { left: panelRect.left, right: panelRect.right }, nested: { left: nestedRect.left, right: nestedRect.right } })}`);
          assert(document.body.scrollWidth <= document.body.clientWidth + 1, `body overflowed at ${width}/${theme}/${scale}`);
        }
      }
    }

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await wait(30);
    assert(trigger.getAttribute('aria-expanded') === 'false' && document.activeElement === trigger, 'Escape did not close and restore trigger focus');

    trigger.click();
    await wait(30);
    render(false, true);
    await wait(50);
    assert(panel.querySelector('[title="Browser"]') === null, 'conditional primary action survived rerender');
    assert(actions.querySelector('[data-header-tools-count]') === null, 'active count survived removal of the active action');
    assert(document.activeElement === summary || document.activeElement === panel.querySelector('[title="Usage"]'), 'conditional removal stranded focus');
    const usage = panel.querySelector<HTMLButtonElement>('button[title="Usage"]');
    usage?.click();
    await wait(20);
    assert(secondaryCalls === 1 && trigger.getAttribute('aria-expanded') === 'false', 'secondary action did not invoke once and close');

    trigger.click();
    await wait(20);
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    await wait(20);
    assert(trigger.getAttribute('aria-expanded') === 'false', 'outside click did not close Session tools');

    render(true, false);
    await wait(40);
    assert(getComputedStyle(trigger.parentElement!).display === 'none', 'empty Session tools trigger remained visible');

    for (const [locale, messages] of Object.entries({ en, vi, fr })) {
      const workspace = messages.sessionWorkspace as Record<string, string>;
      assert(workspace.sessionTools && workspace.toolsGroup && workspace.activeTools, `${locale} Session tools messages are incomplete`);
    }
    assertions.push('one Session tools trigger groups all actions, preserves nested controls, restores focus and tracks conditional active state');
  } finally {
    root.unmount();
    host.remove();
  }
}
