import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { requestApproval } from '@/lib/approval-registry';
import { isCodexAppApprovalReference, resolveCodexAppApprovalReference } from '@/lib/codex-session-leases';
import { normalizeCortexCapabilityOrigin } from '@/lib/cortex-context-mcp';
import { createLocalGoogleCloud } from '@/lib/google-account/google-cloud-host';
import { acceptsGoogleMcpGrant } from '@/lib/google-account/mcp-grant';
import { runGoogleSetupTool } from '@/lib/google-account/setup-tool';
import { readBoundedJsonObject } from '@/lib/meta-model-api/request-security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function workspaceFromRequest(req: Request): string | undefined {
  const encoded = req.headers.get('x-cortex-google-workspace');
  if (!encoded || !/^[A-Za-z0-9_-]{1,4096}$/.test(encoded)) return undefined;
  try {
    const value = Buffer.from(encoded, 'base64url').toString('utf8');
    return path.isAbsolute(value) && value.length <= 2048 ? value : undefined;
  } catch { return undefined; }
}

export async function POST(req: Request) {
  const turn = req.headers.get('x-cortex-google-turn') ?? '';
  const grant = req.headers.get('x-cortex-google-grant') ?? '';
  if (!normalizeCortexCapabilityOrigin(new URL(req.url).origin) || !acceptsGoogleMcpGrant(turn, grant)) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }
  try {
    const request = await readBoundedJsonObject(req, 64 * 1024, 'Google tool');
    const { cloud } = await createLocalGoogleCloud();
    const args = request.arguments;
    if (request.tool === 'google_cloud_setup' && args && typeof args === 'object' && !Array.isArray(args)) {
      const approvalTurn = turn === 'read-only' ? null : isCodexAppApprovalReference(turn) ? resolveCodexAppApprovalReference(turn) : turn;
      // Starting it creates things in the user's Google account, so the user
      // says yes first, as pressing Connect does in Settings.
      const result = await runGoogleSetupTool(cloud, args as Record<string, unknown>, async () => {
        if (!approvalTurn) return false;
        const decision = await requestApproval(approvalTurn, {
          kind: 'tool',
          title: 'Set up Google in the Internal Browser',
          command: 'Cortex will create or reuse a Google Cloud project, enable the Gmail, Drive, Sheets, Docs and Calendar APIs and create a sign-in client. Allowing this also accepts the Google API Services User Data Policy.',
          signature: 'google-setup',
          source: 'provider-mcp',
        }, { signal: req.signal });
        return (decision === 'allow' || decision === 'allow_always') && !req.signal.aborted;
      });
      return NextResponse.json(result, { headers: { 'cache-control': 'no-store' } });
    }
    const tool = cloud.listTools().find(tool => tool.name === request.tool);
    if (!tool || !args || typeof args !== 'object' || Array.isArray(args)
      || ['google_cloud_save_client', 'google_cloud_authorize', 'google_cloud_reset'].includes(tool.name)) {
      return NextResponse.json({ isError: true, json: { error: 'tool_unavailable' } });
    }
    // Approve the resolved operation, after the mailbox and recipient have
    // been verified. The tool receives this callback only from the local host.
    const approval = cloud.approvalFor(tool.name);
    const approve = async (operation: object) => {
      if (approval === 'read') return true;
      if (approval === 'write') return turn !== 'read-only' && !req.signal.aborted;
      const approvalTurn = turn === 'read-only' ? null : isCodexAppApprovalReference(turn) ? resolveCodexAppApprovalReference(turn) : turn;
      const command = JSON.stringify(operation, null, 2);
      if (!approvalTurn || command.length > 8_000) return false;
      const decision = await requestApproval(approvalTurn, {
        kind: 'tool',
        title: tool.name.includes('reply') ? 'Send Gmail reply'
          : tool.name.includes('send') || tool.name.includes('forward') ? 'Send Gmail message'
            : tool.name === 'drive_share' ? 'Share Google Drive file'
              : tool.name.includes('delete') || tool.name.includes('trash') ? 'Move Google data to trash'
                : 'Change Google data',
        command,
        // Never remembered per action: the only lasting grant is Approve all.
        signature: 'google:' + randomUUID(),
        source: 'provider-mcp',
        availableDecisions: ['allow', 'approve_all', 'deny'],
      }, { signal: req.signal });
      return (decision === 'allow' || decision === 'allow_always') && !req.signal.aborted;
    };
    const result = await cloud.call(tool.name, args, { approve, signal: req.signal, workspaceRoot: workspaceFromRequest(req) });
    return NextResponse.json(result, { headers: { 'cache-control': 'no-store' } });
  } catch {
    return NextResponse.json({ isError: true, json: { error: 'google_tool_unavailable' } }, { status: 503 });
  }
}
