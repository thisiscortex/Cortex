import { NextResponse } from 'next/server';
import pkg from '@/package.json';
import buildVersion from '@/version.json';
import { ACTIVE_PRODUCT_PROFILE } from '@/lib/product/profile';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Static app metadata surfaced in the in-app About screen.
 *
 * The displayed version comes from the GitHub release tag: the Release
 * workflow writes that tag into version.json before the build (see
 * .github/workflows/release.yml), and it's bundled in here. When no tag has
 * been written (local dev), we fall back to the package.json version.
 */
export async function GET() {
  const dependencies = (pkg.dependencies ?? {}) as Record<string, string>;
  const devDependencies = (pkg.devDependencies ?? {}) as Record<string, string>;

  // Tags are formatted "vX.Y.Z"; drop the leading "v" for display.
  const taggedVersion = buildVersion.tag ? buildVersion.tag.replace(/^v/, '') : '';

  return NextResponse.json({
    name: ACTIVE_PRODUCT_PROFILE.marketingName,
    packageName: ACTIVE_PRODUCT_PROFILE.packageName,
    version: taggedVersion || pkg.version,
    description: pkg.description,
    appId: ACTIVE_PRODUCT_PROFILE.appId,
    commit: buildVersion.commit || undefined,
    builtAt: buildVersion.builtAt || undefined,
    runtime: {
      node: process.versions.node,
      // The Next server runs as its own Node process, so the Electron version
      // isn't on process.versions here; fall back to the pinned dev dependency.
      electron: process.versions.electron || stripRange(devDependencies.electron),
      next: stripRange(dependencies.next),
      react: stripRange(dependencies.react),
      platform: process.platform,
      arch: process.arch,
    },
  });
}

function stripRange(spec?: string): string | undefined {
  if (!spec) return undefined;
  return spec.replace(/^[\^~>=<\s]+/, '');
}
