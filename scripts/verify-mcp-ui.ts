import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { createCodexRolloutReader } from '../lib/engines/codex';
import { parseUiResources, cacheUiResource, readCachedUi, uiRefFromToolResult } from '../lib/mcp-ui';
import { applySessionStreamEvent, createInitialSessionStreamState } from '../lib/session-stream-reducer';
import { installedAppMcpSpecs } from '../lib/appstore/engine/mcp';

// End-to-end check of the MCP-UI host mechanism: an MCP server returns a
// `ui://` HTML resource, the host recognizes it in either wire shape, caches
// it, attaches it to the tool call it came from, and the renderer has
// somewhere to show it.

const HTML = '<!doctype html><html><body><h1>route</h1></body></html>';
const URI = 'ui://travel-flights/route/abc123';

// 1. Both wire shapes are recognized: the real embedded resource block, and
// the flattened text the Claude CLI produces from it.
{
  const fromBlock = parseUiResources([
    { type: 'text', text: '{"results":[]}' },
    { type: 'resource', resource: { uri: URI, mimeType: 'text/html', text: HTML } },
  ]);
  assert.equal(fromBlock.length, 1, 'an embedded ui:// html resource must be recognized');
  assert.equal(fromBlock[0].uri, URI);
  assert.equal(fromBlock[0].html, HTML);

  const flattened = parseUiResources([{ type: 'text', text: `[Resource at ${URI}] ${HTML}` }]);
  assert.equal(flattened.length, 1, 'the CLI-flattened form must be recognized too');
  assert.equal(flattened[0].html.trim(), HTML);

  assert.equal(parseUiResources(`[Resource at ${URI}] ${HTML}`).length, 1, 'a bare string result must work');
  // Current Claude CLIs name the server in the flattened marker.
  const named = parseUiResources([{ type: 'text', text: `[Resource from travel-flights at ${URI}] ${HTML}` }]);
  assert.equal(named.length, 1, 'the server-named flattening must be recognized');
  assert.equal(named[0].uri, URI);
  assert.equal(named[0].html, HTML);
  console.log('ok - both wire shapes parse');
}

// 2. Anything that is not a ui:// html resource stays plain tool output.
{
  const rejected = [
    [{ type: 'text', text: 'just a normal tool result' }],
    [{ type: 'resource', resource: { uri: 'file:///etc/passwd', mimeType: 'text/html', text: HTML } }],
    [{ type: 'resource', resource: { uri: URI, mimeType: 'application/json', text: '{}' } }],
    [{ type: 'resource', resource: { uri: 'ui://x/y', mimeType: 'text/html', blob: 'AAAA' } }],
    [{ type: 'text', text: `[Resource at javascript:alert(1)] ${HTML}` }],
    [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }],
    null,
    undefined,
    42,
  ];
  for (const content of rejected) {
    assert.equal(parseUiResources(content).length, 0, `must not treat as UI: ${JSON.stringify(content)}`);
  }
  // Oversized pages are dropped rather than cached.
  const huge = 'x'.repeat(600 * 1024);
  assert.equal(parseUiResources([{ type: 'resource', resource: { uri: URI, mimeType: 'text/html', text: huge } }]).length, 0, 'an oversized page must be dropped');
  console.log('ok - non-UI and oversized content is left alone');
}

// 3. The cache is content-addressed, so caching twice is one file, and the id
// is safe to use as a route parameter.
{
  const first = cacheUiResource({ uri: URI, html: HTML });
  const second = cacheUiResource({ uri: URI, html: HTML });
  assert.ok(first && second, 'caching must succeed');
  assert.equal(first!.id, second!.id, 'the same page must cache to the same id');
  assert.match(first!.id, /^[0-9a-f]{32}$/, 'the id must be a plain hex digest');
  assert.equal(readCachedUi(first!.id), HTML, 'the cached page must read back byte-identical');

  const changed = cacheUiResource({ uri: URI, html: `${HTML}<!-- edited -->` });
  assert.notEqual(changed!.id, first!.id, 'different content must get a different id');

  // Path traversal and unknown ids are refused before touching the filesystem.
  for (const bad of ['../../etc/passwd', 'not-hex', '../' + first!.id, 'f'.repeat(32)]) {
    assert.equal(readCachedUi(bad), null, `must not read: ${bad}`);
  }
  console.log('ok - cache is content-addressed and id-safe');
}

