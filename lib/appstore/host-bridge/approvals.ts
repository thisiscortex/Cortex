import { HostCallError, type HostHandlers } from './capabilities';

/** Desktop-owned, mandatory, one-operation confirmation. Never a session grant. */
export function appApprovalHandlers(shutdown: AbortSignal): HostHandlers {
  return {
    async 'approvals.request'(params, context) {
      const origin = process.env.ELECTRON_APP_APPROVAL_URL;
      const token = process.env.ELECTRON_APP_APPROVAL_TOKEN;
      if (!origin || !/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) || !token) {
        throw new HostCallError('App approvals require the Cortex desktop app.', 'approval_desktop_required', 503);
      }
      if (Object.keys(params).some(key => !['requestId', 'tool', 'arguments', 'expiresAt'].includes(key))) {
        throw new HostCallError('Unexpected approval fields.', 'invalid_request', 400);
      }
      try {
        const signal = AbortSignal.any([shutdown, ...(context.signal ? [context.signal] : []), AbortSignal.timeout(300000)]);
        const response = await fetch(origin + '/request', { method: 'POST', redirect: 'error', signal,
          headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
          body: JSON.stringify({ ...params, appId: context.appId }) });
        if (!response.ok) throw new HostCallError('The desktop could not accept this approval request.', 'approval_unavailable', response.status);
        return await response.json();
      } catch (error) {
        if (error instanceof HostCallError) throw error;
        throw new HostCallError('Approval cancelled or desktop unavailable.', 'approval_cancelled', 409);
      }
    },
  };
}
