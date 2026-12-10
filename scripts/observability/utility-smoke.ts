import { initializeServerReporting } from '../../lib/observability/server';
initializeServerReporting();
setTimeout(() => { throw new URIError('CORTEX_PRIVATE_CANARY_UTILITY'); }, 100);
