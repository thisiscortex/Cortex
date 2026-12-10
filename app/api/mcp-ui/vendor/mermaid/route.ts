import fs from 'fs';
import path from 'path';
import { NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Host-provided Mermaid for MCP-UI pages (see lib/council/ui.ts). The MCP-UI
 * CSP allows inline scripts plus exactly this script URL, so a page can draw
 * diagrams without inlining a multi-megabyte library into a tool result.
 *
 * Electron starts the packaged Next server with standalone as cwd, where
 * electron/copy-assets.mjs places the file; development reads node_modules.
 * The route serves one fixed file and never takes a path from the request.
 */
const PACKAGED = path.join(process.cwd(), 'mcp-ui-assets', 'mermaid.min.js');
const DEVELOPMENT = path.join(process.cwd(), 'node_modules', 'mermaid', 'dist', 'mermaid.min.js');

export async function GET() {
  const file = fs.existsSync(PACKAGED) ? PACKAGED : DEVELOPMENT;
  try {
    return new NextResponse(fs.readFileSync(file), {
      headers: {
        'Content-Type': 'text/javascript; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        // Sandboxed MCP-UI frames have an opaque origin, so this is a cross-origin load.
        'Cross-Origin-Resource-Policy': 'cross-origin',
        'Cache-Control': 'private, max-age=86400',
      },
    });
  } catch {
    return NextResponse.json({ error: 'Mermaid is unavailable' }, { status: 503 });
  }
}
