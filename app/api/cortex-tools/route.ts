import { NextResponse } from 'next/server';
import { controlBrains } from '@/lib/cortex-tools/brains';
import { CortexToolError, validateCortexTool } from '@/lib/cortex-tools/contract';
import { cancelProviderCliUpdate, readProviderCliOperation, startProviderCliUpdate } from '@/lib/cortex-tools/cli-update';
import { readCortexTool } from '@/lib/cortex-tools/read';
import { mutateSessionMetadata, queueSessionRenameIfCurrent } from '@/lib/cortex-tools/session-metadata';
import { controlStorage } from '@/lib/cortex-tools/storage';
import { controlSidebar } from '@/lib/cortex-tools/sidebar';
import { controlFontSize } from '@/lib/cortex-tools/font-size';
import { controlVoiceProvider } from '@/lib/cortex-tools/voice-provider';
import { openJarvisLiveTool } from '@/lib/cortex-tools/jarvis-live';
import { controlAppMenu, controlClickBlock } from '@/lib/cortex-tools/app-menu';
import { mutateProjectTags } from '@/lib/cortex-tools/project-tags';
import { openSessionDraft } from '@/lib/cortex-tools/session-draft';
import { cancelCouncil, previewCouncil, readCouncilOperation, startCouncil } from '@/lib/cortex-tools/council';
import { activeTurnSnapshot } from '@/lib/turn-control-registry';
import { isActiveAuthorizedTurn, realtimeCallSessionId } from '@/lib/cortex-turn-authority';
import { delegatedChild, SUBAGENT_CORTEX_TOOLS } from '@/lib/session-delegation/children';
import { internalBrowserCapabilitySessionId } from '@/lib/internal-browser-capability';
import { reportServerError } from '@/lib/observability/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store' };

async function boundedBody(request: Request): Promise<unknown> {
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || '')) throw new CortexToolError('invalid_content_type', 'Content-Type must be application/json.', 415);
  const reader = request.body?.getReader();
  if (!reader) throw new CortexToolError('invalid_request', 'A JSON body is required.');
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      size += value.byteLength;
      if (size > 2 * 1024 * 1024) { await reader.cancel(); throw new CortexToolError('request_too_large', 'Cortex tool request is too large.', 413); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (size > 16_384 && !(body?.tool === 'brain_editor_save' && size <= 1024 * 1024) && !(body?.tool === 'brain_update' && size <= 256 * 1024) && !['brain_build_start', 'brain_avatar_set'].includes(body?.tool)) throw new CortexToolError('request_too_large', 'Cortex tool request is too large.', 413);
    return body;
  }
  catch (error) { if (error instanceof CortexToolError) throw error; throw new CortexToolError('invalid_json', 'Invalid JSON.', 400); }
}

export async function POST(request: Request) {
  const origin = new URL(request.url).origin;
  const turnId = request.headers.get('X-Cortex-Turn-Id') || '';
  const capability = request.headers.get('X-Cortex-Capability') || '';
  const owner = internalBrowserCapabilitySessionId(capability, origin);
  // A voice call opened on a new chat moves to the provider's session; its worker keeps the earlier capability.
  const sessionId = (owner && realtimeCallSessionId(turnId, owner)) || owner;
  const isActive = () => !!sessionId && isActiveAuthorizedTurn(turnId, sessionId, { allowSubagent: true });
  if (!sessionId || !isActive()) return NextResponse.json({ ok: false, code: 'cortex_capability_invalid', error: 'Cortex tools require an active authorized turn.' }, { status: 403, headers });

  try {
    const { tool, args } = validateCortexTool(await boundedBody(request));
    if (!isActive()) throw new CortexToolError('turn_ended', 'The authorizing turn ended.', 403);
    if (delegatedChild(turnId) && !SUBAGENT_CORTEX_TOOLS.has(tool)) {
      throw new CortexToolError('subagent_tool_forbidden', 'A delegated subagent may only read Cortex state. Ask the parent agent to do this.', 403);
    }
    // The asking turn's provider chairs a Council it starts (realtime turns have no snapshot).
    const authority = { sessionId, turnId, isActive, provider: activeTurnSnapshot(turnId)?.provider };
    const result = tool.startsWith('brain_') ? await controlBrains(tool, args, authority)
      : tool.startsWith('storage_') ? await controlStorage(tool, args, isActive)
      : tool === 'provider_cli_update' ? await startProviderCliUpdate(authority, args)
      : tool === 'provider_cli_operation_status' ? await readProviderCliOperation(authority, args)
        : tool === 'provider_cli_update_cancel' ? cancelProviderCliUpdate(authority, args)
          : tool === 'session_rename' ? queueSessionRenameIfCurrent(turnId, args) ?? await mutateSessionMetadata(tool, args)
            : ['session_pin', 'project_rename'].includes(tool) ? await mutateSessionMetadata(tool, args)
            : ['font_size_get', 'font_size_set'].includes(tool) ? await controlFontSize(tool, args)
            : ['project_tag_list', 'project_tag_create', 'project_tag_update', 'project_tag_delete', 'project_appearance_set'].includes(tool) ? await mutateProjectTags(tool, args)
            : ['folder_list', 'folder_create', 'folder_rename', 'folder_remove', 'session_move'].includes(tool) ? await controlSidebar(tool, args, isActive)
            : tool === 'session_draft_open' ? await openSessionDraft(args)
              : ['voice_provider_get', 'voice_provider_set'].includes(tool) ? controlVoiceProvider(tool, args)
              : tool === 'jarvis_live_open' ? await openJarvisLiveTool()
              : tool === 'cortex_menu' ? await controlAppMenu(args)
              : tool === 'cortex_click_block' ? await controlClickBlock(args)
              : tool === 'council_preview' ? await previewCouncil(args, authority.provider)
              : tool === 'council_run' ? startCouncil(authority, args)
                : tool === 'council_operation_status' ? await readCouncilOperation(authority, args)
                  : tool === 'council_cancel' ? cancelCouncil(authority, args)
          : await readCortexTool(tool, args);
    if (!isActive()) throw new CortexToolError('turn_ended', 'The authorizing turn ended.', 403);
    if (Buffer.byteLength(JSON.stringify(result)) > 128 * 1024) throw new CortexToolError('response_too_large', 'The readback exceeds the MCP response budget. Narrow the query.', 413);
    return NextResponse.json({ ok: true, ...result }, { headers });
  } catch (error) {
    if (!(error instanceof CortexToolError)) {
      reportServerError(error, { operation: 'request', route: '/api/cortex-tools', method: 'POST', category: 'operational' });
    }
    return NextResponse.json({
      ok: false,
      code: error instanceof CortexToolError ? error.code : 'cortex_tool_failed',
      error: error instanceof CortexToolError ? error.message : 'The Cortex tool request failed.',
    }, { status: error instanceof CortexToolError ? error.status : 502, headers });
  }
}
