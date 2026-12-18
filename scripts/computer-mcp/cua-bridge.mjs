import { setTimeout as delay } from 'node:timers/promises';
import { assertCuaActionAllowed } from './cua-policy.mjs';
import { cuaResponse } from './cua-response.mjs';
import { compactAxTree } from './cua-ax-compact.mjs';
import { readCacheGet, readCacheSet } from './cua-read-cache.mjs';

// Stage D: real wiring to the authenticated Electron cua-driver bridge
// (electron/computer-control-main.js's handleCuaRequest, Stage C).
// Stage F: adds visible target-focused mutation (click/type/key/scroll/drag), flag-gated by
// context.mutationEnabled and the provider matrix in cua-policy.mjs -- both
// host-derived, never model-suppliable.

const MAX_AX_TEXT_BYTES = 64 * 1024;
const MAX_ELEMENTS = 200;
const DEFAULT_ELEMENTS = 100;
const MAX_IMAGE_BYTES = 1.5 * 1024 * 1024;

function truncateText(value, maxBytes) {
  const text = typeof value === 'string' ? value : JSON.stringify(value ?? {});
  const buf = Buffer.from(text, 'utf8');
  if (buf.length <= maxBytes) return { text, truncated: false };
  return { text: buf.subarray(0, maxBytes).toString('utf8'), truncated: true };
}

function truncateElements(list, max) {
  if (!Array.isArray(list) || list.length <= max) return { list: Array.isArray(list) ? list : [], truncated: false };
  return { list: list.slice(0, max), truncated: true };
}

// Verified against a real installed cua-driver-rs v0.19.3 binary's actual
// tool responses (not guessed): every tool's MCP result carries a short
// human summary in `content[].text` (e.g. "Found 206 window(s)."), never the
// structured payload -- the real data is a sibling top-level `structuredContent`
// field. `raw` here is the whole `{content, structuredContent}` result object.
function firstArray(raw, keys) {
  const candidates = [raw, raw?.structuredContent];
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) return candidate;
    for (const key of keys) {
      if (Array.isArray(candidate?.[key])) return candidate[key];
    }
  }
  return [];
}

/**
 * Verified against a real installed cua-driver-rs v0.19.3 binary: NEITHER
 * `get_desktop_state` nor `get_window_state` puts the image in
 * `structuredContent` -- both return it as an MCP `content[]` image block and
 * leave only `screenshot_width`/`_height`/`_scale`/`_mime_type` in the
 * structured payload. `screenshot_png_b64` is the *normalized* field that
 * electron/cua-driver-service.mjs's captureViaFile writes after downscaling,
 * so it is the preferred source; the content-block fallback below covers any
 * capture that did not take that path. Reading only `structuredContent` is
 * what made every `mode=som` capture return `cua_capture_no_image`.
 */
function extractImage(result) {
  const sc = result?.structuredContent;
  const candidate = sc?.screenshot_png_b64 ?? sc?.image ?? sc?.screenshot ?? sc?.data
    ?? result?.image ?? result?.screenshot ?? result?.data ?? null;
  if (typeof candidate === 'string') {
    return { data: candidate, mimeType: sc?.screenshot_mime_type || result?.mimeType || 'image/png' };
  }
  if (typeof candidate?.data === 'string') return { data: candidate.data, mimeType: candidate.mimeType || 'image/png' };
  const block = Array.isArray(result?.content) ? result.content.find((entry) => entry?.type === 'image' && typeof entry.data === 'string') : null;
  if (block) return { data: block.data, mimeType: block.mimeType || sc?.screenshot_mime_type || 'image/png' };
  return null;
}

/**
 * The AX payload for `mode=ax`, taken from the structured fields rather than
 * from a JSON dump of the whole result. Serializing the whole result spent the
 * entire byte budget on the driver's base64 image content block (which sorts
 * ahead of `structuredContent`), so the tree the model actually asked for was
 * truncated away before it was ever reached.
 */
function extractAx(result) {
  const sc = result?.structuredContent;
  if (!sc || typeof sc !== 'object') return result ?? {};
  const { tree_markdown: treeMarkdown, elements, element_count: elementCount,
    total_element_count: totalElementCount, degraded, degraded_reason: degradedReason,
    window_bounds: windowBounds, pid, window_id: windowId } = sc;
  return { pid, window_id: windowId, window_bounds: windowBounds, element_count: elementCount,
    total_element_count: totalElementCount, degraded, degraded_reason: degradedReason,
    elements, tree_markdown: treeMarkdown };
}

