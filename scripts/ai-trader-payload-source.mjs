import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
/** Verification-only owner checkout; production never falls back here. */
export const aiTraderPayloadSource = path.resolve(process.env.CORTEX_AI_TRADER_SOURCE_ROOT
  || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'cortex-app-ai-trader'));
export const aiTraderPayloadRuntime = path.join(aiTraderPayloadSource, 'runtime');
export function requireAiTraderPayloadSource() {
  if (!fs.existsSync(path.join(aiTraderPayloadRuntime, 'manifest.json'))) throw new Error('Set CORTEX_AI_TRADER_SOURCE_ROOT to the owner checkout for verification.');
  return aiTraderPayloadRuntime;
}
