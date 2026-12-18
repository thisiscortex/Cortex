#!/usr/bin/env node
/**
 * CUA-only computer-control MCP server for Chat HUD turns.
 *
 * This intentionally has no dependency on the legacy Nut.js input stack.
 * HUD turns must never load or advertise the classic mouse/keyboard tools:
 * every computer action goes through the authenticated CuaDriver bridge,
 * whose native work runs outside the Electron main process.
 */
import '../action-log/tap.mjs';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { resolveCuaCapability } from './cua-capability.mjs';
import { appendChainedLine, elapsedMs } from './audit-chain.mjs';
import { GUARD_RUNNING, guardRefusalMessage, readGuardState } from './guard-state.mjs';
import { resolveCuaTool, isMutatingCuaAction } from './cua-schema.mjs';
import { providerCanMutateCua } from './cua-policy.mjs';
import { runCuaBatch } from './cua-batch.mjs';
import { cuaResponse } from './cua-response.mjs';
import { handleCuaTool } from './cua-bridge.mjs';
import { announceTool } from './computer-caption.mjs';

const CUA_AVAILABLE = resolveCuaCapability();
const CUA_IMAGE_POLICY = process.env.CC_IMAGE_POLICY || 'ax-only';
const CUA_BRIDGE_TOKEN = process.env.CC_CUA_BRIDGE_TOKEN || '';
const CUA_MUTATION_ENABLED = process.env.CC_CUA_MUTATION_ENABLED === '1';
const CUA_PROVIDER = process.env.CC_PROVIDER || '';
const CUA_TOOL = resolveCuaTool({
  batchEnabled: true,
  mutationEnabled: CUA_MUTATION_ENABLED,
  providerCanMutate: providerCanMutateCua(CUA_PROVIDER),
});
const ACTION_PROXY_URL = process.env.CC_ACTION_PROXY_URL || '';
const SESSION_ID = process.env.CC_SESSION_ID || 'unscoped';
const LOG_DIR = process.env.CC_LOG_DIR || path.join(os.homedir(), '.cortex', 'logs');
const STOP_FILE = process.env.CC_STOP_FILE || path.join(os.homedir(), '.cortex', 'computer-control.stop');
const STOP_FILE_MAX_AGE_MS = 10 * 60 * 1000;

const RATE_LIMIT_SECOND = 10;
const RATE_LIMIT_MINUTE = 300;
const mutationTimestamps = [];
let latestSnapshot = null;

function normalizedCombo(value) {
  const aliases = { command: 'cmd', meta: 'cmd', '⌘': 'cmd' };
  return String(value || '').toLowerCase().split('+').map((part) => aliases[part.trim()] || part.trim()).filter(Boolean).sort().join('+');
}

function recordSnapshot({ pid, windowId, elements, hasImage, coordinateScaleX = 1, coordinateScaleY = 1 }) {
  if (!Number.isInteger(pid) || !Number.isInteger(windowId)) {
    latestSnapshot = null;
    return;
  }
  const tokens = new Map();
  const semanticCloseElements = [];
  let hasNewTabControl = false;
  for (const item of Array.isArray(elements) ? elements : []) {
    const index = item?.element_index ?? item?.index;
    const token = item?.element_token ?? item?.token;
    if (Number.isInteger(index) && index > 0 && typeof token === 'string' && token) tokens.set(index, token);
    const label = String(item?.label ?? item?.title ?? item?.name ?? '').trim().toLowerCase();
    if (label === 'close' && Number.isInteger(index) && index > 0) semanticCloseElements.push(index);
    if (label === 'new tab') hasNewTabControl = true;
  }
  latestSnapshot = {
    hasImage,
    pid, windowId, tokens,
    coordinateScaleX: Number.isFinite(coordinateScaleX) && coordinateScaleX > 0 ? coordinateScaleX : 1,
    coordinateScaleY: Number.isFinite(coordinateScaleY) && coordinateScaleY > 0 ? coordinateScaleY : 1,
    semanticCloseElements,
    hasNewTabControl,
  };
}

function resolveElement({ element, pid, windowId }) {
  if (!Number.isInteger(element) || element < 1) return null;
  if (!latestSnapshot) throw Object.assign(new Error('No semantic snapshot is active. Capture the target window first.'), { code: 'snapshot_required' });
  const resolvedPid = pid ?? latestSnapshot.pid;
  const resolvedWindowId = windowId ?? latestSnapshot.windowId;
  if (resolvedPid !== latestSnapshot.pid || resolvedWindowId !== latestSnapshot.windowId) {
    throw Object.assign(new Error('The semantic element belongs to a different window snapshot. Capture this target again.'), { code: 'snapshot_target_mismatch' });
  }
  const elementToken = latestSnapshot.tokens.get(element);
  if (!elementToken) throw Object.assign(new Error('The semantic element is missing or stale. Capture the target again.'), { code: 'stale_element' });
  return { pid: resolvedPid, windowId: resolvedWindowId, elementToken };
}

function resolveCoordinates(args) {
  if (!latestSnapshot?.hasImage || args.pid !== latestSnapshot.pid || args.windowId !== latestSnapshot.windowId) {
    throw Object.assign(new Error('Pixel coordinates require a fresh capture of this exact window.'), { code: 'snapshot_target_mismatch' });
  }
  const sx = latestSnapshot.coordinateScaleX;
  const sy = latestSnapshot.coordinateScaleY;
  const scaled = { ...args };
  for (const key of ['x', 'fromX', 'toX']) if (Number.isFinite(scaled[key])) scaled[key] *= sx;
  for (const key of ['y', 'fromY', 'toY']) if (Number.isFinite(scaled[key])) scaled[key] *= sy;
  return scaled;
}

