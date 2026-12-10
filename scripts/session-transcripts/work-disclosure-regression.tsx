import React from 'react';
import { createRoot } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import { ChatShell } from '@/components/chat/ChatShell';
import { NativeViewOcclusionProvider } from '@/components/NativeViewOcclusion';
import type { ChatMessage } from '@/lib/types';
import { clearLiveTurnTail, liveTurnTailSnapshot, moveLiveTurnTail, publishLiveTurnTail } from '@/lib/live-turn-tail';
import en from '@/messages/en.json';
import vi from '@/messages/vi.json';
import fr from '@/messages/fr.json';
import { groupToolActivity } from '@/components/chat/work/groupToolActivity';
import ComposerQuota from '@/components/composer-quota/ComposerQuota';
import { verifyLiveThinkingRenderer } from './live-thinking-regression';

const wait = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));
function check(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }
const user: ChatMessage = { role: 'user', text: 'Inspect the implementation', timestamp: 1_000 };
const work: ChatMessage[] = [
  { role: 'assistant', phase: 'commentary', text: 'PROGRESS_ALPHA', timestamp: 2_000 },
  { role: 'assistant', text: '', thinking: 'REASONING_ALPHA\n\nI will inspect the input before changing it.\n\nREASONING_ALPHA_END', timestamp: 3_000 },
  { role: 'assistant', text: '', toolUses: [
    { name: 'Bash', input: { command: 'echo TOOL_ALPHA_PAYLOAD', description: 'TOOL_ALPHA_DESCRIPTION' } },
    { name: 'Bash', input: { command: 'echo TOOL_SECOND_PAYLOAD', description: 'TOOL_SECOND_DESCRIPTION' } },
  ], timestamp: 4_000 },
  { role: 'assistant', phase: 'commentary', text: 'PROGRESS_BETA', thinking: 'REASONING_BETA', timestamp: 5_000 },
  { role: 'assistant', text: '', toolUses: [{ name: 'Read', input: { file_path: '/fixture/TOOL_BETA_PAYLOAD.ts' } }], timestamp: 6_000 },
];
const final: ChatMessage = { role: 'assistant', phase: 'final_answer', text: 'FINAL_VISIBLE_RESULT', timestamp: 10_000 };

