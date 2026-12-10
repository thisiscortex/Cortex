import { NextResponse } from 'next/server';
import { readCachedUi } from '@/lib/mcp-ui';
import { MERMAID_SCRIPT_PATH } from '@/lib/council/ui';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Serve one cached MCP-UI page (see lib/mcp-ui.ts) to the sandboxed iframe
 * that renders it in the transcript.
 *
 * The page is third-party HTML — an MCP server wrote it — so it is served with
 * its own restrictive CSP in addition to the iframe's `sandbox` attribute.
 * The two overlap deliberately: `sandbox` is set by the embedder and the CSP
 * travels with the response, so a page opened directly is no more privileged
 * than one embedded. `frame-ancestors 'self'` keeps it from being framed
 * anywhere else.
 */
/** host[:port] as the browser addressed this server; anything else gets no script origin. */
const HOST = /^(?:[a-z0-9.-]+|\[[0-9a-f:.]+\])(?::\d{1,5})?$/i;

/**
 * The one non-inline script a page may load: Cortex's own Mermaid copy. A
 * sandboxed frame has an opaque origin, so `'self'` cannot name it; the exact
 * URL can, and keeps every other host path unloadable as script.
 */
function hostScriptSources(req: Request): string {
  const host = req.headers.get('host') ?? '';
  if (!HOST.test(host)) return '';
  const protocol = new URL(req.url).protocol === 'https:' ? 'https:' : 'http:';
  return ` ${protocol}//${host}${MERMAID_SCRIPT_PATH}`;
}

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const html = readCachedUi(id);
  if (html === null) {
    return NextResponse.json({ error: 'Unknown UI resource' }, { status: 404 });
  }

  return new NextResponse(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': [
        "default-src 'none'",
        "style-src 'unsafe-inline'",
        `script-src 'unsafe-inline'${hostScriptSources(req)}`,
        // Mermaid draws its diagram as inline SVG; data: covers its embedded images.
        "img-src data:",
        "frame-ancestors 'self'",
        "form-action 'none'",
        "base-uri 'none'",
      ].join('; '),
      'X-Content-Type-Options': 'nosniff',
      // Content-addressed ids: a given id's bytes never change.
      'Cache-Control': 'private, max-age=31536000, immutable',
    },
  });
}
