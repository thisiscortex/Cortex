import { NextResponse } from 'next/server';
import { ensureMcpCreatorSkill } from '@/lib/mcp-creator-skill';
import { isValidUserMcpName, listUserMcps, registerUserMcp, removeUserMcp } from '@/lib/user-mcps';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Lists the MCP servers created with the mcp-creator skill, with per-provider
// registration status. Also makes sure the skill itself is installed, so the
// My MCPs tab's "Create with AI" action always has something to invoke.
export async function GET(req: Request) {
  ensureMcpCreatorSkill();
  return NextResponse.json({ servers: listUserMcps() });
}

// Registers a server with one provider from the host (agent sessions are often
// sandboxed and cannot), then returns the refreshed list. Body:
// { name, provider: 'claude' | 'codex' | 'gemini' | 'antigravity', env?: { KEY: value } }.
export async function POST(req: Request) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  if (!isValidUserMcpName(body?.name)) return NextResponse.json({ error: 'Invalid MCP name' }, { status: 400 });
  const env = body?.env && typeof body.env === 'object' && !Array.isArray(body.env) ? body.env : {};
  try {
    registerUserMcp(body.name, String(body?.provider ?? ''), env);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Register failed' }, { status: 400 });
  }
  return NextResponse.json({ servers: listUserMcps() });
}

// Unregisters the server from every provider, deletes its folder, and returns
// the refreshed list.
export async function DELETE(req: Request) {
  const name = new URL(req.url).searchParams.get('name');
  if (!isValidUserMcpName(name)) return NextResponse.json({ error: 'Invalid MCP name' }, { status: 400 });
  try {
    removeUserMcp(name);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Delete failed' }, { status: 400 });
  }
  return NextResponse.json({ servers: listUserMcps() });
}
