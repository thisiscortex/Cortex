import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { inspectAndExtractArchive } from '../appstore/registry';

export async function extractBundledDopamineRelease(destination: string): Promise<void> {
  const directory = path.join(process.cwd(), 'addons', 'dopamine-trading');
  const archive = path.join(directory, 'cortex-app-dopamine-trading.tar.gz');
  const receipt = JSON.parse(fs.readFileSync(path.join(directory, 'release.json'), 'utf8'));
  const bytes = fs.readFileSync(archive);

  if (receipt.id !== 'dopamine-hyperliquid'
    || receipt.asset !== path.basename(archive)
    || receipt.bytes !== bytes.length
    || receipt.sha256 !== createHash('sha256').update(bytes).digest('hex')) {
    throw new Error('Bundled Dopamine release does not match its package receipt.');
  }

  await inspectAndExtractArchive(archive, destination);
}
