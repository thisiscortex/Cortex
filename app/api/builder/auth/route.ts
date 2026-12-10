import {
  authStatus,
  clearAuth,
  connectExistingGh,
  connectPat,
  startGhInstall,
  startGhLogin,
  startGhScopeRefresh,
} from '@/lib/builder/auth';
import { cancelGhSession, ghSessionSnapshot } from '@/lib/builder/gh-cli';
import { builderState } from '@/lib/builder/store';
import { bootstrapDistributionRepository } from '@/lib/builder/repositories';
import { exactObject, jsonBody, withBuilder } from '@/lib/builder/guard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  return withBuilder(async () => {
    const body = exactObject<{ action?: string; token?: string }>(await jsonBody(req), ['action', 'token']);
    switch (body.action) {
      case 'gh-login-start':
        return { ghSession: startGhLogin() };
      case 'gh-refresh-scopes':
        return { ghSession: startGhScopeRefresh() };
      case 'gh-install':
        return { ghSession: startGhInstall() };
      case 'gh-login-cancel':
        cancelGhSession();
        return { ghSession: ghSessionSnapshot() };
      case 'gh-use-existing':
        return { auth: await connectExistingGh() };
      case 'pat':
        return { auth: await connectPat(body.token) };
      case 'recheck': {
        // Re-run the distribution-repository check after the user fixes the
        // account's permissions on github.com.
        const auth = builderState().auth;
        if (!auth) throw new Error('Connect a GitHub account first');
        await bootstrapDistributionRepository(auth.user, undefined, { force: true });
        return { auth: authStatus() };
      }
      case 'logout':
        clearAuth();
        return { auth: authStatus() };
      default:
        throw new Error('Unknown auth action');
    }
  });
}
