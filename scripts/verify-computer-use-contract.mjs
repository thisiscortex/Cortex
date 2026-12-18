#!/usr/bin/env node
/**
 * Stage D proof: scripts/computer-mcp/cua-bridge.mjs actually talks to the
 * authenticated /cua/* bridge (not the Stage B stub), shapes responses per
 * provider/mode, enforces the byte caps, and fails closed when the bridge is
 * unreachable or misauthenticated. Runs against a fake HTTP bridge -- no
 * Electron, no real cua-driver-rs binary. The image-field probe inside
 * cua-bridge.mjs's extractImage() is unverified against a real driver; this
 * fixture only proves the shaping code around whatever shape it finds.
 */
import http from 'node:http';
import { handleCuaTool } from './computer-mcp/cua-bridge.mjs';
import { resolveCuaTool } from './computer-mcp/cua-schema.mjs';

function assert(condition, message) { if (!condition) throw new Error(message); }

const TOKEN = 'fixture-bridge-token';
const SESSION_KEY = 'fixture-session-key';

const mutationTool = resolveCuaTool({ mutationEnabled: true, providerCanMutate: true });
assert(mutationTool.description.includes('Never guess desktop/title-bar coordinates'),
  'mutating tool guidance must prohibit ungrounded title-bar coordinate guesses');
assert(mutationTool.description.includes('Only verdict="done" confirms success'),
  'mutating tool guidance must distinguish delivery from confirmed completion');
assert(mutationTool.inputSchema.properties.action.enum.includes('drag'),
  'mutating tool schema must expose native drag');
assert(mutationTool.inputSchema.properties.amount.description.includes('positive moves down/right'),
  'scroll schema must define signed direction semantics');
assert(mutationTool.description.includes('brings the exact pid/windowId target to the front'),
  'mutation guidance must describe the focus-before-cursor invariant');
assert(mutationTool.inputSchema.properties.deliveryMode.enum.length === 1
  && mutationTool.inputSchema.properties.deliveryMode.enum[0] === 'foreground',
  'mutation schema must not advertise cursor-less/background action delivery');

function startFakeBridge(responder) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk) => { raw += chunk; });
      req.on('end', () => {
        const auth = req.headers.authorization || '';
        if (auth !== `Bearer ${TOKEN}`) {
          res.writeHead(401, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: 'unauthorized' }));
          return;
        }
        let body = {};
        try { body = JSON.parse(raw || '{}'); } catch { /* fixture only */ }
        if (body.sessionKey !== SESSION_KEY) {
          res.writeHead(401, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: 'invalid session key', code: 'invalid_session_key' }));
          return;
        }
        const { status, body: responseBody } = responder(req.url, body);
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(responseBody));
      });
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function bridgeUrl(server) {
  return `http://127.0.0.1:${server.address().port}/api/computer-control`;
}

function noopGuard(run) { return run(); }