function captureElements(result) {
  const ax = extractAx(result);
  return Array.isArray(ax?.elements) ? ax.elements : [];
}

function captureGeometry(result) {
  const sc = result?.structuredContent || {};
  const bounds = sc.window_bounds || sc.bounds || null;
  const width = Number(sc.cortex_screenshot_width);
  const height = Number(sc.cortex_screenshot_height);
  const boundsWidth = Number(bounds?.width ?? bounds?.w);
  const boundsHeight = Number(bounds?.height ?? bounds?.h);
  return {
    bounds,
    xScale: width > 0 && boundsWidth > 0 ? width / boundsWidth : 1,
    yScale: height > 0 && boundsHeight > 0 ? height / boundsHeight : 1,
    coordinateScaleX: Number(sc.cortex_coordinate_scale_x) || 1,
    coordinateScaleY: Number(sc.cortex_coordinate_scale_y) || 1,
  };
}

function screenshotLocalFrame(frame, geometry) {
  if (!frame || !geometry?.bounds) return frame ?? null;
  const x = Number(frame.x);
  const y = Number(frame.y);
  const w = Number(frame.w ?? frame.width);
  const h = Number(frame.h ?? frame.height);
  const originX = Number(geometry.bounds.x);
  const originY = Number(geometry.bounds.y);
  if (![x, y, w, h, originX, originY].every(Number.isFinite)) return frame;
  return {
    x: Math.round((x - originX) * geometry.xScale),
    y: Math.round((y - originY) * geometry.yScale),
    w: Math.round(w * geometry.xScale),
    h: Math.round(h * geometry.yScale),
  };
}

function publicElement(item, geometry) {
  const index = item?.element_index ?? item?.index;
  const label = item?.label ?? item?.title ?? item?.name ?? item?.value ?? '';
  // Slice 3 (Dive latency): `enabled: true` is the common case and costs
  // ~16 bytes on every one of up to 200 elements. Omit it; absence means
  // enabled. `enabled: false` is always kept -- a disabled control looks
  // identical but refuses the action, so the model must see the flag.
  const enabled = item?.enabled !== false ? {} : { enabled: false };
  return {
    element: index,
    role: item?.role ?? item?.type ?? null,
    label: typeof label === 'string' ? label.slice(0, 240) : '',
    ...enabled,
    frame: screenshotLocalFrame(item?.frame ?? item?.bounds, geometry),
  };
}

function elementPriority(item) {
  const role = String(item?.role ?? item?.type ?? '').toLowerCase();
  const label = String(item?.label ?? item?.title ?? item?.name ?? '').toLowerCase();
  if (role.includes('window')) return 0;
  if (role.includes('tab') || /^(close|new tab|tab search)$/.test(label)) return 1;
  if (role.includes('textfield') || role.includes('textarea')) return 2;
  if (role.includes('button') || role.includes('checkbox') || role.includes('radio')) return 3;
  return 4;
}

function boundedCaptureElements(result, requested) {
  const all = captureElements(result);
  const limit = Number.isInteger(requested) ? Math.min(MAX_ELEMENTS, Math.max(1, requested)) : DEFAULT_ELEMENTS;
  const geometry = captureGeometry(result);
  // Browser tab strips and other actionable controls often appear after a
  // large web-area subtree in the native depth-first AX walk. Keep native
  // element indices, but rank controls ahead of passive text so even a small
  // capture budget exposes the safe semantic route instead of inviting pixel
  // guesses or global keyboard shortcuts.
  const ranked = all.map((item, order) => ({ item, order }))
    .sort((a, b) => elementPriority(a.item) - elementPriority(b.item) || a.order - b.order);
  return { all, visible: ranked.slice(0, limit).map(({ item }) => publicElement(item, geometry)), truncated: all.length > limit, geometry };
}

function rememberSnapshot(context, args, raw, elements, geometry, hasImage) {
  const ax = extractAx(raw);
  context.recordSnapshot?.({
    pid: args.pid ?? ax?.pid,
    windowId: args.windowId ?? ax?.window_id,
    elements,
    hasImage,
    coordinateScaleX: geometry?.coordinateScaleX,
    coordinateScaleY: geometry?.coordinateScaleY,
  });
}

function resolveSemanticAction(args, context) {
  if (!['click', 'type', 'key', 'scroll'].includes(args.action) || args.element === undefined || args.elementToken) return args;
  const resolved = context.resolveElement?.(args);
  if (!resolved) {
    const error = new Error('Semantic element targeting is unavailable. Capture the target window again.');
    error.code = 'snapshot_required';
    throw error;
  }
  return { ...args, ...resolved };
}

