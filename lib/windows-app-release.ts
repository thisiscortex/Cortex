/** Windows releases can lag behind the macOS release in the same channel. */
export async function resolveWindowsReleaseTag(
  repository: string,
  appArchive: string,
  request: typeof fetch = fetch,
): Promise<string | null> {
  const required = [appArchive, 'support.tar.gz', 'install.ps1'];
  // Follow the release listing, rather than GitHub's platform-agnostic latest.
  for (let page = 1; ; page++) {
    const response = await request(
      `https://api.github.com/repos/${repository}/releases?per_page=100&page=${page}`,
      {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'app-updater' },
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (!response.ok) throw new Error(`Could not list Windows releases (HTTP ${response.status})`);
    const releases = await response.json();
    if (!Array.isArray(releases)) throw new Error('Invalid GitHub release listing');
    for (const release of releases) {
      if (release.draft !== false || release.prerelease !== false) continue;
      const tag = release.tag_name;
      if (typeof tag !== 'string' || !tag.trim()) continue;
      const assets = Array.isArray(release.assets) ? release.assets : [];
      if (required.every((name) => assets.some(
        (asset: { name?: string; state?: string }) => asset?.name === name && asset.state === 'uploaded',
      ))) return tag;
    }
    if (releases.length < 100) return null;
  }
}
