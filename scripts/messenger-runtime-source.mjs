import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Verification source only. Production launch never consults this directory. */
export const messengerSourceRoot = path.resolve(process.env.CORTEX_MESSENGER_SOURCE_ROOT
  || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'cortex-messenger-runtime'));
export function messengerSource(...parts) {
  const file = path.join(messengerSourceRoot, ...parts);
  if (!fs.existsSync(file)) throw new Error(`Messenger verifier needs the owner checkout: ${file}. Set CORTEX_MESSENGER_SOURCE_ROOT.`);
  return file;
}
