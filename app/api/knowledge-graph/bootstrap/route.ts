import { NextResponse } from 'next/server';
import { getGraphStatus, rebuildGraph } from '@/lib/knowledge-graph';
import { isGraphLocked } from '@/lib/knowledge-graph/lock';
import { loadSettings, saveSettings } from '@/lib/settings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type BootstrapResult = { status: Awaited<ReturnType<typeof getGraphStatus>>; didBuild: boolean };

let inFlight: Promise<BootstrapResult> | null = null;

export async function POST(request: Request) {
  const current = loadSettings();
  if (current.knowledgeGraphInitialBuildDone) {
    // Status parses the whole vault synchronously. The workspace's startup kick
    // ignores the response, so it opts out rather than stall every other request.
    const omitStatus = new URL(request.url).searchParams.get('omitStatus') === '1';
    return NextResponse.json({ ran: false, reason: 'already_done', ...(omitStatus ? {} : { status: getGraphStatus() }) });
  }

  if (inFlight) {
    const { status, didBuild } = await inFlight;
    return NextResponse.json({ ran: didBuild, reason: didBuild ? 'built' : 'existing_graph', status });
  }
  if (isGraphLocked()) {
    return NextResponse.json({ ran: false, reason: 'graph_busy' }, { status: 409 });
  }

  try {
    inFlight = (async () => {
      const existing = getGraphStatus();
      const hasExistingGraph = existing.stats.docs > 0 || existing.stats.entities > 0;
      const status = hasExistingGraph ? existing : await rebuildGraph({ useLlm: false });
      saveSettings({ ...loadSettings(), knowledgeGraphInitialBuildDone: true });
      return { status, didBuild: !hasExistingGraph };
    })();
    const { status, didBuild } = await inFlight;
    return NextResponse.json({ ran: didBuild, reason: didBuild ? 'built' : 'existing_graph', status });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'Initial graph build failed' }, { status: 500 });
  } finally {
    inFlight = null;
  }
}
