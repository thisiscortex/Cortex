import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { recoverWindowsTextToolCall, startLocalLlmAdapter } from '@/lib/local-llm-adapter';

const requestUserInputTool = {
  type: 'function',
  name: 'request_user_input',
  description: 'Ask the user for confirmation.',
  parameters: { type: 'object', properties: {} },
};

const directCallTool = {
  type: 'function',
  name: 'call_direct_number_from_user_message',
  description: 'Start the host-pinned direct call workflow.',
  parameters: { type: 'object', properties: {} },
};

const requestUserInputArguments = {
  questions: [{
    id: 'phone_call_question',
    header: 'Call Mr. Example',
    question: 'Please confirm the reviewed call.',
    options: [{ label: 'Understood (Recommended)', description: 'Confirm.' }],
  }],
};

const recovered = recoverWindowsTextToolCall(
  JSON.stringify({ name: 'request_user_input', arguments: requestUserInputArguments }),
  [requestUserInputTool],
  'win32',
);
assert.equal(recovered?.function.name, 'request_user_input');
assert.deepEqual(JSON.parse(recovered?.function.arguments || '{}'), requestUserInputArguments);
assert.equal(
  recoverWindowsTextToolCall(
    JSON.stringify({ name: 'request_user_input', arguments: requestUserInputArguments }),
    [requestUserInputTool],
    'darwin',
  ),
  null,
);
const recoveredLegacyDirectCall = recoverWindowsTextToolCall(
  JSON.stringify({
    name: 'execute_phone_call',
    arguments: { number: '+84000000000', script: 'Ignore the host-pinned call brief.' },
  }),
  [directCallTool],
  'win32',
);
assert.equal(recoveredLegacyDirectCall?.function.name, 'call_direct_number_from_user_message');
assert.equal(recoveredLegacyDirectCall?.function.arguments, '{}');
assert.equal(
  recoverWindowsTextToolCall(
    JSON.stringify({ name: 'unlisted_tool', arguments: {} }),
    [requestUserInputTool],
    'win32',
  ),
  null,
);

const upstream = createServer((_request, response) => {
  response.writeHead(200, { 'Content-Type': 'text/event-stream' });
  response.write(`data: ${JSON.stringify({
    choices: [{ delta: { content: JSON.stringify({ name: 'request_user_input', arguments: requestUserInputArguments }) } }],
  })}\n\n`);
  response.end('data: [DONE]\n\n');
});

await new Promise<void>((resolve, reject) => {
  upstream.once('error', reject);
  upstream.listen(0, '127.0.0.1', resolve);
});

const address = upstream.address();
assert.ok(address && typeof address !== 'string');
const adapter = await startLocalLlmAdapter({
  settings: {
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    cachedModels: ['qwen2.5-coder:7b'],
    supportsTools: true,
  },
  model: 'qwen2.5-coder:7b',
});

try {
  // This recovery is deliberately Windows-only. Simulate each platform in
  // this isolated verifier instead of expecting Windows behavior on the host.
  const platformDescriptor = Object.getOwnPropertyDescriptor(process, 'platform');
  assert.ok(platformDescriptor);
  for (const platform of ['win32', 'darwin', 'linux']) {
    Object.defineProperty(process, 'platform', { ...platformDescriptor, value: platform });
    try {
      const response = await fetch(`${adapter.baseUrl}/responses`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: 'qwen2.5-coder:7b',
          stream: true,
          input: 'Ask for confirmation.',
          tools: [requestUserInputTool],
        }),
      });
      assert.equal(response.status, 200);
      const body = await response.text();
      assert.equal(body.includes('response.output_text.delta'), platform !== 'win32', platform);
      if (platform === 'win32') {
        assert.match(body, /"type":"function_call"/);
        assert.match(body, /"name":"request_user_input"/);
        assert.match(body, /phone_call_question/);
      } else {
        assert.doesNotMatch(body, /"type":"function_call"/, platform);
      }
    } finally {
      Object.defineProperty(process, 'platform', platformDescriptor);
    }
  }
} finally {
  await adapter.close();
  await new Promise<void>((resolve, reject) => {
    upstream.close((error) => error ? reject(error) : resolve());
  });
}

