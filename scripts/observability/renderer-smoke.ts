import { initializeClientReporting } from '../../lib/observability/client';
void initializeClientReporting().then(() => {
  window.setTimeout(() => { throw new ReferenceError('CORTEX_PRIVATE_CANARY_RENDERER'); }, 50);
});