export async function verifyReasoningFirstWork(assertions: string[]) {
  const key = 'codex:work-disclosure-fixture';
  const originalFetch = window.fetch;
  const originalClass = document.documentElement.className;
  const originalStyle = document.documentElement.getAttribute('style');
  window.fetch = async (input) => String(input).includes('/subagents?provider=codex')
    ? Response.json({ subagents: [{
        id: 'stale-child-fixture', provider: 'codex', name: 'stale-child-fixture', label: 'STALE_CHILD_LABEL',
        status: 'running', startedAt: new Date(1_000).toISOString(), taskEncrypted: true,
      }] })
    : String(input).includes('/api/usage/quota/live?provider=codex')
      ? Response.json({ provider: 'codex', quota: {
          asOf: new Date().toISOString(), stale: false, source: 'live',
          primary: { usedPercent: 20, windowMinutes: 300, resetsAt: Date.now() / 1000 + 3600 },
        } })
    : Response.json({});
  const sheet = document.createElement('link'); sheet.rel = 'stylesheet'; sheet.href = 'globals.css';
  await new Promise<void>((resolve, reject) => { sheet.onload = () => resolve(); sheet.onerror = () => reject(new Error('Missing chat styles')); document.head.append(sheet); });
  const host = document.createElement('div'); host.style.cssText = 'width:760px;max-width:100%;height:620px;display:flex'; document.body.append(host);
  const root = createRoot(host);
  let compactCalls = 0;
  const render = (messages: ChatMessage[], active: boolean, options: { locale?: 'en' | 'vi' | 'fr'; external?: boolean; goal?: boolean; approval?: boolean; compact?: boolean } = {}) => {
    const locale = options.locale || 'en';
    root.render(<NextIntlClientProvider locale={locale} messages={{ en, vi, fr }[locale]} timeZone="UTC">
      <NativeViewOcclusionProvider><ChatShell title="Work display" meta="Fixture" source="local" provider="codex"
        messages={messages} loading={false} error={null} conversationKey={key}
        voiceSlug="work-disclosure-fixture" voiceSessionId="stale-registry-session"
        contextUsage={{ used: 25_000, limit: 100_000, source: 'provider', canCompact: options.compact !== false,
          onCompact: options.compact === false ? undefined : () => { compactCalls++; } }}
        composerFooter={<ComposerQuota provider="codex" model="gpt-6-sol" responding={active} />}
        onSendMessage={async () => {}}
        responding={active && !options.external} observingExternalTurn={active && !!options.external}
        goalLiveStatus={options.goal ? { status: active ? 'active' : 'achieved', condition: 'Inspect the implementation' } : undefined}
        pendingApproval={options.approval ? { kind: 'command', title: 'APPROVAL_MUST_STAY_VISIBLE', command: 'fixture command' } : null}
        onApprovalDecision={() => {}} />
      </NativeViewOcclusionProvider>
    </NextIntlClientProvider>);
  };
  const toolButtons = () => Array.from(host.querySelectorAll<HTMLButtonElement>('.tool-header'));
  const groupButtons = () => Array.from(host.querySelectorAll<HTMLButtonElement>('[data-tool-group-toggle]'));
  const assertClosedGroups = () => {
    check(groupButtons().length === 2, 'Tools must form one row per uninterrupted cluster');
    check(groupButtons().every((button) => button.getAttribute('aria-expanded') === 'false'), 'Tool group opened without user intent');
    check(toolButtons().length === 0 && !host.querySelector('.tool-body'), 'Collapsed group mounted individual tool cards');
    check(!host.textContent?.includes('TOOL_ALPHA_DESCRIPTION'), 'Earlier tool descriptions should stay inside the group');
    check(host.querySelector('[data-tool-group-progress]')?.textContent === 'TOOL_SECOND_DESCRIPTION', 'Latest tool progress must remain visible above the collapsed group');
  };
  const assertProse = () => {
    check(host.querySelectorAll('[data-reasoning-text]').length === 2, 'Reasoning must be visible without a second click');
    check(host.textContent?.includes('REASONING_ALPHA_END') && host.textContent.includes('REASONING_BETA'), 'Earlier reasoning disappeared when the agent moved to another step');
    check(!host.querySelector('.thinking-toggle'), 'Reasoning retains a redundant collapsed wrapper');
    const text = host.querySelector('.turn-activity-timeline')!.textContent!;
    const ordered = ['PROGRESS_ALPHA', 'REASONING_ALPHA', '2 tool calls', 'PROGRESS_BETA', 'REASONING_BETA', '1 tool call'];
    check(ordered.every((value, index) => index === 0 || text.indexOf(value) > text.indexOf(ordered[index - 1])), 'Work events were regrouped out of chronological order');
  };

  try {
    await verifyLiveThinkingRenderer(assertions);
    render([user, ...work], true, { external: true, approval: true }); await wait();
    const context = host.querySelector<HTMLElement>('.context-window-progress');
    const metrics = host.querySelector<HTMLElement>('.composer-session-metrics');
    const quota = host.querySelector<HTMLElement>('[data-composer-quota="codex"]');
    check(context && metrics && quota, 'Context and quota did not render together in the composer footer');
    check(!host.querySelector('#chat-header .context-window-progress'), 'Context remained in the session header');
    check(metrics.contains(context) && metrics.contains(quota)
      && !!(context.compareDocumentPosition(quota) & Node.DOCUMENT_POSITION_FOLLOWING), 'Composer footer order must be Context then Quota');
    check(!context.querySelector('.context-window-label, .context-window-count, .context-window-track'), 'Context still renders inline text or a linear bar');
    const contextButton = context.querySelector<HTMLButtonElement>('.context-window-compact');
    const contextTooltip = context.querySelector<HTMLElement>('[role="tooltip"]');
    const ringFill = context.querySelector<SVGCircleElement>('.context-window-ring-fill');
    check(contextButton && contextTooltip && ringFill?.getAttribute('stroke-dashoffset') === '75', 'Context circular progress did not represent 25%');
    check(getComputedStyle(contextTooltip).visibility === 'hidden', 'Context tooltip is visible without hover or focus');
    contextButton.focus(); await wait();
    check(document.activeElement === contextButton && context.matches(':focus-within'),
      `Context focus fixture did not acquire focus: ${JSON.stringify({ disabled: contextButton.disabled, focused: document.hasFocus(), active: document.activeElement?.outerHTML.slice(0, 300) })}`);
    check(getComputedStyle(contextTooltip).visibility === 'visible',
      `Context tooltip stayed hidden on focus: ${JSON.stringify({ text: contextTooltip.textContent, style: getComputedStyle(contextTooltip).visibility })}`);
    check(contextTooltip.textContent?.includes((25_000).toLocaleString())
      && contextTooltip.textContent.includes((100_000).toLocaleString()), 'Context tooltip did not reveal localized token details on focus');
    contextButton.blur(); await wait();
    contextButton.click(); await wait();
    check(compactCalls === 1, 'Moving Context disconnected its compression control');
    render([user, ...work], true, { external: true, approval: true, compact: false }); await wait();
    const passiveContext = host.querySelector<HTMLElement>('.context-window-indicator[role="progressbar"]');
    check(passiveContext?.getAttribute('aria-valuenow') === '25', 'Read-only Context circle lacks progressbar semantics');
    render([user, ...work], true, { external: true, approval: true }); await wait();
    check(host.querySelector('[role="status"] [aria-label^="STALE_CHILD_LABEL:"]'), 'Active parent turn did not show its running sub-agent');
    check(!host.querySelector('.turn-activity-toggle'), 'Live reasoning is hidden behind the whole-turn toggle');
    assertProse(); assertClosedGroups();
    check(host.textContent?.includes('APPROVAL_MUST_STAY_VISIBLE'), 'Approval became hidden with tool details');
    const firstGroup = groupButtons()[0]; firstGroup.click(); await wait();
    check(toolButtons().length === 2 && toolButtons().every((button) => button.getAttribute('aria-expanded') === 'false'), 'Opening a group must expose tools without auto-opening their payloads');
    const firstTool = toolButtons()[0]; firstTool.click(); await wait();
    check(host.querySelector('.tool-body pre')?.textContent?.includes('TOOL_ALPHA_PAYLOAD'), 'User cannot inspect the shell payload');
    const update = work.map((message, index) => index === 2 ? { ...message, toolUses: [
      ...message.toolUses!, { name: 'Bash', input: { command: 'echo TOOL_APPENDED_PAYLOAD' } },
    ] } : message);
    render([user, ...update, { role: 'assistant', phase: 'commentary', text: 'NEXT_STREAMED_TEXT' }], true, { external: true }); await wait();
    check(toolButtons()[0] === firstTool && firstTool.getAttribute('aria-expanded') === 'true', 'Streaming remounted or auto-closed a user-expanded tool');
    check(groupButtons()[0] === firstGroup && firstGroup.textContent?.includes('3 tool calls'), 'Appending a tool remounted the group or failed to update its count');
    check(toolButtons()[2].getAttribute('aria-expanded') === 'false' && groupButtons()[1].getAttribute('aria-expanded') === 'false', 'Streaming auto-opened another tool or group');

    render([user, ...work, final], false); await wait();
    check(!host.querySelector('[role="status"] [aria-label^="STALE_CHILD_LABEL:"]'), 'Terminal parent turn kept a stale running sub-agent strip visible');
    const outer = host.querySelector<HTMLButtonElement>('.turn-activity-toggle')!;
    check(outer && outer.getAttribute('aria-expanded') === 'false', 'Completion did not collapse the whole process');
    check(host.querySelector('.assistant-turn-final')?.textContent === 'FINAL_VISIBLE_RESULT', 'Final result was hidden or duplicated into the process');
    check(!host.querySelector('[data-reasoning-text]') && !host.querySelector('.tool-use'), 'Completed work remains expanded');
    outer.click(); await wait(); assertProse(); assertClosedGroups();
    groupButtons()[0].click(); await wait(); toolButtons()[0].click(); await wait();
    outer.click(); await wait(); outer.click(); await wait(); assertClosedGroups();

    const coordination = (kind: NonNullable<ChatMessage['subagentEvent']>['kind'], at: number): ChatMessage => ({
      role: 'assistant', text: '', phase: 'subagent_event', timestamp: at,
      subagentEvent: { kind, agentId: 'child-fixture', text: '' },
    });
    const coordinatedTurn = [
      user,
      work[0], coordination('spawned', 2_500), work[2],
      coordination('waiting', 4_500), work[3], coordination('message_received', 5_500),
      work[4], coordination('completed', 7_000),
    ];
    render(coordinatedTurn, true); await wait();
    check(host.querySelectorAll('.turn-activity').length === 1, 'Invisible sub-agent events split one active work disclosure');
    render([...coordinatedTurn, final], false); await wait();
    check(host.querySelectorAll('.msg.assistant').length === 1, 'Invisible sub-agent events split one completed assistant turn');
    check(host.querySelectorAll('.turn-activity-toggle').length === 1, 'Completed coordinated work rendered multiple Worked disclosures');
    const coordinatedToggle = host.querySelector<HTMLButtonElement>('.turn-activity-toggle')!;
    check(coordinatedToggle.getAttribute('aria-expanded') === 'false', 'Completed coordinated work did not start collapsed');
    check(host.querySelector('.assistant-turn-final')?.textContent === 'FINAL_VISIBLE_RESULT', 'Sub-agent coordination displaced the parent final answer');
    coordinatedToggle.click(); await wait();
    assertClosedGroups();
    check(host.textContent?.includes('PROGRESS_ALPHA') && host.textContent.includes('PROGRESS_BETA'), 'Collapsed coordinated work lost progress activity');

    const childFallback: ChatMessage = {
      role: 'assistant', text: '', phase: 'subagent_event', timestamp: 12_000,
      subagentEvent: { kind: 'completed', agentId: 'child-fixture', text: '', result: 'CHILD_FINAL_FALLBACK' },
    };
    render([user, childFallback], false); await wait();
    check(host.querySelectorAll('.msg.assistant').length === 1, 'Child-only final fallback rendered more than once');
    check(host.textContent?.includes('CHILD_FINAL_FALLBACK'), 'Child-only final fallback disappeared while grouping coordination');

    // Plain (non-collapsed) rows keep their true source index across a skipped
    // coordination event: data-message-index drives anchors, rewind and fork.
    // A scheduled-task chip keeps the turn out of the collapsed disclosure, so each
    // message renders as its own row.
    const plainA: ChatMessage = {
      role: 'assistant', text: 'PLAIN_ALPHA', timestamp: 13_000,
      schedule: { id: 'sched-fixture', owner: 'chatgpt', title: 'Fixture task', prompt: 'p', schedule: 'FREQ=DAILY', isEnabled: true },
    };
    const plainB: ChatMessage = { role: 'assistant', text: 'PLAIN_BETA', timestamp: 14_000 };
    render([user, plainA, coordination('spawned', 13_500), plainB], false); await wait();
    const plainIndexes = [...host.querySelectorAll<HTMLElement>('.msg.assistant')].map((row) => row.dataset.messageIndex);
    check(plainIndexes.join(',') === '1,3', `Skipped coordination shifted message indexes: ${plainIndexes.join(',')}`);

    // An interrupted-turn marker after coordination still shows its notice and
    // is not folded into the turn.
    render([user, work[0], coordination('spawned', 2_500), { role: 'assistant', text: '', phase: 'turn_interrupted', timestamp: 3_000 }], false); await wait();
    check(host.querySelectorAll('.msg.assistant').length >= 1 && /interrupted/i.test(host.textContent || ''), 'Interrupted-turn notice disappeared after coordination events');

    // Muse can emit review/tool work after its last answer. Completion still
    // folds all work above that final, and reopening exposes the trailing call.
    const museReview: ChatMessage = { role: 'assistant', text: '', toolUses: [{ name: 'read_file', input: { path: 'MUSE_TRAILING_TOOL' } }], timestamp: 11_000 };
    render([user, ...work, final, museReview], false); await wait();
    const completedToggle = host.querySelector<HTMLButtonElement>('.turn-activity-toggle')!;
    if (completedToggle.getAttribute('aria-expanded') === 'true') { completedToggle.click(); await wait(); }
    check(host.querySelector('.assistant-turn-final')?.textContent === 'FINAL_VISIBLE_RESULT', 'Trailing Muse work replaced the final answer');
    check(!host.querySelector('.tool-use') && !host.querySelector('.active-turn-tail'), 'Completed Muse tools leaked below the final answer');
    completedToggle.click(); await wait();
    check(groupButtons().length === 2 && groupButtons().at(-1)?.textContent?.includes('2 tool calls'), 'Trailing Muse tool is missing from the work disclosure');
    groupButtons().at(-1)!.click(); await wait();
    check(toolButtons().at(-1)?.textContent?.includes('read_file'), 'Trailing Muse call cannot be inspected inside the tool group');

    // A finished turn keeps MCP-UI pages visible while collapsed, and opening it
    // puts the tool calls above them instead of below every page.
    const uiWork: ChatMessage = { role: 'assistant', text: '', toolUses: [{ name: 'mcp__travel__search', input: { q: 'MCP_UI_TOOL' }, ui: { id: 'fixture', uri: 'ui://travel/dates/fixture' } }], timestamp: 6_500 };
    render([user, uiWork, final], false); await wait();
    const uiToggle = host.querySelector<HTMLButtonElement>('.turn-activity-toggle')!;
    if (uiToggle.getAttribute('aria-expanded') === 'true') { uiToggle.click(); await wait(); }
    check(host.querySelector('.turn-activity .turn-activity-ui iframe'), 'Collapsed finished turn hid its MCP-UI page');
    uiToggle.click(); await wait();
    const uiTimeline = host.querySelector('.turn-activity-timeline'); const uiPage = host.querySelector('.turn-activity .turn-activity-ui');
    check(uiTimeline && uiPage && (uiTimeline.compareDocumentPosition(uiPage) & Node.DOCUMENT_POSITION_FOLLOWING), 'Tool calls are buried below the MCP-UI pages of a finished turn');
    check(uiPage && (uiPage.compareDocumentPosition(host.querySelector('.assistant-turn-final')!) & Node.DOCUMENT_POSITION_FOLLOWING), 'The final answer moved above the MCP-UI page of a finished turn');

    // While live the page follows the tool that returned it, so text streamed
    // after the call stays below the page, the order the finished turn keeps.
    render([user, uiWork, { role: 'assistant', phase: 'commentary', text: 'LIVE_AFTER_UI', timestamp: 7_000 }], true, { external: true }); await wait(300);
    const livePage = host.querySelector('.turn-activity-timeline .turn-activity-ui');
    const liveTexts = document.createTreeWalker(host, NodeFilter.SHOW_TEXT); let liveAfter: Node | null = null;
    while (liveTexts.nextNode()) if (liveTexts.currentNode.textContent?.includes('LIVE_AFTER')) { liveAfter = liveTexts.currentNode; break; }
    check(livePage && liveAfter && (livePage.compareDocumentPosition(liveAfter) & Node.DOCUMENT_POSITION_FOLLOWING), 'Live text streamed after a tool rendered above its MCP-UI page');
    check(host.querySelectorAll('.turn-activity-ui iframe').length === 1, 'A live MCP-UI page rendered twice');

    // Exercise the owned stream's draft-adoption publication. Transferring its
    // pending tail is synchronous even when a hidden test window has no frame.
    render([user], true, { goal: true });
    await wait();
    publishLiveTurnTail(`${key}:draft`, work);
    moveLiveTurnTail(`${key}:draft`, key);
    await wait(100);
    for (let i = 0; i < 20 && !host.querySelector('.active-turn-tail [data-reasoning-text]'); i++) await wait(25);
    check(host.querySelector('.active-turn-tail [data-reasoning-text]'), `Owned live-tail reasoning is hidden: ${JSON.stringify({ messages: liveTurnTailSnapshot(key).messages.length, visibility: document.visibilityState, tail: host.querySelector('.active-turn-tail')?.textContent?.slice(0, 200), body: host.querySelector('#chat-body')?.textContent?.slice(0, 200) })}`);
    assertProse(); assertClosedGroups();
    clearLiveTurnTail(key); render([user, ...work, final], false, { goal: true }); await wait();
    check(host.querySelector('.turn-activity-toggle')?.getAttribute('aria-expanded') === 'false', 'Goal completion retained expanded work');
    check(!host.querySelector('.active-turn-tail'), 'Terminal commit left a duplicate live process');

    let layouts = 0;
    for (const locale of ['en', 'vi', 'fr'] as const) for (const light of [false, true]) for (const scale of [1, 1.08, 1.3]) for (const width of [300, 680]) {
      document.documentElement.classList.toggle('theme-light', light);
      document.documentElement.style.setProperty('--font-scale', String(scale));
      host.style.width = `${width}px`;
      render([user, ...work], true, { locale, external: true }); await wait(25);
      assertClosedGroups();
      const body = host.querySelector<HTMLElement>('#chat-body')!;
      check(body.scrollWidth <= body.clientWidth + 1, `Live work overflows at ${locale}/${light}/${scale}/${width}`);
      const footerMetrics = host.querySelector<HTMLElement>('.composer-session-metrics')!;
      check(footerMetrics.scrollWidth <= footerMetrics.clientWidth + 1, `Context/quota footer overflows at ${locale}/${light}/${scale}/${width}`);
      check(groupButtons().every((button) => button.getBoundingClientRect().height / scale <= 44), 'Collapsed groups take more than one compact row');
      layouts++;
    }
    render([user, { ...work[1], thinking: Array.from({ length: 60 }, (_, index) => `Reasoning line ${index}`).join('\n\n') }], true); await wait();
    const reasoning = host.querySelector<HTMLElement>('[data-reasoning-text]')!;
    check(reasoning.textContent?.includes('Reasoning line 59') && reasoning.clientHeight > 360, 'Long reasoning is clipped or placed behind an inner scroll area');

    const manyTools = Array.from({ length: 1000 }, (_, index) => ({ name: 'Bash', input: { command: `echo ${index}`, description: `Description ${index}` } }));
    render([user, work[1], { role: 'assistant', text: '', toolUses: manyTools }], true); await wait();
    check(groupButtons().length === 1 && groupButtons()[0].textContent?.includes('1,000'), 'A large tool burst did not reduce to a single counted row');
    check(toolButtons().length === 0 && host.querySelector('[data-tool-group-progress]')?.textContent === 'Description 999', 'Closed large group must show only its latest progress without mounting tool payloads');
    render([user, { role: 'assistant', text: '', toolUses: [
      { name: 'Read', input: { file_path: '/fixture/docs/README.md' } },
      { name: 'Bash', input: { command: 'ls', description: 'List repo root, docs, and read feature docs' } },
    ] }], true); await wait();
    check(groupButtons().length === 1 && host.textContent?.includes('List repo root, docs, and read feature docs'), 'Claude tool-only turn hides the update counted in its heading');
    check(!host.querySelector('[data-reasoning-text]'), 'Tool progress must not be relabeled as provider reasoning');
    const boundaries = groupToolActivity([
      { type: 'tool', tool: manyTools[0] }, { type: 'images', images: [] },
      { type: 'tool', tool: manyTools[1] }, { type: 'thinking', text: 'Keep order' },
      { type: 'tool', tool: manyTools[2] },
    ]);
    check(boundaries.map((item) => item.type === 'tools' ? 'tools' : item.entry.type).join(',') === 'tools,images,tools,thinking,tools', 'Grouping crossed an image/reasoning boundary');
    assertions.push(`reasoning-first live/external/goal turns preserve order, independent tool disclosure and completion reset; ${layouts} locale/theme/scale/width layouts`);
  } finally {
    clearLiveTurnTail(key); clearLiveTurnTail(`${key}:draft`); root.unmount(); host.remove(); sheet.remove(); window.fetch = originalFetch;
    document.documentElement.className = originalClass;
    if (originalStyle === null) document.documentElement.removeAttribute('style'); else document.documentElement.setAttribute('style', originalStyle);
  }
}