// 4. The reducer attaches a tool_result's UI to the call that produced it,
// even when other messages landed in between.
{
  const ui = uiRefFromToolResult([{ type: 'resource', resource: { uri: URI, mimeType: 'text/html', text: HTML } }]);
  assert.ok(ui, 'a tool result carrying a UI resource must produce a ref');

  let state = createInitialSessionStreamState();
  const apply = (event: any) => { state = applySessionStreamEvent(state, event, 'http://localhost').state; };
  apply({ type: 'turn', turnId: 't1' });
  apply({ type: 'tool', name: 'mcp__travel-flights__plan_good_trip', input: {}, id: 'toolu_1' });
  apply({ type: 'message' });
  apply({ type: 'delta', text: 'looking at the options' });
  apply({ type: 'tool_result', toolUseId: 'toolu_1', ui });

  const withUi = state.messages.flatMap((m) => m.toolUses).filter((t) => t.ui);
  assert.equal(withUi.length, 1, 'exactly the originating tool call must carry the UI');
  assert.equal(withUi[0].id, 'toolu_1');
  assert.equal(withUi[0].ui!.uri, URI);

  // A result for a call this turn never made changes nothing.
  const before = JSON.stringify(state.messages);
  apply({ type: 'tool_result', toolUseId: 'toolu_missing', ui });
  assert.equal(JSON.stringify(state.messages), before, 'an unmatched tool_result must be inert');
  console.log('ok - reducer attaches UI to the originating tool call');
}

