import { NextResponse } from 'next/server';
import { listCortexSkills } from '@/lib/cortex-skills/registry';
import { ensureMcpCreatorSkill } from '@/lib/mcp-creator-skill';
import { normalizeEngineKind } from '@/lib/engines';
import { listInstalledResponseStyles } from '@/lib/response-style/discovery';
import { responseStyleProviderStatus } from '@/lib/response-style/support';
import { loadSettings } from '@/lib/settings';
import { listSkills } from '@/lib/skills';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Lists the active provider's native skills plus guides contributed by installed
// App Store apps. App guides already support a leading `/name` at the turn
// boundary; including their metadata here makes that existing path discoverable
// without copying third-party content into provider-owned skill directories.
export async function GET(req: Request) {
  ensureMcpCreatorSkill();
  const settings = loadSettings();
  const provider = normalizeEngineKind(new URL(req.url).searchParams.get('provider')) || settings.defaultProvider;
  const nativeSkills = listSkills(provider);
  const seen = new Set(nativeSkills.map((skill) => skill.name));
  const appSkills = listCortexSkills()
    .filter((skill) => (skill.app || skill.cliAnything) && !seen.has(skill.name))
    .map((skill) => ({
      name: skill.name,
      description: skill.description,
      source: skill.cliAnything ? 'cli-anything' as const : 'app' as const,
      provider,
      path: skill.path,
      ...(skill.app ? { app: skill.app } : {}),
      ...(skill.cliAnything ? { cliAnything: skill.cliAnything } : {}),
    }));
  const providerStatus = responseStyleProviderStatus(provider);
  const responseStyles = listInstalledResponseStyles().map((style) => ({
    ...style,
    kind: 'response-style' as const,
    provider,
    supported: providerStatus.supported,
    ...(providerStatus.reason ? { reason: providerStatus.reason } : {}),
  }));
  // Keep styles separate from `skills`: a native skill with the same slash name
  // remains discoverable as its own provider-owned command and cannot make the
  // Cortex-managed response-style control dispatch two commands.
  return NextResponse.json({ provider, skills: [...nativeSkills, ...appSkills], responseStyles });
}