function resolvePixelAction(args, context) {
  if (args.element !== undefined || args.elementToken) return args;
  if (!['click', 'scroll', 'drag'].includes(args.action)) return args;
  return context.resolveCoordinates?.(args) || args;
}

function base64ByteLength(b64) {
  const clean = String(b64).replace(/=+$/, '');
  return Math.floor((clean.length * 3) / 4);
}

async function postToBridge(context, path, body) {
  const res = await fetch(`${context.bridgeUrl}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${context.bridgeToken}` },
    body: JSON.stringify(body),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(payload?.error || `cua bridge request to ${path} failed with HTTP ${res.status}`);
    err.code = payload?.code || 'cua_bridge_error';
    throw err;
  }
  return payload;
}

function cuaStatus(context) {
  return postToBridge(context, '/cua/status', { sessionKey: context.sessionKey });
}

function cuaCall(context, action, args) {
  return postToBridge(context, '/cua/call', {
    sessionKey: context.sessionKey,
    action,
    mode: args?.mode,
    timeoutMs: args?.timeoutMs,
    pid: args?.pid,
    onScreenOnly: args?.onScreenOnly,
    windowId: args?.windowId,
    deliveryMode: args?.deliveryMode,
    x: args?.x,
    y: args?.y,
    elementToken: args?.elementToken,
    button: args?.button,
    count: args?.count,
    text: args?.text,
    keyCombo: args?.keyCombo,
    amount: args?.amount,
    axis: args?.axis,
    fromX: args?.fromX,
    fromY: args?.fromY,
    toX: args?.toX,
    toY: args?.toY,
    durationMs: args?.durationMs,
    steps: args?.steps,
  });
}

function actionSemantics(callResult, requestedDelivery) {
  const raw = callResult?.result;
  const data = raw?.structuredContent && typeof raw.structuredContent === 'object'
    ? raw.structuredContent
    : (raw && typeof raw === 'object' ? raw : {});
  const verified = typeof data.verified === 'boolean' ? data.verified : undefined;
  const effect = typeof data.effect === 'string' ? data.effect : undefined;
  const code = typeof data.code === 'string' ? data.code : undefined;
  const escalation = data.escalation && typeof data.escalation === 'object' ? data.escalation : undefined;
  let verdict = 'verify_fresh_state';
  if (verified === true || effect === 'confirmed') verdict = 'done';
  else if (effect === 'suspected_noop' || code || raw?.isError === true) verdict = 'escalate';
  return {
    verified: verified ?? false,
    effect: effect ?? 'unverifiable',
    escalation: escalation ?? 'none',
    path: typeof data.path === 'string' ? data.path : 'cua-driver',
    degraded: typeof data.degraded === 'boolean' ? data.degraded : false,
    delivery_mode: typeof data.delivery_mode === 'string' ? data.delivery_mode : (requestedDelivery || 'foreground'),
    verdict,
    ...(code ? { driver_code: code } : {}),
    ...(data.meta && typeof data.meta === 'object' ? { meta: data.meta } : {}),
  };
}