// 6. Codex path. Two shapes, both captured from a real `codex app-server` run
// against a stub MCP server that returns a UI resource:
//   - live: `item/completed` for an mcpToolCall carries the raw MCP content
//     (app-server does not flatten resource blocks the way the Claude CLI does)
//     under an item id shared with the `item/started` that opened the row.
//   - on disk: the result is a separate `mcp_tool_call_end` event whose call id
//     is in a different namespace than the transcript's tool row, so the reader
//     attaches it to the row it follows.
{
  const completedItem = {
    type: 'mcpToolCall',
    id: 'exec-92288a24-6dc0-4c39-941b-953ecb3b80a4',
    server: 'uistub',
    tool: 'render_stub_ui',
    status: 'completed',
    arguments: {},
    result: {
      content: [
        { type: 'text', text: '{"ok":true}' },
        { type: 'resource', resource: { uri: 'ui://uistub/demo', mimeType: 'text/html', text: HTML } },
      ],
      structuredContent: null,
      _meta: null,
    },
    error: null,
  };
  const liveUi = uiRefFromToolResult(completedItem.result.content);
  assert.ok(liveUi, 'the app-server item/completed result must yield a UI ref');

  let state = createInitialSessionStreamState();
  const apply = (event: any) => { state = applySessionStreamEvent(state, event, 'http://localhost').state; };
  apply({ type: 'tool', name: 'render_stub_ui', input: {}, id: completedItem.id });
  apply({ type: 'tool_result', toolUseId: completedItem.id, ui: liveUi });
  const attached = state.messages.flatMap((m) => m.toolUses).filter((t) => t.ui);
  assert.equal(attached.length, 1, 'the Codex tool row must carry the UI');

  // A failed call carries no content and must not produce a UI.
  assert.equal(uiRefFromToolResult((completedItem as any).error?.content), null);
  console.log('ok - codex live (app-server) shape attaches by item id');

  const fixture = fs.readdirSync(path.join(process.cwd(), 'scripts', 'fixtures', 'mcp-ui'))
    .find((name) => name.startsWith('codex-rollout-'));
  assert.ok(fixture, 'expected the captured codex rollout fixture');
  const sessionId = fixture!.match(/([0-9a-f-]{36})\.jsonl$/)![1];

  const sessionsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-mcp-ui-rollout-'));
  const dayDir = path.join(sessionsDir, '2026', '08', '21');
  fs.mkdirSync(dayDir, { recursive: true });
  fs.copyFileSync(
    path.join(process.cwd(), 'scripts', 'fixtures', 'mcp-ui', fixture!),
    path.join(dayDir, fixture!.replace(/^codex-/, '')),
  );

  const reader = createCodexRolloutReader(sessionsDir, 'codex');
  const conversation = reader.readSession('', sessionId);
  const rolloutTools = conversation.messages.flatMap((m) => m.toolUses ?? []);
  const withUi = rolloutTools.filter((t) => t.ui);
  assert.equal(withUi.length, 1, `exactly one rollout tool row must carry the UI, got ${withUi.length}`);
  assert.equal(withUi[0].ui!.uri, 'ui://uistub/demo');
  assert.match(readCachedUi(withUi[0].ui!.id) ?? '', /HTMLMARKER99/, 'the cached page must be the one the stub returned');
  console.log('ok - codex rollout reader re-attaches the UI on reload');

  // Current Codex writes no mcp_tool_call_end: pages survive only as what an
  // exec script printed, and that text can be cut through the HTML.
  const printedId = '01a1a0d9-36df-7e91-b6c2-cc823953392d';
  const cachedHtml = '<!doctype html><p>LIVECACHED77</p>';
  assert.ok(cacheUiResource({ uri: 'ui://printed/cut', html: cachedHtml }));
  assert.ok(cacheUiResource({ uri: 'ui://printed/escaped', html: '<!doctype html><p>ESCAPED31</p>' }));
  const printed = (html: string, uri: string) => `{"result":{"content":[{"type":"text","text":"{}"},{"type":"resource","resource":${JSON.stringify({ uri, mimeType: 'text/html', text: html })}}]}}`;
  const call = (name: string, id: string) => ({ timestamp: '2026-11-03T10:00:00.000Z', type: 'response_item', payload: { type: 'function_call', name, call_id: id, arguments: JSON.stringify({ cell_id: id }) } });
  const output = (id: string, text: string) => ({ timestamp: '2026-11-03T10:00:01.000Z', type: 'response_item', payload: { type: 'function_call_output', call_id: id, output: [{ type: 'input_text', text: 'Script completed\nOutput:\n' }, { type: 'input_text', text }] } });
  const printedLines = [
    { timestamp: '2026-11-03T09:59:59.000Z', type: 'session_meta', payload: { id: printedId, cwd: '/tmp' } },
    { timestamp: '2026-11-03T09:59:59.000Z', type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'hello' }] } },
    call('wait', 'a'),
    output('a', printed('<!doctype html><p>WHOLE55</p>', 'ui://printed/whole')),
    call('wait', 'b'),
    output('b', printed('<p>start…414 tokens truncated…end</p>', 'ui://printed/cut')),
    call('wait', 'c'),
    output('c', printed('<p>never cached…9 tokens truncated…</p>', 'ui://printed/unknown')),
    call('wait', 'd'),
    // A tool's docs mention the scheme without being a resource.
    output('d', 'returns an mcp-ui resource (ui://printed/docs)'),
    call('wait', 'e'),
    // A script printed the whole MCP result and Codex cut it: only the core
    // tool's pointer survives, escaped inside the text block.
    output('e', `{"content":[{"type":"text","text":${JSON.stringify(JSON.stringify({ resource: { uri: 'ui://printed/escaped' }, ok: true }))}}…812 tokens truncated…]}`),
  ];
  const printedDay = path.join(sessionsDir, '2026', '11', '03');
  fs.mkdirSync(printedDay, { recursive: true });
  fs.writeFileSync(path.join(printedDay, `rollout-2026-11-03T16-59-12-${printedId}.jsonl`), printedLines.map((line) => JSON.stringify(line)).join('\n') + '\n');
  const printedTools = reader.readSession('', printedId).messages.flatMap((m) => m.toolUses ?? []);
  assert.deepEqual(printedTools.map((t) => t.ui?.uri ?? null), ['ui://printed/whole', 'ui://printed/cut', null, null, 'ui://printed/escaped']);
  assert.match(readCachedUi(printedTools[4].ui!.id) ?? '', /ESCAPED31/, 'an escaped pointer resolves to the live-cached page');
  assert.match(readCachedUi(printedTools[0].ui!.id) ?? '', /WHOLE55/, 'a whole printed page is cached as printed');
  assert.match(readCachedUi(printedTools[1].ui!.id) ?? '', /LIVECACHED77/, 'a cut page must come from the live cache, never from the cut text');
  assert.equal(uiRefFromToolResult([{ type: 'mcp_ui_cached', uri: 'ui://printed/cut' }]), null, 'a live MCP result cannot ask for a cached page');
  fs.rmSync(sessionsDir, { recursive: true, force: true });
  console.log('ok - codex rollout reader recovers pages from printed exec output');
}

