import { ENGINE_KINDS, type EngineKind } from '@/lib/engines/types';
import { reportAppMcpFailure } from '../app-reporting';
import { recordAppMcpFailure, type AppMcpFailureCode } from '../mcp-diagnostics';
import { HostCallError, type HostHandlers } from './capabilities';

const CODES = new Set<AppMcpFailureCode>(['mcp_startup_failed', 'mcp_runtime_failed']);

export function appErrorHandlers(): HostHandlers {
  return {
    'errors.report': (params, context) => {
      if (Object.keys(params).some((key) => !['code', 'provider'].includes(key))) {
        throw new HostCallError('The error report contains an unknown field.', 'invalid_request', 400);
      }
      const code = typeof params.code === 'string' && CODES.has(params.code as AppMcpFailureCode)
        ? params.code as AppMcpFailureCode : null;
      const provider = ENGINE_KINDS.includes(params.provider as EngineKind) ? params.provider as EngineKind : null;
      if (!code || !provider) throw new HostCallError('A supported error code and provider are required.', 'invalid_request', 400);
      recordAppMcpFailure(context.appId, provider, code);
      reportAppMcpFailure(context.appId, code);
      return { accepted: true };
    },
  };
}