function guardAction(args) {
  if (args?.action !== 'key' || normalizedCombo(args.keyCombo) !== 'cmd+w') return;
  if (!latestSnapshot?.hasNewTabControl || latestSnapshot.semanticCloseElements.length === 0) return;
  const elements = latestSnapshot.semanticCloseElements.join(', ');
  throw Object.assign(new Error(`This browser snapshot exposes semantic Close controls (${elements}). Use click(element=N) on the matching tab Close control instead of CMD+W.`), { code: 'semantic_close_required' });
}

function checkRunning(signal) {
  if (signal?.aborted) throw Object.assign(new Error('Computer use cancelled.'), { code: 'cancelled' });
  const guard = readGuardState(STOP_FILE, STOP_FILE_MAX_AGE_MS);
  if (guard.state !== GUARD_RUNNING) {
    throw Object.assign(new Error(guardRefusalMessage(guard)), { code: 'computer_control_stopped' });
  }
}

function mutationAllowedNow(signal) {
  checkRunning(signal);
  const now = Date.now();
  while (mutationTimestamps.length && now - mutationTimestamps[0] > 60_000) mutationTimestamps.shift();
  if (mutationTimestamps.filter((ts) => now - ts <= 1000).length >= RATE_LIMIT_SECOND || mutationTimestamps.length >= RATE_LIMIT_MINUTE) {
    throw new Error('computer-use mutating action rate limit exceeded');
  }
  mutationTimestamps.push(now);
}

function appendAuditLine(args, outcome) {
  const redactedArgs = {
    action: args?.action,
    mode: args?.mode,
    pid: args?.pid,
    windowId: args?.windowId,
    deliveryMode: args?.deliveryMode,
    element: args?.element,
    hasElementToken: typeof args?.elementToken === 'string',
    textLength: typeof args?.text === 'string' ? args.text.length : undefined,
    keyComboLength: typeof args?.keyCombo === 'string' ? args.keyCombo.length : undefined,
    fromX: args?.fromX,
    fromY: args?.fromY,
    toX: args?.toX,
    toY: args?.toY,
    durationMs: args?.durationMs,
    steps: args?.steps,
  };
  try {
    appendChainedLine(path.join(LOG_DIR, 'computer-control.jsonl'), {
      ts: new Date().toISOString(), session: SESSION_ID, tool: 'computer_use',
      args: redactedArgs, ...outcome,
    });
  } catch {
    // Audit failure must not leak captured/typed content or crash the MCP child.
  }
}

async function proxyAction(name) {
  const response = await fetch(ACTION_PROXY_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, args: {} }),
  });
  if (!response.ok) throw new Error(`action proxy failed with HTTP ${response.status}`);
  return response.json();
}

async function withChatHudCaptureGuard(run) {
  if (!ACTION_PROXY_URL) return run();
  let prepared = false;
  try {
    prepared = !!(await proxyAction('chat_hud_prepare_capture'))?.hidden;
  } catch {
    // Capture remains available when HUD arbitration is unavailable.
  }
  try {
    return await run();
  } finally {
    if (prepared) await proxyAction('chat_hud_restore_capture').catch(() => {});
  }
}

const server = new Server(
  { name: 'computer-control-cua', version: '1.0.0' },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: CUA_AVAILABLE ? [CUA_TOOL] : [] }));

async function handleRequest(req, signal) {
  const { name, arguments: args = {} } = req.params;
  if (name !== 'computer_use') {
    return { content: [{ type: 'text', text: 'Error: This HUD turn only exposes computer_use.' }], isError: true };
  }
  if (!CUA_AVAILABLE) {
    return { content: [{ type: 'text', text: 'Error: computer_use is unavailable because the CuaDriver installation is not eligible.' }], isError: true };
  }
  const context = {
    imagePolicy: CUA_IMAGE_POLICY,
    bridgeUrl: ACTION_PROXY_URL,
    bridgeToken: CUA_BRIDGE_TOKEN,
    sessionKey: process.env.CC_SESSION_KEY || '',
    mutationEnabled: CUA_MUTATION_ENABLED,
    provider: CUA_PROVIDER,
    withCaptureGuard: withChatHudCaptureGuard,
    beforeObservation: () => checkRunning(signal),
    clearSnapshot: () => { latestSnapshot = null; },
    recordSnapshot,
    resolveElement,
    resolveCoordinates,
    guardAction,
  };
  async function dispatch(step) {
    const started = Date.now();
    const mutating = isMutatingCuaAction(step?.action);
    let result;
    try {
      if (mutating) mutationAllowedNow(signal);
      else if (signal?.aborted) throw new Error('Computer use cancelled.');
      announceTool('computer_use', step);
      result = await handleCuaTool(step, context);
    } catch (error) {
      result = cuaResponse(error?.code || 'computer_use_failed', error.message || String(error), { action: step?.action });
    }
    if (mutating) appendAuditLine(step, { ok: !result.isError, durationMs: elapsedMs(started) });
    return result;
  }
  return args?.action === 'batch' ? runCuaBatch(args, context, dispatch) : dispatch(args);
}

// A batch and its final snapshot must not interleave with another call in
// the same MCP child. Re-check cancellation after waiting for the queue.
let queue = Promise.resolve();
server.setRequestHandler(CallToolRequestSchema, (req, { signal }) => {
  const current = queue.then(() => handleRequest(req, signal));
  queue = current.catch(() => {});
  return current;
});

const transport = new StdioServerTransport();
await server.connect(transport);