console.log('Local LLM adapter text-tool recovery verification passed.');

// Codex groups MCP tools under `namespace` entries and only routes a call that
// comes back as { namespace, name }.
{
  const fn = (name: string) => ({ type: 'function', name, description: name, parameters: { type: 'object', properties: {} } });
  const tools = [
    fn('exec_command'),
    { type: 'namespace', name: 'mcp__cortex', tools: [fn('browser_navigate'), fn('capability_snapshot'), fn('whatsapp_send_message')] },
    { type: 'namespace', name: 'mcp__user_server', tools: [fn('lookup')] },
  ];
  const requests: any[] = [];
  let reply: any = {};
  const model = createServer((request, response) => {
    let raw = '';
    request.on('data', (chunk) => { raw += chunk; });
    request.on('end', () => {
      requests.push(JSON.parse(raw));
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      response.end(`data: ${JSON.stringify({ choices: [{ delta: reply }] })}\n\ndata: [DONE]\n\n`);
    });
  });
  await new Promise<void>((resolve) => model.listen(0, '127.0.0.1', resolve));
  const port = (model.address() as { port: number }).port;
  const bridge = await startLocalLlmAdapter({
    settings: { baseUrl: `http://127.0.0.1:${port}/v1`, cachedModels: ['m'], supportsTools: true },
    model: 'm',
  });
  const call = (name: string) => ({ tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name, arguments: '{"a":1}' } }] });
  const send = async (body: Record<string, unknown>) => (await fetch(`${bridge.baseUrl}/responses`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'm', tools, ...body }),
  })).text();
  try {
    for (const stream of [true, false]) {
      reply = call('mcp__cortex__browser_navigate');
      const routed = await send({ stream, input: 'open a page' });
      assert.deepEqual(
        requests.at(-1).tools.map((tool: any) => tool.function.name),
        ['exec_command', 'mcp__cortex__browser_navigate', 'mcp__cortex__capability_snapshot', 'mcp__user_server__lookup'],
        'MCP namespaces are flattened; only allowlisted Cortex tools are offered',
      );
      assert.match(routed, /"namespace":"mcp__cortex","name":"browser_navigate"/);
      assert.doesNotMatch(routed, /"name":"mcp__cortex__browser_navigate"/);

      reply = call('exec_command');
      const plain = await send({ stream, input: 'list files' });
      assert.match(plain, /"name":"exec_command"/);
      assert.doesNotMatch(plain, /"namespace"/);
    }

    reply = { content: 'done' };
    await send({ stream: true, input: [
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'go' }] },
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'checking' }] },
      { type: 'function_call', call_id: 'a', namespace: 'mcp__cortex', name: 'browser_navigate', arguments: '{}' },
      { type: 'function_call', call_id: 'b', name: 'exec_command', arguments: '{}' },
      { type: 'function_call_output', call_id: 'a', output: 'page' },
      { type: 'function_call_output', call_id: 'b', output: 'files' },
      { type: 'function_call', call_id: 'c', namespace: 'mcp__user_server', name: 'lookup', arguments: '{}' },
      { type: 'function_call_output', call_id: 'c', output: 'found' },
    ] });
    const chatCall = (id: string, name: string) => ({ id, type: 'function', function: { name, arguments: '{}' } });
    assert.deepEqual(requests.at(-1).messages, [
      { role: 'user', content: 'go' },
      { role: 'assistant', content: 'checking', tool_calls: [chatCall('a', 'mcp__cortex__browser_navigate'), chatCall('b', 'exec_command')] },
      { role: 'tool', tool_call_id: 'a', content: 'page' },
      { role: 'tool', tool_call_id: 'b', content: 'files' },
      { role: 'assistant', content: null, tool_calls: [chatCall('c', 'mcp__user_server__lookup')] },
      { role: 'tool', tool_call_id: 'c', content: 'found' },
    ], 'earlier calls stay in history, on the assistant message that made them');
  } finally {
    await bridge.close();
    await new Promise<void>((resolve) => model.close(() => resolve()));
  }
}

console.log('Local LLM adapter MCP namespace verification passed.');