// 7. The renderer and the route that serves the page are wired.
for (const [file, anchors] of Object.entries({
  'components/chat/composites/ToolInvocationBlock.tsx': [
    'McpUiFrame',
    'ui-size-change',
    'sandbox="allow-scripts',
    '/api/mcp-ui/',
    // The host's theme is handed to the page: an embedder's color-scheme does
    // not propagate prefers-color-scheme into an iframe.
    '?theme=${theme}',
    'useHostTheme',
  ],
  // A page a tool returned is a result, so it survives the turn-activity
  // collapse instead of folding away with the tool log.
  'components/chat/composites/MessageRow.tsx': [
    'turn-activity-ui',
    'McpUiFrame',
    'showUi={false}',
  ],
  'app/api/mcp-ui/[id]/route.ts': ['readCachedUi', 'frame-ancestors', 'Content-Security-Policy'],
  'lib/engines/claude.ts': ['uiRefFromToolResult', "type: 'tool_result'"],
  'lib/engines/codex-app-server.ts': ['uiRefFromToolResult', "type: 'tool_result'"],
  'lib/engines/codex.ts': ['attachRolloutToolUi'],
  'lib/sessions.ts': ['attachToolResultUi'],
  'components/session-workspace/hooks/useLocalTurnRenderer.ts': ['attachToolResult'],
  // A finished turn collapses its work; MCP-UI pages must be lifted out of it.
  // While live, pages render in the timeline after the tool that returned them.
  'components/chat/composites/TurnActivityDisclosure.tsx': ['uiTools', '<McpUiFrame ui={tool.ui!} />', "uiPage(toolEntry.tool"],
})) {
  const source = fs.readFileSync(path.join(process.cwd(), file), 'utf8');
  for (const anchor of anchors) assert.ok(source.includes(anchor), `${file} is missing MCP-UI anchor: ${anchor}`);
}
console.log('ok - renderer, route, engine and transcript reader are wired');

// 8. Live: the real travel-flights MCP server returns a UI resource for a real
// tool call, and the host turns it into something renderable. Uses the offline
// import tool so this never touches the network. Travel Flights is an App Store
// package now (thisiscortex/cortex-app-travel-flights), so this runs against
// the installed one, spawned exactly as a turn would spawn it.
const spec = installedAppMcpSpecs().find((entry) => entry.name === 'travel-flights');
if (!spec) {
  console.log('skip - the Travel Flights App Store package is not installed');
} else {
  // Captured from a real Google Flights results page; the app's own
  // test/flights-google-scrape.test.js carries the same text.
  const pageText = fs.readFileSync(path.join(process.cwd(), 'fixtures', 'mcp-ui', 'google-flights-page.txt'), 'utf8');

  const [result] = await callTools(spec, [{
    name: 'import_google_flights_text',
    args: { rawText: pageText!, origin: 'SGN', destination: 'MAD', departDate: '2026-10-15', currency: 'VND' },
  }]);

  const resources = (result.content as any[]).filter((block) => block.type === 'resource');
  assert.equal(resources.length, 1, 'the tool must return exactly one UI resource');
  assert.match(resources[0].resource.uri, /^ui:\/\/travel-flights\/route\/[0-9a-f]{12}$/);
  assert.equal(resources[0].resource.mimeType, 'text/html');

  const html = resources[0].resource.text as string;
  assert.match(html, /^<!doctype html>/, 'the resource must be a complete document');
  assert.doesNotMatch(html, /<(img|link|iframe)\b/i, 'the page must not reference anything external');

  // The JSON block a model reads must not also carry the page.
  const textBlock = (result.content as any[]).find((block) => block.type === 'text');
  const data = JSON.parse(textBlock.text);
  assert.ok(Array.isArray(data.results) && data.results.length > 0, 'the tool must still return its data');
  // Every ranked result carries a price; anything Google quoted no fare for is
  // held out of the ranking in its own group (this captured page has one).
  assert.ok(data.results.every((r: any) => r.price != null), 'a ranked result must have a price');
  assert.equal(data.noFareQuoted?.length, 1, 'the unpriced offer in this fixture must be separated out');
  assert.equal(data.noFareQuoted[0].price, null);
  assert.ok(data.notes.some((n: string) => n.includes('noFareQuoted')), 'the caller must be told why');
  assert.equal(data.ui, undefined, 'the HTML must not be duplicated into the text block');

  const ref = uiRefFromToolResult(result.content);
  assert.ok(ref, 'the host must accept the real server output');
  assert.equal(readCachedUi(ref!.id), html, 'the served page must be what the server produced');
  console.log(`ok - live addon round-trip (${data.results.length} itineraries, ${Buffer.byteLength(html)} bytes of UI)`);

  // explain_itinerary only resolves an id from earlier in the same process, so
  // it has to run in the same session as the import above.
  const [, explained] = await callTools(spec, [
    {
      name: 'import_google_flights_text',
      args: { rawText: pageText!, origin: 'SGN', destination: 'MAD', departDate: '2026-10-15', currency: 'VND' },
    },
    { name: 'explain_itinerary', argsFromPrevious: (previous: any) => ({ id: previous.results[0].id }) },
  ]);
  // explain_itinerary renders nothing on purpose: its id came from a search
  // that already drew that itinerary, and a second page showed the same card
  // twice in one answer.
  assert.equal(
    (explained.content as any[]).some((block) => block.type === 'resource'),
    false,
    'explain_itinerary must not return a UI resource',
  );
  const explainData = JSON.parse((explained.content as any[]).find((b: any) => b.type === 'text').text);
  assert.ok(Array.isArray(explainData.legs) && explainData.legs.length > 0, 'it must still return the per-leg detail');
  assert.equal(explainData.ui, undefined);
  console.log('ok - explain_itinerary returns detail without a duplicate page');
}

