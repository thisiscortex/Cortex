import { NextResponse } from 'next/server';
import { internalBrowserCapabilitySessionId } from '@/lib/internal-browser-capability';
import { activeTurnSnapshot } from '@/lib/turn-control-registry';
import { handoffWindowForTurn, requestMandatoryApproval, sendTurnHandoffEvent } from '@/lib/approval-registry';
import { findRawSessionBackend, getScopedSessionSettings, type SessionSettings } from '@/lib/session-settings';
import { computerBackendsFor, resolveBackendWithPriority } from '@/lib/computer-backend';
import { availableBackend, prefersSkyreverse } from '@/lib/skyreverse-runtime';
import { sessionCatalogHomeIdentity } from '@/lib/session-catalog/service';
import { readMacPermissions, revealMacPermission } from '@/lib/cua/permission-bridge';
import {
  describeChanges, parseSettingsPatch, pickAgentSettings, SessionSettingsToolError, AGENT_SETTABLE_KEYS,
} from '@/lib/session-settings-mcp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store' };
const MAX_BODY_BYTES = 8 * 1024;
const TOOLS = [
  'session_settings_read', 'session_settings_set', 'composer_open_file_picker',
  'computer_permissions_read', 'computer_permissions_open',
] as const;
const MAX_REASON_CHARS = 200;

const PERMISSION_STATUS_NOTE = 'granted/denied is Cortex\'s own macOS grant. unknown means the probe could not run (not a denial). Screen Recording changes may need Cortex restarted to take effect.';

const NEXT_TURN_NOTE = 'Saved for this session. Tool access is attached when a turn starts, so newly enabled tools appear on the next user message, not in this turn.';