export async function handleCuaTool(args, context) {
  try {
    assertCuaActionAllowed(args, context);
  } catch (err) {
    return cuaResponse(err?.code || 'invalid_request', err?.message || 'computer_use call rejected.', {
      action: args?.action,
    });
  }

  if (context.imagePolicy === 'ax-only' && ['som', 'vision'].includes(args.mode)) {
    return cuaResponse('image_mode_unsupported', 'This provider supports mode=ax only for computer_use.', {
      action: args.action,
      mode: 'ax',
    });
  }

  if (!context.bridgeUrl || !context.bridgeToken || !context.sessionKey) {
    return cuaResponse(
      'cua_service_unavailable',
      'Background computer-use capture is unavailable: the authenticated Electron driver service is not reachable from this session.',
      { action: args.action },
    );
  }

  try {
    if (args.action === 'status' || args.action === 'doctor') {
      const result = await cuaStatus(context);
      return cuaResponse('cua_status', 'CuaDriver service status.', {
        verified: true, effect: 'read', escalation: 'none', degraded: false, delivery_mode: 'text', verdict: 'done',
        action: args.action, running: !!result.running, sessions: result.sessions ?? 0,
      }, false);
    }

    if (args.action === 'wait') {
      const result = await cuaCall(context, 'wait', args);
      return cuaResponse('cua_wait_complete', 'Wait complete.', {
        verified: true, effect: 'read', escalation: 'none', degraded: false, delivery_mode: 'text', verdict: 'done',
        action: args.action, waitedMs: result?.waitedMs ?? null,
      }, false);
    }

    if (args.action === 'list_apps' || args.action === 'list_windows') {
      // Cache only application discovery. Never reuse window targets.
      const cacheable = args.action === 'list_apps';
      const cached = cacheable ? readCacheGet(args.action, {}) : null;
      const macWindows = !cacheable && process.platform === 'darwin';
      const onScreenOnly = macWindows ? args.onScreenOnly ?? (args.pid === undefined) : undefined;
      let result = cached ?? await cuaCall(context, args.action, { ...args, onScreenOnly });
      let visibleOnly = onScreenOnly;
      if (onScreenOnly && args.onScreenOnly === undefined && result?.result?.structuredContent?.windows?.length === 0) {
        result = await cuaCall(context, args.action, { ...args, onScreenOnly: false });
        visibleOnly = false;
      }
      if (cacheable && !cached) readCacheSet(args.action, {}, result);
      const raw = firstArray(result?.result, ['items', 'apps', 'windows']);
      const { list, truncated } = truncateElements(raw, MAX_ELEMENTS);
      return cuaResponse('cua_list_result', `${args.action} result.`, {
        verified: true, effect: 'read', escalation: 'none', degraded: truncated, delivery_mode: 'text', verdict: 'done',
        action: args.action, items: list, truncated,
        ...(macWindows ? { onScreenOnly: visibleOnly, ...(visibleOnly ? { hint: 'For other Spaces call list_windows with onScreenOnly=false.' } : {}) } : {}),
      }, false);
    }

    if (args.action === 'capture') {
      context.clearSnapshot?.();
      const mode = args.mode || 'ax';
      const runCapture = () => cuaCall(context, 'capture', { ...args, mode });
      // Doc §13 stage 5: only capture modes carrying screen image evidence
      // are subject to the HUD capture-exclusion guard; an AX-only walk never
      // sees pixels, so guarding it would just be a pointless HUD flicker.
      const result = mode === 'ax' ? await runCapture() : await context.withCaptureGuard(runCapture);
      const raw = result?.result;
      const semantic = boundedCaptureElements(raw, args.maxElements);
      if (mode === 'ax') {
        rememberSnapshot(context, args, raw, semantic.all, semantic.geometry, false);
        // Raw driver elements carry opaque element_token values. Keep those
        // inside the MCP child snapshot; the model receives only the
        // sanitized semantic list alongside the token-free AX tree metadata.
        const { elements: _privateElements, ...publicAx } = extractAx(raw);
        // Slice 1 (Dive latency): the driver's per-node `actions=[...]`
        // suffixes cost ~5x the tree content on a real 691-element walk and
        // pushed the useful tail past the byte cap. Compact first so the
        // truncation below cuts real content last, not first.
        let axCompaction = null;
        if (typeof publicAx.tree_markdown === 'string') {
          const compacted = compactAxTree(publicAx.tree_markdown);
          publicAx.tree_markdown = compacted.text;
          axCompaction = { removedBytes: compacted.removedBytes, keptRareCount: compacted.keptRareCount };
        }
        const { text, truncated } = truncateText(publicAx, MAX_AX_TEXT_BYTES);
        return cuaResponse('cua_capture_ax', 'Accessibility-tree capture.', {
          verified: true, effect: 'read', escalation: 'none', degraded: truncated || semantic.truncated, delivery_mode: 'text', verdict: 'done',
          action: args.action, mode, ax: text, elements: semantic.visible,
          totalElements: semantic.all.length, truncated: truncated || semantic.truncated,
          ...(axCompaction ? { axCompaction } : {}),
        }, false);
      }

      const image = extractImage(raw);
      if (!image) {
        return cuaResponse('cua_capture_no_image', 'The driver did not return image data for this capture mode.', {
          action: args.action, mode,
        });
      }
      const imageBytes = base64ByteLength(image.data);
      if (imageBytes > MAX_IMAGE_BYTES) {
        // Hard reject rather than resize: no verified image-processing step
        // is wired into this bridge, and resizing blind against an
        // unverified byte stream risks handing a model corrupt image data.
        return cuaResponse('cua_capture_oversized', 'The captured image exceeds the size cap and was withheld.', {
          action: args.action, mode, imageBytes,
        });
      }
      rememberSnapshot(context, args, raw, semantic.all, semantic.geometry, true);
      return {
        content: [
          { type: 'image', data: image.data, mimeType: image.mimeType },
          { type: 'text', text: JSON.stringify({
            verified: true, effect: 'read', escalation: 'none', path: 'cua-driver', degraded: false,
            delivery_mode: 'image', verdict: 'done', code: 'cua_capture_image', action: args.action, mode,
            elements: semantic.visible, totalElements: semantic.all.length, truncated: semantic.truncated,
          }) },
        ],
        isError: false,
      };
    }

    if (['click', 'scroll', 'type', 'key', 'drag'].includes(args.action)) {
      // The Electron bridge already arbitrated a click/scroll's point against
      // the Chat HUD's bounds before this resolved (or failed explicitly --
      // never blind). This bridge has no signal from the driver confirming
      // the mutation actually landed as intended, so it reports `verified:
      // false` and `verdict: 'verify_fresh_state'` rather than `done`: the
      // caller should re-capture before trusting the new state.
      if (args.observe !== undefined && (!['ax', 'som', 'vision'].includes(args.observe)
          || (context.imagePolicy === 'ax-only' && args.observe !== 'ax'))) {
        return cuaResponse('invalid_observation', 'Choose a supported observation mode before acting.', { action: args.action });
      }
      context.guardAction?.(args);
      const effectiveArgs = resolvePixelAction(resolveSemanticAction(args, context), context);
      const result = await cuaCall(context, effectiveArgs.action, effectiveArgs);
      const semantics = actionSemantics(result, effectiveArgs.deliveryMode);
      const responseCode = semantics.verdict === 'done'
        ? 'cua_mutation_confirmed'
        : semantics.verdict === 'escalate'
          ? 'cua_mutation_escalation_required'
          : 'cua_mutation_unverified';
      const responseMessage = semantics.verdict === 'done'
        ? `${args.action} was confirmed by the driver.`
        : semantics.verdict === 'escalate'
          ? `${args.action} may not have taken effect; inspect fresh state before escalating.`
          : `${args.action} delivery is unverified and is not a successful completion.`;
      const response = cuaResponse(responseCode, responseMessage, {
        ...semantics, action: args.action, driverTool: result?.driverTool,
        required_next_action: semantics.verdict === 'done'
          ? 'The driver confirmed the effect.'
          : semantics.verdict === 'escalate'
            ? 'Inspect fresh target state first. The action already used verified foreground focus; do not repeat it without new evidence.'
            : 'Do not say Done, success, or imply completion. Take a fresh target capture and prove the exact requested effect; if the evidence cannot prove it, explicitly report the action as unverified.',
      }, false);
      if (!args.observe) return response;
      // Never retry the mutation if its follow-up read fails. Re-enter the
      // ordinary capture path for HUD exclusion, provider limits and tokens.
      // Chrome can paint the new viewport before its scrollend handler
      // updates controls. Allow one settling interval, never poll frames.
      if (process.platform === 'darwin' && args.action === 'scroll') await delay(180);
      try {
        context.beforeObservation?.();
      } catch (error) {
        const summary = JSON.parse(response.content[0].text);
        summary.degraded = true;
        summary.observation_error = error.code || 'cancelled';
        summary.required_next_action = 'Control stopped after dispatch. Do not replay or request more input.';
        return { content: [{ type: 'text', text: JSON.stringify(summary) }], isError: false };
      }
      const observed = await handleCuaTool({
        action: 'capture', mode: args.observe, pid: effectiveArgs.pid, windowId: effectiveArgs.windowId,
        maxElements: args.maxElements,
      }, context);
      const summary = JSON.parse(response.content[0].text);
      summary.required_next_action = observed.isError
        ? 'Observation failed after dispatch. Check fresh state before deciding what to do. Do not replay the action.'
        : 'Inspect the attached fresh observation. Only claim effects it proves.';
      return { content: [{ type: 'text', text: JSON.stringify(summary) }, ...observed.content], isError: false };
    }

    return cuaResponse('cua_service_unavailable', 'Unsupported computer_use action.', { action: args.action });
  } catch (err) {
    if (err?.code === 'cua_capture_timeout') {
      return cuaResponse(err.code, 'Image capture timed out. Use mode=ax for text and controls. Do not act on old pixels.', { action: args.action });
    }
    return cuaResponse(err?.code || 'cua_bridge_error', err?.message || 'The computer-use driver call failed.', {
      action: args.action,
    });
  }
}
