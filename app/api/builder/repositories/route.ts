import { exactObject, jsonBody, withBuilder } from '@/lib/builder/guard';
import {
  createSourceRepository,
  ensureSourceFork,
  listRepositories,
  publicRepositoryShape,
  selectRepositoryByName,
  targetSourceMode,
} from '@/lib/builder/repositories';
import { builderState } from '@/lib/builder/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

export async function GET(req: Request) {
  return withBuilder(async () => {
    const refresh = new URL(req.url).searchParams.get('refresh') === '1';
    const cache = builderState().repositoryCache;
    const repositories = refresh || !cache.length ? await listRepositories() : cache;
    return {
      repositories: repositories.slice(0, 500).map(publicRepositoryShape),
      refreshed: refresh,
    };
  });
}

export async function POST(req: Request) {
  return withBuilder(async () => {
    const body = exactObject<{ action?: string; fullName?: string; star?: boolean }>(await jsonBody(req), ['action', 'fullName', 'star']);
    if (body.action === 'select') return selectRepositoryByName(body.fullName);
    if (body.action === 'create-source') {
      if (await targetSourceMode() === 'fork') {
        const fork = await ensureSourceFork(undefined, { star: body.star !== false });
        return { repository: publicRepositoryShape(fork.repo), fork: { created: fork.created, star: fork.star } };
      }
      return { repository: publicRepositoryShape(await createSourceRepository()) };
    }
    throw new Error('Unknown repository action');
  });
}
