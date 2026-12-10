import fs from 'node:fs';
import path from 'node:path';

export const MINIAPP_CLI_SDK_PACKAGE = '@cortex/miniapp-cli-sdk';
export const MINIAPP_CLI_SDK_VENDOR_DIR = 'vendor/miniapp-cli-sdk';

/** The bundled SDK: packaged Cortex copies it beside the server, a checkout resolves the pinned git tag from node_modules. */
export function miniAppCliSdkSource(): string {
  const packaged = path.join(process.cwd(), 'miniapp-cli-sdk');
  return fs.existsSync(path.join(packaged, 'package.json')) ? packaged : path.join(process.cwd(), 'node_modules', '@cortex', 'miniapp-cli-sdk');
}