async function readEnvelope(request: Request): Promise<{ tool: typeof TOOLS[number]; args: unknown }> {
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || '')) {
    throw new SessionSettingsToolError('invalid_content_type', 'Content-Type must be application/json.', 415);
  }
  const text = await request.text();
  if (Buffer.byteLength(text) > MAX_BODY_BYTES) throw new SessionSettingsToolError('request_too_large', 'Request is too large.', 413);
  let body: unknown;
  try { body = JSON.parse(text); } catch { throw new SessionSettingsToolError('invalid_json', 'Invalid JSON.'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new SessionSettingsToolError('invalid_arguments', 'Body must be an object.');
  const { tool, arguments: args } = body as Record<string, unknown>;
  if (typeof tool !== 'string' || !(TOOLS as readonly string[]).includes(tool)) {
    throw new SessionSettingsToolError('invalid_arguments', 'Unknown session settings tool.');
  }
  return { tool: tool as typeof TOOLS[number], args: args ?? {} };
}

export async function POST(request: Request) {
  try {
    const origin = new URL(request.url).origin;
    const turnId = request.headers.get('X-Cortex-Turn-Id') || '';
    const capability = request.headers.get('X-Cortex-Capability') || '';
    const ownerSessionId = internalBrowserCapabilitySessionId(capability, origin);
    const snapshot = turnId ? activeTurnSnapshot(turnId) : null;
    if (!ownerSessionId || !snapshot || snapshot.stopRequested || !snapshot.slug || !snapshot.sessionId
      || ownerSessionId !== snapshot.sessionId) {
      throw new SessionSettingsToolError('settings_capability_invalid', 'Session settings require an active typed Cortex session turn.', 403);
    }
    const { provider, slug, sessionId } = snapshot;
    const identity = { provider, providerHomeKey: sessionCatalogHomeIdentity(provider), sessionId } as const;
    const { tool, args } = await readEnvelope(request);
    // The backend the next turn would really run, not the default-filled row.
    const agentView = (settings: SessionSettings) => pickAgentSettings({
      ...settings,
      computerBackend: availableBackend(resolveBackendWithPriority(provider, findRawSessionBackend(provider, sessionId), prefersSkyreverse())),
    });
    const current = agentView(getScopedSessionSettings(identity));

    if (tool === 'session_settings_read') {
      return NextResponse.json({
        ok: true, settings: current, settable: AGENT_SETTABLE_KEYS, computerBackends: computerBackendsFor(provider),
      }, { headers });
    }

    if (tool === 'computer_permissions_read' || tool === 'computer_permissions_open') {
      const cuaIdentity = { provider, slug, sessionId } as const;
      if (tool === 'computer_permissions_read') {
        const status = await readMacPermissions(cuaIdentity);
        return NextResponse.json({ ok: true, ...status, note: PERMISSION_STATUS_NOTE }, { headers });
      }
      const input = args && typeof args === 'object' && !Array.isArray(args) ? args as Record<string, unknown> : null;
      const target = input?.target;
      if (!input || Object.keys(input).some((key) => key !== 'target') || (target !== 'accessibility' && target !== 'screen-recording')) {
        throw new SessionSettingsToolError('invalid_arguments', 'target must be "accessibility" or "screen-recording".');
      }
      if (process.platform !== 'darwin') {
        throw new SessionSettingsToolError('unsupported_platform', 'Only macOS asks for these grants. Nothing to open on this platform.', 409);
      }
      const label = target === 'accessibility' ? 'Accessibility' : 'Screen Recording';
      const current = await readMacPermissions(cuaIdentity);
      if ((target === 'accessibility' ? current.accessibility : current.screenRecording) === 'granted') {
        return NextResponse.json({ ok: true, alreadyGranted: true, note: `${label} is already granted to Cortex. Nothing to open; if actions still fail, Cortex may need a restart.` }, { headers });
      }
      const decision = await requestMandatoryApproval(turnId, {
        kind: 'tool',
        title: `Open ${label} settings for Cortex?`,
        command: `cortex.computer_permissions_open ${target}`,
        reason: 'Allow opens the macOS pane (or shows the system prompt) so you can switch Cortex on. The agent cannot change the grant itself.',
        signature: `computer-permission:${sessionId}:${target}`,
        source: 'provider-mcp',
      }, { signal: request.signal });
      if (decision !== 'allow') throw new SessionSettingsToolError('approval_denied', 'The user declined. Nothing was opened.', 403);
      const opened = await revealMacPermission(cuaIdentity, target);
      if (!opened) {
        throw new SessionSettingsToolError('reveal_failed', `Could not open ${label} settings. Ask the user to open System Settings → Privacy & Security → ${label}.`, 502);
      }
      return NextResponse.json({
        ok: true,
        opened: target,
        note: `Opened ${label} for Cortex. Tell the user to switch Cortex on there (macOS may require quitting and reopening Cortex afterwards), then call computer_permissions_read to confirm. Never claim it is granted before the read says so.`,
      }, { headers });
    }

    if (tool === 'composer_open_file_picker') {
      const input = args && typeof args === 'object' && !Array.isArray(args) ? args as Record<string, unknown> : null;
      if (!input || Object.keys(input).some((key) => key !== 'reason')
        || (input.reason !== undefined && (typeof input.reason !== 'string' || input.reason.length > MAX_REASON_CHARS))) {
        throw new SessionSettingsToolError('invalid_arguments', `Only an optional reason of at most ${MAX_REASON_CHARS} characters is accepted.`);
      }
      if (!handoffWindowForTurn(turnId)) {
        throw new SessionSettingsToolError('window_required', 'Opening the file picker needs the Cortex window. Ask the user to attach the files themselves.', 409);
      }
      // The browser only opens a file picker within seconds of a user click, so
      // the picker is tied to this card: it opens right after the user allows.
      const decision = await requestMandatoryApproval(turnId, {
        kind: 'tool',
        title: 'Choose files for the agent?',
        command: 'cortex.composer_open_file_picker',
        reason: 'Allow opens your file picker. Nothing is read until you pick files and send them.',
        body: typeof input.reason === 'string' && input.reason.trim() ? input.reason.trim() : undefined,
        signature: `composer-files:${turnId}`,
        source: 'provider-mcp',
      }, { signal: request.signal });
      if (decision !== 'allow') throw new SessionSettingsToolError('approval_denied', 'The user declined. No picker was opened.', 403);
      if (!sendTurnHandoffEvent(turnId, { type: 'composer_open_files', id: crypto.randomUUID() })) {
        throw new SessionSettingsToolError('turn_ended', 'The turn ended before the picker could open.', 409);
      }
      return NextResponse.json({ ok: true, note: 'The file picker was opened for the user. Wait for them to attach files and send the next message; do not assume any file was chosen.' }, { headers });
    }

    const patch = parseSettingsPatch(args, provider);
    const changes = describeChanges(patch, current);
    if (changes.length === 0) {
      return NextResponse.json({ ok: true, changed: false, settings: current, note: 'Already set; nothing changed.' }, { headers });
    }

    const decision = await requestMandatoryApproval(turnId, {
      kind: 'tool',
      title: 'Change this session\'s tool settings?',
      command: 'cortex.session_settings_set',
      reason: 'The agent asked to change tools or behaviour for this session. Declining leaves everything as it is.',
      body: [
        ...changes.map((line) => `• ${line}`),
        ...(patch.computerControl !== undefined && patch.computerControl !== current.computerControl
          ? ['Computer control applies to every Cortex session, not only this one.'] : []),
      ].join('\n'),
      signature: `session-settings:${sessionId}:${changes.join('|')}`,
      source: 'provider-mcp',
    }, { signal: request.signal });
    if (decision !== 'allow') {
      throw new SessionSettingsToolError('approval_denied', 'The user declined the settings change. Nothing was changed.', 403);
    }

    // Reuse the session PATCH route so validation and side effects (computer
    // control stop file, realtime ponytail sync, REA install check) stay in one place.
    const patchResponse = await fetch(
      `${origin}/api/session/${encodeURIComponent(slug)}/${encodeURIComponent(sessionId)}?provider=${encodeURIComponent(provider)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings: patch }),
        signal: request.signal,
      },
    );
    const data = await patchResponse.json().catch(() => ({})) as { error?: string };
    if (!patchResponse.ok) {
      throw new SessionSettingsToolError('settings_update_failed', data.error || 'Could not update session settings.', patchResponse.status);
    }
    const after = agentView(getScopedSessionSettings(identity));
    return NextResponse.json({ ok: true, changed: true, changes, settings: after, note: NEXT_TURN_NOTE }, { headers });
  } catch (error) {
    if (error instanceof SessionSettingsToolError) {
      return NextResponse.json({ ok: false, code: error.code, error: error.message }, { status: error.status, headers });
    }
    return NextResponse.json({ ok: false, code: 'settings_tool_failed', error: 'The session settings request failed.' }, { status: 500, headers });
  }
}
