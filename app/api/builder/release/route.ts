import { exactObject, isMcpRequest, jsonBody, withBuilder } from '@/lib/builder/guard';
import { isBumpKind } from '@/lib/builder/core';
import { preflight, proposeRelease, stopBuild } from '@/lib/builder/release';
import { requestPublish, requestRetry } from '@/lib/builder/confirmations';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 600;

const FIELDS = ['action', 'kind', 'signed', 'buildDmg', 'buildWindows', 'buildMacos', 'macArch', 'expectedTarget', 'expectedRepo', 'expectedTag', 'expectedCommit'];

interface ReleaseBody extends Record<string, unknown> {
  action?: string;
  kind?: unknown;
  signed?: unknown;
  buildDmg?: unknown;
  buildWindows?: unknown;
  buildMacos?: unknown;
  macArch?: unknown;
  expectedTarget?: unknown;
  expectedRepo?: unknown;
  expectedTag?: unknown;
  expectedCommit?: unknown;
}

export async function POST(req: Request) {
  return withBuilder(async () => {
    const body = exactObject<ReleaseBody>(await jsonBody(req), FIELDS);
    const kind = isBumpKind(body.kind) ? body.kind : 'patch';
    const signed = Boolean(body.signed);
    const buildDmg = Boolean(body.buildDmg);
    switch (body.action) {
      case 'candidate':
        return { candidate: await proposeRelease(kind) };
      case 'preflight':
        return preflight(kind, signed, buildDmg, undefined, Boolean(body.buildWindows), Boolean(body.buildMacos));
      // Publish and retry only ever *park* a confirmation, whoever asked. The
      // build starts in /api/builder/confirmation, which the MCP cannot reach.
      case 'publish':
        return {
          confirmation: await requestPublish(body),
          requestedBy: isMcpRequest(req) ? 'agent' : 'user',
        };
      case 'retry':
        return {
          confirmation: requestRetry(body),
          requestedBy: isMcpRequest(req) ? 'agent' : 'user',
        };
      case 'stop':
        return await stopBuild();
      default:
        throw new Error('Unknown release action');
    }
  });
}
