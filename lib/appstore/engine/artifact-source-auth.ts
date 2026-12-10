import { isTrackedEntry, readCachedPackageRegistry, type RegistryPackageEntry } from '../registry';
import { githubApiBase } from '../release-track';

/**
 * Private GitHub release artifacts for apps the signed registry already authorizes.
 *
 * A registry entry with `authorization: github-source-token` downloads its package archive with a
 * short-lived GitHub App token minted by the hosted source-token endpoint. Some apps also pin a
 * large `artifact` (an Electron bundle) that exceeds the package archive limits, and when that
 * artifact is a release asset of the same private repository it needs the same credential.
 *
 * The credential is scoped by three independent facts, none of which the app package controls:
 *   1. the install came from the registry (`provenance.trust === 'registry'`),
 *   2. the SIGNED registry entry for this app id carries `github-source-token` authorization,
 *   3. the request URL is exactly a release asset of the repository named in that signed entry.
 * Every other request — including the pre-signed object-store redirect — is sent without it.
 * The token is minted lazily on the first matching request, so apps with public artifacts never
 * mint one.
 */

export type ArtifactSourceCredentialResolver = (appId: string) => Promise<{ token: string; repositoryId?: string }>;

const REPOSITORY = /^https:\/\/github\.com\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})$/;

async function hostedSourceCredential(appId: string): Promise<{ token: string }> {
  const { requestGitHubSourceCredential } = await import('../../appstore-subscription');
  return requestGitHubSourceCredential(appId);
}

function entryAuthorization(entry: RegistryPackageEntry): { appId: string } | undefined {
  const authorization = isTrackedEntry(entry) ? entry.authorization : entry.archive.authorization;
  return authorization?.scheme === 'github-source-token' ? { appId: authorization.appId } : undefined;
}

function requestUrl(input: RequestInfo | URL): URL | null {
  try {
    return new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
  } catch {
    return null;
  }
}

/** Wraps `baseFetch` so only the named repository's release-asset API URLs carry the credential. */
export function githubReleaseAssetFetch(options: {
  appId: string;
  owner: string;
  repo: string;
  baseFetch: typeof fetch;
  resolveCredential: ArtifactSourceCredentialResolver;
}): typeof fetch {
  const api = new URL(githubApiBase());
  const prefix = `/repos/${options.owner}/${options.repo}/releases/assets/`.toLowerCase();
  let resolvedCredential: Promise<{ token: string; repositoryId?: string }> | null = null;
  const credential = () => {
    resolvedCredential ??= options.resolveCredential(options.appId).then((value) => {
      if (typeof value?.token !== 'string' || !value.token) throw new Error('The app artifact download authorization was rejected.');
      if (value.repositoryId !== undefined && !/^\d{1,20}$/.test(value.repositoryId)) {
        throw new Error('The app artifact download authorization was rejected.');
      }
      return value;
    });
    return resolvedCredential;
  };

  const wrapped = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = requestUrl(input);
    const namedRepositoryMatch = url !== null
      && url.protocol === api.protocol
      && url.host === api.host
      && !url.search
      && !url.hash
      && url.pathname.toLowerCase().startsWith(prefix)
      && /^\d{1,20}$/.test(url.pathname.slice(prefix.length));
    const canonical = url === null || url.protocol !== api.protocol || url.host !== api.host || url.search || url.hash
      ? null
      : /^\/repositories\/(\d{1,20})\/releases\/assets\/\d{1,20}$/.exec(url.pathname);
    let value: { token: string; repositoryId?: string } | null = null;
    if (!namedRepositoryMatch && canonical) {
      value = await credential();
      if (!value.repositoryId || value.repositoryId !== canonical[1]) return options.baseFetch(input, init);
    }
    if (!namedRepositoryMatch && !canonical) return options.baseFetch(input, init);
    value ??= await credential();
    const headers = new Headers(init?.headers);
    headers.set('Authorization', `Bearer ${value.token}`);
    headers.set('Accept', 'application/octet-stream');
    headers.set('X-GitHub-Api-Version', '2022-11-28');
    return options.baseFetch(input, { ...init, headers });
  };
  return wrapped as typeof fetch;
}

/**
 * The artifact fetch for an install: authenticated for signed private-release apps, otherwise the
 * unchanged base fetch.
 */
export function artifactFetchForInstall(
  appId: string,
  provenance: { trust: string; repository?: string } | undefined,
  baseFetch: typeof fetch = fetch,
  options: {
    readRegistry?: typeof readCachedPackageRegistry;
    resolveCredential?: ArtifactSourceCredentialResolver;
  } = {},
): typeof fetch {
  if (provenance?.trust !== 'registry' || !provenance.repository) return baseFetch;
  const registry = (options.readRegistry ?? readCachedPackageRegistry)();
  const entry = registry?.packages.find((candidate) => candidate.id === appId);
  if (!entry || entry.repository !== provenance.repository) return baseFetch;
  const authorization = entryAuthorization(entry);
  const repository = REPOSITORY.exec(entry.repository);
  if (!authorization || !repository) return baseFetch;
  return githubReleaseAssetFetch({
    appId: authorization.appId,
    owner: repository[1],
    repo: repository[2],
    baseFetch,
    resolveCredential: options.resolveCredential ?? hostedSourceCredential,
  });
}