console.log('\nverify-mcp-ui passed');

/**
 * Minimal stdio MCP client: initialize, then run calls in order against one
 * server process. Sequential and same-process on purpose — tools like
 * explain_itinerary resolve an id produced by an earlier call in that session.
 */
function callTools(
  spec: { nodeBin: string; serverPath: string; env: Record<string, string> },
  calls: Array<{ name: string; args?: unknown; argsFromPrevious?: (previous: any) => unknown }>,
): Promise<Array<{ content: unknown[] }>> {
  return new Promise((resolve, reject) => {
    const child = spawn(spec.nodeBin, [spec.serverPath], {
      env: { ...process.env, ...spec.env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const timer = setTimeout(() => { child.kill(); reject(new Error('MCP server timed out')); }, 60_000);
    const results: Array<{ content: unknown[] }> = [];
    let buffer = '';
    let stderr = '';
    let index = 0;

    const send = (message: unknown) => child.stdin.write(`${JSON.stringify(message)}\n`);
    const nextCall = () => {
      const call = calls[index];
      const previous = results.length
        ? JSON.parse((results[results.length - 1].content as any[]).find((b: any) => b.type === 'text').text)
        : null;
      send({
        jsonrpc: '2.0',
        id: 100 + index,
        method: 'tools/call',
        params: { name: call.name, arguments: call.argsFromPrevious ? call.argsFromPrevious(previous) : call.args ?? {} },
      });
    };
    const finish = (err?: Error) => {
      clearTimeout(timer);
      child.removeAllListeners('exit');
      child.kill();
      if (err) reject(err);
      else resolve(results);
    };

    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    child.on('error', (err) => { clearTimeout(timer); reject(err); });
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`MCP server exited (${code}) before answering: ${stderr}`));
    });

    child.stdout.on('data', (chunk) => {
      buffer += chunk.toString();
      let newline: number;
      while ((newline = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (!line) continue;
        let message: any;
        try { message = JSON.parse(line); } catch { continue; }
        if (message.id === 1) {
          send({ jsonrpc: '2.0', method: 'notifications/initialized' });
          nextCall();
        } else if (typeof message.id === 'number' && message.id >= 100) {
          if (message.error) return finish(new Error(`${calls[index].name} failed: ${JSON.stringify(message.error)}`));
          results.push(message.result);
          index += 1;
          if (index >= calls.length) return finish();
          nextCall();
        }
      }
    });

    send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'verify-mcp-ui', version: '1.0.0' } },
    });
  });
}
