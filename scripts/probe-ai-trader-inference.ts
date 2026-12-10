import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { findAgyBin, findClaudeBin, findCodexBin, findGrokBin } from '@/lib/paths';

const run = promisify(execFile);
const providers = [
  ['claude', findClaudeBin()], ['codex', findCodexBin()], ['antigravity', findAgyBin()], ['grok', findGrokBin()],
] as const;
const report: Array<{ provider: string; installed: boolean; version: string | null }> = [];
for (const [provider, command] of providers) {
  try {
    const { stdout, stderr } = await run(command, ['--version'], { timeout: 10_000, maxBuffer: 16_384, env: { ...process.env, NO_COLOR: '1' } });
    report.push({ provider, installed: true, version: `${stdout}${stderr}`.trim().split(/\r?\n/)[0].slice(0, 120) || null });
  } catch (error) {
    report.push({ provider, installed: (error as NodeJS.ErrnoException).code !== 'ENOENT', version: null });
  }
}
console.log(JSON.stringify({ checkedAt: new Date().toISOString(), note: 'Version-only probe; no model inference or exchange credentials used.', providers: report }, null, 2));
