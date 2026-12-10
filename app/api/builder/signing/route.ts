import { clearSigningFiles, selectSigningFiles, signingStatus } from '@/lib/builder/signing';
import { exactObject, jsonBody, withBuilder } from '@/lib/builder/guard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return withBuilder(async () => ({ signing: signingStatus() }));
}

export async function POST(req: Request) {
  return withBuilder(async () => {
    const body = exactObject<{ action?: string; notaryEnv?: string; authKey?: string; kind?: string }>(await jsonBody(req), ['action', 'notaryEnv', 'authKey', 'kind']);
    switch (body.action) {
      case 'select':
        return { signing: selectSigningFiles({ notaryEnv: body.notaryEnv, authKey: body.authKey }) };
      case 'clear':
        return { signing: clearSigningFiles(body.kind) };
      default:
        throw new Error('Unknown signing action');
    }
  });
}
