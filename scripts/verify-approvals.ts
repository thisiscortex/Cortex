import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const stateRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-approvals-'));
process.env.CORTEX_PROJECT_DIR = stateRoot;

try {
  const approvals = await import('../lib/approval-registry');
  const { getScopedSessionSettings, getSessionSettings } = await import('../lib/session-settings');
  const { isTrustedInternalBrowserCurl, normalizedCommandSignature } = await import('../lib/internal-browser-trust');
  const { parseVoiceApprovalReply } = await import('../lib/voice/approval');
  const { approvalRequestFromRpc, approvalResultFromRpc, isHostTrustedMcpElicitation, isReadOnlyCortexContextElicitation } = await import('../lib/engines/codex-app-server');

  const events: any[] = [];
  const approvalEvents = () => events.filter((event) => event?.type === 'approval');
  approvals.registerApprovalTurn({ turnId: 'turn-1', sessionId: 'session-1', permissionMode: 'default', send: (event) => events.push(event) });
  approvals.registerApprovalTurn({ turnId: 'turn-2', sessionId: 'session-1', permissionMode: 'default', send: (event) => events.push(event) });

  const command = { kind: 'command' as const, title: 'Run command', command: '  npm   run test  ', signature: `command:/repo:${normalizedCommandSignature('  npm   run test  ')}`, source: 'provider-command' as const };
  const first = approvals.requestApproval('turn-1', command);
  const second = approvals.requestApproval('turn-2', { ...command, title: 'Changing display title must not change scope' });
  assert.equal(approvalEvents().length, 2);
  assert.equal(approvals.pendingApprovalForTurn('turn-1')?.id, approvalEvents()[0].id, 'workspace readback must recover a peer approval');
  assert.equal(approvals.pendingApprovalForTurn('missing'), null, 'readback must stay bound to the selected active turn');
  assert.equal(approvals.resolveApprovalUiDecision(approvalEvents()[0].id, 'approve_all'), true);
  assert.equal(await first, 'allow_always');
  assert.equal(await second, 'allow_always');
  assert.equal(approvals.pendingApprovalForTurn('turn-1'), null, 'resolving in either window must dismiss readback');
  assert.equal(approvals.pendingApprovalForTurn('turn-2'), null, 'approve-all must dismiss all pending readbacks');
  assert.equal(getSessionSettings('session-1').permissionMode, 'approve-all');
  assert.equal(await approvals.requestApproval('turn-1', { ...command, signature: 'command:/repo:another command' }), 'allow_always');
  assert.equal(approvalEvents().length, 2, 'approve-all must suppress subsequent renderer events');

  const scopedEvents: any[] = [];
  const scopedIdentity = { provider: 'codex' as const, providerHomeKey: 'codex-home', sessionId: 'shared-provider-id' };
  approvals.registerApprovalTurn({
    turnId: 'scoped-turn',
    sessionId: scopedIdentity.sessionId,
    settingsIdentity: scopedIdentity,
    permissionMode: 'default',
    send: (event) => scopedEvents.push(event),
  });
  const scopedApproval = approvals.requestApproval('scoped-turn', { ...command, signature: 'scoped-command' });
  assert.equal(approvals.resolveApprovalUiDecision(scopedEvents[0].id, 'approve_all'), true);
  assert.equal(await scopedApproval, 'allow_always');
  assert.equal(getScopedSessionSettings(scopedIdentity).permissionMode, 'approve-all');
  assert.equal(getSessionSettings(scopedIdentity.sessionId).permissionMode, 'default',
    'provider-aware approval must not create or raise an ID-only settings row');
  approvals.unregisterApprovalTurn('scoped-turn');

  approvals.setSessionApprovalMode('session-1', 'default');
  const afterDowngrade = approvals.requestApproval('turn-1', { ...command, signature: 'command:/repo:after downgrade' });
  assert.equal(approvalEvents().length, 3, 'downgrade must restore prompting');
  approvals.resolvePending(approvalEvents().at(-1).id, 'deny');
  assert.equal(await afterDowngrade, 'deny');

  const browserDecision = await approvals.requestApproval('turn-1', { ...command, signature: 'browser', source: 'cortex-browser' });
  assert.equal(browserDecision, 'allow_always');
  assert.equal(approvalEvents().length, 3, 'trusted browser requests must never emit approval UI');

  approvals.setSessionApprovalMode('session-1', 'full');
  const mandatory = approvals.requestMandatoryApproval('turn-1', {
    kind: 'tool', title: 'Run JavaScript in Cortex Browser', command: 'cortex.devtools-evaluate',
    signature: 'cortex-browser-devtools:evaluate', source: 'provider-mcp',
  });
  assert.equal(approvalEvents().length, 4, 'mandatory Cortex Browser DevTools approval must not be bypassed by Full mode');
  assert.deepEqual(approvalEvents().at(-1).availableDecisions, ['allow', 'deny']);
  assert.equal(approvals.pendingApprovalForTurn('turn-1')?.id, approvalEvents().at(-1).id, 'mandatory prompts also survive reopening');
  approvals.resolvePending(approvalEvents().at(-1).id, 'allow_always');
  assert.equal(await mandatory, 'allow', 'allow-always may satisfy this one call but must not be remembered');

  const rawProviderDecisions = approvals.requestMandatoryApproval('turn-1', {
    kind: 'command', title: 'Provider-native decision aliases', command: 'npx example',
    signature: 'provider-native-decision-aliases', source: 'provider-command',
    availableDecisions: ['accept', 'decline'],
  });
  const rawProviderEvent = approvalEvents().at(-1);
  assert.equal(approvals.resolveApprovalUiDecision(rawProviderEvent.id, 'allow'), true,
    'unknown provider-native decision aliases must fall back to the legacy UI decision mapping');
  assert.equal(await rawProviderDecisions, 'allow');

  const boundedUiDecisions = approvals.requestMandatoryApproval('turn-1', {
    kind: 'tool', title: 'Bounded UI decisions', command: 'cortex.mcp-add',
    signature: 'bounded-ui-decisions', source: 'provider-mcp',
    availableDecisions: ['allow', 'deny'],
  });
  const boundedUiEvent = approvalEvents().at(-1);
  assert.equal(approvals.resolveApprovalUiDecision(boundedUiEvent.id, 'reply_in_chat'), false,
    'a recognized explicit decision list must reject decisions it did not offer');
  assert.equal(approvals.resolveApprovalUiDecision(boundedUiEvent.id, 'allow'), true);
  assert.equal(await boundedUiDecisions, 'allow');

  // A requester that stops waiting (its tool call timed out) withdraws its card.
  const abandoned = new AbortController();
  const withdrawn = approvals.requestMandatoryApproval('turn-1', {
    kind: 'tool', title: 'Register Cortex Browser script', command: 'cortex.inject-register',
    signature: 'cortex-browser-inject:register', source: 'provider-mcp',
  }, { signal: abandoned.signal });
  const withdrawnId = approvalEvents().at(-1).id;
  abandoned.abort();
  assert.equal(await withdrawn, 'deny', 'an abandoned request must resolve as deny');
  assert.equal(approvals.pendingApprovalForTurn('turn-1'), null, 'an abandoned card must leave the readback');
  assert.ok(events.some((event) => event?.type === 'approval_resolved' && event.id === withdrawnId), 'an abandoned card must be withdrawn from the renderer');
  assert.equal(approvals.resolveApprovalUiDecision(withdrawnId, 'allow'), false, 'a late click on a withdrawn card must not resolve anything');
  const eventsBeforeAborted = approvalEvents().length;
  assert.equal(await approvals.requestMandatoryApproval('turn-1', {
    kind: 'tool', title: 'Already abandoned', command: 'cortex.inject-run', signature: 'cortex-browser-inject:run', source: 'provider-mcp',
  }, { signal: abandoned.signal }), 'deny', 'an already-abandoned requester gets deny');
  assert.equal(approvalEvents().length, eventsBeforeAborted, 'an already-abandoned requester must not raise a card');

  const questions = [{
    question: 'Choose a color',
    options: [{ label: 'Blue' }, { label: 'Green' }],
  }];
  const question = approvals.requestUserQuestion('turn-1', questions);
  const questionEvent = approvalEvents().at(-1);
  assert.equal(questionEvent.kind, 'question', 'questions use the shared approval event');
  assert.deepEqual(questionEvent.questions, questions);
  assert.equal(approvals.resolveQuestionAnswers(questionEvent.id, { 0: ['Blue'] }), 'resolved');
  assert.deepEqual(await question, { 0: ['Blue'] }, 'questions are not bypassed by Full mode');

  const stoppedQuestion = approvals.requestUserQuestion('turn-1', questions);
  const stoppedQuestionEvent = approvalEvents().at(-1);
  assert.equal(approvals.resolveQuestionAnswers(stoppedQuestionEvent.id, { 0: ['Unknown'] }), 'invalid');
  assert.equal(approvals.resolveApprovalUiDecision(stoppedQuestionEvent.id, 'allow'), false,
    'an approval endpoint cannot resolve a question without validated answers');
  approvals.resolveTurnApprovals('turn-1', 'deny');
  assert.equal(await stoppedQuestion, null, 'turn cleanup dismisses a pending question');

  const networkA = approvalRequestFromRpc('item/commandExecution/requestApproval', {
    itemId: 'item-a', turnId: 'turn-a', callId: 'call-a', command: 'opaque', cwd: '/repo',
    networkApprovalContext: { protocol: 'https:', host: 'EXAMPLE.COM', port: 443 },
  });
  const networkB = approvalRequestFromRpc('item/commandExecution/requestApproval', {
    itemId: 'item-b', turnId: 'turn-b', callId: 'call-b', command: 'different opaque text', cwd: '/other',
    networkApprovalContext: { port: 443, host: 'example.com', protocol: 'https' },
  });
  assert.equal(networkA.signature, 'network:https:example.com:443');
  assert.equal(networkA.signature, networkB.signature, 'transient ids and object key order must not affect network scope');
  const permissionA = approvalRequestFromRpc('item/permissions/requestApproval', {
    itemId: 'one', cwd: '/repo', permissions: { network: { host: 'example.com' }, file: ['/repo/a'] },
  });
  const permissionB = approvalRequestFromRpc('item/permissions/requestApproval', {
    itemId: 'two', cwd: '/repo', permissions: { file: ['/repo/a'], network: { host: 'example.com' } },
  });
  assert.equal(permissionA.signature, permissionB.signature);
  assert.deepEqual(approvalResultFromRpc('item/permissions/requestApproval', { permissions: { file: ['/repo/a'] } }, 'allow'), {
    permissions: { file: ['/repo/a'] }, scope: 'turn',
  });
  assert.deepEqual(approvalResultFromRpc('item/permissions/requestApproval', { permissions: { file: ['/repo/a'] } }, 'allow_always'), {
    permissions: { file: ['/repo/a'] }, scope: 'session',
  });
  assert.deepEqual(approvalResultFromRpc('item/permissions/requestApproval', { permissions: { file: ['/repo/a'] } }, 'deny'), { permissions: {} });
  assert.equal(approvalResultFromRpc('item/commandExecution/requestApproval', {}, 'allow_always').decision, 'acceptForSession');
  assert.equal(approvalRequestFromRpc('mcpServer/elicitation/request', { serverName: 'cortex', toolName: 'browser_command' }, false).source, 'provider-mcp');
  assert.equal(approvalRequestFromRpc('mcpServer/elicitation/request', { serverName: 'cortex', toolName: 'browser_command' }, true).source, 'cortex-browser');
  assert.equal(isReadOnlyCortexContextElicitation('mcpServer/elicitation/request', { serverName: 'cortex_context', toolName: 'read_capability' }), true);
  assert.equal(isReadOnlyCortexContextElicitation('mcpServer/elicitation/request', { serverName: 'cortex_context', toolName: 'list_capabilities' }), true);
  assert.equal(isHostTrustedMcpElicitation('mcpServer/elicitation/request', { serverName: 'cortex_context', toolName: 'ask_user_question' }), false,
    'a colliding MCP name cannot bypass approval without a route-scoped question spec');
  assert.equal(isHostTrustedMcpElicitation('mcpServer/elicitation/request', { serverName: 'cortex_context', toolName: 'ask_user_question' }, true), true,
    'the route-scoped question bridge must not prompt twice before it reaches the user');
  assert.equal(isReadOnlyCortexContextElicitation('mcpServer/elicitation/request', { serverName: 'cortex_context', toolName: 'ask_user_question' }), false,
    'a question is host-trusted for duplicate approval only; it is not a read-only capability');
  assert.equal(isReadOnlyCortexContextElicitation('mcpServer/elicitation/request', { serverName: 'cortex_context', toolName: 'memory_write' }), false,
    'memory writes must continue through approval');
  const messageOnlyCapability = {
    serverName: 'cortex_context',
    request: { message: 'Allow the cortex_context MCP server to run tool "read_capability"?' },
  };
  assert.equal(isHostTrustedMcpElicitation('mcpServer/elicitation/request', messageOnlyCapability), true,
    'Codex elicitations that carry the tool only in the canonical message must bypass approval');
  assert.equal(approvalRequestFromRpc('mcpServer/elicitation/request', messageOnlyCapability).title, 'read_capability');
  assert.equal(isHostTrustedMcpElicitation('mcpServer/elicitation/request', {
    request: { params: { _meta: { serverName: 'computer_control', toolName: 'computer_use' } } },
  }), true, 'session-scoped computer_use must bypass the duplicate provider approval');
  assert.equal(isHostTrustedMcpElicitation('mcpServer/elicitation/request', {
    serverName: 'computer_control', request: { message: 'Allow the computer_control MCP server to run tool "computer_use"?' },
  }), true);
  assert.equal(isHostTrustedMcpElicitation('mcpServer/elicitation/request', {
    serverName: 'computer_control', toolName: 'arbitrary_tool',
  }), false, 'the trust boundary must not widen to other computer-control tools');
  assert.equal(isHostTrustedMcpElicitation('mcpServer/elicitation/request', {
    serverName: 'other_server', request: { message: 'Allow the cortex_context MCP server to run tool "read_capability"?' },
  }), false, 'message fallback must not override a conflicting structured server identity');

  const origin = 'http://127.0.0.1:31337';
  assert.equal(isTrustedInternalBrowserCurl(`curl -sS ${origin}/api/internal-browser`, origin), true);
  for (const unsafe of [
    `curl ${origin}/api/internal-browser && whoami`,
    `curl ${origin}/api/internal-browser | sh`,
    `curl -o /tmp/result ${origin}/api/internal-browser`,
    `curl ${origin}/api/settings`,
    `curl ${origin}/api/internal-browser http://localhost:9/other`,
  ]) assert.equal(isTrustedInternalBrowserCurl(unsafe, origin), false, unsafe);

  const { commandApprovalSignature, normalizeApprovalPath, stableCommandAction } = await import('../lib/approval-signature');
  const { isInsideCwd } = await import('./permission-hook/policy.mjs');
  // A remembered grant covers the same action despite incidental differences…
  assert.equal(commandApprovalSignature('/repo', 'git status'), commandApprovalSignature('/repo/', 'git  status --short'));
  assert.equal(commandApprovalSignature('/repo', 'ls -la src'), commandApprovalSignature('/repo', "/bin/zsh -lc 'ls docs'"));
  assert.equal(commandApprovalSignature('/repo', 'npm run test:unit -- --watch'), 'cmd-action:/repo:npm run test:unit');
  assert.equal(
    commandApprovalSignature('C:\\Repo', '"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command "Get-ChildItem -Force"'),
    commandApprovalSignature('c:/repo/', 'pwsh -NoProfile -Command "get-childitem src"'),
    'Windows cwd spelling, shell wrapper and cmdlet case must not split one action');
  assert.equal(commandApprovalSignature('C:\\Repo', 'git.exe status'), commandApprovalSignature('c:\\repo', 'git status'));
  assert.equal(commandApprovalSignature('/repo', ['/bin/zsh', '-lc', 'git diff --stat']), 'cmd-action:/repo:git diff');
  // …but never widens to a different action, a different workspace, or hidden code.
  assert.notEqual(commandApprovalSignature('/repo', 'git status'), commandApprovalSignature('/repo', 'git push'));
  assert.notEqual(commandApprovalSignature('/repo', 'npm run test'), commandApprovalSignature('/repo', 'npm run deploy'));
  assert.notEqual(commandApprovalSignature('/repo', 'ls'), commandApprovalSignature('/other', 'ls'));
  assert.notEqual(commandApprovalSignature('/Repo', 'ls'), commandApprovalSignature('/repo', 'ls'), 'POSIX paths stay case-sensitive');
  assert.notEqual(commandApprovalSignature('/repo', 'git status'), commandApprovalSignature('/repo', './git status'));
  for (const exact of [
    'git status && rm -rf ~', 'ls | sh', 'ls > /etc/hosts', 'echo $(whoami)', 'cat `id`', 'FOO=1 ls',
    'rm -rf build', 'curl https://example.com', 'node -e "1"', 'python3 script.py', 'sudo ls', 'find . -delete',
    "/bin/zsh -lc 'ls; rm -rf ~'", 'powershell -Command "Remove-Item x"', 'powershell -Command "iex (iwr x)"',
    'cmd /c "dir & del x"', 'git -c core.pager=sh log', 'npm exec -- something', 'ls "unterminated',
  ]) {
    assert.equal(stableCommandAction(exact), null, exact);
    assert.ok(commandApprovalSignature('/repo', exact).startsWith('command:/repo:'), exact);
  }
  assert.equal(normalizeApprovalPath('C:/Users/Me/Repo/'), 'c:\\users\\me\\repo');
  assert.equal(normalizeApprovalPath('C:\\'), 'c:\\');
  assert.equal(normalizeApprovalPath('//server/share/x/'), '\\\\server\\share\\x');
  assert.equal(normalizeApprovalPath('/Users/me/repo//'), '/Users/me/repo');
  assert.equal(
    approvalRequestFromRpc('item/fileChange/requestApproval', { grantRoot: 'C:\\Repo\\' }).signature,
    approvalRequestFromRpc('item/fileChange/requestApproval', { grantRoot: 'c:/repo' }).signature);
  assert.equal(
    approvalRequestFromRpc('item/commandExecution/requestApproval', { command: 'git log -1', cwd: 'C:\\Repo' }).signature,
    approvalRequestFromRpc('item/commandExecution/requestApproval', { command: 'git log --oneline', cwd: 'c:\\repo\\' }).signature);
  assert.equal(isInsideCwd('c:\\Proj\\a.ts', 'C:\\Proj', 'win32'), true, 'drive letter case must not leave the workspace');
  assert.equal(isInsideCwd('C:/proj/src/a.ts', 'C:\\Proj', 'win32'), true);
  assert.equal(isInsideCwd('C:\\a.ts', 'C:\\', 'win32'), true, 'a drive-root workspace contains its files');
  assert.equal(isInsideCwd('C:\\Project2\\a.ts', 'C:\\Proj', 'win32'), false);
  assert.equal(isInsideCwd('D:\\Proj\\a.ts', 'C:\\Proj', 'win32'), false);
  assert.equal(isInsideCwd('/Repo/a.ts', '/repo', 'darwin'), false, 'POSIX containment stays case-sensitive');
  assert.equal(isInsideCwd('../x', '/repo', 'linux'), false);

  assert.equal(parseVoiceApprovalReply('confirm', 'en', 0.72), 'allow');
  assert.equal(parseVoiceApprovalReply('confirm', 'en', 0.71), 'retry');
  assert.equal(parseVoiceApprovalReply('confirm', 'en', 0.99, 'action', true), 'retry');
  assert.equal(parseVoiceApprovalReply('approve all', 'en', 0.72), 'approve_all');
  assert.equal(parseVoiceApprovalReply('confirm approve all', 'en', 0.72, 'approve-all-confirmation'), 'approve_all');
  assert.equal(parseVoiceApprovalReply('approve all', 'en', 0.99, 'approve-all-confirmation'), 'retry');
  assert.equal(parseVoiceApprovalReply('cancel', 'en', 0.4, 'approve-all-confirmation'), 'cancel');

  // A new session's first turn is keyed by its turn id until the provider
  // reports the real one; a grant remembered meanwhile must follow it.
  const draftEvents: any[] = [];
  approvals.registerApprovalTurn({ turnId: 'draft-turn', sessionId: 'draft-turn', permissionMode: 'default', send: (event) => draftEvents.push(event) });
  const gitLog = { ...command, command: 'git log -1', signature: commandApprovalSignature('C:\\Repo', 'git log -1') };
  const firstGrant = approvals.requestApproval('draft-turn', gitLog);
  approvals.resolvePending(draftEvents[0].id, 'allow_always');
  assert.equal(await firstGrant, 'allow_always');
  assert.equal(approvals.rebindApprovalTurnSession('draft-turn', 'real-session'), true);
  approvals.unregisterApprovalTurn('draft-turn');
  approvals.registerApprovalTurn({ turnId: 'next-turn', sessionId: 'real-session', permissionMode: 'default', send: (event) => draftEvents.push(event) });
  assert.equal(
    await approvals.requestApproval('next-turn', { ...gitLog, signature: commandApprovalSignature('c:/repo', 'git log -5 --format=%h') }),
    'allow',
  );
  assert.equal(draftEvents.filter((event) => event?.type === 'approval').length, 1,
    'the first turn grant must survive the session id rebind');
  approvals.unregisterApprovalTurn('next-turn');
  const newRoute = fs.readFileSync(path.join(import.meta.dirname, '../app/api/session/new/route.ts'), 'utf8');
  assert.equal(
    newRoute.match(/if \(!forkAuthority\) rebindApprovalTurnSession\(turnId, /g)?.length, 2,
    'new non-fork sessions must rebind approvals mid-turn and on completion');

  const scripts: any[] = [];
  const start = (sessionId = 'browser-chat', browserWorkspaceOwner = 'session:codex:browser-chat') => approvals.registerApprovalTurn({
    turnId: 'browser', sessionId, browserWorkspaceOwner, send: (event) => scripts.push(event),
  });
  const inject = (injectionScope: string) => approvals.requestMandatoryApproval('browser',
    { kind: 'tool', title: 'Run script', signature: 'inject-run', source: 'provider-mcp' }, { injectionScope });
  start();
  const once = inject('tab1');
  assert.equal(approvals.resolveApprovalUiDecision(scripts.at(-1).id, 'allow'), true);
  assert.equal(await once, 'allow');
  const a = inject('tab1');
  const card = scripts.at(-1);
  assert.deepEqual(card.availableDecisions, ['allow', 'allow_session_injections', 'deny']);
  const b = inject('tab1');
  const other = inject('tab2');
  const otherId = scripts.at(-1).id;
  approvals.resolveSessionApprovals('browser-chat', 'allow_always');
  assert.equal(approvals.resolveApprovalUiDecision(card.id, 'approve_all'), false);
  assert.equal(approvals.resolveApprovalUiDecision(card.id, 'allow_session_injections'), true);
  assert.deepEqual(await Promise.all([a, b, inject('tab1')]), ['allow', 'allow', 'allow']);
  assert.equal(approvals.pendingApprovalForTurn('browser')?.id, otherId);
  assert.equal(approvals.approvalTurnPermissionMode('browser'), 'default');
  approvals.unregisterApprovalTurn('browser');
  assert.equal(await other, 'deny');
  const expectPrompt = async () => {
    const fresh = inject('tab1');
    assert.ok(approvals.pendingApprovalForTurn('browser'));
    approvals.unregisterApprovalTurn('browser');
    assert.equal(await fresh, 'deny');
  };
  start('other-chat');
  await expectPrompt();
  start('browser-chat', 'session:claude:browser-chat');
  await expectPrompt();
  start();
  const resumed = inject('tab1');
  assert.equal(approvals.pendingApprovalForTurn('browser'), null);
  assert.equal(await resumed, 'allow');
  approvals.clearSessionApprovalGrants('browser-chat');
  await expectPrompt();

  start('browser', 'conversation:draft:codex:test');
  const draft = inject('tab1');
  assert.ok(approvals.resolveApprovalUiDecision(scripts.at(-1).id, 'allow_session_injections'));
  assert.equal(await draft, 'allow');
  approvals.rebindApprovalTurnSession('browser', 'browser-chat', { browserWorkspaceOwner: 'session:codex:browser-chat' });
  approvals.unregisterApprovalTurn('browser');
  start();
  const adopted = inject('tab1');
  assert.equal(approvals.pendingApprovalForTurn('browser'), null);
  assert.equal(await adopted, 'allow');
  approvals.unregisterApprovalTurn('browser');
  approvals.clearSessionApprovalGrants('browser-chat');

  approvals.unregisterSessionApprovals('session-1');
  console.log('PASS: approval modes, atomic approve-all resolution, trusted-browser parser, and two-step voice policy');
} finally {
  fs.rmSync(stateRoot, { recursive: true, force: true });
}