async function withServer(responder, run) {
  const server = await startFakeBridge(responder);
  try {
    await run(server);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function main() {
  // 1. Missing bridge wiring fails closed without any network call.
  {
    let called = false;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (...args) => { called = true; return originalFetch.apply(globalThis, args); };
    const response = await handleCuaTool({ action: 'status' }, { imagePolicy: 'images' });
    globalThis.fetch = originalFetch;
    assert(!called, 'no bridge call should happen without url/token/sessionKey');
    assert(response.isError === true, 'missing bridge wiring must be an error response');
    assert(response.content[0].text.includes('cua_service_unavailable'), 'must report cua_service_unavailable');
  }

  // 2. Text-only provider requesting an image mode is refused before any call.
  await withServer(() => { throw new Error('must not be called'); }, async (server) => {
    const context = { imagePolicy: 'ax-only', bridgeUrl: bridgeUrl(server), bridgeToken: TOKEN, sessionKey: SESSION_KEY, withCaptureGuard: noopGuard };
    const response = await handleCuaTool({ action: 'capture', mode: 'vision', pid: 1, windowId: 2 }, context);
    assert(response.isError === true, 'ax-only provider requesting vision must be refused');
    assert(response.content[0].text.includes('image_mode_unsupported'), 'must name image_mode_unsupported');
    assert(response.content[0].text.includes('"mode":"ax"'), 'refusal must name mode=ax explicitly');
  });

  // 3. status/doctor pass through running/sessions.
  await withServer((url) => {
    assert(url.endsWith('/cua/status'), 'status action must hit /cua/status');
    return { status: 200, body: { running: true, sessions: 2 } };
  }, async (server) => {
    const context = { imagePolicy: 'ax-only', bridgeUrl: bridgeUrl(server), bridgeToken: TOKEN, sessionKey: SESSION_KEY, withCaptureGuard: noopGuard };
    const response = await handleCuaTool({ action: 'doctor' }, context);
    assert(response.isError === false, 'doctor success must not be an error');
    const parsed = JSON.parse(response.content[0].text);
    assert(parsed.verified === true && parsed.running === true && parsed.sessions === 2 && parsed.verdict === 'done', 'doctor payload must pass through running/sessions');
  });

  // 4. wait passes through waitedMs.
  await withServer((url) => {
    assert(url.endsWith('/cua/call'), 'wait action must hit /cua/call');
    return { status: 200, body: { action: 'wait', waitedMs: 250 } };
  }, async (server) => {
    const context = { imagePolicy: 'ax-only', bridgeUrl: bridgeUrl(server), bridgeToken: TOKEN, sessionKey: SESSION_KEY, withCaptureGuard: noopGuard };
    const response = await handleCuaTool({ action: 'wait', timeoutMs: 250 }, context);
    const parsed = JSON.parse(response.content[0].text);
    assert(parsed.waitedMs === 250, 'wait must surface waitedMs');
  });

  // 5. list_apps/list_windows truncate to 200 entries.
  await withServer(() => ({ status: 200, body: { result: { apps: Array.from({ length: 250 }, (_, i) => `app-${i}`) } } }), async (server) => {
    const context = { imagePolicy: 'ax-only', bridgeUrl: bridgeUrl(server), bridgeToken: TOKEN, sessionKey: SESSION_KEY, withCaptureGuard: noopGuard };
    const response = await handleCuaTool({ action: 'list_apps' }, context);
    const parsed = JSON.parse(response.content[0].text);
    assert(parsed.items.length === 200, 'list_apps must cap at 200 entries');
    assert(parsed.truncated === true && parsed.degraded === true, 'truncation must be reported as degraded');
  });

  // 6. AX capture truncates oversized text and never touches the HUD guard.
  await withServer(() => ({ status: 200, body: { result: 'x'.repeat(80 * 1024) } }), async (server) => {
    let guardCalled = false;
    const context = {
      imagePolicy: 'ax-only', bridgeUrl: bridgeUrl(server), bridgeToken: TOKEN, sessionKey: SESSION_KEY,
      withCaptureGuard: (run) => { guardCalled = true; return run(); },
    };
    const response = await handleCuaTool({ action: 'capture', mode: 'ax' }, context);
    const parsed = JSON.parse(response.content[0].text);
    assert(!guardCalled, 'ax capture must not invoke the HUD capture guard (no pixels involved)');
    assert(parsed.truncated === true, 'oversized AX text must be truncated');
    assert(Buffer.byteLength(parsed.ax, 'utf8') <= 64 * 1024, 'truncated AX text must respect the 64KB cap');
  });

  // 7. SOM capture on an image-capable provider returns a native image block, and invokes the HUD guard.
  const tinyPngBase64 = Buffer.alloc(16, 1).toString('base64');
  await withServer(() => ({ status: 200, body: { result: { image: { data: tinyPngBase64, mimeType: 'image/png' } } } }), async (server) => {
    let guardCalled = false;
    const context = {
      imagePolicy: 'images', bridgeUrl: bridgeUrl(server), bridgeToken: TOKEN, sessionKey: SESSION_KEY,
      withCaptureGuard: (run) => { guardCalled = true; return run(); },
    };
    const response = await handleCuaTool({ action: 'capture', mode: 'som' }, context);
    assert(guardCalled, 'a mode carrying pixels must invoke the HUD capture guard');
    assert(response.isError === false, 'successful image capture must not be an error');
    assert(response.content[0].type === 'image' && response.content[0].data === tinyPngBase64, 'must return a native MCP image content block');
    const meta = JSON.parse(response.content[1].text);
    assert(meta.delivery_mode === 'image' && meta.verdict === 'done', 'image capture metadata must report delivery_mode=image');
  });

  // 8. Oversized image is withheld, not silently resized.
  const oversizedBase64 = Buffer.alloc(2 * 1024 * 1024, 2).toString('base64');
  await withServer(() => ({ status: 200, body: { result: { image: oversizedBase64 } } }), async (server) => {
    const context = { imagePolicy: 'images', bridgeUrl: bridgeUrl(server), bridgeToken: TOKEN, sessionKey: SESSION_KEY, withCaptureGuard: noopGuard };
    const response = await handleCuaTool({ action: 'capture', mode: 'vision', pid: 1, windowId: 2 }, context);
    assert(response.isError === true, 'oversized image must be reported as an error, not silently downscaled');
    assert(response.content[0].text.includes('cua_capture_oversized'), 'must name cua_capture_oversized');
  });

  // 9. A wrong bearer token surfaces as a bridge error, not a crash or silent success.
  await withServer(() => ({ status: 200, body: { running: true } }), async (server) => {
    const context = { imagePolicy: 'ax-only', bridgeUrl: bridgeUrl(server), bridgeToken: 'wrong-token', sessionKey: SESSION_KEY, withCaptureGuard: noopGuard };
    const response = await handleCuaTool({ action: 'status' }, context);
    assert(response.isError === true, 'a rejected bearer token must surface as an error response');
  });

  // --- Stage F: background mutation, flag-gated -------------------------

  // 10. Mutation is refused before any network call when the host has not enabled it, even for an allowed provider.
  {
    let called = false;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (...args) => { called = true; return originalFetch.apply(globalThis, args); };
    const response = await handleCuaTool(
      { action: 'click', x: 1, y: 1 },
      { imagePolicy: 'images', provider: 'claude', mutationEnabled: false, bridgeUrl: 'http://127.0.0.1:1/api/computer-control', bridgeToken: TOKEN, sessionKey: SESSION_KEY, withCaptureGuard: noopGuard },
    );
    globalThis.fetch = originalFetch;
    assert(!called, 'mutation_disabled must be rejected before any bridge call');
    assert(response.isError === true, 'disabled mutation must be an error response');
    assert(response.content[0].text.includes('mutation_disabled'), 'must name mutation_disabled');
  }

  // 11. Mutation capability is uniform across canonical local providers;
  // image-vs-AX routing is a separate policy.
  await withServer((url, body) => ({ status: 200, body: { action: body.action, driverTool: 'click', result: {} } }), async (server) => {
    const context = { imagePolicy: 'ax-only', provider: 'grok', mutationEnabled: true, bridgeUrl: bridgeUrl(server), bridgeToken: TOKEN, sessionKey: SESSION_KEY, withCaptureGuard: noopGuard };
    const response = await handleCuaTool({ action: 'click', pid: 4, windowId: 5, x: 1, y: 1 }, context);
    assert(response.isError === false, 'a canonical local provider with an opted-in session may mutate');
  });

  // 12. A destructive key combo is hard-blocked even for an allowed, mutation-enabled provider.
  await withServer(() => { throw new Error('must not be called'); }, async (server) => {
    const context = { imagePolicy: 'images', provider: 'claude', mutationEnabled: true, bridgeUrl: bridgeUrl(server), bridgeToken: TOKEN, sessionKey: SESSION_KEY, withCaptureGuard: noopGuard };
    const response = await handleCuaTool({ action: 'key', keyCombo: 'cmd+shift+q' }, context);
    assert(response.isError === true, 'a destructive key combo must be refused');
    assert(response.content[0].text.includes('destructive_key_blocked'), 'must name destructive_key_blocked');
  });

  // 13. Destructive typed text is hard-blocked the same way.
  await withServer(() => { throw new Error('must not be called'); }, async (server) => {
    const context = { imagePolicy: 'images', provider: 'codex', mutationEnabled: true, bridgeUrl: bridgeUrl(server), bridgeToken: TOKEN, sessionKey: SESSION_KEY, withCaptureGuard: noopGuard };
    const response = await handleCuaTool({ action: 'type', text: 'sudo rm -rf /' }, context);
    assert(response.isError === true, 'destructive typed text must be refused');
    assert(response.content[0].text.includes('destructive_text_blocked'), 'must name destructive_text_blocked');
  });

  // 14. A well-formed, allowed mutating call succeeds and reports verify_fresh_state, never done.
  await withServer((url, body) => {
    assert(url.endsWith('/cua/call'), 'click must hit /cua/call');
    assert(body.action === 'click' && body.x === 10 && body.y === 20, 'click coordinates must reach the bridge');
    return { status: 200, body: { action: 'click', driverTool: 'click', result: { ok: true } } };
  }, async (server) => {
    const context = { imagePolicy: 'images', provider: 'claude', mutationEnabled: true, bridgeUrl: bridgeUrl(server), bridgeToken: TOKEN, sessionKey: SESSION_KEY, withCaptureGuard: noopGuard };
    const response = await handleCuaTool({ action: 'click', x: 10, y: 20, button: 'left', count: 1 }, context);
    assert(response.isError === false, 'a well-formed allowed click must not be an error');
    const parsed = JSON.parse(response.content[0].text);
    assert(parsed.verified === false && parsed.verdict === 'verify_fresh_state', 'mutation must never self-report verified/done -- the caller must re-capture');
    assert(parsed.delivery_mode === 'foreground', 'missing delivery metadata must reflect the foreground-only action policy');
    assert(parsed.effect === 'unverifiable', 'transport success without semantic evidence must report effect=unverifiable');
    assert(parsed.code === 'cua_mutation_unverified', 'unconfirmed delivery must use an explicitly unverified result code');
    assert(/Do not say Done/.test(parsed.required_next_action),
      'mutation must explicitly require fresh-state verification');
  });

  // 15. A benign non-blocked key combo and scroll both pass through normally.
  await withServer((url, body) => ({ status: 200, body: { action: body.action, driverTool: body.action, result: {} } }), async (server) => {
    const context = { imagePolicy: 'images', provider: 'claude', mutationEnabled: true, bridgeUrl: bridgeUrl(server), bridgeToken: TOKEN, sessionKey: SESSION_KEY, withCaptureGuard: noopGuard };
    const keyResponse = await handleCuaTool({ action: 'key', keyCombo: 'cmd+s' }, context);
    assert(keyResponse.isError === false, 'a benign key combo must not be blocked');
    const scrollResponse = await handleCuaTool({ action: 'scroll', x: 1, y: 1, amount: 5 }, context);
    assert(scrollResponse.isError === false, 'a well-formed scroll must not be blocked');
  });

  // 16. A semantic driver confirmation is preserved instead of being flattened.
  await withServer((url, body) => ({
    status: 200,
    body: { action: body.action, driverTool: 'press_key', result: { structuredContent: { verified: true, effect: 'confirmed', delivery_mode: 'background' } } },
  }), async (server) => {
    const context = { imagePolicy: 'images', provider: 'codex', mutationEnabled: true, bridgeUrl: bridgeUrl(server), bridgeToken: TOKEN, sessionKey: SESSION_KEY, withCaptureGuard: noopGuard };
    const response = await handleCuaTool({ action: 'key', keyCombo: 'cmd+s', pid: 705, windowId: 156, deliveryMode: 'background' }, context);
    const parsed = JSON.parse(response.content[0].text);
    assert(parsed.verified === true && parsed.effect === 'confirmed' && parsed.verdict === 'done',
      'confirmed driver evidence must produce a done verdict');
  });

  // 17. suspected_noop recommends escalation but never auto-retries foreground.
  {
    let calls = 0;
    await withServer((url, body) => {
      calls += 1;
      return {
        status: 200,
        body: { action: body.action, driverTool: 'press_key', result: { structuredContent: { verified: false, effect: 'suspected_noop', escalation: { recommended: 'foreground' } } } },
      };
    }, async (server) => {
      const context = { imagePolicy: 'images', provider: 'codex', mutationEnabled: true, bridgeUrl: bridgeUrl(server), bridgeToken: TOKEN, sessionKey: SESSION_KEY, withCaptureGuard: noopGuard };
      const response = await handleCuaTool({ action: 'key', keyCombo: 'cmd+m', pid: 705, windowId: 156, deliveryMode: 'background' }, context);
      const parsed = JSON.parse(response.content[0].text);
      assert(parsed.verdict === 'escalate' && parsed.escalation.recommended === 'foreground',
        'suspected_noop must preserve the driver escalation recommendation');
      assert(calls === 1, 'the adapter must never auto-escalate to foreground');
    });
  }

  // 19. Semantic targets are supported by type/key/scroll, and drag is
  // forwarded with its full window-local path instead of being rejected.
  {
    const bodies = [];
    await withServer((url, body) => {
      bodies.push(body);
      return { status: 200, body: { action: body.action, driverTool: body.action, result: {} } };
    }, async (server) => {
      const context = {
        imagePolicy: 'images', provider: 'codex', mutationEnabled: true,
        bridgeUrl: bridgeUrl(server), bridgeToken: TOKEN, sessionKey: SESSION_KEY, withCaptureGuard: noopGuard,
        resolveElement: ({ pid, windowId }) => ({ pid, windowId, elementToken: 's00000009:7' }),
      };
      await handleCuaTool({ action: 'type', element: 7, pid: 684, windowId: 157, text: 'targeted' }, context);
      await handleCuaTool({ action: 'key', element: 7, pid: 684, windowId: 157, keyCombo: 'cmd+b' }, context);
      await handleCuaTool({ action: 'scroll', element: 7, pid: 684, windowId: 157, amount: 4 }, context);
      await handleCuaTool({ action: 'drag', pid: 684, windowId: 157, fromX: 10, fromY: 20, toX: 110, toY: 120, durationMs: 600, steps: 24 }, context);
      assert(bodies.slice(0, 3).every((body) => body.elementToken === 's00000009:7'),
        'type/key/scroll must resolve a semantic element to the opaque token');
      assert(bodies[3].action === 'drag' && bodies[3].fromX === 10 && bodies[3].toY === 120 && bodies[3].steps === 24,
        'drag coordinates and motion parameters must reach the authenticated bridge');
    });
  }

  // 20. A bounded capture prioritizes browser tab controls and exposes AX
  // frames in the same window-local coordinate space as the delivered PNG.
  {
    let snapshot = null;
    await withServer((url, body) => ({
      status: 200,
      body: { result: { structuredContent: {
        pid: 709,
        window_id: 9292,
        window_bounds: { x: 700, y: 30, width: 1200, height: 900 },
        cortex_screenshot_width: 600,
        cortex_screenshot_height: 450,
        cortex_coordinate_scale_x: 2,
        cortex_coordinate_scale_y: 2,
        elements: [
          { role: 'AXWindow', label: 'Chrome', element_index: 1, element_token: 's00000002:1', frame: { x: 700, y: 30, w: 1200, h: 900 } },
          { role: 'AXStaticText', label: 'large page content', element_index: 2, element_token: 's00000002:2', frame: { x: 900, y: 300, w: 200, h: 20 } },
          { role: 'AXTab', label: 'About Version', element_index: 90, element_token: 's00000002:90', frame: { x: 1100, y: 40, w: 200, h: 30 } },
          { role: 'AXButton', label: 'Close', element_index: 91, element_token: 's00000002:91', frame: { x: 1270, y: 45, w: 20, h: 20 } },
        ],
      } } },
    }), async (server) => {
      const context = {
        imagePolicy: 'ax-only', provider: 'codex', mutationEnabled: true,
        bridgeUrl: bridgeUrl(server), bridgeToken: TOKEN, sessionKey: SESSION_KEY, withCaptureGuard: noopGuard,
        recordSnapshot: (value) => { snapshot = value; },
      };
      const capture = await handleCuaTool({ action: 'capture', mode: 'ax', pid: 709, windowId: 9292, maxElements: 3 }, context);
      const payload = JSON.parse(capture.content[0].text);
      assert(payload.elements.map((item) => item.element).join(',') === '1,90,91',
        'bounded capture must retain window and browser tab controls before passive page text');
      assert(payload.elements[1].frame.x === 200 && payload.elements[1].frame.y === 5,
        'public AX frames must be normalized to delivered window-local screenshot pixels');
      assert(snapshot.coordinateScaleX === 2 && snapshot.coordinateScaleY === 2,
        'capture must retain the inverse resize transform for later pixel actions');
    });
  }

  // 21. Pixel coordinates read from a resized capture are converted back to
  // the driver PNG coordinate space before crossing the authenticated bridge.
  {
    let clickBody = null;
    await withServer((url, body) => {
      clickBody = body;
      return { status: 200, body: { action: 'click', driverTool: 'click', result: {} } };
    }, async (server) => {
      const context = {
        imagePolicy: 'images', provider: 'codex', mutationEnabled: true,
        bridgeUrl: bridgeUrl(server), bridgeToken: TOKEN, sessionKey: SESSION_KEY, withCaptureGuard: noopGuard,
        resolveCoordinates: (args) => ({ ...args, x: args.x * 2, y: args.y * 2 }),
      };
      await handleCuaTool({ action: 'click', pid: 709, windowId: 9292, x: 400, y: 20 }, context);
      assert(clickBody.x === 800 && clickBody.y === 40,
        'pixel actions must apply the fresh capture resize transform exactly once');
    });
  }

  // 22. A browser close shortcut is fail-closed when the fresh snapshot
  // exposes semantic Close/New Tab controls.
  {
    let crossedBridge = false;
    await withServer(() => {
      crossedBridge = true;
      return { status: 200, body: {} };
    }, async (server) => {
      const error = Object.assign(new Error('Use click(element=N) on the matching tab Close control instead of CMD+W.'), { code: 'semantic_close_required' });
      const context = {
        imagePolicy: 'images', provider: 'codex', mutationEnabled: true,
        bridgeUrl: bridgeUrl(server), bridgeToken: TOKEN, sessionKey: SESSION_KEY, withCaptureGuard: noopGuard,
        guardAction: () => { throw error; },
      };
      const response = await handleCuaTool({ action: 'key', pid: 709, windowId: 9292, keyCombo: 'CMD+W' }, context);
      const payload = JSON.parse(response.content[0].text);
      assert(payload.code === 'semantic_close_required' && crossedBridge === false,
        'browser close shortcuts must be refused locally when semantic Close controls are available');
    });
  }

  // 18. Capture records a snapshot and click(element=N) resolves the matching
  // opaque token without exposing that token in the public tool schema.
  {
    let snapshot = null;
    let clickBody = null;
    await withServer((url, body) => {
      if (body.action === 'capture') {
        return {
          status: 200,
          body: { result: { structuredContent: { pid: 684, window_id: 157, elements: [
            { role: 'AXButton', label: 'Save', element_index: 2, element_token: 's00000001:2', enabled: true, frame: { x: 32, y: 12, w: 40, h: 20 } },
          ] } } },
        };
      }
      clickBody = body;
      return { status: 200, body: { action: 'click', driverTool: 'click', result: {} } };
    }, async (server) => {
      const context = {
        imagePolicy: 'ax-only', provider: 'codex', mutationEnabled: true,
        bridgeUrl: bridgeUrl(server), bridgeToken: TOKEN, sessionKey: SESSION_KEY, withCaptureGuard: noopGuard,
        recordSnapshot: (value) => { snapshot = value; },
        resolveElement: ({ element, pid, windowId }) => {
          const item = snapshot?.elements?.find((entry) => entry.element_index === element);
          if (!item || snapshot.pid !== pid || snapshot.windowId !== windowId) throw new Error('stale snapshot');
          return { pid, windowId, elementToken: item.element_token };
        },
      };
      const capture = await handleCuaTool({ action: 'capture', mode: 'ax', pid: 684, windowId: 157 }, context);
      const capturePayload = JSON.parse(capture.content[0].text);
      assert(capturePayload.elements[0].element === 2 && capturePayload.elements[0].label === 'Save',
        'capture must expose a bounded semantic element index and label');
      assert(!capture.content[0].text.includes('s00000001:2'),
        'capture must keep the opaque driver token inside the MCP child');
      await handleCuaTool({ action: 'click', element: 2, pid: 684, windowId: 157 }, context);
      assert(clickBody?.elementToken === 's00000001:2' && clickBody.x === undefined && clickBody.y === undefined,
        'semantic click must attach the latest snapshot token instead of coordinates');
    });
  }

  {
    const calls = [];
    let snapshot;
    let guards = 0;
    await withServer((url, body) => {
      calls.push(body);
      if (body.action === 'list_windows') {
        const windows = body.onScreenOnly ? [] : [{ pid: 42, window_id: 7 }];
        return { status: 200, body: { result: { structuredContent: { windows } } } };
      }
      if (body.action === 'capture' && body.mode === 'vision') {
        return { status: 504, body: { code: 'cua_capture_timeout' } };
      }
      return { status: 200, body: { result: { structuredContent: { elements: [] } } } };
    }, async (server) => {
      const context = {
        imagePolicy: 'ax-only', provider: 'codex', mutationEnabled: true,
        bridgeUrl: bridgeUrl(server), bridgeToken: TOKEN, sessionKey: SESSION_KEY,
        withCaptureGuard: (run) => { guards++; return run(); },
        clearSnapshot: () => { snapshot = null; },
        recordSnapshot: (value) => { snapshot = value; },
      };
      const action = { action: 'key', pid: 42, windowId: 7, keyCombo: 'Tab' };
      const denied = await handleCuaTool({ ...action, observe: 'vision' }, context);
      assert(denied.isError && !calls.length, 'reject unsupported observation before mutation');
      const read = await handleCuaTool({ ...action, observe: 'ax' }, context);
      assert(!read.isError && calls.length === 2 && calls[1].action === 'capture'
        && snapshot.pid === 42 && snapshot.windowId === 7 && snapshot.hasImage === false && !guards,
        'AX observation must preserve target and clear pixel grounding');
      const failed = await handleCuaTool({ ...action, observe: 'vision' }, { ...context, imagePolicy: 'images' });
      assert(!failed.isError && calls.map(c => c.action).join() === 'key,capture,key,capture'
        && guards === 1 && snapshot === null && JSON.parse(failed.content[1].text).code === 'cua_capture_timeout'
        && !JSON.parse(failed.content[0].text).verified, 'failed observation must not replay or confirm input');
      if (process.platform === 'darwin') {
        const result = await handleCuaTool({ action: 'list_windows' }, context);
        assert(calls[4].onScreenOnly && calls[5].onScreenOnly === false
          && !JSON.parse(result.content[0].text).onScreenOnly, 'empty default list expands once');
        await handleCuaTool({ action: 'list_windows', onScreenOnly: true }, context);
        assert(calls.length === 7, 'explicit visible-only discovery must stay scoped');
      }
    });
  }

  // 23. Slice 3 (Dive latency): the public element list omits `enabled` when
  // the control is enabled (absence means enabled) but always keeps
  // `enabled: false` -- a disabled control looks identical yet refuses action.
  {
    await withServer(() => ({
      status: 200,
      body: { result: { structuredContent: { pid: 684, window_id: 157, elements: [
        { role: 'AXButton', label: 'Save', element_index: 2, element_token: 's00000001:2', enabled: true, frame: { x: 32, y: 12, w: 40, h: 20 } },
        { role: 'AXButton', label: 'Delete', element_index: 3, element_token: 's00000001:3', enabled: false, frame: { x: 80, y: 12, w: 40, h: 20 } },
      ] } } },
    }), async (server) => {
      const context = {
        imagePolicy: 'ax-only', provider: 'codex', mutationEnabled: true,
        bridgeUrl: bridgeUrl(server), bridgeToken: TOKEN, sessionKey: SESSION_KEY, withCaptureGuard: noopGuard,
      };
      const capture = await handleCuaTool({ action: 'capture', mode: 'ax', pid: 684, windowId: 157 }, context);
      const payload = JSON.parse(capture.content[0].text);
      assert(!('enabled' in payload.elements[0]),
        'enabled controls must omit the flag (absence means enabled)');
      assert(payload.elements[1].enabled === false,
        'disabled controls must keep enabled:false so the model sees the refusal risk');
    });
  }

  console.log('PASS verify-computer-use-contract');
}

main().catch((err) => {
  console.error('FAIL verify-computer-use-contract:', err?.message || err);
  process.exitCode = 1;
});
